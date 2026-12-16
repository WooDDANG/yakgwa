"""Static: 수정안 없음(기존 정책 유지)."""


def run(scenario: dict, client=None) -> dict:
    return {
        "status": "updated",
        "files": {},
        "llm_calls": 0,
        "tokens": {"prompt": 0, "completion": 0},
        "seconds": 0.0,
        "raw": {"note": "no change"},
    }
