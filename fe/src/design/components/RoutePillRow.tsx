import { useEffect, useState } from "react";

const PILL_GAP = 2;

export type RoutePillTone = "coral" | "blue" | "gray";

type Props = {
  count: number;
  baseSize: number;
  containerWidth: number;
  mobileBaseSize?: number;
  mobileContainerWidth?: number;
  tones?: RoutePillTone[];
  className?: string;
};

function useIsMobile(enabled: boolean) {
  const [mobile, setMobile] = useState(
    () =>
      enabled &&
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(max-width: 600px)").matches)
  );

  useEffect(() => {
    if (!enabled || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 600px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [enabled]);

  return mobile;
}

export default function RoutePillRow({
  count,
  baseSize,
  containerWidth,
  mobileBaseSize,
  mobileContainerWidth,
  tones,
  className = "",
}: Props) {
  const responsive =
    mobileBaseSize !== undefined && mobileContainerWidth !== undefined;
  const mobile = useIsMobile(responsive);

  if (count <= 0) return null;

  const activeBase = mobile && responsive ? mobileBaseSize : baseSize;
  const activeWidth =
    mobile && responsive ? mobileContainerWidth : containerWidth;
  const maxSingleRow = Math.floor(
    (activeWidth + PILL_GAP) / (activeBase / 2 + PILL_GAP)
  );
  const twoRows = count > maxSingleRow;
  const firstRowCount = twoRows ? Math.ceil(count / 2) : count;
  const rows = twoRows
    ? [
        { start: 0, length: firstRowCount },
        { start: firstRowCount, length: count - firstRowCount },
      ]
    : [{ start: 0, length: count }];
  const pillMaxWidth = Math.min(
    activeBase,
    (activeWidth - (firstRowCount - 1) * PILL_GAP) / firstRowCount
  );

  return (
    <span
      className={`flex w-full flex-col items-center gap-[2px] ${className}`}
    >
      {rows.map((row) => (
        <span
          key={row.start}
          className="flex w-full items-center justify-center gap-[2px]"
        >
          {Array.from({ length: row.length }, (_, offset) => {
            const index = row.start + offset;
            const tone: RoutePillTone =
              tones?.[index] ?? (index % 2 === 0 ? "coral" : "blue");
            return (
              <span
                key={index}
                style={{ maxWidth: `${pillMaxWidth}px` }}
                className="flex aspect-square min-w-0 flex-1 items-center justify-center"
              >
                <img
                  src={`${import.meta.env.BASE_URL}images/design/results/capsule-${tone === "coral" ? "coral" : "blue"}.svg`}
                  alt=""
                  className={`block h-auto w-full -rotate-[60deg] ${tone === "gray" ? "grayscale" : ""}`}
                />
              </span>
            );
          })}
        </span>
      ))}
    </span>
  );
}
