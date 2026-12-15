import { useContext } from "react";
import { AdminContext } from "./AdminContext";
export function useAdmin() {
  const state = useContext(AdminContext);
  if (!state) throw new Error("관리자 화면에는 AdminProvider가 필요합니다.");
  return state;
}
