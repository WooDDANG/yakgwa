import shutil
from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def jp_sample(tmp_path):
    """표본 원본(raw/)을 임시 작업 폴더에 복사해 돌려준다. 결과는 tmp_path/normalized에 생긴다."""
    shutil.copytree(FIXTURES / "jp" / "raw", tmp_path / "raw")
    return tmp_path


@pytest.fixture
def mfds_sample(tmp_path):
    shutil.copytree(FIXTURES / "mfds" / "raw", tmp_path / "raw")
    return tmp_path
