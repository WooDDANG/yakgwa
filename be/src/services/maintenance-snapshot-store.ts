import { createHash } from "node:crypto";
import type { Logger } from "../config/logger.js";
import type { HarnessBytesResult } from "../clients/maintenance-harness.js";
import { summarizeProposal } from "./proposal-summary.js";
import { summarizeSourceChecks } from "./source-check-summary.js";

/** 한 파일의 저장 상한. 넘으면 저장하지 않고 그 해시는 AI에서 찾는다. */
export const maxStoredSnapshotBytes = 8 * 1024 * 1024;

/** 스냅샷을 모두 받는 데 쓰는 시간 상한(ms). 동기화가 AI 지연에 끌려가지 않게 한다. */
const archiveTimeoutMs = 15_000;

export type SnapshotFormat = "pdf" | "text";

/** 실행에 쓰인 원문 스냅샷을 해시(내용 주소)로 보관하는 저장소 */
export interface MaintenanceSnapshotStore {
  has(sha256: string): Promise<boolean>;
  /** 같은 해시가 이미 있으면 아무것도 하지 않는다. */
  save(
    sha256: string,
    bytes: Uint8Array,
    format: SnapshotFormat
  ): Promise<void>;
  find(sha256: string): Promise<Uint8Array | null>;
}

const pdfMagic = Buffer.from("%PDF-");

export const formatOf = (bytes: Uint8Array): SnapshotFormat =>
  Buffer.from(bytes.subarray(0, pdfMagic.length)).equals(pdfMagic)
    ? "pdf"
    : "text";

/** 실행의 수정안 근거와 출처 점검 내역(이전·현재 판)이 가리키는 스냅샷 해시. 중복은 하나로 센다. */
export function collectSnapshotHashes(
  sourceChecksJson: unknown,
  proposalJson?: unknown
): string[] {
  const hashes = new Set<string>();
  for (const { previousVersion, currentVersion } of summarizeSourceChecks(
    sourceChecksJson,
    [],
    []
  )) {
    for (const version of [previousVersion, currentVersion])
      if (version) hashes.add(version.sha256);
  }
  if (proposalJson !== undefined) {
    for (const { snapshotSha256 } of summarizeProposal(proposalJson, true, [])
      .evidence)
      if (snapshotSha256) hashes.add(snapshotSha256);
  }
  return [...hashes];
}

/**
 * 실행 결과를 저장한 뒤 그 실행의 원문 스냅샷을 AI에서 받아 보관한다. 저장은 덤이라 어떤 실패도
 * 던지지 않는다. 받지 못한 해시는 건너뛰고(조회 때 AI에서 찾는다) 로그만 남긴다.
 */
export function createSnapshotArchiver({
  store,
  readSnapshot,
  logger,
  timeoutMs = archiveTimeoutMs,
}: {
  store: MaintenanceSnapshotStore;
  readSnapshot: (sha256: string) => Promise<HarnessBytesResult>;
  logger: Logger;
  timeoutMs?: number;
}) {
  async function archiveOne(runId: string, sha256: string) {
    if (await store.has(sha256)) return;
    const read = await readSnapshot(sha256);
    if (!read.ok) {
      logger.warn(
        { runId, sha256, failure: read.failure },
        "원문 스냅샷을 AI에서 받지 못해 저장하지 않는다"
      );
      return;
    }
    if (read.bytes.byteLength > maxStoredSnapshotBytes) {
      logger.warn(
        { runId, sha256, size: read.bytes.byteLength },
        "원문 스냅샷이 저장 상한을 넘어 저장하지 않는다"
      );
      return;
    }
    if (createHash("sha256").update(read.bytes).digest("hex") !== sha256) {
      logger.warn(
        { runId, sha256 },
        "받은 원문 스냅샷의 SHA-256이 해시와 달라 저장하지 않는다"
      );
      return;
    }
    await store.save(sha256, read.bytes, formatOf(read.bytes));
  }

  return async function archive(runId: string, hashes: string[]) {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.all(
          hashes.map((sha256) =>
            archiveOne(runId, sha256).catch((error: unknown) =>
              logger.warn(
                { runId, sha256, error },
                "원문 스냅샷을 저장하지 못했다"
              )
            )
          )
        ),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            logger.warn({ runId }, "원문 스냅샷 저장이 시간을 넘겨 넘어간다");
            resolve();
          }, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}
