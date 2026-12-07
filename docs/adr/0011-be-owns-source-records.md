# ADR-0011: 모든 출처 레코드의 원본은 BE이고 AI는 BE 출처 ID만 쓴다

- **상태:** Accepted
- **일자:** 2026-12-07
- **관련 이슈:** #271, #324(결정 2026-12-07: 모든 자료와 출처는 BE가 관리한다)
- **보충:** [ADR-0006](0006-git-policy-source-and-release-loading.md)의 `sources/<출처 ID>.json`, [ADR-0009](0009-be-zod-contract-source.md)의 계약 생성

## 배경

출처 목록이 세 곳에 따로 있었다.

- 정책 원본의 출처(`data/policies/sources/`): 기관, 주소, 원문 스냅샷. BE가 정책 버전으로 적재한다.
- 변경 점검기의 출처(`ai/checker/sources.toml`): ID, 나라, 주소, 형식(HTML·PDF)과 수집 설정.
- 규제 지식 레지스트리(`reference/regulation/`): ID, 주소, 관할, 언어, 발행처와 정책 원본·점검기 출처를 잇는 `policySourceId`·`collectionRefs`.

같은 문서가 두 ID를 갖기도 하고(정책 원본 `ncd-application`과 점검기 `ncd-application-en`), 같은 ID가 다른 문서를 가리키기도 했다(`mhlw-personal-import`는 정책 원본에서 영문 안내, 점검기에서 일문 안내). 그래서 Delta v2 변환(`ai/patcher/delta_v2.py`)은 점검기 출처를 정책 원본 출처에 주소로 맞췄고, 점검기 대조(`checker.compare.cites`)도 ID와 주소를 함께 봤다. 주소가 바뀌거나 두 목록 중 하나만 고치면 조용히 어긋난다.

## 결정

- **출처 레코드의 원본은 `data/policies/sources/<출처 ID>.json` 하나다.** 파일 이름이 출처 ID이고, 기관(`authority`), 주소(`url`, HTTPS), 관할(`jurisdiction`, 나라 코드. 국제 참조 자료는 `null`), 형식(`kind`: `HTML`·`PDF`), 언어(`language`), 원문 스냅샷(`snapshot`)을 담는다. 정책 원본 출처, 점검기 출처, 레지스트리 출처, 국제 참조 자료를 모두 여기 둔다. 한 주소는 한 출처 ID만 갖는다.
- **원문 스냅샷이 근거 등급을 정한다.** `snapshot`이 있으면 규정이 근거로 쓸 수 있는 승인된 출처이고, `null`이면 참조 출처다. 참조 출처를 규정의 `evidence`에 쓰면 정책 적재가 실패한다. 점검 목록에 올랐다는 이유로 승인된 출처가 되지 않는다.
- **BE Zod가 검증하고 계약을 생성한다.** 출처 레코드의 Zod 원본은 `be/src/dto/source-record.dto.ts`(`sourceRecord`)다. `pnpm run contracts:generate`가 JSON Schema `contracts/source/record.schema.json`(`urn:yakgwa:contract:source:record`)과, 작업 트리의 출처 레코드를 모두 검증해 모은 출처 목록 `contracts/source/catalog.json`을 만든다. `contracts:check`가 출처 레코드와 출처 목록이 어긋나면 실패한다.
- **AI는 출처 목록만 읽고 BE 출처 ID만 쓴다.**
  - 점검기의 `sources.toml`은 BE 출처 ID로 점검할 출처를 고르고 수집 설정(선택자, 비교에서 뺄 줄, 표 파서, `category_rules`, 새 판 찾기)만 둔다. 주소·관할·형식은 출처 목록에서 가져오고, `sources.toml`에 적으면 읽기가 실패한다. 출처 목록에 없는 ID도 실패한다.
  - 규제 지식 레지스트리(`sources.json`, `international/references.json`)는 BE 출처 ID로 문서의 성격·영역·관계와 근거만 적는다. 주소·관할·언어·발행처·근거 등급과 `policySourceId`·`collectionRefs`는 없앴다.
  - Delta v2의 `evidence[].sourceId`와 후보 규정의 `evidence[].sourceId`는 같은 BE 출처 ID다. 후보 규정의 근거는 점검 출처가 승인된 출처일 때만 만들고, 아니면 사람 확인 필요로 넘긴다. 주소로 출처를 맞추지 않는다.
  - 연구 에이전트의 공식 host allowlist는 출처 목록에서 관할이 있는 출처의 주소 host다(국제 참조 자료는 넣지 않는다). 레지스트리 항목의 주소·근거 등급도 출처 목록에서 더한다.
- **예전 점검기 출처 ID는 한 곳에서 옮긴다.** `ai/checker/sources.toml`의 `[former_ids]`가 예전 점검기 출처 ID → BE 출처 ID 매핑이다(`ncd-application-en` → `ncd-application`, `ncd-application-jp` → `ncd-application-ja`, `ncd-controlled-substances-list` → `ncd-controlled-list`, `ncd-psychotropic-limits` → `ncd-psychotropics-list`. 처음에는 `mhlw-personal-import` → `mhlw-personal-import-ja`도 있었으나 #334에서 `[reused_ids]`로 옮겼다. 아래 '결과' 참고). 점검기 출처 ID를 담은 기록(원문 스냅샷 폴더, 점검 결과, Delta v2 근거, 유지보수 요청의 `source_ids`, 데모 형식 규칙, 시험 시나리오)만 이 매핑으로 읽는다. 원문 스냅샷 저장소는 예전 ID의 폴더를 옮기지 않고 그대로 읽고 쓴다. 예전 ID를 다시 점검 출처 ID로 쓰면 점검기 시험이 실패한다.

## 검토한 대안

- **레지스트리(`reference/regulation/`)를 원본으로:** 레지스트리는 AI가 읽는 지식 파일이고 BE가 검증·적재하지 않는다. 결정(#324)이 BE를 원본으로 정했다.
- **출처 목록을 새 폴더(예: `data/sources/`)에 두고 정책 원본 출처가 ID로 참조:** 정책 원본 출처 파일도 주소·기관을 가져야 정책 버전을 적재할 수 있어(DB `source_document`) 주소가 두 곳에 남는다.
- **점검기 ID를 그대로 두고 정책 원본 ID와 잇는 매핑을 유지:** 같은 문서에 ID가 둘인 상태가 남고, 주소 대조나 매핑을 계속 고쳐야 한다.
- **예전 ID 폴더를 새 이름으로 옮기기:** 연구 에이전트처럼 읽기만 해야 하는 곳에서 저장소에 쓰게 되고, 여러 프로세스가 같은 저장소를 쓸 때 경합이 생긴다. 읽을 때 매핑하는 편이 안전하다.

## 결과

- 정책 버전 적재는 예전 커밋도 다시 읽어야 하므로(롤백, ADR-0005) 관할·형식·언어가 없는 예전 출처 파일도 받는다. 지금 출처 레코드의 엄격한 검사는 계약 생성(`readSourceRecords`)과 `contracts:check`가 한다. 참조 출처는 `source_document` 행만 만들고 스냅샷 행은 만들지 않는다. 규정 버전 해시는 근거 출처의 ID·기관·주소·스냅샷만 넣으므로 새 필드 때문에 같은 규정이 새 버전이 되지 않는다.
- 정책 원본(`data/policies/sources/`)에 참조 출처와 국제 참조 자료가 함께 있다. 출처를 더하거나 주소를 바꾸면 `pnpm run contracts:generate`로 출처 목록을 다시 만들어 함께 커밋한다. 출처 레코드를 바꾸는 PR은 정책 원본 변경이므로 PR 경계 검사(`data/policies/`)의 안내를 받는다.
- 일문 개인수입 안내(`mhlw-personal-import-ja`)는 참조 출처라, 그 페이지의 변경을 영문 안내(`mhlw-personal-import`)를 근거로 한 규정(며칠분 기준)과 대조하지 않는다. 예전에는 ID가 우연히 같아 대조했다.
- **영문 개인수입 안내도 점검기가 모은다(#334, 결정 2026-12-07).** 며칠분 규정(`jp-days-supply-*`)의 근거인 영문 안내를 BE 출처 ID `mhlw-personal-import` 그대로 `sources.toml`에 넣었다(본문 선택자 `main#content`, 내려받기 링크의 파일 크기 표시는 비교에서 뺌. 기준이 표가 아니라 글이라 표 파서·`category_rules`는 없다). 영문 안내의 기준 값이 바뀌면 그 출처를 근거로 한 며칠분 규정과 비교해 Delta v2를 만든다. 며칠분 규정은 성분이 아닌 대상(목적지 분류)이라, 점검기는 모델 답의 이전 값을 일로 옮겨(1개월 = 30일, 정책 원본의 표기를 따름) 그 값을 가진 규정에 맞춘다.
  - 그래서 `mhlw-personal-import`는 지금 점검 출처 ID이면서 예전 점검기에서 일문 안내의 ID였다. 이 ID를 `[former_ids]`에서 빼고 `[reused_ids]`(`mhlw-personal-import` → `mhlw-personal-import-ja`)에 둔다. 이 ID를 담은 기록(점검 결과, Delta v2 근거, 유지보수 요청의 `source_ids`, 데모 형식 규칙)은 지금 뜻(영문 안내)으로 읽는다. 저장소의 평가 사례(`ai/evaluation/cases.toml`)처럼 일문 안내를 뜻한 기록은 `mhlw-personal-import-ja`로 고쳤다.
  - 원문 스냅샷 폴더 `data/snapshots/mhlw-personal-import/`는 `state.json`의 `url`로 가린다. 일문 안내의 주소면 일문 안내의 폴더다. 영문 안내는 그 폴더를 읽지 않고, 처음 저장할 때만 그 폴더를 `mhlw-personal-import-ja/`로 옮긴다(예전 ID 폴더를 옮기지 않는다는 원칙의 예외다. 같은 이름을 두 문서가 쓸 수 없기 때문이다). 읽기만 하는 곳은 옮기지 않는다. 두 폴더가 모두 있으면 옮기지 않고 실패하며 사람이 정리한다. 원문 해시로 스냅샷을 찾을 때 영문 안내에 없으면 일문 안내에서도 찾으므로, 예전 ID로 일문 안내를 가리킨 Delta v2 근거도 그대로 검사된다.
  - 일문 안내에 원문 스냅샷을 더해 근거로 올릴지는 여전히 사람이 정한다.
- 연구 도구의 출력에서 `checkerSourceId`, `policySourceId`, `collectionRefs`가 빠졌다. 출처 ID는 하나다.
- **AI는 출처 지식을 출처 directory 하나로 찾는다(#339).** `ai/checker/source_directory.py`의 `SourceDirectory.resolve(id)`가 출처 레코드, 점검기 수집 설정, 레지스트리의 규제 영역(`areas`)과 예전 ID 정보(`[former_ids]`·`[reused_ids]`)를 `SourceEntry` 하나로 돌려준다. 예전 점검기 출처 ID는 기록을 읽는 곳(점검 결과, 요청의 `source_ids`, 데모 형식 규칙, 평가 사례, 연구 도구 입력)에서 이 directory로 한 번만 지금 ID로 옮긴다. 예전 ID 폴더 처리는 원문 스냅샷 저장소 안에 남는다. Delta v2(`patcher/delta_v2.py`)의 예전 ID 처리와 규제 영역 매핑은 #340에서 옮긴다.
