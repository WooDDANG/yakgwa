import { z } from "zod";
import {
  applyModes,
  findingKinds,
  sourceCheckStatuses,
  type ApplyMode,
  type FindingKind,
  type RunSnapshotView,
  type SourceCheckFinding,
  type SourceCheckStatus,
  type SourceCheckView,
  type SourceDocumentView,
  type SourceVersionView,
} from "../entity/maintenance-run-view.js";

// AI 출처 점검 내역(contracts/source-check-summary.schema.json)을 운영자 화면용으로 바꾼다.
// 분류·상태·해시 같은 코드값은 모델을 부르지 않고 여기 고정 문구로 문장을 만든다. 같은 값은 늘 같은
// 문장이 된다. 모델이 쓴 문장(요약·이유·번역)은 그대로 옮긴다. 저장된 원문을 믿지 않고 출처마다,
// 구간마다 따로 읽어 한 항목이 모양에 맞지 않아도 나머지는 보여 준다.

const statusLabels: Record<SourceCheckStatus, string> = {
  changed: "원문 본문이 바뀌었어요",
  unchanged: "원문이 이전 판과 같아요",
  not_modified: "출처 서버가 바뀐 것이 없다고 답했어요",
  noise_only: "서식이나 날짜 표기만 달라지고 본문은 같아요",
  baseline: "처음 저장한 원문이라 비교할 이전 판이 없어요",
  error: "원문을 가져오지 못해 비교하지 못했어요",
};

const kindLabels: Record<FindingKind, string> = {
  NEW_RULE: "새 규칙이 생겼어요",
  VALUE_CHANGED: "규칙의 기준값이 바뀌었어요",
  RULE_REMOVED: "규칙이 없어졌어요",
  WORDING_ONLY: "문구만 바뀌고 규정의 뜻은 같아요",
  NOT_A_RULE: "규정이 아닌 안내 내용이 바뀌었어요",
  NEEDS_REVIEW: "AI가 자동으로 판단하지 않고 사람 확인으로 넘겼어요",
};

/** 분류별로 AI가 규정의 뜻이 바뀌었다고 보았는지. 사람에게 넘긴 구간은 판단하지 않았다. */
const meaningChangedByKind: Record<FindingKind, boolean | null> = {
  NEW_RULE: true,
  VALUE_CHANGED: true,
  RULE_REMOVED: true,
  WORDING_ONLY: false,
  NOT_A_RULE: false,
  NEEDS_REVIEW: null,
};

const applyModeLabels: Record<ApplyMode, string> = {
  DATA: "기존 규칙 유형 그대로 정책 데이터만 고치면 돼요",
  CODE_REQUIRED:
    "판단 엔진에 없는 조건이라 사람이 엔진에 새 규칙 유형(코드)을 더해야 해요",
  CODE_PATCH: "AI가 정책 코드 수정안을 만들었어요(데모 대상)",
};

const noChecksLabel = "이 실행은 출처 점검 내역을 남기지 않았어요";
const unreadableLabel = "이 출처의 점검 내역을 읽지 못했어요";

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const optionalText = z.string().nullish();

const finding = z.object({
  kind: z.enum(findingKinds),
  locator: optionalText,
  previous_text: optionalText,
  current_text: optionalText,
  current_text_ko: optionalText,
  reason_ko: optionalText,
  apply_mode: z.enum(applyModes).nullish(),
  change_id: optionalText,
});

const sourceCheck = z.object({
  source_id: z.string().min(1),
  status: z.enum(sourceCheckStatuses),
  previous_hash: sha256.nullish(),
  current_hash: sha256.nullish(),
  summary_ko: optionalText,
  findings: z.array(z.unknown()).optional(),
});

const summaryShape = z.object({ sources: z.array(z.unknown()) });

function toFinding(raw: unknown): SourceCheckFinding[] {
  const parsed = finding.safeParse(raw);
  if (!parsed.success) return [];
  const item = parsed.data;
  const applyMode = item.apply_mode ?? null;
  return [
    {
      kind: item.kind,
      kindLabel: kindLabels[item.kind],
      meaningChanged: meaningChangedByKind[item.kind],
      locator: item.locator ?? null,
      previousText: item.previous_text ?? null,
      currentText: item.current_text ?? null,
      currentTextKo: item.current_text_ko ?? null,
      reason: item.reason_ko ?? null,
      applyMode,
      applyModeLabel: applyMode ? applyModeLabels[applyMode] : null,
      changeId: item.change_id ?? null,
    },
  ];
}

/** 해시를 그 출처 안의 버전 번호로 가리킨다. BE에 없는 스냅샷이면 번호 없이 해시 앞자리만 쓴다. */
function versionOf(
  hash: string | null | undefined,
  document: SourceDocumentView | undefined
): SourceVersionView | null {
  if (!hash) return null;
  // 같은 내용이 다시 확보돼도 처음 확보한 때의 번호와 시각을 쓴다. 내용이 이전 판으로 되돌아간 경우
  // (A → B → A)에도 A는 처음 번호(v1)로 센다.
  const known: SourceDocumentView["snapshots"] = [];
  for (const item of document?.snapshots ?? []) {
    if (!known.some(({ sha256 }) => sha256 === item.sha256)) known.push(item);
  }
  const index = known.findIndex((item) => item.sha256 === hash);
  const short = hash.slice(0, 8);
  return index < 0
    ? { number: null, sha256: hash, capturedAt: null, label: `원문 ${short}` }
    : {
        number: index + 1,
        sha256: hash,
        capturedAt: known[index]!.capturedAt,
        label: `v${index + 1} (${short})`,
      };
}

function shortLabel(version: SourceVersionView) {
  return version.number === null ? version.label : `v${version.number}`;
}

/** 이전·현재 버전을 한 줄로 쓴다. 예: `v3 → v4`, `v4 그대로` */
function versionLabel(
  previous: SourceVersionView | null,
  current: SourceVersionView | null
) {
  if (!previous && !current) return "비교한 원문이 없어요";
  if (!previous) return `${shortLabel(current!)} 처음 저장`;
  if (!current) return `${shortLabel(previous)} 이후 원문을 받지 못함`;
  return previous.sha256 === current.sha256
    ? `${shortLabel(current)} 그대로`
    : `${shortLabel(previous)} → ${shortLabel(current)}`;
}

function view(
  sourceId: string,
  documents: Map<string, SourceDocumentView>,
  check: {
    status: SourceCheckStatus | null;
    previousHash: string | null | undefined;
    currentHash: string | null | undefined;
    summary: string | null;
    findings: SourceCheckFinding[];
    statusLabel?: string;
    versionLabel?: string;
  }
): SourceCheckView {
  const document = documents.get(sourceId);
  const previousVersion = versionOf(check.previousHash, document);
  const currentVersion = versionOf(check.currentHash, document);
  return {
    sourceId,
    authority: document?.authority ?? null,
    sourceUrl: document?.url ?? null,
    status: check.status,
    statusLabel:
      check.statusLabel ??
      (check.status ? statusLabels[check.status] : noChecksLabel),
    previousVersion,
    currentVersion,
    versionLabel:
      check.versionLabel ?? versionLabel(previousVersion, currentVersion),
    summary: check.summary,
    findings: check.findings,
  };
}

/**
 * 실행의 출처 점검 내역. 하네스가 내역을 주었으면 그것을 따르고(변경 없던 출처 포함), 주지 않은
 * 실행은 비교한 스냅샷(`RunSnapshot`)만으로 출처마다 버전 변화를 보여 준다.
 */
export function summarizeSourceChecks(
  sourceChecksJson: unknown,
  snapshots: RunSnapshotView[],
  sourceDocuments: SourceDocumentView[]
): SourceCheckView[] {
  const documents = new Map(sourceDocuments.map((item) => [item.id, item]));
  const shape = summaryShape.safeParse(sourceChecksJson);
  if (shape.success) {
    const seen = new Set<string>();
    return shape.data.sources.flatMap((raw) => {
      const parsed = sourceCheck.safeParse(raw);
      if (!parsed.success) {
        // 모양이 틀려도 출처 ID를 읽을 수 있으면 목록에서 빠뜨리지 않고 읽지 못했다고 보여 준다.
        const id = (raw as { source_id?: unknown } | null)?.source_id;
        if (typeof id !== "string" || id === "" || seen.has(id)) return [];
        seen.add(id);
        return [
          view(id, documents, {
            status: null,
            previousHash: null,
            currentHash: null,
            summary: null,
            findings: [],
            statusLabel: unreadableLabel,
            versionLabel: "버전을 알 수 없어요",
          }),
        ];
      }
      if (seen.has(parsed.data.source_id)) return [];
      const item = parsed.data;
      seen.add(item.source_id);
      return [
        view(item.source_id, documents, {
          status: item.status,
          previousHash: item.previous_hash,
          currentHash: item.current_hash,
          summary: item.summary_ko ?? null,
          findings: (item.findings ?? []).flatMap(toFinding),
        }),
      ];
    });
  }

  const bySource = new Map<string, { previous?: string; current?: string }>();
  for (const snapshot of snapshots) {
    const entry = bySource.get(snapshot.sourceId) ?? {};
    if (snapshot.role === "PREVIOUS") entry.previous = snapshot.sha256;
    else entry.current = snapshot.sha256;
    bySource.set(snapshot.sourceId, entry);
  }
  return [...bySource].map(([sourceId, { previous, current }]) => {
    // 해시가 다르다는 것만 알고 본문이 바뀌었는지는 모르므로 점검기 상태 문구를 쓰지 않는다.
    const status: SourceCheckStatus | null =
      previous && current
        ? previous === current
          ? "unchanged"
          : "changed"
        : null;
    return view(sourceId, documents, {
      status,
      previousHash: previous,
      currentHash: current,
      summary: null,
      findings: [],
      statusLabel:
        status === "unchanged"
          ? statusLabels.unchanged
          : status === "changed"
            ? "원문 파일이 이전 판과 달라요. 어느 부분이 바뀌었는지는 기록되지 않았어요"
            : noChecksLabel,
    });
  });
}

/** 조건을 만족하는 항목 수를 센다 */
const count = <T>(items: T[], test: (item: T) => boolean) =>
  items.filter(test).length;

/** `[문구, 수]` 중 0이 아닌 것만 `문구은/는 N{단위}` 꼴로 이어 붙인다. */
function listed(parts: [string, number][], unit: string) {
  return parts
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${label}은 ${n}${unit}`)
    .join(", ");
}

/**
 * 출처 점검 내역을 "어디를 점검했고 무엇이 바뀌었는지" 문장으로 요약한다. 모델을 부르지 않고 고정 문구로
 * 만들어, 같은 내역이면 늘 같은 문장이다. 0건인 항목은 말하지 않고, 점검한 출처가 없으면 null이다.
 */
export function describeSourceChecks(checks: SourceCheckView[]): string | null {
  if (checks.length === 0) return null;
  const sentences = [
    `공식 출처 ${checks.length}곳(${checks.map(({ sourceId }) => sourceId).join(", ")})을 점검했어요.`,
  ];

  const sources = listed(
    [
      ["본문이 바뀐 곳", count(checks, ({ status }) => status === "changed")],
      [
        "서식만 달라진 곳",
        count(checks, ({ status }) => status === "noise_only"),
      ],
      [
        "원문이 그대로인 곳",
        count(
          checks,
          ({ status }) => status === "unchanged" || status === "not_modified"
        ),
      ],
      [
        "처음 저장해 비교하지 못한 곳",
        count(checks, ({ status }) => status === "baseline"),
      ],
      [
        "원문을 가져오지 못한 곳",
        count(checks, ({ status }) => status === "error"),
      ],
      [
        "점검 내역을 읽지 못한 곳",
        count(checks, ({ status }) => status === null),
      ],
    ],
    "곳"
  );
  if (sources) sentences.push(`${sources}이에요.`);

  const findings = checks.flatMap((check) => check.findings);
  if (findings.length === 0) {
    sentences.push("바뀐 구간은 없어요.");
    return sentences.join(" ");
  }
  const kinds = listed(
    [
      [
        "규정의 뜻이 바뀐 곳",
        count(findings, ({ meaningChanged }) => meaningChanged === true),
      ],
      [
        "문구만 바뀐 곳",
        count(findings, ({ kind }) => kind === "WORDING_ONLY"),
      ],
      [
        "규정이 아닌 안내가 바뀐 곳",
        count(findings, ({ kind }) => kind === "NOT_A_RULE"),
      ],
      [
        "사람 확인으로 넘긴 곳",
        count(findings, ({ kind }) => kind === "NEEDS_REVIEW"),
      ],
    ],
    "건"
  );
  sentences.push(`바뀐 구간 ${findings.length}건 중 ${kinds}이에요.`);

  const modes = listed(
    [
      [
        "정책 데이터만 고치면 되는 곳",
        count(findings, ({ applyMode }) => applyMode === "DATA"),
      ],
      [
        "판단 엔진에 새 규칙 유형(코드)을 더해야 하는 곳",
        count(findings, ({ applyMode }) => applyMode === "CODE_REQUIRED"),
      ],
      [
        "AI가 정책 코드 수정안을 만든 곳",
        count(findings, ({ applyMode }) => applyMode === "CODE_PATCH"),
      ],
    ],
    "건"
  );
  if (modes) sentences.push(`${modes}이에요.`);
  return sentences.join(" ");
}
