# 앱 실행 (에이전트용)

에이전트는 저장소 루트의 환경 변수 파일(`.env`)을 읽거나 존재를 확인할 수 없다(보호 hook). 그래서 앱은 그 파일의 **경로만** node `--env-file`로 넘기는 루트 스크립트([`scripts/run-app.mjs`](../../scripts/run-app.mjs))로 실행한다. 이 스크립트는 값을 읽거나 출력하지 않고, 정해진 대상만 실행한다.

## 환경 변수 파일 찾기

1. 메인 checkout(`git worktree list --porcelain`의 첫 항목) 루트의 파일
2. 없으면 현재 checkout 루트의 파일
3. 둘 다 없으면 `.env.example` 기준 키 이름(필수·선택)을 안내하고 종료 코드 1로 끝난다. 파일을 만들고 값을 채우는 일은 사람이 한다.

셸에 이미 설정된 변수가 파일 값보다 우선한다.

## 명령

저장소 루트(worktree 루트 포함)에서 실행한다. worktree에서 처음 실행하면 `pnpm install`이 먼저 필요할 수 있다.

| 명령                                                   | 하는 일                                                           |
| ------------------------------------------------------ | ----------------------------------------------------------------- |
| `pnpm dev:be`                                          | BE 개발 서버(`tsx watch`). 포트는 `BE_PORT`, 기본 3000            |
| `pnpm dev:fe`                                          | FE 개발 서버(Vite). `/api/` 요청을 `localhost:<BE_PORT>`로 넘김   |
| `pnpm app db:check:local`                              | `DATABASE_URL` 포트와 `yakgwa-mysql` 포트, 마이그레이션 상태 점검 |
| `pnpm app db:migrate`                                  | 서비스 DB에 Prisma 마이그레이션 적용                              |
| `pnpm app db:load:policies --commit HEAD`              | `data/policies/` 정책 원본을 정책 버전으로 적재                   |
| `pnpm app ai [--port 8001]`                            | AI 유지보수 실행 API(`python -m api`)                             |
| `pnpm app run:start [출처 ID...] [--replay <사례 ID>]` | 유지보수 실행 한 건 시작(먼저 `pnpm --dir be run build`)          |

`pnpm app`은 위 대상 외의 명령을 받지 않고, 추가 인자는 `db:load:policies`·`ai`·`run:start`에만 넘긴다. 임의 명령을 받으면 환경 변수 값을 출력하는 데 쓰일 수 있어서다. 메인 checkout에서 `pnpm --filter @yakgwa/be dev` 같은 기존 명령도 그대로 쓸 수 있다.

AI 서버가 동시에 받는 실행 수는 `AI_MAX_CONCURRENT_RUNS`(1..16, 기본 1)로 정한다. 기본 1이면 두 번째 실행은 `409`로 거절되고, 평가를 여러 개 한꺼번에 돌릴 때만 2 이상으로 올린다. BE는 진행 중인 실행이 있어도 새 실행을 시작하므로, 기본 1이면 두 번째 시작은 AI의 `409`로 실패(`maintenance_conflict`)한다. 여러 실행을 BE로 동시에 돌리려면 2 이상으로 올린다.

BE 로그의 `../.env not found. Continuing without it.`는 worktree에서 `be`의 `--env-file-if-exists=../.env`가 파일을 못 찾았다는 뜻이며, 값은 이미 `pnpm dev:be`가 넘겼으므로 무시한다.

## BE가 뜬 뒤 확인할 주소

- Swagger UI: `http://localhost:3000/api-docs`
- OpenAPI 문서: `http://localhost:3000/openapi.json`

`BE_PORT`를 바꿨다면 그 포트를 쓴다. 다른 checkout의 BE가 이미 같은 포트를 쓰고 있으면 새 서버가 뜨지 못한다. 실행 중인 서버를 먼저 확인한다.

## 처음 DB를 준비할 때

MySQL 기동과 카탈로그 적재는 [README](../../README.md)의 순서를 따른다. 검색·조회 API가 503을 돌려주면 적재한 현재 정책이 없는 것이다. `pnpm app db:migrate` 뒤 `pnpm app db:load:policies --commit HEAD`를 실행한다. 현재 정책이 비어 있으면 이 명령이 채우고, BE는 다음 요청부터 읽으므로 다시 띄우거나 환경 변수 파일을 고칠 필요가 없다.

## 유지보수 실행을 실제 모델로 끝까지 돌릴 때

- `YAKGWA_ALLOW_REPLAY=1 pnpm app ai`로 AI 서버를 띄운 뒤 `pnpm app run:start --replay <사례 ID>`를 실행한다. 연구 에이전트도 그 실행의 스냅샷과 재생한 새 판을 읽는다. 사례 목록과 각 사례의 예상 결과는 `ai/checker/replay_cases.toml`에 있다. 모델까지 가는 사례는 `mhlw-other-1-month`다.
- BE는 알림을 받은 뒤 자기 `AI_SERVICE_URL`로 결과를 다시 가져온다. 그래서 AI 서버의 `BE_INTERNAL_URL`과 BE의 `AI_SERVICE_URL`이 서로를 가리켜야 한다.
- 이미 떠 있는 AI 서버는 다른 세션이 다른 설정으로 띄운 것일 수 있다. `ps eww <pid> | tr ' ' '\n' | grep '^YAKGWA_'`로 수집 방식을 먼저 확인한다.
