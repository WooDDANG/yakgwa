import { useState } from "react";
import AssessmentReport from "../components/AssessmentReport/AssessmentReport";
import Icon from "../components/Icon/Icon";
import MedicationDetailsModal from "../components/MedicationDetailsModal/MedicationDetailsModal";
import MedicationList from "../components/MedicationList/MedicationList";
import MedicationSearch from "../components/MedicationSearch/MedicationSearch";
import {
  ReassessedToast,
  ReassessingWarning,
} from "../components/AssessmentReport/ReassessmentNotice";
import TravelTip from "../components/TravelTip/TravelTip";
import TripTicket from "../components/TripTicket/TripTicket";
import { useAssessment } from "../features/assessment/useAssessment";
import type { AssessmentOutcome } from "../features/assessment/useAssessment";
import { assessmentTitle } from "../features/assessment/format";
import { useCountries } from "../features/countries/useCountries";
import { useHistoryList } from "../features/history/useHistoryList";
import { useMedicationSearch } from "../features/medication-search/useMedicationSearch";
import type { Medication } from "../features/medication-search/types";
import type {
  FollowUpAnswer,
  FollowUpQuestion,
} from "../features/assessment/types";
import { fetchHistoryRequest } from "../features/history/historyDetail";
import { showComingSoon } from "../utils/showComingSoon";

const actionButtonClassName =
  "flex min-h-[50px] items-center justify-center gap-3 rounded-full border border-solid px-4 py-[0.6rem] text-base/5 font-semibold disabled:cursor-not-allowed disabled:opacity-50";

function MainPage() {
  const countries = useCountries();
  const assessment = useAssessment();
  // 입력이 바뀌면 이전 판정 오류 문구는 더 이상 현재 입력에 대한 안내가 아니다.
  const search = useMedicationSearch(
    countries.status === "success"
      ? (countries.destinations[0]?.code ?? null)
      : null,
    assessment.clearError
  );
  const recent = useHistoryList(2);
  const [details, setDetails] = useState<Medication | null>(null);
  // 추가 질문마다 마지막으로 보낸 답과 그 질문의 품목. 다시 조회할 때도 함께 보내고, BE는 지금 필요
  // 없는 답을 무시한다. 답하지 않은 질문은 여기 없고, 모름은 dontKnow 답으로 남아 둘을 구분해 보낸다.
  // 여행 전체 질문의 품목은 null이라 약을 빼도 그 답은 남는다.
  const [answered, setAnswered] = useState<
    { medicationId: FollowUpQuestion["medicationId"]; answer: FollowUpAnswer }[]
  >([]);
  const answers = answered.map(({ answer }) => answer);
  const pending = assessment.state.status === "pending";

  function lookup() {
    if (pending) return;
    const items = search.prepareLookup();
    if (!items || !search.destination) return;
    void assessment
      .assess(search.destination, items, answers)
      .then(reloadRecentOnSuccess);
  }

  // 판정이 끝나면 BE가 새 조회 기록을 남기므로 최근 기록을 다시 불러온다.
  function reloadRecentOnSuccess(result: unknown) {
    if (result) void recent.reload();
  }

  // 약 목록을 다시 입력하지 않고, 현재 목적지·약 목록·수량과 모든 답으로 결과를 갱신한다.
  // answer가 null이면 그 질문의 답을 거둬 답변 대기로 되돌린다(모름 취소).
  function answerFollowUp(
    question: FollowUpQuestion,
    answer: FollowUpAnswer | null
  ) {
    const items = search.prepareLookup();
    if (!items || !search.destination) return;
    const next = [
      ...answered.filter(
        ({ answer: previous }) => previous.questionId !== question.questionId
      ),
      ...(answer ? [{ medicationId: question.medicationId, answer }] : []),
    ];
    setAnswered(next);
    void assessment
      .answer(
        search.destination,
        items,
        next.map(({ answer: sent }) => sent)
      )
      .then((outcome) => {
        dropUnissuedAnswers(outcome);
        reloadRecentOnSuccess(outcome);
      });
  }

  // 새 판정 세션으로 다시 판정했으면(ADR-0010) 새 결과가 묻지 않는 질문의 답은 버린다.
  // 새 결과에도 있는 질문의 답은 그대로 두어 다시 묻지 않는다.
  function dropUnissuedAnswers(outcome: AssessmentOutcome | null) {
    if (!outcome?.reassessed) return;
    const issued = new Set(
      outcome.result.questions.map(({ questionId }) => questionId)
    );
    setAnswered((previous) =>
      previous.filter(({ answer }) => issued.has(answer.questionId))
    );
  }

  // 새로 입력을 시작하면 이전 답은 쓰지 않는다.
  function reset() {
    setAnswered([]);
    search.reset();
  }

  // 목적지가 바뀌면 답이 다른 나라 기준의 질문에 대한 것이므로 모두 버린다.
  function changeDestination(code: string) {
    if (code !== search.destination) setAnswered([]);
    search.setDestination(code);
  }

  // 약을 빼면 그 약의 질문에 보낸 답을 버린다. 다시 담으면 새로 답한다.
  function removeMedication(medicationId: string) {
    setAnswered((previous) =>
      previous.filter((entry) => entry.medicationId !== medicationId)
    );
    search.removeMedication(medicationId);
  }

  return (
    <div>
      <header className="mb-[50px] tablet:mb-7">
        <div className="flex items-center justify-between gap-4 tablet:flex-wrap tablet:items-start tablet:gap-2">
          <h1 className="m-0 text-[40px]/[36px] font-bold tracking-[-0.25px] tablet:text-[clamp(1.5rem,5vw,2rem)] tablet:leading-[1.3]">
            출입국 의약품 반입 조회
          </h1>
        </div>
        <p className="mt-2.5 mr-0 mb-0 ml-[5px] text-sm/[21px] break-keep text-muted tablet:ml-0">
          도착 국가와 소지할 약을 선택하고, 여행에 필요한 의약품 정보를
          확인하세요.
        </p>
      </header>
      {assessment.state.status === "success" ? (
        <div className="rounded-[25px] border border-solid border-border bg-white p-8 shadow-card tablet:p-5 compact:p-4">
          {assessment.state.reassessing && (
            <ReassessingWarning reassessment={assessment.state.reassessing} />
          )}
          {assessment.state.reassessed && (
            <ReassessedToast
              key={assessment.state.result.sessionId}
              reassessed={assessment.state.reassessed}
              policyVersion={assessment.state.result.policyVersion}
            />
          )}
          <AssessmentReport
            result={assessment.state.result}
            followUp={{
              answers,
              submitting: assessment.state.answering,
              error: assessment.state.answerError,
              newQuestionIds: assessment.state.reassessed?.newQuestionIds,
              onAnswer: answerFollowUp,
            }}
            title={assessmentTitle(
              countries,
              assessment.state.result.destination ?? search.destination ?? ""
            )}
            actions={
              <button
                type="button"
                className={`${actionButtonClassName} border-border bg-white text-teal hover:bg-mint`}
                onClick={assessment.dismiss}
              >
                약 목록으로 돌아가기
              </button>
            }
          />
        </div>
      ) : (
        <div className="flex min-h-[890px] flex-col gap-[34px] rounded-[25px] border border-solid border-border bg-white p-8 shadow-card tablet:min-h-[780px] tablet:gap-7 tablet:p-5 compact:p-4">
          <TripTicket
            countries={countries}
            destination={search.destination}
            recentSearches={
              recent.list.status === "success" ? recent.list.histories : []
            }
            restoring={search.restoring}
            onDestinationChange={changeDestination}
            onRestore={(history) => {
              setAnswered([]);
              void search.restoreSearch(fetchHistoryRequest(history.historyId));
            }}
          />
          <MedicationSearch
            query={search.query}
            selectedIds={search.selectedMedications.map(
              ({ medicationId }) => medicationId
            )}
            onQueryChange={search.setQuery}
            onAdd={search.addMedication}
            onCamera={showComingSoon}
          />
          <MedicationList
            medications={search.selectedMedications}
            quantityOf={search.quantityOf}
            onQuantityChange={search.changeQuantity}
            onRemove={removeMedication}
            onDetails={setDetails}
          />
          <div className="mt-7">
            {(search.error || assessment.state.status === "error") && (
              <p className="m-0 mb-4 text-sm/normal text-danger" role="alert">
                {search.error ||
                  (assessment.state.status === "error" &&
                    assessment.state.message)}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 compact:gap-2">
              <button
                type="button"
                className={`${actionButtonClassName} border-border bg-white text-teal hover:bg-mint`}
                onClick={reset}
              >
                <Icon name="reset" size={17} />
                초기화
              </button>
              <button
                type="button"
                disabled={countries.status !== "success" || pending}
                className={`${actionButtonClassName} border-teal bg-teal text-white hover:bg-[color-mix(in_srgb,var(--color-teal)_90%,black)]`}
                onClick={lookup}
              >
                <Icon name="checklist" size={20} />
                {pending ? "조회 중" : "조회"}
              </button>
            </div>
          </div>
        </div>
      )}
      <TravelTip />
      {details && (
        <MedicationDetailsModal
          medication={details}
          onClose={() => setDetails(null)}
        />
      )}
    </div>
  );
}

export default MainPage;
