import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useAdmin } from "./useAdmin";
import { policyLabels } from "./adminData";
import { policyDetailData } from "./policyDetailData";
import AdminIcon from "./AdminIcon";
import DesignModal from "../components/DesignModal";
import { StatusPill } from "./AdminPrimitives";
import { policyTone } from "./policyStatus";
import {
  RunInformation,
  RunTimeline,
  ChangeDetails,
  ProposalDetails,
  ChangeReport,
} from "./PolicyDetailSections";

export default function PolicyDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { policies, decide } = useAdmin();
  const [decision, setDecision] = useState<"approved" | "rejected" | null>(
    null
  );
  const [sourceOpen, setSourceOpen] = useState(false);
  const record = policies.find((item) => item.id === id);
  if (!record)
    return (
      <div className="py-20 text-center">
        <h1 className="text-2xl">정책 기록을 찾을 수 없습니다.</h1>
        <Link to="/admin/policies" className="text-pass-midnight">
          정책 판단 목록으로 돌아가기
        </Link>
      </div>
    );
  const detail = policyDetailData(record);
  const canDecide = record.status === "review" && record.approvable;
  return (
    <>
      <div className="mb-7 flex min-h-10 flex-wrap items-center justify-between gap-5">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/admin/policies"
            aria-label="정책 판단 목록으로 돌아가기"
            className="flex size-7 shrink-0 items-center justify-center text-pass-navy"
          >
            <AdminIcon name="arrow" size={26} className="rotate-180" />
          </Link>
          <h1 className="m-0 text-2xl font-bold mobile:text-lg">
            {record.medication}{" "}
            <span className="ml-2 font-pass-label text-pass-coral">
              {record.country}
            </span>
          </h1>
        </div>
        <div className="flex shrink-0 gap-4">
          <button
            disabled={!canDecide}
            title={
              canDecide
                ? undefined
                : "승인 가능한 검토 상태의 수정안만 처리할 수 있습니다."
            }
            onClick={() => setDecision("rejected")}
            className="min-h-10 w-[100px] rounded-full border-0 bg-pass-navy text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40 mobile:min-h-11"
          >
            거절
          </button>
          <button
            disabled={!canDecide}
            title={
              canDecide
                ? undefined
                : "검증을 완료한 수정안만 승인할 수 있습니다."
            }
            onClick={() => setDecision("approved")}
            className="min-h-10 w-[100px] rounded-full border-0 bg-pass-blue text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40 mobile:min-h-11"
          >
            승인
          </button>
        </div>
      </div>
      {(record.status === "approved" || record.status === "rejected") && (
        <div role="status" className="mb-4">
          <StatusPill tone={policyTone(record.status)}>
            {policyLabels[record.status]}
          </StatusPill>
        </div>
      )}
      <div className="min-w-0 rounded-2xl border border-solid border-pass-line p-5 mobile:p-3">
        <h2 className="mt-1 mb-6 text-center text-xl font-bold mobile:text-base">
          {detail.title}
        </h2>
        <div className="flex flex-col gap-4">
          <RunInformation record={record} />
          <RunTimeline record={record} />
          <ChangeDetails record={record} />
          <ProposalDetails
            record={record}
            onSource={() => setSourceOpen(true)}
          />
          <ChangeReport record={record} />
        </div>
      </div>
      {decision && (
        <DesignModal
          title={decision === "approved" ? "수정안 승인" : "수정안 거절"}
          onClose={() => setDecision(null)}
          description="현재 화면의 예시 상태만 변경됩니다. 실제 정책에는 반영되지 않습니다."
        >
          {(close) => (
            <>
              <p className="my-6 text-sm">
                {record.medication} 수정안을{" "}
                {decision === "approved" ? "승인" : "거절"}하시겠습니까?
              </p>
              <div className="flex justify-end gap-3">
                <button
                  onClick={close}
                  className="min-h-11 rounded-full border border-solid border-pass-line bg-white px-6 text-sm"
                >
                  취소
                </button>
                <button
                  onClick={() => {
                    decide(record.id, decision);
                    navigate("/admin/policies");
                  }}
                  className="min-h-11 rounded-full border-0 bg-pass-navy px-6 text-sm font-bold text-white"
                >
                  {decision === "approved" ? "승인 확인" : "거절 확인"}
                </button>
              </div>
            </>
          )}
        </DesignModal>
      )}
      {sourceOpen && (
        <DesignModal
          title="공식 출처 원문 스냅샷"
          onClose={() => setSourceOpen(false)}
          description="디자인 확인용 예시 스냅샷이며 실제 규정 원문이 아닙니다."
        >
          <div className="my-6 rounded-xl bg-pass-pale p-5 text-sm/[1.9]">
            <strong>{detail.sourceKey} · line:29</strong>
            <p>{detail.after}</p>
            <p className="mb-0 text-xs text-pass-muted">
              제공된 시안의 변경 내용을 표시합니다.
            </p>
          </div>
        </DesignModal>
      )}
    </>
  );
}
