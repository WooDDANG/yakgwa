# 백엔드 코드 가이드

[ADR-0004](../adr/0004-layered-backend-architecture.md)의 레이어별 책임을 BE 전체에 적용한다. HTTP DTO, 애플리케이션 입력과 결과, Entity, Prisma 모델이 만나는 지점에서 변환을 명시한다.

## 책임과 의존 방향

| 위치                     | 책임                                                                                                                      | 직접 사용하는 코드                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `api/`, `review/` (예정) | Express 라우트와 핸들러에서 요청 검증, 인증·세션 처리, HTTP 상태와 응답 변환 (`review/`는 관리자 승인·반려 경로로 미구현) | `dto/`, `middlewares/`, 애플리케이션 모듈              |
| `middlewares/`           | 요청 로깅(`request-log`), `Cache-Control: no-store`, 내부 토큰 검증, 공통 404·오류 응답                                   | `api/failures.ts`, `api/result-response.ts`, `config/` |
| `dto/`                   | HTTP 입력·출력 형식, OpenAPI·계약 생성과 공유하는 Zod 스키마, HTTP 경계의 데이터 변환                                     | 내부 입력·결과의 타입, `entity/`의 공통 값             |
| `services/`              | 활성 정책 버전 조회, 작업 순서, 판정 세션·조회 기록·유지보수 실행 조율                                                    | `entity/`, `policies/`, 필요한 저장·클라이언트 계약    |
| `entity/`                | 표준 판단 입력, 판정 입력 매핑(`assessment-input`), 공통 도메인 값과 타입                                                 | 다른 Entity와 도메인 값                                |
| `policies/`              | 규정 적용 여부, 며칠분, 성분량, 함유 비율, 추가 질문(Input Registry), 판정 상태 계산                                      | `entity/`, 순수 계산에 필요한 라이브러리               |
| `repositories/`          | Prisma 쿼리, 저장과 트랜잭션, 저장된 행과 내부 데이터(또는 view)의 변환                                                   | Prisma Client, `entity/`, 구현하는 저장 계약           |
| `clients/`               | AI 유지보수 하네스 등 외부 HTTP 서비스 호출 adapter (`maintenance-harness.ts`)                                            | HTTP 클라이언트, `entity/`, 서비스 클라이언트 계약     |
| `config/`                | 환경 변수 검증(`env.ts`), 로거 설정(`logger.ts`)                                                                          | `zod`, 로깅 라이브러리                                 |
| `loaders/`, 시작 지점    | 의존성 생성과 주입, CLI 인자·파일 읽기, 계약 생성, 프로세스 생명주기                                                      | 연결할 애플리케이션 모듈과 adapter                     |

라우트 핸들러가 Controller 역할을 맡는다. 파일을 나누는 기준은 재사용하거나 독립적으로 설명할 책임이다. 요청마다 필요한 정책 버전 선택이나 조회 흐름은 `services/`가 조율하고, 앱 조립 코드(`loaders/compose-app.ts`)에는 의존성 연결과 시작·종료 처리를 둔다. 앱 생성 함수(`createApp`)는 `internalToken`, `checkConnections`, `assessmentHistory`, `catalog`, `assess`, `maintenanceRuns`, `maintenanceRunViews`를 모두 필수 인자로 받고(`trustProxyHops`, `logger`는 선택) 스스로 Service를 조립하지 않는다. HTTP 테스트는 같은 Service를 in-memory 저장소로 조립한다(`tests/support/test-app.ts`). 활성 정책 버전의 커밋 비교와 목적지 목록의 시행일 필터 같은 업무 규칙도 Service가 맡고, 저장소는 조회한 행을 내부 타입으로 돌려준다. 정책 적재 CLI는 커밋 파일을 읽고 적재를 요청하며, Prisma adapter가 DB 기록과 트랜잭션을 맡는다.

## 데이터가 바뀌는 지점

| 흐름                                     | 변환 책임                                                                                                                                  | 확인할 내용                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| HTTP 요청 → 요청 DTO → 애플리케이션 입력 | Controller가 Zod로 검증하고 내부 입력을 구성한다. 변환이 길거나 재사용되면 HTTP 쪽에 함수로 둔다.                                          | 목적지 코드, 품목, 수량·단위, 추가 질문 답의 생략 의미를 보존한다.                                                           |
| 애플리케이션 입력 → 조회·판정            | Service가 정책 버전을 선택하고 조회에 필요한 값만 전달한다. 저장소가 반환한 Entity와 사용자 입력을 결합해 순수 정책 함수에 전달한다.       | 한 판정에 같은 정책 버전과 검토 품목 데이터가 쓰인다.                                                                        |
| Prisma 행 → Entity 또는 내부 조회 결과   | Repository가 업무에 필요한 필드를 고르고 DB 표현을 내부 타입으로 변환한다. 저장할 때도 Repository가 내부 입력을 Prisma 쓰기 값으로 바꾼다. | `Decimal`, 날짜, JSON, DB의 `null` 의미를 보존한다. Prisma 행, Prisma Client 타입과 HTTP DTO는 저장소의 반환 계약 밖에 둔다. |
| 내부 판정 결과 → 응답 DTO → HTTP 응답    | Controller가 성공·실패를 HTTP 상태로 바꾸고 응답 계약에 맞는 필드를 선택한다. DTO 스키마는 OpenAPI와 계약 테스트에 사용한다.               | 응답 필드와 상태 코드, 필드 생략·`null`, 정책 버전과 근거 정보를 보존한다.                                                   |

### 변환 함수를 두는 기준

- **요청 DTO**는 HTTP 값의 검증과 정규화를 담당한다. Zod가 검증한 값과 `AssessmentInput`의 필드와 의미가 같으면 타입을 확인하고 그대로 넘긴다. HTTP의 문자열·별칭·기본값을 애플리케이션이 쓰는 값으로 바꿀 때는 Controller 쪽에서 변환한다.
- **Repository → Entity** 변환은 DB 표현을 내부에서 쓰는 값으로 바꿀 때 둔다. 예를 들어 Prisma의 `Decimal`을 정밀도를 유지하는 문자열로 바꾸고, 날짜를 판정에 쓰는 UTC 날짜로 바꾼다. 함량을 확인하지 못한 경우의 `null`도 이 지점에서 명시한다. 변환을 여러 조회·쓰기에서 재사용하거나 규칙에 이름이 필요하면 Repository 안의 함수로 묶는다.
- **응답 DTO**는 HTTP로 보내는 구조를 정한다. 결과와 구조가 같으면 `satisfies`로 검사하고 바로 전달한다. 필드를 골라 보내거나 이름을 바꿀 때는 응답 객체를 구성한다. `satisfies`는 컴파일 시 타입을 검사하므로 필드 선택은 객체를 만드는 코드에서 이뤄진다.
- **도메인 결과 타입**은 `entity/`에 이름 있는 타입으로 선언하고, 그 결과를 만드는 정책 함수와 Service가 반환 타입으로 명시한다. 판정 엔진 안에서만 쓰는 중간값(파라미터 해석, 소계)은 추론해도 된다. 판정 결과(`AssessmentResult`), 조회 기록 스냅샷(`AssessmentSnapshot`), 의약품 상세(`MedicationDetail`)가 그 예다. 도메인 계약을 `ReturnType<typeof 함수>`로 추론하지 않는다. 그러면 구현이 바뀔 때 HTTP 응답과 저장 형식이 조용히 따라 바뀐다. Service 계약도 명시적인 타입으로 둔다. 저장 계약 인터페이스는 그것을 쓰는 Service가 소유하고, 그 안에서 쓰는 도메인 타입은 Entity에서 가져온다.

간단한 조회도 같은 기준을 적용한다. 의약품 검색은 검증한 `q`만 Service에 넘기고, 결과를 `{ medications } satisfies MedicationSearchResponse`로 감싸 보낸다. [검색 라우트](../../be/src/api/routes/medications.route.ts)

조회 기록의 Controller는 커서의 HTTP 문자열 형식과 Base64url 변환을 맡는다. 조회 기록 Service는 디코딩한 위치의 시각과 기록 ID가 유효한지 확인하고, 다음 위치를 계산한다. 응답의 커서 문자열은 Controller에서 만든다. [조회 기록 라우트](../../be/src/api/routes/assessment-history.route.ts) · [조회 기록 Service](../../be/src/services/assessment-history.ts)

### 반입 판정 예시

`req.body → assessmentRequestWithAnswers → AssessmentRequestInput → Service(createAssessment) → AssessmentResponse → res.json`이 HTTP 흐름이다. Repository는 Prisma 행을 view(`MedicationView`, `RuleView`)로 투영한 뒤 `entity/assessment-input.ts`를 통해 하나의 `AssessmentBatch`로 변환한다. Service는 배치에서 공통 정책과 품목 데이터를 꺼내 `AssessmentData`를 구성하고, 판정 세션·조회 기록·디버깅 추적 저장을 함께 조율한다.

**DTO와 Controller**. `assessmentRequestWithAnswers`는 판정 요청 계약(`assessmentRequest`)에 더해 추가 질문 답 값이 Input Registry 필드의 `kind`와 제약에 맞는지 `answerValueProblem`으로 검증한다. `parseOr`가 이를 실행하고 실패하면 필드별 상세(`issues`)와 함께 실패 이름을 돌려준다. `AssessmentResponse`(판정 결과, 조회 기록 정보, 판정 세션 `sessionId`)는 OpenAPI와 공유하는 응답 스키마에서 추론한다. `prepareSession`은 필요할 때 Express 세션을 저장하고 브라우저 세션 ID를 돌려주는 함수다. [요청·응답 스키마](../../be/src/dto/assessment.dto.ts) · [조회 기록·판정 응답 스키마](../../be/src/dto/assessment-history.dto.ts) · [판정 라우트](../../be/src/api/routes/assessments.route.ts)

```ts
const parsed = parseOr(
  assessmentRequestWithAnswers,
  request.body,
  "invalid_assessment_request"
);
if (!parsed.ok) {
  send(response, parsed);
  return;
}

const input: AssessmentRequestInput = parsed.value;
send<AssessmentResponse>(
  response,
  await assess(input, () => prepareSession(request))
);
```

**실패 결과 표**. Service는 예상한 실패의 이름을 타입(`AssessmentFailure`)으로 선언하고, `unsupported_medication`처럼 이름으로 반환한다. HTTP 상태는 모른다. 실패 이름마다 HTTP 상태, 오류 본문, OpenAPI 응답 설명은 [실패 결과 표](../../be/src/api/failures.ts) 한곳에서 정한다. 정의되지 않은 경로(`not_found`), 내부 API 인증 실패(`unauthorized`), 서버 오류(`internal_error`) 같은 공통 오류도 이 표에 있다. 라우트는 경로가 낼 수 있는 실패 목록(`assessmentFailures`)을 두고, `resultSender(assessmentFailures)`로 만든 `send`로 응답한다. OpenAPI는 경로를 등록할 때 같은 목록을 `failures`로 넘겨 표에서 오류 응답을 만든다. 실패를 추가하면 표에 한 줄을 넣고 Service의 실패 타입에서 그 이름을 반환한다. 라우트의 실패 목록에 빠뜨리면 `send`의 타입 검사가 실패한다. 정책 카탈로그처럼 `Result`를 돌려주는 조회는 라우트가 성공 값만 응답 모양으로 바꾸고 실패는 그대로 `send`에 넘긴다.

예상하지 못한 오류(처리되지 않은 DB 장애, 판정 엔진 예외)는 실패 이름으로 감싸지 않고 던진다. 공통 오류 처리기가 `500 INTERNAL_ERROR`로 응답한다. 단, `503` 처리는 경로에 따라 구분된다:

- `/api/assessments` prefix에 붙은 세션 미들웨어 바로 뒤의 `sessionStoreUnavailable`이 세션 저장소 장애를 `503 ASSESSMENT_HISTORY_UNAVAILABLE`로 응답한다.
- `GET`·`DELETE /api/assessments/history` 핸들러 안에서 난 예외는 `sessionStoreUnavailable`이 받지 않으므로 공통 오류 처리기의 `500 INTERNAL_ERROR`로 간다.
- 반면 `POST /api/assessments`는 `createAssessment` 서비스 안에서 판정 세션 저장소 오류를 `judgement_session_unavailable`(`503`), `prepareSession`과 `history.record`의 조회 기록 저장 오류를 `assessment_history_unavailable`(`503`)로 명시적으로 잡아 반환한다.

`/api`와 `/internal` 아래 응답은 앱에서 한 번에 `Cache-Control: no-store`를 붙인다.

**Service**. [판정 Service](../../be/src/services/assessment.ts)는 순수 판정 실행(`assess`)과 세션·이력·디버깅 조율(`createAssessment`)로 역할을 나눈다. `assess`는 [정책 카탈로그](../../be/src/services/policy-catalog.ts)(`PolicyCatalog`)의 `loadAssessments`로 요청에 담긴 품목을 한 번에 조회해 원래 요청 순서대로 기본 입력과 짝지어 결정론적 판단 엔진(`assessSelection`)과 적용 범위(`assessmentScope`)에 넘긴다. 같은 품목이 여러 줄에 있으면 조회는 한 번만 하고 각 줄의 수량과 단위는 판정 입력에 보존한다. `createAssessment`는 그 바깥에서 ① `sessionId`가 있으면 판정 세션을 열어 만료 여부를 확인하고 발급된 질문의 답만 필터링하며, ② 판정 결과의 활성 정책 버전이 세션 고정 버전과 다르면 `policy_version_changed`(`409`)를 돌려주고, ③ 판정 세션을 생성하거나 갱신한 뒤, ④ 브라우저 세션 확정(`prepareSession`)과 조회 기록·디버깅 추적 저장(`history.record`)을 조율한다.

```ts
async function assess(
  load: LoadAssessments,
  { destination, medications, answers }: AssessmentInput
) {
  const medicationIds = [
    ...new Set(
      medications.map(({ medicationId }) => medicationId.toLowerCase())
    ),
  ];
  const loaded = await load(medicationIds, destination);
  if (!loaded.ok) return failAssessment(loaded.failure);
  const batch = loaded.value;

  const selection: AssessmentSelection[] = [];
  for (const input of medications) {
    const data = batch.medications.get(input.medicationId.toLowerCase());
    if (!data) return failAssessment("unsupported_medication");
    selection.push({ input, data: { ...data, ...batch.policy } });
  }
  const [first, ...rest] = selection;
  if (!first) throw new Error("판정할 품목이 없습니다.");
  return ok({
    ...assessSelection([first, ...rest], answers),
    scope: assessmentScope(destination),
  });
}

// createAssessment({ catalog, history, sessions, logger, now }) 안에서 조율:
// 1. sessionId가 있으면 openSession → 만료·없으면 judgement_session_expired(409)
//    → 발급 질문 답만 필터링(issuedAnswers)
// 2. assess(catalog.loadAssessments, input) 실행 및 소요 시간(durationMs) 측정
// 3. 세션 고정 policyVersion !== activePolicyVersion이면 policy_version_changed(409)
// 4. sessions.create / sessions.update (실패 시 judgement_session_unavailable, 503)
// 5. history.record(await prepareSession(), input, result.value, trace)
//    (실패 시 assessment_history_unavailable, 503; 디버깅 DB 쓰기는 비동기 격리)
// 6. ok({ ...snapshot, sessionId: judgementSessionId }) 반환
```

**Repository와 Entity (#342 단일 판정 입력 매핑)**. Prisma 조회(`repositories/mysql.ts`)와 DB 없는 격리 판정 실행(`loaders/policy-release/policy-simulation.ts`)이 십진수 문자열화·목적지 분류·근거 정렬에서 어긋나지 않도록 변환을 두 단계로 나눈다. `mysql.ts`의 `toMedicationView`·`toRuleView`가 Prisma 행에서 필요한 필드를 꺼내 `MedicationView`·`RuleView`를 만들고, `entity/assessment-input.ts`의 `toAssessmentMedication`·`toAssessmentRule`이 `DecimalValue` 문자열화(`Decimal.toString()`), `destinationClassFor` 계산, 성분·근거 정렬을 한곳에서 수행한다. 조회한 정책 버전의 검토일과 규정·coverage는 `AssessmentBatch.policy`에 한 번만 둔다. [Prisma 조회와 view 투영](../../be/src/repositories/mysql.ts) · [판정 입력 매핑](../../be/src/entity/assessment-input.ts) · [판정 Entity](../../be/src/entity/assessment.ts)

```ts
// repositories/mysql.ts: Prisma 행 → MedicationView / RuleView 투영
function toMedicationView(medication): MedicationView {
  return {
    medicationDataVersion: medication.id,
    productName: medication.productName,
    imageUrl: medication.imageUrl,
    medicationClass: medication.medicationClass,
    maxDaily:
      medication.maxDailyQuantity && medication.maxDailyUnit
        ? {
            quantity: medication.maxDailyQuantity,
            unit: medication.maxDailyUnit,
          }
        : null,
    destinationClasses: storedDestinationClasses.parse(
      medication.destinationClasses
    ),
    ingredients: medication.ingredients.map((item) => ({
      ingredientId: item.ingredientId,
      whoInn: item.ingredient.whoInn,
      amount: item.amount,
      amountUnit: item.amountUnit,
      basisQuantity: item.basisQuantity,
      basisUnit: item.basisUnit,
      percentage: item.percentage,
    })),
  };
}

// entity/assessment-input.ts: View → 판정 엔진 입력 (mysql.ts와 policy-simulation.ts가 공유)
export function toAssessmentMedication(
  medication: MedicationView,
  destination?: string
): AssessmentMedicationData {
  return {
    medicationDataVersion: medication.medicationDataVersion,
    productName: medication.productName,
    imageUrl: medication.imageUrl,
    medicationClass: medication.medicationClass,
    maxDaily: medication.maxDaily
      ? {
          quantity: decimalText(medication.maxDaily.quantity),
          unit: medication.maxDaily.unit,
        }
      : null,
    destinationClasses: medication.destinationClasses,
    destinationClass: destinationClassFor(
      medication.destinationClasses,
      destination
    ),
    ingredients: medication.ingredients.map((ingredient) => ({
      ingredientId: ingredient.ingredientId,
      whoInn: ingredient.whoInn,
      amount: nullableDecimalText(ingredient.amount),
      amountUnit: ingredient.amountUnit,
      basisQuantity: decimalText(ingredient.basisQuantity),
      basisUnit: ingredient.basisUnit,
      percentage: nullableDecimalText(ingredient.percentage),
    })),
  };
}
```

Matt Pocock의 공개 `ai-interviewer`도 Repository의 `rowToInterview()`에서 DB 행을 내부 타입으로 바꾸고, 라우트에서 Service 결과를 응답 객체로 감싼다. YakGwa는 같은 연결을 사용하며 판정의 요청·응답 스키마를 OpenAPI에 공유한다. [공개 Repository 예시](https://github.com/mattpocock/ai-interviewer/blob/main/apps/web/app/db/repositories/interview-repository.ts#L8-L34) · [공개 라우트 예시](https://github.com/mattpocock/ai-interviewer/blob/main/apps/web/app/routes/api.interviews.ts#L47-L69)

## 레이어 의존성 자동 검증 (ESLint)

ADR-0004의 레이어 경계는 전 경로에 적용되었으며, [BE ESLint 설정](../../be/eslint.config.mjs)이 정적 `import`와 동적 `import()`(템플릿 리터럴 포함) 모두를 기계적으로 검사한다(#158).

- **도메인 레이어 (`src/policies/**/*.ts`, `src/entity/**/*.ts`)**: Express·`swagger-ui-express`·`api/`·`dto/`·`review/`·`middlewares/`·`app`은 물론 `repositories/`·`generated/`·`clients/`·`loaders/`·`services/`·`@prisma/*`, 파일·네트워크 모듈(`node:fs`, `node:http(s)`, `node:net`, `undici` 등)의 import를 금지한다.
- **애플리케이션 레이어 (`src/services/**/*.ts`)**: Express·`swagger-ui-express`·`api/`·`dto/`·`review/`·`middlewares/`·`app` import를 금지한다.
- **자동 회귀 테스트**: [레이어 lint 테스트](../../be/tests/layer-lint.test.ts)가 레이어별 위반 사례와 허용 사례(`policies/`·`entity/`의 순수 라이브러리, `api/`·`repositories/`의 허용 의존성)를 ESLint `lintText`로 검증한다.

## PR 체크리스트

- [ ] 요청 DTO에서 애플리케이션 입력으로 넘어가는 지점과 애플리케이션 결과를 HTTP 응답으로 조립하는 지점을 찾을 수 있다.
- [ ] Prisma 행을 내부 조회 결과로 바꾸는 코드가 저장소에 있고, Service와 정책 함수가 명시된 내부 타입을 사용한다.
- [ ] 판정·조회 기록 조율은 Service, 판정 규칙은 `policies/`, HTTP 오류와 세션은 Controller 경로에서 처리한다.
- [ ] 기존 HTTP 상태와 응답, 판정·추가 질문, 정책 버전, 저장된 조회 기록의 호환성을 검증했다.
