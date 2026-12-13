"""약 사진 읽기: 입력 검사와 모델 호출·오류 변환(실제 모델 호출 없음)."""

import base64

import pytest
from fastapi.testclient import TestClient

from api.app import create_app
from api.vision import MAX_IMAGE_BYTES, VisionError, decode_image, read_medication
from llm.client import LlmAnswer, LlmError

PNG = base64.b64encode(b"\x89PNG-fake").decode()


class FakeClient:
    def __init__(self, data=None, error=None):
        self.data, self.error, self.messages = data, error, None

    def complete_json(self, messages, name, schema, max_tokens=0):
        self.messages = messages
        if self.error:
            raise self.error
        return LlmAnswer(data=self.data, model="m", served_by="m")


def test_decode_image_rejects_bad_input():
    for image, mime in [(PNG, "image/gif"), ("not base64!!", "image/png"), ("", "image/png")]:
        with pytest.raises(VisionError) as caught:
            decode_image(image, mime)
        assert caught.value.status == 422
    big = base64.b64encode(b"x" * (MAX_IMAGE_BYTES + 1)).decode()
    with pytest.raises(VisionError):
        decode_image(big, "image/jpeg")
    assert decode_image(PNG, "image/png")


def test_read_medication_sends_image_as_data_url():
    client = FakeClient({"is_medication": True, "product_name": "타이레놀정"})
    data = read_medication(client, PNG, "image/png")
    assert data["product_name"] == "타이레놀정"
    part = client.messages[1]["content"][1]
    assert part["image_url"]["url"] == f"data:image/png;base64,{PNG}"


def test_read_medication_maps_model_failure_to_502():
    with pytest.raises(VisionError) as caught:
        read_medication(FakeClient(error=LlmError("x")), PNG, "image/png")
    assert caught.value.status == 502


def api(identify):
    app = create_app(manager=None, token="t", watch=False, identify=identify)
    return TestClient(app, headers={"x-internal-token": "t"})


def test_endpoint_returns_reading_and_maps_errors():
    ok = api(lambda image, mime: {"is_medication": True}).post(
        "/vision/medication", json={"image": PNG, "mime": "image/png"}
    )
    assert ok.status_code == 200 and ok.json() == {"is_medication": True}

    def refuse(image, mime):
        raise VisionError(503, "키 없음")

    assert (
        api(refuse).post("/vision/medication", json={"image": PNG, "mime": "image/png"}).status_code
        == 503
    )
    assert api(refuse).post("/vision/medication", json={"image": 1}).status_code == 422
