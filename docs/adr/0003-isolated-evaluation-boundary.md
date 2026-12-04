# ADR-0003: 격리 검증 샌드박스 및 독립 정답 평가 테스트 경계 분리

- **상태:** Accepted (격리 샌드박스의 방식과 독립 정답 평가 테스트의 사용 범위는 [ADR-0007](0007-container-sandbox-and-answer-key-gate.md)으로 대체)
- **일자:** 2026-11-29

## 배경

Agentic AI가 스스로 정책 코드를 수정하고 테스트를 실행할 때, 에이전트가 평가용 정답 테스트를 열람하거나 수정할 수 있으면 평가가 오염(reward hacking)되고 Baseline 대비 공정한 비교가 불가능해진다.

## 결정

- **허용 패치 화이트리스트:** 에이전트가 격리 `Git Worktree` 샌드박스(`be/src/sandbox/`) 안에서 수정안을 제안할 수 있는 경로를 `be/src/policies/`, `be/tests/policies/`, `data/policies/`로 제한한다.
- **독립 정답 평가 격리:** `be/tests/evaluation/`은 에이전트의 읽기·수정 접근을 차단하고, Baseline A(규칙 기반)·Baseline B(단일 LLM)·Proposed(Agentic AI) 비교 평가에만 사용한다.
- **저장소 보호 장치:** `CODEOWNERS`와 GitHub Actions PR 보호 경로 코멘트(`pr-boundary-comment`)로 `be/tests/evaluation/`, `data/policies/`, `be/src/review/`, `be/src/sandbox/`, `infra/` 변경을 리뷰 단계에서 가시화한다.

## 결과

- 에이전트의 자가 수정 루프(`be/tests/policies/`)와 객관적 성능 평가(`be/tests/evaluation/`)가 분리되어 실험 신뢰성을 확보한다.
