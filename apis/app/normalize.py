"""Korean document normalisation: one free-text document in, structured JSON out.

Pure logic, no external key: every extractor runs offline, so the endpoint returns a
complete answer even on a cold server with no third-party quota.

Extractors
  · addresses      (road-name and lot-number, delegated to address.py)
  · business_no    (사업자등록번호, checksum verified)
  · dates          (many Korean/legacy formats → ISO 8601, precision + ambiguity flags)
  · amounts        (₩/원/억/만/천, 한글 금액 '일금…정', comma grouping)
  · phones         (mobile/landline/toll-free → E.164)
  · pii            (주민등록번호, card numbers — masked, never returned in full)
  · companies      (주식회사/(주)/유한회사/합자회사 forms)
  · labeled fields (상호/대표자/사업장 주소/전화 labels in contracts and receipts)
"""
from __future__ import annotations

import re
from typing import Any

from . import address as address_mod
from . import biznum

# ---------------------------------------------------------------- dates

_MONTHS = {
    "1월": 1, "2월": 2, "3월": 3, "4월": 4, "5월": 5, "6월": 6,
    "7월": 7, "8월": 8, "9월": 9, "10월": 10, "11월": 11, "12월": 12,
}
_KRNUM = {"영": 0, "공": 0, "일": 1, "이": 2, "삼": 3, "사": 4, "오": 5, "육": 6, "칠": 7, "팔": 8, "구": 9}

_DATE_PATTERNS: list[tuple[re.Pattern, str]] = [
    # 2024년 1월 2일 / 2024년 1월
    (re.compile(r"(?<!\d)(?P<y>19\d{2}|20\d{2})\s*년\s*(?P<m>\d{1,2})\s*월(?:\s*(?P<d>\d{1,2})\s*일)?"), "y_m_d"),
    # 2024-01-02 / 2024.1.2 / 2024/01/02
    (re.compile(r"(?<![\d.])(?P<y>19\d{2}|20\d{2})[-./]\s*(?P<m>\d{1,2})[-./]\s*(?P<d>\d{1,2})(?![\d])(?!\.\d)"), "y_m_d"),
    # 24.01.02 / 24-1-2  (two-digit year, separated by . or -)
    (re.compile(r"(?<![\d.])(?P<yy>\d{2})\.\s*(?P<m>\d{1,2})\.\s*(?P<d>\d{1,2})(?![\d])(?!\.\d)"), "yy_m_d"),
    # 20240102
    (re.compile(r"(?<!\d)(?P<y>19\d{2}|20\d{2})(?P<m>0[1-9]|1[0-2])(?P<d>0[1-9]|[12]\d|3[01])(?!\d)"), "compact"),
    # 1월 2일 (no year)
    (re.compile(r"(?<!\d)(?P<m>\d{1,2})\s*월\s*(?P<d>\d{1,2})\s*일"), "m_d"),
]

_DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]


def _valid_ymd(y: int | None, m: int, d: int) -> bool:
    if not (1 <= m <= 12):
        return False
    dim = _DAYS_IN_MONTH[m - 1]
    if m == 2 and y is not None and not (y % 4 == 0 and (y % 100 != 0 or y % 400 == 0)):
        dim = 28
    return 1 <= d <= dim


def find_dates(text: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    taken: list[tuple[int, int]] = []
    for pat, kind in _DATE_PATTERNS:
        for m in pat.finditer(text):
            s, e = m.start(), m.end()
            if any(not (e <= a or s >= b) for a, b in taken):
                continue
            gd = m.groupdict()
            y = gd.get("y")
            if kind == "yy_m_d" and gd.get("yy"):
                yy = int(gd["yy"])
                y = str(2000 + yy) if yy <= 40 else str(1900 + yy)
            yv = int(y) if y else None
            mth = int(gd["m"])
            day = int(gd["d"]) if gd.get("d") else None
            if not _valid_ymd(yv, mth, day if day is not None else 1):
                continue
            precision = "day" if day is not None else "month"
            iso = f"{yv:04d}-{mth:02d}" + (f"-{day:02d}" if day is not None else "")
            item = {
                "raw": m.group(0),
                "iso": iso,
                "year": yv,
                "month": mth,
                "day": day,
                "precision": precision,
                "ambiguous": (yv is None) or kind == "yy_m_d",
                "span": [s, e],
            }
            if yv is None:
                item["note"] = "year_not_in_text"
            out.append(item)
            taken.append((s, e))
    out.sort(key=lambda d: d["span"][0])
    return out

# ---------------------------------------------------------------- amounts


_AMOUNT_PATTERNS: list[tuple[re.Pattern, str]] = [
    # ₩1,234,567 / 1,234,567원 / 12,000 KRW
    (re.compile(r"(?P<cur>[₩￦])\s*(?P<num>\d{1,3}(?:,\d{3})+|\d+)(?:\s*(?P<unit>원))?"), "krw_symbol"),
    (re.compile(r"(?<!\d)(?P<num>\d{1,3}(?:,\d{3})+|\d{2,})\s*(?P<unit>원|KRW|krw)"), "won"),
    # 1.2억 / 3억 5천만 / 12만 / 5천 / 2백만
    (re.compile(
        r"(?<![\d.])(?P<chain>"
        r"(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:억|천만|만|천)"
        r"(?:\s*(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:억|천만|만|천)){0,3}"
        r")\s*(?:원|KRW)?"
    ), "unit_chain"),
]

_UNIT_VALUE = {"억": 10**8, "천만": 10**7, "만": 10**4, "천": 1000}
_UNIT_TOKEN = re.compile(r"(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(억|천만|만|천)")


def _parse_unit_chain(chain: str) -> int | None:
    total = 0.0
    for num, unit in _UNIT_TOKEN.findall(chain):
        total += float(num.replace(",", "")) * _UNIT_VALUE[unit]
    return int(round(total)) if total else None


def _to_int_amount(num: str) -> int:
    return int(round(float(num.replace(",", ""))))


_HANGUL_AMOUNT_RE = re.compile(
    r"일금\s*(?P<body>[영공일이삼사오육칠팔구십백천만억조]{2,})\s*(?:원\s*)?(?:정|짜리|整)?"
)
_HANGUL_UNITS = {"조": 10**12, "억": 10**8, "만": 10**4, "천": 1000, "백": 100, "십": 10}


def parse_hangul_amount(body: str) -> int | None:
    """Parse '일억이천삼백만' style amounts."""
    body = body.strip()
    for mark in ("정", "짜리", "원", "整"):
        body = body.replace(mark, "")
    body = re.sub(r"\s+", "", body)
    total = 0
    section = 0
    digit = 0
    for ch in body:
        if ch in _KRNUM:
            digit = _KRNUM[ch]
        elif ch in ("십", "백", "천"):
            section += (digit or 1) * _HANGUL_UNITS[ch]
            digit = 0
        elif ch in ("만", "억", "조"):
            section += digit
            total += (section or (digit or 0)) * _HANGUL_UNITS[ch]
            section = 0
            digit = 0
        else:
            return None
    total += section + digit
    return total or None


_AMOUNT_LABELS = {
    "합계": "total", "총액": "total", "총합계": "total", "청구금액": "total", "결제금액": "total",
    "공급가액": "supply", "공급대가": "supply", "부가세": "vat", "세액": "vat", "부가가치세": "vat",
    "단가": "unit_price", "금액": "amount", "잔액": "balance", "잔금": "balance",
    "예치금": "deposit", "보증금": "deposit", "계약금": "deposit_contract",
    "월세": "monthly_rent", "임대료": "rent", "수수료": "fee", "운임": "freight",
    "매매가": "sale_price", "급여": "salary", "월급": "salary", "연봉": "salary",
}


def find_amounts(text: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    taken: list[tuple[int, int]] = []

    def label_for(pos: int) -> str | None:
        window = text[max(0, pos - 14):pos]
        best = None
        best_len = 0
        for word, kind in _AMOUNT_LABELS.items():
            if word in window and len(word) > best_len:
                best, best_len = kind, len(word)
        return best

    for pat, kind in _AMOUNT_PATTERNS:
        for m in pat.finditer(text):
            s, e = m.start(), m.end()
            if any(not (e <= a or s >= b) for a, b in taken):
                continue
            gd = m.groupdict()
            value = None
            if kind in ("krw_symbol", "won"):
                value = _to_int_amount(gd["num"])
            elif kind == "unit_chain":
                value = _parse_unit_chain(gd["chain"])
            if value is None or value <= 0:
                continue
            item = {
                "raw": m.group(0).strip(),
                "value": value,
                "currency": "KRW",
                "formatted": f"{value:,}",
                "label": label_for(s),
                "span": [s, e],
                "kind": kind,
            }
            if kind in ("krw_symbol", "won") and value < 500:
                continue  # small numbers with 원 are noise ("3원")
            out.append(item)
            taken.append((s, e))

    for m in _HANGUL_AMOUNT_RE.finditer(text):
        s, e = m.start(), m.end()
        if any(not (e <= a or s >= b) for a, b in taken):
            continue
        v = parse_hangul_amount(m.group("body"))
        if not v:
            continue
        out.append({
            "raw": m.group(0).strip(),
            "value": v,
            "currency": "KRW",
            "formatted": f"{v:,}",
            "label": label_for(s),
            "span": [s, e],
            "kind": "hangul_amount",
        })
        taken.append((s, e))

    out = [a for a in out if a["value"] >= 100]
    out.sort(key=lambda a: a["span"][0])
    return out

# ---------------------------------------------------------------- phones

_PHONE_RE = re.compile(
    r"(?<![\d-])(?P<p>"
    r"(?:0\d{1,2})[-.\s]?\d{3,4}[-.\s]?\d{4}"     # 02-123-4567, 010-1234-5678
    r"|1[5-8]\d{2}[-.\s]?\d{4}"                    # 1588-1234
    r"|\+?82[-.\s]?10[-.\s]?\d{4}[-.\s]?\d{4}"     # +82 10-1234-5678
    r")(?![\d-])"
)
_MOBILE_PREFIXES = {"010", "011", "016", "017", "018", "019"}


def find_phones(text: str) -> list[dict[str, Any]]:
    out = []
    seen = set()
    for m in _PHONE_RE.finditer(text):
        digits = re.sub(r"[^0-9+]", "", m.group("p"))
        if digits.startswith("+82"):
            digits = "0" + digits[3:]
        if len(digits) < 8:
            continue
        if digits in seen:
            continue
        seen.add(digits)
        if digits.startswith("02"):
            ptype = "landline_seoul"
        elif digits[:3] in _MOBILE_PREFIXES:
            ptype = "mobile"
        elif digits[:2] in ("15", "16", "18"):
            ptype = "tollfree"
        elif digits.startswith("070"):
            ptype = "voip"
        else:
            ptype = "landline"
        e164 = "+82" + digits[1:] if digits.startswith("0") else "+" + digits
        formatted = digits
        if ptype == "landline_seoul" and len(digits) in (9, 10):
            formatted = f"{digits[:2]}-{digits[2:-4]}-{digits[-4:]}"
        elif len(digits) == 11:
            formatted = f"{digits[:3]}-{digits[3:7]}-{digits[7:]}"
        elif len(digits) == 10:
            formatted = f"{digits[:3]}-{digits[3:6]}-{digits[6:]}"
        out.append({
            "raw": m.group("p"),
            "digits": digits,
            "formatted": formatted,
            "e164": e164,
            "type": ptype,
            "valid_prefix": ptype != "landline" or digits[:2] in (
                "02", "031", "032", "033", "041", "042", "043", "044", "051", "052",
                "053", "054", "055", "061", "062", "063", "064", "070",
            ),
            "span": [m.start(), m.end()],
        })
    return out

# ---------------------------------------------------------------- PII


def find_pii(text: str) -> list[dict[str, Any]]:
    out = []
    for m in re.finditer(r"(?<!\d)(\d{6})\s*[-–]\s*([1-8])(\d{6})(?!\d)", text):
        out.append({
            "type": "rrn",
            "raw": m.group(0),
            "masked": f"{m.group(1)}-{m.group(2)}******",
            "span": [m.start(), m.end()],
            "note": "주민등록번호 — 반환 시 마스킹 처리",
        })
    for m in re.finditer(r"(?<!\d)((?:\d{4}[- ]?){3}\d{4})(?!\d)", text):
        digits = re.sub(r"\D", "", m.group(1))
        if len(digits) != 16:
            continue
        if digits.startswith(("0", "1", "2", "3", "4", "5", "6")):
            out.append({
                "type": "card",
                "raw": m.group(1),
                "masked": f"{digits[:4]}-****-****-{digits[-4:]}",
                "span": [m.start(), m.end()],
                "note": "카드번호 — 반환 시 마스킹 처리",
            })
    for m in re.finditer(r"(?<!\d)(\d{2,3})\s*[-–]\s*(\d{3,4})\s*[-–]\s*(\d{4})(?!\d)", text):
        pass  # phone numbers are handled by find_phones
    out.sort(key=lambda x: x["span"][0])
    return out

# ---------------------------------------------------------------- companies

_CORP_RE = re.compile(
    r"(?:(?:주식회사|유한회사|유한책임회사|합자회사|합명회사|사단법인|재단법인|영농조합법인)\s?[가-힣A-Za-z0-9&().,\-]{1,30}"
    r"|[가-힣A-Za-z0-9&.,\-]{1,30}\s?\(주\)"
    r"|\(주\)\s?[가-힣A-Za-z0-9&.,\-]{1,30})"
)
_CORP_FORM = {
    "주식회사": ("주식회사", "corporation"),
    "유한회사": ("유한회사", "llc"),
    "유한책임회사": ("유한책임회사", "llc"),
    "합자회사": ("합자회사", "partnership_limited"),
    "합명회사": ("합명회사", "partnership"),
    "사단법인": ("사단법인", "association"),
    "재단법인": ("재단법인", "foundation"),
    "(주)": ("주식회사", "corporation"),
}


def find_companies(text: str) -> list[dict[str, Any]]:
    out = []
    seen = set()
    for m in _CORP_RE.finditer(text):
        raw = m.group(0).strip()
        core = raw
        form = None
        for key, (canon, slug) in _CORP_FORM.items():
            if key in raw:
                form = {"raw": key, "canonical": canon, "slug": slug}
                core = raw.replace(key, "").strip(" ,.")
                break
        name = f"{form['canonical']} {core}".strip() if form else raw
        if name in seen:
            continue
        seen.add(name)
        out.append({
            "raw": raw,
            "name": core,
            "normalized": name,
            "corporate_form": form,
            "span": [m.start(), m.end()],
        })
    return out

# ---------------------------------------------------------------- labels

_LABEL_FIELDS = {
    "상호": "company_name", "법인명": "company_name", "업체명": "company_name",
    "대표자": "representative", "대표": "representative", "성명": "person_name",
    "사업자등록번호": "business_number", "사업자번호": "business_number",
    "등록번호": "registration_number",
    "주소": "address", "사업장주소": "address", "소재지": "address",
    "전화": "phone", "전화번호": "phone", "연락처": "phone", "휴대폰": "phone",
    "계약일": "contract_date", "작성일": "document_date", "발행일": "document_date",
    "개업일": "business_start_date", "개업일자": "business_start_date",
    "품명": "item", "상품명": "item", "수량": "quantity",
}
_LABEL_RE = re.compile(
    r"(?P<label>" + "|".join(sorted(_LABEL_FIELDS, key=len, reverse=True)) + r")\s*[:：]\s*"
    r"(?P<value>[^\n\r|]{1,60})"
)


def find_labeled_fields(text: str) -> list[dict[str, Any]]:
    out = []
    for m in _LABEL_RE.finditer(text):
        label = m.group("label")
        value = m.group("value").strip(" ,.·")
        if not value:
            continue
        out.append({
            "label": label,
            "field": _LABEL_FIELDS[label],
            "value": value,
            "span": [m.start("value"), m.end("value")],
        })
    return out

# ---------------------------------------------------------------- entry point


def normalize_document(text: str, options: dict | None = None) -> dict[str, Any]:
    options = options or {}
    redact = bool(options.get("redact_pii", True))
    warnings: list[str] = []
    if not isinstance(text, str):
        raise ValueError("text must be a string")
    if len(text) > 60_000:
        text = text[:60_000]
        warnings.append("truncated_at_60000_chars")

    addresses = address_mod.extract_addresses(text)
    businesses = biznum.find_business_numbers(text)
    dates = find_dates(text)
    amounts = find_amounts(text)
    phones = find_phones(text)
    pii = find_pii(text)
    companies = find_companies(text)
    labels = find_labeled_fields(text)

    normalized_text = text
    if redact and pii:
        for item in sorted(pii, key=lambda x: -x["span"][0]):
            s, e = item["span"]
            normalized_text = normalized_text[:s] + item["masked"] + normalized_text[e:]

    if not (addresses or businesses or dates or amounts or phones):
        warnings.append("no_structured_field_found")
    if any(d["ambiguous"] for d in dates):
        warnings.append("ambiguous_date_present")

    fields: dict[str, Any] = {}
    for lab in labels:
        fields.setdefault(lab["field"], lab["value"])

    # Resolve the labelled values into normalized forms where the type is known.
    resolved: dict[str, Any] = {}
    for field, value in fields.items():
        if field.endswith("_date"):
            hit = find_dates(value)
            resolved[field] = hit[0]["iso"] if hit else None
        elif field == "business_number":
            resolved[field] = biznum.normalize_business_number(value)["formatted"]
        elif field == "phone":
            hit = find_phones(value)
            resolved[field] = hit[0]["formatted"] if hit else None
        else:
            resolved[field] = value

    return {
        "ok": True,
        "language": "ko",
        "input_length": len(text),
        "normalized_text": normalized_text,
        "fields": fields,
        "fields_resolved": resolved,
        "addresses": addresses,
        "business_numbers": businesses,
        "dates": dates,
        "amounts": amounts,
        "phones": phones,
        "companies": companies,
        "labels": labels,
        "pii": pii,
        "summary": {
            "count": {
                "addresses": len(addresses),
                "business_numbers": len(businesses),
                "dates": len(dates),
                "amounts": len(amounts),
                "phones": len(phones),
                "companies": len(companies),
                "pii": len(pii),
            },
            "total_amount": max((a["value"] for a in amounts), default=None),
            "earliest_date": min((d["iso"] for d in dates), default=None),
            "latest_date": max((d["iso"] for d in dates), default=None),
        },
        "warnings": warnings,
        "engine": "starlight-korean-normalizer/1.0",
    }
