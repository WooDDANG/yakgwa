# 의약품 데이터 구조

국가별 정리 결과의 기본 구조는 **의약품 목록 → 의약품별 주성분 → 주성분 목록**이다.

이 자료는 의약품 참고 데이터이며 서비스 판단에 사용하는 승인된 정책 원본이 아니다.

```text
medications_basic.csv
  ├─ item_seq → medication_details.csv, pill_identification.csv
  └─ item_seq → medication_ingredients.csv
                   └─ material_code → ingredients.csv
```

한 의약품에 성분이나 낱알 정보가 여러 행일 수 있다. 한국과 일본의 `item_seq`, `material_code`는 서로 다른 체계이므로 국가를 구분해서 사용한다.

이번 업로드에는 한국 결과를 `korea/` 바로 아래에 둔다. 일본 결과는 KEGG 유래 데이터의 공개 재배포 권한을 확인할 때까지 로컬에만 보관하며 업로드에 포함하지 않는다. 한국 `medication_details.csv`는 파일 크기 때문에 업로드에서 제외했으며, 원본 로컬 파일은 유지한다.

대용량 원본 입력 데이터도 용량 문제로 이번 업로드 묶음에 포함하지 않았다. 특히 한국 허가 상세 원본 CSV는 약 2.28 GB다. 원본 파일은 로컬 데이터 폴더에 보존되어 있다.

## 한국

정리 결과는 [`korea`](./korea/)에 있다. 출처는 식약처 원본 CSV 5종이며, 정확한 파일명과 행 수·해시값은 [`sources.json`](./korea/sources.json)에 기록되어 있다.

관련 공공데이터: [의약품 제품 허가정보·주성분](https://www.data.go.kr/data/15095677/openapi.do), [의약품 낱알식별 정보](https://www.data.go.kr/data/15057639/openapi.do), [의약품개요정보(e약은요)](https://www.data.go.kr/data/15075057/openapi.do).

### 1. `medications_basic.csv` — 의약품 기본 목록

- `item_seq`: 식약처 품목기준코드. 다른 의약품 관련 파일의 연결 키.
- `name_kr`: 한글 제품명.
- `name_en`: 영문 제품명.
- `manufacturer_kr`: 한글 업체명.
- `manufacturer_en`: 영문 업체명.
- `manufacturer_code`: 업체코드.
- `business_number`: 사업자번호.
- `permit_date`: 허가일.
- `permit_kind`: 허가 종류.
- `permit_status`: 허가 상태.
- `cancel_date`: 취소일.
- `prescription_class`: 전문·일반 의약품 구분.
- `industry`: 업종.
- `product_type`: 제품 분류.
- `narcotic_kind_code`: 국내 마약류 종류 코드.
- `rare_drug_yn`: 희귀의약품 여부.
- `atc_code`: 제품 단위 ATC 코드.
- `barcode_raw`: 표준코드 원문. 여러 코드가 들어갈 수 있다.
- `insurance_code_raw`: 보험코드 원문. 여러 코드가 들어갈 수 있다.
- `product_image_url`: 제품 이미지 주소.
- `easy_image_url`: e약은요 이미지 주소.
- `has_ingredient_source`: 주성분 원본 존재 여부(`Y`/`N`).
- `has_incomplete_ingredient_rows`: 주성분 원본 행의 주요 값 누락 여부(`Y`/`N`).
- `pill_image_url`: 대표 낱알 이미지 주소.
- `has_unresolved_ingredient_issues`: 상세정보 보완 후 미해결 문제 여부(`Y`/`N`).

**출처:** 허가정보, 허가 상세정보, e약은요, 낱알식별, 주성분 원본. `pill_image_url`은 가장 최근 등록된 낱알 이미지다.

### 2. `medication_details.csv` — 의약품 상세정보

- `item_seq`: 기본 목록과 연결하는 품목기준코드.
- `appearance`: 성상.
- `storage_method`: 저장방법.
- `shelf_life`: 사용기한.
- `package_unit`: 포장단위.
- `total_content`: 제품 총량 원문.
- `material_description`: 원료 구성 원문.
- `main_ingredients_raw`: 한글 주성분 목록 원문.
- `main_ingredients_en_raw`: 영문 주성분 목록 원문.
- `other_ingredients_raw`: 기타 성분 목록 원문.
- `efficacy`: e약은요 효능.
- `usage`: e약은요 사용법.
- `warning`: e약은요 경고.
- `precautions`: e약은요 주의사항.
- `interactions`: e약은요 상호작용.
- `adverse_reactions`: e약은요 부작용.
- `easy_storage`: e약은요 보관법.
- `easy_open_date`: e약은요 공개일.
- `easy_update_date`: e약은요 수정일.
- `efficacy_document_url`: 허가 효능 문서 주소.
- `usage_document_url`: 허가 용법 문서 주소.
- `precautions_document_url`: 허가 주의사항 문서 주소.
- `insert_file_url`: 허가 첨부파일 주소.
- `detail_change_date`: 허가 상세 변경일.
- `permit_efficacy`: 허가 상세 문서에서 추출한 효능.
- `permit_usage`: 허가 상세 문서에서 추출한 용법.

**출처:** 주로 허가 상세정보와 e약은요. 영문 주성분 목록은 제품 전체의 원문이지 개별 성분의 검증된 영문명이나 INN이 아니다. 문서의 표·서식은 원문에서 확인한다.

### 3. `medication_ingredients.csv` — 의약품별 주성분과 분량

- `item_seq`: 의약품 ID. `medications_basic.csv`와 연결.
- `material_code`: 식약처 원료코드. `ingredients.csv`와 연결.
- `material_sequence`: 원본 성분 순번.
- `total_amount_sequence`: 원본 총량 순번.
- `quantity`: 분량 원문.
- `unit`: 단위 원문.
- `content_description`: 성분정보 원문.
- `quantity_source`: 분량 출처.
- `unit_source`: 단위 출처.
- `quantity_basis`: 허가 상세에서 보완한 값의 원본 총량 기준.

**출처:** `의약품_제품_주성분_2026_12_01_18.csv`, 누락값 보완에는 `의약품_제품_허가_상세정보_2026_12_01_17.csv` 사용. 같은 성분이라도 총량 순번이 다른 행을 합치거나 분량을 더하지 않는다. 분량·단위는 원문 문자열이며 총량과의 관계 및 단위·염 환산은 별도 검증이 필요하다.

### 4. `ingredients.csv` — 주성분 목록

- `material_code`: 식약처 원료코드.
- `name_kr`: 한글 원료명.

**출처:** 의약품 제품 주성분 원본. 서로 다른 원료코드나 염을 이름만으로 병합하지 않았다.

### 5. `pill_identification.csv` — 낱알 식별 정보

**출처:** 의약품 낱알식별 원본. 한 제품에 여러 행이 있을 수 있다.

- `item_seq`: 의약품 ID. 기본 목록과 연결.
- `image_url`: 낱알 이미지 주소.
- `image_registered_at`: 이미지 등록일.
- `appearance`: 성상.
- `imprint_front`: 앞면 각인.
- `imprint_back`: 뒷면 각인.
- `shape`: 모양.
- `color_front`: 앞면 색상.
- `color_back`: 뒷면 색상.
- `line_front`: 앞면 분할선.
- `line_back`: 뒷면 분할선.
- `length_long`: 장축.
- `length_short`: 단축.
- `thickness`: 두께.
- `formulation`: 제형.
- `classification_code`: 분류번호.
- `classification_name`: 분류명.
- `mark_front`: 앞면 마크.
- `mark_back`: 뒷면 마크.
- `mark_front_image_url`: 앞면 마크 이미지 주소.
- `mark_back_image_url`: 뒷면 마크 이미지 주소.
- `standard_codes_raw`: 표준코드 원문.
- `change_date`: 변경일.

### 6. `ingredient_issues.csv` — 성분 검토 목록

**출처:** 주성분 원본과 허가 상세정보. 원본 미매칭이나 값 누락 및 보완 후 검토 결과를 기록한다.

- `item_seq`: 의약품 ID. 기본 목록과 연결.
- `name_kr`: 제품명.
- `manufacturer_kr`: 업체명.
- `issue_type`: 문제 종류.
- `missing_fields`: 누락된 항목.
- `source_record`: 주성분 원본의 데이터 행 번호. 헤더 제외, 1부터 시작하며 원본에 제품이 없으면 빈칸.
- `material_sequence`: 원본 성분 순번.
- `total_amount_sequence`: 원본 총량 순번.
- `material_code`: 원료코드.
- `ingredient_name`: 원료명.
- `quantity`: 원본 분량.
- `unit`: 원본 단위.
- `content_description`: 원본 성분정보.
- `review_status`: 검토자가 입력하는 상태.
- `review_note`: 검토자가 입력하는 메모.
- `detail_match_status`: 허가 상세 대조가 불가능하거나 값이 충돌한 이유.

### 7. `document_errors.csv` — 허가 문서 변환 오류

- `item_seq`: 의약품 ID. 기본 목록과 연결.
- `source_field`: 변환에 실패한 원본 필드.
- `error`: 오류 내용.

### 8. `sources.json` — 원본 정보

원본 종류별로 `file`(파일명), `size`(바이트 크기), `sha256`(해시), `rows`(원본 행 수)를 기록한다.

### 참고: 원본과 해석

| 원본                      | 주요 내용                                           |
| ------------------------- | --------------------------------------------------- |
| 의약품 제품 허가정보      | 제품명, 업체, 허가 상태, 분류, 보험코드             |
| 의약품 제품 허가 상세정보 | 원료 구성, 총량, 보관법, 효능·용법 및 주의사항 문서 |
| 의약품 제품 주성분        | 성분 코드·이름, 분량, 단위, 총량 순번               |
| 의약품 낱알식별 정보      | 낱알 이미지, 각인, 모양, 색상, 크기                 |
| 의약품개요정보(e약은요)   | 일반인이 이해하기 쉬운 효능, 사용법, 주의사항       |

e약은요 원본에서 `entpName`, `itemName`, `itemSeq`는 업체명·제품명·품목기준코드, `efcyQesitm`과 `useMethodQesitm`은 효능과 사용법이다. `atpnWarnQesitm`, `atpnQesitm`, `intrcQesitm`, `seQesitm`, `depositMethodQesitm`은 각각 경고, 주의사항, 상호작용, 부작용, 보관법이며 `openDe`, `updateDe`, `itemImage`, `bizrno`는 공개일, 수정일, 이미지 주소, 사업자번호다.

- 이미지 자체가 아닌 원본 URL을 저장한다. 대표 낱알 이미지의 등록일이 같으면 URL 순서가 가장 나중인 것을 선택한다.
- 주성분 검토 목록은 상세정보로 보완한 뒤에도 남은 문제를 기록한다. 각 주성분 원본 행마다 한 행이며, 원본에 품목이 없으면 해당 품목에 한 행을 만든다. 검토 상태와 메모는 자동 판정이 아니다.
- 주성분 원본에서 성분코드와 이름이 모두 빈 행은 연결 파일에 넣을 수 없다. 약품의 불완전 표시를 확인해야 한다. 제품 총량을 성분 분량의 분모로 바로 사용할 수 있는지도 별도 확인이 필요하다.
- 허가 상세 보완은 품목·원료코드·성분명이 일치하고 분량·단위·총량이 명확할 때만 한다. 여러 총량 순번이 있으면 해당 성분의 동일한 상세 기록 수가 순번 수 이상이어야 한다. 상세 기록은 순번을 직접 표시하지 않으므로 검증이 필요하며, 충돌이나 불명확한 항목은 검토 목록에 남긴다.
- 제품이 여러 원본에 있으면 허가 목록 → 허가 상세 → e약은요 → 낱알 → 주성분 순으로 기본 이름을 선택한다. 원본 내 중복은 e약은요 수정일, 허가 상세 변경일, 낱알 이미지 등록일의 최신 행을 우선하고 날짜가 같으면 마지막 행을 사용한다. 허가 목록은 마지막 행, 주성분 제품정보는 필드별 마지막 비어 있지 않은 값을 사용한다. 낱알과 성분 연결은 중복을 제외하고 모두 보존한다.
- 허가 상세의 대용량 XML 본문은 정리된 CSV에 넣지 않았으며, 효능·용법 텍스트만 별도 추출했다. `document_errors.csv`에 기록된 항목은 원본 문서를 확인한다. e약은요가 없는 제품은 `permit_efficacy`, `permit_usage` 또는 원본 문서를 확인한다.

## 일본

제품 중심 데이터는 로컬 `japan/`에만 있으며 이번 업로드에는 포함하지 않았다. 원본은 일본 약가기준 등재 제품 목록 `tp20261113-01_05.csv`와 로컬 원본에 보관된 KEGG 수집 결과다. 원본 및 매칭 집계는 로컬 `sources.json`에 있다.

### 1. `medications_basic.csv` — 의약품 기본 목록

**한국 대응:** `korea/medications_basic.csv` — 제품 기본정보.

- `item_seq`: 일본 약가 기준 등재 의약품 코드. 다른 제품 파일과 연결.
- `name_jp`: 일본어 제품명.
- `name_en`: 영문 제품명. 현재 빈칸.
- `manufacturer_jp`: 일본어 업체명.
- `manufacturer_en`: 영문 업체명. 현재 빈칸.
- `manufacturer_code`: 업체코드. 현재 빈칸.
- `business_number`: 사업자번호. 현재 빈칸.
- `permit_date`: 허가일. 현재 빈칸.
- `permit_kind`: 허가 종류. 현재 빈칸.
- `permit_status`: 허가 상태. 현재 빈칸.
- `cancel_date`: 취소일. 현재 빈칸.
- `prescription_class`: 전문·일반 의약품 구분. 현재 빈칸.
- `industry`: 업종. 현재 빈칸.
- `product_type`: 제품 분류. 현재 빈칸.
- `narcotic_kind_code`: 마약류 종류 코드. 현재 빈칸.
- `rare_drug_yn`: 희귀의약품 여부. 현재 빈칸.
- `atc_code`: 제품 단위 ATC 코드. 현재 빈칸.
- `barcode_raw`: 표준코드 원문. 현재 빈칸.
- `insurance_code_raw`: 보험코드 원문. 현재 빈칸.
- `product_image_url`: 제품 이미지 주소. 현재 빈칸.
- `easy_image_url`: e약은요 이미지 주소. 현재 빈칸.
- `has_ingredient_source`: 원본 성분명 존재 여부(`Y`/`N`).
- `has_incomplete_ingredient_rows`: 제품명에서 함량을 추출하지 못했는지 여부(`Y`/`N`).
- `pill_image_url`: 낱알 이미지 주소. 현재 빈칸.

한국과 유사한 기본 컬럼을 사용하되 한글 컬럼은 `name_jp`, `manufacturer_jp`로 바꿨고 `has_unresolved_ingredient_issues`는 없다. 출처에 없는 제품 사진, 허가 상태 등은 빈칸이다. 업체명은 KEGG의 정확히 일치하는 제품명에서 업체를 하나로 특정할 수 있을 때만 채운다.

### 2. `medication_details.csv` — 의약품 상세정보

**한국 대응:** `korea/medication_details.csv` — 제품 상세정보. 이번 업로드에는 파일 크기 때문에 포함하지 않았다.

- `item_seq`: 기본 목록과 연결하는 제품 코드.
- `appearance`: 성상. 현재 빈칸.
- `storage_method`: 저장방법. 현재 빈칸.
- `shelf_life`: 사용기한. 현재 빈칸.
- `package_unit`: 포장단위. 현재 빈칸.
- `total_content`: 제품 총량. 현재 빈칸.
- `material_description`: 원료 구성 원문. 현재 빈칸.
- `main_ingredients_raw`: 약가 원본의 성분명.
- `main_ingredients_en_raw`: 영문 주성분 목록. 현재 빈칸.
- `other_ingredients_raw`: 기타 성분 목록. 현재 빈칸.
- `efficacy`: 제품 또는 성분명으로 연결한 KEGG 항목의 효능 분류.
- `usage`: 사용법. 현재 빈칸.
- `warning`: 경고. 현재 빈칸.
- `precautions`: 주의사항. 현재 빈칸.
- `interactions`: 상호작용. 현재 빈칸.
- `adverse_reactions`: 부작용. 현재 빈칸.
- `easy_storage`: 보관법. 현재 빈칸.
- `easy_open_date`: e약은요 공개일. 현재 빈칸.
- `easy_update_date`: e약은요 수정일. 현재 빈칸.
- `efficacy_document_url`: 효능 문서 주소. 현재 빈칸.
- `usage_document_url`: 용법 문서 주소. 현재 빈칸.
- `precautions_document_url`: 주의사항 문서 주소. 현재 빈칸.
- `insert_file_url`: 유일하게 연결된 KEGG 첨부문서 주소.
- `detail_change_date`: 상세정보 변경일. 현재 빈칸.
- `permit_efficacy`: 허가 효능. 현재 빈칸.
- `permit_usage`: 허가 용법. 현재 빈칸.

KEGG 효능은 제품별 허가 효능이라고 단정할 수 없다. 사용법 등 출처에서 확인되지 않은 항목은 빈칸이다.

### 3. `medication_ingredients.csv` — 의약품별 성분과 함량

**한국 대응:** `korea/medication_ingredients.csv` — 제품과 성분의 연결 및 분량. 일본 함량은 제품명에서 추출한 값이다.

- `item_seq`: 제품 코드. `medications_basic.csv`와 연결.
- `material_code`: 성분명으로 생성한 일본 내부 코드. `ingredients.csv`와 연결.
- `material_sequence`: 생성한 성분 순번.
- `total_amount_sequence`: 총량 순번. 제공되지 않아 빈칸.
- `quantity`: 제품명에서 추출한 함량.
- `unit`: 제품명에서 추출한 단위.
- `content_description`: 약가 원본의 성분명.

**출처:** `tp20261113-01_05.csv`. 제품명에 명확한 함량이 하나 있을 때만 추출한다. 추출값은 복용 지시량이 아니며, 모호하거나 추출할 수 없으면 빈칸이므로 원문 문서로 확인해야 한다. 약가 원본의 성분명은 복합제의 개별 성분이 모두 분리된 목록이라고 가정하지 않는다.

### 4. `ingredients.csv` — 성분 목록

**한국 대응:** `korea/ingredients.csv` — 성분 코드와 이름 목록. 코드 체계는 다르다.

- `material_code`: 정규화한 일본어 성분명으로 생성한 `JP-ING-` 내부 코드. KEGG D번호나 한국 식약처 원료코드가 아니다.
- `name_jp`: 약가 원본의 일본어 성분명.

KEGG와의 연결은 `ingredient_kegg_map.csv`에서 확인한다.

### 5. `japanese_products.csv` — 일본 제품 원본 및 매칭 정보

**출처:** `tp20261113-01_05.csv`의 제품 정보를 기반으로 함량을 추출하고 KEGG 수집 결과의 업체·라벨·효능 등 매칭 정보를 추가했다.

**한국 대응:** 정확히 같은 파일은 없다. 제품 기본정보는 `korea/medications_basic.csv`와 역할이 일부 비슷하지만, 이 파일에는 일본 약가 원본과 KEGG 매칭 정보도 포함된다.

- `item_seq`: 약가 기준 제품 코드. 기본 목록과 연결.
- `name_jp`: 일본어 제품명.
- `manufacturer_jp`: 매칭된 일본어 업체명.
- `ingredient_name_jp`: 약가 원본의 성분명.
- `material_code`: 내부 성분 코드. 성분 목록과 연결.
- `quantity`: 제품명에서 추출한 함량.
- `unit`: 추출한 함량의 단위.
- `strength_raw`: 제품명에서 찾은 함량 표기 원문.
- `strength_parse_status`: 함량 추출 상태.
- `label_id`: 유일하게 연결된 KEGG 첨부문서 ID.
- `label_match_status`: 첨부문서 연결 상태.
- `manufacturer_match_status`: 업체명 연결 상태.
- `label_drug_id`: 첨부문서를 통해 유일하게 연결된 KEGG D번호.
- `ingredient_drug_id`: 성분명으로 유일하게 연결된 KEGG D번호.
- `ingredient_kegg_match`: 성분명과 KEGG 매칭 상태.
- `efficacy`: 연결된 KEGG 항목의 효능 분류.
- `efficacy_source`: 효능을 가져온 연결 경로.
- `generic_availability_raw`: 후발의약품 유무에 관한 원본 정보.
- `listed_date`: 약가 등재일.
- `transition_deadline`: 경과조치 기한.
- `remarks`: 원본 비고.
- `excluded_from_additions`: 원본의 가산 제외 정보.
- `source_row`: 약가 원본의 데이터 행 번호. 헤더 제외, 1부터 시작.

### 6. `ingredient_kegg_map.csv` — 성분과 KEGG 연결

**한국 대응:** 없음. 일본 성분명과 KEGG D번호를 연결하는 일본 전용 파일이다.

- `material_code`: 내부 성분 코드. `ingredients.csv`와 연결.
- `name_jp`: 약가 원본의 성분명.
- `drug_id`: 유일하게 연결된 KEGG D번호. `kegg_entries.csv`와 연결.
- `kegg_name_ja`: KEGG 일본어 이름.
- `kegg_name_en`: KEGG 영어 이름.
- `match_status`: 이름 매칭 상태.

정규화한 일본어 이름이 정확히 일치하고 유일할 때만 D번호를 채운다.

### 7. `unmatched_ingredient_kegg.csv` — KEGG 성분 미매칭 목록

**한국 대응:** 없음. KEGG 매칭 검토를 위한 일본 전용 파일이다.

- `material_code`: 내부 성분 코드.
- `name_jp`: 약가 원본의 성분명.
- `match_status`: 미매칭 또는 모호한 매칭 상태.
- `product_count`: 관련 원본 제품 행 수.
- `product_codes`: 관련 제품 코드 목록.
- `product_names`: 관련 제품명 목록.

### 8. `unmatched_product_labels.csv` — KEGG 제품 라벨 미매칭 목록

**한국 대응:** 없음. KEGG 라벨·업체 매칭 검토를 위한 일본 전용 파일이다.

- `item_seq`: 약가 기준 제품 코드.
- `name_jp`: 일본어 제품명.
- `ingredient_name_jp`: 약가 원본의 성분명.
- `material_code`: 내부 성분 코드.
- `candidate_label_ids`: 후보 첨부문서 ID 목록.
- `candidate_drug_ids`: 후보 KEGG D번호 목록.
- `candidate_manufacturers`: 후보 업체명 목록.
- `label_match_status`: 첨부문서 연결 상태.
- `manufacturer_match_status`: 업체명 연결 상태.
- `source_row`: 약가 원본의 데이터 행 번호. 헤더 제외, 1부터 시작.

### 9. `ingredient_issues.csv` — 함량 검토 목록

**한국 대응:** `korea/ingredient_issues.csv` — 성분 정보 검토 목록. 일본은 주로 제품명에서 함량을 추출하지 못한 경우를 기록한다.

제품명에서 함량·단위를 추출하지 못한 제품을 기록한다.

- `item_seq`: 제품 코드.
- `name_jp`: 일본어 제품명.
- `manufacturer_jp`: 일본어 업체명.
- `issue_type`: 문제 종류.
- `missing_fields`: 누락된 항목.
- `source_record`: 약가 원본의 데이터 행 번호. 헤더 제외, 1부터 시작.
- `material_sequence`: 생성한 성분 순번.
- `total_amount_sequence`: 총량 순번. 현재 빈칸.
- `material_code`: 내부 성분 코드.
- `ingredient_name`: 원본 성분명.
- `quantity`: 함량. 현재 빈칸.
- `unit`: 단위. 현재 빈칸.
- `content_description`: 제품명 원문.
- `review_status`: 검토 상태.
- `review_note`: 검토 메모.

### 10. 그 밖의 한국 호환 파일

- `pill_identification.csv`: 한국 `korea/pill_identification.csv`와 같은 역할·컬럼이며 현재 데이터 행이 없다.
- `document_errors.csv`: 한국 `korea/document_errors.csv`와 같은 역할·컬럼이며 현재 데이터 행이 없다.
- `sources.json`: 한국 `korea/sources.json`과 같이 원본 정보를 기록하며, 일본은 KEGG 결과 경로와 매칭·추출 집계도 포함한다.

### 11. KEGG 수집 결과

로컬 원본의 CSV는 `japan_kegg.sqlite`에서 내보낸 테이블이며 이번 업로드에는 포함하지 않았다. 한국 정리 결과에는 이 KEGG 수집 파일들에 정확히 대응하는 파일이 없다. KEGG D번호는 판매 제품 ID가 아니라 성분 또는 복합제 단위다.

#### `kegg_entries.csv` — KEGG 항목

- `drug_id`: KEGG D번호. 다른 KEGG 파일과 연결.
- `name_ja`: 일본어 대표 이름.
- `name_en`: 영어 대표 이름.
- `names_ja_raw`: 일본어 이름 목록 원문.
- `names_en_raw`: 영어 이름 목록 원문.
- `entry_type`: KEGG 항목 유형.
- `efficacy_ja`: 일본어 효능 분류.
- `efficacy_en`: 영어 효능 분류.
- `formula`: 분자식.
- `exact_mass`: 정확한 질량.
- `molecular_weight`: 분자량.
- `components_ja_raw`: 일본어 성분 목록 원문.
- `components_en_raw`: 영어 성분 목록 원문.
- `remark_ja_raw`: 일본어 비고 원문.
- `remark_en_raw`: 영어 비고 원문.
- `db_links_raw`: 외부 DB 연결 원문.
- `structure_image_url`: 화학 구조 이미지 주소. 약 사진이 아니다.
- `raw_ja`: KEGG 일본어 레코드 전체 원문.
- `raw_en`: KEGG 영어 레코드 전체 원문.

#### `japanese_labels.csv` — 첨부문서 목록

첨부문서 ID는 제형·규격별 제품 ID가 아니다.

- `label_id`: 첨부문서 ID. `label_entries.csv`와 연결.
- `name_ja`: 일본어 표시명.
- `manufacturer_ja`: 일본어 업체명.
- `name_en`: 영문 제품명. 현재 빈칸.
- `efficacy`: 제품 효능. 현재 빈칸.
- `usage`: 제품 사용법. 현재 빈칸.
- `product_image_url`: 제품 사진 주소. 현재 빈칸.
- `label_url`: 첨부문서 주소.

#### `label_entries.csv` — 첨부문서와 KEGG 항목 연결

- `label_id`: 첨부문서 ID. `japanese_labels.csv`와 연결.
- `drug_id`: KEGG D번호. `kegg_entries.csv`와 연결.
- `source_name_raw`: KEGG의 표시명 원문.
- `generic_label`: 후발품 표시.

#### `label_issues.csv` — 첨부문서 ID 확인 문제

이 파일에 기록된 표시명은 `japanese_labels.csv`와 `label_entries.csv`에 포함되지 않는다.

- `drug_id`: 관련 KEGG D번호.
- `source_name_raw`: 표시명 원문.
- `generic_label`: 후발품 표시.
- `name_ja`: 해석 가능한 일본어 이름.
- `manufacturer_ja`: 해석 가능한 일본어 업체명.
- `reason`: ID를 확인하지 못한 이유.

#### `entry_components.csv` — KEGG 항목과 성분 연결

- `drug_id`: KEGG 항목 D번호. `kegg_entries.csv`와 연결.
- `ingredient_id`: 성분 D번호. `kegg_entries.csv`의 `drug_id`와 연결.
- `basis`: 연결 근거. `kegg_component`는 KEGG 명시 관계, `entry_self_candidate`는 항목 자체를 성분 후보로 표시한 것이다.
- `quantity`: 성분 함량. 현재 빈칸.
- `unit`: 함량 단위. 현재 빈칸.

#### `unresolved_components.csv` — 확인되지 않은 KEGG 성분

성분 연결 조회 시 함께 확인한다.

- `drug_id`: 성분을 참조한 KEGG 항목 D번호.
- `ingredient_id`: 조회하지 못한 성분 D번호.
- `reason`: 조회 오류.

#### `entry_yk_codes.csv` — KEGG 항목과 YK 코드 연결

- `drug_id`: KEGG D번호. `kegg_entries.csv`와 연결.
- `yk_code`: 9자리 YK 코드. 개별 제품의 YJ 코드가 아니다.

#### `metadata.csv` — KEGG 수집 정보

- `key`: 출처, 버전, 수집 시각 또는 건수 등의 항목명.
- `value`: 해당 항목의 값.

### 참고: 출처와 해석

- [후생노동성 의약품 목록](https://www.mhlw.go.jp/topics/2026/04/tp20260401-01.html)은 약가 기준 자료이므로 일반의약품(OTC) 정보가 적을 수 있다. [KEGG DRUG API](https://www.kegg.jp/kegg/rest/keggapi.html#list)는 성분·복합제 및 관련 첨부문서 정보를 제공한다.
- 추가 참고처로 [PMDA 의약품 검색](https://www.pmda.go.jp/PmdaSearch/iyakuSearch/), [PMDA 일반의약품 심사 정보](https://www.pmda.go.jp/review-services/drug-reviews/review-information/otc/0001.html), [JAPIC](https://www.japic.or.jp/)이 있으나 현재 데이터 출처로 사용하지 않았다.
- [KEGG API 이용 조건](https://www.kegg.jp/kegg/rest/)은 학술 사용자의 학술적 사용으로 제한하고 요청을 초당 3회 이하로 규정한다. [KEGG 이용 조건](https://www.kegg.jp/kegg/legal.html)에 따라 학술 서비스 제공에도 서비스 제공자 라이선스가 필요하고 비학술적 사용에는 상용 라이선스가 필요하다. 이용·저장·재배포 및 서비스 제공 전 권한을 확인해야 한다.
- KEGG 일반명은 약전 표기를 포함할 수 있으며 INN으로 단정할 수 없다. 구조 이미지 URL은 화학 구조 그림이며 이미지 존재 여부를 개별 검증하지 않았다. 첨부문서의 이름·업체는 해당 문서의 최초 표시값이고, 각 D번호의 표시 원문은 `label_entries.source_name_raw`에 있다.
- 성분 후보나 빈 성분 연결은 완전한 성분 목록을 보장하지 않는다. `unresolved_components.csv`에는 목록에 없고 개별 조회에서도 확인되지 않은 성분이 기록되므로 `entry_components.csv`와 함께 확인한다. 첨부문서 ID를 확인하지 못한 표시명은 `label_issues.csv`에서 확인한다.
- KEGG REST DRUG 데이터에는 개별 제형·규격의 전체 목록, 함량·용량·용법, 개별 제품 사진, 실제 허가 상태가 없다. 제품 수준 상세정보는 별도 출처와 검증된 식별자 매핑이 필요하다.
- 일본 제품명에 명확한 함량이 하나 있을 때만 추출하며 포장량으로 보이는 `g` 값이나 여러 함량이 있어 모호한 경우는 추출하지 않는다.
- KEGG 수집 `metadata.csv`의 `retrieved_at_utc`는 결과 생성 시각이고 `response_oldest_at_utc`·`response_newest_at_utc`는 사용한 API 응답의 실제 수집 시각 범위다. 캐시된 응답과 새 응답이 섞일 수 있다.

## 공통 주의사항

- CSV는 UTF-8 BOM 형식이다. Excel에서는 텍스트/CSV로 가져오고 코드·날짜를 텍스트로 지정한다. 수식 실행 방지를 위해 일부 값 앞에 작은따옴표가 붙어 있으며, 긴 내용은 Excel의 셀 길이 제한으로 표시가 잘릴 수 있다.
- 빈칸은 정보 미확인이지 성분이나 규제가 없다는 뜻이 아니다. 한국과 일본 성분 코드는 자동으로 서로 매칭되지 않는다.
- 이 데이터에는 각국 출입국 규정이 없으며, 성분·함량·규정·최신성이 확인되지 않으면 통관 가능 여부를 확정하지 말고 `UNKNOWN`으로 처리한다.
