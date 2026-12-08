import { z } from "zod";
import { historyPosition } from "../entity/assessment-history.js";
import {
  assessedMedication,
  assessedRule,
  assessmentCoverage,
  assessmentRequest,
  assessmentResult,
  assessmentScope,
  decisionStatus,
  storedFollowUpQuestion,
} from "./assessment.dto.js";

export const historyParams = historyPosition.pick({ historyId: true });
export const historyQuery = z.object({
  limit: z
    .string()
    .regex(/^\d+$/)
    .pipe(z.coerce.number<string>().int().min(1).max(50))
    .optional(),
  cursor: z
    .string()
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
export const historyFields = historyPosition.extend({
  origin: z.literal("KR"),
  destination: z.string().regex(/^[A-Z]{2}$/),
});
/** 조회 기록으로 저장한 판정 스냅샷: 판정 결과와 조회 기록 ID */
export const historySnapshot = assessmentResult.extend(historyFields.shape);
/** 판정 응답: 방금 판정한 결과, 조회 기록 ID, 판정 세션 ID */
export const assessmentResponse = historySnapshot.extend({
  sessionId: z.uuid().meta({
    description:
      "판정 세션 ID. 추가 질문에 답해 다시 판정할 때 요청의 sessionId로 보냅니다. 24시간 뒤 만료합니다.",
  }),
});
/**
 * 저장된 조회 기록의 판정 스냅샷. 저장 당시 응답을 그대로 돌려주므로,
 * 기준별 다음 행동이 생기기 전에 저장된 기록에는 rules[].nextAction이 없을 수 있다.
 */
const storedRule = assessedRule.extend({
  nextAction: assessedRule.shape.nextAction.optional().meta({
    description:
      "이 기준이 판정 상태에 대해 정한 다음 행동. 정하지 않았으면 null이고, 이 필드가 생기기 전에 저장된 조회 기록에는 없습니다.",
  }),
});
const storedSnapshot = historySnapshot.extend({
  medications: z.array(
    assessedMedication.extend({
      rules: z.array(storedRule),
      requiredProcedures:
        assessedMedication.shape.requiredProcedures.optional(),
    })
  ),
  questions: z.array(storedFollowUpQuestion),
  coverage: assessmentCoverage.optional().meta({
    description:
      "판정 목적지의 영역별 coverage와 판정 한계. 이 필드가 생기기 전에 저장된 조회 기록에는 없습니다.",
  }),
  scope: assessmentScope.optional().meta({
    description:
      "판정 목적지의 적용 범위. 이 필드가 생기기 전에 저장된 조회 기록에는 없습니다.",
  }),
});
/** 재조회에 쓰는 당시 요청 입력. 판정 요청에서 목적지를 뺀 나머지와 같다. */
export const historyInput = assessmentRequest.omit({
  destination: true,
  sessionId: true,
});
export const historyDetail = storedSnapshot.extend({ input: historyInput });
export const historyList = z.object({
  histories: z.array(
    historyFields.extend({
      policyVersion: z.string(),
      thumbnailUrl: z.string().nullable(),
      medicationCount: z.number().int(),
      items: z.array(
        z.object({
          medicationId: z.uuid(),
          productName: z.string(),
          status: decisionStatus,
          displayLabel: z.string(),
        })
      ),
    })
  ),
  nextCursor: z.string().nullable(),
});

export type HistorySnapshotResponse = z.infer<typeof historySnapshot>;
export type AssessmentResponse = z.infer<typeof assessmentResponse>;
export type HistoryListResponse = z.infer<typeof historyList>;
export type HistoryDetailResponse = z.infer<typeof historyDetail>;
