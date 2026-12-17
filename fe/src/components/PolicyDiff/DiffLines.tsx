const lineClass = "my-0 block rounded px-1.5 py-0.5 font-mono no-underline";

/** git diff처럼 삭제는 빨강 `-`, 추가는 초록 `+` 줄로 보여 준다. null·빈 쪽은 줄을 그리지 않는다. */
function DiffLines({
  before,
  after,
}: {
  before: string | null;
  after: string | null;
}) {
  return (
    <>
      {before !== null && (
        <del
          className={`${lineClass} bg-red-500/15 text-red-800 dark:text-red-300`}
        >
          <span aria-hidden>- </span>
          {before}
        </del>
      )}
      {after !== null && (
        <ins
          className={`${lineClass} bg-green-500/15 text-green-800 dark:text-green-300`}
        >
          <span aria-hidden>+ </span>
          {after}
        </ins>
      )}
    </>
  );
}

export default DiffLines;
