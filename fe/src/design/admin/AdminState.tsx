import { useState } from "react";
import type { ReactNode } from "react";
import { policyRecords } from "./adminData";
import { AdminContext } from "./AdminContext";
import type { AdminState } from "./AdminContext";
export function AdminProvider({ children }: { children: ReactNode }) {
  const [policies, setPolicies] = useState(policyRecords);
  const [retrying, setRetrying] = useState(false);
  const decide: AdminState["decide"] = (id, decision) => {
    setPolicies((current) =>
      current.map((record) =>
        record.id === id && record.status === "review" && record.approvable
          ? { ...record, status: decision, approvable: false }
          : record
      )
    );
  };
  return (
    <AdminContext
      value={{
        policies,
        decide,
        retrying,
        retrySource: () => setRetrying(true),
      }}
    >
      {children}
    </AdminContext>
  );
}
