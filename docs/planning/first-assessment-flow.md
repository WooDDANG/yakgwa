# 첫 의약품 판정 화면 흐름 기획

처음 방문한 여행자가 도착국과 가져갈 약을 선택하고, 판정 후 먼저 확인해야 할 약과 다음 행동을 찾을 수 있게 한다. 기존 검색·판정 API를 사용한다. [현재 웹 FE 연동](https://github.com/WooDDANG/yakgwa/pull/98)

## 화면 흐름

```text
도착국 선택 → 약 두 개 담기 → 소지 수량 확인 → 조회
                                                ↓
                  먼저 확인할 약 → 해당 약의 판정 사유와 공식 근거
                                                ↓
                             약 목록으로 돌아가기 → 입력 유지
```

## 메인 조회 화면

기존 출발국·도착국 카드 위에 `도착국 선택 → 약 담기 → 소지 수량 확인 → 결과 보기`를 한 줄로 안내한다. 조회 버튼 근처에는 아래 조건 중 먼저 해결할 항목 하나를 표시한다.

| 상태                                 | 안내와 동작                                                                                                |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 국가 목록 로딩·조회 실패             | 조회 버튼을 비활성화한다. 실패하면 기존 국가 목록 다시 불러오기를 사용한다.                                |
| 도착국 미선택                        | `도착 국가를 선택해 주세요.`를 표시한다. 기존 기본 도착국 선정 기준을 사용한다.                            |
| 빈 약 목록                           | `조회할 약을 한 개 이상 추가해 주세요.`를 표시한다.                                                        |
| 입력한 수량이나 단위가 올바르지 않음 | 약 이름과 고칠 값을 알려준다. 수량이 비어 있는 약은 기존 수량 생략 계약으로 조회할 수 있다.                |
| 조회 중·실패                         | 조회 중에는 중복 제출을 차단한다. API 실패는 기존 안내 문구를 쓰고 선택한 국가와 약 목록, 수량을 유지한다. |

## 사용하는 API

| API                        | 읽거나 보내는 데이터                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/countries`       | `origin.name`으로 출발국을 표시하고 `destinations[].code`와 `destinations[].name`으로 도착국 선택지를 만든다.                                                                                                                       |
| `GET /api/medications?q=…` | `medicationId`로 약 목록에 담는다. `productName`, `manufacturer`, `dosageForm`, `strengths`로 이름이 비슷한 품목을 구분한다.                                                                                                        |
| `POST /api/assessments`    | `destination`과 `medications` 배열을 보낸다. 각 항목은 `medicationId`와 수량을 입력했을 때의 `quantity`, `unit`으로 구성한다. 기존 상태별 개수와 정책 버전·검토일 표시는 응답의 `counts`, `policyVersion`, `reviewedOn`을 사용한다. |

[국가 조회 코드](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/features/countries/useCountries.ts) · [검색 호출 코드](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/features/medication-search/api.ts) · [판정 요청과 응답 타입](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/features/assessment/types.ts)

## 조회 결과 화면

현재 조회 결과의 상태별 개수 아래에 **먼저 확인할 약**을 둔다. `medications` 중 반입 금지 → 판단 보류 → 사전 승인·서류 필요 순으로 모아 보여주고, 같은 상태에서는 응답의 품목 순서를 따른다. 해당하는 약이 없으면 이 영역을 생략한다.

- 요약 항목에는 응답의 `productName`, `displayLabel`, `nextAction`을 표시한다.
- 요약 항목을 키보드 또는 터치로 선택하면 같은 `medicationId`의 카드로 이동한다. 카드 제목에 포커스를 옮겨 바로 읽을 수 있게 한다.
- 기존 카드에서 `reason`과 `rules[].evidence`에 담긴 공식 근거를 확인한다. 판단 보류도 다른 약과 함께 정상 결과로 표시한다.
- `약 목록으로 돌아가기`를 누르면 방금 사용한 도착국·약 목록·수량을 유지한다.

[현재 결과 화면](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/components/AssessmentReport/AssessmentReport.tsx)

## 추가 질문

응답의 `questions`는 품목 판정 카드 안에서 바로 답한다(#271 화면 결정 변형 A, #281). FE는 나라별로 질문을 나누지 않고, 질문의 `kind`로 입력을 고르며 `constraints`만 읽는다. 질문 문구는 BE `prompt`를 글자 그대로(HTML로 해석하지 않고) 보여 준다.

- **질문 상태:** 질문 오른쪽 위에 `답변 대기`·`모름`·입력한 값(예: `1.5 tablet`)을 표시한다. 질문 상태이며 판정 상태가 아니다. 아래에는 질문이 걸린 기준의 판정과 이유를 함께 보여 준다.
- **quantity:** 작은 숫자 입력 + `constraints.unit` + `답변`. `constraints.exclusiveMinimum`보다 큰 수만 보내고, 답의 `value.unit`에 `constraints.unit`을 붙인다.
- **모름:** 모든 종류에 `모름` 버튼이 있다. 누르면 `dontKnow: true`를 보내고, 모름으로 답한 질문에서 한 번 더 누르면 그 답을 거둬 답변 대기로 되돌린다. 답하지 않은 질문은 답을 보내지 않으므로 미응답과 모름이 구분된다.
- **지원하지 않는 kind:** boolean·enum·date(#282)와 조회 기록에 남은 예전 질문(`kind: TRAVELER_DAILY_DOSE`)은 입력 없이 `확인 필요: 이 질문은 아직 화면에서 답할 수 없어요.`를 표시한다.
- **다시 판정:** 답할 때마다 현재 목적지·약 목록·수량과 지금까지 보낸 모든 답으로 다시 판정한다. `약 목록으로 돌아가기` 후 다시 조회해도 답을 함께 보낸다. 목적지를 바꾸면 모든 답을, 약을 빼면 그 약의 질문에 보낸 답을 버린다. `초기화`와 최근 검색 불러오기도 답을 버린다.
- **여행 전체 질문:** 품목 목록 위에 한 줄로 두기로 했지만, 지금 추가 질문 계약은 `medicationId`가 항상 있어 여행 전체 질문이 없다. 계약에 생기면 그때 더한다.

[추가 질문 화면](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/components/AssessmentReport/FollowUpQuestion.tsx) · [종류별 입력](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/components/AssessmentReport/followUpFields.tsx)

## 검증 기준

1. 약을 담기 전 조회 버튼 근처에 안내가 보인다. 빈 약 목록으로는 판정 요청이 전송되지 않는다.
2. 실제 조회와 같은 요청으로 약 두 개를 보낸다. 한 품목만 판단 보류인 응답에서 요약에는 그 품목만 보이고, 이름과 다음 행동이 서버 응답과 일치한다.
3. 키보드로 요약 항목을 누르면 해당 카드 제목에 포커스가 간다. 같은 카드에서 원문 근거를 열 수 있다.
4. 결과에서 약 목록으로 돌아와도 도착국과 입력 수량이 유지된다. 모든 품목에서 확인 범위 내 제한을 발견하지 못한 응답은 요약 없이 기존 결과를 표시한다.
5. 추가 질문에 값이나 모름으로 답하면 그 답으로 다시 판정하고, 모름을 다시 누르면 답 없이 다시 판정한다. 목적지를 바꾸거나 약을 빼면 관련 답이 다음 조회에 실리지 않는다.

[기존 메인 조회 테스트](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/pages/MainPage.assessment.test.tsx) · [추가 질문 테스트](https://github.com/WooDDANG/yakgwa/blob/main/fe/src/pages/MainPage.followUp.test.tsx)
