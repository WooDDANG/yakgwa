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

function Words({
  words,
  marked,
  className,
}: {
  words: string[];
  marked: Set<number>;
  className: string;
}): ReactNode {
  return words.map((word, index) =>
    marked.has(index) && word.trim() !== "" ? (
      <mark key={index} className={className}>
        {word}
      </mark>
    ) : (
      <span key={index}>{word}</span>
    )
  );
}

/** 이전 문장. 현재 문장에 없는 낱말에 취소선을 긋는다. */
export function PreviousText({
  previous,
  current,
}: {
  previous: string;
  current: string;
}) {
  const words = tokens(previous);
  const { removed } = differences(words, tokens(current));
  return (
    <Words
      words={words}
      marked={removed}
      className="rounded-sm bg-danger-bg px-0.5 text-danger line-through"
    />
  );
}

/** 현재 문장. 이전 문장에 없던 낱말을 강조한다. */
export function CurrentText({
  previous,
  current,
}: {
  previous: string;
  current: string;
}) {
  const words = tokens(current);
  const { added } = differences(tokens(previous), words);
  return (
    <Words
      words={words}
      marked={added}
      className="rounded-sm bg-mint px-0.5 font-semibold text-teal"
    />
  );
}
