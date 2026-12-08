import type { ReactNode } from "react";

// 이전·현재 문장에서 달라진 낱말만 칠한다. 일본어도 나눌 수 있게 Intl.Segmenter로 낱말을 가른다.
const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
const tokens = (text: string) =>
  [...segmenter.segment(text)].map(({ segment }) => segment);

/** 두 문장의 공통 부분(LCS)에 없는 낱말의 자리를 돌려준다. */
function differences(before: string[], after: string[]) {
  const table = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0)
  );
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i]![j] =
        before[i] === after[j]
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const removed = new Set<number>();
  const added = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) removed.add(i++);
    else added.add(j++);
  }
  while (i < before.length) removed.add(i++);
  while (j < after.length) added.add(j++);
  return { removed, added };
}

const lineClassName = "!m-0 !leading-normal !text-ink";
const labelClassName = "mr-2 text-xs text-muted";
const removedClassName =
  "rounded-sm bg-danger-bg px-0.5 text-danger line-through";
const addedClassName = "rounded-sm bg-mint px-0.5 font-semibold text-teal";

function Words({
  words,
  marked,
  className,
}: {
  words: string[];
  marked?: Set<number>;
  className: string;
}): ReactNode {
  return words.map((word, index) =>
    (!marked || marked.has(index)) && word.trim() !== "" ? (
      <mark key={index} className={className}>
        {word}
      </mark>
    ) : (
      <span key={index}>{word}</span>
    )
  );
}

/** 이전·현재 문장의 차이를 한 번 계산해 줄마다 달라진 낱말만 표시한다. */
function WordDiff({
  previous,
  current,
}: {
  previous: string | null;
  current: string | null;
}) {
  if (previous !== null && current !== null) {
    const before = tokens(previous);
    const after = tokens(current);
    const { removed, added } = differences(before, after);
    return (
      <>
        <p className={lineClassName}>
          <span className={labelClassName}>이전</span>
          <Words words={before} marked={removed} className={removedClassName} />
        </p>
        <p className={lineClassName}>
          <span className={labelClassName}>현재</span>
          <Words words={after} marked={added} className={addedClassName} />
        </p>
      </>
    );
  }
  if (current !== null) {
    return (
      <p className={lineClassName}>
        <span className={labelClassName}>새로 생김</span>
        {current}
      </p>
    );
  }
  return (
    <p className={lineClassName}>
      <span className={labelClassName}>없어짐</span>
      <Words words={tokens(previous ?? "")} className={removedClassName} />
    </p>
  );
}

export default WordDiff;
