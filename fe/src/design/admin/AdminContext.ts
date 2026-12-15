import { createContext } from "react";
import type { PolicyRecord } from "./adminData";
export type AdminState = {
  policies: PolicyRecord[];
  decide: (id: string, decision: "approved" | "rejected") => void;
  retrying: boolean;
  retrySource: () => void;
};
export const AdminContext = createContext<AdminState | null>(null);
