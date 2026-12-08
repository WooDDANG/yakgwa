# 시연용 판단 엔진 (`ai/demo-target/`)

2026-12-08

패치 에이전트(`ai/patcher/`)의 **데모 대상**(`target: demo`)이다. 실제 BE(`be/`)가 구축되어 운영 유지보수는 `target: backend`(`ai/patcher/backend.py`, `RepoRunner`)로 별도 실행되며, 이 폴더는 계획서 5.2절·8장의 배치(`be/src/policies/`, `be/tests/policies/`, `data/policies/`)를 따른 작은 판단 엔진으로 시험 시나리오(DATA·CODE 패치 및 독립 정답 평가)를 재현·평가하는 데 쓴다.

| 경로                              | 내용                                                                                                                                       |
| :-------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| `be/src/policies/types.ts`        | 입력(`PolicyInput`)·규칙 행·결과 타입. 사람이 관리하는 계약이라 에이전트가 고치지 않는다.                                                  |
| `be/src/policies/engine.ts`       | 여행일에 유효한 규칙을 고르고(`ingredient_inn: "*"`는 모든 성분) 걸린 규칙 중 가장 엄격한 판정을 고른다. 모르는 조건 유형은 `UNKNOWN`이다. |
| `be/src/policies/conditions/*.ts` | 조건 유형마다 처리기 하나(순수 함수). 제안서의 7가지 조건이 있다.                                                                          |
| `be/src/policies/conditions.json` | 엔진이 처리하는 조건 유형과 값의 모양(없음·숫자와 단위·글).                                                                                |
| `be/src/policies/registry.ts`     | `conditions.json`으로 만드는 파일(`ai/core/target.py`의 `render_registry`). 직접 고치지 않는다.                                            |
| `be/tests/policies/`              | Vitest 시험 29개: 엔진, 조건 처리기, 규칙 데이터가 엔진과 맞는지.                                                                          |
| `data/policies/jp.json`           | 시연용 일본 규칙 20행(`ai/examples/rules-jp-sample.json`의 19행 + 모든 성분에 적용하는 1개월분 규칙). 실제 서비스 데이터가 아니다.         |

시험은 이 폴더에서 직접 돌리지 않고 `ai/runner`의 일회용 컨테이너에서 돌린다(Node·TypeScript·Vitest 버전을 고정).

```bash
cd ai
uv run python -m patcher build-runner          # 한 번
uv run pytest -m docker tests/test_patcher.py  # 실제 컨테이너 검증(`-m docker`가 없으면 건너뜀)
```
