import { colors } from "./adminStyles";
import {
  dailyLabels,
  dailyViews,
  weeklyPolicyCounts,
  periodTotals,
} from "./adminData";
import type { Period } from "./adminData";

export function DailyViewsChart() {
  return (
    <figure
      className="m-0 flex h-[190px] flex-col pt-7"
      aria-label="12월 3일부터 14일까지 일별 조회수. 오늘 18,420회"
    >
      <div className="relative ml-7 flex h-[140px] items-end justify-between gap-3 border-0 border-b border-solid border-pass-line px-2 mobile:gap-1.5">
        {[0, 10000, 20000].map((value) => (
          <div
            key={value}
            style={{ bottom: `${value / 220}%` }}
            className="pointer-events-none absolute right-0 left-0 border-0 border-t border-solid border-pass-line"
          >
            <span className="absolute -left-7 -top-1.5 text-[9px] text-pass-slate">
              {value ? `${value / 10000}만` : "0"}
            </span>
          </div>
        ))}
        {dailyViews.map((value, index) => (
          <div
            key={index}
            className="relative z-1 flex h-full min-w-0 flex-1 flex-col justify-end"
          >
            {(index === 8 || index === 11) && (
              <span
                className={`absolute -left-4 w-[60px] text-center text-[10px] font-bold ${index === 8 ? "text-pass-coral" : "text-pass-navy"}`}
                style={{ bottom: `calc(${value / 220}% + 5px)` }}
              >
                {value.toLocaleString("ko-KR")}회
              </span>
            )}
            <div
              title={`12월 ${dailyLabels[index]}일 ${value.toLocaleString("ko-KR")}회`}
              style={{ height: `${value / 220}%` }}
              className={`min-h-1 w-full max-w-[22px] self-center rounded-t-md ${index === 8 ? "bg-pass-coral" : index === 11 ? "bg-pass-navy" : index % 3 === 0 ? "bg-[#c9e2f6]" : "bg-pass-light-sky"}`}
            />
            <span
              className={`absolute -bottom-5 w-full text-center text-[9px] ${index === 8 ? "font-bold text-pass-coral" : index === 11 ? "font-bold" : "text-pass-slate"}`}
            >
              {index % 2 === 0 || index === 11 ? dailyLabels[index] : ""}
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}
export function WeeklyPolicyChart() {
  return (
    <figure
      className="m-0 flex h-[174px] flex-col pt-4"
      aria-label="주간 AI 판단 처리 추이"
    >
      <div className="relative ml-6 flex h-[135px] items-end justify-around gap-6 border-0 border-b border-solid border-pass-line px-2 mobile:gap-3">
        {[0, 50, 100].map((value) => (
          <div
            key={value}
            style={{ bottom: `${value / 1.1}%` }}
            className="pointer-events-none absolute right-0 left-0 border-0 border-t border-solid border-pass-bg"
          >
            <span className="absolute -left-6 -top-1.5 text-[9px] text-pass-slate">
              {value}
            </span>
          </div>
        ))}
        {weeklyPolicyCounts.map((item) => (
          <div
            key={item.day}
            className="relative flex h-full max-w-7 min-w-0 flex-1 flex-col justify-end gap-0.5"
          >
            <div
              style={{ height: `${item.review / 1.1}%` }}
              className="min-h-1 rounded-sm bg-pass-coral"
            />
            <div
              style={{ height: `${item.applied / 1.1}%` }}
              className="rounded-sm bg-pass-blue"
            />
            <div
              style={{ height: `${item.unchanged / 1.1}%` }}
              className="rounded-sm bg-[#c9e2f6]"
            />
            <span className="absolute -bottom-5 w-full whitespace-nowrap text-center text-[9px] text-pass-slate">
              {item.day}
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}
export function ChartLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-[10px] text-pass-slate">
      {[
        ["변경 없음", "bg-[#c9e2f6]"],
        ["자동 반영", "bg-pass-blue"],
        ["검토 필요", "bg-pass-coral"],
      ].map(([label, tone]) => (
        <span key={label} className="flex items-center gap-1">
          <span className={`size-2.5 rounded-xs ${tone}`} />
          {label}
        </span>
      ))}
    </div>
  );
}
export function LineChart({
  values,
  max,
  unit,
  emphasis,
  errors,
}: {
  values: number[];
  max: number;
  unit: string;
  emphasis: number;
  errors?: number[];
}) {
  const y = (value: number) => 100 - (value / max) * 85;
  const points = values.map((value, index) => [
    (index / (values.length - 1)) * 100,
    y(value),
  ]);
  const area = `polygon(0% 100%, ${points.map(([x, pointY]) => `${x}% ${pointY}%`).join(", ")}, 100% 100%)`;
  const line = `polygon(${[...points.map(([x, pointY]) => `${x}% ${pointY! - 0.8}%`), ...points.toReversed().map(([x, pointY]) => `${x}% ${pointY! + 0.8}%`)].join(", ")})`;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return (
    <figure
      className="m-0 px-5 pt-8 pb-6"
      aria-label={`${values.map((value, index) => `${index === values.length - 1 ? "현재" : index * 4 + "시"} ${value}${unit}`).join(", ")}`}
    >
      <div className="relative h-[110px] border-0 border-y border-solid border-pass-bg">
        <div
          className="absolute inset-0 bg-pass-blue/15"
          style={{ clipPath: area }}
        />
        <div
          className="absolute inset-0 bg-pass-blue"
          style={{ clipPath: line }}
        />
        <div
          style={{ top: `${y(average)}%` }}
          className="absolute right-0 left-0 border-0 border-t border-dotted border-pass-light-sky"
        >
          <span className="absolute -left-5 -top-2 text-[8px] text-pass-midnight">
            평균
          </span>
        </div>
        {values.map((value, index) => (
          <div
            key={index}
            style={{
              left: `${(index / (values.length - 1)) * 100}%`,
              top: `${y(value)}%`,
            }}
            className="absolute"
          >
            {(index === emphasis || index === values.length - 1) && (
              <>
                <span
                  className={`absolute -left-1 -top-1 size-2 rounded-full ${index === emphasis ? "bg-pass-coral" : "bg-[#2e5283]"}`}
                />
                <span
                  className={`absolute -left-6 -top-5 w-12 text-center text-[9px] font-medium ${index === emphasis ? "text-pass-coral" : "text-pass-midnight"}`}
                >
                  {value}
                  {unit}
                </span>
              </>
            )}
          </div>
        ))}
        {errors?.map(
          (value, index) =>
            value > 0 && (
              <div
                key={index}
                style={{
                  left: `calc(${(index / (values.length - 1)) * 100}% - 7px)`,
                  height: value * 3,
                }}
                className={`absolute bottom-0 w-4 border-0 border-b border-solid border-white ${index === 0 ? "bg-pass-coral" : "bg-pass-blue"}`}
              >
                {index === 0 && (
                  <span className="absolute -top-4 text-[9px] text-pass-coral">
                    {value}회
                  </span>
                )}
              </div>
            )
        )}
        {["00시", "08시", "12시", "20시", "현재"].map((label, index) => (
          <span
            key={label}
            style={{ left: `${[0, 33.3, 50, 83.3, 100][index]}%` }}
            className={`absolute -bottom-5 -translate-x-1/2 whitespace-nowrap text-[9px] ${label === "현재" ? "font-bold" : "text-pass-slate"}`}
          >
            {label}
          </span>
        ))}
      </div>
    </figure>
  );
}
export function DecisionDonut({ period }: { period: Period }) {
  const portions = [
    { label: "반입 가능", percent: 64, color: colors.navy },
    { label: "주의 · 서류 필요", percent: 25, color: colors.blue },
    { label: "반입 금지", percent: 11, color: colors.coral },
  ];
  return (
    <div>
      <div
        role="img"
        aria-label="반입 가능 64%, 주의·서류 필요 25%, 반입 금지 11%"
        className="relative mx-auto flex size-28 items-center justify-center rounded-full"
        style={{
          background: `conic-gradient(${colors.navy} 0% 64%, ${colors.blue} 64% 89%, ${colors.coral} 89% 100%)`,
        }}
      >
        <div className="absolute inset-[15px] rounded-full bg-white" />
        <div className="relative text-center">
          <strong className="font-pass-label text-base font-bold">
            {(periodTotals[period] / 1000).toFixed(1)}k
          </strong>
          <div className="text-[9px] text-pass-slate">
            {period === "today"
              ? "오늘"
              : period === "week"
                ? "이번 주"
                : "이번 달"}{" "}
            조회
          </div>
        </div>
      </div>
      <dl className="mt-4 mb-0 grid gap-1.5 text-xs">
        {portions.map((item) => (
          <div key={item.label} className="flex justify-between">
            <dt className="flex items-center gap-2 text-pass-slate">
              <span
                className="size-2.5 rounded-full"
                style={{ background: item.color }}
              />
              {item.label}
            </dt>
            <dd
              className="m-0 font-pass-label font-bold"
              style={{ color: item.color }}
            >
              {item.percent}%
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
