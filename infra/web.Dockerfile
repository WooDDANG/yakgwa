# FE 빌드 + Caddy. 빌드 컨텍스트는 저장소 루트: docker build -f infra/web.Dockerfile .
# 루트 .dockerignore는 fe/src를 빼므로, 같은 이름의 web.Dockerfile.dockerignore가 대신 쓰인다.
FROM node:22-slim AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY fe ./fe
COPY be/package.json ./be/package.json
COPY contracts ./contracts
RUN pnpm install --frozen-lockfile --filter "fe..." --ignore-scripts \
 && pnpm --filter fe build

FROM caddy:2
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/fe/dist /srv
