import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import EvidenceLinks from "../EvidenceLinks/EvidenceLinks";
import ProductImage from "../ProductImage/ProductImage";
import StatusBadge from "../StatusBadge/StatusBadge";
import FollowUpQuestion from "./FollowUpQuestion";
import IngredientTotals from "./IngredientTotals";
import ScopeBanner from "./ScopeBanner";
import type {
  DecisionStatus,
  DisplayedAssessment,
  FollowUpAnswer,
  FollowUpQuestion as Question,
} from "../../features/assessment/types";

/** 추가 질문에 답해 결과를 갱신하는 데 필요한 값. 없으면 질문을 보여 주지 않는다. */
export type FollowUpAnswering = {
  /** 질문마다 마지막으로 보낸 답 */
  answers: FollowUpAnswer[];
  submitting: boolean;
  /** 답변을 반영하지 못했을 때의 안내 */
  error: string;
  /** 정책 버전이 바뀌어 다시 판정한 결과에서 새로 생긴 질문의 ID. `새 질문`으로 강조한다. */
  newQuestionIds?: string[];
  /** 질문에 답을 보낸다. answer가 null이면 그 질문에 보낸 답(모름 포함)을 거둔다. */
  onAnswer: (question: Question, answer: FollowUpAnswer | null) => void;
};

type AssessmentReportProps = {
  result: DisplayedAssessment;
  title: string;
  /** 제목 아래에 덧붙이는 설명(예: 조회 기록 스냅샷 안내) */
  description?: ReactNode;
  /** 결과 아래의 동작 버튼 */
  actions?: ReactNode;
  followUp?: FollowUpAnswering;
};

const statusOrder: DecisionStatus[] = [
  "PROHIBITED",
  "APPROVAL_REQUIRED",
  "UNKNOWN",
  "NO_RESTRICTION_FOUND",
];

// 상태별 개수는 품목 판정을 센 값이므로, 개수가 있는 상태마다 그 상태의 품목이 있고
// 라벨은 그 품목의 BE displayLabel을 쓴다. FE가 판정 문구를 만들지 않는다.
function statusCounts(result: DisplayedAssessment) {
  return statusOrder.flatMap((status) => {
    const label = result.medications.find(
      (medication) => medication.status === status
    )?.displayLabel;
    const count = result.counts[status];
    return label && count > 0 ? [{ status, label, count }] : [];
  });
}

function answerOf(followUp: FollowUpAnswering, question: Question) {
  return followUp.answers.find(
    ({ questionId }) => questionId === question.questionId
  );
}

function AssessmentReport({
  result,
  title,
  description,
  actions,
  followUp,
}: AssessmentReportProps) {
  const titleId = useId();
  const sourcesId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // 여행 전체 질문(예: 입국 예정일)은 품목 카드가 아니라 품목 목록 위 한 줄에서 묻는다.
  const tripQuestions = result.questions.filter(
    ({ medicationId }) => medicationId === null
  );

  // 결과가 나타나면 화면 낭독기와 키보드 사용자가 결과부터 읽도록 제목으로 초점을 옮긴다.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section aria-labelledby={titleId} className="grid gap-6">
      <header>
        <h2
          id={titleId}
          ref={headingRef}
          tabIndex={-1}
          className="m-0 text-2xl/normal font-bold outline-none"
        >
          {title}
        </h2>
        {description}
        <p className="m-0 mt-1 text-sm/normal text-muted">
          검토일 {result.reviewedOn} · 정책 버전 {result.policyVersion} · 품목
          데이터 {result.medicationDataVersion}
        </p>
      </header>

      <ScopeBanner scope={result.scope} coverage={result.coverage} />

      <ul
        aria-label="판정 상태별 개수"
        className="m-0 grid list-none grid-cols-4 gap-2 p-0 mobile:grid-cols-2"
      >
        {statusCounts(result).map(({ status, label, count }) => (
          <li
            key={status}
            className="flex items-center justify-between gap-2 rounded-2xl border border-solid border-border px-3 py-2.5"
          >
            <StatusBadge status={status} label={label} />
            <strong className="text-lg/normal">
              <span className="sr-only"> </span>
              {count}
            </strong>
          </li>
        ))}
      </ul>

      {followUp && tripQuestions.length > 0 && (
        <section
          aria-label="여행 전체 추가 질문"
          className="grid rounded-[17px] border border-solid border-border bg-white px-4 pb-4 mobile:px-3 mobile:pb-3"
        >
          {tripQuestions.map((question) => (
            <FollowUpQuestion
              key={question.questionId}
              question={question}
              label="여행 전체 추가 질문"
              rules={[]}
              answer={answerOf(followUp, question)}
              submitting={followUp.submitting}
              isNew={followUp.newQuestionIds?.includes(question.questionId)}
              onAnswer={(answer) => followUp.onAnswer(question, answer)}
            />
          ))}
        </section>
      )}

      <ul className="m-0 grid list-none gap-3 p-0">
        {result.medications.map((medication) => (
          <li
            key={medication.medicationId}
            className="flex gap-3 rounded-[17px] border border-solid border-border bg-white px-4 py-4 mobile:p-3"
          >
            <ProductImage
              imageUrl={medication.imageUrl}
              alt={`${medication.productName} 제품 사진`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 text-base/normal font-semibold">
                  {medication.productName}
                </h3>
                <StatusBadge
                  status={medication.status}
                  label={medication.displayLabel}
                />
              </div>
              <p className="m-0 mt-2 text-sm/[1.7] text-secondary">
                {medication.reason}
              </p>
              <p className="m-0 mt-1 text-sm/[1.7] text-ink">
                <strong className="font-semibold">다음 행동</strong>{" "}
                {medication.nextAction}
              </p>
              <EvidenceLinks
                evidence={medication.rules.flatMap(({ evidence }) => evidence)}
              />
              {followUp &&
                result.questions
                  .filter(
                    ({ medicationId }) =>
                      medicationId === medication.medicationId
                  )
                  .map((question) => (
                    <FollowUpQuestion
                      key={question.questionId}
                      question={question}
                      label={`${medication.productName} 추가 질문`}
                      rules={medication.rules}
                      answer={answerOf(followUp, question)}
                      submitting={followUp.submitting}
                      isNew={followUp.newQuestionIds?.includes(
                        question.questionId
                      )}
                      onAnswer={(answer) => followUp.onAnswer(question, answer)}
                    />
                  ))}
            </div>
          </li>
        ))}
      </ul>

      {followUp?.error && (
        <p className="m-0 text-sm/normal text-danger" role="alert">
          {followUp.error}
        </p>
      )}

      <IngredientTotals result={result} />

      <section aria-labelledby={sourcesId}>
        <h3 id={sourcesId} className="m-0 text-sm/normal font-bold">
          참고 자료
        </h3>
        {result.referenceSources.length > 0 ? (
          <EvidenceLinks evidence={result.referenceSources} />
        ) : (
          <p className="m-0 mt-2 text-xs/normal text-muted">
            이 판정에 연결된 참고 자료가 없어요.
          </p>
        )}
      </section>

      <p
        className="m-0 rounded-2xl bg-soft px-4 py-3 text-sm/[1.7] text-secondary"
        role="note"
      >
        {result.disclaimer}
      </p>

      {actions}
    </section>
  );
}

export default AssessmentReport;
