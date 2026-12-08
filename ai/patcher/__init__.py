"""약과 규정 패치 에이전트(두 번째 버전): 변경 보고서를 받아 판단 엔진의 데이터와 코드를 고친다.

팀 AI 계획서(docs/architecture/의약품 반출·반입 서비스의 Agentic AI 기반 유지보수 계획서.md)
5.2절과 6장을 따른다. 값만 바뀐 규칙은 데이터(JSON)를 코드로 고치고, 엔진이 처리하지 못하는
새 조건은 LLM이 조건 처리기와 시험을 쓴다. 모든 수정안은 네트워크 없는 일회용 컨테이너에서
검증하고, 사람이 승인해야 대상에 반영된다.
"""

from pathlib import Path

SCENARIOS = Path(__file__).parent / "scenarios"  # 시험 시나리오(S1~S7)와 기대 판정 입력
