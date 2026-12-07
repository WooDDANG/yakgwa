# 실제 모노레포 검증용 일회용 컨테이너(#289). 빌드 맥락은 저장소 루트다.
#   uv run python -m patcher build-repo-runner(ai/에서; 이미지 정의 해시 라벨을 붙여 docker build를 부른다)
# 저장소의 pnpm-lock.yaml로 루트와 BE 의존성만 설치해 둔다(빌드할 때만 네트워크를 쓴다).
# ai/patcher/runner.py의 RepoRunner가 --network=none, 읽기 전용 루트, 비특권 사용자, 메모리·CPU·프로세스
# 한도로 띄우고 끝나면 지운다(--rm). 수정안이 적용된 저장소 사본은 /opt/runner/work에 붙인다.
# 비밀값은 넣지 않는다(repo.Dockerfile.dockerignore가 의존성 정의 파일과 검증 스크립트만 들인다).
FROM node:22-slim

# BE 정책 시험 중 커밋에서 정책 원본을 읽는 시험이 git을 쓴다
RUN apt-get update \
  && apt-get install -y --no-install-recommends git \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.23.0 --no-audit --no-fund && npm cache clean --force

WORKDIR /opt/repo
# 의존성 정의와 lockfile(정본), BE 설치 후 스크립트(prisma generate)가 읽는 Prisma 설정
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY fe/package.json fe/
COPY be/package.json be/prisma-env.ts be/prisma7.config.ts be/prisma-debug.config.ts be/
COPY be/prisma be/prisma
RUN pnpm install --frozen-lockfile --filter yakgwa --filter @yakgwa/be \
  && pnpm store prune && rm -rf /root/.cache /root/.local/share/pnpm

COPY ai/runner/repo-validate.sh ai/runner/policy-load.mts /opt/runner/scripts/

USER node
ENTRYPOINT ["sh", "/opt/runner/scripts/repo-validate.sh"]
