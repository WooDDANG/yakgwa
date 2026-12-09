# ADR-0017: 판정 설계·검수 기록은 일본 참조 데이터와 같은 묶음으로 두고 엔진은 읽지 않는다

- **상태** — Accepted
- **일자** — 2026-12-09

## 배경

일본 판정 규칙 작업(yakgwa_docs)에는 규칙 말고도 patcher와 검수가 쓰는 기록이 있다: 표준 로직 유형 14개, 결과값·우선순위·엔진 상태 대응, 결정 D1~D29, 초안 규칙 71개와 근거, 확정 규칙에 흡수·삭제된 기록, 미결 질문, 데이터 요구사항, 테이블 출처, ChEMBL INN 후보. 결정 D25는 이 기록도 Git JSON과 MySQL에 두라고 한다. 참조 데이터는 [ADR-0016](0016-jp-reference-data.md)이 같은 경로(내보내기 스크립트 → 정책 JSON → 검증 → MySQL 묶음)로 옮겼다.

## 결정

- **ADR-0016의 구조를 그대로 늘린다.** `data-pipeline/jp_rules/export_reference.py`가 23개 테이블을 더 내보내 `data/policies/jp-reference/<테이블>.json`(약 0.9 MB 늘어나 전체 2.3 MB)에 둔다. 키와 열 이름은 규칙 DB 그대로(`decision_id`, `rule_id`, `canonical_id`…)이고, JSON 문서 열(`*_json`)은 문자열이 아니라 JSON으로 푼다. 추가한 열은 ChEMBL 후보의 `chembl_release` 하나다.
- **같은 묶음(`jp_reference_set`)에 적재한다.** 테이블 이름은 `jp_` 접두사(`jp_decision`, `jp_draft_rule`, `jp_curated_rule_merge`…)이고 모든 기본 키·외래 키 앞에 `reference_set_id`가 붙는다. 정책 버전을 롤백하면 그때의 설계 기록도 돌아온다. 내용이 바뀌면 해시가 달라져 새 묶음이 생긴다. 마이그레이션은 `20261209900000_jp_design_records`다.
- **엔진은 이 기록을 읽지 않는다.** 판정 계층(`policies`, `services`, `api`, `dto`, `middlewares`)은 `entity/jp-design`과 설계 테이블의 Prisma 모델·이름을 import하지도 부르지도 않는다. `be/tests/jp-design.test.ts`가 소스를 훑어 고정한다. 규칙 교체 티켓(#461)이 규칙을 규정 파일로 옮기면 그때의 규칙이 엔진이 읽는 정본이고, `curated_rules`는 검수 기록의 머리글(결과값·검수 상태)로만 둔다.
- **적재가 거부하는 것(ADR-0016에 더해):** 초안 규칙 71개 중 하나라도 확정 규칙·흡수·삭제 중 정확히 한 곳에 있지 않은 경우(없거나 둘 이상), `decisions.is_interpretation`이 0/1이 아닌 경우, `verified`가 1인 ChEMBL 후보나 릴리스가 없는 후보. 원문 DB를 내보낼 때도 같은 검사를 한다. 확정 규칙 38개 중 초안에서 온 것은 36개이고 나머지 2개는 새 규칙이라 초안 쪽에 없다.
- **해석에 기댄 결정 조회.** `is_interpretation = 1`인 결정(D1·D2·D3·D4·D6·D7·D8·D15)에 `curated_rule_decisions`로 묶인 확정 규칙을 규칙 ID 순으로 돌려준다. 정책 JSON 경로는 `interpretationBoundRules`(BE)와 `interpretation_bound_rules`(`ai/checker/policy_source.py`), MySQL 경로는 `findInterpretationBoundRules`다. patcher는 이 규칙을 자동으로 고치지 않고 사람 확인으로 넘긴다.
- **ChEMBL 후보는 미검증이다.** 1,794행 모두 `verified = false`이고 판정에 쓰지 않는다. ChEMBL은 CC BY-SA 3.0이라 ChEMBL ID(`chembl_id`)와 릴리스(`chembl_release`, 현재 `ChEMBL 37`)를 함께 적는다. 이 값을 쓰는 화면이나 문서는 같은 표기를 한다.

## 결과

- patcher는 MySQL 없이 정책 JSON만으로 같은 데이터를 읽는다(`read_jp_reference`는 폴더의 모든 `*.json`을 읽으므로 코드 변경 없이 새 테이블이 보인다).
- 규칙 DB가 바뀌면 다시 내보내 JSON diff를 검토한다. `--check`는 저장소 JSON이 DB와 같은지 본다.
- 초안 규칙이 흡수·삭제됐다는 기록이 `curated_*`에 있으므로, 규칙 교체 때 "초안이 어디로 갔는가"를 같은 데이터로 확인할 수 있다.
- 정책 JSON이 약 2.3 MB(참조 데이터 15개 약 1.4 MB + 설계 기록)로 커졌다. 커지면 ChEMBL 후보(약 0.5 MB)를 매치된 행만 두는 방안을 따로 정한다.
