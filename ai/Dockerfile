# AI 유지보수 실행 API 이미지(내부망 전용). 빌드 컨텍스트는 저장소 루트다: docker build -f ai/Dockerfile .
# 점검기는 저장소 레이아웃(data/policies, contracts)을 읽으므로 ai/와 함께 둔다.
FROM python:3.13-slim

COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY ai/pyproject.toml ai/uv.lock ai/.python-version ./ai/
RUN cd ai && uv sync --locked --no-dev
COPY ai ./ai
COPY contracts ./contracts
COPY data ./data

WORKDIR /app/ai
EXPOSE 8000
# 실행 결과를 쓰는 폴더만 쓰기 가능하게 둔다(전체 chown은 이미지가 두 배가 된다).
# data/snapshots/_llm에는 LLM 키 풀·호출 스케줄러 상태(sqlite)가 쌓이므로 이것도 쓰기 가능해야 한다.
RUN useradd --create-home app && mkdir -p /app/reports /app/data/snapshots && chown app /app/reports /app/data/snapshots
USER app
# 컨테이너 밖에서 받아야 하므로 0.0.0.0이다. 포트는 보안 그룹으로 BE에게만 연다.
CMD [".venv/bin/python", "-m", "api", "--host", "0.0.0.0"]
