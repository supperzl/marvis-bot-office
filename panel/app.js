import { OfficeRenderer } from "./renderer.js";
import { allocateSlots, createSlotExpiryController, SLOT_RECHECK_INTERVAL_MS } from "./slacking.js";
import { closeInspector, showBotInspector, showOwnerInspector } from "./inspector.js";
import { strings } from "./i18n.js";
import { applyPanelSnapshot, panelEmptyState, reconcileOwnerFromSnapshot } from "./snapshot-policy.js";

const api = {
  request(name, data) { const request = window.orca?.plugin?.request; return request ? request.call(window.orca.plugin, name, data) : Promise.reject(new Error("Orca plugin bridge is still connecting")); },
  replyDecision(data) { return this.request("office.replyDecision", data); },
  openBotHome(data) { return this.request("office.openBotHome", data); },
  setOwner(data) { return this.request("office.setOwner", data); },
  ownerImage() { return this.request("office.getOwnerImage", {}); },
  ownerState() { return this.request("office.getOwnerState", {}); },
};

const canvas = document.querySelector("canvas"); const inspector = document.querySelector("#inspector"); const status = document.querySelector("#status"); const empty = document.querySelector("#empty-state"); const title = document.querySelector("#app-title"); const subtitle = document.querySelector("#app-subtitle");
let snapshot = { bots: [], botListOk: false, summary: {}, settings: {} };
let assignments = {};
let ownerState = { mode: "preset:marvis", path: "", image: "" };
let ownerMutationsInFlight = 0;
let loading = true;
let initialized = false;
let lastError = "";

const renderer = new OfficeRenderer(canvas, {
  onBot(bot) { showBotInspector(inspector, bot, api, () => void refresh(true), snapshot.settings?.language); },
  onOwner() { showOwnerInspector(inspector, ownerState, api, handleOwnerChange, snapshot.settings?.language); },
});
await renderer.ready();

function renderOwnerNow() {
  renderer.update({
    bots: snapshot.bots || [],
    assignment: assignments,
    ownerMode: ownerState.mode,
    ownerImage: ownerState.image || "",
    language: snapshot.settings?.language,
  });
  renderer.draw(performance.now());
}

function handleOwnerChange(nextOwner, { pending = false, settled = false } = {}) {
  if (pending) ownerMutationsInFlight += 1;
  if (settled) ownerMutationsInFlight = Math.max(0, ownerMutationsInFlight - 1);
  ownerState = {
    mode: nextOwner?.mode || ownerState.mode || "preset:marvis",
    path: nextOwner?.path !== undefined ? String(nextOwner.path || "") : ownerState.path,
    image: nextOwner?.image !== undefined ? String(nextOwner.image || "") : ownerState.image,
  };
  if (snapshot.settings) {
    snapshot.settings = {
      ...snapshot.settings,
      ownerAvatarMode: ownerState.mode,
      ownerAvatarPath: ownerState.path,
    };
  }
  renderOwnerNow();
}

function renderHeader(copy) {
  const overlay = panelEmptyState(snapshot, { initialized, error: lastError });
  title.textContent = copy.title;
  subtitle.textContent = overlay.kind === "loading"
    ? copy.loading
    : overlay.kind === "retry" || overlay.kind === "stale"
      ? `${copy.subtitle} · ${copy.loading}`
      : copy.subtitle;
  const decisions = Number(snapshot.summary?.decisionCount || 0); const total = Number(snapshot.summary?.totalBots || 0); const working = Number(snapshot.summary?.workingBots || 0);
  status.innerHTML = `<button id="needs" class="${decisions ? "attention" : "positive"}">${decisions ? `● ${decisions} ${copy.needs}` : `✓ ${copy.noDecisions}`}</button><span>${working}/${total} ${copy.working}</span><button id="refresh">${copy.refresh}</button>`;
  status.querySelector("#refresh").onclick = () => void refresh(true);
  status.querySelector("#needs").onclick = () => { const bot = snapshot.decisionList?.[0] || snapshot.bots?.find((entry) => entry.needsDecision); if (bot) showBotInspector(inspector, bot, api, () => void refresh(true), snapshot.settings?.language); };
}

function apply(next) {
  if (!next) return;
  initialized = true; lastError = ""; loading = false;
  snapshot = applyPanelSnapshot(snapshot, next);
  ownerState = reconcileOwnerFromSnapshot(ownerState, snapshot, { pendingMutation: ownerMutationsInFlight > 0 });
  const copy = strings(snapshot.settings?.language);
  assignments = allocateSlots(snapshot.bots || [], { ...(snapshot.settings || {}), previous: assignments });
  renderHeader(copy);
  const overlay = panelEmptyState(snapshot, { initialized, error: lastError });
  empty.hidden = !overlay.showEmpty;
  if (overlay.showEmpty) empty.innerHTML = `<strong>${copy.noBots}</strong><span>${copy.noBotsDetail}</span>`;
  renderer.update({
    bots: snapshot.bots || [],
    assignment: assignments,
    ownerMode: ownerState.mode,
    ownerImage: ownerState.image || "",
    language: snapshot.settings?.language,
  });
}

function renderLoading() { const copy = strings(snapshot.settings?.language); renderHeader(copy); }
let bridgeAttempts = 0;
async function refresh(force = false) {
  try {
    if (loading) renderLoading();
    const [next, state, owner] = await Promise.all([
      api.request("office.getSnapshot", { force }),
      api.ownerState().catch(() => null),
      api.ownerImage().catch(() => null),
    ]);
    bridgeAttempts = 0;
    if (ownerMutationsInFlight === 0 && (state || owner)) {
      ownerState = {
        mode: state?.mode || ownerState.mode || "preset:marvis",
        path: state?.path !== undefined ? String(state.path || "") : ownerState.path,
        image: state?.image !== undefined ? String(state.image || "") : (owner?.image ?? ownerState.image),
      };
    }
    apply(next);
  } catch (error) {
    if (bridgeAttempts++ < 8) { setTimeout(() => void refresh(force), 180); return; }
    loading = false; lastError = String(error.message || error); empty.hidden = true;
    renderHeader(strings(snapshot.settings?.language));
  }
}

if (window.orca?.plugin?.on) window.orca.plugin.on("office.snapshot", (next) => apply(next));
window.addEventListener("keydown", (event) => { if (event.key === "Escape") closeInspector(inspector); });
window.__marvisInjectSnapshot = (next) => apply(next);

window.__marvisDisposeSlotTimer?.();
const slotExpiryController = createSlotExpiryController({
  getSnapshot: () => snapshot,
  getAssignments: () => assignments,
  setAssignments: (next) => { assignments = next; },
  onChange: () => {
    renderer.update({
      bots: snapshot.bots || [],
      assignment: assignments,
      ownerMode: ownerState.mode,
      ownerImage: ownerState.image || "",
      language: snapshot.settings?.language,
    });
  },
  intervalMs: SLOT_RECHECK_INTERVAL_MS,
});
window.__marvisDisposeSlotTimer = slotExpiryController.dispose;
window.addEventListener("pagehide", slotExpiryController.dispose);
window.addEventListener("beforeunload", slotExpiryController.dispose);

await refresh(false);
