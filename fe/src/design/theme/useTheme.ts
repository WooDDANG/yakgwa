import { useLayoutEffect, useState } from "react";

const storageKey = "yakgwa.theme";

function initialTheme() {
  try {
    return localStorage.getItem(storageKey) === "dark";
  } catch {
    return false;
  }
}

export function useTheme(pathname: string) {
  const [dark, setDark] = useState(initialTheme);
  const enabled = !/^\/(admin|maintenance)(\/|$)/i.test(pathname);
  useLayoutEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    root.dataset.theme = dark ? "dark" : "light";
    return () => {
      delete root.dataset.theme;
    };
  }, [enabled, dark]);
  function toggle() {
    const next = !dark;
    setDark(next);
    try {
      localStorage.setItem(storageKey, next ? "dark" : "light");
    } catch {
      // 브라우저 저장소가 차단돼도 현재 화면에서는 전환할 수 있다.
    }
  }
  return { enabled, dark: enabled && dark, toggle };
}
