# ADR-0014: 식약처 카탈로그 판정용 필드는 파생값만 MySQL에 적재한다

- **상태** — Accepted
- **일자** — 2026-12-09

## 배경

일본 판정은 품목의 전문/일반 구분, 단위 총량, 제형, 성분별 함량과 염 형태, 성인 1일 최대량을 쓴다. 이 값은 식약처 허가목록·허가상세·주성분 API 원본(약 4만 2천 품목)에서 정규화해 구한다. 정규화 CSV 4종은 합쳐 약 90 MB이고, 그중 용법용량 원문이 63 MB다. 정책 원본은 Git JSON이 정본이고 MySQL로 동기화한다([ADR-0002](0002-git-policy-ssot-and-mysql-sync.md)). 카탈로그 전체를 같은 방식으로 Git에 둘지 정해야 한다.

## 결정

- **카탈로그는 Git에 올리지 않고 적재 스크립트로 MySQL에만 넣는다.** 승인된 정책 원본이 아니라 참고 데이터이고, 원본 API 응답과 용법용량 원문은 저장소에 올리지 않는다(yakgwa_docs D26). 저장소에는 스키마, 변환 코드, 예시 품목 7건의 파생값 fixture(`be/tests/fixtures/mfds-catalog/`, 약 5 KB, 용법용량 원문은 비움)만 둔다.
- **파생값만 적재한다.** `catalog_entry`에 필드를, `catalog_entry_ingredient`에 성분별 행을 둔다. 용법용량 원문(`ud_text`)은 적재하지 않는다. 파생값마다 방법 열이 있다: 단위 총량 `unit_total_method`, 제형 `dosage_form_method`, 1일 최대량 `max_daily_method`(추출하지 못하면 값은 비고 방법에 사유가 남는다), 영문 기본명 `name_en_method`.
- **적재는 `pnpm --dir be run db:import:mfds <정규화 CSV 폴더>`다.** CSV 4종(`mfds_products`·`mfds_ingredients`·`mfds_product_ingredients`·`mfds_dosage`)을 읽어 기존 `importCatalog`(적재본·품목 행, 원본 해시 재사용)로 넣는다. 원본 해시는 파일별 해시를 이은 값이다. 기존 `korea_catalog.py`의 JSONL 적재는 그대로 둔다. CSV는 수집·정규화 파이프라인이 만든다.
- **허가가 만료·취하·취소·폐업·행정취소된 품목도 적재한다.** 상태는 `permit_status`, 일자는 `cancel_date`에 남긴다. 여행자는 예전에 받은 약을 가지고 가므로 정상 품목만 남기지 않는다.
- **원본의 고아 성분 행은 버린다.** 품목 목록에 없는 품목의 성분 행(현재 72행)은 적재하지 않고 개수를 알린다. 외용제 후보 열이 제형 분류와 어긋나거나 품목에 없는 용법 행이 있으면 적재를 거부한다.
- **수치로 읽지 못한 함량은 비운다.** `1,000`처럼 쉼표가 든 함량(원본 484행)은 `amount_value`를 비우고 원문을 `amount_text`에 남긴다. 판정은 함량을 확인하지 못한 것으로 보고 판단 보류한다.

## 제형 분류와 정책 `dosageForms`

판정 입력 `medication.dosageForm`은 검토 품목 데이터의 문자열이고, `count_limit`의 `dosageForms`·`excludedDosageForms`는 이 값과 글자 그대로 같을 때 적용한다. 카탈로그의 제형 분류(`dosage_form_class`)를 이 입력의 값으로 쓴다.

- 외용제 24개 규칙의 `dosageForms`에는 카탈로그가 외용제 후보로 표시하는 다섯 분류 `topical`·`eye`·`patch`·`nasal`·`ear`를 적는다(`externalDosageFormClasses`). 좌제(`suppository`)·트로키(`troche`)·질정(`vaginal`) 등은 별도 분류라 따로 제외하지 않아도 적용되지 않는다. 필요하면 `excludedDosageForms`에 같은 분류 값을 적는다.
- 정책 품목 JSON(`data/policies/medications/<코드>.json`)의 `dosageForm`에는 같은 분류 값을 적는다. 기존 한글 제형 표기(`정제`)는 이 규칙의 대상이 아니다. 두 값이 어긋나면 그 규칙은 적용되지 않거나 제형 미확인(`unknownForm`)으로 판단 보류된다.
- `external24Candidate`(외용제 후보 여부) 열은 적재 때 분류와 일치하는지 검증하는 파생값이다. 규칙은 이 열이 아니라 분류 값을 쓴다.
- 분류를 새로 추가하거나 바꾸면 `dosageFormClasses`(entity)와 정책 규칙을 함께 고친다.

## 결과

- 카탈로그 전체를 서비스 DB에서 품목기준코드로 조회할 수 있고, 저장소는 커지지 않는다.
- 정책 품목 JSON의 `catalogSha256`은 이 적재본의 해시를 가리켜야 한다. 기존 품목을 이 적재본으로 다시 대조하는 일은 후속이다.
- patcher(`ai/`)는 MySQL에 접근하지 못하므로 이 카탈로그를 직접 읽지 못한다. patcher가 필요로 하는 값은 정책 JSON에 옮긴다.
