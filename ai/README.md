# 약과 규정 변경 점검기 (`ai/`)

공식 출처(일본 후생노동성·마약단속부의 페이지와 PDF)를 받아 이전 판과 비교하고, 규칙 데이터와 대조해 **점검 결과(JSON)를** 만든다. 규칙 데이터와 코드는 고치지 않는다. 구조는 [의약품 반출·반입 서비스의 Agentic AI 기반 유지보수 계획서](../docs/archive/architecture/의약품%20반출·반입%20서비스의%20Agentic%20AI%20기반%20유지보수%20계획서.md)와 [ADR-0001](../docs/adr/0001-deterministic-engine-and-agentic-maintenance.md)을 따른다.

## 실행

```bash
cd ai
uv sync
uv run python -m checker run --rules examples/rules-jp-sample.json
uv run python -m checker replay --source ncd-application tests/fixtures/pages/ncd_en_2024-07-12.html tests/fixtures/pages/ncd_en_2024-12-14.html
uv run pytest
uv run ruff check . && uv run ruff format --check .
```

- 같은 검사(`uv sync --locked`, ruff check, ruff format 검사, pytest)를 PR마다 CI(`.github/workflows/ai.yml`)가 돌린다. 커밋할 때는 바뀐 `ai/` 파이썬 파일에 ruff가 돌므로 uv가 PATH에 있어야 한다.
- 실제 저장소 검증 이미지(`yakgwa-repo-runner`)가 필요한 시험은 `@pytest.mark.repo_runner`로 표시한다(#348). 도커 컨테이너를 띄우는 시험(`repo_runner`와, 검증 이미지 `yakgwa-runner`를 쓰는 `docker` 표시)은 **요청할 때만 돈다**: 기본 `uv run pytest`는 도커에 묻지도 않고 건너뛰고(`-rs`로 보인다), `uv run pytest -m repo_runner`·`-m docker`나 `YAKGWA_REQUIRE_REPO_RUNNER=1`(repo_runner만)일 때 돈다. `docker` 시험은 CI가 그 이미지를 만들지 않아 CI에서도 건너뛰어지니, 격리 검증 샌드박스를 고쳤다면 로컬에서 `uv run pytest -m docker`로 확인한다. 요청했는데 이미지가 없거나, 이미지 라벨의 이미지 정의 해시(BE lockfile·의존성 정의·Prisma 설정과 `ai/runner/repo.*` 정의의 해시)가 지금 작업 트리와 다르면 실패가 아니라 "다시 빌드하라(`uv run python -m patcher build-repo-runner`)"는 까닭으로 건너뛴다(`uv run pytest -rs`로 보인다). 이미지 정의가 바뀌면 다시 빌드한다.
  - CI의 `AI repo runner` job은 `ai/`·`be/`·`data/policies/`·`contracts/`·루트 의존성 정의가 바뀐 `main` push와 수동 실행(`workflow_dispatch`)에서 이 이미지를 Docker Buildx와 GitHub Actions 레이어 캐시로 빌드하고 `repo_runner` 시험만 돌린다. `YAKGWA_REQUIRE_REPO_RUNNER=1`이라 이 시험을 건너뛰면(이미지 없음·오래됨, 시험 안의 `pytest.skip`) 실패로 바뀌고, 고른 시험이 없어도 실패한다. 4분 남짓 걸려 PR에서는 돌지 않으니, 이미지나 그 시험에 닿는 PR은 머지 전에 Actions 탭에서 수동 실행하거나 로컬에서 확인한다. 로컬에서 같은 확인: `YAKGWA_REQUIRE_REPO_RUNNER=1 uv run pytest -m repo_runner`.
- 테스트용 API 키는 `testkey-`로 시작한다. 모든 테스트가 끝나면 `tests/conftest.py`의 `key_leak_guard`가 그 테스트의 임시 폴더(캐시, SQLite, 사용량 파일; 키 파일 `.env`는 제외)와 `LlmClient`의 실패·사용량 기록에 이 문자열이 남지 않았는지 확인한다.
- 스냅샷은 `data/snapshots/<출처 id>/`, 보고서는 `reports/changes/<시각>.json`에 쓴다.
  - 저장한 원문은 실행 API의 `GET /snapshots/{sha256}`로 해시를 열어 볼 수 있다(내부 토큰 필요, 읽기 전용). 수정안의 `snapshots[].new_hash` 같은 원문 해시로 지금 판과 `history/`의 원문을 모든 출처 폴더에서 찾는다. 해시는 저장된 바이트로 다시 계산해 맞는 것만 내준다.
  - 점검 출처는 `checker/sources.toml`에서 BE 출처 ID로 고른다(ADR-0011). 일본 후생노동성 개인 수입 안내는 영문(`mhlw-personal-import`, 며칠분 규정의 근거)과 일문(`mhlw-personal-import-ja`, 참조 출처)을 모두 모은다(#334).
  - `mhlw-personal-import`는 #324 전 점검기에서 일문 안내의 ID였다(`[reused_ids]`). 그래서 `data/snapshots/mhlw-personal-import/`는 `state.json`의 `url`이 일문 안내의 주소면 일문 안내의 폴더로 읽고, 영문 안내는 그 폴더를 읽지 않는다. 영문 안내를 처음 저장할 때 그 폴더를 `mhlw-personal-import-ja/`로 옮긴다. 두 폴더가 모두 있으면 옮기지 않고 실패하므로 사람이 정리한다. 이 ID를 담은 점검 결과·유지보수 요청은 영문 안내로 읽고, 원문 해시로 찾는 근거는 일문 안내의 스냅샷에서도 찾는다.
- `--rules`가 없으면 `data/policies/`(실제 정책 원본)를 쓰고, 그곳에 JSON이 없으면 규칙 대조를 건너뛴다.
  - 실제 정책 원본(`regulations/` 폴더가 있는 폴더)은 `checker/policy_source.py`가 규정·출처·성분군을 읽어 규칙 행으로 옮긴다. 규정 하나를 대상 성분마다 한 행(`rule_id`는 `<규정 ID>:<성분>`)으로 펼치고, 성분군 대상은 `ingredient-groups/`의 성분으로, 성분이 아닌 대상(`DESTINATION_CLASS` 등)은 성분 `*`로 둔다. 출처별 관련 규칙은 `evidence[].sourceId`(BE 출처 ID)로만 고른다(URL 대조 없음, ADR-0011).
  - 그 밖의 JSON 파일·폴더는 예시 규칙 형식(`{"rules": [...]}`, 예: `examples/rules-jp-sample.json`)으로 읽는다.
  - 규정이 0개이거나 형식을 알 수 없는 파일·값이 있으면 이유를 적고 실패한다(종료 코드 2). 읽은 수는 점검 결과의 `rules_loaded`(`format`, `regulations`, `rules`)에 남는다.
- `--only <출처 id>`로 일부 출처만 점검할 수 있다.
- `replay`는 저장해 둔 두 판(예: 보관본)을 한 출처로 비교해 보고서를 출력한다. 정확도 평가에 쓴다.
- `--no-llm`은 LLM 단계를 건너뛴다. 선택한 공급자(또는 `auto`의 NVIDIA·OpenRouter)에 맞는 키(`NVIDIA_API_KEY_1..N` 또는 `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`)가 없으면 저절로 건너뛴다.
- `--llm-api auto|nvidia|openrouter|openai`로 주 모델을 부를 곳을 고정한다(기본 `auto`: 환경 변수 `LLM_PROVIDER`를 따르며, 비어 있으면 NVIDIA 키가 있을 때 NVIDIA, 없으면 OpenRouter. `openai`는 유료라 `auto`에는 끼지 않고 명시적으로 골라야 한다).

## 보관본을 운영 흐름에 재생하기(#370, #376)

운영 요청(`official_sources`)은 서버 설정만으로 공식 URL 대신 보관본을, 공용 `data/snapshots/` 대신 시험 전용 폴더를 쓴다. 요청 본문으로는 바꿀 수 없다(계약 위반으로 거절).

점검할 공식 출처 목록도 AI 설정(`checker/sources.toml`)에서만 읽는다. 요청의 `source_ids`는 그 목록 안에서 고르기만 하고(없으면 전부, 모르는 ID는 422), 요청으로 출처나 주소를 더할 수 없다. 의미 있는 변경이 없으면 결과는 `NO_CHANGE`이고, 점검한 출처는 변경 보고서의 `공식 출처 점검` 표와 `logs/check-result.json`에 남는다. 받지 못한 출처는 `사람 확인 필요` 항목이 된다.

| 환경 변수             | 뜻                                                                                                              |
| :-------------------- | :-------------------------------------------------------------------------------------------------------------- |
| `YAKGWA_COLLECT_MODE` | `live`(기본) 또는 `replay`. 재생이면 공식 URL에 접속하지 않는다                                                 |
| `YAKGWA_REPLAY_DIR`   | 재생 모드에서 필수. 폴더의 `<출처 ID>.html`·`.pdf`(`.gz` 가능)가 그 출처의 "공식 페이지"이고, 없는 주소는 404다 |
| `YAKGWA_SNAPSHOT_DIR` | 원문 스냅샷 폴더. 없으면 `data/snapshots/`                                                                      |

**기준본 넣는 절차.** 기준 스냅샷이 없는 출처의 첫 운영 실행은 기준 스냅샷만 저장하고 비교하지 않는다(`NO_CHANGE`, 모델 호출 0회). 그래서 보관본 한 쌍은 이렇게 재생한다.

1. 시험 전용 스냅샷 폴더와 보관본 폴더를 비워 두고 위 환경 변수를 정한다.
2. 보관본 폴더에 사례의 **이전 판**을 `<출처 ID>.html`로 두고 `POST /runs`(`purpose: operation`, `input: {kind: official_sources, source_ids: [<출처 ID>]}`)를 보낸다. 이전 판이 기준 스냅샷으로 저장된다.
3. 같은 파일을 사례의 **새 판**으로 바꾸고 같은 요청을 다시 보낸다. 이번에는 바뀐 구간을 모델로 분류하고 Delta v2 → 수정안 → 검증으로 이어진다.

**요청으로 사례 고르기.** 서버를 `YAKGWA_ALLOW_REPLAY=1`로 띄우면, 시연 요청(`purpose: demo`)이 `input.replay_case`로 보관본 재생 사례(`checker/replay_cases.toml`)를 고를 수 있다. 한 실행이 사례의 기준 판을 기준 스냅샷으로 심은 뒤 새 판을 비교하므로, 위 절차처럼 파일을 바꿔 가며 두 번 보낼 필요가 없다. 서버의 수집 방식(`YAKGWA_COLLECT_MODE`)과 상관없이 돌고, 스냅샷은 실행 폴더 안(`<실행 폴더>/snapshots/`)에만 쓴다. 그래서 같은 서버로 실제 수집 실행과 재생 실행을 섞어 보낼 수 있다. 요청에는 사례 ID만 실리고 파일 경로는 실리지 않는다. 운영 요청, 모르는 사례, 허용하지 않은 서버는 422다. 시연 요청이라 수정안은 승인할 수 없다. BE에서는 `pnpm --dir be run run:start --replay mhlw-other-1-month`로 보낸다. 사례마다 결과가 다르다: `mhlw-other-1-month`는 모델 분류 → 수정안 → 검증까지 가고, `mhlw-layout-only`는 모델을 부르지 않고 `NO_CHANGE`다.

한 사례를 가짜 모델(응답 캐시 없음)로 끝까지 도는 시험이 `tests/test_replay_run.py`다. 공용 스냅샷 폴더와 저장소 작업 트리가 그대로이고 캐시에서 온 답이 0건임도 확인한다. 이 시험의 검증 샌드박스는 대역이라 실제 저장소 검증(Docker)은 `repo_runner` 시험이 맡는다.

**BE 구간(#389).** `be/tests/maintenance-e2e.test.ts`(메모리 저장소 판)와 `be/tests/maintenance-e2e-mysql.test.ts`(MySQL 판, `TEST_DATABASE_URL`이 있을 때 실행)가 `tests/replay_server.py`(같은 장치를 시험 전용 폴더에 만들어 실제 HTTP 서버로 여는 스크립트)를 자식 프로세스로 띄우고, BE가 실행을 시작해 AI 알림을 받아 저장하고 승인 가능한 수정안(버전 1번, `approvable`)을 남기는지 확인한다. 알림을 끊은 판은 BE가 `GET /runs/{id}` 조회로 따라잡아 같은 결과를 저장하는지 본다. 모델·사이트·Docker는 쓰지 않는다. 정답표(#371)는 아직 없어 기대값은 시험 코드에 적어 두었다.

## 동작

- **수집:** ETag·Last-Modified 조건부 요청이라 바뀌지 않은 출처는 다시 받지 않는다. User-Agent에 점검기임을 밝히고, 차단되면 우회하지 않고 `FETCH_FAILED`로 알린다.
- **추출:** HTML은 본문 영역만, PDF 표는 행으로 읽는다. 휴일 공지, `NEW!` 표시, 판 날짜 같은 잡음은 `checker/sources.toml`의 규칙으로 뺀다.
- **비교:** 정규화한 글의 해시가 같으면 멈춘다. 다르면 글은 줄 단위로, 표는 행 단위(추가·삭제·변경·분리·이름 변경 후보)로 비교한다.
- **대조:** 표의 행과 규칙 행을 성분명으로 맞춰, 값까지 정해지는 변경은 `changes`(ADD·UPDATE·REMOVE)로, 사람이 판단할 것은 `needs_review`로 보낸다.
- **방어:** 표 행이 한꺼번에 많이 사라지면 표를 잘못 읽은 것으로 보고 그 판을 저장하지 않는다. 파일명에 판 날짜가 있는 목록 PDF는 마약단속부 페이지의 링크로 새 판 주소를 찾는다.
- **문단:** 바뀐 본문과 표 주석이 있는 출처만 LLM을 **페이지당 한 번** 부른다(바뀐 구간이 8곳을 넘으면 8곳씩 나눠서, 아래 'LLM 단계'). 바뀐 곳이 없으면 호출 0회다.

## LLM 단계 (`llm/client.py`, `checker/triage.py`)

시스템 프롬프트 본문은 코드가 아니라 `prompts/*.txt`(`triage_system`: 점검기의 바뀐 구간 분류, `codegen_system`: 패치 하네스의 처리기 생성, `research_system`: 연구 에이전트)에 있고 `llm/prompts.py`의 `load_prompt`가 읽는다(#358). 끼워 넣는 값은 템플릿에서 `{{이름}}`으로 적고, 템플릿의 홑 중괄호는 그대로 쓴다. 채우지 않은 자리표시자나 템플릿에 없는 값은 바로 실패한다. 템플릿은 파일 그대로(앞뒤 공백·줄바꿈 포함) 쓰므로, 고치면 모델에 보내는 문자열이 바뀌어 응답 캐시가 맞지 않게 된다. `tests/test_prompts.py`가 옮기기 전 문자열(`tests/fixtures/prompts/`)과 같은지 본다. 프롬프트를 일부러 바꿀 때는 그 기준 파일도 함께 바꾼다.

LLM 클라이언트와 NVIDIA 키 풀·스케줄러는 점검기·패치 하네스·평가 실행기가 함께 쓰는 공용 패키지 `ai/llm/`에 있다(`llm/client.py`, `llm/nvidia_scheduler.py`, `.env` 읽기는 `llm/env.py`). 모든 LLM 호출은 `build_llm_client()`가 조립한 클라이언트를 거친다. 공용 패키지 밖의 코드가 LLM API 주소(`chat/completions` 등)를 직접 부르면 `tests/test_llm_harness.py`가 실패한다(#307).

- 모델: 주 모델은 Nemotron 3.5 Super다. `NVIDIA_API_KEY`가 있으면 NVIDIA API 카탈로그(build.nvidia.com)의 `nvidia/nemotron-3.5-super-vl-120b-a12b`를, 없으면 OpenRouter 무료 모델 `nvidia/nemotron-3.5-super-vl:free`를 부른다. 주 모델이 답하지 못하면 OpenRouter의 `baidu/ernie-5.5-flash-preview:free`를 부른다. 요청마다 모델과 제공자를 고정한다(OpenRouter는 `allow_fallbacks: false`).
- 키: 저장소 루트 `.env`에 `NVIDIA_API_KEY=...`(build.nvidia.com에서 무료로 발급)와 `OPENROUTER_API_KEY=...`를 넣는다. 하나만 있어도 된다(`.env`는 Git에 올라가지 않는다). 키는 출력하지 않는다. 한 API에서 키·계정 오류(401·402·403)가 나면 그 실행에서는 그 API를 다시 부르지 않고 다른 API의 모델만 쓴다.
- 런타임 설정: 점검기·패치 하네스·평가 실행기는 설정 객체(`LlmSettings`) 하나로 LLM 클라이언트를 만든다. 다음 값을 저장소 루트 `.env`와 환경 변수에서 한 번만 읽는다. 같은 이름이 둘 다 있으면 환경 변수가 이긴다. 값이 범위를 벗어나면 조립 전에 거절한다.
  - 키: `NVIDIA_API_KEY_1`, `_2`, … (없으면 `NVIDIA_API_KEY`), `OPENROUTER_API_KEY`, `OPENAI_API_KEY`
  - 공급자: `LLM_PROVIDER`, `nvidia`·`openrouter`·`openai` 중 하나(대소문자 무관), 기본은 비어 있음(auto: NVIDIA 키가 있으면 NVIDIA, 없으면 OpenRouter). 명령행 `--llm-api`가 있으면 그것이 이긴다. `openai`는 유료라 auto에는 끼지 않고 이 값으로 골라야만 부른다
  - 모델: `LLM_MODEL`, 기본은 비어 있음(공급자의 기본 모델과 예비 모델: nvidia·openrouter는 Nemotron 3.5 Super와 ERNIE, openai는 `gpt-4o-mini`). 주면 그 모델 하나만 쓰고 예비 모델은 없다. `LLM_PROVIDER` 없이 줄 수 없다. OpenRouter 모델은 id 앞부분(`vendor/model`의 `vendor`)을 제공자로 고정한다
  - 코드 수정 시도 횟수: `MAX_RETRY_COUNT`, 1..3, 기본 3. 패치 하네스가 모델에게 정책 코드를 다시 쓰게 하는 최대 횟수다(실행 요청의 `options.max_attempts`와 명령행 `--max-attempts`가 있으면 그것이 이긴다). 일시적 오류(네트워크·5xx) 재시도(`retries`, 기본 2)와는 다르다
  - 실행당 비용 한도: `MAX_COST_USD`, 0 초과 1000 이하(달러), 기본 1.00. 비용은 `LlmClient` 하나(점검기·패치 하네스의 한 실행, 평가·`examples`는 반복마다)가 따로 센다
  - 옛 `.env.example`은 `LLM_PROVIDER=openai`·`LLM_MODEL=gpt-4o-mini`를 켠 채로 두었다. 그 값을 복사해 둔 `.env`는 이제 유료 OpenAI 경로로 바뀌고(`gemini` 같은 모르는 공급자는 거절), 무료 경로로 돌아가려면 두 줄을 지운다. OpenAI 요청의 `max_tokens`는 모델 상한(`gpt-4o-mini` 16,384)에 맞춰 줄이며, 실제 OpenAI 호출은 이 저장소 시험에서 해 보지 않았다
  - 가격: 무료 모델(OpenRouter `:free`, NVIDIA)은 0이다. 유료 모델은 가격표(`llm/pricing.py`, 지금은 `gpt-4o-mini`만)나 `LLM_PRICE_INPUT_PER_MTOK`·`LLM_PRICE_OUTPUT_PER_MTOK`(100만 토큰당 달러, 둘 다)로 가격을 알아야 하고, 모르면 실행 전에 거절한다. 설정에서 준 가격이 가격표보다 우선한다
  - NVIDIA 분당 요청 수: `NVIDIA_REQUESTS_PER_MINUTE`, 1..60000, 기본 40
  - 동시성 슬롯 수: `AI_CALL_CONCURRENCY`, 1..16, 기본은 NVIDIA 키 수 - 1(최소 1). 남는 키 하나는 다른 키가 429·403으로 쉴 때 넘어갈 비상용이다
  - 스케줄러 DB: 키 풀과 동시성 슬롯은 `data/snapshots/_llm/scheduler.sqlite3` 하나를 모든 프로세스가 함께 쓴다. 점검기의 `--state-dir`을 바꿔도 이 DB는 그대로다(하루 요청 수만 상태 폴더를 따른다). 다른 DB를 쓰려면 환경 변수 `AI_SCHEDULER_DB`에 경로를 준다
- 설정 오류와 비용 한도:
  - 범위를 벗어난 값(`MAX_RETRY_COUNT=0`, `MAX_COST_USD=-1`, 모르는 공급자, `LLM_PROVIDER` 없는 `LLM_MODEL`, 가격을 모르는 유료 모델)은 설정 객체를 만들 때 이유와 함께 거절한다(`ValueError`, CLI는 종료 코드 2). 실행도 모델 호출도 시작하지 않는다.
  - 모델 응답이 올 때마다 토큰 수에 가격을 곱해 실행(`LlmClient` 하나)의 추정 비용을 더한다. 요청을 보내기 전에 입력(글자 수만큼의 토큰으로 어림)과 `max_tokens`가 모두 최악으로 쓰였을 때의 비용을 더해 한도를 넘을 수 있으면 그 요청을 보내지 않는다. 쓴 비용이 한도에 닿아도 다음 호출부터 하지 않는다.
  - 한도에 닿으면(`CostLimitReached`, 하루 한도의 `BudgetExhausted`와 같이 다룬다) 예비 모델도 부르지 않는다. 점검기는 남은 묶음을 부르지 않고 그 변경을 사람 확인 필요(`TEXT_CHANGED`)로 남기고, 패치 하네스는 그 변경을 사람 확인 필요(`ESCALATED`, `retryable`)로 넘긴다.
  - 무료 공급자는 비용이 0이라 비용 한도가 막지 못한다. 대신 하루 요청 수(아래 '한도')로 막는다.
  - 실행 결과의 모델 사용량(`llm_usage`, 점검 결과의 `llm_usage`)에 요청 수(`requests`), 토큰(`prompt_tokens`·`completion_tokens`), 공급자·모델별 응답 수(`providers`·`models`), 추정 비용(`estimated_cost_usd`), 비용 한도(`max_cost_usd`)와 한도에 닿았는지(`cost_limit_reached`)가 남는다.
  - 실제 BE 대상 실행의 `llm_usage`(수정안과 변경 보고서의 비용)는 그 실행이 부른 모델만 센다: 공식 출처 점검이 만든 점검 결과의 `llm_usage`(출처 점검 내역의 번역·요약 호출 포함)와 연구 에이전트 모델의 사용량을 `merge_usage`(`llm/client.py`)로 합친다. 입력으로 받은 점검 결과의 사용량은 그 점검의 비용이라 세지 않는다.
  - 명령행 인자를 설정 객체로 바꾸는 `LlmSettings.from_args`는 진입점(`checker/__main__.py`, `patcher/__main__.py`)에서만 부른다. 그 밖의 곳은 `from_repo`로 설정을 읽는다(`tests/test_model_settings.py`가 확인한다).
- 키 대기와 동시성 슬롯:
  - 여러 프로세스가 동시에 돌아도 AI 호출은 프로세스 간 FIFO 동시성 슬롯을 먼저 받고, 그다음 NVIDIA 키를 예약한다. 슬롯을 기다리는 동안에는 키를 쥐지 않아 다른 프로세스가 그 키를 쓸 수 있다.
  - 키 대기와 슬롯 대기는 각각 기본 120초(`key_wait_s`, `slot_wait_s`)가 상한이다. sleep 시간의 합이 아니라 실제로 흐른 시간(SQLite 잠금 재시도 포함)으로 잰다.
  - 상한을 넘으면 그 묶음의 바뀐 본문 구간은 그대로 사람 확인 필요(`TEXT_CHANGED`)로 남는다. `llm_status`에는 '키 대기 한도'인지 '슬롯 대기 한도'인지가 적힌다.
  - 보내기 전, 응답을 받은 직후, 202 폴링 중에 키·슬롯 lease를 확인한다. 잃었으면 받은 답을 버리고 다시 보낸다.
  - OpenRouter만 부르는 요청도 기본으로 슬롯을 쓴다(`openrouter_fifo=True`). 끄면 OpenRouter 요청은 슬롯을 기다리지 않는다.
- 한도:
  - OpenRouter 무료는 크레딧 없이 하루 50회, 분당 20회다. 점검기는 하루 40회(`--openrouter-daily-limit`)까지만 부른다.
  - NVIDIA 체험판은 하루 한도 없이 분당 약 40회다(모델과 혼잡도에 따라 다르고 NVIDIA가 공개하지 않는다). 코드가 잘못 돌아도 요청이 끝없이 늘지 않게 점검기는 하루 300회(`--nvidia-daily-limit`)까지만 부른다.
  - 하루 요청 수는 API마다 따로 센다(`data/snapshots/_llm/usage.json`은 OpenRouter, `usage-nvidia.json`은 NVIDIA). 요청 사이에는 3.2초를 쉰다. 응답 캐시는 쓰지 않아 같은 요청도 매번 새로 부른다(`LlmClient`의 `cache`를 직접 줘야 켜지고, 점검기·패처·평가는 주지 않는다).
- NVIDIA는 답이 늦으면 202(처리 중)와 요청 id를 돌려준다. 점검기는 5초마다 `/v1/status/<id>`로 답을 묻는다(최대 10분).
- 약관: NVIDIA 체험판(API Trial Terms of Service)은 내부 시험·평가 용도만 허용하고 서비스 운영(production)에는 쓸 수 없다. 개발과 평가에는 NVIDIA를 쓰고, 서비스에서 정기 점검을 돌릴 때의 유료 경로는 팀이 정한다(아래 '팀 확인이 필요한 것').
- 보내는 것: 공개된 규정 페이지의 바뀐 줄과 그 출처를 가리키는 규칙 행뿐이다. 무료 모델 제공자는 요청을 기록할 수 있다. NVIDIA 체험판 약관은 세션이 끝나면 입력과 출력을 저장하지 않는다고 적고 있다.
- 실측(2026-12-02): 바뀐 구간 13곳을 한 번에 보내니 107초, 입력 2,215토큰과 출력 11,250토큰(대부분 추론)이 들었다. 그래서 8곳씩 나눠 부르고 `max_tokens`는 24,000으로 둔다. 그 실제 답은 `tests/fixtures/llm/`에 시험 자료로 남겼다.
- 답이 잘리면(`finish_reason: length`, 추론이 `max_tokens`를 넘음) 예비 모델로 넘어가고, 예비 모델도 답하지 못하면 그 묶음을 반으로 나눠 다시 부른다. 나누기는 두 번까지다(8곳 → 4곳 → 2곳). 모델이 추론을 끝없이 이어 가도 한 묶음에서 모델을 부르는 횟수는 모델마다 7번(1+2+4)을 넘지 않는다(실제로 보내는 요청 수는 아래 '요청 수 상한'). 프롬프트가 24,000자를 넘는 묶음도 보내기 전에 같은 방법으로 나눈다. 잘린 답의 토큰도 `llm_usage`에 센다.
- 요청 수 상한(NVIDIA 키 K개, 기본값 기준): 모델을 한 번 부를 때 보내는 요청(POST)은 다음 셋을 곱한 수를 넘지 않는다.
  - 재시도 수는 설정 `retries`(기본 2) 하나로 정한다. 일시적 오류(네트워크, 5xx, lease 상실) 재시도와 키 풀의 429 재시도가 함께 쓴다. 기본값이면 시도 3번이다.
  - 한 시도 안에서 키 풀이 다른 키로 다시 보내는 수: 401 K번, 403 K번, 429 2+(K−1)번, 첫 요청 1번. 합해 3K+2번
  - 그래서 모델 한 번에 3×(3K+2)번이고, 키 1개면 15번, 2개면 24번이다. 묶음 하나에서는 모델 호출이 7번까지라 21×(3K+2)번이다.
  - OpenRouter는 키 풀이 없어 모델 한 번에 3번, 묶음 하나에 21번이다.
  - 202 상태 묻기(GET)는 요청 하나마다 120번까지 따로 든다. 실제로는 401로 꺼진 키와 403 쿨다운이 쌓여 이보다 훨씬 적고, 하루 한도(`--nvidia-daily-limit`)가 마지막 울타리다.
- 모델 답: 바뀐 구간마다 종류(`NEW_RULE`·`VALUE_CHANGED`·`RULE_REMOVED`·`WORDING_ONLY`·`NOT_A_RULE`), 조건 유형, 성분, 값·단위, 시행일, 원문 인용, 한국어 요약(JSON 형식 고정).
- 코드 검사: 인용이 바뀐 줄에 글자 그대로 있는지(8자보다 짧으면 바뀐 줄 전체일 때만 인정), 값이 인용 안에 있는지, 값·날짜 형식. 하나라도 틀리면 사람에게 보낸다.
- 나누기: 기존 규칙의 값만 바뀐 것과 성분이 정해진 새 규칙은 `changes`, 규칙 삭제·엔진에 없는 유형(`NOT_IN_ENGINE`)·성분 하나로 정해지지 않는 규칙은 `needs_review`, '문구만'·'규칙 아님'은 `llm_dismissed`. 단, 기간·함량처럼 단위가 붙은 숫자가 바뀐 구간(`NUMBERS_CHANGED`)과 금지·허가 표현이나 규제 대상 이름(마약·향정신약·각성제 원료·대마·에페드린, 이 출처를 인용하는 규칙의 성분명)이 생기거나 사라진 구간(`RULE_TERMS_CHANGED`, #213)은 모델이 무엇이라 하든 사람에게 보낸다. 영어는 신청 안내에 흔한 'permit'·'cannot'을 빼고 명시적 금지와 대상 이름만 본다.
- 모델이 분류하지 않은 구간, 호출이 실패한(두 번 나눠도 답이 잘린 경우 포함) 구간, 한도를 넘은 출처의 구간은 `TEXT_CHANGED`로 남고 `llm_status`에 까닭을 적는다.

## 보고서 필드

- `changes`: 규칙 행에 적용할 `ADD`(새 규칙 초안)·`UPDATE`(필드 하나의 이전·새 값, `effect`: stricter/looser)·`REMOVE`. 근거 원문과 코드 검사(`checks`)를 함께 적는다.
- `needs_review`: `TEXT_CHANGED`(바뀐 본문 줄), `NEW_CONDITION_TYPE`(엔진에 없는 유형), `UNCLEAR`(`reason`: 여러 행에 해당, 이름 변경 후보, 표에 없음, 주석 문구 변경, 새 향정신약 등). 검사를 통과하지 못한 변경도 여기로 온다.
- `table_changes`: 표 출처의 판끼리 행 단위 차이(규칙과 관계없는 참고용 사실)
- `rule_coverage`: 표의 행 수와 그중 규칙이 있는 성분의 수
- `source_alerts`: `SOURCE_MISSING`(404), `SOURCE_MOVED`(주소 변경), `LAYOUT_CHANGED`(본문·표를 읽지 못함), `FETCH_FAILED`
- `llm_dismissed`: LLM이 '문구만 바뀜'·'규칙 아님'으로 분류하고 코드 검사를 통과한 구간(모델 요약과 인용 포함)
  - 확인용 표본(#369): 실행마다 걸러진 구간 중 일부에 `sample: true`를 붙인다(표본이 아닌 항목에는 필드가 없다). 개수는 환경 변수 `AI_DISMISSED_SAMPLE_SIZE`(0 이상 정수, 0이면 표시 안 함)로 정하고 기본값은 **3개**다. 걸러진 구간이 그보다 적으면 모두 표본이다. 실행 ID(점검기를 직접 돌릴 때는 점검 결과 `report_id`)를 시드로 항목 내용의 해시 순으로 골라, 같은 실행 ID와 같은 입력이면 항목 순서와 상관없이 같은 표본이 나온다. 표시만 하므로 `needs_review`와 실행 결과(변경 없음 등)는 바뀌지 않는다. 고르는 코드는 `checker/sampling.py`다. 화면 표시는 #142 범위다.
- `noise_ignored`: 원문은 바뀌었지만 정규화한 내용은 같은 출처 수
- `llm_calls`: 이번 실행의 실제 API 요청 수(실패 포함)
- `llm_usage`: 요청 수, 캐시에서 온 답 수(기본 0), 토큰 수(`prompt_tokens`·`completion_tokens`·`reasoning_tokens`), 모델·공급자별 응답 수(`models`·`providers`), 추정 비용(`estimated_cost_usd`), 실행당 비용 한도(`max_cost_usd`)와 한도 도달 여부(`cost_limit_reached`), 실패 내용, 오늘 남은 요청 수(API별)

## 예시 규칙 (`examples/rules-jp-sample.json`)

2023-05-31판 통제물질 목록과 향정신약 수량 표를 기준으로 만든 **시험·시연용 규칙 19개**다(실제 서비스 데이터 아님). 2023-05-31판에서 2024-12-12판으로 바뀐 내용과 대조하면(`tests/test_compare.py`) 새 성분 26개의 규칙 추가 제안, 대마 규칙 검토(목록에서 두 행으로 나뉨), 새 향정신약 bromazolam 검토가 나온다.

## 팀 확인이 필요한 것

- `checker/sources.toml`의 `category_rules`: 목록 분류 → 조건 유형(판정 엔진의 ruleType. N·SRM은 `approval_required`, P는 `quantity_limit`, ✔는 `prohibited`)
- `checker/compare.py`의 `VERDICT_OF`: 조건 유형 → 판정(금지 외에는 `APPROVAL_REQUIRED`)
- 성분 하나가 아닌 대상(예: '처방약 전체', '진단서')의 규칙을 규칙 행에 어떻게 적을지. 지금은 LLM이 찾은 이런 새 규칙을 모두 `needs_review`로 보낸다. 기존 규칙(성분 `*`)의 기준 값 변경만은 모델 답의 이전 값이 규칙 값과 같을 때 `changes`(UPDATE)로 보낸다. 예를 들어 영문 개인 수입 안내의 "Other Drugs, Quasi drugs : Up to 2 month supply"가 바뀌면 maxDays가 60인 며칠분 규정(`jp-days-supply-other`)과 비교한다. 이전 값이 같은 규칙이 여럿이면(처방약과 분류 미검토 규정이 같은 1개월 문장을 근거로 씀) 모두 바꾼다.
- `checker/triage.py`의 `DAYS_OF`: 며칠분 기준의 기간 단위 → 일(1개월 = 30일, 1주 = 7일). 정책 원본의 며칠분 규정이 1개월을 30일, 2개월을 60일로 적은 것을 따른다.
- 규칙 범위: 목록 전체(356개)를 규칙으로 둘지, 자주 쓰는 의약품만 둘지. 지금은 새 판에서 **새로 생긴** 행만 추가를 제안한다.
- 규칙 행의 `source_id`: 출처 주소가 판마다 바뀌어 규칙이 출처 id를 가리키도록 제안서의 필드에 더했다.
- 서비스 운영 때의 LLM 경로: NVIDIA 체험판은 시험·평가 용도만 허용한다. 정기 점검을 서비스로 돌리려면 OpenRouter 유료 모델(크레딧)이나 NVIDIA 유료 구독이 필요하다.

## 평가 (`evaluation/`)

실제 보관본 11쌍(바뀐 구간 49곳, 규정 변경 8곳)으로 탐지·추출 정확도를 잰다. 2026-12-02 첫 실행 당시 기준 주 모델과 예비 모델을 함께 쓰는 구성은 규정 변경 8곳을 모두 사람에게 보내고 잡음 31곳 중 30곳을 넘겼고(사람이 볼 구간 20%), 2026-12-03에 NVIDIA에서 직접 부른 Nemotron은 49곳을 모두 채점해 규정 변경 8곳을 모두 사람에게 보내고 잡음 31곳을 모두 넘겼다(사람이 볼 구간 20%, 요청 14회, 약 23분). 이후 규제 표현 보호 규칙(#213)과 판정 엔진 `ruleType` 기준(#268)을 반영해 저장된 답을 다시 채점한 결과(`evaluation/results/*.md`)에서도 규정 변경 재현율(8/8)과 잡음 제거율은 유지되었고, 사람이 볼 구간 비율은 약 24.5%(`nemotron+ernie`·`nemotron-nvidia` 각각 0.245, `nemotron-nvidia+ernie` 0.265)다. 방법·결과·한계는 `evaluation/README.md`에 있다.

- 평가 1회가 쓰는 요청 수: 사례 11쌍의 바뀐 구간 49곳을 8곳씩 묶어 부르므로 기본 11회이고, 답이 잘려 묶음을 반으로 나누면 늘어 보통 12~14회다(NVIDIA 실측 14회). 일시적 오류 재시도도 요청으로 센다. 평가는 저장된 답을 쓰지 않고 항상 새로 부르므로 실행할 때마다 이만큼 쓴다.
- 하루 한도와 여유: OpenRouter는 하루 40회까지만 부르게 해 두어(무료 50회) 평가 2회를 돌리면 한도에 가깝다. 한 번 더 돌리려면 다음 날을 기다린다. NVIDIA는 점검기 한도 300회(`--nvidia-daily-limit`)라 하루 20회 넘게 돌릴 수 있지만, 실제 제약은 분당 약 40회와 느린 답(1회 약 23분)이다. NVIDIA 키 풀의 키는 429·403으로 쉬는 키를 건너뛰기 위한 것이라 평가의 요청 수 자체는 키 수와 무관하다(요청 수 상한은 위 '요청 수 상한'). 평가는 항상 새로 부르니 반복 실행 전에 `usage*.json`의 남은 요청 수를 확인한다.

## 두 번째 버전: 데이터와 코드까지 고치는 패치 에이전트 (`patcher/`)

팀 AI 계획서의 원래 구조를 따른 두 번째 버전이다. 현재 저장소는 **실제 BE 대상**(`target: backend`, `patcher/backend.py`) 전용으로 동작한다(과거 시연용 `demo-target/`과 코드 패치 시나리오 CLI는 `legacy-demo-before-415` 태그로 분리·은퇴했다). 실제 BE 대상은 기준 커밋의 정책 원본(`data/policies/`)과 일본 설계·검수 기록(`data/policies/jp-reference/`, ADR-0017)을 읽어 원문 변경을 표준 로직 유형 단위의 `DATA` / `CODE` / `HUMAN` 갈래로 나누고(`patcher/logic_plan.py`, #462), 규정·성분군 단위의 DATA 수정안만 생성한다. 엔진에 없는 유형(`CODE`)이나 해석 결정에 묶인 규칙(`HUMAN`)은 사람 확인 필요로 넘기며, 생성된 DATA 수정안은 네트워크 없는 일회용 Docker 컨테이너(`RepoRunner`)에서 정책 적재·BE 정책 시험·격리 판정 비교(`RepoSimulator`)·실제 BE 독립 정답 관문(`be/tests/evaluation/ground_truth/backend/`, #296)까지 검증한 뒤 승인 가능 수정안 PR 본문(`patcher/pr_body.py`)을 작성한다. 자세한 내용과 평가 결과는 `patcher/README.md`에 있다.

## 공유 계약과 유지보수 실행 API (1·2단계, #26)

유지보수 실행과 판정·규정·출처의 공유 계약은 저장소 루트 `contracts/`가 정한다. 유지보수 JSON Schema 7종(`PatchRequest`, `CheckResult`, `MaintenanceRun`, `RegulationDelta`, `ValidationResult`, `ChangeProposal`, `SourceCheckSummary`)과 시나리오 실행 예시(`contracts/examples/`)에 더해, BE Zod에서 생성하는 판정 계약(`assessment/`), Delta v2(`regulation/delta.schema.json`), 판정 엔진 capability 목록(`capabilities/rule-types.json`), 출처 레코드·목록(`source/`)을 포함한다. 설명은 `contracts/README.md`에 있다.

유지보수 실행 API(`uv run python -m api`, 내부망 전용, 포트 `AI_PORT`(기본 8000), 저장소 루트 `.env`에 BE와 같은 `AI_INTERNAL_TOKEN` 필요)는 BE와 연동한다. BE는 운영 요청으로 공식 출처 점검(`official_sources`)이나 재검증(`revalidation`) 실행을 시작하고, 단계별 진행과 변경 보고서·수정안·diff·출처 점검 내역(`GET /runs/{run_id}/source-checks`, `checker/source_checks.py`), 그리고 보관된 원문 스냅샷(`GET /snapshots/{sha256}`)을 조회한다.

BE 알림(#187): 환경 변수 `BE_INTERNAL_URL`(예: `http://127.0.0.1:3000`)이 있으면, 실행 API(`api/notify.py`의 `RunNotifier`)가 실행을 받았을 때, 단계가 넘어갈 때, 끝났을 때(실행 오류·제한 시간·하네스 종료 포함) BE의 `POST /internal/maintenance-runs/notifications`에 `{run_id, status}`를 `x-internal-token`(`AI_INTERNAL_TOKEN`)과 함께 보낸다. 요청마다 콜백 주소를 받지 않는다. 상태·단계·실행 결과·`approvable`은 알림에 싣지 않고 BE가 `GET /runs/{run_id}`로 읽는다(계약: `contracts/README.md`). 실행 관리가 감시 주기(5초)와 상태 조회마다 마지막으로 알린 때와 달라졌는지 보고 알리므로 단계 알림은 몇 초 늦을 수 있다. 전송은 별도 스레드가 하고 실행은 기다리지 않는다. 5xx·연결 실패·시간 초과는 1·2·5·10·20·30·60·60·60초 간격으로 다시 보내다 약 4분 반 뒤 멈추고, 404(BE가 아직 실행을 저장하기 전일 수 있다)·408·429도 다시 보내고 그 밖의 4xx는 다시 보내지 않는다. 다시 보내기를 기다리는 동안 다른 알림은 막히지 않는다. `BE_INTERNAL_URL`이 http(s) 주소가 아니면 서버를 띄우지 않는다. 같은 실행의 새 알림이 오면 못 보낸 이전 알림은 보내지 않는다. 어느 쪽이든 실행 결과에는 영향이 없다(BE가 실행 ID로 조회해 따라잡는다). `BE_INTERNAL_URL`이 없으면 보내지 않고 실행은 그대로 돈다. 같은 주소는 점검 결과 실행이 현재 정책을 읽어 Delta 3.0.0을 검증할 때도 쓴다(#500, `contracts/README.md`).

## 패키지 의존 방향과 공용 층 (`core/`, #357)

패키지는 아래에서 위로만 기댄다: `api → patcher → researcher → core → checker → llm`(`evaluation`은 `checker`·`llm`을 쓴다). 아래 층이 위 층을 import하면(함수 안, `TYPE_CHECKING` 안 포함) `tests/test_dependency_direction.py`가 실패한다.

`api/`는 유지보수 실행 API다(#359): HTTP 앱(`app.py`), 실행 관리와 산출물 접근 규칙(`runs.py`의 RunManager), 요청 입력 해석(`planning.py`), BE 내부 알림 전송(`notify.py`의 `RunNotifier`), 실행마다 따로 뜨는 프로세스(`worker.py`, `python -m api.worker <실행 폴더>`), 서버 실행(`python -m api`). `patcher`는 `api`를 import하지 않는다.

`core/`는 패치 하네스와 연구 에이전트가 함께 쓰는 것이다: 저장소 대상과 허용 경로(`target.py`), 격리 검증 실행과 기준 커밋 저장소 사본 읽기(`runner.py`), 계약 검사(`contracts.py`), Delta v2(`delta_v2.py`), Delta 적용(`delta_apply.py`), 재검증 diff 적용(`patch_apply.py`), 승인 판정(`admission.py`), 글 자르기(`text.py`). `CODEOWNERS`와 PR 경계 검사가 `ai/core/runner.py`·`ai/core/target.py`를 지킨다. 점검기와 패치 하네스가 함께 쓰는 현재 시각 문자열(`now_utc`)은 `checker/pipeline.py`에 하나만 둔다.

## 연구 에이전트의 읽기 전용 도구 (`researcher/`, #293)

연구 에이전트(설계서 §8.3)가 쓸 도구가 `researcher/tools/` 패키지에 있다. 도구마다 구현과 입력·출력 스키마가 한 모듈에 있다(`regulation`·`documents`·`policy`·`simulation`·`web`, 실행 컨텍스트는 `context`, 등록부는 `__init__`). 연구 루프(#294)는 `ResearchContext`(기준 커밋, 원문 스냅샷 저장소, 웹 allowlist, 판정 실행기)를 실행마다 만들고, 모델의 도구 요청을 `call_tool(context, name, arguments)`로 넘긴다. 입력은 도구마다 JSON Schema(`tool_specs()`)로 검사하고, 출력도 계약과 크기 한도를 지킨다. 실패는 예외가 아니라 `{ok: false, error: {code, message}}`로 돌아온다.

- 규제 지식(`get_regulatory_context`, `find_related_sources`)은 `reference/regulation/`을, 원문(`get_document`, `compare_snapshots`)은 점검기의 원문 스냅샷 저장소를 읽는다. 출처 ID는 등록된 목록과 맞춰 본 뒤에만 경로로 쓴다.
- 현행 규정(`search_policy_rules`), 성분명 해석(`resolve_substance`), 규칙 지원 여부(`check_rule_support`)는 기준 커밋의 `data/policies/`와 `contracts/capabilities/rule-types.json`만 `git`으로 읽는다(작업 트리는 보지 않는다). 성분명은 정책 원본의 INN이나 원문 스냅샷 저장소에 있는 공식 표(통제 성분 목록 등) 행의 별명과 하나로 맞을 때만 확정하고, 여럿이거나 부분 일치면 후보만 돌려준다.
- 합성 입력 판정 비교(`simulate_assessment`)는 정책 원본의 검토 품목만 받고 후보 규정은 메모리에서만 덮어쓴다. 판정은 주입한 격리 판정 실행기(아래 '격리 판정 실행')가 하고, 실행기가 없거나 실행하지 못하면 `UNAVAILABLE`과 까닭을 돌려준다.
- 웹 조회(`fetch_official_document`, `researcher/web.py`)는 HTTPS, 공식 host allowlist(점검기 출처와 출처 레지스트리의 host, 하위 도메인 자동 허용 없음), 리다이렉트마다 같은 검사, 5 MiB 한도, 사설·예약 주소 차단을 적용하고 받은 문서를 저장하지 않는다. 레지스트리에 없는 문서는 `registeredSourceIds`가 비어 새 출처 후보로 표시된다.

## 연구 에이전트 루프 (`researcher/agent.py`, #294)

`Researcher(context, model, budget).research(item)`가 자동으로 고치지 못한 항목 하나를 받아 모델이 위 도구로 근거를 확인하게 하고, 코드 검사를 통과한 Delta v2(`PROPOSED`)나 이유·누락 정보·부분 근거가 있는 사람 확인 필요(`ESCALATED`)로 끝낸다. 모델은 `build_llm_client()`가 만든 `LlmClient`이고, 시험은 대본대로 답하는 가짜 모델(`tests/test_research_agent.py`)을 쓴다.

- 예산(반복 4, 새 문서 8, 180초, 패치 재시도 2)은 코드가 세고 `RESEARCH_MAX_*` 환경 변수로 조정한다.
- 점검 항목·도구 결과는 외부 데이터로 표시해 주고, 도구 권한·기준 커밋·바꿀 규정은 코드가 정한다. 낸 Delta v2는 승인 판정(`core.admission.admit`)을 받고, 근거 발췌는 원문 스냅샷에서 다시 찾는다.
- 유지보수 실행(실제 BE 대상)은 요청의 `options.research: true`일 때만 연구하고, 기록을 `logs/research.json`에 남긴다.

## 기준 커밋 위에서 수정안 만들기 (#189)

유지보수 실행 API는 실제 BE 대상만 실행한다. `base_commit`을 지정하면 해당 커밋의 저장소 사본에서 검증하고 작업 트리와 브랜치는 변경하지 않는다. 과거 데모 실행은 기존 결과로 조회할 수 있으며, 데모 실험을 재현하려면 `legacy-demo-before-415` 태그의 CLI를 사용한다.

**재검증(`input.kind: revalidation`, #190):** 승인 전에 기준 커밋이 바뀐 수정안은 모델을 부르지 않고 같은 diff를 새 기준 커밋에 적용해 다시 검증한다. 입력은 이전 수정안의 `patch.diff` 전문(`input.patch`, 선택으로 `input.proposal_hash`: 주면 patch의 SHA-256과 맞는지 확인하고 다르면 `422`)과 새 기준 커밋(`base_commit`, 없으면 `422`)이다. 실제 BE 대상 전용이고 정책 원본(`data/policies/`) 파일만 바꾸는 diff만 받으며, 연구 에이전트(`options.research`)와는 함께 쓸 수 없다. `core/patch_apply.py`가 새 기준의 파일 사본에 `git apply`로 diff를 적용하고(저장소 작업 트리는 건드리지 않는다), 깨끗이 적용되면 바뀐 파일을 검증 샌드박스(정책 적재 검증과 BE 정책 시험)와 실제 BE 독립 정답 관문(`be/tests/evaluation/ground_truth/backend/*.json`, 있는 경우 #296)에서 검증해 새 기준 커밋과 새 수정안 해시(새 diff의 SHA-256)를 가진 수정안을 낸다(`BackendHarness.revalidate`, 운영 요청이면 승인 가능). diff가 적용되지 않으면 실행 결과는 사람 확인 필요(`ESCALATED`)이고 항목(`delta_results`의 `revalidation`)의 까닭에 충돌한 파일이 적힌다. 시험은 `tests/test_backend_run.py`(가짜 모델이 호출되지 않음 포함)에 있다.

## 격리 판정 실행 (`patcher/simulation.py`, #323)

기준 정책과 후보 정책으로 대표 입력을 실제 BE 판단 엔진에서 판정해 비교한다. 실제 BE는 MySQL에 적재한 정책 버전으로 판정하지만, 여기서는 정책 원본 파일 묶음을 BE의 격리 판정 진입점(`be/src/loaders/simulate-assessments.ts`)에 넣는다. 진입점은 적재와 같은 `parsePolicyFiles`로 정책 원본을 검증하고 판정 API와 같은 `assessSelection`으로 판정해 JSON을 낸다. MySQL에 적재한 판정과 같은 결과임은 BE의 CI MySQL 시험(`be/tests/policy-simulation-mysql.test.ts`)이 확인한다.

- `RepoSimulator(runner, 기준 커밋 사본)`이 연구 에이전트의 `AssessmentSimulator`다. 판단 엔진 코드는 기준 커밋의 것이고 정책 원본(`data/policies/`)만 기준 또는 후보로 바꿔, `RepoRunner.assess`로 실제 저장소 검증 이미지의 일회용 컨테이너(네트워크 없음, 환경 변수·비밀값 없음)에서 돌린다.
- 대표 입력의 품목은 품목기준코드, 결과의 기준은 규정 ID다. `verdict`는 대표 판정 상태, 품목별 판정과 규정 ID별 상태, 추가 질문 ID다. 후보 정책이 적재 검증을 통과하지 못하면 입력마다 그 오류가 붙는다.
- 실제 BE 대상 유지보수 실행은 연구 에이전트에 이 실행기를 붙인다. 검증 이미지가 없거나 오래되면 붙이지 않아 `simulate_assessment`가 `UNAVAILABLE`이다. 시험은 샌드박스 대역을 쓰고, 이미지가 있을 때만 실제 엔진으로 판정한다(`tests/test_assessment_simulation.py`, CI에서는 `AI repo runner` job).
- 수정안 검증의 대표 입력 판정 비교는 요청의 `options.assessment_impact: true`로 켠다(기본 끄기). 검증 통과한 수정안에서 기준·수정안 정책에 모두 있는 검토 품목 × 바뀐 규정의 나라 × 대표 수량(30, 120)을 판정해 변경 보고서의 Shadow Impact Diff(`impact`)로 남긴다. 판정이 완화되면 notes에도 남고, 이미지가 없으면 비교하지 않고 까닭을 notes에 남긴다.

## 다음 단계

- ERNIE의 실패한 묶음(N2)을 OpenRouter 한도가 돌아온 뒤 다시 돌린다(1회, `evaluation/README.md`의 '다음').
- 반복 실행(k=3)으로 답의 흔들림을 잰다(Nemotron은 NVIDIA로 하루 한도 걱정 없이 할 수 있다).
- 다른 나라 출처(영국 GOV.UK Content API, 미국 eCFR·Federal Register API, 싱가포르 HSA)
