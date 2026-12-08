# ADR-0009: 판정 계약의 원본은 BE Zod이고 JSON Schema는 생성물이다

- **상태:** Accepted
- **일자:** 2026-12-07
- **관련 이슈:** #271, #277, #278, #279
- **대체:** [글로벌 규제 설계서](../architecture/global-regulatory-architecture.md)의 D03과 §4.3 중 "JSON Schema Draft 2020-12를 원본으로 채택한다"는 결정

## 배경

FE는 판정 요청·결과 타입을 따로 손으로 정의하고, BE는 같은 모양을 `be/src/dto/`의 Zod로 정의한다. 둘이 어긋나도 자동으로 잡히지 않는다. 설계서의 D03은 FE·BE·AI 공통 계약을 JSON Schema로 두고 각 언어의 타입과 검증기를 거기서 만들자고 했다. 그런데 BE는 이미 Zod로 요청을 검증하고 OpenAPI 문서(`/openapi.json`)도 Zod에서 만든다. JSON Schema를 원본으로 두면 BE의 Zod 검증을 JSON Schema 검증기로 바꾸거나, Zod와 JSON Schema를 손으로 함께 고쳐야 한다.

## 결정

- **원본은 BE Zod다.** 판정 요청(`assessmentRequest`), 판정 결과(`assessmentResult`), 추가 질문(`followUpQuestion`), 추가 질문의 답(`followUpAnswer`)은 `be/src/dto/assessment.dto.ts`의 Zod 정의가 원본이다. 규정 계약인 Canonical Regulation Delta v2(`regulationDelta`)는 `be/src/dto/regulation-delta.dto.ts`가 원본이고, 후보·이전 규정은 정책 원본 적재기의 `regulationFile`을 그대로 쓴다(#271 결정 1, 5, #287). 이후 보충으로 출처 레코드(`sourceRecord`)는 `be/src/dto/source-record.dto.ts`가 원본이며([ADR-0011](0011-be-owns-source-records.md)), 판정 엔진의 규칙 유형 capability 목록은 `be/src/policies/rule-handlers.ts`의 규칙 handler 정의가 원본이다(#268).
- **JSON Schema와 파생 목록은 생성해 커밋한다.** `pnpm run contracts:generate`가 Zod 4의 `z.toJSONSchema`로 `contracts/assessment/{request,result,question,answer}.schema.json`(Draft 2020-12), Delta v2의 `contracts/regulation/delta.schema.json`, 출처 레코드의 `contracts/source/record.schema.json`을 만들고, 함께 판정 엔진 capability 목록 `contracts/capabilities/rule-types.json`(#268)과 출처 목록 `contracts/source/catalog.json`([ADR-0011](0011-be-owns-source-records.md))도 생성한다. `$id`는 `urn:yakgwa:contract:<묶음>:<이름>`(예: `assessment:request`, `regulation:delta`, `source:record`)이고 계약끼리 `$id`로 참조한다. 파일마다 `$comment`로 생성물이며 직접 고치지 않는다고 적는다.
- **Zod가 받아들이는 입력을 표현한다.** 생성은 `io: "input"`으로 한다. `z.strictObject`는 다른 필드를 막고 `z.object`는 허용하므로, 판정 결과에 조회 기록 필드를 더한 판정 응답도 판정 결과 계약을 통과한다.
- **CI가 생성물을 검사한다.** Backend CI가 `pnpm --filter @yakgwa/be contracts:check`로 BE 정의에서 다시 만든 결과와 커밋한 파일을 비교하고(다르거나 더는 생성하지 않는 파일이 남아 있으면 실패), Frontend CI가 `pnpm --filter @yakgwa/fe contracts:check`로 FE 타입 생성물을 검사한다. `pnpm run check:push`는 루트 `pnpm run contracts:check`로 BE·FE 검사를 모두 실행한다.
- **공통 fixture로 의미를 맞춘다.** `contracts/<묶음>/fixtures/<계약>/{valid,invalid}/`의 fixture를 BE 시험이 Zod와, 커밋한 JSON Schema(Ajv 2020)로 함께 검증해 두 결과가 같아야 한다. FE(#278)와 AI(#279)는 같은 fixture를 쓴다.
- 기존 snake_case 유지보수 계약(`contracts/*.schema.json`)은 소비자가 옮겨갈 때까지 지금처럼 손으로 관리한다.

## 검토한 대안

- **JSON Schema를 원본으로 두고 Zod를 생성(설계서 원안):** BE 요청 검증과 OpenAPI 문서가 모두 Zod에 있어 생성기를 하나 더 두거나 검증 경로를 바꿔야 한다. `.trim()`처럼 값을 바꾸는 검사와 오류 메시지를 JSON Schema로 옮기기 어렵다.
- **OpenAPI 문서(`/openapi.json`)를 계약으로 쓰기:** 경로·응답 코드까지 묶여 있어 AI가 판정 계약만 읽기 어렵고, 계약마다 `$id`를 줄 수 없다.
- **Zod와 JSON Schema를 손으로 함께 관리:** 지금 FE 타입과 같은 어긋남이 다시 생긴다.

## 결과

- 판정 계약을 바꾸려면 Zod 정의를 고치고 `pnpm run contracts:generate`로 생성물을 다시 만들어 함께 커밋한다. 계약을 바꾸는 PR은 저장소 소유자가 승인한다(#271 결정 9).
- JSON Schema로 표현하지 못하는 Zod 검사는 생성물에 빠진다. 지금은 `unit`의 앞뒤 공백 제거(`.trim()`) 뒤 길이 검사가 그렇다. 생성물은 공백만 있는 `unit`을 통과시키지만 BE는 거부한다. 공통 fixture는 두 검증기가 같은 결과를 내는 사례만 둔다. 표현할 수 없는 변환(`transform` 등)을 계약에 넣으면 생성이 실패한다(`unrepresentable: "throw"`).
- FE 타입 생성(#278)과 AI의 하위 폴더 계약 검증(#279)은 이 생성물을 입력으로 쓴다. FE 타입은 커밋한 JSON Schema에서 `json-schema-to-typescript`로 `fe/src/contracts/assessment.generated.ts`에 만들고(`pnpm run contracts:generate`가 JSON Schema 다음에 만든다), `pnpm run contracts:check`와 Frontend CI가 다시 만든 결과와 같은지 검사한다. JSON Schema의 `minItems`·`maxItems`는 FE 타입에 옮기지 않는다(튜플 타입이 되면 FE가 배열로 요청을 만들 수 없다).
