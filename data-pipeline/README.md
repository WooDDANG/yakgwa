# 데이터 파이프라인

## 일본 판정 데이터 (`jp_rules/`, #455)

일본 개인 휴대 반입 판정 규칙의 근거 데이터를 원문(e-Gov 법령, MHLW, NCD, 세관, 식약처 API)에서 같은 결과로 다시 만드는 스크립트다. `yakgwa_docs`(저장소 밖 작업 폴더)의 `scripts/`를 옮겨 왔고, 결과는 그 폴더와 바이트 단위로 같다.

| 단계         | 명령                                    | 하는 일                                                                                                                                                   |
| ------------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 수집         | `fetch [id ...]`                        | `sources.json` 출처를 받는다(쿠키 워밍업, 큰 파일은 이어받는 curl). `manifest.json`에 URL·sha256·받은 시각을 남긴다                                       |
| 수집         | `fetch-mfds [op ...]`                   | 식약처 API 전 페이지를 받는다. 이미 받은 페이지는 건너뛴다                                                                                                |
| 수집(대용량) | `parallel_download.sh <url> <출력> [n]` | 큰 파일(ChEMBL)을 구간별 병렬로 받는다. manifest 등록은 따로 한다                                                                                         |
| 정규화       | `law-to-text`                           | e-Gov 법령 XML을 조문 번호 Markdown(`normalized/laws/`)으로                                                                                               |
| 정규화       | `doc-to-text`                           | HTML·PDF를 텍스트(`normalized/docs/`)로                                                                                                                   |
| 정규화       | `normalize-jp-lists`                    | 일본 목록을 `normalized/jp_*.csv`로. `law-to-text`를 먼저 돌려야 한다(향정 상한표를 법령 Markdown에서 읽는다)                                             |
| 정규화       | `normalize-mfds`                        | 식약처 원본을 `normalized/mfds_*.csv`로                                                                                                                   |
| 검증         | `verify-citations`                      | `legal_basis.json`의 인용 332건을 원문과 대조한다(NFKC·공백 무시 정확 일치). 하나라도 틀리면 종료 코드 1                                                  |
| 내보내기     | `export-reference --db <규칙 DB>`       | 규칙 DB의 일본 참조 데이터 15개와 판정 설계·검수 기록 23개 테이블을 `data/policies/jp-reference/*.json`으로. `--check`는 저장소 JSON이 DB와 같은지만 본다 |
| 검증         | `verify-manifest`                       | 받은 원본의 sha256을 다시 계산해 manifest와 대조한다                                                                                                      |
| 검증         | `consistency --db <규칙 DB>`            | 규칙 DB(`draft_rules_canonical`)의 기계적 일관성 검사. DB는 읽기 전용으로만 연다                                                                          |

```sh
cd data-pipeline && uv sync
export DATA_GO_KR_SERVICE_KEY=...   # 식약처 인증키. 환경 변수로만 받고 어떤 파일에도 쓰지 않는다
uv run python -I jp_rules/cli.py fetch
uv run python -I jp_rules/cli.py fetch-mfds
uv run python -I jp_rules/cli.py law-to-text
uv run python -I jp_rules/cli.py doc-to-text
uv run python -I jp_rules/cli.py normalize-jp-lists
uv run python -I jp_rules/cli.py normalize-mfds
uv run python -I jp_rules/cli.py verify-citations
```

### 원본을 다루는 원칙

- 작업 폴더(받은 원본 `raw/`와 결과 `normalized/`)는 스크립트 폴더와 분리한다. `--root`, 환경 변수 `YAKGWA_JP_WORKDIR`, 기본값 `data-pipeline/work/jp` 순으로 고르고, 이 폴더는 gitignore다. 스크립트 폴더 안이면 거부한다. 받은 원본과 정규화 결과는 커밋하지 않는다(D26). 저장소에는 받는 스크립트(`sources.json`)와 해시 manifest(`manifest.json`), 인용 목록(`legal_basis.json`)만 둔다.
- 받은 파일은 신뢰하지 않는 데이터다. Python은 항상 `-I`로 돌린다. `-I`는 스크립트·현재 폴더를 import 경로에 넣지 않아, 받은 파일 옆의 `json.py` 같은 파일이 읽히지 않는다. `cli.py`가 스크립트 폴더만 직접 경로에 넣는다.
- 식약처 인증키는 `DATA_GO_KR_SERVICE_KEY` 환경 변수로만 받는다. 환경 변수 파일을 읽지 않고, manifest·로그·예외 메시지에도 남기지 않는다. 키가 없으면 값을 만들지 않고 멈춘다. `scripts/check-secrets.mjs`가 커밋을 검사한다.
- 모든 외부 호출(`fetch.Fetcher`의 `opener`·`run_curl`, `fetch_mfds.run`의 `call`)은 주입할 수 있어, 시험은 네트워크 없이 돈다.

### manifest

`manifest.json`의 항목은 `id`, `url`, `final_url`, `path`(작업 폴더 기준), `bytes`, `sha256`, `fetched_at`, `http_headers`다. API 쪽 묶음은 폴더 안 `page-*.json`을 이름 순서로 이은 바이트의 sha256(`sha256_of`)이다. 지금 manifest는 `yakgwa_docs`가 2026-12-09에 받은 128개 항목이다.

### 시험

```sh
cd data-pipeline
uv run pytest -q                                          # 표본 시험(네트워크·원본 불필요)
YAKGWA_JP_DOCS_DIR=<yakgwa_docs 경로> uv run pytest -q    # 원본 전체로 yakgwa_docs 결과와 비교하는 선택 시험(약 40초)
```

- 표본 시험: `tests/fixtures/`에 작은 원본 표본(법령 XML 3개, HTML·PDF 4개, 식약처 15품목, 합쳐서 약 0.5 MB)과 `yakgwa_docs`의 같은 결과를 두고 정규화 결과가 같은지 본다. 이 표본은 시험 입력이고 수집 결과가 아니다.
- 선택 시험(`YAKGWA_JP_DOCS_DIR`): 그 폴더의 `raw/`를 읽기만 하고(임시 폴더에 링크, 문서 폴더는 고치지 않는다) 법령 18개·안내문 62개·CSV 10개가 `normalized/`와 바이트 단위로 같은지, 인용이 332/332인지, manifest의 128개 항목 해시가 일치하는지, 일관성 검사 결과가 `review/consistency.json`과 같은지 본다.

### 이 파이프라인이 하지 않는 것

규칙 DB 빌드(`build_rules_db.py`, `schema_v2.py`, `curated_load.py`, `mfds_load.py`)와 ChEMBL 이름 매핑(`chembl_api_map.py`), 표준 유형·결정 정의는 옮기지 않았다. 규칙 DB를 정책 JSON과 MySQL로 옮기는 일은 #458이 맡는다.

## 한국 의약품 카탈로그 (`korea_catalog.py`)

식약처 참고 CSV를 검사해 카탈로그 적재용 JSONL로 바꾼다. 자세한 내용은 [`datasets/medication-reference/README.md`](../datasets/medication-reference/README.md)를 본다.
