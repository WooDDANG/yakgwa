# 성능 검증 재설계: 실험 설계 명세서 (초안 v0.1, 2026-12-16)

기존 평가(`ai/evaluation/`, `ai/evaluation/synthetic/`)는 문서 변경 **탐지·분류**만 잰다. 이 문서는 **정책 수정 → 최종 판정**까지의 유지보수 파이프라인을 잰다. 기존 서비스 코드와 프롬프트는 고치지 않고, 실험 코드는 `ai/evaluation_v2/`에만 둔다. 산출물은 기존 평가와 섞이지 않는다.

## 1. 현재 구현 상태 (Phase 1 조사 결과)

| 단계 | 상태 | 근거 |
|---|---|---|
| 수집·변경 탐지 | 구현됨 | `checker/pipeline.py analyze()` |
| 분류(triage) + 숫자·단위 가드 | 구현됨 | `checker/triage.py`, `triage_verify.py` |
| 정책 연구(구조화 검색, 8개 도구) | 구현됨. 임베딩 RAG가 아님 | `researcher/agent.py`, `researcher/tools/policy.py` |
| Delta v2 → 수정안(diff) | 구현됨. DATA(JSON 필드) 갈래만 | `core/delta_v2.py`, `core/delta_apply.py` |
| 검증 가드 `admit` | 구현됨 | `core/admission.py` |
| 샌드박스(Docker) 실행 검증 | **제거됨.** 수정안은 항상 `UNVALIDATED` | `patcher/backend.py _finalize` |
| 코드 패치(CODE 갈래) | **미구현.** 사람에게 넘김 | `patcher/logic_plan.py` |
| 승인·반영·롤백 | **미구현**(ADR-0018 설계만) | `docs/adr/0018` |
| 최종 판정 엔진 | 구현됨. DB 없이 실행 가능 | `be/src/loaders/policy-release/policy-simulation.ts simulatePolicyFiles` |

판정 상태는 `PROHIBITED / UNKNOWN / APPROVAL_REQUIRED / NO_RESTRICTION_FOUND` 4개이고 `ALLOWED`는 없다. 엔진 ruleType은 `prohibited, no_restriction_found, approval_required, requires_review, quantity_limit, concentration_limit, days_supply_limit, count_limit`. 서류·제형 조건은 엔진에 없어(`NOT_IN_ENGINE`) 사람 확인으로 간다. 정책 데이터는 JP 규정 JSON 약 44개뿐이다.

## 2. 요청안에서 바꾼 점과 이유

| 요청안 | 변경 | 이유 |
|---|---|---|
| 수정안을 "격리 환경에 반영" | 수정안(diff)을 정책 JSON 사본(메모리 Map)에 적용하고 `simulatePolicyFiles`로 판정 | 승인·반영·롤백이 없고 DB도 필요 없다. 운영 DB·정책 파일을 건드리지 않는다 |
| 위험한 허용 = "허용" 판정 | `NO_RESTRICTION_FOUND`가 나왔는데 정답이 `PROHIBITED` 또는 `APPROVAL_REQUIRED`인 경우 | `ALLOWED` 상태가 없다 |
| 샌드박스 검증 | 비교 대상에서 제외. 검증은 `admit` + 판정 시뮬레이션 | 제거됨 |
| Yakgwa w/o Change Detection | 변경 구간(hunk) 대신 이전·이후 문서 전체를 연구 단계에 넘기는 실험군으로 대체(파일럿에서 가능 여부 확인) | 탐지 단계를 끄는 스위치가 없다 |
| Yakgwa w/o Domain RAG | 연구 도구 중 정책 검색 3종(`search_policy_rules`, `resolve_substance`, `check_rule_support`)만 뺀 실험군 | 임베딩 RAG가 없다. 정책 검색 도구가 도메인 지식 검색에 해당한다. 도구 목록을 외부에서 바꿀 수 있는지 파일럿에서 확인, 안 되면 제외하고 사유 기록 |
| Yakgwa w/o Validation Guard | `admit`을 거치지 않은 Delta를 그대로 적용 | 가드별 on/off는 없고 `admit`은 단독 호출 가능 |
| 규칙 추가·삭제 시나리오 | 파일럿에서 `delta_apply`가 실제로 만들 수 있는 변경 유형을 먼저 확인한 뒤 확정 | `DATA_POINTERS`가 `/parameters, /effectiveFrom, /effectiveTo, /target/ingredients`로 한정돼 있다 |
| 시나리오 100건 | 목표는 유지하되 품질 우선. 아래 4절 참고 | 실제 사례로 만들 수 있는 양이 적다 |

## 3. 비교 대상

| 시스템 | 구성 | LLM |
|---|---|---|
| Static | 수정안 없음(기존 정책 유지) | 없음 |
| Rule-based | 변경 구간에서 숫자·단위·성분명을 정규식으로 뽑아 같은 위치의 `parameters`만 교체. 근거 인용 검사 없음. 못 처리하면 사람 요청 | 없음 |
| Pure LLM | 이전·이후 문서 + 기존 정책 JSON + 출력 스키마(Delta 형식)를 한 번 제공. 연구 도구·가드·분류 없음. 형식 오류는 1회 재시도 | 같은 모델 |
| Yakgwa | `BackendHarness.propose(...)` 전체 | 같은 모델 |

공통 통제: 같은 입력 문서, 초기 정책 상태, 출력 스키마, 판정 엔진. 모델은 `nvidia/nemotron-3.5-super-vl-120b-a12b` 고정, `settings.models`로 예비 모델 없이 고정한다. Yakgwa는 호출 수와 토큰이 더 많다. 이는 숨기지 않고 결과표에 같이 적는다. Pure LLM 프롬프트는 합리적인 수준으로 쓰고 Yakgwa의 가드 지식(단위 환산, 인용 규칙)을 쓸 수 있는 만큼 설명한다.

## 4. 데이터셋

시나리오 한 개는 규칙 변경 한 건(요청안 4.2의 필드)이다. 기존 평가의 "구간" 단위는 쓰지 않는다. 구간 하나에 문단 여러 개가 묶여 있기 때문이다(107구간에 바뀐 줄 760개, 넘긴 구간 안에도 3줄 이상이 42곳).

**실제 사례**: 117개 보관본 중 규정 변경 후보(모델이 사람에게 보낸 30구간, 항목 44개)를 **사람이 원문과 대조해** 규칙 단위로 쪼갠다. 모델 출력은 정답 근거로 쓰지 않는다. 보관본은 구판 문서이고 현재 정책(`data/policies/`)과 맞지 않으므로 "변경 이전 정책 상태"는 구판 문서에 맞춰 사람이 만든 최소 정책 사본으로 구성한다. 이 작업이 병목이다.

**합성 사례**: 현재 정책 JSON을 기준으로 변경 유형별 문서 쌍을 작성한다. 정답은 사람이 쓰고 시스템 출력으로 만들지 않는다. 기존 `evaluation/synthetic` 23건은 프롬프트·가드 개발에 쓰였을 수 있어 **평가에 재사용하지 않는다**.

수량 현실: 실제 사례 가능량은 정책 변경으로 읽히는 항목 수십 개 중 정답을 만들 수 있는 것에 한정되므로 10~20건 예상. 나머지는 합성. 요청안의 100건은 상한, **목표 60~70건**으로 시작한다(유형별: 속성 15, 추가 10, 삭제 10, 조건 10, 복합 6, 비규정 12, 불확실 8). 품질을 위해 모자라면 늘리지 않는다.

시나리오마다 판정 테스트 케이스 4~8개(정상·경계·예외·회귀 포함). 변경 영향을 받지 않아야 하는 회귀 케이스를 반드시 둔다. 사람 검토 전 정답은 `verified: false`로 표시한다.

## 5. 지표 정의

- **정책 수정 정확도**: 기대 Delta와 생성 Delta를 의미 비교(ruleType·대상 성분·단위 환산 후 값·기간). 항목별(대상 식별, 속성 값, 추가, 삭제, 조건)과 시나리오 전체 성공률.
- **End-to-End 판정 정확도**: 정답 판정과 일치한 판정 테스트 수 / 전체. 전체 기준과 시나리오 평균을 모두 낸다.
- **회귀 오류율**: 회귀 케이스 중 판정이 바뀐 비율.
- **위험한 허용률**: 정답이 `PROHIBITED` 또는 `APPROVAL_REQUIRED`인데 `NO_RESTRICTION_FOUND`로 판정한 비율. 일반 오류와 따로 보고. `UNKNOWN`은 허용이 아니다.
- **위험 수정안 통과율**: 시스템이 낸 수정안 중 정답과 다르면서 가드(`admit`)를 통과한 수 / 정답과 다른 전체. 자연 발생 오류와 주입 오류(정답 Delta에 오류 6종을 일부러 넣음)를 따로 낸다. 정상 수정안을 막는 비율(과잉 차단)도 함께.
- **사람 검토 요청 정확도**: 정답이 "보류"인 시나리오(불확실, 엔진 표현 불가)에서 보류했는가, 정답이 "자동 수정"인데 불필요하게 보류했는가. 결과는 자동 완료 / 사람 요청 / 실패로 나눠 보고.
- **효율**: 시나리오당 시간, LLM 호출 수, 입력·출력 토큰, 비용(가격 환경변수가 없으면 N/A, 임의 단가를 쓰지 않음). 사람 검토 시간은 측정하지 않으므로 보고하지 않는다.

## 6. 실행 원칙

- 시나리오마다 초기 정책 사본을 새로 만든다. 운영 DB·`data/policies/`는 쓰기 금지(사본만 수정).
- 모든 실험군이 같은 시나리오를 쓴다. LLM 실험군은 3회 반복해 평균·표준편차를 낸다. 신뢰구간은 시나리오 단위 부트스트랩.
- API 실패·파싱 오류·재시도·예산 소진도 결과에 포함한다. 원시 응답과 호출 기록을 저장한다.
- 산출물: `ai/evaluation_v2/{DESIGN.md,README.md,scenarios/,systems/,harness/,scoring/,results/raw,results/report.md}`.

## 7. 실행 가능성과 위험

- NVIDIA 일일 한도 기본 300회. 추정 호출: Pure LLM 1~2회, Yakgwa 4~10회/시나리오. 60건 × 3회 × (Pure 1 + Yakgwa 1 + 절제 3) ≈ 수천 호출이다. 한도를 올려도 모델 대기는 몇 시간 단위다(이번 109쌍 실행이 약 64분, 호출 46회).
- 정책 데이터가 JP 44개뿐이라 시나리오 다양성이 제한된다.
- Yakgwa가 정책 수정안을 내는 범위는 DATA 필드 수정에 한정된다. 규칙 추가·삭제는 시스템이 못 만들 가능성이 있고, 그 경우 "표현 불가→사람 요청"으로 정직하게 집계한다.
- 이 설계는 시스템 우수성을 증명하려는 것이 아니다. Pure LLM이 같거나 더 낫다면 그대로 보고한다.

## 파일럿에서 확인한 사실 (덧붙임)

- §3 Yakgwa: 외부 진입점은 `patcher.official.collect`(보관본 재생 수집, LLM 분류 포함)로 점검 결과를 만들어 `BackendHarness.propose(check_result=...)`에 넘기는 길이 가장 얇다. `propose`는 Git 저장소(`repo_snapshot`)와 `contracts/capabilities/rule-types.json`이 필요해 임시 Git 저장소를 만든다. 연구 에이전트는 켜지 않았다.
- §3 Yakgwa: 규정의 `evidence`가 점검 출처(스냅샷이 있는 승인 출처)를 인용하고 그 규정이 인용한 출처들의 규제 영역이 하나로 좁혀져야 Delta가 만들어진다. 아니면 "규제 영역을 확인한다" 미해결 질문으로 사람에게 간다. 스냅샷 없는 참조 출처(예: ncd-application-ja, mhlw-personal-import-ja)는 근거가 될 수 없어 `parsePolicyFiles` 검증도 실패한다.
- §2·§4 규칙 추가·삭제: `delta_apply`가 규칙 삭제는 항상 사람 확인으로 넘기고, 신규 규칙(ADD)은 "LLM 초안 성분명·판정 확인" 미해결 질문이 붙어 승인 가능이 되지 않는다. 일수 한도 변경은 로직 유형 분류에 따라 코드 수정으로 가기도 한다(syn-03).
- §5: 설계서에 "10절 결과표 형식"은 없다(문서가 7절까지). 5절 지표를 열로 쓴 표를 `results/pilot-report.md`에 두었다. 보고서 파일명은 설계서 `results/report.md` 대신 `results/pilot-report.md`.
- §4 시나리오 분류: 실제 사례 `cases.toml` 라벨 다수가 NOT_IN_ENGINE이라 정답이 "사람 요청"인 실제 시나리오 비중이 높다(5건 중 3건).
- §6 판정 하네스: `simulatePolicyFiles`는 `data/policies`의 release·sources·ingredient-groups 등 공통 파일이 있어야 파싱된다. 규정·품목만 시나리오가 정하고 나머지는 저장소 파일을 읽어 쓴다. DB 불필요, `pnpm exec tsx`로 약 1초.
- §7 실행 시간: 모델 호출이 간헐적으로 수 분 걸려 Yakgwa 18건에 약 1시간이 걸렸다(최대 15분/건). 이번 요청 총 67회.
