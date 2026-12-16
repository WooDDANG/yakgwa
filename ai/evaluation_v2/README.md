# evaluation_v2: 유지보수 파이프라인 성능 검증 파일럿

설계는 `DESIGN.md`. 이 폴더만 새로 만들었고 서비스 코드·프롬프트·`data/policies`·DB는 읽기만 한다
(정책 사본은 메모리 또는 임시 Git 저장소). 보호 경로(독립 정답 평가 폴더)와 `.env`는 건드리지 않는다.

## 실행

```bash
cd ai
PYTHONPATH=. uv run python evaluation_v2/scenarios/build_scenarios.py   # 시나리오 JSON 재생성
PYTHONPATH=. uv run pytest evaluation_v2/tests -q                         # 채점 단위 시험
PYTHONPATH=. uv run python -m evaluation_v2.run_pilot --max-requests 250  # 전체 1회 실행(LLM 약 60~90회, 십수 분)
PYTHONPATH=. uv run python -m evaluation_v2.run_pilot --report-only evaluation_v2/results/raw/pilot-<시각>  # 보고서만 다시
```

판정 하네스는 `be/`의 `pnpm exec tsx`가 필요하다(`pnpm install` 완료 상태). 모델은 NVIDIA
`nvidia/nemotron-3.5-super-vl-120b-a12b` 하나(`settings.models` 고정, 예비 없음). 키는 기존
`LlmSettings.from_repo`가 읽는다. 요청 수는 `--max-requests`(기본 250)를 넘기 전에 멈추고
남은 시나리오는 보고서에 "미실행+사유"로 남는다. 하루 요청 장부는 기존 평가와 같은 `data/snapshots/_llm`을 쓴다.

## 구성

- `scenarios/`: `build_scenarios.py`가 만드는 시나리오 JSON(정답은 사람이 쓴 데이터). 18건, 모두 `verified:false`.
- `systems/`: `static`, `rule_based`, `pure_llm`, `yakgwa`(점검 `patcher.official.collect` -> `BackendHarness.propose(check_result=...)`, 연구 에이전트 끔).
  통일 출력 `{status, files, llm_calls, tokens, seconds, raw}`.
- `harness/`: `simulate.mts`(simulatePolicyFiles 호출), `policy.py`(정책 사본 구성: `data/policies`의 공통 파일 + 시나리오 규정·품목), `judge.py`.
- `scoring/score.py`: 지표. `tests/test_score.py`: pytest.
- `results/raw/pilot-<시각>/`: 시스템·시나리오별 원시 결과. `results/pilot-report.md`: 보고서.

## 한계

- 정답은 에이전트가 규정 문구에서 추론한 것이며 사람 검수 전이다(엔진 출력을 정답으로 복사하지 않았다. 기대 정책 적용 결과가 기대 판정과 모순 없는지만 자기 점검했다).
- 시나리오 18건, 시스템당 1회: 표준편차·신뢰구간·통계적 결론 없음. 실제 사례 5건은 보관본 구판에 맞춘 가정 정책 사본이다.
- 실행하지 않음: 위험 수정안 통과율(주입 오류 6종), Yakgwa 절제 실험(w/o Change Detection·Domain RAG·Validation Guard), 3회 반복, 비용(가격 환경변수 없음).
- Yakgwa는 연구 에이전트 없이 점검->Delta->admit->apply만 돌렸다.
- Rule-based 정확도는 합성 문서가 숫자+단위 문형으로 쓰여 있어 실제 문서보다 유리하다.

## 감지 평가(75건, 수정안 없이 변경 감지·경로만)

```bash
cd ai
PYTHONPATH=. uv run python -m evaluation_v2.run_detect --workers 6 --rpm 36 --daily-limit 300   # 병렬 실행, results/raw/eval-v2-detect-<시각>/ (progress.log로 진행 확인)
PYTHONPATH=. uv run python -m evaluation_v2.run_detect --systems yakgwa --only <시나리오 ID ...>  # 일부만 이어서/재실행(옵션: --reserve N 한도 보호 추정)
PYTHONPATH=. uv run python -m evaluation_v2.report_detect evaluation_v2/results/raw/eval-v2-detect-<시각>  # results/eval-v2-detection-report.md 표 생성
PYTHONPATH=. uv run pytest evaluation_v2/tests -q
```

시스템별로 시나리오를 동시 `--workers`개 처리하고 분당 `--rpm`회, 하루 `--daily-limit`회(기존 `data/snapshots/_llm` 카운터 공유)를 넘지 않는다. 시나리오당 상한 15분을 넘기면 failed(timeout)로 기록한다.
한도에 닿으면 남은 Yakgwa·Pure LLM 시나리오는 `meta.json`의 `skipped`에 사유와 함께 남는다. 보고서의 분석 절(12절부터)은 사람이 결과를 읽고 쓴 문단이라 `report_detect`를 다시 돌리면 표 부분만 새로 생성된다.

## 가치 실험(인용 검증·주입 오류·재집계)

```bash
cd ai
# A. 일반 AI 인용 변형 2종(분당 30회·동시 6, 일일 한도 끔)
PYTHONPATH=. .venv/bin/python -m evaluation_v2.run_detect --prefix eval-v2-value --tag quote --no-daily-limit --rpm 30 --workers 6 \
  --scenarios-dir evaluation_v2/scenarios evaluation_v2/scenarios_heldout --systems pure_llm_quote naive_quote --only <변경 있음 시나리오 ID ...>
# B. 주입 오류(LLM 없음): 수정 전은 메인 ai에서, 수정 후는 worktree ai에서 cwd를 두고 PYTHONPATH로 메인 ai를 준다
PYTHONPATH=. .venv/bin/python -m evaluation_v2.value_inject <결과 폴더> before
cd <worktree>/ai && PYTHONPATH=<메인 ai> <메인 ai>/.venv/bin/python -m evaluation_v2.value_inject <결과 폴더> after
# 표 생성(A·B·C): results/eval-v2-value-report.md (해석 문단은 사람이 쓴 것이라 다시 돌리면 표만 새로 쓰인다)
PYTHONPATH=. .venv/bin/python -m evaluation_v2.report_value <quote 폴더> <inject 폴더> <수정 후 dev 폴더>
```

`--only`에 줄바꿈 없이 붙은 ID를 주면 시나리오가 조용히 빠진다(zsh에서는 `${=ids}`로 쪼갠다).
