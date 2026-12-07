# Domain Docs

이 저장소의 도메인 문서는 **single-context** 구조(루트 `GLOSSARY.md` + `docs/adr/`)로 관리한다. 엔지니어링 스킬이 코드베이스를 탐색할 때는 아래 규칙을 따른다.

## 탐색 전 읽어야 할 문서

- 저장소 루트의 `GLOSSARY.md`
- 작업 영역과 관련된 `docs/adr/`의 ADR

해당 문서가 아직 없다면 누락을 문제 삼거나 선제 작성을 강요하지 않고 바로 작업을 진행한다. 용어와 결정은 `/domain-modeling`(또는 `/grill-with-docs`, `/improve-codebase-architecture`) 과정에서 실제로 합의될 때 기록한다.

## 문서 위치 구조 (Single-context)

- `GLOSSARY.md`: 저장소 전체 공통 도메인 용어집
- `docs/adr/`: 아키텍처 결정 기록(ADR). 파일 이름은 `NNNN-slug.md`, 첫 줄은 `# ADR-NNNN: 제목`이며 번호는 겹치지 않는다(`pnpm run check:adr`가 CI와 pre-commit에서 검사한다)

## 용어집 어휘 준수

이슈 제목, 설계 제안, 가설, 테스트 이름 등에서 도메인 개념을 언급할 때는 `GLOSSARY.md`에 정의된 용어를 그대로 사용한다. 용어집이 피하기로 한 유의어로 임의 변형하지 않으며, 필요한 개념이 용어집에 없다면 `/domain-modeling`에서 추가·정리할 후보로 기록한다.

## ADR 충돌 명시

제안이나 구현이 기존 ADR과 충돌할 때는 조용히 덮어쓰지 않고 아래와 같이 ADR 번호와 재검토 사유를 명시한다.

> _ADR-0001과 충돌하지만 재검토가 필요한 이유: ..._
