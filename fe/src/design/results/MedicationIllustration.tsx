import type { DecisionStatus } from "../../features/assessment/types";

export default function MedicationIllustration({
  status,
  className = "",
  soft = false,
}: {
  status: DecisionStatus;
  className?: string;
  soft?: boolean;
}) {
  const prohibited = status === "PROHIBITED";
  const clear = status === "NO_RESTRICTION_FOUND";

  return (
    <span
      aria-hidden="true"
      className={`relative block h-28 w-36 shrink-0 grayscale ${soft ? "blur-[1.2px]" : ""} ${className}`}
    >
      <span
        className={`absolute top-3 left-7 size-[82px] rounded-full ${prohibited ? "bg-pass-coral/10" : "bg-pass-blue/8"}`}
      />
      {clear ? (
        <>
          <img
            src="/images/design/results/round-pill.svg"
            alt=""
            className="absolute top-1 left-[68px] block size-10 rotate-12"
          />
          <img
            src="/images/design/results/capsule-coral.svg"
            alt=""
            className="absolute top-11 left-1 block h-9 w-[72px] -rotate-6"
          />
          <img
            src="/images/design/results/capsule-blue.svg"
            alt=""
            className="absolute top-[53px] left-[55px] block h-9 w-[72px] -rotate-[25deg]"
          />
        </>
      ) : (
        <>
          <img
            src={`/images/design/results/capsule-${prohibited ? "coral" : "blue"}.svg`}
            alt=""
            className={`absolute top-9 left-8 block h-9 w-[72px] ${prohibited ? "-rotate-[15deg]" : "rotate-[18deg]"}`}
          />
          {!prohibited && (
            <>
              <img
                src="/images/design/results/round-pill.svg"
                alt=""
                className="absolute top-3 right-0 block size-8 rotate-12"
              />
              <span className="absolute right-1 bottom-5 size-5 rounded-full bg-pass-light-sky shadow-[inset_0_0_3px_#ffffffb3]" />
            </>
          )}
        </>
      )}
    </span>
  );
}
