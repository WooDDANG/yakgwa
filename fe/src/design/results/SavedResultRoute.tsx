import { useEffect, useState } from "react";
import { Navigate, useParams } from "react-router";
import { useDemo } from "../model/useDemo";
import ResultsPage from "./ResultsPage";

export default function SavedResultRoute() {
  const { id } = useParams();
  const { sessionChecked, session, result, openPass } = useDemo();
  const [failedId, setFailedId] = useState<string>();
  const member = session === "member";
  const ready = result?.id === id;

  useEffect(() => {
    if (!sessionChecked || !member || !id || ready) return;
    const controller = new AbortController();
    void openPass({ id }, controller.signal).then((ok) => {
      if (!ok && !controller.signal.aborted) setFailedId(id);
    });
    return () => controller.abort();
  }, [sessionChecked, member, id, ready, openPass]);

  if (sessionChecked && !member) return <Navigate to="/lookup" replace />;
  if (failedId === id) return <Navigate to="/history" replace />;
  if (!sessionChecked || !ready) {
    return (
      <p role="status" className="mt-8 text-center text-sm text-pass-muted">
        조회 결과를 불러오고 있어요.
      </p>
    );
  }
  return <ResultsPage key={id} />;
}
