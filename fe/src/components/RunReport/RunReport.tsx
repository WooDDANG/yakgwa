import type {
  LogicType,
  LogicTypeName,
  MaintenanceReport,
} from "../../features/maintenance/types";

const heading = "m-0 mb-1 text-sm/normal font-bold";

const named = ({ id, nameKo }: LogicTypeName) =>
  id === null ? "없음" : `${nameKo ?? id} (${id})`;

function LogicTypeLines({ type }: { type: LogicType }) {
  const byAi = type.chosenBy === "AI";
  return (
    <>
      <p className="!m-0">
        로직 유형: {named(type)} · {byAi ? "AI 선택" : "대응표"}
      </p>
      {byAi && <p className="!m-0">고른 까닭: {type.reason ?? "비어 있음"}</p>}
      {type.mismatch && (
        <p className="!m-0 font-semibold">
          대응표와 다름: {type.mapped.map(named).join(", ")}
        </p>
      )}
    </>
  );
}

/**
 * JSON 변경 보고서. `shown`은 위쪽 카드(출처 점검·공식 근거)에 이미 보인 문장이라 다시 적지 않는다.
 * 제목은 화면 제목에 쓰므로 여기서는 보여 주지 않는다.
 */
function RunReport({
  report,
  shown,
}: {
  report: MaintenanceReport;
  shown: string[];
}) {
  const fresh = (text: string | null) =>
    text !== null && !shown.some((seen) => seen.includes(text)) ? text : null;
  return (
    <div className="grid gap-3 text-sm/normal">
      <p className="!m-0">{report.summary}</p>
      {report.changes.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0" aria-label="변경 목록">
          {report.changes.map((change, index) => {
            const previous = fresh(change.previous);
            const current = fresh(change.current);
            return (
              <li
                key={index}
                className="rounded-[12px] border border-solid border-border px-3 py-2"
              >
                <p className="!m-0 font-semibold">
                  {change.id} · {change.status} · {change.route}
                </p>
                {previous && <p className="!m-0">이전: {previous}</p>}
                {current && <p className="!m-0">현재: {current}</p>}
                {change.reason && <p className="!m-0">까닭: {change.reason}</p>}
                {change.logicType && <LogicTypeLines type={change.logicType} />}
              </li>
            );
          })}
        </ul>
      )}
      {report.humanChecks.length > 0 && (
        <div>
          <h3 className={heading}>사람이 볼 것</h3>
          <ul className="m-0 pl-5">
            {report.humanChecks.map((check, index) => (
              <li key={index}>{check}</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h3 className={heading}>다음 단계</h3>
        <p className="!m-0">{report.nextStep}</p>
      </div>
    </div>
  );
}

export default RunReport;
