import { useEffect, useState } from "react";
import type {
  Reassessed,
  Reassessment,
} from "../../features/assessment/useAssessment";

/** 토스트를 보여 두는 시간(ms) */
const toastDuration = 6000;

function reassessingMessage(reassessment: Reassessment) {
  if (reassessment.reason === "session-expired") {
    return "판정을 이어 갈 수 있는 시간이 지났어요. 입력한 답을 그대로 두고 다시 판정할게요…";
  }
  const version = reassessment.activePolicyVersion
    ? `(정책 버전 ${reassessment.activePolicyVersion})`
    : "";
  return `판단 기준이 갱신됐어요${version}. 입력한 답을 그대로 두고 다시 판정할게요…`;
}

/**
 * 판정 세션을 이어 가지 못해(`409`, ADR-0010) 새 판정 세션으로 다시 판정하는 동안 결과 위에 띄우는
 * 인라인 경고. 화면을 막지 않고, 다시 판정을 마치면 사라진다.
 */
export function ReassessingWarning({
  reassessment,
}: {
  reassessment: Reassessment;
}) {
  return (
    <p
      role="alert"
      className="m-0 mb-5 rounded-2xl border border-solid border-caution bg-caution-bg px-4 py-3 text-sm/[1.7] text-caution"
    >
      {reassessingMessage(reassessment)}
    </p>
  );
}

/**
 * 새 판정 세션으로 다시 판정을 마쳤음을 알리는 토스트. 정책 버전이 바뀌었으면 이전 버전과 새 버전을
 * 함께 보여 준다. 잠시 뒤 저절로 사라진다.
 */
export function ReassessedToast({
  reassessed,
  policyVersion,
}: {
  reassessed: Reassessed;
  policyVersion: string;
}) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), toastDuration);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;
  const message =
    reassessed.fromPolicyVersion === policyVersion
      ? `같은 기준으로 다시 판정했어요 (정책 버전 ${policyVersion})`
      : `새 기준으로 다시 판정했어요 (${reassessed.fromPolicyVersion} → ${policyVersion})`;
  return (
    <div
      role="status"
      className="fixed top-24 right-6 z-40 rounded-2xl bg-ink px-4 py-3 text-sm/normal text-white shadow-card mobile:right-4 mobile:left-4"
    >
      {message}
    </div>
  );
}
