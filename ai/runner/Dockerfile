# 패치 검증용 일회용 컨테이너(팀 AI 계획서 5.2절의 Sandbox Runner).
# ai/patcher/runner.py가 --network=none, 읽기 전용 루트, 비특권 사용자, 메모리·프로세스 한도로
# 띄우고 끝나면 지운다(--rm). 비밀값이나 환경 변수는 넣지 않는다.
FROM node:24-slim

WORKDIR /opt/runner
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts && npm cache clean --force
COPY validate.sh impact.mjs ./scripts/

USER node
ENTRYPOINT ["sh", "/opt/runner/scripts/validate.sh"]
