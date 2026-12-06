import type { Evidence } from "../../features/assessment/types";

// 판정 근거의 공식 원문 링크. 같은 원문·위치는 한 번만 보여 준다.
function EvidenceLinks({ evidence }: { evidence: Evidence[] }) {
  const unique = evidence.filter(
    (item, index) =>
      evidence.findIndex(
        ({ url, locator }) => url === item.url && locator === item.locator
      ) === index
  );
  if (unique.length === 0) return null;

  return (
    <ul className="m-0 mt-2 grid list-none gap-1 p-0">
      {unique.map(({ url, locator, authority, checkedOn }) => (
        <li key={`${url}#${locator}`} className="text-xs/normal text-muted">
          <a
            className="font-semibold text-teal underline-offset-2 hover:underline"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {authority ?? "공식 원문"} · {locator}
          </a>
          {checkedOn && <span> (확인일 {checkedOn})</span>}
        </li>
      ))}
    </ul>
  );
}

export default EvidenceLinks;
