# ADR-0012: 규정 변경의 시행일은 근거 출처 문서의 최신 업데이트 일자로 정한다

- **상태:** Accepted
- **일자:** 2026-12-07
- **대체됨(이행 전):** 출처 업데이트 일자를 시행일로 정하는 결정 전체는 [ADR-0018](0018-mysql-current-policy-ssot.md)이 대체한다. 이행이 끝날 때까지 코드는 이 문서대로 동작한다.
- **관련 이슈:** #271, #325(결정 2026-12-07: 시행일은 출처 문서의 업데이트 일자를 기준으로 최신을 쓴다)
- **보충:** [ADR-0001](0001-deterministic-engine-and-agentic-maintenance.md)의 HITL 승인, [ADR-0011](0011-be-owns-source-records.md)의 BE 출처 ID

## 배경

Delta v2(설계서 §8.4)의 `effectiveDateStatus`는 `CONFIRMED`·`UNVERIFIED`·`UNKNOWN`이었고, `CONFIRMED`가 아니면 승인 가능이 될 수 없었다. 점검기는 시행일을 모델 분류나 표에서 옮겨 `UNVERIFIED`나 `UNKNOWN`으로 두고, 연구 에이전트(#294)도 모델이 적은 `CONFIRMED`를 `UNVERIFIED`로 낮췄다. 그래서 자동으로 만든 수정안은 다른 조건을 모두 만족해도 늘 사람 확인 필요로 끝났고, 사람이 시행일을 확인한 delta를 `deltas_v2`로 다시 실행해야 했다.

## 결정

- **시행일은 근거 출처 문서의 업데이트 일자다.** Delta v2 근거(`evidence[]`)가 가리키는 원문 스냅샷 버전마다 다음 순서로 처음 있는 일자를 찾는다(`ai/checker/revision.py`의 `source_date`). 모델을 쓰지 않고 정해진 규칙으로만 찾는다.
  1. **원문 일자**(`SOURCE_TEXT_DATE`): 정규화한 본문 줄에서 개정·갱신을 뜻하는 말(`最終更新日`·`更新日`·`改正`·`改訂`·`更新`, `Last updated`·`Updated`·`Revised`·`Last modified`) 바로 앞뒤에 붙은 날짜(西暦·令和·平成, `YYYY-MM-DD`·`YYYY/MM/DD`, 영문 월 이름)와 표에 적힌 판 날짜. 같은 문서에 여럿이면 가장 늦은 일자. 그런 말이 붙지 않은 날짜(예: "令和2年9月1日以降")는 보지 않는다.
  2. **문서 메타데이터**(`SOURCE_METADATA_DATE`): 받을 때의 HTTP `Last-Modified`, HTML `<meta>`의 수정 일자(`article:modified_time`, `dcterms.modified` 등), PDF 정보 사전의 `ModDate` 중 가장 늦은 일자.
  3. **수집 시점**(`SNAPSHOT_COLLECTED_DATE`): 그 버전을 처음 수집한 시각의 날짜(UTC).
- **근거가 여럿이거나 버전이 여럿이면 가장 늦은 일자를 쓴다.** 같은 일자면 앞의 근거(원문 → 메타데이터 → 수집 시점)를 고른다.
- **`UNKNOWN`과 `UNVERIFIED`에 모두 적용하고, 모델이 적은 시행일도 덮어쓴다.** 점검 결과 변환(`deltas_from_check_result`)과 유지보수 실행(`patcher.backend`, `deltas_v2` 입력 포함)은 `UNVERIFIED`·`UNKNOWN`을 덮어쓰고, 연구 에이전트는 모델이 낸 상태와 관계없이(`CONFIRMED` 포함) 덮어쓴다. 사람이 확인한 `CONFIRMED`는 연구 에이전트 밖에서는 그대로 둔다.
- **고른 근거를 상태와 사유로 남긴다.** `effectiveDateStatus`는 위 세 상태 중 하나가 되고, `effectiveDateReason`에 어느 근거 출처(원문 스냅샷 해시)의 어떤 일자(원문 발췌, 메타데이터 이름과 값, 수집 시각)를 골랐는지와 다른 근거의 일자를 적는다. 이 세 상태의 시행일은 승인 판정(`admit`)의 의미 검사가 원문 스냅샷으로 다시 계산해 같아야 하고, 사유가 없으면 무효다.
- **시행일은 승인을 막지 않는다.** 승인 판정(`admit`)은 시행일 때문에 승인 불가(`BLOCKED`)를 만들지 않는다. 다른 조건(근거 발췌, 기준 커밋, 미해결 질문 없음, 가상 아님, 검증 통과)을 만족하는 delta는 점검 결과에서 승인 가능한 실제 BE DATA 수정안까지 간다.
- **시행일과 근거는 승인 화면 자료에 드러난다.** 수정안의 `regulation_deltas`(Delta v2)와 항목별 처리 결과(`delta_results[].effective_date`: 일자, 상태, 사유), 유지보수 실행 상태의 `delta_results`, 변경 보고서의 "Delta v2 처리 결과" 표에 시행일과 근거가 남는다.
- **원문 스냅샷 저장소는 옮긴 버전의 문서 정보도 남긴다.** 새 판을 저장하며 이전 판을 `history/`로 옮길 때 그 판의 확인 정보(HTTP `Last-Modified`, 판 날짜, 수집 시각)를 `history/<시각>.state.json`에 둔다. 이 파일이 없는 예전 버전은 파일 이름의 시각을 수집 시점으로 쓴다.

## 검토한 대안

- **사람이 시행일을 확인하기 전에는 승인 불가(이전 방식):** 자동 수정안이 늘 사람 확인 필요로 끝나 유지보수 자동화의 효과가 없고, 확인한 delta를 다시 실행하는 절차가 따로 필요했다. 결정(#325)이 바꿨다.
- **모델이 원문에서 읽은 시행일을 쓰기:** 같은 원문에서 실행마다 다른 일자가 나올 수 있고 근거를 다시 계산해 볼 수 없다. 정해진 규칙으로 찾은 일자만 쓴다.
- **원문 전체(머리글·꼬리말 포함)에서 일자 찾기:** 새 소식 목록처럼 다른 문서의 갱신 일자를 읽을 수 있다. 점검기가 비교하는 본문 영역과 표만 본다.

## 결과

- Delta v2 계약(`be/src/dto/regulation-delta.dto.ts` → `contracts/regulation/delta.schema.json`)의 `effectiveDateStatus`에 세 상태를 더하고 선택 필드 `effectiveDateReason`을 더했다. 더하기만 한 변경이라 `contractVersion`은 `2.0.0` 그대로이고 예전 delta도 계약을 지킨다.
- 시행일은 실제 규정의 시행일이 아니라 근거 문서가 마지막으로 바뀐 날이다. 문서가 바뀌지 않은 채 나중에 시행되는 개정은 그 일자를 원문에서 찾지 못하면 수집 시점이나 메타데이터 일자가 된다. 승인 전에 사람이 변경 보고서의 시행일과 사유를 본다.
- ADD 후보 규정의 `effectiveFrom`은 Delta v2의 시행일과 같다(#326, #271 결정). 승인 판정(`admit`)이 시행일을 정하면 후보 규정의 `effectiveFrom`도 같은 일자로 맞추고, 다르면 무효(`INVALID`)로 본다. 점검 결과에 시행일이 없는 새 규칙도 근거 출처 문서의 업데이트 일자로 후보 규정을 만든다. 성분군 파일에는 시행일이 없으므로 성분군 delta에는 해당하지 않는다.
