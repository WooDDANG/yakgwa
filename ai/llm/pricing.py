"""모델 가격표와 실행당 비용 계산(#191).

가격은 100만 토큰당 미국 달러다. 무료 모델(OpenRouter `:free`, NVIDIA API 체험판)은 0이고, 비용
대신 하루 요청 수(`Budget`)로 막는다. 유료 모델은 가격을 알아야 비용 한도를 지킬 수 있어서, 가격표에
없으면 환경 변수 `LLM_PRICE_INPUT_PER_MTOK`·`LLM_PRICE_OUTPUT_PER_MTOK`로 주지 않는 한 실행 전에
거절한다. 추론 토큰은 출력 토큰(`completion_tokens`)에 이미 들어 있어 따로 더하지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass

TOKENS_PER_PRICE_UNIT = 1_000_000


@dataclass(frozen=True)
class Price:
    input_per_mtok: float
    output_per_mtok: float

    def __post_init__(self) -> None:
        for label, value in (("입력", self.input_per_mtok), ("출력", self.output_per_mtok)):
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not value >= 0:
                raise ValueError(f"{label} 토큰 가격은 0 이상의 수여야 한다: {value!r}")
            if value == float("inf"):
                raise ValueError(f"{label} 토큰 가격이 너무 크다: {value!r}")

    @property
    def free(self) -> bool:
        return self.input_per_mtok == 0 and self.output_per_mtok == 0

    def cost(self, prompt_tokens: int, completion_tokens: int) -> float:
        return (
            prompt_tokens * self.input_per_mtok + completion_tokens * self.output_per_mtok
        ) / TOKENS_PER_PRICE_UNIT


FREE = Price(0.0, 0.0)

# 공개 가격 기준값. 바뀌면 환경 변수(`LLM_PRICE_*`)로 덮어쓴다.
KNOWN_PRICES: dict[tuple[str, str], Price] = {
    ("openai", "gpt-4o-mini"): Price(0.15, 0.60),
}


def price_for(api: str, model: str, override: Price | None = None) -> Price | None:
    """설정에서 준 값 > 무료 모델 > 가격표 순으로 가격을 정한다. 모르면 None."""
    if override is not None:
        return override
    if api == "nvidia" or model.endswith(":free"):
        return FREE
    return KNOWN_PRICES.get((api, model))
