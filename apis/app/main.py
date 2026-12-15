"""Starlight Korean Data APIs — FastAPI service.

Public API surface used by the marketplaces (Zyla API Hub, RapidAPI):

  GET  /healthz
  GET  /v1/meta
  POST /v1/normalize                한국어 문서 정규화
  POST /v1/verify-business          사업자등록번호 검증(체크섬 + 국세청 상태)
  POST /v1/verify-address           주소 파싱·표준화·검증
  GET  /v1/trademark/search         KIPRIS 상표 검색(키 보유 시)
  GET  /openapi.json

Marketplace gateways add their own headers to every proxied call:
  · Zyla        X-Zyla-API-Key
  · RapidAPI    X-RapidAPI-Proxy-Secret  (and X-RapidAPI-User for metering)
Both are verified here when the matching environment variable is set.
"""
from __future__ import annotations

import os
import time
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

from . import address as address_mod
from . import biznum, normalize, trademark

VERSION = "1.0.0"
SERVICE = "starlight-korean-apis"

app = FastAPI(
    title="Starlight Korean Data API",
    version=VERSION,
    description=(
        "Korean document normalization, business-registration and address verification, "
        "and KIPRIS trademark search — normalized JSON, no raw dataset republication.\n\n"
        "**Authentication** — call through Zyla API Hub or RapidAPI; the gateway's proxy "
        "headers are verified server-side. Direct calls need `X-API-Key`."
    ),
    servers=[{"url": "https://starlight-apis.onrender.com", "description": "Production"}],
    contact={"name": "Starlight Web Lab", "email": "hello@starlightweblab.com",
             "url": "https://starlightweblab.com"},
    license_info={"name": "Commercial API license", "url": "https://starlightweblab.com/apis/terms"},
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

Zyla_KEY = os.environ.get("ZYLA_PROXY_SECRET", "").strip()
Rapid_SECRET = os.environ.get("RAPIDAPI_PROXY_SECRET", "").strip()
MASTER_KEY = os.environ.get("MASTER_API_KEY", "").strip()

# ---- lightweight per-client rate limit (per process; the gateway also meters) ----
_RATE_WINDOW = 60
_RATE_LIMIT = int(os.environ.get("RATE_LIMIT_PER_MIN", "120"))
_buckets: dict[str, list[float]] = {}


def _client_id(request: Request, zyla: str | None, rapid_user: str | None,
               api_key: str | None) -> str:
    if rapid_user:
        return "rapid:" + rapid_user
    if api_key and MASTER_KEY and api_key == MASTER_KEY:
        return "master"
    fwd = request.headers.get("x-forwarded-for", "")
    return "ip:" + (fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?"))


def _authorize(request: Request, zyla: str | None, rapid: str | None, api_key: str |
               None) -> str:
    """Accept a request only if it arrives through a configured gateway or with the master key."""
    if api_key and MASTER_KEY and api_key == MASTER_KEY:
        return "master"
    if Zyla_KEY and zyla and zyla == Zyla_KEY:
        return "zyla"
    if Rapid_SECRET and rapid and rapid == Rapid_SECRET:
        return "rapidapi"
    if not Zyla_KEY and not Rapid_SECRET and not MASTER_KEY:
        return "open"  # nothing configured yet — health checks and first tests
    raise HTTPException(
        status_code=401,
        detail={
            "error": "unauthorized",
            "message": "Call this API through Zyla API Hub or RapidAPI, or send X-API-Key.",
        },
    )


def _rate_limit(client: str) -> None:
    now = time.time()
    bucket = [t for t in _buckets.get(client, []) if now - t < _RATE_WINDOW]
    if len(bucket) >= _RATE_LIMIT:
        raise HTTPException(status_code=429, detail={
            "error": "rate_limited",
            "message": f"Limit is {_RATE_LIMIT} requests per minute. Upgrade the plan for higher throughput.",
        })
    bucket.append(now)
    _buckets[client] = bucket
    if len(_buckets) > 5000:  # keep memory bounded
        for k in list(_buckets)[:1000]:
            _buckets.pop(k, None)


# ------------------------------------------------------------------ schemas

class NormalizeRequest(BaseModel):
    text: str | None = Field(None, description="Korean free text (영수증·계약서·안내문 등)")
    texts: list[str] | None = Field(None, description="Batch mode: up to 10 documents")
    options: dict[str, Any] | None = Field(
        None, description='{"redact_pii": true} — mask 주민등록번호/카드번호 in normalized_text',
        json_schema_extra={"example": {"redact_pii": True}},
    )


class VerifyBusinessRequest(BaseModel):
    business_number: str = Field(..., description="사업자등록번호 10자리 (하이픈 허용)",
                                 json_schema_extra={"example": "123-45-67890"})
    representative: str | None = Field(None, description="대표자명 (진위확인에 필요)")
    start_date: str | None = Field(None, description="개업일자 YYYYMMDD 또는 YYYY-MM-DD")


class VerifyAddressRequest(BaseModel):
    address: str = Field(..., description="도로명 또는 지번 주소",
                         json_schema_extra={"example": "서울특별시 강남구 테헤란로 123 4층"})


# ------------------------------------------------------------------ endpoints

@app.get("/healthz", tags=["ops"], summary="Liveness probe")
def healthz() -> dict:
    return {
        "status": "ok",
        "service": SERVICE,
        "version": VERSION,
        "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "providers": {
            "nts_business_status": bool(os.environ.get("NTS_SERVICE_KEY") or os.environ.get("NARA_BID_KEY")),
            "kipris_trademark": trademark.configured(),
            "juso_address": bool(os.environ.get("JUSO_API_KEY")),
        },
        "gateways": {"zyla": bool(Zyla_KEY), "rapidapi": bool(Rapid_SECRET)},
    }


@app.get("/v1/meta", tags=["meta"], summary="Capabilities, limits and data sources")
def meta() -> dict:
    return {
        "service": SERVICE,
        "version": VERSION,
        "endpoints": [
            {"path": "/v1/normalize", "method": "POST", "free_tier_included": True},
            {"path": "/v1/verify-business", "method": "POST", "free_tier_included": True},
            {"path": "/v1/verify-address", "method": "POST", "free_tier_included": True},
            {"path": "/v1/trademark/search", "method": "GET", "free_tier_included": True},
        ],
        "limits": {"requests_per_minute": _RATE_LIMIT, "max_document_chars": 60000, "batch_max": 10},
        "data_sources": [
            {"name": "Korean address grammar (도로명주소 표기 규칙)", "mode": "offline"},
            {"name": "사업자등록번호 체크섬", "mode": "offline"},
            {"name": "국세청 사업자등록정보 상태조회", "mode": "live" if (os.environ.get("NTS_SERVICE_KEY") or os.environ.get("NARA_BID_KEY")) else "not_configured"},
            {"name": "KIPRIS Plus 상표 출원 속보", "mode": "live" if trademark.configured() else "not_configured"},
        ],
        "processing": "Responses contain normalized, derived fields only — no raw public-dataset records.",
    }


@app.post("/v1/normalize", tags=["normalize"],
          summary="Extract and normalize Korean document fields",
          description="Turns receipt, contract, invoice or notice text into structured JSON: road-name "
                      "and lot-number addresses, 사업자등록번호 with checksum, ISO dates, KRW amounts "
                      "(억/만/천 and 한글 금액), phones in E.164, company names, labelled fields, and "
                      "masked 주민등록번호/카드번호. Batch up to 10 documents per call.")
def v1_normalize(body: NormalizeRequest, request: Request,
                 zyla: str | None = Header(None, alias="X-Zyla-API-Key"),
                 rapid: str | None = Header(None, alias="X-RapidAPI-Proxy-Secret"),
                 rapid_user: str | None = Header(None, alias="X-RapidAPI-User"),
                 api_key: str | None = Header(None, alias="X-API-Key")) -> JSONResponse:
    _authorize(request, zyla, rapid, api_key)
    _rate_limit(_client_id(request, zyla, rapid_user, api_key))

    if body.texts:
        if len(body.texts) > 10:
            raise HTTPException(400, {"error": "batch_too_large", "message": "Max 10 documents per call."})
        docs = [normalize.normalize_document(t, body.options) for t in body.texts]
        return JSONResponse({
            "ok": True,
            "batch": True,
            "count": len(docs),
            "documents": docs,
            "warnings": [w for d in docs for w in d["warnings"]],
        })
    if not body.text or not body.text.strip():
        raise HTTPException(400, {"error": "empty_text", "message": "Send 'text' or 'texts'."})
    result = normalize.normalize_document(body.text, body.options)
    return JSONResponse(result)


@app.post("/v1/verify-business", tags=["verify"],
          summary="Verify a Korean business registration number",
          description="Checks the 10-digit 사업자등록번호 checksum offline and, when the National Tax "
                      "Service provider is configured, returns current status (계속/휴업/폐업), tax type "
                      "and optional 진위확인 with 대표자명 + 개업일자.")
def v1_verify_business(body: VerifyBusinessRequest, request: Request,
                       zyla: str | None = Header(None, alias="X-Zyla-API-Key"),
                       rapid: str | None = Header(None, alias="X-RapidAPI-Proxy-Secret"),
                       rapid_user: str | None = Header(None, alias="X-RapidAPI-User"),
                       api_key: str | None = Header(None, alias="X-API-Key")) -> JSONResponse:
    _authorize(request, zyla, rapid, api_key)
    _rate_limit(_client_id(request, zyla, rapid_user, api_key))
    if not body.business_number or not body.business_number.strip():
        raise HTTPException(400, {"error": "empty_business_number"})
    result = biznum.lookup(body.business_number, body.representative, body.start_date)
    result["ok"] = True
    return JSONResponse(result)


@app.post("/v1/verify-address", tags=["verify"],
          summary="Parse and validate a Korean address",
          description="Splits a road-name (도로명) or lot-number (지번) address into 시도/시군구/도로명/"
                      "건물번호/상세, returns a canonical single-line form and flags incomplete input.")
def v1_verify_address(body: VerifyAddressRequest, request: Request,
                      zyla: str | None = Header(None, alias="X-Zyla-API-Key"),
                      rapid: str | None = Header(None, alias="X-RapidAPI-Proxy-Secret"),
                      rapid_user: str | None = Header(None, alias="X-RapidAPI-User"),
                      api_key: str | None = Header(None, alias="X-API-Key")) -> JSONResponse:
    _authorize(request, zyla, rapid, api_key)
    _rate_limit(_client_id(request, zyla, rapid_user, api_key))
    if not body.address or not body.address.strip():
        raise HTTPException(400, {"error": "empty_address"})
    result = address_mod.normalize_address(body.address)
    result.setdefault("ok", True)
    return JSONResponse(result)


@app.get("/v1/trademark/search", tags=["trademark"],
         summary="Search Korean trademarks (KIPRIS)",
         description="Searches KIPRIS trademark data and returns normalized status slugs and a one-line "
                     "English summary per record.")
def v1_trademark_search(request: Request,
                        q: str = Query(..., description="상표명 또는 검색어", examples=["스타라이트"]),
                        page: int = Query(1, ge=1, le=50),
                        rows: int = Query(20, ge=1, le=50),
                        status: str | None = Query(None, description="filed|published|registered|refused|abandoned|expired"),
                        applicant: str | None = Query(None, description="출원인명"),
                        zyla: str | None = Header(None, alias="X-Zyla-API-Key"),
                        rapid: str | None = Header(None, alias="X-RapidAPI-Proxy-Secret"),
                        rapid_user: str | None = Header(None, alias="X-RapidAPI-User"),
                        api_key: str | None = Header(None, alias="X-API-Key")) -> JSONResponse:
    _authorize(request, zyla, rapid, api_key)
    _rate_limit(_client_id(request, zyla, rapid_user, api_key))
    if not q.strip():
        raise HTTPException(400, {"error": "empty_query"})
    result = trademark.search(q, page=page, rows=rows, status=status, applicant=applicant)
    code = 200 if result.get("ok") else 503
    return JSONResponse(result, status_code=code)


# ------------------------------------------------------------------ openapi

def _public_base() -> str:
    return os.environ.get("PUBLIC_BASE_URL", "https://starlight-apis.onrender.com").rstrip("/")


def _build_spec() -> dict:
    from fastapi.openapi.utils import get_openapi
    spec = get_openapi(
        title=app.title,
        version=app.version,
        description=app.description,
        routes=app.routes,
        servers=[{"url": _public_base(), "description": "Production"}],
        contact=app.contact,
        license_info=app.license_info,
    )
    spec["info"]["title"] = "Starlight Korean Data API"
    spec["info"]["description"] = (
        "Korean text and identity verification APIs in one place.\n\n"
        "- **/v1/normalize** — extract and normalize addresses, business numbers (checksum "
        "verified), dates, KRW amounts (including 한글 금액), phone numbers, company names "
        "and PII (masked) from any Korean document text.\n"
        "- **/v1/verify-business** — 10-digit 사업자등록번호 checksum plus National Tax "
        "Service status (계속/휴업/폐업) and tax type.\n"
        "- **/v1/verify-address** — road-name and lot-number address parsing, canonical form "
        "and grammar validation.\n"
        "- **/v1/trademark/search** — KIPRIS trademark search with normalized status and "
        "English summary.\n\n"
        "All responses are normalized, derived JSON."
    )
    spec["servers"] = [{"url": _public_base(), "description": "Production"}]
    spec.setdefault("components", {}).setdefault("securitySchemes", {}).update({
        "ZylaAPIKey": {"type": "apiKey", "in": "header", "name": "X-Zyla-API-Key",
                       "description": "Injected by Zyla API Hub."},
        "RapidAPIProxySecret": {"type": "apiKey", "in": "header", "name": "X-RapidAPI-Proxy-Secret",
                                "description": "Injected by RapidAPI."},
    })
    for path, ops in spec.get("paths", {}).items():
        if path.startswith("/v1/"):
            for op in ops.values():
                if isinstance(op, dict):
                    op.setdefault("security", [{"ZylaAPIKey": []}, {"RapidAPIProxySecret": []}])
    return spec


# Serve the customized spec at FastAPI's own /openapi.json (single source of truth).
def _custom_openapi() -> dict:
    if app.openapi_schema:
        return app.openapi_schema
    app.openapi_schema = _build_spec()
    return app.openapi_schema


app.openapi = _custom_openapi  # type: ignore[assignment]


@app.get("/", include_in_schema=False, response_class=HTMLResponse)
def index() -> str:
    health = healthz()
    rows = "".join(
        f"<tr><td><code>{e['method']}</code></td><td><code>{e['path']}</code></td>"
        f"<td>{'✅' if e['free_tier_included'] else '—'}</td></tr>"
        for e in meta()["endpoints"]
    )
    return f"""<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Starlight Korean Data APIs</title>
<style>
body{{font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Apple SD Gothic Neo",sans-serif;
margin:0;background:#0b1020;color:#e8ecf4}}
main{{max-width:760px;margin:0 auto;padding:56px 22px 80px}}
h1{{font-size:30px;letter-spacing:-.02em;margin:0 0 8px}}
p.lead{{color:#9fb0cc;margin:0 0 28px}}
code{{background:#151c33;padding:2px 6px;border-radius:6px;font-size:14px}}
table{{width:100%;border-collapse:collapse;margin:8px 0 28px}}
td{{padding:10px 8px;border-bottom:1px solid #1d2742}}
.tag{{display:inline-block;font-size:12px;color:#7ee0b0;border:1px solid #235a44;border-radius:999px;padding:2px 10px}}
a{{color:#8ab4ff}}
footer{{color:#6b7a96;font-size:13px}}
</style></head><body><main>
<span class="tag">live · v{health['version']}</span>
<h1>Starlight Korean Data APIs</h1>
<p class="lead">한국어 문서 정규화 · 사업자·주소 검증 · 상표 검색을 하나의 JSON API로.</p>
<table>{rows}</table>
<p>스펙: <a href="/openapi.json">/openapi.json</a> · 상태: <a href="/healthz">/healthz</a> · 문서: <a href="/docs">/docs</a></p>
<footer>Zyla API Hub · RapidAPI에서 호출하세요. 직접 호출은 X-API-Key가 필요합니다.<br>
hello@starlightweblab.com</footer>
</main></body></html>"""
