# 약과 서비스 유사 Agentic AI 유지보수 사례 및 아키텍처 조사

> 작성 당시의 선행 사례 조사 기록입니다. 저장소에서 채택한 아키텍처 결정은 [ADR](../adr/)에서 확인할 수 있습니다.

> **조사 핵심 요약**
>
> 1. **도메인 관점(여행자 의약품 반출·반입):** Voyax Health, Boarding Gate, BorderTrip Tools 등 해외 여행 의약품 체커 서비스는 존재하나, 모두 **정적·수동 큐레이션 기반의 결정론적 DB 매칭** 방식이며, 공식 법령 변화를 감지해 내부 정책 코드를 Agentic AI로 자율 유지보수하는 공개 서비스는 **미확인** 상태다. 인접 도메인(IATA Timatic, Sherpa°, Avalara, Altana) 역시 **런타임은 결정론적 룰 엔진**으로 고정하고, 비정형 규정 수집·초안 생성에만 AI를 보조적으로 결합한 뒤 **인간 전문가(HITL) 승인**을 거치는 하이브리드 구조를 택한다.
> 2. **패러다임 관점(Regulatory-to-Code & 자율 코드 유지보수):** 외부 비정형 규정을 실행 가능한 규칙·코드로 변환하거나 테스트 하네스 기반으로 코드를 자율 유지보수하는 사례는 **상용 프로덕션(AWS Bedrock Automated Reasoning Checks, Stripe Minions, Norm AI, Ramp Policy Agent)**과 **학술·오픈소스(Catala, ARPaCCino, Compliance-to-Code, Code-as-Auditor, Policy→Tests, SWE-agent)** 양쪽에서 빠르게 성숙하고 있다.
> 3. **약과(YakGwa) 아키텍처 시사점:** 약과 기획서의 **"런타임 결정론 엔진 + 오프라인 Agentic 유지보수 하네스(Workflow 뼈대 + 격리 Worktree/Vitest Evaluator-Optimizer + Abstention + HITL)"** 구조는 Stripe Minions·AWS·Ramp·Anthropic이 실전에서 검증한 핵심 패턴과 높은 정합성을 보인다. 여기에 **① 구조화 중간 표현(IR), ② 원칙-예외(Default Logic) 및 시행일 모델링, ③ 관리자 승인용 Shadow Diff 리포트, ④ 반려 사례의 평가셋 자동 환류**를 보완하면 완성도와 차별성을 크게 높일 수 있다.

---

## 1. 도메인 관점: 해외 여행 의약품 및 글로벌 통관·규제 서비스 현황

### 1.1 해외 여행자 의약품 반출·반입 규제 확인 서비스 (직접 도메인)

현재 개인 여행자가 해외 반입 의약품 규정을 확인하는 경로는 크게 **공식 정부·국제기구 포털**과 **제3자 B2C 체커 서비스**로 나뉜다.

| 구분                                 | 서비스 / 기관                             | 주요 기능 및 아키텍처 방식                                                                                                                      | Agentic AI 기반 유지보수 여부                       | 1차 출처                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **정부·국제기구 공식 포털**          | 일본 후생노동성(MHLW), 싱가포르 HSA, INCB | 국가별 반입 한도(예: 일본 처방약 1개월·일반약 2개월, 싱가포르 3개월), 금지 성분 안내 및 사전 허가(예: 일본 _Yunyu Kakunin-sho_) 전자 신청 제공  | 없음 (정적 HTML/PDF 고시 및 전자 민원 포털)         | [MHLW 공식 안내](https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1_00001.html), [MHLW 전자신청](https://impconf.mhlw.go.jp/aicpte/page/login.jsp?lang=en/), [싱가포르 HSA](https://www.hsa.gov.sg/personal-medication), [INCB Travellers](https://www.incb.org/incb/en/travellers/index.html) |
| **B2C 의약품 체커 (원격 약사 연계)** | **Voyax Health**                          | 일본 MHLW 기준 등 수천 개 의약품 DB 검색 + 여행 예방접종/처방 계획 수립 + 면허 약사·임상의 검토(Telehealth) 연계                                | **미확인** (큐레이션 DB 매칭 + 인간 약사 리뷰 중심) | [Voyax Health](https://voyaxhealth.com)                                                                                                                                                                                                                                                                                                         |
| **B2C 의약품 체커 (룰 계산형)**      | **BorderTrip Tools**                      | 출발국·목적국·체류 기간·일일 복용량·주성분(API) 입력 ➔ 규칙 기반 알고리즘으로 총량/법정 한도 계산 후 통관 판정(Verdict) 및 서류 체크리스트 출력 | **미확인** (구조화된 규정 DB + 결정론적 계산 로직)  | [BorderTrip Tools](https://bordertriptools.com)                                                                                                                                                                                                                                                                                                 |
| **B2C 의약품 체커 (분류형)**         | **Boarding Gate**                         | ADHD 약물, 마약성 진통제, 주사제, 수면제 등 고위험 약물군과 주요 목적국 매핑 조회 및 서류 안내                                                  | **미확인** (정적·구조화 DB 조회 방식)               | [Boarding Gate](https://boardinggate.io)                                                                                                                                                                                                                                                                                                        |

> **직접 도메인 조사 결론**
>
> 기존 여행 의약품 체커들은 **런타임에서 LLM이 직접 판단하지 않고 구조화된 DB와 결정론적 로직을 사용한다**는 점에서 약과(YakGwa)와 동일한 안전 철학을 공유한다. 그러나 외부 정부 공지의 변동을 자동 감지해 **내부 데이터(JSON)와 판단 알고리즘 코드(TS)를 Agentic AI가 패치·테스트·보고하는 유지보수 파이프라인**을 공식 공개한 서비스는 확인되지 않았다.

### 1.2 인접 도메인: 글로벌 여행 입국 규제 및 통관·무역 컴플라이언스

의약품보다 시장 규모가 큰 **항공 입국·비자 규제**와 **글로벌 통관·관세(Trade Compliance)** 분야에서는 약과가 해결하려는 "외부 규정 변화 ➔ 내부 룰 엔진 유지보수" 문제가 이미 핵심 운영 과제로 자리 잡고 있다.

| 서비스                                               | 영역                                                  | 런타임 판단 방식                                                                    | 규정 변경 유지보수(AI + HITL) 방식                                                                                                                                                     | 1차 출처                                                           |
| ---------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **IATA Timatic**                                     | 항공 여객 입국·비자·보건 규정 (2,000+ 공식 출처)      | **100% 결정론적 룰 엔진** (의사결정 테이블/DAG). 오판 시 항공사 벌금·탑승 거부 직결 | 비정형 정부 고시·NOTAM·외교 문서 수집 후 NLP/자동화 추출로 변경 후보 생성 ➔ **도메인 전문가(HITL) 검증·승인** 후 룰 DB 컴파일 배포                                                     | [IATA Timatic 공식](https://www.iata.org/en/publications/timatic/) |
| **Sherpa°**                                          | 여행 입국 요건·eVisa API (`api.joinsherpa.com/v2`)    | 클라우드 네이티브 **결정론적 룰 엔진** (ISO 국가코드·여권·경유지 기반 JSON API)     | 정부·대사관 소스 수집 및 정규화 파이프라인 + 인간 컴플라이언스 분석가 최종 검증(HITL)                                                                                                  | [Sherpa° 공식](https://www.joinsherpa.com/)                        |
| **Avalara** (_Agentic Tax & Compliance_ / _Aviator_) | 190+개국 국경 간 세무·관세·HS 코드 분류               | 결정론적 세율/통관 엔진 + 에이전트 워크플로우 연동                                  | **Agentic AI**가 규제 피드 모니터링, HS 코드 분류, 면세 증명서 관리, 국경 간 규정 검증 워크플로우를 수행하되, 고위험·법적 책임 구간은 **감사 로그(Audit Trail)와 HITL 승인** 경계 유지 | [Avalara 공식](https://www.avalara.com/)                           |
| **Altana**                                           | 글로벌 밸류체인 및 통관 컴플라이언스 (미 CBP 등 협력) | 공급망 지식 그래프 + 제품별 컴플라이언스 프로필                                     | 관세·제재·원산지·FTA 규정 변화 시 **Agentic AI**가 상품의 통관 적합성 프로필을 동적으로 갱신해 통관 보류 리스크 완화                                                                   | [Altana 공식](https://altana.ai/)                                  |

---

## 2. 패러다임 관점: Regulatory-to-Code 및 자율 정책·코드 유지보수 사례

약과 기획서의 핵심 패러다임은 **"비정형 외부 문서 변화 감지 ➔ 내부 결정론적 데이터·코드 패치 생성 ➔ 격리 테스트 하네스 자가 수정(Evaluator-Optimizer) ➔ HITL 승인"**이다. 이와 가장 밀접한 **상용 프로덕션 4건**과 **학술·오픈소스 6건**을 1차 출처 기준으로 정리한다.

### 2.1 상용 프로덕션 및 엔지니어링 사례

#### ① Amazon Bedrock Guardrails — Automated Reasoning Checks (뉴로-심볼릭 정책 검증·개선)

- **1차 출처:** [AWS 공식 개요](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-automated-reasoning-checks.html), [핵심 개념](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-automated-reasoning-checks-concepts.html), [정책 생성](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-create-automated-reasoning-policy.html), [정책 테스트](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-test-automated-reasoning-policy.html), [정책 개선](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-troubleshoot-automated-reasoning-policy.html)
- **아키텍처 및 워크플로우:**
  - 자연어 규정 문서(최대 약 80K 토큰 / ~100페이지)를 입력하면 변수(Variables), 커스텀 타입(Custom Types), 논리 규칙(Rules)을 자동 추출해 **SMT-LIB 기반 정형 논리 정책(Automated Reasoning Policy)**으로 컴파일한다.
  - 런타임에서는 확률적 LLM 판정("LLM-as-a-judge") 대신 **SMT 솔버(Satisfiability Modulo Theories Solver)**가 수학적으로 규정 준수 여부를 증명한다.
- **검증 루프 및 HITL:**
  - 테스트 시나리오와 Q&A 케이스를 자동 생성해 정책을 검증하고, 실패 케이스를 진단해 정형 규칙 수정안을 제안하는 **Automatic Policy Refinement** 루프를 제공한다. 사람이 수정안을 검토·승인하면 버전(`:1`, `:2`)으로 고정 배포된다.
- **환각/안전장치 (5단계 결정론적 판정 상태):**
  - 단순 참/거짓이 아니라 `VALID`(수학적 증명), `INVALID`(규정 모순/환각 탐지), `SATISFIABLE`(암묵적 가정·정보 부족), `IMPOSSIBLE`(전제와 규정 구조적 충돌), `TRANSLATION_AMBIGUOUS`(자연어 모호성으로 논리 변환 불가)로 세분화해 보수적 처리(재작성 또는 추가 질문)를 유도한다.

#### ② Stripe Minions (자율 코드 유지보수 하네스 — Blueprints & 격리 검증)

- **1차 출처:** [Stripe Dev Blog — Minions: Stripe's one-shot, end-to-end coding agents](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents)
- **아키텍처 및 워크플로우:**
  - Stripe 내부 모노레포에서 **주당 1,300건 이상의 PR**을 사람이 코드를 직접 쓰지 않고 생성·머지(단, 인간 리뷰 필수)하는 자율 코딩 에이전트다.
  - 핵심은 **Blueprints** 구조다. 전체 실행 흐름을 LLM의 자유 판단에 맡기지 않고, **결정론적 노드**(Git 브랜치 생성, 로컬 린터·포매터·유닛 테스트, PR 템플릿 작성)와 **에이전틱 노드**(구현 계획 수립, 코드 패치 생성, 실패 원인 수정)를 하네스 코드로 교차 배치한다.
- **격리 실행·검증 루프·HITL:**
  - 인간 엔지니어와 동일한 격리 클라우드 개발 환경(`devbox`)에서 로컬 린트·테스트를 먼저 수행한다.
  - **재시도 상한 엄격 제한(Bounded CI Retries):** 원격 CI 검증 실패 시 자가 수정 루프를 **최대 2라운드(최초 푸시 + 1회 재시도)**로 엄격히 제한하며, 한도 초과 시 무한 루프나 토큰 낭비 없이 즉시 인간 엔지니어에게 에스컬레이션한다. 모든 PR은 인간 코드 리뷰(HITL)를 거쳐야 머지된다.

#### ③ Norm AI (Regulatory AI Agents — 법령의 의사결정 트리화)

- **1차 출처:** [Norm AI 공식 사이트](https://www.norm.ai/)
- **아키텍처 및 워크플로우:**
  - 금융·보험·헬스케어 등 고규제 도메인의 비정형 법령(SEC/FINRA 등)과 사내 정책을 단순 프롬프트가 아닌 **명시적 의사결정 트리(Decision Trees)**로 변환한다.
  - 에이전트는 단일 프롬프트로 규정 준수를 추측하지 않고, 법률 전문가가 조문을 따지듯 **구조화된 의사결정 경로를 단계별로 순회(Step-by-step Traversal)**한다.
- **유지보수 및 안전장치:**
  - 법령 변경 시 기반 의사결정 트리를 동적으로 갱신할 수 있도록 설계되어 있으며, 모든 컴플라이언스 플래그에 **원문 규정 직접 인용(Citations)과 수정 근거**를 첨부한다. 1차 검토를 자동화하되 최종 법적 책임 및 승인은 사내 변호사·컴플라이언스 담당자(HITL)가 보유한다.

#### ④ Ramp Policy Agent (신뢰 가능한 정책 에이전트 — Abstention & Eval-as-Test)

- **1차 출처:** [Ramp Builders Blog — How To Build Agents Users Can Trust](https://builders.ramp.com/), [Ramp 공식](https://ramp.com/)
- **아키텍처 및 워크플로우:**
  - 기업의 자연어 지출 정책을 구조화된 컨텍스트로 변환해 카드 거래·영수증을 자동 심사한다(루틴 경비 승인의 65~85%를 자동 처리).
- **안전장치 및 검증 체계:**
  - **Show Your Work:** 단순 승인/반려가 아니라 적용된 정책 조항과 판단 근거를 투명하게 노출한다.
  - **명시적 보류(Deferral / Abstention):** 확신이 낮거나 엣지 케이스가 등장하면 임의로 분류하지 않고 인간에게 명시적으로 위임한다.
  - **Evals as Unit Tests:** 프로덕션에서 사용자가 지적한 오류나 실패 케이스를 즉시 평가 테스트셋(Evaluation Dataset)으로 편입하고, 프롬프트·도구 정의를 제품 코드와 함께 Git 버전 관리·코드 리뷰로 운영한다.

---

### 2.2 학술 연구 및 오픈소스 프로젝트 (Regulation-to-Code & ACI)

| 프로젝트 / 논문                          | 핵심 메커니즘                                                                                                                                                                | 검증 루프 / 안전장치                                                                                         | 1차 출처                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **Anthropic: Building Effective Agents** | **Workflow(결정론적 코드 뼈대)**와 **Agent(동적 도구 선택)**의 명확한 구분, **Evaluator-Optimizer 루프**, **ACI(Agent-Computer Interface)** 설계 원칙 제시                   | 명확한 평가 기준이 있을 때만 반복 개선 루프 사용; 도구 정의의 모호성과 포맷팅 부담을 최소화해 모델 오류 방지 | [Anthropic Engineering](https://www.anthropic.com/engineering/building-effective-agents)               |
| **SWE-agent** (Princeton)                | 코드 저장소 탐색·편집·테스트 실행을 위한 에이전트 전용 **ACI** 설계. 일반 쉘 대신 구조화된 파일 뷰어·패치·테스트 명령 제공                                                   | 테스트 스위트 실행 결과와 구문 오류를 구조화된 피드백으로 반환해 반복 수정                                   | [arXiv:2405.15793](https://arxiv.org/abs/2405.15793), [GitHub](https://github.com/SWE-agent/SWE-agent) |
| **Catala** (Inria)                       | 법령 조문과 실행 코드를 1:1 문학적 프로그래밍(Literate Programming)으로 나란히 작성하는 법령 전용 DSL. **기본 논리(Default Logic)**로 법령의 '원칙-예외(Override)' 구조 표현 | 컴파일러 수준의 타입·논리 검증. 최근 LLM 멀티에이전트로 법령을 Catala 코드로 자동 번역하는 후속 연구로 확장  | [arXiv:2103.03198](https://arxiv.org/abs/2103.03198), [GitHub](https://github.com/CatalaLang/catala)   |
| **ARPaCCino**                            | 자연어 컴플라이언스 정책을 **OPA Rego(Policy-as-Code)** 규칙으로 자동 변환하는 **Agentic-RAG** 시스템                                                                        | 외부 도구로 Rego 구문·의미 검증 및 IaC(Terraform) 컴플라이언스 평가 수행 ➔ 실패 시 반복 자가 수정 루프       | [arXiv:2507.10584](https://arxiv.org/abs/2507.10584)                                                   |
| **Compliance-to-Code (FinCheck)**        | 금융 법령 조문을 `Subject / Condition / Constraint / Context` 4요소로 분해·모듈화해 결정론적 **Python 감사 코드** 생성                                                       | 조문 단위의 구조화 중간 표현(IR)을 거쳐 단일 단계 생성 시 발생하는 환각·누락을 억제                          | [arXiv:2505.19804](https://arxiv.org/abs/2505.19804)                                                   |
| **Code-as-Auditor**                      | 규제 문서를 실행 가능한 체크리스트 및 **의사결정 트리 코드**로 변환해 증거 기반 컴플라이언스 추론 수행                                                                       | 사실/반사실(Factual/Counterfactual) 동적 질문 확장 및 자가 검증 루프로 근거 추적성 확보                      | [arXiv:2609.19199](https://arxiv.org/abs/2609.19199)                                                   |
| **Policy→Tests (P2T)**                   | AI 거버넌스·규제 자연어 문서를 `scope / condition / exception / evidence` 정규화 규칙 DSL로 변환                                                                             | 변환된 원자적 규칙을 자동 평가 하네스 및 런타임 가드레일 테스트 케이스로 직접 연결                           | [arXiv:2512.04408](https://arxiv.org/abs/2512.04408)                                                   |

---

## 3. 에이전틱 활용 패턴 비교 매트릭스

주요 사례들과 약과(YakGwa) 기획서([의약품 반출·반입 서비스의 Agentic AI 기반 유지보수 계획서](agentic-maintenance-plan.md))의 아키텍처 요소를 핵심 축별로 비교했다.

| 비교 항목               | AWS Automated Reasoning                                     | Stripe Minions                              | Norm AI / Ramp                       | ARPaCCino / Compliance-to-Code       | **약과(YakGwa) 기획서**                                                  |
| ----------------------- | ----------------------------------------------------------- | ------------------------------------------- | ------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------ |
| **런타임 판단 주체**    | SMT 솔버(정형 검증) + LLM                                   | 결정론적 서비스 코드                        | Decision Tree / 구조화 정책 + LLM    | OPA Rego / Python 결정론 엔진        | **결정론적 TS/Express 정책 엔진 + MySQL**                                |
| **AI의 핵심 역할**      | 문서 ➔ 정형 논리 추출 및 실패 규칙 개선안 제안              | Blueprints 내 코드 계획·패치·CI 오류 수정   | 법령 트리화, 1차 심사 및 근거 인용   | 조문 분해(IR) ➔ 정책 코드 생성·수정  | **변경 해석·영향 분석·JSON/TS 패치 생성·자가 수정**                      |
| **도구(Tool) & 격리**   | Bedrock API, 테스트 시나리오 생성기                         | 격리 `devbox`, Git/린터/테스트 도구         | 규정 인용·문서 검색 도구             | 컴파일러/Rego 검증기, IaC 평가기     | **화이트리스트 8개 도구, 격리 `Git Worktree` + `Vitest`**                |
| **검증·자가 수정 루프** | 자동 테스트 생성 ➔ Automatic Policy Refinement              | 로컬 검증 + **CI 재시도 최대 2라운드 제한** | Evals as Unit Tests (실패 사례 환류) | 도구 검증 실패 피드백 기반 반복 수정 | **Evaluator-Optimizer (원문 대조 + Vitest 피드백, 횟수·비용 상한)**      |
| **불확실성/환각 방어**  | `SATISFIABLE` / `IMPOSSIBLE` / `TRANSLATION_AMBIGUOUS` 분기 | 한도 초과 시 즉시 인간 에스컬레이션         | 명시적 보류(Deferral) + 원문 인용    | 조문 4요소 분해(IR) + 구문/의미 검증 | **`UNKNOWN` / `ESCALATE` 보류, 비신뢰 입력 격리, 독립 평가 테스트 분리** |
| **HITL 승인 경계**      | 정책 수정안 검토 후 버전(`:n`) 확정                         | 모든 PR 인간 코드 리뷰 후 머지              | 최종 법적 판단·예외 승인             | 정책 배포 전 검토                    | **변경 보고서(출처·diff·테스트) 검토 후 Git 확정·MySQL 트랜잭션 동기화** |

---

## 4. 약과(YakGwa) 기획서 대비 분석: 검증된 패턴, 보완점, 차별점

### 4.1 업계·학계에서 이미 검증된 패턴 (약과 설계의 강점)

1. **런타임 결정론과 오프라인 Agentic 유지보수의 물리적 분리:**
   - IATA Timatic·Sherpa°가 증명했듯 규제 도메인에서 런타임 환각은 치명적이다. 약과가 사용자 요청마다 LLM을 호출하지 않고 TS/Express 결정론 엔진으로 응답하며, Python/FastAPI 유지보수 하네스에는 **운영 MySQL 쓰기 및 배포 권한을 물리적으로 차단**한 설계는 고규제 도메인의 정석이다.
2. **Workflow 뼈대 + Bounded Evaluator-Optimizer 루프:**
   - Anthropic의 *Building Effective Agents*와 Stripe Minions의 *Blueprints*가 공통으로 강조하는 핵심은 **"결정론적 뼈대(수집·비교·격리 테스트·승인)는 코드로 강제하고, 비결정론적 추론(해석·탐색·패치)만 에이전트에 위임하며, 재시도 상한을 엄격히 둔다"**는 점이다. 약과 기획서 6.4절의 `Agent = Model + Deterministic Harness` 원칙은 이 프로덕션 검증 패턴과 정확히 일치한다.
3. **보수적 상태 모델과 명시적 보류(Abstention):**
   - 약과의 4단계 상태 코드(`NO_RESTRICTION_FOUND`, `APPROVAL_REQUIRED`, `PROHIBITED`, `UNKNOWN`)와 근거 부족(S4)·출처 충돌(S6) 시 `ESCALATE` 중단 전략은 AWS Automated Reasoning의 `SATISFIABLE`/`IMPOSSIBLE` 분기 및 Ramp Policy Agent의 Deferral 전략과 궤를 같이한다.
4. **독립 정답 테스트(`be/tests/evaluation/`) 격리:**
   - 에이전트가 작성·수정할 수 있는 정책 테스트(`be/tests/policies/`)와 평가용 정답 테스트를 물리적으로 분리한 구조는 에이전트의 테스트 우회(Reward Hacking)를 막고 Baseline A/B 대비 객관적 비교를 가능하게 한다.

### 4.2 선행 사례에서 도출한 구체적 보완점

> **4주 MVP 범위 내에서 즉시 반영 가능하거나 발표 시 고도화 방향으로 제시할 수 있는 보완 포인트**

1. **원문 Diff ➔ 패치 사이에 '구조화 중간 표현(IR)' 단계 도입** _(출처: Compliance-to-Code, Policy→Tests)_
   - 현재 흐름은 변경된 공식 문서를 분석한 뒤 바로 JSON 데이터 패치 또는 TS 코드 패치를 생성한다.
   - 사이에 **`RegulationDelta` JSON 스키마(IR)** — 예: `{jurisdiction, ingredient_inn, change_type, condition, exception, effective_date, source_quote, requires_schema_change}` — 를 명시적 중간 산출물로 강제하면, ① 데이터 수정(S2) vs 코드 수정(S3) vs 보류(S4/S6) 분류 정확도가 높아지고, ② 원문 대조 Evaluator의 팩트체크 기준이 명확해진다.
2. **원칙-예외(Default Logic) 우선순위 및 시행일(`effective_from`) 명시화** _(출처: Catala, Rules as Code)_
   - 의약품 반입 규정은 *"원칙: 1개월분 이하 허용 ➔ 예외 1: 향정신성 성분 A는 총량 X mg 이하만 허용 ➔ 예외 2: 금지 성분 B는 수량 무관 전면 금지"*처럼 계층적 오버라이드 구조다.
   - 정책 JSON/TS에 명시적 규칙 우선순위(금지 > 사전 승인 > 조건부 허용 > 일반 한도)와 **시행일(`effective_from`)** 필드를 포함하면, 개정 시차나 두 공식 문서 간 충돌(S6)을 결정론적으로 탐지·설명하기 쉬워진다.
3. **관리자 HITL 보고서에 'Shadow Impact Diff(판단 변화표)' 자동 첨부** _(출처: Rules as Code CI/CD Monitor Mode, Ramp "Show Your Work")_
   - 기획서 6.2절에 명시된 대로 _"테스트 통과 자체는 법적 정확성을 보장하지 않는다."_
   - `Vitest` 통과 후 격리 Worktree에서 **기존 대표 의약품·시나리오 쿼리셋(예: 20~50개 샘플)**을 변경 전 엔진과 변경 후 엔진에 각각 실행해 **"판단 결과가 바뀐 의약품 목록(예: `NO_RESTRICTION_FOUND` ➔ `APPROVAL_REQUIRED`)"**을 표로 자동 생성해 HITL 보고서에 첨부하면, 관리자의 검토 시간($T_{\text{agent assisted}}$)과 위험 오판율을 동시에 크게 줄일 수 있다.
4. **재시도 상한 보수적 설정 및 실패 케이스의 평가셋 환류** _(출처: Stripe Minions, Ramp)_
   - Stripe Minions는 실전 운영에서 CI 재시도를 **최대 2라운드**로 제한해 비용 폭주와 엉뚱한 패치를 방지한다. 약과 역시 실험(S5)에서 재시도 상한(예: 2~3회)별 성공률·비용 트레이드오프를 측정하는 것이 설득력 있다.
   - 또한 관리자가 HITL에서 반려(Reject)한 패치와 반려 사유를 `be/tests/evaluation/` 회귀 케이스로 축적하는 환류 절차를 아키텍처에 명시하면 지속적 품질 개선(Continuous Evaluation) 스토리가 완성된다.

### 4.3 약과(YakGwa)만의 차별점

1. **도메인 공백을 겨냥한 최초 수준의 적용:**
   - 기존 여행 의약품 체커(Voyax Health, BorderTrip Tools, Boarding Gate)는 수동 DB 유지보수에 의존하고, Agentic 컴플라이언스 플랫폼(Avalara, Altana, Norm AI)은 고가의 B2B 금융·무역 엔터프라이즈에 집중되어 있다. 개인 여행자 의약품 통관이라는 고위험 B2C 도메인에 **Agentic 유지보수 하네스**를 적용한 점 자체가 명확한 차별점이다.
2. **선언적 데이터(JSON)와 범용 정책 코드(TS)의 이중 유지보수(Dual-Mode Maintenance):**
   - AWS Automated Reasoning(SMT-LIB), ARPaCCino(Rego), Catala(Catala DSL) 등은 모두 전용 정책 언어(DSL) 생성에 특화되어 있다. 반면 약과는 실제 웹 서비스 백엔드에서 흔히 마주치는 **"단순 기준치 변경은 선언적 JSON 데이터로 처리하고(S1·S2), 새로운 판단 조건 등장은 범용 TypeScript 정책 함수를 패치하되(S3), 스키마 한계 밖 변경은 안전하게 보류하는"** 실용적 분기 능력을 핵심 연구 질문으로 삼고 있다.
3. **정량적 비교 실험(Baseline A vs Baseline B vs Proposed vs Human Reference):**
   - 많은 상용 소개 자료나 프로토타입이 Agentic AI의 우수성을 정성적으로만 주장하는 반면, 약과는 **규칙 기반(Baseline A) · 단일 LLM(Baseline B) · Agentic AI(Proposed) · 인간 기준선(Human Reference)**을 동일 시나리오(S1~S7)에서 수정 성공률, 위험 오판율, 토큰 비용, 실제 인간 검토 시간까지 함께 측정하도록 설계되어 있어 학술적·공학적 검증력이 높다.

---

## 5. 1차 출처 목록 (Primary Sources)

- **공식 정부·국제기구 의약품 반입 규정**
  - 일본 후생노동성(MHLW): https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1_00001.html
  - 일본 MHLW 전자 수입확인서 신청 포털: https://impconf.mhlw.go.jp/aicpte/page/login.jsp?lang=en/
  - 싱가포르 보건과학청(HSA): https://www.hsa.gov.sg/personal-medication
  - 국제마약통제위원회(INCB) 여행자 안내: https://www.incb.org/incb/en/travellers/index.html
- **도메인 및 인접 도메인 상용 서비스**
  - Voyax Health: https://voyaxhealth.com
  - BorderTrip Tools: https://bordertriptools.com
  - Boarding Gate: https://boardinggate.io
  - IATA Timatic: https://www.iata.org/en/publications/timatic/
  - Sherpa°: https://www.joinsherpa.com/
  - Avalara: https://www.avalara.com/
  - Altana: https://altana.ai/
- **상용 Agentic 정책·코드 유지보수 공식 문서 및 엔지니어링 블로그**
  - AWS Bedrock Guardrails — Automated Reasoning Checks 공식 문서: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-automated-reasoning-checks.html
  - Stripe Dev Blog — _Minions: Stripe's one-shot, end-to-end coding agents_: https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents
  - Norm AI 공식 사이트: https://www.norm.ai/
  - Ramp Builders Blog — _How To Build Agents Users Can Trust_: https://builders.ramp.com/
  - Anthropic Engineering — _Building Effective Agents_: https://www.anthropic.com/engineering/building-effective-agents
- **학술 논문 및 오픈소스 저장소**
  - SWE-agent: https://arxiv.org/abs/2405.15793 / https://github.com/SWE-agent/SWE-agent
  - Catala (A Programming Language for the Law): https://arxiv.org/abs/2103.03198 / https://github.com/CatalaLang/catala
  - ARPaCCino (Agentic-RAG for Policy as Code Compliance): https://arxiv.org/abs/2507.10584
  - Compliance-to-Code (FinCheck): https://arxiv.org/abs/2505.19804
  - Policy→Tests (P2T): https://arxiv.org/abs/2512.04408
  - Code-as-Auditor (Executable Compliance Reasoning via Regulation-to-Code): https://arxiv.org/abs/2609.19199
