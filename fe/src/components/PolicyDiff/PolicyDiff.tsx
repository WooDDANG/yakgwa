import type { PolicyDiffFile } from "../../features/maintenance/types";

const kindLabels = {
  ADDED: "파일 추가",
  REMOVED: "파일 삭제",
  MODIFIED: "수정",
};

const shown = (value: unknown) =>
  value === null
    ? "(없음)"
    : typeof value === "string"
      ? value
      : JSON.stringify(value);

const kindTone = {
  ADDED: "text-green-700 dark:text-green-400",
  REMOVED: "text-red-700 dark:text-red-400",
  MODIFIED: "",
};

const lineClass = "my-0 block rounded px-1.5 py-0.5 font-mono no-underline";

/** 정책 파일마다 필드별 변경 표. git diff처럼 삭제는 빨강 `-`, 추가는 초록 `+`로 보여 준다. */
function PolicyDiff({ files }: { files: PolicyDiffFile[] }) {
  if (files.length === 0) {
    return <p className="!m-0 text-sm/normal">바뀐 내용이 없어요.</p>;
  }
  return (
    <div className="grid gap-3">
      {files.map((file) => (
        <table
          key={file.file}
          className="w-full border-collapse text-left text-sm/normal break-all"
          aria-label={`${file.id} 정책 diff`}
        >
          <caption className={`text-left font-semibold ${kindTone[file.kind]}`}>
            {file.id} · {kindLabels[file.kind]}
          </caption>
          <thead>
            <tr>
              <th className="p-1">필드</th>
              <th className="p-1">변경</th>
            </tr>
          </thead>
          <tbody>
            {file.fields.map((field, index) => (
              <tr
                key={index}
                className="border-0 border-t border-solid border-border"
              >
                <td className="p-1 align-top">{field.path}</td>
                <td className="p-1">
                  {field.before !== null && (
                    <del
                      className={`${lineClass} bg-red-500/15 text-red-800 dark:text-red-300`}
                    >
                      <span aria-hidden>- </span>
                      {shown(field.before)}
                    </del>
                  )}
                  {field.after !== null && (
                    <ins
                      className={`${lineClass} bg-green-500/15 text-green-800 dark:text-green-300`}
                    >
                      <span aria-hidden>+ </span>
                      {shown(field.after)}
                    </ins>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

export default PolicyDiff;
