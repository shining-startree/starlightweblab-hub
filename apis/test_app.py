"""Local test-suite for the Starlight Korean Data APIs (no network needed)."""
from __future__ import annotations

import json

from app import address as addr
from app import biznum, normalize, trademark


def test_business_checksum():
    ok = biznum.normalize_business_number("124-81-00998")
    assert ok["valid"] is True, ok
    bad = biznum.normalize_business_number("124-81-00997")
    assert bad["valid"] is False, bad
    assert bad["reason"] == "checksum_mismatch"
    ten = biznum.normalize_business_number("2208116615")
    assert ten["checksum_ok"] is True, ten


def test_amounts():
    cases = {
        "합계: 1,234,567원": 1234567,
        "공급가액 2,000,000원": 2000000,
        "총액 1.2억원": 120000000,
        "보증금 3억 5천만원": 350000000,
        "12만원": 120000,
        "5천원": 5000,
        "일금 일억이천삼백만원정": 123000000,
        "일금 삼백오십만원정": 3500000,
    }
    for text, expected in cases.items():
        got = normalize.find_amounts(text)
        values = [a["value"] for a in got]
        assert expected in values, f"{text} → {values}"


def test_dates():
    cases = {
        "2024년 1월 2일": "2024-01-02",
        "2024.01.02": "2024-01-02",
        "2024-1-2": "2024-01-02",
        "계약일: 24.03.15": "2024-03-15",
        "20240315 발행": "2024-03-15",
    }
    for text, iso in cases.items():
        got = normalize.find_dates(text)
        assert any(d["iso"] == iso for d in got), f"{text} → {got}"
    assert normalize.find_dates("2023.02.30") == []  # impossible date


def test_phones():
    cases = {
        "02-123-4567": ("021234567", "landline_seoul"),
        "010-1234-5678": ("01012345678", "mobile"),
        "1588-1234": ("15881234", "tollfree"),
        "070-1234-5678": ("07012345678", "voip"),
    }
    for text, (digits, ptype) in cases.items():
        got = normalize.find_phones(text)
        assert got and got[0]["digits"] == digits, f"{text} → {got}"
        assert got[0]["type"] == ptype, f"{text} → {got[0]}"


def test_address_road():
    r = addr.normalize_address("서울특별시 강남구 테헤란로 123 4층")
    assert r["ok"] and r["parsed"]["type"] == "road", r
    p = r["parsed"]
    assert p["sido"] == "서울특별시"
    assert p["district"] == "강남구"
    assert p["road_name"] == "테헤란로"
    assert p["building_main"] == 123
    assert p["detail"] and "층" in p["detail"]
    assert p["normalized"] == "서울특별시 강남구 테헤란로 123 4층", p["normalized"]


def test_address_short_and_jibun():
    r = addr.normalize_address("인천광역시 서해구 청라동 123-4")
    assert r["ok"], r
    assert r["parsed"]["type"] == "jibun"
    assert r["parsed"]["lot_main"] == 123 and r["parsed"]["lot_sub"] == 4
    r2 = addr.normalize_address("경기도 성남시 분당구 판교역로 235")
    assert r2["parsed"]["city"] == "성남시"
    assert r2["parsed"]["district"] == "분당구"
    r3 = addr.normalize_address("그냥 아무 말입니다")
    assert r3["ok"] is False


def test_normalize_full_document():
    doc = """(주)스타라이트웹랩
서울특별시 강남구 테헤란로 123 삼성빌딩 4층
사업자등록번호: 124-81-00998
대표자: 홍길동
전화: 02-123-4567
계약일: 2024년 3월 15일
공급가액 2,000,000원
부가세 200,000원
합계 2,200,000원
"""
    out = normalize.normalize_document(doc)
    assert out["ok"]
    assert out["business_numbers"][0]["digits"] == "1248100998"
    assert out["business_numbers"][0]["valid"] is True
    assert out["addresses"][0]["road_name"] == "테헤란로"
    assert any(a["value"] == 2200000 for a in out["amounts"])
    assert out["fields"].get("business_number") == "124-81-00998"
    assert out["companies"] and out["companies"][0]["normalized"] == "주식회사 스타라이트웹랩"
    assert out["fields_resolved"]["contract_date"] == "2024-03-15"
    assert len(out["phones"]) == 1
    json.dumps(out, ensure_ascii=False)


def test_pii_masking():
    doc = "성명 홍길동 주민등록번호 900508-1234567 카드 1234-5678-9012-3456"
    out = normalize.normalize_document(doc)
    assert any(p["type"] == "rrn" for p in out["pii"])
    assert "900508-1******" in out["normalized_text"]
    assert "1234567" not in out["normalized_text"].split("900508")[-1][:12]
    raw = normalize.normalize_document(doc, {"redact_pii": False})
    assert "900508-1234567" in raw["normalized_text"]


def test_trademark_module_offline():
    if trademark.configured():
        return
    r = trademark.search("스타라이트")
    assert r["ok"] is False and r["error"] == "provider_not_configured"


def test_api_surface():
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    assert c.get("/healthz").json()["status"] == "ok"
    r = c.post("/v1/normalize", json={"text": "서울 강남구 테헤란로 123, 2024.1.2, 1,000원"})
    assert r.status_code == 200, r.text
    r = c.post("/v1/verify-business", json={"business_number": "1248100998"})
    assert r.status_code == 200 and r.json()["checksum_ok"] is True
    r = c.post("/v1/verify-address", json={"address": "서울특별시 강남구 테헤란로 123"})
    assert r.status_code == 200 and r.json()["parsed"]["building_main"] == 123
    spec = c.get("/openapi.json").json()
    assert spec["paths"]["/v1/normalize"]["post"]["security"]
    assert c.get("/").status_code == 200


if __name__ == "__main__":
    fails = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"PASS {name}")
            except AssertionError as e:
                fails += 1
                print(f"FAIL {name}: {e}")
    raise SystemExit(1 if fails else 0)
