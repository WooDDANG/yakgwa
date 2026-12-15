import type { PrismaClient } from "../generated/prisma/client.js";
import type { MaintenanceSnapshotStore } from "../services/maintenance-snapshot-store.js";

/** 해시가 기본 키인 원문 스냅샷 저장소(내용 주소 지정) */
export function createMaintenanceSnapshotRepository(
  db: PrismaClient
): MaintenanceSnapshotStore {
  return {
    async has(sha256) {
      return (await db.maintenanceSnapshot.count({ where: { sha256 } })) > 0;
    },
    async save(sha256, bytes, format) {
      await db.maintenanceSnapshot.createMany({
        data: [
          {
            sha256,
            content: Buffer.from(bytes),
            format,
            sizeBytes: bytes.byteLength,
          },
        ],
        skipDuplicates: true,
      });
    },
    async find(sha256) {
      const row = await db.maintenanceSnapshot.findUnique({
        where: { sha256 },
        select: { content: true },
      });
      return row ? new Uint8Array(row.content) : null;
    },
  };
}
