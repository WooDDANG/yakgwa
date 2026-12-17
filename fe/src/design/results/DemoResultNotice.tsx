import EvidenceSources from "./EvidenceSources";
import { resultEvidenceOf } from "./resultDetails";
import ScopeBanner from "../../components/AssessmentReport/ScopeBanner";
import type { AssessmentMetadata } from "../model/types";

export default function DemoResultNotice({
  metadata,
  showScope = true,
}: {
  metadata?: AssessmentMetadata;
  showScope?: boolean;
}) {
  return (
    <div className="grid gap-3 text-xs/[1.8] text-pass-muted">
      {showScope && (
        <ScopeBanner
          inheritText
          scope={metadata?.scope}
          coverage={metadata?.coverage}
        />
      )}
      {metadata ? (
        <p className="m-0">
          정책 버전 {metadata.policyVersion} · 검토일 {metadata.reviewedOn}
          <br />
          품목 데이터 {metadata.medicationDataVersion}
          <br />
          {metadata.disclaimer}
        </p>
      ) : (
        <p className="m-0">
          이 기록에는 정책 정보가 없어요. 재조회해 현재 기준을 확인하세요.
        </p>
      )}
      {metadata && metadata.referenceSources.length > 0 && (
        <details className="rounded-xl border border-solid border-pass-line bg-pass-panel px-3 py-2">
          <summary className="cursor-pointer font-semibold">
            판정에 참고한 공식 출처
          </summary>
          <div className="mt-2">
            <EvidenceSources
              evidence={resultEvidenceOf(metadata.referenceSources)}
            />
          </div>
        </details>
      )}
      <p className="m-0">
        법적·의학적 자문이나 공식 통관 허가를 제공하지 않습니다.
      </p>
    </div>
  );
}
