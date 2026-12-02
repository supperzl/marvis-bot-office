export function applyPanelSnapshot(current, incoming) {
  if (!incoming) return current;
  const nextBots = Array.isArray(incoming.bots) ? incoming.bots : [];
  const prevBots = Array.isArray(current?.bots) ? current.bots : [];
  const failedOrUnknownEmpty = incoming.botListOk !== true && nextBots.length === 0;
  if (failedOrUnknownEmpty && prevBots.length > 0) {
    return {
      ...current,
      settings: incoming.settings || current.settings || {},
      stale: true,
      refreshError: incoming.refreshError || incoming.errors?.[0] || "refresh failed",
      errors: Array.isArray(incoming.errors) ? incoming.errors : current.errors || [],
    };
  }
  return {
    ...incoming,
    bots: nextBots,
    botListOk: incoming.botListOk === true,
    stale: Boolean(incoming.stale),
    refreshError: incoming.refreshError || incoming.errors?.[0] || "",
  };
}

export function panelEmptyState(snapshot, { initialized = false, error = "" } = {}) {
  if (!initialized) return { showEmpty: false, kind: "loading" };
  const bots = Array.isArray(snapshot?.bots) ? snapshot.bots : [];
  if (bots.length > 0) return { showEmpty: false, kind: snapshot?.stale ? "stale" : "ready" };
  if (snapshot?.botListOk === true) return { showEmpty: true, kind: "empty" };
  return { showEmpty: false, kind: error || snapshot?.refreshError || snapshot?.errors?.length ? "retry" : "loading" };
}
