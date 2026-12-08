import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { MaintenanceStage } from "../entity/maintenance-run.js";

// 시연용 가상 유지보수 실행. 운영자 화면의 "출처 점검"에 값이 바뀜(데이터 수정) / 문구만 바뀜 /
// 변경 없음 / 엔진에 없는 조건(코드 필요) / 코드 수정안이 모두 나오게 한다. 실제 규정 개정이 아니다.
// 점검 내역의 모양은 contracts/source-check-summary.schema.json을 따른다.

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export type DemoSource = {
  id: string;
  authority: string;
  url: string;
  /** 이 출처의 가상 원문 판 수. 판 n의 해시는 `demoHash(id, n)`다. */
  versions: number;
};

export const demoSources: DemoSource[] = [
  {
    id: "mhlw-personal-import-ja",
    authority: "일본 후생노동성",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1.html",
    versions: 4,
  },
  {
    id: "jp-customs-faq-1805",
    authority: "일본 세관",
    url: "https://www.customs.go.jp/english/c-answer_e/imtsukan/1805_e.htm",
    versions: 2,
  },
  {
    id: "ncd-application-ja",
    authority: "일본 후생노동성 마약단속부",
    url: "https://www.ncd.mhlw.go.jp/",
    versions: 6,
  },
  {
    id: "ncd-psychotropics-list",
    authority: "일본 후생노동성 마약단속부",
    url: "https://www.ncd.mhlw.go.jp/dl_data/keitai/total.pdf",
    versions: 2,
  },
];

/** 출처 `id`의 `n`번째 판(1부터)의 가상 해시 */
export const demoHash = (id: string, n: number) =>
  sha256(`demo-source-check:${id}:v${n}`);

/** 판 n의 가상 확보 시각. 판이 늘수록 늦다. */
const capturedAt = (n: number) =>
  new Date(Date.UTC(2026, 10, 1 + n * 5, 3, 0, 0));

const source = (id: string, previous: number | null, current: number) => ({
  source_id: id,
  previous_hash: previous === null ? null : demoHash(id, previous),
  current_hash: demoHash(id, current),
});

const valueChange = {
  kind: "VALUE_CHANGED",
  locator: "line:42",
  previous_text: "毒薬、劇薬及び処方箋医薬品：1か月分以内",
  current_text: "毒薬、劇薬及び処方箋医薬品：2か月分以内",
  current_text_ko: "독약·극약 및 처방전 의약품: 2개월분 이내",
  reason_ko:
    "처방약 범주의 반입 허용 기간이 1개월분에서 2개월분으로 늘어 며칠분 규정의 값이 바뀌었습니다.",
  apply_mode: "DATA",
  change_id: "D1",
};
const documentCondition = {
  kind: "NEEDS_REVIEW",
  locator: "line:57",
  previous_text: null,
  current_text: "処方箋の写しを医薬品と併せて携帯してください。",
  current_text_ko: "처방전 사본을 의약품과 함께 휴대하세요.",
  reason_ko:
    "서류를 지녀야 하는 조건은 판단 엔진에 없는 유형이라 사람이 규칙 유형을 더해야 합니다.",
  apply_mode: "CODE_REQUIRED",
};
const wording = {
  kind: "WORDING_ONLY",
  locator: "line:12",
  previous_text: "詳しくは下記をご覧ください。",
  current_text: "詳細は以下をご確認ください。",
  current_text_ko: "자세한 내용은 아래를 확인해 주세요.",
  reason_ko: "안내 문구만 바뀌었고 규정 내용은 같습니다.",
  apply_mode: null,
};

const mhlw = "mhlw-personal-import-ja";
const faq = "jp-customs-faq-1805";
const application = "ncd-application-ja";
const psychotropics = "ncd-psychotropics-list";

type DemoRun = {
  id: string;
  title: string;
  result: "VALIDATED" | "NO_CHANGE" | "ESCALATED";
  inputKind: "official_sources" | "scenario";
  target: "backend" | "demo";
  startedAt: Date;
  stages: [MaintenanceStage, string][];
  reportText: string;
  /** 수정안 버전을 만들 실행 */
  proposal: { patchText: string } | null;
  sourceChecks: { run_id: string; sources: unknown[] };
};

const runId = (n: number) => `00000000-0000-4000-8000-0000000000${n}0`;

function build(
  n: number,
  run: Omit<DemoRun, "id" | "sourceChecks"> & { sources: unknown[] }
): DemoRun {
  const { sources, ...rest } = run;
  return {
    ...rest,
    id: runId(n),
    sourceChecks: { run_id: runId(n), sources },
  };
}

export const demoRuns: DemoRun[] = [
  build(1, {
    title:
      "처방약 반입 기간 개정 + 서류 지참 조건 (데이터 수정 가능 + 코드 필요)",
    result: "VALIDATED",
    inputKind: "official_sources",
    target: "backend",
    startedAt: new Date("2026-12-08T01:00:00Z"),
    stages: [
      [
        "CHECKING_SOURCES",
        "공식 출처 4곳을 점검했어요. 2곳에서 본문이 바뀌었어요.",
      ],
      ["BASELINE", "수정 전 엔진을 검증했어요."],
      ["VALIDATING", "수정안을 격리 환경에서 검증했어요."],
    ],
    reportText:
      "# 변경 보고서 (시연용 가상 실행)\n\n처방약 범주의 며칠분 기준이 1개월에서 2개월로 바뀌었어요. 처방전 사본 지참 조건은 판단 엔진에 없는 유형이라 사람 확인으로 넘겼어요.\n",
    proposal: {
      patchText:
        'diff --git a/data/policies/regulations/JP/jp-days-supply-prescription.json b/data/policies/regulations/JP/jp-days-supply-prescription.json\n-    "maxDays": 30,\n+    "maxDays": 60,\n',
    },
    sources: [
      {
        ...source(mhlw, 3, 4),
        status: "changed",
        summary_ko:
          "처방약 범주의 반입 허용 기간이 1개월분에서 2개월분으로 늘었고, 처방전 사본을 지니라는 조건이 새로 생겼습니다. 안내 문구 한 곳은 표현만 달라졌습니다.",
        findings: [valueChange, documentCondition, wording],
      },
      {
        ...source(faq, 1, 2),
        status: "changed",
        summary_ko: "안내 문장의 표현만 다듬어졌고 규정 내용은 그대로입니다.",
        findings: [
          {
            kind: "WORDING_ONLY",
            locator: "line:8",
            previous_text: "Up to 1 month supply of prescription drugs",
            current_text: "A supply of up to one month of prescription drugs",
            current_text_ko: "처방약은 최대 1개월분까지",
            reason_ko: "어순과 표기만 달라졌고 기준은 1개월분으로 같습니다.",
            apply_mode: null,
          },
        ],
      },
      {
        ...source(application, 5, 6),
        status: "noise_only",
        summary_ko: "페이지 머리말과 갱신 날짜 표기만 달라졌습니다.",
        findings: [],
      },
      {
        ...source(psychotropics, 2, 2),
        status: "unchanged",
        summary_ko: "향정신성의약품 목록 PDF가 이전 판과 같습니다.",
        findings: [],
      },
    ],
  }),
  build(2, {
    title: "바뀐 규정 없음 (변경 없음)",
    result: "NO_CHANGE",
    inputKind: "official_sources",
    target: "backend",
    startedAt: new Date("2026-12-07T01:00:00Z"),
    stages: [
      [
        "CHECKING_SOURCES",
        "공식 출처 3곳을 점검했지만 규정이 바뀐 곳은 없어요.",
      ],
    ],
    reportText:
      "# 변경 보고서 (시연용 가상 실행)\n\n점검한 출처에서 규정이 바뀐 곳은 없어요.\n",
    proposal: null,
    sources: [
      {
        ...source(mhlw, 3, 3),
        status: "unchanged",
        summary_ko: "원문이 이전 판과 같습니다.",
        findings: [],
      },
      {
        ...source(faq, 1, 1),
        status: "not_modified",
        summary_ko: "출처 서버가 바뀐 것이 없다고 답했습니다.",
        findings: [],
      },
      {
        ...source(application, 4, 5),
        status: "noise_only",
        summary_ko: "갱신 날짜 표기만 달라졌습니다.",
        findings: [],
      },
    ],
  }),
  build(3, {
    title: "서류 지참 조건만 새로 생김 (엔진에 없는 조건, 사람 확인 필요)",
    result: "ESCALATED",
    inputKind: "official_sources",
    target: "backend",
    startedAt: new Date("2026-12-06T01:00:00Z"),
    stages: [
      ["CHECKING_SOURCES", "공식 출처 1곳에서 본문이 바뀌었어요."],
      ["ROUTING", "판단 엔진에 없는 조건이라 사람에게 넘겼어요."],
    ],
    reportText:
      "# 변경 보고서 (시연용 가상 실행)\n\n처방전 사본을 지니라는 조건이 새로 생겼어요. 판단 엔진에 대응하는 규칙 유형이 없어 사람이 확인해야 해요.\n",
    proposal: null,
    sources: [
      {
        ...source(mhlw, 2, 3),
        status: "changed",
        summary_ko: "처방전 사본을 지니라는 조건이 새로 생겼습니다.",
        findings: [documentCondition],
      },
    ],
  }),
  build(4, {
    title: "데모 대상에서 정책 코드까지 고친 사례 (코드 수정안)",
    result: "VALIDATED",
    inputKind: "scenario",
    target: "demo",
    startedAt: new Date("2026-12-05T01:00:00Z"),
    stages: [
      ["CHECKING_SOURCES", "시험 시나리오로 규정 변경을 넣었어요."],
      ["CODE_PATCH", "정책 코드 수정안을 만들었어요."],
      ["VALIDATING", "수정안을 격리 환경에서 검증했어요."],
    ],
    reportText:
      "# 변경 보고서 (시연용 가상 실행)\n\n데모 대상에서 정책 코드까지 고쳐 검증했어요. 데모 대상의 수정안은 승인할 수 없어요.\n",
    proposal: {
      patchText:
        "diff --git a/be/src/policies/days-supply.ts b/be/src/policies/days-supply.ts\n+  // 시연용 코드 수정\n",
    },
    sources: [
      {
        ...source(mhlw, 3, 4),
        status: "changed",
        summary_ko:
          "처방약 범주의 반입 허용 기간이 늘어 며칠분 계산 코드가 함께 바뀌었습니다.",
        findings: [{ ...valueChange, apply_mode: "CODE_PATCH" }],
      },
    ],
  }),
];

/**
 * 가상 유지보수 실행을 로컬 개발용 DB에 넣는다. 이미 있는 실행은 건드리지 않아 여러 번 실행해도 같다.
 * 조회 API·유지보수 실행과 같이 가장 최근에 적재한 정책 버전을 기준 릴리스로 쓰므로, 먼저 `db:seed:demo`나
 * 정책 적재를 해 두어야 한다.
 */
export async function seedDemoRuns(db: PrismaClient) {
  const baseline = await db.policyRelease.findFirst({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!baseline) {
    throw new Error("정책 버전이 없습니다. `db:seed:demo`를 먼저 실행하세요.");
  }

  for (const item of demoSources) {
    await db.sourceDocument.upsert({
      where: { id: item.id },
      create: { id: item.id, authority: item.authority, url: item.url },
      update: {},
    });
    for (let n = 1; n <= item.versions; n++) {
      const sourceSha256 = demoHash(item.id, n);
      const found = await db.sourceSnapshot.findFirst({
        where: { sourceDocumentId: item.id, sourceSha256 },
      });
      if (!found) {
        await db.sourceSnapshot.create({
          data: {
            sourceDocumentId: item.id,
            sourceSha256,
            sourceLocation: `sha256:${sourceSha256}`,
            capturedAt: capturedAt(n),
          },
        });
      }
    }
  }

  const created: string[] = [];
  for (const run of demoRuns) {
    if (await db.maintenanceRun.findUnique({ where: { id: run.id } })) continue;
    const snapshotsJson: {
      sourceDocumentId: string;
      sourceSnapshotId: string;
      role: "PREVIOUS" | "CURRENT";
    }[] = [];
    for (const checked of run.sourceChecks.sources as {
      source_id: string;
      previous_hash: string | null;
      current_hash: string;
    }[]) {
      for (const [role, hash] of [
        ["CURRENT", checked.current_hash],
        ["PREVIOUS", checked.previous_hash],
      ] as const) {
        if (!hash) continue;
        const snapshot = await db.sourceSnapshot.findFirstOrThrow({
          where: { sourceDocumentId: checked.source_id, sourceSha256: hash },
        });
        snapshotsJson.push({
          sourceDocumentId: checked.source_id,
          sourceSnapshotId: snapshot.id,
          role,
        });
      }
    }
    await db.maintenanceRun.create({
      data: {
        id: run.id,
        baselineReleaseId: baseline.id,
        status: "DONE",
        result: run.result,
        inputKind: run.inputKind,
        target: run.target,
        approvable: false,
        reportText: run.proposal ? null : run.reportText,
        sourceChecksJson: run.sourceChecks as Prisma.InputJsonObject,
        eventsJson: run.stages.map(([stage, message], seq) => ({
          seq,
          stage,
          message,
          occurredAt: new Date(
            run.startedAt.getTime() + (seq + 1) * 60_000
          ).toISOString(),
        })) as Prisma.InputJsonValue,
        snapshotsJson: snapshotsJson as Prisma.InputJsonValue,
        startedAt: run.startedAt,
        finishedAt: new Date(run.startedAt.getTime() + 5 * 60_000),
      },
    });
    if (run.proposal) {
      await db.changeProposalVersion.create({
        data: {
          maintenanceRunId: run.id,
          version: 1,
          baselineCommitSha: baseline.policyCommitSha,
          proposalJson: { run_id: run.id, status: "VALIDATED" },
          patchText: run.proposal.patchText,
          patchSha256: sha256(run.proposal.patchText),
          reportText: run.reportText,
          reportSha256: sha256(run.reportText),
          approvable: false,
          validationsJson: [],
        },
      });
    }
    created.push(run.id);
  }
  return created;
}
