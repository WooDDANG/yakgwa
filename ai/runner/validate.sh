#!/bin/sh
# 일회용 검증 컨테이너 안에서 돈다: 서식 → 타입 검사 → 대표 입력 판정 → 시험.
# 작업 공간은 /opt/runner/work(호스트가 만든 임시 복사본)이고, 결과는 그 아래 .results/에 쓴다.
# 대표 입력 판정을 시험보다 먼저 돌려, 모델이 쓴 시험이 작업 공간을 바꿔도 판정 결과에 닿지 않게 한다.
# 독립 정답 평가는 이 스크립트가 아니라 읽기 전용 작업 공간에서 impact.mjs만 따로 돌린다(runner.evaluate).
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

node /opt/runner/scripts/impact.mjs > .results/impact.json 2> .results/impact.err
echo $? > .results/impact.code

"$bin/vitest" run --reporter=json --outputFile=.results/vitest.json > .results/vitest.log 2>&1
echo $? > .results/vitest.code
