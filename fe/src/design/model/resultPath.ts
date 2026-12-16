export function resultPath(historyId?: string) {
  return historyId ? "/results/" + encodeURIComponent(historyId) : "/results";
}
