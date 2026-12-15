# 마켓 등록 문안 (Zyla API Hub · RapidAPI)

## 이름

- 영문: **Korean Document, Business & Address API**
- 국문: 한국어 문서 정규화·사업자·주소 검증 API
- 짧은 이름(카탈로그): `Korean Doc & Biz Verify`

## 한 줄 소개 (60자 이내)

Parse any Korean document into clean JSON — addresses, 사업자번호, dates, KRW.

## 카테고리

- Zyla: `Data` → `Text Analysis` / `Business`
- RapidAPI: `Text Analysis` + `Business`

## 설명 (영문, 마켓 본문)

**Korean text is hard: addresses come in road-name and lot-number forms, business numbers
need a checksum, amounts arrive as `1.2억원` or `일금 일억이천삼백만원정`, and dates use six
different formats.** This API turns that into predictable JSON in one call.

Four endpoints:

1. **/v1/normalize** — send receipt, contract, invoice or notice text. Get back addresses
   (normalized to road-name form with 시도/시군구/도로명/건물번호 split out), business numbers
   with checksum verified, ISO-8601 dates with precision flags, KRW amounts as integers
   (including 억/만/천 and 한글 금액), phone numbers in E.164, company names with corporate
   form, labelled contract fields, and masked 주민등록번호/카드번호. Runs fully on our own
   parser — no third-party quota, so latency is stable.
2. **/v1/verify-business** — 10-digit 사업자등록번호 checksum plus, from the National Tax
   Service, current status (계속/휴업/폐업), tax type and optional 진위확인 with 대표자명+개업일자.
3. **/v1/verify-address** — split any Korean address into canonical components, flag
   incomplete or ambiguous ones, and return a normalized single-line form for storage.
4. **/v1/trademark/search** — search Korean trademarks (KIPRIS) with normalized status slugs
   and a one-line English summary, ready to show to a non-Korean user.

**Why this instead of scraping or raw 공공데이터:** responses are parsed, verified and
normalized — derived fields only, never raw dataset records. Documents are not stored.

## 샘플 요청/응답 (마켓 코드 스니펫)

```bash
curl --request POST \
  --url https://api.starlightweblab.com/v1/normalize \
  --header 'content-type: application/json' \
  --header 'X-RapidAPI-Key: YOUR_KEY' \
  --header 'X-RapidAPI-Host: korean-doc-biz-verify.p.rapidapi.com' \
  --data '{"text":"공급가액 2,000,000원 / 부가세 200,000원 / 합계 2,200,000원\n계약일: 2024년 3월 15일\n서울시 중구 세종대로 209"}'
```

```json
{
  "ok": true,
  "addresses": [{"normalized": "서울특별시 중구 세종대로 209", "type": "road", "valid": true}],
  "amounts": [
    {"value": 2000000, "label": "supply"},
    {"value": 200000, "label": "vat"},
    {"value": 2200000, "label": "total"}
  ],
  "dates": [{"iso": "2024-03-15", "precision": "day"}],
  "summary": {"total_amount": 2200000, "earliest_date": "2024-03-15"}
}
```

## 가격 (실제 등록된 값, 2026-12-16 06:38 기준)

| 마켓 | 무료 | 유료 |
|---|---|---|
| Zyla API Hub | 7일 무료체험 50회 | Basic $24.99·2,000회/월 · Pro $49.99·6,000회/월 · ProPlus $99.99·20,000회/월 (Zyla가 가격 티어를 고정) |
| RapidAPI | BASIC $0·500회/월(Hard) | PRO $9.99·5,000회/월, 초과 $0.002/건 (ULTRA·MEGA는 미설정) |

Zyla는 가격 티어를 플랫폼이 정하고 호출량만 정할 수 있다. 무료 대신 7일 체험을 주는 구조다.

무료 티어는 "한 번 붙여 보고 결과를 확인하는" 용도로 100회. 유료는 문서 배치 처리(1회 호출에 10건)를
감안하면 Ultra가 실사용 구간이다.

## 검색 키워드

korean, korea address, 사업자등록번호, business number, korean text parser, receipt parser,
invoice parsing, korean date, korean amount, KIPRIS, trademark korea, 주소 정규화, OCR post-processing,
korean NLP, 주민등록번호 마스킹, data validation
