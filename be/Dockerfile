# BE 이미지. 빌드 컨텍스트는 저장소 루트다: docker build -f be/Dockerfile .
# 같은 이미지로 서버(기본)와 일회성 작업(마이그레이션·정책 적재)을 모두 돌린다.
FROM node:22-slim

RUN corepack enable \
 && apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# postinstall이 prisma generate를 돌리므로 스키마를 의존성 설치보다 먼저 둔다.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY be ./be
COPY fe/package.json ./fe/package.json
COPY contracts ./contracts
COPY data ./data
# prisma CLI(마이그레이션)가 devDependency라 개발 의존성까지 설치한다.
RUN pnpm install --frozen-lockfile --filter "be..." \
 && pnpm --filter be run build

ENV NODE_ENV=production
WORKDIR /app/be
EXPOSE 3000
USER node
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.BE_PORT||3000)+'/api/countries').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server.js"]
