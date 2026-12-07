#!/bin/sh
# 실제 모노레포 검증 컨테이너 안에서 돈다(#289):
#   의존성 대조 → 서식 → Prisma Client 생성 → BE 타입 검사 → 정책 적재 검증 → BE 정책 시험.
# 작업 공간은 /opt/runner/work(호스트가 만든, 수정안이 적용된 저장소 사본)이고 결과는 .results/에 쓴다.
# 의존성은 이미지를 만들 때 저장소 lockfile로 /opt/repo에 설치한 것을 링크해 쓴다(네트워크 없음).
# 정책 적재 검증을 시험보다 먼저 돌려, 모델이 쓴 시험이 작업 공간을 바꿔도 적재 결과에 닿지 않게 한다.
work=/opt/runner/work
deps=/opt/repo
scripts=/opt/runner/scripts
cd "$work" || exit 2
mkdir -p .results
# 쓰기 가능한 곳은 /tmp(tmpfs)뿐이다. 도구 캐시와 Prisma 업데이트 확인(네트워크)을 끈다.
export HOME=/tmp CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1

# 이미지에 설치한 의존성이 사본의 lockfile·package.json과 같아야 실제 의존성으로 검증한 것이다
: > .results/deps.txt
for file in pnpm-lock.yaml pnpm-workspace.yaml package.json be/package.json; do
  cmp -s "$work/$file" "$deps/$file" || echo "$file" >> .results/deps.txt
done
if [ -s .results/deps.txt ]; then echo 1; else echo 0; fi > .results/deps.code

ln -sfn "$deps/node_modules" "$work/node_modules"
ln -sfn "$deps/be/node_modules" "$work/be/node_modules"
bin="$deps/node_modules/.bin"
bebin="$deps/be/node_modules/.bin"

# 에이전트가 쓰거나 하네스가 만든 파일만 저장소 서식(Prettier)으로 맞춘다
if [ -s .harness/format-files.txt ]; then
  xargs -d '\n' "$bin/prettier" --write < .harness/format-files.txt > .results/prettier.txt 2>&1
  echo $? > .results/prettier.code
fi

cd "$work/be" || exit 2
{ "$bebin/prisma" generate && "$bebin/prisma" generate --config prisma-debug.config.ts; } \
  > "$work/.results/generate.txt" 2>&1
echo $? > "$work/.results/generate.code"

"$bebin/tsc" --noEmit -p tsconfig.json --pretty false > "$work/.results/tsc.txt" 2>&1
echo $? > "$work/.results/tsc.code"

"$bebin/tsx" "$scripts/policy-load.mts" "$work" > "$work/.results/policy-load.json" 2> "$work/.results/policy-load.err"
echo $? > "$work/.results/policy-load.code"

# 루트 test:policy와 같은 범위: MySQL 시험과 독립 정답 평가 시험은 돌리지 않는다
"$bebin/vitest" run tests \
  --exclude 'tests/**/*-mysql.test.ts' --exclude 'tests/evaluation/**' \
  --reporter=json --outputFile="$work/.results/vitest.json" > "$work/.results/vitest.log" 2>&1
echo $? > "$work/.results/vitest.code"
