import { useEffect, useState } from "react";

export default function SearchingText() {
  const [dots, setDots] = useState(1);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      setDots((count) => (count % 3) + 1);
    }, 400);
    return () => window.clearInterval(timer);
  }, []);

  return <>{"검색 중이에요" + ".".repeat(dots)}</>;
}
