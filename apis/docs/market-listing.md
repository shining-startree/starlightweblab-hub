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


---

## 반영된 마켓 문안 (2026-12-17 트랙 4 작업 기준)

### RapidAPI 숏디스크립션 (134자, 적용 완료)

Korean text in, clean JSON out: addresses, 사업자등록번호 checksum and live NTS status, dates, KRW amounts, masked PII. Free 500 calls/month.

### RapidAPI 롱디스크립션 (적용 완료)

`### Korean documents in, predictable JSON out` 로 시작 → 가격 라인(BASIC 500회 무료 / PRO $9.99 5,000회) → 엔드포인트 3종 불릿 → 예시(입력 문서 + 축약 응답) → Processing and data → Good fits.
문서 탭(README)은 별도로 4.3k자 작성: Quick start(폼 인코딩 curl), 엔드포인트 3종, 한도·에러 표(BASIC 500/월·1,000/시간, PRO 5,000/월), Data handling, Support.

### Zyla 숏디스크립션 (적용 완료 — 2026-12-18)

2026-12-18 08:29 라이브 승인 후, 편집 화면 값이 145/200자 `Korean text and identity verification APIs in one place. - /v1/normalize — extract and normalize addresses, business numbers (checksum verified).` (문장이 `verified).`에서 끊김)로 바뀌어 있어 아래 194자로 교체·저장했다. 저장 후 재심사 경고 없이 바로 반영되었고, 공개 페이지 상단·Overview 모두 새 문안으로 확인했다(2026-12-18 16:5x KST). 상태는 Live, 에러 없음.

> Parse Korean receipts, contracts and notices into JSON: addresses, business registration numbers (checksum + NTS status), dates, KRW amounts, masked PII. Plus address and business number checks.

- 주의(관찰): 수정 전 공개 URL은 `/api-marketplace/natural+language+processing+%28nlp%29/...16639`로 리다이렉트(=카테고리 NLP)였는데, 저장 후 카테고리가 `Other`로 바뀌었다(공개 URL `/api-marketplace/other/...16639`, My APIs → Identity → Category `Other`). 편집 5단계 폼에는 카테고리 항목이 없다. 분류를 되돌리려면 Zyla 지원(hello@zylalabs.com)에 요청이 필요할 수 있다.
- Zyla 정산(Provider Settings): Payouts 비활성. ① Tax Information — Not submitted. 비거주자(No, U.S. person) → Individual → **W-8BEN** 양식(irs.gov/pub/irs-pdf/fw8ben.pdf) 완성본 업로드(필수, PDF/JPG/PNG ≤2MB) + "I certify that the services are performed outside the United States" 체크. ② Payout Method — PayPal 이메일 `dovmfvkdl574@gmail.com` 입력(필수). 세금양식 없이는 저장이 막혀(파일 필드 required) 아직 제출하지 않음. 수수료 2%, 결제 후 60일 뒤 가용, 매월 20~30일 지급. 신분증 인증(Stripe Identity)은 별도 페이지에 있으나 아직 요구되지 않음.

### 정확도 메모

- RapidAPI PRO에는 초과 과금(overage)이 설정되어 있지 않다. "초과 $0.002/건" 문구는 어느 마켓에도 쓰지 않는다.
- RapidAPI ULTRA 플랜은 `$0.00 · 500,000회/월`로 켜져 있다가 2026-12-17에 Hide 처리했다(신규 가입 차단, 기존 가입자 유지). 다시 켜지 말 것 — 가격 없이 무제한 무료 통로가 된다.
- BASIC Deprecated 카드는 찬별 님 본인 구독(500,000회/월)에서 나온다. 새 BASIC으로 옮기거나 구독을 취소하면 공개 요금 페이지에서 사라진다.
