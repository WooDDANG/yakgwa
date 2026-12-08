"""저장소와 정책 원본의 기본 경로 배치."""

from __future__ import annotations

from pathlib import Path

AI = Path(__file__).resolve().parents[1]
REPO = AI.parent
LLM_STATE = REPO / "data" / "snapshots" / "_llm"  # 하루 요청 수, 키 풀·스케줄러 DB
DATA_DIR = "data/policies"
