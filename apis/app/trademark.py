"""KIPRIS (Korean IP Rights Information Service) trademark search adapter.

KIPRIS Plus exposes trademark data as XML. This module asks for the advanced search,
parses the XML defensively (tags differ per product), and returns a normalized,
English-summarised structure:

    { application_number, trademark_name, status, status_slug, application_date,
      applicant, class_codes, register_number, publication_number, url }

The raw XML is never returned; only normalized fields, so the response is a processed
derivative rather than a re-publication of the public dataset.
"""
from __future__ import annotations

import os
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from typing import Any

BASE = "https://plus.kipris.or.kr/openapi/rest"
SEARCH_PATH = "/trademarkInfoSearchService/getAdvancedSearch"

# KIPRIS status labels → english slug used by the API
STATUS_MAP = {
    "출원": "filed", "공고": "published", "등록": "registered", "거절": "refused",
    "포기": "abandoned", "무효": "invalidated", "취하": "withdrawn", "소멸": "expired",
    "등록결정": "registration_decided", "심사중": "under_examination",
}
STATUS_QUERY = {
    "filed": "출원", "published": "공고", "registered": "등록", "refused": "거절",
    "abandoned": "포기", "invalidated": "무효", "withdrawn": "취하", "expired": "소멸",
}


def key() -> str | None:
    for name in ("KIPRIS_API_KEY", "KIPRIS_KEY", "KIPRIS_ACCESS_KEY"):
        v = os.environ.get(name)
        if v:
            return v
    return None


def configured() -> bool:
    return bool(key())


def _text(node: ET.Element, *names: str) -> str | None:
    for name in names:
        el = node.find(name)
        if el is not None and (el.text or "").strip():
            return el.text.strip()
        for child in node:
            if child.tag.lower().endswith(name.lower()) and (child.text or "").strip():
                return child.text.strip()
    return None


def _flatten(node: ET.Element) -> dict[str, str]:
    out: dict[str, str] = {}
    for name in ("applicationNumber", "trademarkName", "trademarkNameEng", "applicationDate",
                 "applicantName", "registrationNumber", "registrationDate", "publicationNumber",
                 "publicationDate", "status", "classCode", "goodsName", "viennaCode",
                 "trademarkType", "lastFinalDecision", "drawingName"):
        v = _text(node, name)
        if v:
            out[name] = v
    return out


def _status_slug(text: str | None) -> str | None:
    if not text:
        return None
    for ko, slug in STATUS_MAP.items():
        if ko in text:
            return slug
    return None


def _english_summary(name: str | None, status: str | None, applicant: str | None,
                     classes: str | None) -> dict[str, Any]:
    parts = []
    if name:
        parts.append(f'Trademark "{name}"')
    if status:
        parts.append(f"is currently {STATUS_MAP.get(status, status)} ({status})")
    if applicant:
        parts.append(f"filed by {applicant}")
    if classes:
        parts.append(f"covering class(es) {classes}")
    summary = ", ".join(parts) if parts else "No trademark record matched."
    return {
        "en": summary[:400],
        "ko": " ".join(p for p in [
            f'상표 "{name}"' if name else None,
            f"상태 {status}" if status else None,
            f"출원인 {applicant}" if applicant else None,
            f"상품류 {classes}" if classes else None,
        ] if p)[:400],
    }


def _parse_xml(xml_text: str) -> tuple[list[dict], dict]:
    meta: dict[str, Any] = {}
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return [], {"parse_error": True}

    total = None
    for tag in ("totalCount", "TotalCount", "resultCode", "resultMsg"):
        v = _text(root, tag)
        if v:
            meta[tag[0].lower() + tag[1:]] = v
    if meta.get("totalCount", "").isdigit():
        total = int(meta["totalCount"])
    meta["total"] = total

    rows: list[dict] = []
    for el in root.iter():
        tag = el.tag.lower()
        if tag in ("trademarksearchinfo", "trademarkinfo", "searchresult", "item", "row", "result"):
            flat = _flatten(el)
            if flat.get("applicationNumber") or flat.get("trademarkName"):
                rows.append(flat)
    # De-duplicate by application number
    seen = set()
    uniq = []
    for r in rows:
        k = r.get("applicationNumber") or r.get("trademarkName")
        if k in seen:
            continue
        seen.add(k)
        uniq.append(r)
    return uniq, meta


def search(query: str, page: int = 1, rows: int = 20, status: str | None = None,
           applicant: str | None = None) -> dict[str, Any]:
    k = key()
    params: dict[str, str] = {
        "accessKey": k or "",
        "trademarkName": query,
        "pageNo": str(max(1, page)),
        "numOfRows": str(max(1, min(rows, 50))),
        "searchType": "1",
    }
    if applicant:
        params["applicantName"] = applicant
    if status:
        ko = STATUS_QUERY.get(status, status)
        params["status"] = ko

    if not k:
        return {
            "ok": False,
            "error": "provider_not_configured",
            "message": "Trademark search needs a KIPRIS Plus access key (KIPRIS_API_KEY). "
                       "The endpoint is implemented and tested; register the key to serve live data.",
            "query": query,
            "results": [],
        }

    url = f"{BASE}{SEARCH_PATH}?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "starlight-apis/1.0",
                                               "Accept": "application/xml,text/xml,*/*"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            xml_text = r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return {"ok": False, "error": "upstream_http_error", "status": e.code,
                "query": query, "results": []}
    except Exception as e:
        return {"ok": False, "error": "upstream_unreachable", "detail": str(e)[:200],
                "query": query, "results": []}

    rows_raw, meta = _parse_xml(xml_text)
    if meta.get("parse_error"):
        return {"ok": False, "error": "upstream_parse_error", "query": query, "results": []}
    code = str(meta.get("resultCode") or "")
    if code and code not in ("00", "0", ""):
        return {"ok": False, "error": "upstream_result_code", "code": code,
                "message": meta.get("resultMsg"), "query": query, "results": []}

    results = []
    for r in rows_raw:
        status_txt = r.get("status") or r.get("lastFinalDecision")
        results.append({
            "application_number": r.get("applicationNumber"),
            "trademark_name": r.get("trademarkName"),
            "trademark_name_en": r.get("trademarkNameEng"),
            "status": status_txt,
            "status_slug": _status_slug(status_txt),
            "application_date": _iso(r.get("applicationDate")),
            "registration_number": r.get("registrationNumber"),
            "publication_number": r.get("publicationNumber"),
            "applicant": r.get("applicantName"),
            "class_codes": sorted(set(re.findall(r"\d{1,2}", r.get("classCode") or ""))),
            "summary": _english_summary(r.get("trademarkName"), status_txt,
                                        r.get("applicantName"), r.get("classCode")),
        })

    return {
        "ok": True,
        "query": query,
        "page": page,
        "rows": len(results),
        "total": meta.get("total"),
        "results": results,
        "source": "KIPRIS Plus 상표 출원 속보 (지식재산처)",
        "normalized": True,
    }


def _iso(v: str | None) -> str | None:
    if not v:
        return None
    digits = re.sub(r"[^0-9]", "", v)
    if len(digits) == 8:
        return f"{digits[:4]}-{digits[4:6]}-{digits[6:]}"
    return v
