"""Korean address parsing, normalization and validation — pure logic, no external API.

Handles road-name addresses (도로명주소) and lot-number addresses (지번주소), with the
administrative prefix (시도/시군구) found either in the same string or a few characters
to the left, plus building detail (층/호/동/비공식 지번 in parentheses).

The output is a *normalized* structure, not a copy of any public dataset: every field is
derived by parsing the input text and checked against Korean address grammar rules.
"""
from __future__ import annotations

import re
from typing import Any

# Official first-level names (2026). Key = accepted spelling, value = canonical form.
SIDO: dict[str, str] = {
    "서울특별시": "서울특별시", "서울시": "서울특별시", "서울": "서울특별시",
    "부산광역시": "부산광역시", "부산시": "부산광역시", "부산": "부산광역시",
    "대구광역시": "대구광역시", "대구시": "대구광역시", "대구": "대구광역시",
    "인천광역시": "인천광역시", "인천시": "인천광역시", "인천": "인천광역시",
    "광주광역시": "광주광역시", "광주시": "광주광역시", "광주": "광주광역시",
    "대전광역시": "대전광역시", "대전시": "대전광역시", "대전": "대전광역시",
    "울산광역시": "울산광역시", "울산시": "울산광역시", "울산": "울산광역시",
    "세종특별자치시": "세종특별자치시", "세종시": "세종특별자치시", "세종": "세종특별자치시",
    "경기도": "경기도", "경기": "경기도",
    "강원특별자치도": "강원특별자치도", "강원도": "강원특별자치도", "강원": "강원특별자치도",
    "충청북도": "충청북도", "충북": "충청북도",
    "충청남도": "충청남도", "충남": "충청남도",
    "전북특별자치도": "전북특별자치도", "전라북도": "전북특별자치도", "전북": "전북특별자치도",
    "전라남도": "전라남도", "전남": "전라남도",
    "경상북도": "경상북도", "경북": "경상북도",
    "경상남도": "경상남도", "경남": "경상남도",
    "제주특별자치도": "제주특별자치도", "제주도": "제주특별자치도", "제주": "제주특별자치도",
}

_SIDO_ALT = "(?:" + "|".join(sorted((re.escape(k) for k in SIDO), key=len, reverse=True)) + ")"

# Road name: name part + 로/길/대로 (+ optional 번길/길 branch), then building number.
_ROAD_CORE = (
    r"[가-힣]{1,14}"
    r"(?:대로|로|길)"
    r"(?:\d{1,4}번?길)?"
)
_ROAD_FULL = re.compile(
    r"""(?P<anchor>(?P<road>%(road)s)\s*(?P<main>\d{1,5})(?:\s*-\s*(?P<sub>\d{1,5}))?(?:번지)?)
        (?!\d)""" % {"road": _ROAD_CORE},
    re.X,
)

# Administrative prefix that may sit right before the road name (up to ~30 chars back).
_PREFIX_TAIL = re.compile(
    r"(?P<sido>%(sido)s)?\s*"
    r"(?:(?P<sgg1>[가-힣]{1,7}(?:특별자치시|광역시|특별시|시)))?\s*"
    r"(?:(?P<sgg2>[가-힣]{1,7}(?:군)))?\s*"
    r"(?:(?P<sgg3>[가-힣]{1,7}(?:구)))?\s*"
    r"(?:(?P<dong>[가-힣]{1,10}(?:동|읍|면|리|가)\d{0,2}))?\s*$" % {"sido": _SIDO_ALT}
)

# Building detail after the address: 3층 / 101호 / 3층 401호 / B01호 / 101동 402호
_DETAIL_RE = re.compile(
    r"^\s*,?\s*(?P<detail>"
    r"(?:[A-Za-z]?\d{1,4}동)?\s*"
    r"(?:(?:[가-힣A-Za-z0-9]{1,12}(?:빌딩|타워|센터|프라자|상가|오피스텔|별관))?\s*"
    r"(?:[A-Za-z]?\d{1,4}호|[A-Za-z]?\d{1,3}층|지하\s?\d{1,3}층|[A-Za-z]?\d{1,3}층\s?\d{1,4}호))"
    r"[^\n,]{0,12}"
    r")"
)

# Parenthesised lot number often glued to a road address: (역삼동 123-4)
_PAREN_JIBUN = re.compile(
    r"^\s*\((?P<inner>[가-힣]{1,10}(?:동|읍|면|리|가)\s*(?:산\s*)?\d{1,5}(?:\s*-\s*\d{1,5})?)\)"
)

# Lot-number address: needs an administrative token (동/읍/면/리/가) before the number,
# so bare numbers in a document are never mistaken for an address.
_JIBUN_FULL = re.compile(
    r"""(?P<anchor>
          (?:(?<![\d-])(?:산\s?)?(?P<jmain>\d{1,5})(?:\s*-\s*(?P<jsub>\d{1,5}))?)
        )
        (?![\d-])""",
    re.X,
)
_JIBUN_PREFIX = re.compile(
    r"(?P<sido>%(sido)s)?\s*"
    r"(?:(?P<sgg1>[가-힣]{1,7}(?:특별자치시|광역시|특별시|시)))?\s*"
    r"(?:(?P<sgg2>[가-힣]{1,7}(?:군)))?\s*"
    r"(?:(?P<sgg3>[가-힣]{1,7}(?:구)))?\s*"
    r"(?:(?P<dong>[가-힣]{1,10}(?:동|읍|면|리|가)\d{0,2}))?\s*$"
    % {"sido": _SIDO_ALT}
)

_ROAD_SUFFIXES = ("대로", "로", "길")


def _road_name_too_short(road_name: str) -> bool:
    """True when the name is only a suffix ('로', '대로') with no distinguishing part."""
    for suf in _ROAD_SUFFIXES:
        if road_name == suf:
            return True
        if road_name.endswith(suf) and len(road_name) - len(suf) < 1:
            return True
    return False


def _canon_sido(raw: str | None) -> str | None:
    if not raw:
        return None
    return SIDO.get(raw.strip())


def _parse_prefix(before: str) -> dict[str, Any]:
    """Read 시도/시군구/동 from the text right before an address anchor."""
    window = before[-40:]
    m = _PREFIX_TAIL.search(window)
    out: dict[str, Any] = {}
    if not m:
        return out
    out["sido"] = _canon_sido(m.group("sido"))
    out["city"] = m.group("sgg1") or None
    out["county"] = m.group("sgg2") or None
    out["district"] = m.group("sgg3") or None
    out["dong"] = m.group("dong") or None
    # Normalise full-city names: 인천광역시 as sgg1 means the 시도 slot was split.
    if out.get("city") and not out.get("sido"):
        canon = _canon_sido(out["city"])
        if canon:
            out["sido"] = canon
            out["city"] = None
    if out.get("city") and out["city"].endswith("시") and out["city"] in ("서울시", "부산시"):
        out["city"] = None
    return {k: v for k, v in out.items() if v}


def _clean_road(road: str) -> str:
    road = re.sub(r"\s+", "", road)
    return road


def parse_address(candidate: str) -> dict[str, Any] | None:
    """Parse a single address string. Returns None when it does not look like one."""
    text = candidate.strip()
    if not text or len(text) < 6:
        return None
    issues: list[str] = []

    road = _ROAD_FULL.search(text)
    if road:
        prefix = _parse_prefix(text[: road.start("anchor")])
        road_name = _clean_road(road.group("road"))
        main = int(road.group("main"))
        sub = int(road.group("sub")) if road.group("sub") else None
        if not (prefix.get("sido") or prefix.get("city") or prefix.get("district") or prefix.get("county")):
            issues.append("missing_administrative_prefix")
        if _road_name_too_short(road_name):
            # e.g. "대로" alone with no distinguishing name part
            issues.append("road_name_incomplete")
        detail = None
        lot_hint = None
        tail = text[road.end("anchor"):]
        pm = _PAREN_JIBUN.match(tail)
        if pm:
            lot_hint = re.sub(r"\s*-\s*", "-", pm.group("inner")).strip()
            tail = tail[pm.end():]
        dm = _DETAIL_RE.match(tail)
        if dm:
            detail = re.sub(r"\s+", " ", dm.group("detail")).strip()
        parts = [p for p in (prefix.get("sido"), prefix.get("city"), prefix.get("county"),
                             prefix.get("district"), road_name) if p]
        normalized = " ".join(parts) + f" {main}" + (f"-{sub}" if sub else "")
        if detail:
            normalized += f" {detail}"
        confidence = 0.95 if prefix.get("sido") and (prefix.get("district") or prefix.get("city")) else \
            0.85 if (prefix.get("city") or prefix.get("district") or prefix.get("county")) else 0.6
        return {
            "raw": text,
            "type": "road",
            "road_name": road_name,
            "building_main": main,
            "building_sub": sub,
            "sido": prefix.get("sido"),
            "city": prefix.get("city"),
            "county": prefix.get("county"),
            "district": prefix.get("district"),
            "detail": detail,
            "lot_hint": lot_hint,
            "normalized": normalized,
            "valid": "missing_administrative_prefix" not in issues,
            "issues": issues,
            "confidence": confidence,
        }

    # Lot-number (지번) address
    jm = _JIBUN_FULL.search(text)
    if jm:
        prefix = _parse_prefix(text[: jm.start("anchor")])
        if prefix.get("dong") or (prefix.get("sido") and (prefix.get("city") or prefix.get("district") or prefix.get("county"))):
            lot = int(jm.group("jmain"))
            sub = int(jm.group("jsub")) if jm.group("jsub") else None
            dong = prefix.get("dong")
            parts = [p for p in (prefix.get("sido"), prefix.get("city"), prefix.get("county"),
                                 prefix.get("district"), dong) if p]
            normalized = " ".join(parts) + f" {lot}" + (f"-{sub}" if sub else "")
            if not prefix.get("sido"):
                issues.append("missing_sido")
            if not dong:
                issues.append("missing_dong")
            return {
                "raw": text,
                "type": "jibun",
                "sido": prefix.get("sido"),
                "city": prefix.get("city"),
                "county": prefix.get("county"),
                "district": prefix.get("district"),
                "dong": dong,
                "lot_main": lot,
                "lot_sub": sub,
                "normalized": normalized,
                "valid": not ({"missing_sido", "missing_dong"} & set(issues)),
                "issues": issues,
                "confidence": 0.9 if not issues else 0.65,
            }
    return None


_CANDIDATE_RE = re.compile(
    r"""(?:
        (?:%(sido)s)\s*
        (?:(?:[가-힣]{1,7}(?:특별자치시|광역시|특별시|시))\s*)?
        (?:(?:[가-힣]{2,8}군)\s*)?
        (?:(?:[가-힣]{2,8}구)\s*)?
    )?
    (?P<road>[가-힣]{1,14}(?:대로|로|길)\s?\d{0,4}(?:번?길)?)\s*\d{1,5}(?:\s*-\s*\d{1,5})?
    """
    % {"sido": _SIDO_ALT},
    re.X,
)


def extract_addresses(text: str) -> list[dict[str, Any]]:
    """Find every address-like span in free text and parse each one."""
    found: list[dict[str, Any]] = []
    taken: list[tuple[int, int]] = []

    for m in _CANDIDATE_RE.finditer(text):
        start = m.start()
        # widen left to include an administrative prefix that the regex skipped
        wins = text[max(0, start - 40):start]
        pm = _PREFIX_TAIL.search(wins)
        if pm and pm.group(0).strip():
            start = max(0, start - (len(wins) - pm.start()))
        end = m.end()
        # absorb building detail / parenthesised lot number
        tailm = _PAREN_JIBUN.match(text[end:end + 40])
        if tailm:
            end += tailm.end()
        tailm = _DETAIL_RE.match(text[end:end + 30])
        if tailm:
            end += tailm.end()
        if any(not (end <= a or start >= b) for a, b in taken):
            continue
        parsed = parse_address(text[start:end])
        if parsed and parsed["type"] == "road":
            parsed["span"] = [start, end]
            found.append(parsed)
            taken.append((start, end))

    # Lot-number addresses that are not already covered
    for m in re.finditer(r"[가-힣]{1,10}(?:동|읍|면|리|가)\s*\d{1,5}(?:\s*-\s*\d{1,5})?", text):
        start, end = m.start(), m.end()
        # widen left for 시도/시군구
        wins = text[max(0, start - 40):start]
        pm = _PREFIX_TAIL.search(wins)
        if pm and pm.group(0).strip():
            start = max(0, start - (len(wins) - pm.start()))
        if any(not (end <= a or start >= b) for a, b in taken):
            continue
        parsed = parse_address(text[start:end])
        if parsed and parsed["type"] == "jibun":
            parsed["span"] = [start, end]
            found.append(parsed)
            taken.append((start, end))

    found.sort(key=lambda a: a["span"][0])
    return found


def normalize_address(address: str) -> dict[str, Any]:
    """Single-address entry point used by /v1/verify-address."""
    parsed = parse_address(address)
    warnings: list[str] = []
    if parsed is None:
        warnings.append("no_address_pattern")
        return {
            "ok": False,
            "input": address,
            "parsed": None,
            "valid": False,
            "warnings": warnings,
        }
    if parsed["type"] == "road":
        # A road address must carry a building number; grammar checks only.
        if parsed["building_main"] <= 0:
            warnings.append("building_number_zero")
    if parsed.get("issues"):
        warnings.extend(parsed["issues"])
    return {
        "ok": True,
        "input": address,
        "parsed": parsed,
        "valid": parsed["valid"],
        "confidence": parsed["confidence"],
        "warnings": warnings,
        "note": "Grammar-level validation. Set JUSO_API_KEY to enable the official road-address "
                "confirmation (도로명주소 API) for existence checks.",
    }
