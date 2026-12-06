# 약과 (YakGwa) FE-BE API 명세서

이 문서는 여행 의약품 조회 FE 화면 계획(메인 / 기록 > 이전 조회 목록 / 약 상세 모달)과 현재 백엔드 코드(`be/src/api/openapi.ts`, `be/src/dto/`, `be/prisma/schema.prisma`)를 기준으로 합의된 API 계약을 정의한다.

도메인 용어와 판정 상태 기준은 루트 [GLOSSARY.md](../GLOSSARY.md)를 따른다.

---

## 1. 공통 규칙

### 기본 URL 및 형식

- Base Path: `/api`
- Content-Type: `application/json` (단, 2차 확장 예정인 사진 인식은 `multipart/form-data`)
- 출발 국가(`origin`): 도메인 정의상 한국(`KR`)으로 고정한다. 요청 본문에서 생략하거나 `KR`을 기본값으로 사용한다.
- 목적지 국가(`destination`): ISO 3166-1 alpha-2 코드(예: `JP`, `US`)를 사용한다.
- 인증 / 세션: 현재 단계에서는 `express-session` 기반 **익명 세션 쿠키**로 사용자별 **조회 기록**을 구분한다. 추후 로그인 도입 시 `sessionId`와 `userId(nullable)`를 통해 기존 익명 기록을 계정으로 이관할 수 있도록 설계한다.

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

모든 오류 응답은 JSON이고 본문은 `{ "code": "..." }` 형식이다. 스택이나 내부 메시지는 담지 않는다. 판정 요청 형식 오류만 `issues`를 함께 담을 수 있다.

경로별 오류(각 엔드포인트의 **에러** 항목에 경로별 코드만 적는다):

- `400 Bad Request`: 요청 형식 오류 또는 미지원 품목 (`INVALID_SEARCH_QUERY`, `INVALID_MEDICATION_ID`, `INVALID_ASSESSMENT_REQUEST`, `UNSUPPORTED_MEDICATION`, `INVALID_HISTORY_QUERY`)
- `404 Not Found`: 존재하지 않는 리소스 (`MEDICATION_NOT_FOUND`, `HISTORY_NOT_FOUND`)
- `503 Service Unavailable`: 활성 **정책 버전 (`PolicyRelease`)** 사용 불가 (`POLICY_RELEASE_UNAVAILABLE`), 조회 기록 저장소 사용 불가 (`ASSESSMENT_HISTORY_UNAVAILABLE`)

모든 경로에 공통인 오류(원본은 OpenAPI `CommonError`이고, 아래 표는 그 요약이다):

| 상태  | `code`                   | 조건                                                                                     |
| :---- | :----------------------- | :--------------------------------------------------------------------------------------- |
| `4xx` | `INVALID_REQUEST`        | 경로별 코드가 없는 클라이언트 오류(요청 중단, 잘못된 압축 본문 등). 원래 상태를 유지한다 |
| `401` | `UNAUTHORIZED`           | 내부 API 인증 실패. `Cache-Control: no-store`를 붙인다                                   |
| `404` | `NOT_FOUND`              | 정의되지 않은 경로                                                                       |
| `413` | `PAYLOAD_TOO_LARGE`      | 요청 본문 크기 초과 (16 KB)                                                              |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | 지원하지 않는 요청 본문 문자셋·인코딩                                                    |
| `500` | `INTERNAL_ERROR`         | 처리되지 않은 서버 오류                                                                  |

---

## 2. 엔드포인트 요약

| 구분       | Method   | Path                                   | 용도                                              | 현재 백엔드 상태                                                          |
| :--------- | :------- | :------------------------------------- | :------------------------------------------------ | :------------------------------------------------------------------------ |
| 헬스체크   | `GET`    | `/health`                              | 서버 기동 확인                                    | 구현됨                                                                    |
| 국가       | `GET`    | `/api/countries`                       | 지원 목적지 국가 목록 조회                        | 신규                                                                      |
| 의약품     | `GET`    | `/api/medications`                     | 의약품 이름 검색 (드롭다운)                       | 구현됨 (확장 필요: `imageUrl`)                                            |
| 의약품     | `GET`    | `/api/medications/{medicationId}`      | 약 상세 모달 (기본정보·국가별 요약·최근 업데이트) | 신규                                                                      |
| 판정       | `POST`   | `/api/assessments`                     | 다중 품목 반입 판정 및 조회 기록 자동 저장        | 구현됨 (확장 필요: 다중 품목, 수량 optional, `displayLabel`, `historyId`) |
| 조회 기록  | `GET`    | `/api/assessments/history`             | 이전 조회 목록 및 메인 최근 기록 조회             | 신규                                                                      |
| 조회 기록  | `GET`    | `/api/assessments/history/{historyId}` | 특정 조회 기록 스냅샷 상세 조회                   | 신규                                                                      |
| 조회 기록  | `DELETE` | `/api/assessments/history/{historyId}` | 특정 조회 기록 삭제                               | 신규                                                                      |
| (2차 확장) | `POST`   | `/api/medications/recognize`           | 사진 촬영·파일 업로드 기반 의약품 인식            | 2차 범위 (추후 설계)                                                      |

---

## 3. API 상세 명세

### 3-1. 지원 목적지 국가 목록 조회

- **Method & Path**: `GET /api/countries`
- **용도**: 메인 화면 도착 국가 선택 드롭다운 구성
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

---

### 3-2. 의약품 이름 검색

- **Method & Path**: `GET /api/medications`
- **용도**: 메인 화면 약 이름 검색 드롭다운 및 추가 목록 카드 구성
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
  - `imageUrl`과 `category`(효능 분류)는 nullable(`string | null`)이며, 미등록 품목은 `null`을 반환한다. `imageUrl`이 `null`인 경우 FE에서 기본 플레이스홀더 이미지를 표시한다.
- **에러**: `400` (`INVALID_SEARCH_QUERY`), `503` (`POLICY_RELEASE_UNAVAILABLE`)

---

### 3-3. 약 상세 정보 조회 (상세 모달 `DETAIL-01`)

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
  "medicationClass": "OTC",
  "imageUrl": "https://cdn.example.com/medications/med-a.png",
  "approvedDosage": "1일 3회, 1회 1정",
  "strengths": [
    {
      "whoInn": "acetaminophen",
      "amount": "500",
      "amountUnit": "mg",
      "basisQuantity": "1",
      "basisUnit": "tablet"
    }
  ],
  "countrySummaries": {
    "noRestrictionOrConditional": [
      {
        "countryCode": "JP",
        "countryName": "일본",
        "status": "APPROVAL_REQUIRED",
        "displayLabel": "사전 승인·서류 필요",
        "summary": "1개월 분량 초과 시 사전 확인 서류 필요"
      }
    ],
    "restricted": [
      {
        "countryCode": "US",
        "countryName": "미국",
        "status": "PROHIBITED",
        "displayLabel": "반입 금지",
        "reason": "지정 제한 성분 포함"
      }
    ]
  },
  "recentUpdates": [
    {
      "updatedAt": "2026-12-04",
      "countryCode": "JP",
      "summary": "일본 후생노동성 의약품 반입 기준 검토 반영",
      "sourceAuthority": "MHLW",
      "sourceUrl": "https://www.mhlw.go.jp/..."
    }
  ]
}
```

- **비고**:
  - `countrySummaries`와 `recentUpdates`는 별도 수동 텍스트 테이블이 아니라, 현재 활성 `PolicyRelease`의 `RegulationVersion`, `RegulationEvidence`, `SourceDocument`에서 수량 무관(성분·품목 기준)으로 동적 집계하여 반환한다.
- **에러**: `400` (`INVALID_MEDICATION_ID`), `404` (`MEDICATION_NOT_FOUND`), `503` (`POLICY_RELEASE_UNAVAILABLE`)

---

### 3-4. 의약품 반입 판정 조회 (다중 품목)

- **Method & Path**: `POST /api/assessments`
- **용도**: 메인 화면 `조회` 및 기록 화면 `재조회` (최신 `PolicyRelease` 기준 판정 + 조회 기록 스냅샷 자동 저장)
- **Request Body**:

```json
{
  "destination": "JP",
  "medications": [
    {
      "medicationId": "00000000-0000-4000-8000-000000000000",
      "quantity": 6,
      "unit": "tablet"
    },
    {
      "medicationId": "00000000-0000-4000-8000-000000000001"
    }
  ]
}
```

- **요청 필드 규칙**:
  - `destination`: ISO 3166-1 alpha-2 국가 코드 (필수)
  - `medications`: 1개 이상의 의약품 배열 (필수)
  - `quantity` (양의 정수, 선택), `unit` (string 1~32자, 선택): 미입력 시 성분 기준 1차 판정을 수행하며, 수량 의존 규정이 걸린 품목은 `UNKNOWN`(`판단 보류`) 또는 `questions`로 안내한다.
- **Response (`200 OK`)**:

```json
{
  "historyId": "hist-00000000-0000-4000-8000-000000000001",
  "origin": "KR",
  "destination": "JP",
  "assessedAt": "2026-12-06T12:00:00+09:00",
  "policyVersion": "2026.12.04",
  "policyCommitSha": "abc123...",
  "medicationDataVersion": "2026.12.04",
  "reviewedOn": "2026-12-04",
  "referenceSources": [
    {
      "url": "https://www.mhlw.go.jp/...",
      "locator": "Section 2",
      "authority": "MHLW",
      "checkedOn": "2026-12-04"
    }
  ],
  "medications": [
    {
      "medicationId": "00000000-0000-4000-8000-000000000000",
      "productName": "약 A",
      "imageUrl": "https://cdn.example.com/medications/med-a.png",
      "status": "PROHIBITED",
      "displayLabel": "반입 금지",
      "reason": "반입 금지 성분 포함",
      "rules": [
        {
          "id": "rule-jp-001",
          "type": "INGREDIENT_BAN",
          "parameters": {},
          "effectiveFrom": "2026-01-01",
          "effectiveTo": null,
          "targetType": "INGREDIENTS",
          "targetMedicationClass": null,
          "targetIngredientIds": ["ing-1"],
          "evidence": [
            {
              "url": "https://www.mhlw.go.jp/...",
              "locator": "Section 2"
            }
          ],
          "status": "PROHIBITED",
          "displayLabel": "반입 금지",
          "reason": "규정 상세 사유"
        }
      ],
      "nextAction": "대체 약품 상담 권장"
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
      "amount": "3000",
      "unit": "mg",
      "knownSubtotal": "3000"
    }
  ],
  "questions": [],
  "disclaimer": "본 결과는 참고용이며 공식 통관 허가를 보장하지 않습니다."
}
```

- **에러**: `400` (`INVALID_ASSESSMENT_REQUEST`, `UNSUPPORTED_MEDICATION`), `503` (`POLICY_RELEASE_UNAVAILABLE`, 조회 기록 저장 실패 시 `ASSESSMENT_HISTORY_UNAVAILABLE`). 본문 크기 초과·문자셋 오류 등은 공통 오류를 따른다.

---

### 3-5. 조회 기록 목록 조회 (`HISTORY-01` 및 메인 상단 최근 기록)

- **Method & Path**: `GET /api/assessments/history`
- **용도**:
  - 메인 화면 상단 최근 기록 (`limit=2`)
  - 기록 화면 이전 조회 목록 (`limit=10`, 커서 페이지네이션)
- **Query Parameters**:
  - `limit` (integer, 선택, 기본값 `10`, 최대 `50`)
  - `cursor` (string, 선택): 다음 페이지 조회용 커서
- **Response (`200 OK`)**:

```json
{
  "histories": [
    {
      "historyId": "hist-00000000-0000-4000-8000-000000000001",
      "origin": "KR",
      "destination": "JP",
      "assessedAt": "2026-12-06T12:00:00+09:00",
      "policyVersion": "2026.12.04",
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

- **에러**: `400` (`INVALID_HISTORY_QUERY`), `503` (`ASSESSMENT_HISTORY_UNAVAILABLE`). 조회 기록 API의 응답은 모두 `Cache-Control: no-store`를 붙인다.

---

### 3-6. 조회 기록 상세 조회 (스냅샷)

- **Method & Path**: `GET /api/assessments/history/{historyId}`
- **용도**: 기록 카드의 `상세보기` 클릭 시 당시 판정 결과(스냅샷) 표시
- **Response (`200 OK`)**: `POST /api/assessments` 응답과 동일한 구조(조회 당시 `policyVersion` 및 판정 결과 스냅샷)
- **에러**: `404` (`HISTORY_NOT_FOUND`), `503` (`ASSESSMENT_HISTORY_UNAVAILABLE`)

---

### 3-7. 조회 기록 삭제

- **Method & Path**: `DELETE /api/assessments/history/{historyId}`
- **용도**: 기록 카드의 `삭제` 버튼
- **Response (`204 No Content`)**: 본문 없음
- **에러**: `404` (`HISTORY_NOT_FOUND`), `503` (`ASSESSMENT_HISTORY_UNAVAILABLE`)

---

## 4. 현재 백엔드 코드 대비 구현 작업 목록 (Gap)

1. **Prisma 스키마 (`be/prisma/schema.prisma`)**:
   - `MedicationVersion` 또는 `CatalogEntry`에 `imageUrl String?`, `category String?` 컬럼 추가.
   - `AssessmentHistory` 및 `AssessmentHistoryItem` 테이블 신설 (`sessionId`, `userId` nullable, `origin`, `destination`, `policyReleaseId`, 판정 스냅샷 JSON 등).
2. **판정 API (`POST /api/assessments`)**:
   - `medications`를 단일 tuple에서 다중 배열로 확장.
   - `quantity`, `unit`을 optional로 변경하고 수량 미입력 시의 보수적 처리(`UNKNOWN` / `questions`) 추가.
   - `decisionStatus`에 `NO_RESTRICTION_FOUND`, `APPROVAL_REQUIRED` 포함 및 `displayLabel` 매핑 추가.
   - 판정 완료 시 조회 기록 자동 저장 및 `historyId` 반환.
3. **신규 API 라우트/서비스**:
   - `GET /api/countries`
   - `GET /api/medications/{medicationId}` (활성 `PolicyRelease` 기반 국가별 요약·최근 업데이트 동적 집계)
   - `GET /api/assessments/history`, `GET /api/assessments/history/{historyId}`, `DELETE /api/assessments/history/{historyId}`
4. **2차 확장 (이번 명세 범위 외)**:
   - `POST /api/medications/recognize` (사진 촬영·파일 업로드 인식)
   - `/api/auth/*` (로그인 도입 및 익명 세션 기록 이관)
