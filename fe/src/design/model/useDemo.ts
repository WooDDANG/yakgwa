import { useContext } from "react";
import { DemoContext } from "./DemoContext";

export function useDemo() {
  const context = useContext(DemoContext);
  if (!context) throw new Error("DemoProvider 안에서 사용해야 합니다.");
  return context;
}
