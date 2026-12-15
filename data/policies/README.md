# 정책 원본 (`data/policies/`)

결정론적 판단 엔진이 쓰는 검토된 정책 데이터의 Git 정본입니다. 항목 하나를 JSON 파일 하나로 두고, 파일 이름(확장자 제외)을 안정 ID로 씁니다([ADR-0006](../../docs/adr/0006-git-policy-source-and-release-loading.md)). `pnpm --filter @yakgwa/be db:load:policies`가 지정한 커밋의 파일을 읽어 정책 버전(`PolicyRelease`)으로 적재합니다. 이미 적재한 커밋을 다시 지정하면 새 행 없이 기존 정책 버전을 씁니다. 판정은 현재 정책을 읽으므로 이전 커밋을 다시 적재해도 롤백되지 않습니다. 모든 `*.md` 파일과 `.gitkeep`은 적재하지 않습니다.

```text
data/policies/
├── release.json                            # 정책 버전의 검토일과 coverage
├── medications/<품목기준코드 9자리>.json     # 검토 품목 데이터
├── regulations/<나라 코드>/<규정 ID>.json    # 규정
├── sources/<출처 ID>.json                  # 출처 레코드(원문 근거와 참조 출처)
├── ingredient-groups/<이름>.json           # 성분군
├── ingredient-classifications/<나라 코드>.json  # 성분 분류 목록
├── ingredient-links/<나라 코드>.json            # 식약처 성분 → 일본 목록 물질 연결표
└── jp-reference/<테이블 이름>.json              # 일본 참조 데이터 15개와 판정 설계·검수 기록 23개
```

ID(규정·출처·성분군)는 영문 소문자, 숫자, `-`만 씁니다. `decimal` 필드(품목 함량, 기준 수량, 함유 비율, 1일 최대 복용량, `quantity_limit.maximum`)는 숫자나 `"500"` 같은 십진수 문자열 둘 다 허용하지만, `concentration_limit.maximum`과 `days_supply_limit.maxDays`는 JSON 숫자만 허용합니다. 정의되지 않은 필드가 있으면 적재가 실패합니다.

## `release.json`

```json
{
  "reviewedOn": "2026-12-04",
  "coverage": {
    "JP": {
      "CUSTOMS": "PARTIAL",
      "PHARMACEUTICAL": "PARTIAL",
      "CONTROLLED_SUBSTANCE": "PARTIAL"
    }
  }
}
```

- `reviewedOn`은 이 정책 버전의 검토일이고, 규정의 시행일·종료일을 이 날짜 기준으로 적용합니다.
- `coverage`(선택)는 나라 코드별 규제 영역의 **coverage**입니다. 나라마다 세 영역(`CUSTOMS` 세관, `PHARMACEUTICAL` 의약품, `CONTROLLED_SUBSTANCE` 통제 성분)을 모두 적고, 값은 다음 중 하나입니다.
  - `REVIEWED`: 그 영역을 검토했습니다.
  - `PARTIAL`: 일부만 검토했습니다.
  - `UNSUPPORTED`: 검토하지 않았습니다. 적지 않은 나라도 모든 영역이 이 상태입니다.
  - `STALE`: 검토했지만 최신이 아닐 수 있습니다.
- 적재하면 정책 버전마다 `release_coverage` 행으로 남아, 그 정책 버전으로 판정할 때 같은 값이 재현됩니다. 판정 결과의 `coverage`에는 목적지의 영역별 상태와, `REVIEWED`가 아닌 영역의 **판정 한계** 문구가 담깁니다.
- 일본 값은 사람 검토 전의 보수적인 잠정값(`PARTIAL`)입니다. 법령 검토(#273)에서 확정하기 전에는 `REVIEWED`로 올리지 않습니다.

## `medications/<품목기준코드>.json`

```json
{
  "catalogSha256": "<대조한 식약처 카탈로그 적재본의 SHA-256>",
  "productName": "타이레놀정500밀리그람(아세트아미노펜)",
  "manufacturer": "켄뷰코리아판매유한회사",
  "dosageForm": "정제",
  "category": "해열.진통.소염제",
  "imageUrl": null,
  "medicationClass": "OTC",
  "maxDaily": { "quantity": "8", "unit": "tablet" },
  "destinationClasses": { "JP": "PRESCRIPTION_CATEGORY" },
  "ingredients": [
    {
      "whoInn": "paracetamol",
      "amount": "500",
      "amountUnit": "mg",
      "basisQuantity": "1",
      "basisUnit": "tablet",
      "percentage": null
    }
  ]
}
```

- `catalogSha256`은 `CatalogImport`의 원본 해시입니다. 적재할 때 이 적재본에서 품목기준코드로 `CatalogEntry`를 찾고, 없으면 적재 전체가 실패합니다. 그래서 먼저 `python3 data-pipeline/korea_catalog.py load`로 카탈로그를 적재해야 합니다.
- `dosageForm`은 개수 상한 기준(`count_limit`)이 `dosageForms`와 글자 그대로 비교하는 값입니다. 외용제 규칙을 적용할 품목은 식약처 카탈로그의 제형 분류 값(`topical`·`eye`·`patch`·`nasal`·`ear`)을 적습니다([ADR-0014](../../docs/adr/0014-mfds-catalog-derived-fields-in-mysql.md)).
- `medicationClass`는 `OTC`(일반) 또는 `PRESCRIPTION`(전문)입니다. `maxDaily`는 허가 용법·용량의 1일 최대 복용량이며, 모르면 `null`로 둡니다.
- `destinationClasses`(선택)는 나라 코드별 **목적지 분류**입니다. 값은 `PRESCRIPTION_CATEGORY`(그 나라의 처방약 범주, 일본은 毒薬·劇薬·処方箋医薬品) 또는 `OTHER`(그 외)입니다. 사람이 검토하지 않은 나라는 적지 않으며, 그 품목은 그 나라에서 검토 안 됨(`UNREVIEWED`)으로 판정합니다. 한국 전문/일반 구분(`medicationClass`)과 다릅니다.
- 성분의 `percentage`(선택)는 함유 비율(%)입니다. 함유 비율 기준(`concentration_limit`)이 이 값을 씁니다. 계산 기준은 규정마다 근거 위치에 적습니다(예: 일본 각성제 원료는 유리 염기 질량 ÷ 정제 전체 질량, 코데인류는 표시된 염 질량 ÷ 정제 전체 질량). 모르면 `null`로 두며, 그 기준만 판단 보류가 됩니다.
- 품목의 `unitTotal`(선택, `{ "amount", "unit" }`)은 제제 1단위(정·캡슐 1개)의 총중량이고, 성분의 `saltForm`(선택)은 표시된 염 형태(`hydrochloride` 등, 식약처 `salt_suffix_en`)입니다. 함유 비율 기준이 `calculation`을 선언하면 이 둘과 성분 함량으로 비율을 계산합니다. 모르면 생략하며, 그 기준만 판단 보류가 됩니다.
- 성분 함량은 WHO INN 기준으로 기록합니다. 염·수화물 함량과 유리 염기 함량 중 무엇을 쓰는지는 적용할 규정의 기준을 따릅니다.

## `sources/<출처 ID>.json`

```json
{
  "authority": "후생노동성",
  "url": "https://www.mhlw.go.jp/...",
  "jurisdiction": "JP",
  "kind": "HTML",
  "language": "en",
  "snapshot": {
    "sha256": "<원문 스냅샷의 SHA-256>",
    "capturedAt": "2026-12-04T00:00:00.000Z",
    "location": "snapshots/jp-mhlw-personal-import.html"
  }
}
```

모든 출처 레코드의 원본은 이 폴더입니다([ADR-0011](../../docs/adr/0011-be-owns-source-records.md)). AI의 변경 점검기, 규제 지식 레지스트리(`reference/regulation/`), Delta v2, 연구 에이전트는 여기 있는 출처 ID만 씁니다.

- `url`은 HTTPS(`https://`) 주소여야 합니다. `jurisdiction`은 관할 나라 코드이고, 특정 나라의 자료가 아닌 국제 참조 자료(INCB, WCO 등)는 `null`입니다. `kind`는 `HTML`이나 `PDF`, `language`는 `ja`·`en`·`ko` 중 하나입니다. 한 주소에는 출처 ID를 하나만 둡니다(단일 파일 Zod 스키마는 교차 중복을 검사하지 않지만, `be/tests/contracts.test.ts`와 `ai/tests/test_source_catalog.py`가 카탈로그 전체의 URL 1:1 유일성을 CI에서 자동 검증합니다).
- `snapshot`이 있으면 규정이 근거로 쓸 수 있는 승인된 출처이고, `null`이면 참조 출처입니다. 규정의 `evidence`가 참조 출처를 가리키면 적재가 실패합니다. 참조 출처는 출처 문서 행만 적재합니다.
- 출처 레코드를 더하거나 고치면 `pnpm run contracts:generate`로 출처 목록(`contracts/source/catalog.json`)을 다시 만들어 함께 커밋합니다. `contracts:check`가 어긋남을 잡습니다.
- 이미 적재한 예전 커밋을 다시 적재할 수 있도록, 적재는 `jurisdiction`·`kind`·`language`가 없는 예전 형식도 받습니다.

원문 스냅샷 파일(HTML·PDF)은 Git 밖에 둡니다. 적재는 해시와 위치만 기록하고 파일이 있는지는 확인하지 않습니다. 출처 문서는 ID마다 한 행이라, 기관·URL을 고치면 적재할 때 그 행이 새 값으로 갱신됩니다. 스냅샷은 해시·위치·확인 시각이 모두 같을 때만 기존 행을 다시 씁니다.

## `regulations/<나라 코드>/<규정 ID>.json`

```json
{
  "direction": "IMPORT",
  "effectiveFrom": "2026-01-01",
  "effectiveTo": null,
  "target": {
    "type": "INGREDIENTS",
    "ingredientGroup": "stimulant-precursors"
  },
  "ruleType": "prohibited",
  "parameters": {},
  "evidence": [{ "sourceId": "jp-mhlw", "locator": "별표 1" }]
}
```

- `direction`은 `IMPORT`(반입) 또는 `EXPORT`(반출)입니다.
- `target`은 다음 중 하나입니다.
  - `{ "type": "ALL" }`
  - `{ "type": "MEDICATION_CLASS", "medicationClass": "OTC" }`
  - `{ "type": "DESTINATION_CLASS", "destinationClass": "PRESCRIPTION_CATEGORY" | "OTHER" | "UNREVIEWED" }`: 규정 나라의 목적지 분류로 고릅니다.
  - `{ "type": "INGREDIENTS", "ingredients": ["<WHO INN>", …] }`
  - `{ "type": "INGREDIENTS", "ingredientGroup": "<성분군 이름>" }`
- `ruleType`과 `parameters`는 판단 엔진이 아는 규칙 유형이어야 합니다.
  - `prohibited`, `no_restriction_found`: 파라미터는 `{}`입니다.
  - `approval_required`: `{ "requiredProcedure": "NARCOTICS_IMPORT_PERMIT" }`처럼 필요 절차를 선택으로 선언합니다(`IMPORT_CONFIRMATION`, `NARCOTICS_IMPORT_PERMIT`, `STIMULANT_RAW_MATERIALS_IMPORT_PERMIT`, `DOCTOR_CERTIFICATE`, ADR-0013). 절차를 적지 않으면 필요 절차가 없는 승인 필요입니다.
  - `requires_review`: 파라미터는 `{}`입니다. 공식 근거는 있지만 현재 입력으로 자동 확정할 수 없는 기준이고, 판단 보류(`UNKNOWN`)로 판정합니다.
  - `quantity_limit`: `{ "maximum": "4000", "unit": "mg", "onExceed": "PROHIBITED" | "APPROVAL_REQUIRED" }`
    - `target.type`이 `INGREDIENTS`일 때만 적재할 수 있습니다.
    - 담은 약 전체에서 대상 성분의 양을 합쳐 `maximum`과 비교합니다. 넘으면 `onExceed`, 같거나 적으면 제한 미발견입니다. 품목 함량에 표시된 질량(염 포함)을 그대로 씁니다(예: 일본 향정신성의약품, #176).
    - 수량이나 함량을 모르는 품목이 있으면 확인된 합계가 이미 넘을 때만 초과이고, 아니면 판단 보류입니다.
    - 제형(주사제 등)으로 대상을 고르지 않습니다. 제형별 기준은 아직 판정하지 않습니다.
  - `days_supply_limit`: `{ "maxDays": 30, "doseSource": "APPROVED_MAX" | "TRAVELER", "onExceed": "PROHIBITED" | "APPROVAL_REQUIRED", "requiredProcedure"?, "excludedDosageForms"?: ["topical", …], "excludedIngredients"?: ["<WHO INN>", …] }`
    - `excludedDosageForms`(선택)에 든 제형의 품목에는 이 기준을 적용하지 않습니다. 제형을 모르면 적용합니다(외용제를 개수 기준이 맡는 일본 60일분, #461).
    - `excludedIngredients`(선택)가 든 품목에는 이 기준을 적용하지 않습니다. 허가를 받아 휴대하는 마약·각성제 원료는 며칠분과 상관없이 허가가 우선하기 때문입니다(일본 #461).
    - 며칠분(반입 수량 ÷ 1일 복용량)이 `maxDays`를 넘으면 `onExceed`로 판정합니다.
    - `APPROVED_MAX`는 품목의 `maxDaily`(허가 1일 최대 복용량)를 쓰고, `TRAVELER`는 본인 1일 복용량을 추가 질문으로 받습니다(ADR-0008).
    - 목적지 국가의 처방약 범주로 기준을 나눌 때는 `target`의 `DESTINATION_CLASS`를 씁니다(예: 일본 30일분·60일분, #175).
  - `concentration_limit`: `{ "maximum": 10, "onExceed": "PROHIBITED" | "APPROVAL_REQUIRED", "requiredProcedure"? }`
    - `requiredProcedure`(선택)는 기준을 넘을 때만 필요 절차로 나옵니다.
    - 대상 성분의 함유 비율(`percentage`, %) 합계가 `maximum`을 넘으면 `onExceed`, 이하면 제한 미발견입니다. 비율을 모르는 성분이 있으면 확인된 합계가 이미 넘을 때만 초과이고 아니면 판단 보류입니다.
    - `calculation`(선택)을 적으면 `percentage` 대신 성분 함량과 `unitTotal`로 비율을 계산하고 **성분별로 따로** 비교합니다(합산하지 않습니다). `numerator`는 `FREE_BASE`(표시 염 함량 × 환산계수, 환산계수는 `freeBaseFactors`에 `성분 INN → 염 형태 → 계수`로 적습니다. 염 형태가 없는 성분은 1)나 `LABELED_SALT`(표시 염 함량 그대로)이고, `denominator`는 `UNIT_TOTAL_WEIGHT`(제제 1단위 총중량)입니다. 총중량이 없거나 질량 단위가 아니면(액제의 mL 등), 함량이나 염 형태의 환산계수가 없으면 판단 보류입니다. `maximum`과 같으면 이하(경계 포함)입니다.
    - 법령이 한 호에 묶어 합쳐 재는 성분만 한 규정에 넣고, 따로 재는 성분은 규정을 나눕니다(예: 일본 에페드린·슈도에페드린은 별표 제1호, 메틸에페드린은 제3호).
- `evidence`는 하나 이상이어야 하고, 없는 출처를 가리키면 적재가 실패합니다.
  - 근거 한 건은 `sourceId`와 사람이 읽는 위치 설명 `locator` 외에 원문 인용(선택, #450, D24)을 담을 수 있습니다. 이름과 값은 규제 지식 DB(`legal_basis`)와 호환됩니다.
    - `quote`: 원문 인용문(`quote`).
    - `quoteLocation`: 원문 위치 객체. `locator`(조문 표기, DB `locator`), `file`(DB `file`), `lineStart`·`lineEnd`(DB `line_start`·`line_end`) 중 하나 이상이고, `lineEnd`는 `lineStart` 이상입니다.
    - `grade`: 근거 등급(DB `authority`). `law` > `cabinet_order` > `ministerial_ordinance` > `notice`·`official_list` > `guidance`·`official_guidance` > `official_faq` > `official_guidance_en` > `reference`.
    - `translation`: 한국어 번역(DB `translation_ko`).
    - `quoteVerification`: 검증 결과 `{ verified, foundLine?, note? }`(DB `quote_verified`·`quote_found_line`·`verify_note`). 원문 대조를 마친 기록이고, 적재가 하는 스냅샷 대조와는 따로 검사합니다.
    - `quote` 외의 필드는 `quote`와 함께만 적습니다. 값은 공백뿐일 수 없습니다.
  - `pnpm --filter @yakgwa/be db:load:policies`는 `quote`가 근거 출처의 원문 스냅샷에 실제로 있는지 검사합니다. 변경 점검기가 저장한 원문 스냅샷 폴더(`data/snapshots/`, 바꾸려면 `YAKGWA_SNAPSHOT_DIR`)에서 출처의 `snapshot.sha256`과 같은 원문의 본문(`.txt`)을 찾아 NFKC 정규화·공백 무시로 정확히 일치하는지 봅니다. 본문에 인용문이 없으면 적재가 실패하고, 원문 스냅샷 본문 자체를 찾지 못하면 적재는 통과하되 경고를 출력합니다(인용은 확인하지 못한 채로 남습니다). 인용문은 규정 버전의 내용이라 바뀌면 새 규정 버전이 되고, 정책 버전에 묶여 고정됩니다. 판정 응답과 의약품 상세의 근거(`evidence`)에 `quote`·`quoteLocation`·`grade`·`translation`·`quoteVerification`이 함께 나갑니다(인용이 없는 근거는 필드가 없습니다).
- `nextActions`(선택)는 판정 상태별 다음 행동 문구입니다. 키는 `PROHIBITED`, `UNKNOWN`, `APPROVAL_REQUIRED`, `NO_RESTRICTION_FOUND` 중 필요한 것만 두고, 값은 빈 문자열이 아니어야 합니다. 다른 키나 값이 있으면 적재가 실패합니다.
  - 판정 응답의 기준별 항목에는 그 기준이 판정된 상태의 문구가 나오고, 문구가 없으면 `null`입니다.
  - 품목의 대표 다음 행동은 대표 판정과 같은 상태로 판정된 기준의 문구를 쓰고, 그런 문구가 없으면 상태별 기본 문구를 씁니다.

  ```json
  "nextActions": { "PROHIBITED": "일본에 반입할 수 없습니다. …" }
  ```

- 규정 ID는 나라가 달라도 겹치면 안 됩니다.

## `ingredient-groups/<이름>.json`

```json
{ "ingredients": ["pseudoephedrine", "ephedrine"] }
```

적재할 때 성분군을 쓰는 규정의 대상 성분 목록으로 펼칩니다. 구성원이 바뀌면 그 성분군을 쓰는 규정의 새 버전이 생깁니다.

## `ingredient-classifications/<나라 코드>.json`

```json
{
  "ingredients": {
    "zolpidem": {
      "code": "P",
      "schedule": "P3",
      "basis": [
        {
          "sourceId": "jp-narcotics-act-rules",
          "locator": "별표 제1 第三種向精神薬 ゾルピデム"
        }
      ]
    },
    "paracetamol": {
      "code": "NOT_LISTED",
      "basis": [{ "sourceId": "ncd-controlled-list", "locator": "목록에 없음" }]
    }
  }
}
```

판정 전 **분류 단계**(classify)가 읽는 나라별 성분 분류 목록입니다. 판정 엔진은 품목의 성분마다 이 목록에서 분류 코드를 한 번 정하고, 판정 규칙은 그 결과를 입력으로 씁니다. 평가 순서는 classify → verdict → combine입니다.

- 키는 WHO INN이고, `code`는 일본 규제 목록 DB의 분류 코드 `N`(마약), `N_DEEMED`(마약으로 보는 물질), `P`(향정), `S`(각성제), `SRM`(각성제 원료), `C`(대마), `O`(아편), `DS`(지정약물)와 `NOT_LISTED`(목록을 검토해 어느 목록에도 들지 않음을 확인) 중 하나입니다. 한 성분이 분류 둘에 드는 경우(대마·마약)는 아직 표현하지 않습니다.
- `schedule`(`P1`~`P3`, DB의 향정 종별 코드)은 `P`에만 적고, `P`이면 반드시 적습니다.
- `basis`는 근거 목록(1건 이상)이고, `sourceId`는 원문 스냅샷이 있는 출처여야 합니다.
- 나라의 목록 파일이 있는데 품목의 성분이 거기 없으면 그 성분은 **분류 불가**이고, 그 품목은 판단 보류(`UNKNOWN`)입니다(금지 판정이 있으면 금지가 우선). 목록 파일이 없는 나라는 분류 단계를 적용하지 않습니다.
- 적재하면 정책 버전의 `classification_json`에 남아, 그 정책 버전으로 판정할 때 같은 분류가 재현됩니다.

## `ingredient-links/<나라 코드>.json`

식약처 원료코드(M코드)를 그 나라 규제 목록의 물질에 잇는 **연결표**입니다([ADR-0015](../../docs/adr/0015-mfds-ingredient-links.md)). 식약처 카탈로그의 성분(`catalog_entry_ingredient`)이 어느 목록 물질인지 찾는 데 씁니다. 파일은 규제 지식 DB(yakgwa_docs `db/jp_rules.sqlite`)에서 `node scripts/export-ingredient-links.mjs <jp_rules.sqlite>`로 만듭니다(DB는 읽기 전용으로만 엽니다).

```json
{
  "substances": {
    "174": {
      "listId": "narcotics_order_art1",
      "categories": ["N"],
      "scheduleCode": null,
      "namesJa": [
        "N-(1-フェネチル-4-ピペリジル)プロピオンアニリド及びその塩類",
        "フェンタニル"
      ],
      "namesEn": []
    }
  },
  "ingredients": {
    "M230151": {
      "nameKr": "펜타닐",
      "nameEn": "Fentanyl",
      "baseNameEn": "fentanyl",
      "nameEnMethod": "single_ingredient",
      "links": [
        {
          "substanceId": 174,
          "method": "base:kana_romaji_confirmed",
          "matchKey": "1.00",
          "interpretation": false
        },
        {
          "substanceId": 1018,
          "method": "base:chembl_inn",
          "matchKey": "fentanyl",
          "interpretation": false
        }
      ]
    }
  }
}
```

- `substances`의 키(`substanceId`)는 규제 지식 DB의 `substances.substance_id`와 같은 값이고, 일본어 이름(`namesJa`)을 함께 적습니다. 물질 1,207행을 옮기는 후속 작업이 같은 ID로 이어 붙입니다. `listId`가 `ncd_controlled_en`이면 NCD 영문 목록, 그 밖이면 일본 법령 목록(일본어 이름만 있음)입니다.
- `links[].method`는 연결 방법입니다: `base:en_name`(영문 기본명이 목록의 영문 이름과 정확히 같음), `base:chembl_inn`·`base:chembl_pref_name`(ChEMBL 후보의 INN·대표 이름과 정확히 같음), `base:kana_romaji_confirmed`(가타카나 이름을 로마자로 바꿔 비교하고, 같은 성분이 영문 경로로 같은 분류에 이미 이어진 경우만 받음. 일본 법령 목록을 직접 가리킴), `stereoisomer_<es|lev|dex|ar>:…`와 `base:stereoisomer_…`(광학 이성질체 접두사를 떼고 맞춤).
- 광학 이성질체로 이은 연결은 해석이라 `interpretation`이 `true`이고(방법과 어긋나면 적재가 실패합니다), 그 성분은 판단 보류 대상입니다. 에스케타민→케타민, 아모다피닐→모다피닐이 그 예입니다.
- **연결표에 없는 원료코드는 "제한 없음"이 아니라 판단 보류입니다.** 영문명을 확정하지 못한 성분(문서 DB 기준 1,669개)과 일본 목록에 이어지지 않은 성분이 모두 여기에 듭니다. 연결표는 이어진 성분만 담습니다(`resolveIngredientLink`).

## `jp-reference/<테이블 이름>.json`

일본 판정에 쓰는 참조 데이터(규제 지식 DB `yakgwa_docs`의 `jp_rules.sqlite`)를 정규화된 테이블 구조 그대로 옮긴 것입니다([ADR-0016](../../docs/adr/0016-jp-reference-data.md)). 파일 하나가 테이블 하나이고 내용은 `{ "rows": [ ... ] }`입니다. 열 이름과 키(`substance_id`, `basis_id`, `list_id`, `source_id`)는 DB 그대로라 성분 연결표(`ingredient-links`)와 후속 규칙이 같은 ID로 잇습니다.

| 파일                                                     | 행      | 기본 키                         | 내용                                                                                            |
| -------------------------------------------------------- | ------- | ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `sources`                                                | 82      | `source_id`                     | 출처(기관, 언어, 종류, URL). BE의 `sources/<출처 ID>.json`(규정 근거 출처)과 ID 체계가 다릅니다 |
| `source_files`                                           | 128     | `path`                          | 받은 파일의 sha256·크기·받은 시각. 원본 파일은 올리지 않습니다                                  |
| `legal_basis`                                            | 332     | `basis_id`                      | 근거 마스터(원문 인용, 위치, 등급, 번역, 검증 결과)                                             |
| `lists`                                                  | 15      | `list_id`                       | 목록 메타(제목, 근거, 여행자 예외, `registry_spec_json`)                                        |
| `substances`                                             | 1,207   | `substance_id`                  | 일본 규제 물질                                                                                  |
| `substance_names`                                        | 2,750   | `substance_id, lang, name_type` | 이름·별칭과 매칭 키 `name_key`                                                                  |
| `substance_categories`                                   | 1,208   | `substance_id, category_code`   | 분류(N 마약, P 향정, S 각성제, SRM 각성제 원료, C 대마, O 아편, DS 지정약물, N_DEEMED)          |
| `substance_medical_uses`, `designated_medical_use_codes` | 422, 12 |                                 | 지정약물 의료 용도와 범례                                                                       |
| `list_clauses`                                           | 3       | `clause_id`                     | 포괄 조항                                                                                       |
| `control_categories`, `psychotropic_schedules`           | 8, 3    | 코드                            | 분류 코드와 향정 종별 P1~P3                                                                     |
| `psychotropic_carry_limits_law`                          | 82      | `limit_id`                      | 향정 휴대 상한(법령). `substance_id`로 물질에 연결, 판정 기준                                   |
| `psychotropic_carry_limits_ncd`                          | 81      | `limit_id`                      | NCD 참고 상한                                                                                   |
| `no_quantity_items`                                      | 142     | `item_id`                       | 수량 무관 목록(성분 35, 제품 107)                                                               |

- **다시 만들기:** `python3 -I data-pipeline/jp_rules/cli.py export-reference --db <jp_rules.sqlite>`. 손으로 고치지 않고 DB를 고친 뒤 다시 내보냅니다. `--check`는 저장소의 JSON이 DB와 같은지만 봅니다. 이 폴더는 prettier가 다시 쓰지 않습니다(`.prettierignore`).
- 식약처 `mfds_*` 테이블과 규칙 본문(조건·예외·근거 연결, #461)은 넣지 않습니다. 설계·검수 기록은 아래 절에 있습니다.
- **적재:** 폴더가 있으면 38개 파일(참조 15 + 설계 기록 23)이 모두 있어야 합니다. 열이 맞지 않거나 기본 키가 겹치거나 외래 키가 끊기면 적재가 실패하고, `quote_verified`가 1이 아니거나 인용 필드(#450)가 형식에 맞지 않는 근거는 거부합니다. `ingredient-classifications/JP.json`의 분류 코드·종별은 `control_categories`·`psychotropic_schedules`에, `ingredient-links/JP.json`의 물질은 `substances`의 목록·분류·종별과 같아야 합니다.
- 적재하면 정책 버전이 가리키는 묶음(`jp_reference_set`) 아래 `jp_*` 테이블에 들어갑니다. 내용이 같으면 묶음을 다시 씁니다.
- patcher(`ai/checker/policy_source.py`의 `read_jp_reference`)는 이 폴더의 JSON만 읽습니다.

### 판정 설계·검수 기록 (#460)

엔진은 읽지 않고 patcher와 검수가 쓰는 기록입니다([ADR-0017](../../docs/adr/0017-jp-design-records.md)). `jp-reference/` 폴더에 같은 모양(`{ "rows": [ ... ] }`)으로 있고 같은 묶음으로 적재됩니다. JSON 문서 열(`*_json`)은 문자열이 아니라 JSON 값입니다.

| 파일                                                                            | 행            | 기본 키                                     | 내용                                                                          |
| ------------------------------------------------------------------------------- | ------------- | ------------------------------------------- | ----------------------------------------------------------------------------- |
| `canonical_logic_types`, `evaluation_stages`                                    | 14, 3         | `canonical_id`, `stage`                     | 표준 로직 유형(평가 단계, 엔진 지원, `engine_plan`)과 평가 단계               |
| `verdict_vocabulary`, `verdict_precedence`, `verdict_engine_mapping`            | 7, 6, 6       | `verdict`                                   | 결과값, 결합 우선순위, 결과값 → 엔진 판정 상태와 필요 절차(D20)               |
| `decisions`                                                                     | 29            | `decision_id`                               | 결정 D1~D29. `is_interpretation`이 1이면 원문에 명시가 없어 정책으로 정한 것  |
| `draft_rules` 외 `draft_*` 7개                                                  | 71 외         | `rule_id` 등                                | 초안 규칙 71개와 근거·예외·로직 유형·결정 연결(판정에는 쓰지 않고 보존)       |
| `curated_rules`, `curated_rule_decisions`                                       | 38, 76        | `rule_id`                                   | 확정 규칙 38개의 머리글(결과값, 검수 상태)과 규칙 ↔ 결정 연결                 |
| `curated_rule_merges`, `curated_dropped`                                        | 26, 9         | `(rule_id, draft_rule_id)`, `draft_rule_id` | 확정 규칙에 흡수된 초안, 삭제된 초안과 이유                                   |
| `curated_open_items`, `open_questions`, `data_requirements`, `table_provenance` | 9, 38, 42, 55 |                                             | 미결 9건(D29)과 미결 질문, 품목 데이터 요구사항, 테이블마다 출처·검증 상태    |
| `substance_chembl_candidates`                                                   | 1,794         | `candidate_id`                              | ChEMBL INN·ATC 후보. **모두 `verified = 0`(미검증)**이고 판정에 쓰지 않습니다 |

- **초안 71개는 확정 규칙 36·흡수 26·삭제 9 중 정확히 한 곳에만 있습니다.** 없거나 둘 이상이면 적재가 실패합니다(확정 규칙 38개 중 나머지 2개는 새 규칙).
- **해석에 기댄 결정(D1·D2·D3·D4·D6·D7·D8·D15)에 묶인 규칙**은 `interpretationBoundRules`(BE) · `interpretation_bound_rules`(`ai/checker/policy_source.py`) · `findInterpretationBoundRules`(MySQL)로 조회합니다. patcher는 이 규칙을 자동으로 고치지 않고 사람 확인으로 넘깁니다.
- **ChEMBL 후보는 CC BY-SA 3.0입니다.** 행마다 `chembl_id`와 릴리스(`chembl_release`, 내보낼 때 더한 유일한 열, 현재 `ChEMBL 37`)를 표기하고, `verified = 1`인 행은 적재가 거부합니다.
