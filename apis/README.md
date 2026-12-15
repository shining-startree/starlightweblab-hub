# Starlight Korean Data APIs

한국어 문서·사업자·주소·상표를 다루는 JSON API 4종. Zyla API Hub와 RapidAPI에 등록해 판매한다.

- Production: https://api.starlightweblab.com
- Health: https://api.starlightweblab.com/healthz
- OpenAPI 3.0: https://api.starlightweblab.com/openapi.json

## 엔드포인트

| Method | Path | 설명 | 외부 키 |
|---|---|---|---|
| POST | `/v1/normalize` | 한국어 자유 텍스트에서 주소·사업자번호·날짜·금액·연락처·상호·개인정보 마스킹을 구조화 | 불필요(100% 자체 로직) |
| POST | `/v1/verify-business` | 사업자등록번호 체크섬 + 국세청 사업 상태(계속/휴업/폐업)·과세유형 | 국세청 상태는 공공데이터 키 필요 |
| POST | `/v1/verify-address` | 도로명/지번 주소 파싱·표준화·문법 검증 | 불필요 |
| GET | `/v1/trademark/search` | KIPRIS 상표 검색 정규화 + 영문 요약 | KIPRIS Plus 승인 키 필요 |

## 예시

```bash
curl -s -X POST https://api.starlightweblab.com/v1/normalize \
  -H 'Content-Type: application/json' \
  -d '{"text":"(주)스타라이트웹랩\n서울특별시 강남구 테헤란로 123\n사업자등록번호: 124-81-00998\n합계 2,200,000원"}'
```

응답(요약):

```json
{
  "ok": true,
  "addresses": [{"normalized": "서울특별시 강남구 테헤란로 123", "valid": true}],
  "business_numbers": [{"formatted": "124-81-00998", "valid": true}],
  "amounts": [{"value": 2200000, "label": "total"}],
  "companies": [{"normalized": "주식회사 스타라이트웹랩"}],
  "warnings": []
}
```

## 환경변수

| 이름 | 쓰임 |
|---|---|
| `ZYLA_PROXY_SECRET` | Zyla API Hub가 보내는 `X-Zyla-API-Key` 검증 |
| `RAPIDAPI_PROXY_SECRET` | RapidAPI가 보내는 `X-RapidAPI-Proxy-Secret` 검증 |
| `MASTER_API_KEY` | 직접 호출용 `X-API-Key` |
| `NTS_SERVICE_KEY` | 국세청 사업자 상태·진위확인(공공데이터포털 일반 인증키) |
| `KIPRIS_API_KEY` | KIPRIS Plus 상표 API accessKey |
| `JUSO_API_KEY` | (선택) 도로명주소 API 확인 |
| `RATE_LIMIT_PER_MIN` | 프로세스 단위 분당 호출 상한(기본 120) |

키가 하나도 설정되지 않으면 게이트웨이 검증 없이 열린 상태로 동작한다(초기 테스트용). 운영에서는 반드시
`ZYLA_PROXY_SECRET`·`RAPIDAPI_PROXY_SECRET`을 설정한다.

## 로컬 실행

```bash
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
python3 test_app.py        # 10개 테스트, 네트워크 불필요
```

## 데이터 취급 원칙

- 공공데이터 원본 레코드를 그대로 반환하지 않는다. 응답은 파싱·검증·정규화를 거친 파생 필드다.
- 원본 XML/JSON은 응답에 담지 않으며, 출처 표기는 `/v1/meta`와 각 응답의 `source` 필드에 남긴다.
- 문서 텍스트는 저장하지 않는다. 요청은 메모리에서 처리되고 응답 후 폐기된다.
- 주민등록번호·카드번호는 기본적으로 마스킹해서 돌려준다(`options.redact_pii`, 기본 true).

## 배포

Render Free(`render.yaml`), 커스텀 도메인 `api.starlightweblab.com`, 5분 keepalive는
`starlight-apis-keepalive` scheduled action이 담당한다.
