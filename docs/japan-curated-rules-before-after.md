# 일본 규정 교체 전후 판정 비교 (#461)

일본 규정 19개 파일을 yakgwa_docs의 확정 규칙 세트(38건)를 옮긴 규정 44개(성분군 7개 포함)로 바꾼 뒤, 같은 입력의 판정이 어떻게 달라지는지 식약처 카탈로그 전체로 비교한 보고서다.

> **정책 버전을 발행하거나 활성화하지 않았다.** 확정 규칙의 판정을 독립적으로 확인하는 일본 골든 세트(#459)가 아직 없다. 이 변경은 정책 원본 JSON과 이 보고서만 낸다. `db:load:policies`로 정책 버전을 만들거나 활성화하는 일은 #459를 통과한 뒤에 한다.

## 1. 비교 방법

- 교체 전: `feat/jp-engine-integration`과 갈라진 시점(`ba72abb`)의 정책 원본. 교체 후: 이 작업 트리의 정책 원본. 두 쪽 모두 `parsePolicyFiles`와 `policyAssessmentBatch`(`policy-simulation.ts`)로 판정 정책을 만들고 판정은 판정 API와 같은 `assessSelection`이다.
- 카탈로그: `yakgwa_docs/normalized/mfds_*.csv` 4종을 `db:import:mfds`(#454)가 쓰는 `buildMfdsCatalog`로 읽는다. 품목 42677개(허가 상태 정상 35173개)다. 전체 CSV는 이 저장소에 넣지 않는다.
- 입력 만들기(`be/src/loaders/policy-release/policy-comparison.ts`):
  - 성분의 WHO INN은 `baseNameEn`을 소문자로 쓴다. 비어 있으면 INN이 없어 분류할 수 없는 성분이고, 그 품목은 판단 보류가 된다.
  - 일본 목적지 분류는 한국 전문의약품이면 `PRESCRIPTION_CATEGORY`, 아니면 `OTHER`다(D3).
  - 제형은 `dosageFormClass`(`unknown`이면 모름), 1일 최대 복용량은 `maxDailyUnits`, 제제 1단위 총중량은 질량 단위일 때만 `unitTotal`, 염 형태는 `saltSuffixEn`이다.
  - 반입 수량은 허가 1일 최대 복용량 × 일수다. 모르면 1일 1단위로 센다. 외용제(`topical`·`eye`·`patch`·`nasal`·`ear`)이면서 일반의약품이면 개수로 센다.
- 시나리오는 내가 고른 표준 시나리오다: 7일분(외용제 10개), 45일분(외용제 25개), 90일분(외용제 50개). 30일·60일 경계를 한쪽씩 넘나들도록 골랐고, 실제 이용자 분포가 아니다.
- 교체 전 정책은 본인 1일 복용량을 묻는 질문(`TRAVELER`)을 한다. 비교에서는 이 질문에 허가 1일 최대 복용량(모르면 1)으로 답해 질문 때문에 판단 보류가 되는 일을 없앴다. 그래서 교체 전에 "승인 필요"로 나온 품목 중에는 1일 복용량을 1단위로 가정한 것이 있다(아래 4절).
- 판정의 "같음"은 상태와 필요 절차 집합이 같은 것이다.

## 2. 집계

### 2.1 허가 상태가 정상인 품목

**7일분(외용제 10개)** (품목 35,173개)

| 판정        | 교체 전 | 교체 후 |   변화 |
| :---------- | :------ | :------ | -----: |
| 금지        | 0       | 22      |    +22 |
| 판단 보류   | 4,890   | 9,992   | +5,102 |
| 승인 필요   | 132     | 273     |   +141 |
| 제한 미발견 | 30,151  | 24,886  | -5,265 |

**45일분(외용제 25개)** (품목 35,173개)

| 판정        | 교체 전 | 교체 후 |   변화 |
| :---------- | :------ | :------ | -----: |
| 금지        | 0       | 22      |    +22 |
| 판단 보류   | 4,883   | 9,992   | +5,109 |
| 승인 필요   | 26,108  | 20,857  | -5,251 |
| 제한 미발견 | 4,182   | 4,302   |   +120 |

**90일분(외용제 50개)** (품목 35,173개)

| 판정        | 교체 전 | 교체 후 |   변화 |
| :---------- | :------ | :------ | -----: |
| 금지        | 0       | 22      |    +22 |
| 판단 보류   | 4,883   | 9,992   | +5,109 |
| 승인 필요   | 30,290  | 25,159  | -5,131 |
| 제한 미발견 | 0       | 0       |     +0 |

### 2.2 카탈로그 전체(취하·유효기간만료 포함)

**7일분(외용제 10개)** (품목 42,677개)

| 판정        | 교체 전 | 교체 후 |   변화 |
| :---------- | :------ | :------ | -----: |
| 금지        | 0       | 23      |    +23 |
| 판단 보류   | 6,081   | 12,071  | +5,990 |
| 승인 필요   | 156     | 318     |   +162 |
| 제한 미발견 | 36,440  | 30,265  | -6,175 |

**45일분(외용제 25개)** (품목 42,677개)

| 판정        | 교체 전 | 교체 후 |   변화 |
| :---------- | :------ | :------ | -----: |
| 금지        | 0       | 23      |    +23 |
| 판단 보류   | 6,071   | 12,071  | +6,000 |
| 승인 필요   | 31,319  | 25,129  | -6,190 |
| 제한 미발견 | 5,287   | 5,454   |   +167 |

**90일분(외용제 50개)** (품목 42,677개)

| 판정        | 교체 전 | 교체 후 |   변화 |
| :---------- | :------ | :------ | -----: |
| 금지        | 0       | 23      |    +23 |
| 판단 보류   | 6,071   | 12,071  | +6,000 |
| 승인 필요   | 36,606  | 30,583  | -6,023 |
| 제한 미발견 | 0       | 0       |     +0 |

### 2.3 필요 절차 분포 (정상 품목, 45일분)

| 필요 절차           | 교체 전 품목 수 | 교체 후 품목 수 |
| :------------------ | --------------: | --------------: |
| 의사 증명서         |               2 |             169 |
| 수입확인증          |          26,601 |          20,835 |
| 마약 휴대 수입 허가 |               0 |             179 |
| 각성제 원료 허가    |               0 |              32 |

### 2.4 판정이 바뀐 이동 (정상 품목, 45일분 상위 14건)

| 교체 전               | 교체 후                                    | 품목 수 | 바뀐 규정(상위)                                                                                            |
| :-------------------- | :----------------------------------------- | ------: | :--------------------------------------------------------------------------------------------------------- |
| 승인 필요(수입확인증) | 판단 보류                                  |   6,718 | `jp-days-supply-prescription` 6,718, `jp-psychotropic-one-month` 31, `jp-ingredient-link-interpretation` 1 |
| 판단 보류             | 승인 필요(수입확인증)                      |   1,478 | `jp-external-count-24` 1,478                                                                               |
| 판단 보류(수입확인증) | 판단 보류                                  |     365 | `jp-days-supply-prescription` 365, `jp-psychotropic-one-month` 1                                           |
| 승인 필요(수입확인증) | 승인 필요(의사 증명서, 수입확인증)         |     161 | `jp-psychotropic-one-month` 161, `jp-psychotropic-phendimetrazine` 24, `jp-psychotropic-diethylpropion` 9  |
| 승인 필요(수입확인증) | 승인 필요(마약 휴대 수입 허가)             |     160 | `jp-narcotics` 30                                                                                          |
| 판단 보류             | 제한 미발견                                |     128 | (교체 후 새로 걸린 기준 없음: 교체 전 기준이 사라지거나 해소됨)                                            |
| 승인 필요(수입확인증) | 판단 보류(수입확인증)                      |      40 | `jp-days-supply-prescription` 27, `jp-unapproved-ingredients` 27, `jp-ingredient-link-interpretation` 13   |
| 판단 보류             | 판단 보류(수입확인증)                      |      26 | `jp-external-count-24` 26                                                                                  |
| 승인 필요(수입확인증) | 금지                                       |      22 | `jp-days-supply-prescription` 22, `jp-designated-substances` 18, `jp-psychotropic-not-in-carry-table` 4    |
| 판단 보류(수입확인증) | 승인 필요(수입확인증, 마약 휴대 수입 허가) |      18 | `jp-codeine` 18                                                                                            |
| 판단 보류             | 승인 필요(각성제 원료 허가)                |      17 | `jp-ephedrine-pseudoephedrine` 17                                                                          |
| 판단 보류(수입확인증) | 승인 필요(수입확인증, 각성제 원료 허가)    |      12 | `jp-ephedrine-pseudoephedrine` 12                                                                          |
| 제한 미발견           | 판단 보류                                  |       8 | `jp-external-count-24` 8                                                                                   |
| 판단 보류(수입확인증) | 승인 필요(의사 증명서, 수입확인증)         |       3 | `jp-psychotropic-buprenorphine` 3, `jp-psychotropic-one-month` 3                                           |

45일분 정상 품목 35,173개 중 판정(상태 또는 필요 절차)이 달라진 품목은 9,163개다. 7일분과 90일분의 전체 이동표는 같은 스크립트가 JSON으로 내며 이 보고서에는 요약만 싣는다.

- 7일분(외용제 10개): 판정이 달라진 품목 8,666개 / 35,173개
- 90일분(외용제 50개): 판정이 달라진 품목 14,507개 / 35,173개

### 2.5 규정별 판정 (정상 품목, 45일분)

| 규정                                 | 교체 전 파일 | 교체 전 판정(품목 수)              | 교체 후 판정(품목 수)                       |
| :----------------------------------- | :----------- | :--------------------------------- | :------------------------------------------ |
| `jp-codeine`                         | 있음         | 판단 보류 42                       | 판단 보류 23, 승인 필요 19                  |
| `jp-days-supply-other`               | 있음         | 판단 보류 3,076, 제한 미발견 5,496 | 판단 보류 1,572, 제한 미발견 5,496          |
| `jp-days-supply-prescription`        | 있음         | 승인 필요 26,601                   | 판단 보류 7,136, 승인 필요 19,304           |
| `jp-designated-substances`           | 새 규정      | -                                  | 금지 18                                     |
| `jp-ephedrine-pseudoephedrine`       | 있음         | 판단 보류 393                      | 판단 보류 275, 승인 필요 30, 제한 미발견 88 |
| `jp-external-count-24`               | 새 규정      | -                                  | 판단 보류 143, 승인 필요 1,504              |
| `jp-ingredient-link-interpretation`  | 새 규정      | -                                  | 판단 보류 14                                |
| `jp-methylephedrine`                 | 있음         | 판단 보류 360                      | 판단 보류 279, 승인 필요 1, 제한 미발견 80  |
| `jp-narcotics`                       | 있음         | 승인 필요 130                      | 승인 필요 160                               |
| `jp-psychotropic-alprazolam`         | 있음         | 승인 필요 30                       | 승인 필요 30                                |
| `jp-psychotropic-bromazepam`         | 새 규정      | -                                  | 승인 필요 2                                 |
| `jp-psychotropic-buprenorphine`      | 새 규정      | -                                  | 승인 필요 6                                 |
| `jp-psychotropic-chlordiazepoxide`   | 새 규정      | -                                  | 승인 필요 2, 제한 미발견 1                  |
| `jp-psychotropic-clobazam`           | 새 규정      | -                                  | 승인 필요 4                                 |
| `jp-psychotropic-clonazepam`         | 새 규정      | -                                  | 승인 필요 3                                 |
| `jp-psychotropic-diazepam`           | 있음         | 승인 필요 7, 제한 미발견 1         | 승인 필요 7, 제한 미발견 1                  |
| `jp-psychotropic-diethylpropion`     | 새 규정      | -                                  | 승인 필요 9                                 |
| `jp-psychotropic-ethyl-loflazepate`  | 새 규정      | -                                  | 승인 필요 1                                 |
| `jp-psychotropic-etizolam`           | 새 규정      | -                                  | 승인 필요 3                                 |
| `jp-psychotropic-flunitrazepam`      | 새 규정      | -                                  | 제한 미발견 2                               |
| `jp-psychotropic-flurazepam`         | 새 규정      | -                                  | 제한 미발견 1                               |
| `jp-psychotropic-lorazepam`          | 있음         | 승인 필요 7                        | 승인 필요 7                                 |
| `jp-psychotropic-methylphenidate`    | 있음         | 승인 필요 14                       | 승인 필요 14                                |
| `jp-psychotropic-midazolam`          | 새 규정      | -                                  | 제한 미발견 13                              |
| `jp-psychotropic-modafinil`          | 있음         | 승인 필요 2                        | 승인 필요 2                                 |
| `jp-psychotropic-not-in-carry-table` | 새 규정      | -                                  | 금지 4                                      |
| `jp-psychotropic-one-month`          | 새 규정      | -                                  | 판단 보류 35, 승인 필요 169                 |
| `jp-psychotropic-pentazocine`        | 새 규정      | -                                  | 제한 미발견 2                               |
| `jp-psychotropic-pentobarbital`      | 새 규정      | -                                  | 제한 미발견 1                               |
| `jp-psychotropic-phendimetrazine`    | 새 규정      | -                                  | 승인 필요 24                                |
| `jp-psychotropic-phenobarbital`      | 새 규정      | -                                  | 승인 필요 3, 제한 미발견 4                  |
| `jp-psychotropic-phentermine`        | 있음         | 승인 필요 36, 제한 미발견 4        | 승인 필요 36, 제한 미발견 4                 |
| `jp-psychotropic-triazolam`          | 새 규정      | -                                  | 제한 미발견 4                               |
| `jp-psychotropic-zolpidem`           | 있음         | 승인 필요 16, 제한 미발견 2        | 승인 필요 16, 제한 미발견 2                 |
| `jp-psychotropics-review`            | 있음         | 판단 보류 8                        | -                                           |
| `jp-selegiline-lisdexamfetamine`     | 있음         | 승인 필요 1                        | 승인 필요 1                                 |
| `jp-unapproved-ingredients`          | 새 규정      | -                                  | 승인 필요 88                                |

## 3. 판정이 달라진 까닭

집계에서 큰 폭으로 움직인 항목은 아래 네 가지로 설명된다.

1. **허가 1일 최대 복용량을 모르는 처방약은 판단 보류가 된다.** 교체 전에는 본인 1일 복용량 질문에 1단위로 답하면 며칠분이 계산돼 45일분이 "승인 필요(수입확인증)"로 나왔다. 확정 규칙 `dosage-unconfirmable`(D5·D9)은 허가 1일 최대 복용량을 확정하지 못하면 판단 보류로 둔다. `jp-days-supply-prescription`이 `doseSource: APPROVED_MAX`만 쓰므로 `maxDaily`가 없으면 판단 보류다. 주사제(`injection` 5,190개)는 대부분 1일 최대량이 없어 여기에 든다. 이 항목이 "승인 필요 → 판단 보류" 이동의 대부분을 차지한다.
2. **마약·향정·각성제 원료가 든 품목은 정상 허가 절차로 판정이 바뀐다.** 마약 13개 성분(`jp-narcotics`)은 마약 휴대 수입 허가를, 에페드린류(10%)·메틸에페드린(10%)·노르에페드린류(50%)·페닐아세트산(10%)은 유리 염기 환산 함량 비율을 계산해 각성제 원료 허가를 요구한다. 지정약물(에토미데이트·아산화질소·틸레타민·카나비놀)과 향정 한도표에 없는 성분(레미마졸람 등)은 금지다. 코데인류는 1%(표시 염 질량 ÷ 정제 총중량)로 마약 휴대 수입 허가 필요 여부를 가른다.
3. **함량·총중량·염 형태가 빠진 카탈로그 품목은 함량 기준에서 판단 보류가 된다.** 교체 전 에페드린 기준은 `percentage`(함유 비율) 하나만 읽었다. 새 기준은 성분 함량·제제 총중량·염 형태로 유리 염기 비율을 계산하므로(D1) 셋 중 하나가 없으면 판단 보류다. 카탈로그의 성분 함량 칸이 빈 품목이 판단 보류로 남는다.
4. **외용제는 개수 기준(24개)이 맡고 며칠분 기준은 외용제를 뺀다.** 교체 전에는 외용제도 며칠분 기준에서 판단 보류였다. 교체 후에는 일반의약품 외용제를 개수로 센다(10개 이내 제한 미발견, 25개 이상 수입확인증). 전문의약품 외용제는 개수 기준에서 제외되고 처방약 30일 기준을 받는다.

그 밖의 변화:

- 수입확인증이 모든 며칠분 기준에 선언돼, 며칠분 초과로 "승인 필요"가 된 품목은 필요 절차에 수입확인증이 붙는다(교체 전에는 일부 규정만 선언).
- 처방약 며칠분 기준에서 마약·각성제 원료 허가 대상 성분은 뺀다(`excludedIngredients`). 허가가 있으면 수입확인증이 필요 없다(`controlled-permit-ic-exemption`).
- 향정신약 26개 성분은 성분별 한도표를 따로 갖는다(교체 전 7개). 한도 이하는 제한 미발견, 초과는 승인 필요(의사 증명서)다. 한도표에 없는 성분은 금지, 모르는 나라 분류는 판단 보류다.
- 향정 1개월 기준(`jp-psychotropic-one-month`)이 새로 있다. 향정 성분은 한도 이내여도 30일분을 넘으면 수입확인증이 필요하다.
- 해석 필요 연결(아르모다피닐·에스케타민·에스조피클론)은 `jp-ingredient-link-interpretation`으로 판단 보류다(ADR-0015).
- 일본 미승인 성분 10개(이소트레티노인 등)는 수량과 관계없이 수입확인증이 필요하다(`jp-unapproved-ingredients`).

## 4. 대표 사례 (정상 품목)

표의 교체 전·후는 "상태(필요 절차)"다. 이유는 교체 후 판정의 기준별 결과다. 수량은 시나리오 수량이다.

| 품목코드  | 품목명                                    | 성분                                                             | 수량      | 교체 전                            | 교체 후                            | 이유(교체 후)                                                                                                                                                                                                               |
| :-------- | :---------------------------------------- | :--------------------------------------------------------------- | :-------- | :--------------------------------- | :--------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 198000620 | 석전아산화질소                            | nitrous oxide 97.0용량백분율                                     | 45단위    | 승인 필요(수입확인증)              | 금지                               | `jp-days-supply-prescription` 허가 1일 최대 복용량을 확인하지 못했습니다.; `jp-designated-substances` 적용 기준에 따라 반입이 금지됩니다.                                                                                   |
| 202100162 | 바이파보주50밀리그램(레미마졸람베실산염)  | remimazolam 69.37mg                                              | 45바이알  | 승인 필요(수입확인증)              | 금지                               | `jp-days-supply-prescription` 허가 1일 최대 복용량을 확인하지 못했습니다.; `jp-psychotropic-not-in-carry-table` 적용 기준에 따라 반입이 금지됩니다.                                                                         |
| 197400559 | 대원염산페치딘주사액                      | pethidine 50mg                                                   | 270단위   | 승인 필요(수입확인증)              | 승인 필요(마약 휴대 수입 허가)     | `jp-narcotics` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.                                                                                                                                                      |
| 198401386 | 제일페티딘염산염주사액                    | pethidine 50mg                                                   | 270단위   | 승인 필요(수입확인증)              | 승인 필요(마약 휴대 수입 허가)     | `jp-narcotics` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.                                                                                                                                                      |
| 196900130 | 코푸시럽                                  | dihydrocodeine 50mg, methylephedrine 131mg, chlorpheniramine     | 45단위    | 판단 보류(수입확인증)              | 판단 보류                          | `jp-codeine` 함유 비율을 계산하지 못해 기준 1%와 비교할 수 없습니다. dihydrocodeine: 제제 1단위의 총중량을 확인하지 못했습니다.; `jp-days-supply-prescription` 허가 1일 최대 복용량을 확인하지 못했습니다.; `jp-methylephe… |
| 196900131 | 코데날액                                  | dihydrocodeine 50.0mg, methylephedrine 131.25mg, guaifenesin     | 45단위    | 판단 보류(수입확인증)              | 판단 보류                          | `jp-codeine` 함유 비율을 계산하지 못해 기준 1%와 비교할 수 없습니다. dihydrocodeine: 제제 1단위의 총중량을 확인하지 못했습니다.; `jp-days-supply-prescription` 허가 1일 최대 복용량을 확인하지 못했습니다.; `jp-methylephe… |
| 195700013 | 제일에페드린염산염주사액4%                | ephedrine 40mg                                                   | 90단위    | 판단 보류(수입확인증)              | 판단 보류(수입확인증)              | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-ephedrine-pseudoephedrine` 함유 비율을 계산하지 못해 기준 10%와 비교할 수 없습니다. ephedrine: 제제 1단위의 총중량을 확인하지 못했습니다… |
| 197000053 | 액티피드정                                | pseudoephedrine 60mg, triprolidine 2.5mg                         | 135정     | 판단 보류                          | 승인 필요(각성제 원료 허가)        | `jp-ephedrine-pseudoephedrine` pseudoephedrine 22.34%가 기준 10%를 넘습니다.                                                                                                                                                |
| 196900058 | 코푸시럽에스                              | dextromethorphan 75mg, methylephedrine 131.25mg, chlorphenir     | 45단위    | 판단 보류                          | 판단 보류                          | `jp-days-supply-other` 허가 1일 최대 복용량을 확인하지 못했습니다.; `jp-methylephedrine` 함유 비율을 계산하지 못해 기준 10%와 비교할 수 없습니다. methylephedrine: 제제 1단위의 총중량을 확인하지 못했습니다.               |
| 199602706 | 마오비정(셀레길린염산염)                  | selegiline 5.0mg                                                 | 90정      | 승인 필요(수입확인증)              | 승인 필요(각성제 원료 허가)        | `jp-selegiline-lisdexamfetamine` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.                                                                                                                                    |
| 200410861 | 졸피드정10밀리그램(졸피뎀타르타르산염)    | zolpidem 10mg                                                    | 45정      | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-one-month` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-zolpidem` 적용 기준에 따라 사전 승인…            |
| 198702202 | 알프람정0.5밀리그램(알프라졸람)           | alprazolam 0.5mg                                                 | 216정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-alprazolam` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45…             |
| 197700525 | 대원디아제팜정2밀리그램(수출명:디아잠정2  | diazepam 2.0mg                                                   | 900정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-diazepam` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45일분…           |
| 200308495 | 푸리민정37.5밀리그램(펜터민염산염)        | phentermine 37.5mg                                               | 45정      | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-one-month` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-phentermine` 적용 기준에 따라 사전…              |
| 199806846 | 푸링정(펜디메트라진타르타르산염)          | phendimetrazine 35mg                                             | 270정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-one-month` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-phendimetrazine` 적용 기준에 따…                 |
| 200410825 | 디피온정(디에틸프로피온염산염)            | diethylpropion 25mg                                              | 135정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-diethylpropion` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량…              |
| 200200234 | 프로비질정200밀리그램(모다피닐)           | modafinil 200.0mg                                                | 90정      | 승인 필요(의사 증명서, 수입확인증) | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-modafinil` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45일…            |
| 200410877 | 노스판패취5μg/h(부프레노르핀)             | buprenorphine 5mg                                                | 810매     | 판단 보류(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-buprenorphine` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은…             |
| 197000212 | 하나페노바르비탈정                        | phenobarbital 30mg                                               | 300.002정 | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45.1일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-one-month` 반입 수량은 45.1일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-phenobarbital` 적용 기준에…                  |
| 199603160 | 알소벤정200마이크로그램(미소프로스톨)     | misoprostol 200ug, misoprostol 200ug                             | 180정     | 승인 필요(수입확인증)              | 승인 필요(수입확인증)              | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-unapproved-ingredients` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.                                                           |
| 201702284 | 누비질정150밀리그램(아모다피닐)           | armodafinil 150.0mg                                              | 75.002정  | 승인 필요(수입확인증)              | 판단 보류(수입확인증)              | `jp-days-supply-prescription` 반입 수량은 45.1일분으로 기준 30일분을 넘습니다.; `jp-ingredient-link-interpretation` 자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.                                                    |
| 195900034 | 신신티눈고(살리실산반창고)(수출명:SIN     | salicylic acid 0.725g                                            | 25개      | 판단 보류                          | 승인 필요(수입확인증)              | `jp-external-count-24` 반입 수량은 25개로 기준 24개를 넘습니다.                                                                                                                                                             |
| 195900045 | 자모                                      | (INN 없음) 0.67g, ginseng 0.2g, (INN 없음) 0.17g, platycodon roo | 45단위    | 판단 보류                          | 판단 보류                          | `jp-days-supply-other` 허가 1일 최대 복용량을 확인하지 못했습니다.; `jp-external-count-24` 품목의 제형을 확인하지 못해 개수 상한 기준을 적용할 수 있는지 판단 보류합니다.                                                   |
| 195700020 | 활명수                                    | (INN 없음) 100.0mg, (INN 없음) 150.0mg, magnolia bark 50.0mg, me | 45단위    | 판단 보류                          | 판단 보류                          | `jp-days-supply-other` 허가 1일 최대 복용량을 확인하지 못했습니다.                                                                                                                                                          |
| 195700004 | 대한포도당주사액(10%)                     | glucose 10g                                                      | 45단위    | 승인 필요(수입확인증)              | 판단 보류                          | `jp-days-supply-prescription` 허가 1일 최대 복용량을 확인하지 못했습니다.                                                                                                                                                   |
| 199604962 | 명인브로마제팜정3밀리그램                 | bromazepam 3.0mg                                                 | 540정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-bromazepam` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45…             |
| 198100697 | 리버티정10밀리그램(클로르디아제폭시드염산 | chlordiazepoxide 10mg                                            | 450정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-chlordiazepoxide` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 …                |
| 198100698 | 센틸정10밀리그람(클로바잠)                | clobazam 10.0mg                                                  | 270정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-clobazam` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45일분…           |
| 200610884 | 리보트릴정(클로나제팜)                    | clonazepam 0.5mg                                                 | 540정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-clonazepam` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45…             |
| 199403293 | 빅손정1밀리그람(에틸로플라제페이트)       | ethyl loflazepate 1mg                                            | 135정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-ethyl-loflazepate` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입…                |
| 199002729 | 데파스정0.5밀리그람(에티졸람)             | etizolam 0.5mg                                                   | 270정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-etizolam` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45일분…           |
| 197900543 | 아티반정0.5밀리그람(로라제팜)             | lorazepam 0.5mg                                                  | 900정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-lorazepam` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45일…            |
| 198902796 | 페니드정5밀리그램(메틸페니데이트염산염)   | methylphenidate 5mg                                              | 540정     | 승인 필요(수입확인증)              | 승인 필요(의사 증명서, 수입확인증) | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-methylphenidate` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수…               |

위 33건은 교체 후 정책에서 제한 미발견이 아닌 기준마다 한두 건씩 고른 것이고, 집계 전체를 대표하지 않는다.

## 5. 기존 일본 데모 품목 7개

정책 원본의 데모 품목(`data/policies/medications/`)은 교체 전·후 각자의 품목 데이터로 판정한다. 슈다페드는 카탈로그 값(슈도에페드린염산염 60mg, 정제 총중량 235mg)을 채워 새 계산식이 맞는지 확인했다. 계산한 유리 염기 비율은 60mg × 0.8192 ÷ 235mg = 20.92%로 교체 전 `percentage`(20.92)와 같다.

### 197900575 슈다페드정(슈도에페드린염산염)

| 시나리오 | 수량 | 교체 전   | 교체 후                                 | 비교     | 이유(교체 후)                                                                                                                                            |
| :------- | :--- | :-------- | :-------------------------------------- | :------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7일분    | 28   | 승인 필요 | 승인 필요(각성제 원료 허가)             | **바뀜** | `jp-ephedrine-pseudoephedrine` pseudoephedrine 20.92%가 기준 10%를 넘습니다.                                                                             |
| 45일분   | 180  | 승인 필요 | 승인 필요(수입확인증, 각성제 원료 허가) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-ephedrine-pseudoephedrine` pseudoephedrine 20.92%가 기준 10%를 넘습니다. |
| 90일분   | 360  | 승인 필요 | 승인 필요(수입확인증, 각성제 원료 허가) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 90일분으로 기준 30일분을 넘습니다.; `jp-ephedrine-pseudoephedrine` pseudoephedrine 20.92%가 기준 10%를 넘습니다. |

- 근거 `jp-days-supply-unreviewed`: jp-pmd-act-rules · 제218조의2의4 제1항 표(毒薬、劇薬及び処方箋医薬品: 用法及び用量からみて一月間の使用数量) · 목적지 분류를
- 근거 `jp-ephedrine-pseudoephedrine`: jp-stimulants-act · 覚醒剤取締法 別表第一号 · 확정 규칙 jp-stimulants_cannabis-ephedr · 등급 law · 인용 "一 一―フエニル―二―メチルアミノプロパノール―一、その塩類及びこれらのいずれかを含有する物。ただし、一―フエニル―二―…"

### 200200234 프로비질정200밀리그램(모다피닐)

| 시나리오 | 수량 | 교체 전                            | 교체 후                            | 비교 | 이유(교체 후)                                                                                                                                                                                                                                 |
| :------- | :--- | :--------------------------------- | :--------------------------------- | :--- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7일분    | 7    | 제한 미발견                        | 제한 미발견                        | 같음 | 적용한 기준이 모두 제한 미발견                                                                                                                                                                                                                |
| 45일분   | 45   | 승인 필요(의사 증명서, 수입확인증) | 승인 필요(의사 증명서, 수입확인증) | 같음 | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-modafinil` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45일분으로 기준 30일분을 넘습니다. |
| 90일분   | 90   | 승인 필요(의사 증명서, 수입확인증) | 승인 필요(의사 증명서, 수입확인증) | 같음 | `jp-days-supply-prescription` 반입 수량은 90일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-modafinil` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 90일분으로 기준 30일분을 넘습니다. |

- 근거 `jp-days-supply-prescription`: jp-pmd-act-rules · 施行規則 第二百十八条の二の四第一項の表 第二行 · 확정 규칙 jp-pmd_personal_i · 등급 ministerial_ordinance · 인용 "毒薬、劇薬及び処方箋医薬品 用法及び用量からみて一月間の使用数量…"
- 근거 `jp-psychotropic-modafinil`: jp-narcotics-act · 第五十条の八 · 확정 규칙 jp-narcotics_psychotropics-psychotr · 등급 law · 인용 "次に掲げる者でなければ、向精神薬を輸入してはならない。
  一 向精神薬輸入業者
  二 本邦に入国する者のうち、自己の疾病の治…"
- 근거 `jp-psychotropic-one-month`: jp-pmd-act-rules · 施行規則 第二百十八条の二の四第一項の表 第二行 · 확정 규칙 jp-narcotics_psyc · 등급 ministerial_ordinance · 인용 "毒薬、劇薬及び処方箋医薬品 用法及び用量からみて一月間の使用数量…"

### 201104024 모다닐정200밀리그램(모다피닐)

| 시나리오 | 수량 | 교체 전                            | 교체 후                            | 비교 | 이유(교체 후)                                                                                                                                                                                                                                 |
| :------- | :--- | :--------------------------------- | :--------------------------------- | :--- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7일분    | 7    | 제한 미발견                        | 제한 미발견                        | 같음 | 적용한 기준이 모두 제한 미발견                                                                                                                                                                                                                |
| 45일분   | 45   | 승인 필요(의사 증명서, 수입확인증) | 승인 필요(의사 증명서, 수입확인증) | 같음 | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-modafinil` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 45일분으로 기준 30일분을 넘습니다. |
| 90일분   | 90   | 승인 필요(의사 증명서, 수입확인증) | 승인 필요(의사 증명서, 수입확인증) | 같음 | `jp-days-supply-prescription` 반입 수량은 90일분으로 기준 30일분을 넘습니다.; `jp-psychotropic-modafinil` 적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.; `jp-psychotropic-one-month` 반입 수량은 90일분으로 기준 30일분을 넘습니다. |

- 근거 `jp-days-supply-prescription`: jp-pmd-act-rules · 施行規則 第二百十八条の二の四第一項の表 第二行 · 확정 규칙 jp-pmd_personal_i · 등급 ministerial_ordinance · 인용 "毒薬、劇薬及び処方箋医薬品 用法及び用量からみて一月間の使用数量…"
- 근거 `jp-psychotropic-modafinil`: jp-narcotics-act · 第五十条の八 · 확정 규칙 jp-narcotics_psychotropics-psychotr · 등급 law · 인용 "次に掲げる者でなければ、向精神薬を輸入してはならない。
  一 向精神薬輸入業者
  二 本邦に入国する者のうち、自己の疾病の治…"
- 근거 `jp-psychotropic-one-month`: jp-pmd-act-rules · 施行規則 第二百十八条の二の四第一項の表 第二行 · 확정 규칙 jp-narcotics_psyc · 등급 ministerial_ordinance · 인용 "毒薬、劇薬及び処方箋医薬品 用法及び用量からみて一月間の使用数量…"

### 202106092 타이레놀정500밀리그람(아세트아미노펜)

| 시나리오 | 수량 | 교체 전               | 교체 후               | 비교 | 이유(교체 후)                                                                |
| :------- | :--- | :-------------------- | :-------------------- | :--- | :--------------------------------------------------------------------------- |
| 7일분    | 56   | 제한 미발견           | 제한 미발견           | 같음 | 적용한 기준이 모두 제한 미발견                                               |
| 45일분   | 360  | 승인 필요(수입확인증) | 승인 필요(수입확인증) | 같음 | `jp-days-supply-prescription` 반입 수량은 45일분으로 기준 30일분을 넘습니다. |
| 90일분   | 720  | 승인 필요(수입확인증) | 승인 필요(수입확인증) | 같음 | `jp-days-supply-prescription` 반입 수량은 90일분으로 기준 30일분을 넘습니다. |

- 근거 `jp-days-supply-prescription`: jp-pmd-act-rules · 施行規則 第二百十八条の二の四第一項の表 第二行 · 확정 규칙 jp-pmd_personal_i · 등급 ministerial_ordinance · 인용 "毒薬、劇薬及び処方箋医薬品 用法及び用量からみて一月間の使用数量…"

### 202106954 타이레놀콜드-에스정

| 시나리오 | 수량 | 교체 전     | 교체 후               | 비교     | 이유(교체 후)                                                                                                                                                                                                                   |
| :------- | :--- | :---------- | :-------------------- | :------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 7일분    | 21   | 제한 미발견 | 판단 보류             | **바뀜** | `jp-ephedrine-pseudoephedrine` 함유 비율을 계산하지 못해 기준 10%와 비교할 수 없습니다. pseudoephedrine: 제제 1단위의 총중량을 확인하지 못했습니다.                                                                             |
| 45일분   | 135  | 승인 필요   | 판단 보류(수입확인증) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 45일분으로 기준 30일분을 넘습니다.; `jp-ephedrine-pseudoephedrine` 함유 비율을 계산하지 못해 기준 10%와 비교할 수 없습니다. pseudoephedrine: 제제 1단위의 총중량을 확인하지 못했습니다. |
| 90일분   | 270  | 승인 필요   | 판단 보류(수입확인증) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 90일분으로 기준 30일분을 넘습니다.; `jp-ephedrine-pseudoephedrine` 함유 비율을 계산하지 못해 기준 10%와 비교할 수 없습니다. pseudoephedrine: 제제 1단위의 총중량을 확인하지 못했습니다. |

- 근거 `jp-days-supply-unreviewed`: jp-pmd-act-rules · 제218조의2의4 제1항 표(毒薬、劇薬及び処方箋医薬品: 用法及び用量からみて一月間の使用数量) · 목적지 분류를
- 근거 `jp-ephedrine-pseudoephedrine`: jp-stimulants-act · 覚醒剤取締法 別表第一号 · 확정 규칙 jp-stimulants_cannabis-ephedr · 등급 law · 인용 "一 一―フエニル―二―メチルアミノプロパノール―一、その塩類及びこれらのいずれかを含有する物。ただし、一―フエニル―二―…"

### 202200407 타이레놀8시간이알서방정(아세트아미노펜)

| 시나리오 | 수량 | 교체 전     | 교체 후               | 비교     | 이유(교체 후)                                                              |
| :------- | :--- | :---------- | :-------------------- | :------- | :------------------------------------------------------------------------- |
| 7일분    | 42   | 제한 미발견 | 제한 미발견           | 같음     | 적용한 기준이 모두 제한 미발견                                             |
| 45일분   | 270  | 승인 필요   | 승인 필요(수입확인증) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 45일분으로 기준 30일분을 넘습니다. |
| 90일분   | 540  | 승인 필요   | 승인 필요(수입확인증) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 90일분으로 기준 30일분을 넘습니다. |

- 근거 `jp-days-supply-unreviewed`: jp-pmd-act-rules · 제218조의2의4 제1항 표(毒薬、劇薬及び処方箋医薬品: 用法及び用量からみて一月間の使用数量) · 목적지 분류를

### 202400730 이브400원큐에스연질캡슐(이부프로펜)

| 시나리오 | 수량 | 교체 전     | 교체 후               | 비교     | 이유(교체 후)                                                              |
| :------- | :--- | :---------- | :-------------------- | :------- | :------------------------------------------------------------------------- |
| 7일분    | 7    | 제한 미발견 | 제한 미발견           | 같음     | 적용한 기준이 모두 제한 미발견                                             |
| 45일분   | 45   | 승인 필요   | 승인 필요(수입확인증) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 45일분으로 기준 30일분을 넘습니다. |
| 90일분   | 90   | 승인 필요   | 승인 필요(수입확인증) | **바뀜** | `jp-days-supply-unreviewed` 반입 수량은 90일분으로 기준 30일분을 넘습니다. |

- 근거 `jp-days-supply-unreviewed`: jp-pmd-act-rules · 제218조의2의4 제1항 표(毒薬、劇薬及び処方箋医薬品: 用法及び用量からみて一月間の使用数量) · 목적지 분류를

데모 품목의 변화 요약:

- 슈다페드(197900575): 상태는 같다. 승인 필요에 필요 절차가 붙는다. `jp-ephedrine-pseudoephedrine`이 각성제 원료 허가를, 45일 이상이면 `jp-days-supply-unreviewed`가 수입확인증을 선언한다.
- 프로비질·모다닐(모다피닐): 상태는 같고 `jp-psychotropic-one-month`이 같은 수입확인증을 한 번 더 선언해(필요 절차는 합친다) 근거만 늘었다. 7일분은 제한 미발견이다. 교체 전의 "30일 경계에서 판단 보류"(`reviewAtMaximumForIngredients`)와 본인 복용량 질문은 없어졌다.
- 타이레놀500(202106092): 같다. 처방 범주로 들어가 있어 `jp-days-supply-prescription`이 판정한다.
- 타이레놀콜드-에스(202106954): **바뀜**. 교체 전은 `percentage` 5.2%로 제한 미발견이었다. 교체 후는 슈도에페드린 함량이 비어 있어 `jp-ephedrine-pseudoephedrine`이 판단 보류다. 카탈로그에도 이 품목의 성분 함량 칸이 비어 있어 정책 데이터에 값을 채울 수 없었다(함량을 임의로 만들지 않았다).
- 타이레놀ER·이브400: 상태는 같고 며칠분 초과의 승인 필요에 수입확인증이 필요 절차로 붙는다(`jp-days-supply-unreviewed`가 선언).

## 6. 확정 규칙 38건의 옮김

확정 규칙 세트는 출시 30건, 주사제 이연(D21) 4건, 범위 밖(D11) 4건이다. 이슈 본문의 "34건"은 출시와 이연을 합친 수다.

| 확정 규칙                                                             | 처리                 | 엔진 규칙 유형                                           | BE 규정                                               | 비고                                                                                                           |
| :-------------------------------------------------------------------- | :------------------- | :------------------------------------------------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| `narcotics_psychotropics-heroin-prohibited`                           | 옮김                 | prohibited                                               | `jp-prohibited`                                       |                                                                                                                |
| `narcotics_psychotropics-opium-powder-prohibited`                     | 옮김                 | prohibited                                               | `jp-prohibited`                                       |                                                                                                                |
| `jp-customs-opium-defer`                                              | 엔진이 표현하지 못함 | -                                                        | -                                                     | 품목 분류(아편 제제)를 입력으로 받지 않는다. 아편(opium)은 `jp-prohibited`의 성분으로만 막는다                 |
| `stimulants_cannabis-amphetamine-methamphetamine-ban`                 | 옮김                 | prohibited                                               | `jp-prohibited`                                       |                                                                                                                |
| `pmd_personal_import-designated-substance`                            | 옮김                 | prohibited                                               | `jp-designated-substances`                            | 출처 `jp-designated-substances-ordinance` 추가                                                                 |
| `narcotics_psychotropics-psychotropic-not-in-carry-table`             | 옮김                 | prohibited                                               | `jp-psychotropic-not-in-carry-table`                  |                                                                                                                |
| `customs-cites-animal-ingredients`                                    | 엔진이 표현하지 못함 | -                                                        | -                                                     | INN이 없는 생약·동물 성분이라 분류 단계에서 판단 보류(UNCLASSIFIABLE)가 된다. 사향 50개·웅담 2개 품목이 걸린다 |
| `stimulants_cannabis-cannabis-seed`                                   | 판단 보류            | -                                                        | 분류 불가(INN 없음)                                   | 대마 종자는 INN이 없어 판단 보류로 남는다. 미결 항목                                                           |
| `narcotics_psychotropics-narcotic-classification`                     | 옮김                 | 분류 목록 + approval_required                            | `ingredient-classifications/JP.json` + `jp-narcotics` | 연결표(#456)의 N 성분을 분류 목록에 넣음                                                                       |
| `narcotics_psychotropics-home-narcotic-codeine-exception`             | 옮김                 | concentration_limit(LABELED_SALT)                        | `jp-codeine`                                          | 1% 이하는 제한 미발견                                                                                          |
| `narcotics_psychotropics-thc-residual-limit-exception`                | 판단 보류            | requires_review                                          | `jp-cannabinoid-review`                               | THC 제형 분류가 미결(드로나비놀·나비시몰스)                                                                    |
| `stimulants_cannabis-ephedrine-pseudoephedrine-10pct`                 | 옮김                 | concentration_limit(FREE_BASE)                           | `jp-ephedrine-pseudoephedrine`                        | 염산염 0.8192, 황산염 0.7712                                                                                   |
| `stimulants_cannabis-methylephedrine-10pct`                           | 옮김                 | concentration_limit(FREE_BASE)                           | `jp-methylephedrine`                                  | 말레산염 0.607은 이 작업이 분자량으로 계산한 값(docs에 없음)                                                   |
| `stimulants_cannabis-norephedrine-ppa-50pct`                          | 옮김                 | concentration_limit(FREE_BASE)                           | `jp-norephedrine`                                     | 페닐프로판올아민 포함                                                                                          |
| `stimulants_cannabis-phenylacetic-acid-10pct`                         | 옮김                 | concentration_limit(FREE_BASE)                           | `jp-phenylacetic-acid`                                |                                                                                                                |
| `narcotics_psychotropics-ergot-precursor-exemption`                   | 엔진이 표현하지 못함 | -                                                        | -                                                     | 초과 시 신고(届出)처럼 판단 보류를 내는 함량 기준이 없다(concentration onExceed에 UNKNOWN 없음)                |
| `narcotics_psychotropics-narcotic-mail-or-proxy-prohibited`           | 엔진이 표현하지 못함 | -                                                        | -                                                     | 휴대 방식 입력이 없다. 서비스가 직접 휴대하는 여행자만 다루므로 전제로 둠                                      |
| `narcotics_psychotropics-medical-narcotic-carry-permit`               | 옮김                 | approval_required(NARCOTICS_IMPORT_PERMIT)               | `jp-narcotics`                                        | 13개 성분                                                                                                      |
| `stimulants_cannabis-srm-no-concentration-exclusion`                  | 옮김                 | approval_required(STIMULANT_RAW_MATERIALS_IMPORT_PERMIT) | `jp-selegiline-lisdexamfetamine`                      |                                                                                                                |
| `narcotics_psychotropics-psychotropic-within-table-amount`            | 옮김                 | quantity_limit ×26                                       | `jp-psychotropic-<INN>` 26개                          | 염 질량만 비교(D1의 염·염기 이중 평가는 미지원)                                                                |
| `narcotics_psychotropics-psychotropic-injectable-documents`           | 이연(D21)            | -                                                        | -                                                     | 주사제                                                                                                         |
| `narcotics_psychotropics-psychotropic-injectable-import-confirmation` | 이연(D21)            | -                                                        | -                                                     | 주사제                                                                                                         |
| `narcotics_psychotropics-psychotropic-one-month-import-confirmation`  | 옮김                 | days_supply_limit(IC)                                    | `jp-psychotropic-one-month`                           | 향정 30일분                                                                                                    |
| `pmd_personal_import-rx-poison-1month`                                | 옮김                 | days_supply_limit(APPROVED_MAX, IC)                      | `jp-days-supply-prescription`                         | 허가 전용 성분 제외                                                                                            |
| `pmd_personal_import-other-2month`                                    | 옮김                 | days_supply_limit(APPROVED_MAX, IC)                      | `jp-days-supply-other`                                | 외용제·허가 전용 성분 제외                                                                                     |
| `pmd_personal_import-external-24`                                     | 옮김                 | count_limit                                              | `jp-external-count-24`                                | 전문의약품 제외                                                                                                |
| `pmd_personal_import-quasi-drug`                                      | 엔진이 표현하지 못함 | -                                                        | -                                                     | 의약외품을 가르는 입력이 없다                                                                                  |
| `pmd_personal_import-minoxidil`                                       | 엔진이 표현하지 못함 | -                                                        | -                                                     | 함량 구간별 분기와 다른 기준의 덮어쓰기를 표현하지 못한다                                                      |
| `pmd_personal_import-self-injection`                                  | 이연(D21)            | -                                                        | -                                                     | 주사제                                                                                                         |
| `pmd_personal_import-non-self-injection-review`                       | 이연(D21)            | -                                                        | -                                                     | 주사제                                                                                                         |
| `pmd_personal_import-dosage-unconfirmable`                            | 옮김                 | (days_supply_limit의 APPROVED_MAX)                       | `jp-days-supply-prescription`                         | 1일 최대량이 없으면 판단 보류가 되는 것이 곧 이 규칙                                                           |
| `pmd_personal_import-brain-function-list`                             | 옮김                 | (days_supply_limit)                                      | `jp-days-supply-other`                                | 별도 규정 없이 일반 기준이 같은 결과                                                                           |
| `pmd_personal_import-serious-harm-list`                               | 옮김                 | approval_required(IC)                                    | `jp-unapproved-ingredients`                           | 10개 성분                                                                                                      |
| `pmd_personal_import-controlled-permit-ic-exemption`                  | 일부 옮김            | days_supply_limit.excludedIngredients                    | `jp-days-supply-*`                                    | 허가 전용 성분만 제외. 억제 규칙 자체는 엔진에 없다                                                            |
| `stimulants_cannabis-cannabis-plant-form-ban`                         | 범위 밖(D11)         | -                                                        | -                                                     |                                                                                                                |
| `stimulants_cannabis-other-thc-narcotics-any-content`                 | 범위 밖(D11)         | -                                                        | -                                                     |                                                                                                                |
| `stimulants_cannabis-srm-non-medicine`                                | 범위 밖(D11)         | -                                                        | -                                                     |                                                                                                                |
| `pmd_personal_import-nicotine-ecig`                                   | 범위 밖(D11)         | -                                                        | -                                                     |                                                                                                                |

이 외에 확정 세트에 없는 규정 두 개가 있다: `jp-days-supply-unreviewed`(목적지 분류가 없는 품목의 안전한 기본 기준, 교체 전부터 있던 것을 유지)와 `jp-ingredient-link-interpretation`(연결표의 해석 필요 연결을 판단 보류로 둠, ADR-0015).

## 7. 한계와 남은 일

- **발행·활성화 보류**: #459(일본 골든 세트)가 없어 정책 버전을 만들지 않았다.
- **인용문 대조**: 법령 출처(e-Gov)의 원문 스냅샷은 로컬에 없어 `db:load:policies`의 인용 대조를 돌려 보지 못했다. 스냅샷이 있는 출처에서만 통과를 확인할 수 있다. 새로 더한 `jp-designated-substances-ordinance`는 스냅샷 해시만 있는 출처라 근거에 인용문을 두지 않았다.
- **표준 시나리오는 가정**이다. 실제 이용자의 반입 수량 분포와 다르다.
- **주사제**(D21 이연)는 일반 기준(1일 최대량 없음 → 판단 보류)으로만 걸린다.
- 정책 데이터의 데모 품목은 7개뿐이라 카탈로그에서 함량이 빈 품목(타이레놀콜드-에스)을 채우지 못했다.
- 카탈로그의 영문명을 정하지 못한 성분(INN 없음)이 든 품목은 모두 판단 보류다(약 1,669개 성분, docs 기준).

## 8. 다시 만들기

```sh
cd be
pnpm tsx src/loaders/compare-jp-policy.ts --catalog <yakgwa_docs/normalized> --baseline ba72abb --json /tmp/compare.json
```

집계 JSON은 시나리오별 판정 분포, 이동 표(대표 사례 포함), 규정별 판정 수, 데모 품목 판정을 낸다. 이 보고서의 표는 그 JSON에서 만들었다.
