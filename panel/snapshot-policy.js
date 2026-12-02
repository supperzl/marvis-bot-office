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

export function applyOptimisticOwnerUpdate(current = {}, patch = {}) {
  const base = {
    mode: String(current?.mode || "preset:marvis"),
    path: String(current?.path || ""),
    image: String(current?.image || ""),
  };
  const mode = patch.mode !== undefined ? String(patch.mode) : base.mode;
  if (patch.clearImage) return { mode, path: "", image: "" };
  const path = patch.path !== undefined ? String(patch.path || "") : base.path;
  const image = patch.image !== undefined ? String(patch.image || "") : base.image;
  return { mode, path, image };
}

export function reconcileOwnerResponse(current = {}, response = null) {
  if (!response || typeof response !== "object") return current;
  return {
    mode: String(response.mode || current?.mode || "preset:marvis"),
    path: response.path !== undefined ? String(response.path || "") : String(current?.path || ""),
    image: response.image !== undefined ? String(response.image || "") : String(current?.image || ""),
  };
}

export function reconcileOwnerFromSnapshot(current = {}, snapshot = null, { pendingMutation = false } = {}) {
  if (pendingMutation) return current;
  const nextMode = snapshot?.settings?.ownerAvatarMode;
  if (typeof nextMode !== "string" || !nextMode) return current;
  const nextPath = String(snapshot.settings.ownerAvatarPath || "");
  const prevMode = String(current?.mode || "preset:marvis");
  const prevPath = String(current?.path || "");
  const prevImage = String(current?.image || "");
  if (nextMode !== prevMode) {
    return {
      mode: nextMode,
      path: nextPath,
      image: nextPath && nextPath === prevPath ? prevImage : "",
    };
  }
  if (nextPath !== prevPath) {
    if (!nextPath && prevImage.startsWith("data:image/")) return current;
    return { mode: nextMode, path: nextPath, image: nextPath ? prevImage : "" };
  }
  return current;
}
