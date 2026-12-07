// PROTOTYPE: 버리는 코드. main에 머지하지 않는다(prototype/fe-follow-up-renderer 브랜치 전용).
import { useEffect } from "react";
import { useSearchParams } from "react-router";

type PrototypeSwitcherProps = {
  variants: { key: string; name: string }[];
};

export function useVariant(keys: string[]) {
  const [params] = useSearchParams();
  const current = params.get("variant") ?? keys[0];
  return keys.includes(current) ? current : keys[0];
}

function PrototypeSwitcher({ variants }: PrototypeSwitcherProps) {
  const [params, setParams] = useSearchParams();
  const keys = variants.map(({ key }) => key);
  const current = useVariant(keys);
  const index = keys.indexOf(current);

  function go(step: number) {
    const next = keys[(index + step + keys.length) % keys.length];
    const updated = new URLSearchParams(params);
    updated.set("variant", next);
    setParams(updated, { replace: true });
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      if (event.key === "ArrowLeft") go(-1);
      if (event.key === "ArrowRight") go(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (import.meta.env.PROD) return null;

  const name = variants[index]?.name;
  return (
    <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink px-2 py-2 text-sm text-white shadow-2xl ring-4 ring-pink/60">
      <button
        type="button"
        onClick={() => go(-1)}
        className="rounded-full px-3 py-1 hover:bg-white/20"
        aria-label="이전 변형"
      >
        ←
      </button>
      <span className="font-mono">
        PROTOTYPE {current} ({name})
      </span>
      <button
        type="button"
        onClick={() => go(1)}
        className="rounded-full px-3 py-1 hover:bg-white/20"
        aria-label="다음 변형"
      >
        →
      </button>
    </div>
  );
}

export default PrototypeSwitcher;
