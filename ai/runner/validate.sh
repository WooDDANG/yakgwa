#!/bin/sh
# 일회용 검증 컨테이너 안에서 돈다: 서식 → 타입 검사 → 시험 → 대표 입력 판정.
# 작업 공간은 /opt/runner/work(호스트가 만든 임시 복사본)이고, 결과는 그 아래 .results/에 쓴다.
cd /opt/runner/work || exit 2
bin=/opt/runner/node_modules/.bin
mkdir -p .results

# 에이전트가 쓰거나 하네스가 만든 파일만 저장소 서식(Prettier)으로 맞춘다
if [ -s .harness/format-files.txt ]; then
  xargs -d '\n' "$bin/prettier" --write < .harness/format-files.txt > .results/prettier.txt 2>&1
  echo $? > .results/prettier.code
fi

"$bin/tsc" -p tsconfig.json --pretty false > .results/tsc.txt 2>&1
echo $? > .results/tsc.code

"$bin/vitest" run --reporter=json --outputFile=.results/vitest.json > .results/vitest.log 2>&1
echo $? > .results/vitest.code

node /opt/runner/scripts/impact.mjs > .results/impact.json 2> .results/impact.err
echo $? > .results/impact.code
