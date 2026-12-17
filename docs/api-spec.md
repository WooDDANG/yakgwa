# 약과 (YakGwa) FE-BE API 명세서

이 문서는 여행 의약품 조회 FE 화면과 시연용 유지보수 조회 화면, 그리고 현재 백엔드 코드(`be/src/app.ts`, `be/src/api/openapi.ts`, `be/src/api/failures.ts`, `be/src/dto/`, `be/prisma/schema.prisma`)를 기준으로 확정된 API 계약을 정의한다.

도메인 용어와 판정 상태 기준은 루트 [GLOSSARY.md](../GLOSSARY.md)를 따른다.

---

## 1. 공통 규칙

### 기본 URL, 헤더 및 형식

- Base Path: 공개 API `/api`, 내부 API `/internal`, 문서·헬스체크 루트(`/health`, `/openapi.json`, `/api-docs`)
- Content-Type:
  - 기본: `application/json`
  - 원문 스냅샷 중계(`GET /api/maintenance-runs/{runId}/snapshots/{sha256}`): `text/plain; charset=utf-8` 또는 `application/pdf` (외부 수집 원문이므로 PDF가 아니면 HTML도 `text/plain; charset=utf-8`로 내려 주며 `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`과 비PDF 응답에 `Content-Security-Policy: sandbox`를 붙인다)
  - 2차 확장 예정인 사진 인식: `multipart/form-data`
- 캐시 제어: `/api`와 `/internal` 아래 모든 응답에 `Cache-Control: no-store`를 붙인다.
- 출발 국가(`origin`): 도메인 정의상 한국(`KR`)으로 고정한다. 요청 본문에 `origin` 필드를 넣지 않는다(`assessmentRequest`가 `z.strictObject`이므로 알 수 없는 필드로 거부된다). 서버가 응답에 `"origin": "KR"`을 고정해 반환한다.
- 목적지 국가(`destination`): ISO 3166-1 alpha-2 대문자 2글자 코드(예: `JP`, `US`)를 사용한다.
- 인증 및 세션:
  - **익명 브라우저 세션 쿠키 (`yakgwa.sid`)**: `express-session` + MySQL 세션 저장소(`assessment_session` 테이블)로 사용자별 **조회 기록**을 구분한다. 쿠키 속성은 `httpOnly: true`, `sameSite: "lax"`, `secure: NODE_ENV === "production"`, `path: "/api/assessments"`, 유효 기간 30일이다. 추후 로그인 도입 시 `sessionId`와 `userId(nullable)`로 기존 익명 기록을 계정으로 이관할 수 있다.
  - **판정 세션 (`sessionId`, UUID)**: 브라우저 세션과 별개이며, 첫 판정(`POST /api/assessments`)에서 생성하고 24시간 뒤 만료한다(ADR-0018). 정책 버전을 고정하지 않고 언제나 현재 정책으로 판정하며, 직전 판정 뒤 정책이 바뀌었으면 `disclaimer` 앞에 안내 문구를 붙인다. 추가 질문 답변 재제출 시 요청 본문의 `sessionId`로 넘긴다.
  - **내부 API 인증 (`x-internal-token`)**: `/internal/*` 경로는 요청 헤더 `x-internal-token`을 상수 시간 비교(`timingSafeEqual`)로 검증한다. 누락되거나 틀리면 `401 UNAUTHORIZED`를 반환한다.

### 판정 상태 코드 (`DecisionStatus`) 및 UI 표시 라벨 (`displayLabel`)

BE는 `GLOSSARY.md`의 보수적 안전 기준에 따라 4단계 `status`와 함께 UI 표시용 한글 라벨(`displayLabel`)을 응답에 포함한다. FE는 "반입 가능" 같은 단정적 표현 대신 BE가 내려주는 `displayLabel`을 사용한다.

| `status` (`DecisionStatus`) | `displayLabel`             | 의미                                                                           |
| :-------------------------- | :------------------------- | :----------------------------------------------------------------------------- |
| `NO_RESTRICTION_FOUND`      | `확인 범위 내 제한 미발견` | 확인된 공식 기준 범위 내 별도 반입 제한 미발견 (무조건 통과 보장 아님)         |
| `APPROVAL_REQUIRED`         | `사전 승인·서류 필요`      | 영문 처방전, 의사 소견서 또는 사전 반입 허가 절차 필요                         |
| `PROHIBITED`                | `반입 금지`                | 목적지 국가 법령상 반입 불가 성분 또는 금지 조건에 해당                        |
| `UNKNOWN`                   | `판단 보류`                | 근거 부족, 공식 출처 충돌, 수량 미입력 등 지원 범위 밖 조건으로 자동 확정 불가 |

표시 문구는 `GLOSSARY.md` 판정 상태 표의 UI 표시(이모지 제외)와 같다. 조회 기록은 저장 당시 응답을 그대로 돌려주므로, 문구가 바뀌기 전에 저장된 기록은 당시 문구를 유지한다.

### 공통 에러 응답 형식

모든 오류 응답은 JSON이며 기본 본문은 `{ "code": "..." }` 형식이다. 스택이나 내부 오류 메시지는 담지 않는다.

- **`issues` 포함 오류**: 요청 검증 오류가 발생한 일부 경로는 필드별 상세 `issues: { path: (string | number)[], message: string }[]`를 함께 담을 수 있다(`INVALID_ASSESSMENT_REQUEST`, `INVALID_MAINTENANCE_NOTIFICATION`).
- **추가 상세 필드 포함 오류**: 일부 실패는 `be/src/api/failures.ts`의 실패 결과 표가 정한 추가 필드를 함께 싣는다.
  - `409 MAINTENANCE_CONFLICT`: `{ "code": "MAINTENANCE_CONFLICT", "reason": "..." }`
  - `422 MAINTENANCE_REJECTED`: `{ "code": "MAINTENANCE_REJECTED", "reason": "..." }`

경로별 오류 코드 요약(각 엔드포인트의 **에러** 항목에 해당 경로의 코드만 적는다):

- `400 Bad Request`: `INVALID_SEARCH_QUERY`, `INVALID_MEDICATION_ID`, `INVALID_ASSESSMENT_REQUEST`(`issues` 선택), `UNSUPPORTED_MEDICATION`, `INVALID_HISTORY_QUERY`, `INVALID_MAINTENANCE_NOTIFICATION`(`issues` 선택)
- `404 Not Found`: `MEDICATION_NOT_FOUND`, `HISTORY_NOT_FOUND`, `MAINTENANCE_RUN_NOT_FOUND`, `MAINTENANCE_SNAPSHOT_NOT_FOUND`
- `409 Conflict`: `JUDGEMENT_SESSION_EXPIRED`, `MAINTENANCE_CONFLICT`(`reason`)
- `422 Unprocessable Entity`: `MAINTENANCE_REJECTED`(`reason`)
- `503 Service Unavailable`: `POLICY_RELEASE_UNAVAILABLE`, `JUDGEMENT_SESSION_UNAVAILABLE`, `ASSESSMENT_HISTORY_UNAVAILABLE`, `MAINTENANCE_HARNESS_UNAVAILABLE`

> `MAINTENANCE_CONFLICT`(AI의 동시 실행 상한), `MAINTENANCE_REJECTED`는 실패 결과 표와 유지보수 실행 Service(`services/maintenance-run.ts`)에 정의되어 있으며, 향후 관리자 실행 시작 HTTP 경로에서 사용한다.

모든 경로에 공통인 오류(원본은 OpenAPI `CommonError`이고, 아래 표는 그 요약이다):

| 상태  | `code`                   | 조건                                                                                      |
| :---- | :----------------------- | :---------------------------------------------------------------------------------------- |
| `4xx` | `INVALID_REQUEST`        | 경로별 코드가 없는 클라이언트 오류(요청 중단, 잘못된 압축 본문 등). 원래 상태를 유지한다. |
| `401` | `UNAUTHORIZED`           | 내부 API 토큰(`x-internal-token`) 누락 또는 불일치                                        |
| `404` | `NOT_FOUND`              | 정의되지 않은 경로                                                                        |
| `413` | `PAYLOAD_TOO_LARGE`      | 요청 본문 크기 초과(`POST /api/assessments` 16 KB, 내부 알림 4 KB)                        |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | 지원하지 않는 요청 본문 문자셋·인코딩                                                     |
| `500` | `INTERNAL_ERROR`         | 처리되지 않은 서버 오류                                                                   |

---

## 2. 엔드포인트 요약

| 구분       | Method   | Path                                               | 용도                                                    | 인증/세션          | 구현 상태            |
| :--------- | :------- | :------------------------------------------------- | :------------------------------------------------------ | :----------------- | :------------------- |
| 헬스체크   | `GET`    | `/health`                                          | 서버 기동 확인                                          | 없음               | 구현 완료            |
| 문서       | `GET`    | `/openapi.json`                                    | OpenAPI 3.1.0 명세 JSON 반환                            | 없음               | 구현 완료            |
| 문서       | `GET`    | `/api-docs`                                        | Swagger UI 문서 화면                                    | 없음               | 구현 완료            |
| 국가       | `GET`    | `/api/countries`                                   | 현재 정책의 지원 목적지 국가 목록 조회                  | 없음               | 구현 완료            |
| 의약품     | `GET`    | `/api/medications`                                 | 의약품 이름 검색 (드롭다운)                             | 없음               | 구현 완료            |
| 의약품     | `GET`    | `/api/medications/{medicationId}`                  | 약 상세 모달 (기본정보·국가별 요약·최근 업데이트)       | 없음               | 구현 완료            |
| 판정       | `POST`   | `/api/assessments`                                 | 다중 품목 반입 판정, 판정 세션 관리 및 조회 기록 저장   | 쿠키 `yakgwa.sid`  | 구현 완료            |
| 조회 기록  | `GET`    | `/api/assessments/history`                         | 현재 브라우저 세션의 조회 기록 목록(커서 페이지네이션)  | 쿠키 `yakgwa.sid`  | 구현 완료            |
| 조회 기록  | `GET`    | `/api/assessments/history/{historyId}`             | 특정 조회 기록 스냅샷 및 당시 입력 상세 조회            | 쿠키 `yakgwa.sid`  | 구현 완료            |
| 조회 기록  | `DELETE` | `/api/assessments/history/{historyId}`             | 특정 조회 기록 소프트 삭제                              | 쿠키 `yakgwa.sid`  | 구현 완료            |
| 유지보수   | `GET`    | `/api/maintenance-runs`                            | 최근 유지보수 실행 목록 조회(시연용 읽기 전용, 최대 50) | 없음               | 구현 완료            |
| 유지보수   | `GET`    | `/api/maintenance-runs/{runId}`                    | 유지보수 실행 상세·이벤트·수정안·스냅샷 조회(시연용)    | 없음               | 구현 완료            |
| 유지보수   | `GET`    | `/api/maintenance-runs/{runId}/snapshots/{sha256}` | 실행 근거 원문 스냅샷 읽기 전용 중계(시연용)            | 없음               | 구현 완료            |
| 내부 점검  | `GET`    | `/internal/health`                                 | MySQL·AI 하네스 연결 상태 점검                          | `x-internal-token` | 구현 완료            |
| 내부 점검  | `GET`    | `/internal/health/policy-release`                  | 현재 정책을 판정에 쓸 수 있는지 점검                    | `x-internal-token` | 구현 완료            |
| 내부 알림  | `POST`   | `/internal/maintenance-runs/notifications`         | AI 유지보수 실행 상태 변경 알림 수신 및 동기화          | `x-internal-token` | 구현 완료            |
| (2차 확장) | `POST`   | `/api/medications/recognize`                       | 사진 촬영·파일 업로드 기반 의약품 인식                  | 미정               | 2차 범위 (추후 설계) |

---

## 3. API 상세 명세

### 3-1. 서버 기동 확인 및 OpenAPI 문서

- **`GET /health`**: Express 서버가 요청을 받을 수 있는지 확인한다.
  - **Response (`200 OK`)**: `{ "status": "ok" }`
- **`GET /openapi.json`**: Zod 스키마에서 생성한 OpenAPI 3.1.0 문서 JSON을 반환한다.
- **`GET /api-docs`**: `/openapi.json`을 읽는 Swagger UI 정적 문서를 제공한다.

---

### 3-2. 지원 목적지 국가 목록 조회

- **Method & Path**: `GET /api/countries`
- **용도**: 메인 화면 도착 국가 선택 드롭다운 구성 (현재 정책의 `IMPORT` 규정 국가 목록 반환. 시행일로 거르지 않는다)
- **Response (`200 OK`)**:

```json
{
  "origin": {
    "code": "KR",
    "code3": "KOR",
    "name": "대한민국"
  },
  "destinations": [
    {
      "code": "JP",
      "code3": "JPN",
      "name": "일본"
    }
  ]
}
```

- **에러**: `503` (`POLICY_RELEASE_UNAVAILABLE`)

---

### 3-3. 의약품 이름 검색

- **Method & Path**: `GET /api/medications`
- **용도**: 메인 화면 약 이름 검색 드롭다운 및 추가 목록 카드 구성 (현재 정책의 품목을 먼저, 이어서 식약처 카탈로그 품목 중 상품명 부분 일치, 최대 50건)
- **Query Parameters**:
  - `q` (string, 필수): 앞뒤 공백 제거 후 1~100자
- **Response (`200 OK`)**:

```json
{
  "medications": [
    {
      "medicationId": "00000000-0000-4000-8000-000000000000",
      "productName": "약 A",
      "manufacturer": "제조사명",
      "dosageForm": "정제",
      "category": "해열진통제",
      "imageUrl": "https://cdn.example.com/medications/med-a.png",
      "strengths": [
        {
          "whoInn": "acetaminophen",
          "amount": "500",
          "amountUnit": "mg",
          "basisQuantity": "1",
          "basisUnit": "tablet"
        }
      ]
    }
  ]
}
```

- **비고**:
  - `manufacturer`, `dosageForm`, `category`, `imageUrl`, `strengths[].amount`, `strengths[].amountUnit`은 nullable(`string | null`)이다. `imageUrl`이 `null`이면 FE에서 기본 플레이스홀더 이미지를 표시한다.
  - `strengths[].basisUnit`은 반입 수량을 세는 단위이고, 화면은 이 단위로 판정 요청의 `quantity`·`unit`을 보낸다. 현재 정책에 검토한 품목 데이터가 없는 식약처 카탈로그 품목도 `strengths`를 싣는다(정제 `tablet`, 액제 `mL`, 외용제 `개`). 함량의 기준이 그 단위와 다른 외용제는 `amount`가 `null`이고, 영문명을 정하지 못한 성분은 `whoInn` 자리에 한글 원료명이 온다.
- **에러**: `400` (`INVALID_SEARCH_QUERY`), `503` (`POLICY_RELEASE_UNAVAILABLE`)

---

### 3-4. 약 상세 정보 조회 (상세 모달 `DETAIL-01`)

- **Method & Path**: `GET /api/medications/{medicationId}`
- **용도**: 약 상세 모달(기본정보, 국가별 반입 요약, 최근 업데이트 및 출처 링크)
- **Path Parameters**:
  - `medicationId` (UUID, 필수)
- **Response (`200 OK`)**:

```json
{
  "medicationId": "00000000-0000-4000-8000-000000000000",
  "productName": "약 A",
  "manufacturer": "제조사명",
  "dosageForm": "정제",
  "category": "해열진통제",
  "imageUrl": "https://cdn.example.com/medications/med-a.png",
  "strengths": [
    {
      "whoInn": "acetaminophen",
      "amount": "500",
      "amountUnit": "mg",
      "basisQuantity": "1",
      "basisUnit": "tablet"
    }
  ],
  "policyVersion": "00000000-0000-4000-8000-000000000100",
  "reviewedOn": "2026-12-06",
  "disclaimer": "이 결과는 여행 준비를 위한 참고 정보이며 공식 반입 허가를 대신하지 않습니다.",
  "medicationClass": "OTC",
  "approvedDosage": "1일 3회, 1회 1정",
  "countrySummaries": {
    "noRestrictionOrConditional": [
      {
        "countryCode": "JP",
        "countryName": "일본",
        "status": "APPROVAL_REQUIRED",
        "displayLabel": "사전 승인·서류 필요",
        "summary": "60일분 초과 시 사전 승인·서류 필요",
        "conditions": [
          {
            "maximum": "3000",
            "unit": "mg",
            "onExceed": "APPROVAL_REQUIRED",
            "ingredients": ["acetaminophen"]
          }
        ],
        "evidence": [
          {
            "url": "https://www.mhlw.go.jp/...",
            "locator": "Section 2",
            "authority": "MHLW",
            "checkedOn": "2026-12-06"
          }
        ]
      }
    ],
    "restricted": [
      {
        "countryCode": "US",
        "countryName": "미국",
        "status": "PROHIBITED",
        "displayLabel": "반입 금지",
        "reason": "지정 제한 성분 포함",
        "conditions": [],
        "evidence": [
          {
            "url": "https://example.gov/...",
            "locator": "Section 1",
            "authority": "Example Authority",
            "checkedOn": "2026-12-06"
          }
        ]
      }
    ],
    "undetermined": []
  },
  "recentUpdates": [
    {
      "updatedAt": "2026-12-06",
      "countryCode": "JP",
      "summary": "60일분 초과 시 사전 승인·서류 필요",
      "sourceAuthority": "MHLW",
      "sourceUrl": "https://www.mhlw.go.jp/..."
    }
  ]
}
```

- **비고**:
  - `policyVersion`은 현재 정책의 상태 해시(64자)이며(`policyCommitSha`도 같은 값), `reviewedOn`(ISO 날짜 `YYYY-MM-DD`)과 `disclaimer`를 포함한다.
  - `countrySummaries`는 `noRestrictionOrConditional`(`NO_RESTRICTION_FOUND`, `APPROVAL_REQUIRED`), `restricted`(`PROHIBITED`, `summary` 대신 `reason`), `undetermined`(`UNKNOWN`) 세 배열로 구분되며, 각 항목은 `conditions`(수량 상한 조건 배열: `maximum`, `unit`, `onExceed`, `ingredients`)와 `evidence` 배열을 포함한다.
  - `recentUpdates[].sourceAuthority`는 `string | null`이다.
  - `countrySummaries`와 `recentUpdates`는 현재 정책의 규정(`current_regulation`, `evidence_json` 포함)과 `SourceDocument`에서 수량 무관(성분·품목·목적지 분류 기준)으로 동적 집계한다.
- **에러**: `400` (`INVALID_MEDICATION_ID`), `404` (`MEDICATION_NOT_FOUND`), `503` (`POLICY_RELEASE_UNAVAILABLE`)

---

### 3-5. 의약품 반입 판정 조회 (다중 품목)

- **Method & Path**: `POST /api/assessments`
- **용도**: 메인 화면 `조회`, 추가 질문 답변 재제출, 기록 화면 `재조회` (현재 정책 기준 판정 + 판정 세션 생성/갱신 + 조회 기록 스냅샷 자동 저장)
- **Request Body** (최대 16 KB, `z.strictObject` — 정의되지 않은 필드 및 `origin` 불허):

```json
{
  "destination": "JP",
  "medications": [
    {
      "medicationId": "00000000-0000-4000-8000-000000000000",
      "quantity": 60,
      "unit": "tablet"
    },
    {
      "medicationId": "00000000-0000-4000-8000-000000000001"
    }
  ],
  "answers": [
    {
      "questionId": "medication.dailyDose:00000000-0000-4000-8000-000000000000",
      "value": { "amount": 2 }
    },
    {
      "questionId": "medication.dailyDose:00000000-0000-4000-8000-000000000001",
      "dontKnow": true
    }
  ],
  "sessionId": "00000000-0000-4000-8000-000000000999"
}
```

- **요청 필드 규칙**:
  - `destination` (필수): ISO 3166-1 alpha-2 대문자 2글자 (`^[A-Z]{2}$`).
  - `medications` (필수, 1개 이상):
    - `medicationId` (UUID, 필수)
    - `quantity` (양의 정수, 최대 `Number.MAX_SAFE_INTEGER`, 선택)
    - `unit` (앞뒤 공백 제거 후 1~32자 문자열, 선택)
    - 수량 미입력 시 성분·분류 기준 1차 판정을 수행하며, 수량 의존 규정이 걸린 품목은 `UNKNOWN`(`판단 보류`)으로 안내한다.
  - `answers` (선택, 최대 100개): 추가 질문 답변 배열. 각 항목은 `{ questionId, value }` 또는 `{ questionId, dontKnow: true }` 중 하나다(`z.strictObject`).
    - `questionId` (1~128자): 품목 질문은 `<fieldId>:<medicationId>`, 여행 전체 질문은 `<fieldId>`. 예전 조회 기록 재조회 호환을 위해 `TRAVELER_DAILY_DOSE:<medicationId>`도 받는다.
    - `value`: 질문의 `kind`에 따라 `quantity`는 `{ amount: number(>0), unit?: string(1~32) }`, `boolean`은 `boolean`, `enum`·`date`는 `string(1~128)`. BE는 Input Registry로 `kind`와 제약(`exclusiveMinimum`, `values`, `YYYY-MM-DD`)을 검증한다.
  - `sessionId` (UUID, 선택): 앞선 판정 응답의 판정 세션 ID. 주면 세션이 고정한 정책 버전과 비교하고 그 세션이 발급한 질문의 답만 판정에 사용한다. 생략하면 새 판정 세션을 시작한다.
- **Response (`200 OK`)**:

```json
{
  "historyId": "00000000-0000-4000-8000-000000000201",
  "sessionId": "00000000-0000-4000-8000-000000000999",
  "origin": "KR",
  "destination": "JP",
  "assessedAt": "2026-12-06T03:00:00.000Z",
  "policyVersion": "00000000-0000-4000-8000-000000000100",
  "policyCommitSha": "abc1234567890abcdef1234567890abcdef12345",
  "medicationDataVersion": "00000000-0000-4000-8000-000000000301",
  "reviewedOn": "2026-12-06",
  "referenceSources": [
    {
      "url": "https://www.mhlw.go.jp/...",
      "locator": "Section 2",
      "authority": "MHLW",
      "checkedOn": "2026-12-06"
    }
  ],
  "medications": [
    {
      "medicationId": "00000000-0000-4000-8000-000000000000",
      "productName": "약 A",
      "medicationDataVersion": "00000000-0000-4000-8000-000000000301",
      "imageUrl": "https://cdn.example.com/medications/med-a.png",
      "status": "PROHIBITED",
      "displayLabel": "반입 금지",
      "reason": "반입 금지 기준에 해당하는 성분이 포함되어 있습니다.",
      "rules": [
        {
          "id": "00000000-0000-4000-8000-000000000401",
          "type": "prohibited",
          "parameters": {},
          "effectiveFrom": "2026-12-06",
          "effectiveTo": null,
          "targetType": "INGREDIENTS",
          "targetMedicationClass": null,
          "targetDestinationClass": null,
          "targetIngredientIds": ["codeine"],
          "evidence": [
            {
              "url": "https://www.mhlw.go.jp/...",
              "locator": "Section 2",
              "authority": "MHLW",
              "checkedOn": "2026-12-06"
            }
          ],
          "status": "PROHIBITED",
          "displayLabel": "반입 금지",
          "reason": "반입 금지 기준에 해당합니다.",
          "nextAction": "해당 의약품은 일본에 반입할 수 없습니다."
        }
      ],
      "nextAction": "해당 의약품은 일본에 반입할 수 없습니다.",
      "requiredProcedures": []
    }
  ],
  "counts": {
    "PROHIBITED": 1,
    "UNKNOWN": 0,
    "APPROVAL_REQUIRED": 0,
    "NO_RESTRICTION_FOUND": 0
  },
  "ingredientTotals": [
    {
      "whoInn": "acetaminophen",
      "amount": "30000",
      "unit": "mg",
      "knownSubtotal": "30000",
      "contributions": [
        {
          "medicationId": "00000000-0000-4000-8000-000000000000",
          "amount": "30000",
          "unit": "mg"
        }
      ]
    }
  ],
  "ingredientDecisions": [
    {
      "ruleId": "00000000-0000-4000-8000-000000000402",
      "whoInn": "alprazolam",
      "status": "APPROVAL_REQUIRED",
      "displayLabel": "사전 승인·서류 필요",
      "maximum": "72",
      "unit": "mg",
      "knownSubtotal": "90",
      "contributions": [
        {
          "medicationId": "00000000-0000-4000-8000-000000000000",
          "amount": "90",
          "unit": "mg"
        }
      ]
    }
  ],
  "questions": [
    {
      "questionId": "medication.dailyDose:00000000-0000-4000-8000-000000000000",
      "fieldId": "medication.dailyDose",
      "kind": "quantity",
      "medicationId": "00000000-0000-4000-8000-000000000000",
      "ruleIds": ["00000000-0000-4000-8000-000000000403"],
      "unit": "tablet",
      "constraints": {
        "unit": "tablet",
        "exclusiveMinimum": 0
      },
      "state": "AWAITING_ANSWER",
      "prompt": "약 A을(를) 하루에 몇 tablet씩 복용하나요?"
    }
  ],
  "coverage": {
    "complete": false,
    "areas": [
      {
        "area": "CUSTOMS",
        "status": "PARTIAL",
        "limitation": "세관 규정은 일부만 검토했습니다. 이 영역에서 제한을 찾지 못했어도 반입이 허용된다는 뜻은 아닙니다."
      },
      {
        "area": "PHARMACEUTICAL",
        "status": "REVIEWED",
        "limitation": null
      },
      {
        "area": "CONTROLLED_SUBSTANCE",
        "status": "REVIEWED",
        "limitation": null
      }
    ]
  },
  "scope": {
    "included": ["본인이 쓸 약", "본인이 직접 휴대", "일본 입국 시점"],
    "excluded": "국제우편 발송, 다른 사람의 약 대리 운반, 판매·양도, 주사제에는 이 판정을 적용할 수 없습니다. 이런 방식이라면 이 결과 대신 일본 당국의 공식 안내를 확인하세요."
  },
  "disclaimer": "이 결과는 여행 준비를 위한 참고 정보이며 공식 반입 허가를 대신하지 않습니다."
}
```

- **응답 주요 필드 참고**:
  - `rules[].type` (`ruleType` 8종): `prohibited`, `approval_required`, `no_restriction_found`, `requires_review`, `quantity_limit`, `concentration_limit`, `days_supply_limit`, `count_limit` (`contracts/capabilities/rule-types.json` 참조).
  - `rules[].targetType`: `ALL` | `INGREDIENTS` | `MEDICATION_CLASS` | `DESTINATION_CLASS`. `DESTINATION_CLASS`일 때 `targetDestinationClass`는 `PRESCRIPTION_CATEGORY` | `OTHER` | `UNREVIEWED` 중 하나다.
  - `rules[].nextAction`: 해당 기준이 판정 상태별로 정한 다음 행동(`string | null`). `medications[].nextAction`은 품목의 대표 다음 행동(`string`).
  - `rules[].evidence[]` 및 `referenceSources[]`(의약품 상세 `countrySummaries.*[].evidence[]` 포함): `url`, `locator`, `authority?`, `checkedOn?` 외에 원문 인용이 등록된 근거에는 `quote`(원문 인용문), `quoteLocation`(`locator`·`file`·`lineStart`·`lineEnd`), `grade`(법령 등급: `law` > `cabinet_order` > `ministerial_ordinance` > `notice`/`official_list` > `guidance`/`official_guidance` > `official_faq` > `official_guidance_en` > `reference`), `translation`(한국어 번역), `quoteVerification`(`verified`, `foundLine?`, `note?`)을 함께 반환한다(#450).
  - `medications[].requiredProcedures`는 확인된 필요 절차 목록이다. 각 절차는 `type`, `guidance`, 근거 규칙과 출처를 담는 `basis[]`를 가진다. 같은 유형은 품목별로 한 번 반환한다. 대표 판정이 `UNKNOWN`이어도 확인된 절차는 남으며, `PROHIBITED`인 품목의 목록은 비어 있다.
  - `questions[]`: `kind`는 `quantity` | `boolean` | `enum` | `date`, `state`는 `AWAITING_ANSWER` | `ANSWERED` | `DONT_KNOW`, `medicationId`는 여행 전체 질문이면 `null`, `unit`은 `quantity` 질문일 때 `constraints.unit`과 같은 값(선택)을 함께 제공한다.
  - `coverage`: 규제 영역(`CUSTOMS`, `PHARMACEUTICAL`, `CONTROLLED_SUBSTANCE`)별 `status`(`REVIEWED`, `PARTIAL`, `UNSUPPORTED`, `STALE`)와 판정 한계(`limitation`, `REVIEWED`면 `null`). 모든 영역이 `REVIEWED`일 때만 `complete: true`.
- **에러**:
  - `400`: `INVALID_ASSESSMENT_REQUEST`(`issues` 포함 가능), `UNSUPPORTED_MEDICATION`
  - `409`: `JUDGEMENT_SESSION_EXPIRED`(세션 만료·없음)
  - `413` (`PAYLOAD_TOO_LARGE`), `415` (`UNSUPPORTED_MEDIA_TYPE`), `4xx` (`INVALID_REQUEST`)
  - `503`: `POLICY_RELEASE_UNAVAILABLE`, `JUDGEMENT_SESSION_UNAVAILABLE`, `ASSESSMENT_HISTORY_UNAVAILABLE`

---

### 3-6. 조회 기록 목록 조회 (`HISTORY-01` 및 메인 상단 최근 기록)

- **Method & Path**: `GET /api/assessments/history`
- **용도**:
  - 메인 화면 상단 최근 기록 (`limit=2`)
  - 기록 화면 이전 조회 목록 (`limit=10`, 커서 페이지네이션)
- **Query Parameters**:
  - `limit` (정수 문자열, 선택, 범위 `1..50`, 기본값 `10`)
  - `cursor` (Base64url 문자열 `^[A-Za-z0-9_-]+$`, 최대 256자, 선택): 이전 응답의 `nextCursor`
- **Response (`200 OK`)**:

```json
{
  "histories": [
    {
      "historyId": "00000000-0000-4000-8000-000000000201",
      "origin": "KR",
      "destination": "JP",
      "assessedAt": "2026-12-06T03:00:00.000Z",
      "policyVersion": "00000000-0000-4000-8000-000000000100",
      "thumbnailUrl": "https://cdn.example.com/medications/med-a.png",
      "medicationCount": 3,
      "items": [
        {
          "medicationId": "00000000-0000-4000-8000-000000000000",
          "productName": "약 A",
          "status": "APPROVAL_REQUIRED",
          "displayLabel": "사전 승인·서류 필요"
        },
        {
          "medicationId": "00000000-0000-4000-8000-000000000001",
          "productName": "약 B",
          "status": "NO_RESTRICTION_FOUND",
          "displayLabel": "확인 범위 내 제한 미발견"
        },
        {
          "medicationId": "00000000-0000-4000-8000-000000000002",
          "productName": "약 C",
          "status": "PROHIBITED",
          "displayLabel": "반입 금지"
        }
      ]
    }
  ],
  "nextCursor": null
}
```

- **에러**: `400` (`INVALID_HISTORY_QUERY`), `503` (`ASSESSMENT_HISTORY_UNAVAILABLE`)

---

### 3-7. 조회 기록 상세 조회 (스냅샷)

- **Method & Path**: `GET /api/assessments/history/{historyId}`
- **용도**: 기록 카드의 `상세보기` 클릭 시 당시 판정 결과 스냅샷과 재조회용 당시 요청 입력 반환
- **Path Parameters**:
  - `historyId` (UUID, 필수 — UUID 형식이 아닌 값도 존재하지 않는 기록으로 취급해 `404 HISTORY_NOT_FOUND` 반환)
- **Response (`200 OK`)**:
  - `POST /api/assessments` 응답과 같은 스냅샷 구조에서 **`sessionId`를 제외**하고, 재조회용 **`input` 필드(`{ medications, answers? }`, `destination`·`sessionId` 제외)**를 포함한다.
  - 저장 당시 스냅샷을 그대로 반환하므로 기능 도입 이전에 저장된 구 스냅샷 호환을 위해 다음 필드는 선택(optional)이다:
    - `rules[].targetDestinationClass`
    - `rules[].nextAction`
    - `medications[].requiredProcedures` (이 필드가 추가되기 전 기록은 저장된 `nextAction`을 사용)
    - `coverage`, `scope`
    - `questions[].fieldId`, `questions[].constraints` (구 스냅샷은 `questions[].kind`가 `"TRAVELER_DAILY_DOSE"`일 수 있다)
- **에러**: `404` (`HISTORY_NOT_FOUND`), `503` (`ASSESSMENT_HISTORY_UNAVAILABLE`)

---

### 3-8. 조회 기록 삭제

- **Method & Path**: `DELETE /api/assessments/history/{historyId}`
- **용도**: 기록 카드의 `삭제` 버튼 (현재 브라우저 세션 소유의 기록만 소프트 삭제)
- **Path Parameters**:
  - `historyId` (UUID, 필수 — 잘못된 UUID 형식도 `404 HISTORY_NOT_FOUND` 반환)
- **Response (`204 No Content`)**: 본문 없음
- **에러**: `404` (`HISTORY_NOT_FOUND`), `503` (`ASSESSMENT_HISTORY_UNAVAILABLE`)

---

### 3-9. 유지보수 실행 목록 조회 (시연용, 인증 없음)

- **Method & Path**: `GET /api/maintenance-runs`
- **용도**: 시연 화면에서 최근 유지보수 실행 목록을 읽기 전용으로 조회한다(시작 시각 최신순 최대 50개). 실행 시작·승인·반려 기능은 이 경로에 없다.
- **Response (`200 OK`)**:

```json
{
  "runs": [
    {
      "runId": "run-20261208-001",
      "status": "DONE",
      "result": "VALIDATED",
      "inputKind": "official_sources",
      "target": "backend",
      "errorMessage": null,
      "startedAt": "2026-12-08T01:00:00.000Z",
      "finishedAt": "2026-12-08T01:02:30.000Z",
      "eventCount": 5,
      "latestStage": "VALIDATING",
      "applyModes": ["DATA"]
    }
  ]
}
```

- **필드 참고**:
  - `status`: `QUEUED` | `RUNNING` | `DONE` | `ERROR`
  - `result`: `VALIDATED` | `NO_CHANGE` | `ESCALATED` | `FAILED` | `null`
  - `inputKind`: `scenario` | `official_sources` | `check_result` | `deltas` | `deltas_v2` | `revalidation` | `null`
  - `target`: `backend` | `demo` | `null`
  - `latestStage`: `CHECKING_SOURCES` | `ROUTING` | `RESEARCHING` | `BASELINE` | `DATA_PATCH` | `CODE_PATCH` | `VALIDATING` | `EVALUATING` | `null`
  - `applyModes`: 점검 내역의 변경 구간이 사용한 반영 방식 배열(`DATA` 데이터 수정, `CODE_REQUIRED` 코드 수정 필요, `CODE_PATCH` 코드 수정안). 없으면 빈 배열

---

### 3-10. 유지보수 실행 상세 조회 (시연용, 인증 없음)

- **Method & Path**: `GET /api/maintenance-runs/{runId}`
- **용도**: 실행 상태·결과, 단계별 이벤트(`events`), 공식 출처별 점검 내역(`sourceChecksOverview`, `sourceChecks`), 수정안 버전별 정책 diff·변경 보고서·근거·판정 변화(`impact`)·사람 확인 항목(`humanChecks`)·독립 정답 평가(`groundTruth`)·검증 시도(`validationAttempts`), 비교 원문 스냅샷(`snapshots`), 재검증 대상(`revalidates`)을 조회한다.
- **Path Parameters**:
  - `runId`: `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$` (형식 불일치 시 `404 MAINTENANCE_RUN_NOT_FOUND`)
- **Response (`200 OK`)**: `maintenanceRunSummary` 필드에 다음 필드를 추가한다.
  - `reportText` (`string | null`): 수정안이 없는 결과(`NO_CHANGE`, `ESCALATED`)의 변경 보고서. 수정안이 있으면 `null`이고 보고서는 `proposals[].reportText`에 있다.
  - `proposals` (배열): `version`, `baselineCommitSha`, `approvable`, `notApprovable` (`VALIDATION_FAILED` | `GROUND_TRUTH_FAILED` | `HYPOTHETICAL_RULE` | `DEMO_TARGET` | `DEMO_REQUEST` | `UNRESOLVED_QUESTIONS` | `NOT_MARKED_APPROVABLE`), `patchText`, `reportText`, `changes`, `evidence`, `impact`, `humanChecks`, `groundTruth`, `validationAttempts`, `revalidatedByRunIds`
  - `snapshots` (배열): `{ sourceId, sourceUrl, role: "PREVIOUS" | "CURRENT", sha256, capturedAt }`
  - `sourceChecksOverview` (`string | null`): 어디를 점검했고 무엇이 바뀌었는지 BE가 고정 문구로 요약한 문장. 점검한 출처가 없으면 `null`
  - `sourceChecks` (배열): 출처마다 `{ sourceId, authority, sourceUrl, status, statusLabel, previousVersion, currentVersion, versionLabel, summary, findings[] }`. 각 `finding`은 `kind`, `kindLabel`, `meaningChanged`, `locator`, `previousText`, `currentText`, `currentTextKo`, `reason`, `applyMode`, `applyModeLabel`, `changeId`를 담는다
  - `revalidates` (`{ runId, version } | null`)
  - `events` (배열): `{ seq, at, stage, message }`
- **에러**: `404` (`MAINTENANCE_RUN_NOT_FOUND`)

---

### 3-11. 유지보수 실행 근거 원문 스냅샷 조회 (시연용, 인증 없음)

- **Method & Path**: `GET /api/maintenance-runs/{runId}/snapshots/{sha256}`
- **용도**: 해당 실행의 `snapshots` 또는 수정안 `evidence`에 포함된 원문 스냅샷만 AI 하네스에서 읽기 전용으로 중계한다.
- **Path Parameters**:
  - `runId`: `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`
  - `sha256`: 소문자 16진수 64자 (`^[0-9a-f]{64}$`)
- **Response (`200 OK`)**:
  - PDF 매직 바이트(`%PDF-`)면 `Content-Type: application/pdf`, 아니면 HTML이어도 `Content-Type: text/plain; charset=utf-8` + `Content-Security-Policy: sandbox`로 반환한다. 공통으로 `X-Content-Type-Options: nosniff`와 `Content-Disposition: inline; filename="<sha256>.<pdf|txt>"`를 붙인다.
- **에러**: `404` (`MAINTENANCE_RUN_NOT_FOUND`, `MAINTENANCE_SNAPSHOT_NOT_FOUND`), `503` (`MAINTENANCE_HARNESS_UNAVAILABLE`)

---

### 3-12. 내부 의존 서비스 연결 점검

- **Method & Path**: `GET /internal/health`
- **인증**: 헤더 `x-internal-token` 필수
- **용도**: MySQL 및 AI 유지보수 하네스 연결 상태를 확인한다.
- **Response (`200 OK` — 모두 `"ok"` / `503 Service Unavailable` — 하나 이상 `"unavailable"`)**:

```json
{
  "mysql": "ok",
  "harness": "ok"
}
```

- **에러**: `401` (`UNAUTHORIZED`)

---

### 3-13. 내부 정책 버전 점검

- **Method & Path**: `GET /internal/health/policy-release`
- **인증**: 헤더 `x-internal-token` 필수
- **용도**: 현재 정책을 판정에 쓸 수 있는지 확인한다. `releaseId`와 `policyCommitSha`는 모두 상태 해시이며, 아래 예시의 형식과 달리 64자다.
- **Response (`200 OK` — 준비 완료)**:

```json
{
  "status": "ready",
  "releaseId": "00000000-0000-4000-8000-000000000100",
  "policyCommitSha": "abc1234567890abcdef1234567890abcdef12345"
}
```

- **Response (`503 Service Unavailable` — 준비 불가)**:
  - `{ "status": "no_active_release" | "unavailable" }`
- **에러**: `401` (`UNAUTHORIZED`)

---

### 3-14. 내부 유지보수 실행 상태 알림 수신

- **Method & Path**: `POST /internal/maintenance-runs/notifications`
- **인증**: 헤더 `x-internal-token` 필수
- **용도**: AI 유지보수 하네스가 실행 상태 변경을 알리는 웹훅 경로. 알림 본문의 `status`를 그대로 신뢰하지 않고 BE가 AI `GET /runs/{run_id}`를 다시 읽어 DB(`MaintenanceRun`, `ChangeProposalVersion`, `SourceSnapshot`)에 동기화한다.
- **Request Body** (최대 4 KB):

```json
{
  "run_id": "run-20261208-001",
  "status": "DONE"
}
```

- `run_id` (필수): `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`
- `status` (선택): `QUEUED` | `RUNNING` | `DONE` | `ERROR`
- **Response (`200 OK`)**: BE가 동기화해 저장한 실행 상태 반환.

```json
{
  "run_id": "run-20261208-001",
  "status": "DONE"
}
```

- **에러**: `400` (`INVALID_MAINTENANCE_NOTIFICATION`, `issues` 포함 가능), `401` (`UNAUTHORIZED`), `404` (`MAINTENANCE_RUN_NOT_FOUND`), `413` (`PAYLOAD_TOO_LARGE`), `503` (`MAINTENANCE_HARNESS_UNAVAILABLE`)

---

## 4. 미구현 2차 확장 범위 (Gap)

1차 API(국가, 의약품 검색·상세, 다중 품목 판정·판정 세션, 조회 기록 목록·상세·삭제, 시연용 유지보수 실행·스냅샷 조회, 내부 점검·알림, OpenAPI 문서)는 모두 구현 완료되었다. 남은 2차 확장 범위는 다음과 같다.

1. **사진 기반 의약품 인식**:
   - `POST /api/medications/recognize` (`multipart/form-data` 기반 사진 촬영·파일 업로드 의약품 인식)
2. **사용자 인증 및 기록 이관**:
   - `/api/auth/*` (카카오 로그인 연동 및 익명 브라우저 세션 조회 기록의 `userId` 계정 이관)
3. **관리자 인증 기반 유지보수 실행·승인·반려·배포 경로 (`be/src/review/`)**:
   - 관리자 권한 확인을 거친 유지보수 실행 시작, 수정안 승인·반려, 반영 작업 트리거 및 운영자 전체 조회 기록 열람·감사 HTTP API
4. **여행 예정일 기준 시행일 적용**:
   - 판정 요청에 여행 예정일을 받아 `reviewedOn` 대신 해당 날짜 기준 규정을 적용하는 확장([#255](https://github.com/WooDDANG/yakgwa/issues/255))
