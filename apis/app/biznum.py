"""Korean business registration number (사업자등록번호) validation and NTS lookup.

The checksum is computed locally (100% offline). When a public-data key is configured,
the same call also asks the National Tax Service 진위확인 / 상태조회 service and returns
the normalized verdict (계속사업자/휴업/폐업) instead of the raw response.
"""
from __future__ import annotations

import os
import re
import urllib.error
import urllib.parse
import urllib.request

_BNUM_RE = re.compile(r"(?<!\d)(\d{3})\s*[-–]?\s*(\d{2})\s*[-–]?\s*(\d{5})(?!\d)")

# NTS status codes returned by /api/nts-businessman/v1/status
NTS_STATUS = {
    "01": ("계속사업자", "active"),
    "02": ("휴업사업자", "suspended"),
    "03": ("폐업사업자", "closed"),
    "04": ("신규사업자", "new"),
}

NTS_TRBU = {
    "01": ("부가가치세 일반과세자", "general"),
    "02": ("부가가치세 간이과세자", "simplified"),
    "03": ("부가가치세 과세특례자", "special"),
    "04": ("부가가치세 면세사업자", "exempt"),
    "05": ("수익사업을 하지 않는 비영리법인 및 국가기관 등", "nonprofit"),
    "06": ("부가가치세 일반과세자(세금계산서 발급)", "general"),
    "07": ("부가가치세 간이과세자(세금계산서 발급)", "simplified"),
    "08": ("속칭자료 없음", "unknown"),
}


def checksum_ok(digits: str) -> tuple[bool, int, int]:
    """Return (ok, expected_check_digit, actual_check_digit) for a 10-digit number."""
    if len(digits) != 10 or not digits.isdigit():
        raise ValueError("business number must be 10 digits")
    weights = (1, 3, 7, 1, 3, 7, 1, 3, 5)
    total = 0
    for i, w in enumerate(weights):
        total += int(digits[i]) * w
    total += (int(digits[8]) * 5) // 10
    expected = (10 - (total % 10)) % 10
    return expected == int(digits[9]), expected, int(digits[9])


def normalize_business_number(raw: str) -> dict:
    """Normalize an input string to 123-45-67890 and report checksum validity."""
    cleaned = re.sub(r"[^0-9]", "", raw or "")
    if len(cleaned) != 10:
        return {
            "raw": raw,
            "digits": cleaned,
            "formatted": None,
            "valid": False,
            "checksum_ok": False,
            "reason": "length_not_10",
        }
    ok, expected, actual = checksum_ok(cleaned)
    return {
        "raw": raw,
        "digits": cleaned,
        "formatted": f"{cleaned[:3]}-{cleaned[3:5]}-{cleaned[5:]}",
        "valid": ok,
        "checksum_ok": ok,
        "check_digit": actual,
        "expected_check_digit": expected,
        "reason": "ok" if ok else "checksum_mismatch",
    }


def find_business_numbers(text: str) -> list[dict]:
    out = []
    seen = set()
    for m in _BNUM_RE.finditer(text):
        digits = "".join(m.groups())
        if digits in seen:
            continue
        seen.add(digits)
        item = normalize_business_number(digits)
        item["span"] = [m.start(), m.end()]
        out.append(item)
    return out


def _key() -> str | None:
    for name in ("NTS_SERVICE_KEY", "NARA_BID_KEY", "DATA_GO_KR_KEY"):
        v = os.environ.get(name)
        if v:
            return v
    return None


def _post(url: str, body: str) -> dict:
    req = urllib.request.Request(
        url, data=body.encode("utf-8"),
        headers={"Content-Type": "application/json", "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=12) as r:
        return __import__("json").loads(r.read().decode("utf-8", "replace"))


def lookup(business_number: str, representative: str | None = None,
           start_date: str | None = None) -> dict:
    """Checksum verdict plus, when a key exists and identity fields are given, the NTS verdict."""
    item = normalize_business_number(business_number)
    result = {
        "input": business_number,
        "business_number": item["formatted"],
        "checksum_ok": item["checksum_ok"],
        "valid_number": item["valid"],
        "verification": {"mode": "checksum"},
        "status": None,
        "tax_type": None,
        "warnings": [],
    }
    if not item["checksum_ok"]:
        result["warnings"].append("checksum_mismatch")

    key = _key()
    if not key:
        result["verification"]["mode"] = "checksum"
        result["warnings"].append("status_provider_not_configured")
        return result

    q = urllib.parse.quote(key, safe="")

    # Status lookup needs only the number.
    try:
        data = _post(
            f"https://api.odcloud.kr/api/nts-businessman/v1/status?serviceKey={q}&returnType=JSON",
            '{"b_no":["%s"]}' % item["digits"],
        )
        rows = data.get("data") or []
        row = rows[0] if rows else {}
        code = str(row.get("b_stt_cd") or "")
        label, slug = NTS_STATUS.get(code, (row.get("b_stt") or None, None))
        result["status"] = {
            "code": code or None,
            "label": label,
            "slug": slug,
            "text": row.get("b_stt") or None,
            "closed_at": row.get("end_dt") or None,
        }
        trbu = str(row.get("tax_type_cd") or "")
        tlabel, tslug = NTS_TRBU.get(trbu, (row.get("tax_type") or None, None))
        result["tax_type"] = {"code": trbu or None, "label": tlabel, "slug": tslug}
        result["verification"]["mode"] = "nts_status"
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:300]
        result["warnings"].append(f"nts_status_error:{e.code}")
        result["verification"]["error"] = detail
    except Exception as e:  # network/timeout
        result["warnings"].append("nts_status_unreachable")
        result["verification"]["error"] = str(e)[:200]

    # 진위확인 additionally needs 대표자명 + 개업일자.
    if representative and start_date:
        body = {
            "businesses": [{
                "b_no": item["digits"],
                "start_dt": re.sub(r"[^0-9]", "", start_date),
                "p_nm": representative.strip(),
                "p_nm2": "",
                "b_nm": "",
                "corp_no": "",
                "b_sector": "",
                "b_type": "",
                "b_adr": "",
            }]
        }
        try:
            import json as _json
            data = _post(
                f"https://api.odcloud.kr/api/nts-businessman/v1/validate?serviceKey={q}&returnType=JSON",
                _json.dumps(body, ensure_ascii=False),
            )
            rows = data.get("data") or []
            row = rows[0] if rows else {}
            valid_flag = str(row.get("valid") or "").upper()
            result["verification"]["identity"] = {
                "valid": valid_flag == "01" or valid_flag == "TRUE",
                "code": row.get("valid") or None,
                "message": row.get("valid_msg") or None,
            }
            result["verification"]["mode"] = "nts_validate"
        except urllib.error.HTTPError as e:
            result["warnings"].append(f"nts_validate_error:{e.code}")
        except Exception:
            result["warnings"].append("nts_validate_unreachable")
    return result
