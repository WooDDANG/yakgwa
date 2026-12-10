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

/** 정책 파일마다 필드별 이전 → 이후 표. */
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
          <caption className="text-left font-semibold">
            {file.id} · {kindLabels[file.kind]}
          </caption>
          <thead>
            <tr>
              <th className="p-1">필드</th>
              <th className="p-1">이전 → 이후</th>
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
                  {shown(field.before)} → {shown(field.after)}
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
