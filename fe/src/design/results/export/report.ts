import type { DemoPass, DemoSession } from "../../model/types";
import { countryOf } from "../../model/catalog";
import {
  statusOrder,
  statusPresentation,
  resultStatusOf,
} from "../statusPresentation";
import { resultDetailsOf, resultEvidenceOf } from "../resultDetails";

function country(code: string) {
  return (
    countryOf(code) ?? {
      code,
      code3: code,
      name: code === "KR" ? "대한민국" : code === "JP" ? "일본" : code,
    }
  );
}
export function createReport(
  { trip, medications, createdAt, metadata }: DemoPass,
  session: DemoSession
) {
  const origin = country(trip.origin),
    destination = country(trip.destination);
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
  }).format(new Date(createdAt));
  const rows = medications
    .map((m) => {
      const item = trip.items.find((i) => i.medicationId === m.id);
      const group = resultStatusOf(m.status);
      const quantity = item?.quantity
        ? item.quantity + (item.unit || m.unit)
        : "미입력";
      const details = resultDetailsOf(m);
      const reasons = [
        ...details.prohibitedReasons,
        ...details.reviewReasons,
        ...details.otherReasons,
      ];
      return {
        name: m.name,
        ingredient: m.ingredient,
        quantity,
        group,
        label: statusPresentation[group].label,
        decision: m.displayLabel,
        reason: m.reason,
        action: m.nextAction,
        procedure: details.documents,
        detail: reasons
          .map((r) => [r.title, r.description].filter(Boolean).join(" · "))
          .join("\n"),
      };
    })
    .sort(
      (a, b) => statusOrder.indexOf(a.group) - statusOrder.indexOf(b.group)
    );
  const counts = statusOrder.map((group) => ({
    label: statusPresentation[group].label,
    count: rows.filter((row) => row.group === group).length,
  }));
  const scope: [string, string][] = [];
  if (metadata?.scope) {
    scope.push(
      ["적용 대상", metadata.scope.included.join(" · ")],
      ["제외 대상", metadata.scope.excluded]
    );
  }
  const areas = {
    CUSTOMS: "세관",
    PHARMACEUTICAL: "의약품",
    CONTROLLED_SUBSTANCE: "통제 성분",
  };
  const statuses = {
    REVIEWED: "검토함",
    PARTIAL: "일부 검토",
    UNSUPPORTED: "검토 안 함",
    STALE: "최신 아님",
  };
  for (const a of metadata?.coverage?.areas ?? [])
    scope.push([
      areas[a.area],
      [statuses[a.status], a.limitation].filter(Boolean).join(" · "),
    ]);
  if (!metadata?.scope || !metadata.coverage)
    scope.push([
      "참고",
      "이 기록에는 적용 범위 또는 판정 한계 정보가 없습니다.",
    ]);
  const evidence = resultEvidenceOf([
    ...(metadata?.referenceSources ?? []),
    ...medications.flatMap((m) => m.evidence),
  ]);
  const sources = Array.from(
    new Map(
      evidence.map((e) => [
        JSON.stringify([e.title, e.url]),
        {
          title: e.title,
          url: e.url && /^https?:\/\//i.test(e.url) ? e.url : undefined,
        },
      ])
    ).values()
  );
  return {
    title: "약 봉투별 반입 조회 결과",
    date,
    origin,
    destination,
    filename: [
      "약과",
      origin.code === "KR" ? "한국" : origin.name,
      destination.name,
      "반입조회",
      date,
    ]
      .join("_")
      .replace(/[\\/:*?"<>|]/g, "_"),
    member: session === "member" ? "회원" : "비회원",
    reviewed: metadata?.reviewedOn || "미제공",
    disclaimer:
      metadata?.disclaimer ||
      "이 결과는 여행 준비를 위한 참고 정보이며 공식 반입 허가를 대신하지 않습니다.",
    legal: "법적·의학적 자문이나 공식 통관 허가를 제공하지 않습니다.",
    versions: [
      ["정책 버전", metadata?.policyVersion || "미제공"],
      ["품목 데이터", metadata?.medicationDataVersion || "미제공"],
    ],
    rows,
    counts,
    scope,
    sources,
  };
}
export type Report = ReturnType<typeof createReport>;
