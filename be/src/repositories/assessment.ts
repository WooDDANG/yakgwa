import type {
  AssessmentRecord,
  AssessmentRecordInput,
} from "../entity/assessment-history.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";

export function createAssessmentRepository(db: PrismaClient) {
  return {
    record: ({
      input,
      result,
      evidence,
      ...record
    }: AssessmentRecordInput): Promise<AssessmentRecord> =>
      db.assessmentHistory.create({
        data: {
          ...record,
          input: input ?? Prisma.JsonNull,
          result: result ?? Prisma.JsonNull,
          evidence: evidence ?? Prisma.JsonNull,
        },
      }),
  };
}
