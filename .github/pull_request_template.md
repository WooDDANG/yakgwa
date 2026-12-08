## 요약

<!-- 변경 목적과 핵심 내용을 1~3줄로 작성해 주세요. -->

## 관련 이슈

<!-- 예: Closes #12 -->

## 평가 기준 변경 사유

<!-- 독립 정답 평가 테스트(be/tests/evaluation/)를 바꿀 때만 적습니다. 비어 있으면 PR Boundary 검사가 실패합니다. 해당 없으면 이 섹션을 지워도 됩니다. -->

## 변경 범위

- [ ] `fe/` (프런트엔드)
- [ ] `be/` (백엔드 · 판단 엔진 · 리뷰)
- [ ] `ai/` (Python 유지보수 하네스 · 격리 검증 샌드박스)
- [ ] `data/policies/` (정책 JSON 원본)
- [ ] `contracts/` · `reference/` · `reports/` (공유 계약 · 규제 참조 데이터 · 결과)
- [ ] `infra/` · `.github/` (인프라 · CI)
- [ ] 문서 (`README.md`, `GLOSSARY.md`, `docs/`)

## 검증 및 체크리스트

- [ ] 로컬 포맷 및 시크릿 검사를 통과했습니다 (`pnpm run format:check`, `pnpm run check:secrets`)
- [ ] 관련 테스트를 실행하고 결과를 확인했습니다
- [ ] API 키·비밀번호 등 민감 정보가 포함되지 않았습니다
- [ ] `be/tests/evaluation/`(독립 정답 평가 테스트) 변경 시 변경 사유를 본문에 명시했습니다
- [ ] 도메인 용어를 `GLOSSARY.md` 정의에 맞춰 사용했습니다
