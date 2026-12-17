import type { ReactNode } from "react";
import { textButtonClassName } from "../components/controlStyles";
import DiffLines from "../../components/PolicyDiff/DiffLines";
import type { PolicyRecord } from "./adminData";
import { policyDetailData } from "./policyDetailData";

export function DetailSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-solid border-[#c8ced7] bg-white">
      <h2 className="m-0 border-0 border-b border-solid border-[#d8dce2] bg-pass-bg px-4 py-1 text-center text-sm font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}
export function DetailRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="m-0 text-xs/[1.8]">
      {rows.map(([label, value], index) => (
        <div
          key={label + index}
          className="grid grid-cols-[104px_minmax(0,1fr)] border-0 border-b border-solid border-[#d8dce2] last:border-b-0 mobile:grid-cols-1"
        >
          <dt className="border-0 border-r border-solid border-[#d8dce2] bg-pass-bg px-4 py-1 font-bold mobile:border-r-0">
            {label}
          </dt>
          <dd className="m-0 min-w-0 break-words px-4 py-1">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function RunInformation({ record }: { record: PolicyRecord }) {
  const detail = policyDetailData(record);
  return (
    <DetailSection title="로그 정보">
      <DetailRows
        rows={[
          [
            "실행 ID",
            record.id === "policy-1"
              ? "81a5ca6d-7c05-4417-883b-ada11b918935"
              : `demo-run-${record.id}`,
          ],
        ]}
      />
      <div className="grid grid-cols-2 mobile:grid-cols-1">
        <DetailRows
          rows={[
            ["입력 종류", "공식 출처 점검"],
            ["시작", `${detail.date} ${record.timestamp.slice(-5)}`],
          ]}
        />
        <DetailRows
          rows={[
            ["대상", "예시 정책 데이터"],
            ["종료", `${detail.date} ${record.timestamp.slice(-5)}:52`],
          ]}
        />
      </div>
    </DetailSection>
  );
}
export function RunTimeline({ record }: { record: PolicyRecord }) {
  const detail = policyDetailData(record);
  const entries = [
    [
      "공식 출처 점검",
      `${detail.date} ${record.timestamp.slice(-5)}`,
      `${detail.sourceKey}: 기준 판을 기준 스냅샷으로 삼는다`,
    ],
    [
      "공식 출처 점검",
      `${detail.date} ${record.timestamp.slice(-5)}:49`,
      `${detail.sourceKey}: 새 판을 수집해 기준 판과 비교한다`,
    ],
    [
      "공식 출처 점검",
      `${detail.date} ${record.timestamp.slice(-5)}:49`,
      "공식 출처 1곳을 수집한다",
    ],
    [
      "공식 출처 점검",
      `${detail.date} ${record.timestamp.slice(-5)}:49`,
      `${detail.sourceKey}: 본문이 바뀌었다(본문 1곳)`,
    ],
    [
      "공식 출처 점검",
      `${detail.date} ${record.timestamp.slice(-5)}:49`,
      "바뀐 본문을 LLM으로 분류한다. 바뀐 내용을 규정별 변경 목록으로 정리한다",
    ],
    [
      "데이터 수정",
      `${detail.date} ${record.timestamp.slice(-5)}:52`,
      "변경 목록을 정책 원본 사본에 적용한다(1건)",
    ],
  ];
  return (
    <DetailSection title="진행 기록">
      <ol className="m-0 list-none p-0">
        {entries.map(([title, time, message], index) => (
          <li
            key={index}
            className="grid grid-cols-[24px_180px_minmax(0,1fr)] border-0 border-b border-solid border-[#d8dce2] text-xs last:border-b-0 mobile:grid-cols-[24px_minmax(0,1fr)]"
          >
            <span className="flex items-center justify-center border-0 border-r border-solid border-[#d8dce2] bg-pass-bg">
              {index + 1}
            </span>
            <div className="border-0 border-r border-solid border-[#d8dce2] px-4 py-1">
              <strong>{title}</strong>
              <p className="mt-1 mb-0 text-[10px] text-pass-slate">{time}</p>
            </div>
            <p className="m-0 flex items-center px-4 py-2 leading-[1.7] mobile:col-start-2">
              {message}
            </p>
          </li>
        ))}
      </ol>
    </DetailSection>
  );
}
export function ChangeDetails({ record }: { record: PolicyRecord }) {
  const detail = policyDetailData(record);
  return (
    <DetailSection title="변경 내용">
      <p className="m-0 border-0 border-b border-solid border-[#d8dce2] px-4 py-1 text-xs/[1.8]">
        공식 출처 1곳({detail.sourceKey})을 점검했어요. 본문이 바뀐 곳은
        1곳이에요. 바뀐 구간 1건 중 규정의 뜻이 바뀐 곳은 1건이에요. 정책
        데이터만 고치면 되는 곳은 1건이에요.
      </p>
      <DetailRows
        rows={[
          [
            "버전",
            <>
              <strong>
                v2 → v3
                <br />
                {record.source} {detail.sourceKey}
              </strong>
              <br />
              {detail.description}
            </>,
          ],
          ["판단", "AI 판단: 규정의 뜻이 바뀜 · 데이터 수정"],
          [
            "변경 (line:29)",
            <DiffLines
              key="diff"
              before={detail.before}
              after={detail.after}
            />,
          ],
          [
            "결론",
            <>
              {detail.conclusion}
              <br />
              기존 규칙 유형 그대로 정책 데이터만 수정하는 예시입니다.
            </>,
          ],
        ]}
      />
    </DetailSection>
  );
}
export function ProposalDetails({
  record,
  onSource,
}: {
  record: PolicyRecord;
  onSource: () => void;
}) {
  const detail = policyDetailData(record);
  const decided = record.status === "approved" || record.status === "rejected";
  return (
    <DetailSection title="수정안">
      <DetailRows
        rows={[
          ["수정안 버전", "1"],
          ["기준 커밋", "2147eca7f87c"],
          [
            "승인 가능 여부",
            record.approvable ? (
              <>
                검증을 완료한 예시 수정안입니다.
                <br />
                승인 또는 거절은 현재 화면의 예시 상태에만 반영됩니다.
              </>
            ) : decided ? (
              "처리가 완료된 예시 수정안입니다."
            ) : (
              <>
                <strong>승인할 수 없는 수정안입니다.</strong>
                <br />
                검증을 실행하지 않은 수정안입니다.
                <br />이 수정안은 읽기 전용이며 승인과 거절을 할 수 없습니다.
              </>
            ),
          ],
          [
            "공식 근거",
            <>
              변경 UPDATE-{detail.ruleKey}
              <br />◆ {detail.after}
              <br />
              출처 {detail.sourceKey} · 위치 line:29
              <br />
              <button
                onClick={onSource}
                className={
                  textButtonClassName +
                  " border-0 bg-transparent p-0 text-left text-pass-midnight underline underline-offset-2"
                }
              >
                공식 출처 원문 스냅샷 보기
              </button>
            </>,
          ],
          ["정책 diff", `${detail.ruleKey} · 수정`],
          [
            "대표 입력 변경 전후 판정",
            record.approvable || decided
              ? "소지 기간 45일: 확인 필요 → 사전 확인 필요 (예시)"
              : "기록된 대표 입력이 없습니다.",
          ],
          [
            "검증 시도",
            record.approvable || decided
              ? "예시 검증 1회 완료"
              : "기록된 검증 시도가 없습니다.",
          ],
        ]}
      />
    </DetailSection>
  );
}
export function ChangeReport({ record }: { record: PolicyRecord }) {
  const detail = policyDetailData(record);
  return (
    <DetailSection title="변경 보고서">
      <DetailRows
        rows={[
          ["변경", <strong key="change-count">1건</strong>],
          [
            "수정 필요",
            <>
              1건
              <br />
              1. {detail.ruleKey} · 수정 필요 · 데이터 수정
            </>,
          ],
          [
            "변경",
            <DiffLines
              key="diff"
              before={detail.beforeValue}
              after={detail.afterValue}
            />,
          ],
          ["로직 유형", detail.kind],
          ["고른 까닭", detail.description],
          [
            "다음 단계",
            "사람이 내용을 확인해야 합니다. 이 화면은 예시이며 실제 정책이나 대상 코드를 변경하지 않습니다.",
          ],
        ]}
      />
    </DetailSection>
  );
}
