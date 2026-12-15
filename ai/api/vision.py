"""약 포장 사진에서 한국 의약품 이름·성분을 읽는다(멀티모달 모델, NVIDIA).

사진은 사용자가 찍은 것이라 규정 글과 달리 개인 정보가 비칠 수 있다. 이 모듈은 사진을 디스크에
쓰지 않고, 모델 제공자에게 한 번 보낸 뒤 버린다. 읽은 내용만 돌려주며, 우리 DB의 품목과 맞추는
일은 BE가 한다.
"""

from __future__ import annotations

import base64
import binascii
from collections.abc import Callable
from contextlib import ExitStack

import httpx

from checker.fetch import USER_AGENT
from core.target import LLM_STATE, REPO
from llm.client import LlmClient, LlmError, LlmSettings, build_llm_client
from llm.settings import NEMOTRON_NVIDIA

MIME_TYPES = ("image/jpeg", "image/png", "image/webp")
MAX_IMAGE_BYTES = 4 * 1024 * 1024  # FE가 줄여 보내므로 이보다 큰 사진은 거절한다
SCHEMA_NAME = "medication_photo"
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": [
        "is_medication",
        "product_name",
        "ingredients",
        "dosage_form",
        "manufacturer",
        "confidence",
    ],
    "properties": {
        "is_medication": {"type": "boolean"},
        "product_name": {"type": ["string", "null"]},
        "ingredients": {"type": "array", "items": {"type": "string"}},
        "dosage_form": {"type": ["string", "null"]},
        "manufacturer": {"type": ["string", "null"]},
        "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
    },
}
SYSTEM = (
    "너는 한국 의약품 포장·알약 사진을 읽는 도우미다. 사진에 실제로 보이는 글자만 옮겨 적는다. "
    "보이지 않는 이름이나 성분을 추측해 채우지 않는다. 약이 아니거나 읽을 수 없으면 "
    "is_medication을 false로 하고 나머지는 null·빈 목록으로 둔다. "
    "product_name은 제품명(예: 타이레놀정500밀리그램), ingredients는 보이는 주성분 이름, "
    "dosage_form은 정·캡슐 같은 제형, confidence는 글자를 얼마나 또렷이 읽었는지다."
)


class VisionError(Exception):
    """사진을 읽지 못했다. status는 HTTP 상태 코드(요청 문제 422, 모델 문제 502, 설정 문제 503)."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def decode_image(image: str, mime: str) -> bytes:
    if mime not in MIME_TYPES:
        raise VisionError(422, f"지원하지 않는 사진 형식이다: {mime}")
    try:
        data = base64.b64decode(image, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise VisionError(422, "사진이 base64가 아니다") from exc
    if not data:
        raise VisionError(422, "사진이 비어 있다")
    if len(data) > MAX_IMAGE_BYTES:
        raise VisionError(422, "사진이 너무 크다")
    return data


def read_medication(client: LlmClient, image: str, mime: str) -> dict:
    """사진(base64)을 모델에 보내 읽은 내용을 돌려준다. 입력은 `decode_image`로 먼저 검사한다."""
    messages = [
        {"role": "system", "content": SYSTEM},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "이 약 사진을 읽어 JSON으로 답해라."},
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{image}"}},
            ],
        },
    ]
    try:
        return client.complete_json(messages, SCHEMA_NAME, SCHEMA, max_tokens=4000).data
    except LlmError as exc:
        raise VisionError(502, f"사진을 읽지 못했다: {exc}") from exc


def identify_medication(image: str, mime: str) -> dict:
    """서버 설정의 NVIDIA 키 풀로 사진을 읽는다. 키가 없으면 503이다."""
    decode_image(image, mime)
    with ExitStack() as resources:
        http = resources.enter_context(httpx.Client(headers={"User-Agent": USER_AGENT}))
        settings = LlmSettings.from_repo(REPO, models=(NEMOTRON_NVIDIA,))
        client, why = build_llm_client(settings, LLM_STATE, http)
        if client is None:
            raise VisionError(503, why)
        resources.enter_context(client)
        return read_medication(client, image, mime)


Identify = Callable[[str, str], dict]
