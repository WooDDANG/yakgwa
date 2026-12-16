import { useState } from "react";
import { PageTitle, Panel, PeriodSelect, Ring } from "./AdminPrimitives";
import { LineChart } from "./AdminCharts";
import SourceStatus from "./SourceStatus";
import { systemMetrics, periodTotals } from "./adminData";
import type { Period } from "./adminData";
import { useAdmin } from "./useAdmin";

export default function MetricsPage() {
  const [errorPeriod, setErrorPeriod] = useState<Period>("today");
  const [confidencePeriod, setConfidencePeriod] = useState<Period>("today");
  const { retrying } = useAdmin();
  const errorCounts = {
    today: systemMetrics.errorCount,
    week: Math.round((periodTotals.week * systemMetrics.errorRate) / 100),
    month: Math.round((periodTotals.month * systemMetrics.errorRate) / 100),
  };
  const confidence = { today: 87, week: 89, month: 88 }[confidencePeriod];
  return (
    <>
      <PageTitle>시스템 운영 척도</PageTitle>
      <div className="mb-6 grid grid-cols-[1.42fr_1fr] gap-5 max-[1100px]:grid-cols-1">
        <Panel
          title="API 응답 시간 및 오류 개수"
          className="min-h-[244px]"
          extra={
            <span className="text-[10px] text-pass-slate">
              최대 265ms · 평균 182ms · 최소 153ms
            </span>
          }
        >
          <LineChart
            values={systemMetrics.response}
            max={320}
            unit="ms"
            emphasis={3}
            errors={systemMetrics.errors}
          />
        </Panel>
        <Panel
          title="API 응답 오류율"
          className="min-h-[244px]"
          extra={
            <PeriodSelect
              value={errorPeriod}
              onChange={setErrorPeriod}
              label="API 오류율 조회 기간"
            />
          }
        >
          <div className="flex items-center justify-around gap-4 pt-5">
            <div className="text-center">
              <p className="mt-0 mb-2 text-xs">오류</p>
              <strong className="font-pass-label text-[30px] font-extrabold text-pass-coral">
                {errorCounts[errorPeriod]}건
              </strong>
              <p className="mt-1 mb-0 text-sm font-bold text-pass-slate">
                (0.18%)
              </p>
            </div>
            <Ring
              value={systemMetrics.successRate}
              label="API 성공률 99.82%, 오류율 0.18%"
              tone="navy"
            >
              <span className="text-sm text-pass-coral">0.18%</span>
              <br />
              <span className="text-sm">99.82%</span>
            </Ring>
          </div>
        </Panel>
        <Panel
          title="AI 판단 평균 신뢰도"
          className="min-h-[244px]"
          extra={
            <span className="text-[10px] text-pass-slate">
              최고 98% · 평균 87% · 최저 52%
            </span>
          }
        >
          <LineChart
            values={systemMetrics.confidence}
            max={125}
            unit="%"
            emphasis={5}
          />
        </Panel>
        <Panel
          title="AI 판단 평균 신뢰도"
          className="min-h-[244px]"
          extra={
            <PeriodSelect
              value={confidencePeriod}
              onChange={setConfidencePeriod}
              label="AI 신뢰도 조회 기간"
            />
          }
        >
          <div className="flex items-center justify-around gap-4 pt-5">
            <div className="text-center">
              <p className="mt-0 mb-2 text-xs">신뢰도</p>
              <strong className="font-pass-label text-[30px] font-extrabold text-[#2e5283]">
                {confidence}%
              </strong>
            </div>
            <Ring
              value={confidence}
              label={`평균 신뢰도 ${confidence}%`}
              tone="blue"
            >
              <span className="text-sm">{confidence}%</span>
            </Ring>
          </div>
        </Panel>
      </div>
      <Panel
        title="공식 출처별 수집 · 동기화 상태"
        extra={
          <span className="text-xs font-bold text-pass-blue">
            {retrying ? "2정상 · 2동기화" : "2정상 · 1동기화 · 1지연"}
          </span>
        }
      >
        <SourceStatus detailed />
        {retrying && (
          <p role="status" className="mb-0 mt-3 text-xs text-pass-blue">
            호주 TGA 수집 재시도를 시작했습니다. 예시 화면에서 진행 상태를
            표시합니다.
          </p>
        )}
      </Panel>
    </>
  );
}
