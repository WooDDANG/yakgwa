# ADR-0016: 일본 참조 데이터는 정책 JSON이 정본이고 정책 버전마다 묶음으로 MySQL에 적재한다

- **상태** — Accepted
- **일자** — 2026-12-09

## 배경

일본 판정 규칙은 규제 지식 DB(yakgwa_docs `jp_rules.sqlite`)의 목록·물질·근거·휴대 상한 위에서 만들었다. 이 참조 데이터를 정책 원본([ADR-0002](0002-git-policy-ssot-and-mysql-sync.md), [ADR-0006](0006-git-policy-source-and-release-loading.md))으로 옮겨 판정과 patcher가 같은 데이터를 보게 해야 한다. 식약처 카탈로그(ADR-0014)와 달리 크기가 작고(합쳐 약 1.4 MB) 승인된 규제 데이터다.

## 결정

- **정본은 `data/policies/jp-reference/<테이블>.json`이다.** DB 테이블 15개를 정규화된 구조·열 이름·키(`substance_id`, `basis_id`, `list_id`) 그대로 옮긴다. 후속 티켓(성분 연결표 [ADR-0015](0015-mfds-ingredient-links.md), 규칙)이 같은 ID로 잇는다. 식약처 `mfds_*`, ChEMBL 후보, 판정 규칙·설계 기록은 넣지 않는다.
- **내보내기 스크립트를 저장소에 둔다.** `data-pipeline/jp_rules/export_reference.py`(`cli.py export-reference`)가 DB를 읽기 전용으로 열어 기본 키 순서로 쓴다. 외래 키 위반이나 인용 검증이 안 된 근거가 있으면 내보내지 않는다.
- **정책 버전마다 한 묶음(`jp_reference_set`)으로 MySQL에 적재한다.** 모든 `jp_*` 테이블의 기본 키·외래 키 앞에 `reference_set_id`를 붙여 묶음 안에서만 서로 가리킨다. 정책 버전(`policy_release.jp_reference_set_id`)이 묶음을 고정하므로 롤백하면 그때의 참조 데이터가 돌아오고, 내용 해시가 같으면 묶음을 다시 쓴다(규정·품목 버전 행과 같은 방식).
- **적재가 거부하는 것:** 열이 맞지 않는 행, 기본 키 중복, 외래 키 끊김, 인용 검증을 통과하지 못한 근거(`quote_verified`가 1이 아니거나 인용 필드·등급·순위가 맞지 않음), 15개 중 빠진 파일. 성분 분류 목록과 성분 연결표가 참조 데이터와 어긋나도 거부한다.
- 근거의 인용문을 원문 스냅샷(`data/snapshots/`)과 다시 대조하지 않는다. 이 원문은 규칙 DB의 받은 파일이라 점검기의 스냅샷 폴더에 없다. 원문 대조는 `verify-citations`가 맡고, 적재는 그 결과(`quote_verified`)를 확인한다.

## 결과

- patcher는 MySQL 없이 정책 JSON만으로 같은 데이터를 읽는다(`ai/checker/policy_source.py`의 `read_jp_reference`).
- 판정 엔진은 아직 이 데이터를 읽지 않는다(후속). 읽기 경로는 묶음을 정책 버전에서 따라가면 된다.
- 규칙 DB가 바뀌면 다시 내보내 JSON diff를 검토한다. 묶음이 정책 버전마다 쌓이므로 오래된 묶음 정리는 필요할 때 따로 정한다.
