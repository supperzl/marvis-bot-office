import { OfficeRenderer } from "./renderer.js";
import { allocateSlots } from "./slacking.js";
import { closeInspector, showBotInspector, showOwnerInspector } from "./inspector.js";
import { strings } from "./i18n.js";

const api = {
  request(name, data) { const request = window.orca?.plugin?.request; return request ? request.call(window.orca.plugin, name, data) : Promise.reject(new Error("Orca plugin bridge is still connecting")); },
  replyDecision(data) { return this.request("office.replyDecision", data); }, openBotHome(data) { return this.request("office.openBotHome", data); }, setOwner(data) { return this.request("office.setOwner", data); }, ownerImage() { return this.request("office.getOwnerImage", {}); }, ownerState() { return this.request("office.getOwnerState", {}); },
};

const canvas = document.querySelector("canvas"); const inspector = document.querySelector("#inspector"); const status = document.querySelector("#status"); const empty = document.querySelector("#empty-state"); const title = document.querySelector("#app-title"); const subtitle = document.querySelector("#app-subtitle");
let snapshot = { bots: [], summary: {}, settings: {} }; let assignments = {}; let ownerImage = ""; let ownerState = { mode: "preset:marvis", path: "" }; let loading = true;
const renderer = new OfficeRenderer(canvas, {
  onBot(bot) { showBotInspector(inspector, bot, api, () => void refresh(true), snapshot.settings?.language); },
  onOwner() { showOwnerInspector(inspector, ownerState, api, () => void refresh(true), snapshot.settings?.language); },
});
await renderer.ready();

function renderHeader(copy) {
  title.textContent = copy.title; subtitle.textContent = copy.subtitle;
  const decisions = Number(snapshot.summary?.decisionCount || 0); const total = Number(snapshot.summary?.totalBots || 0); const working = Number(snapshot.summary?.workingBots || 0);
  status.innerHTML = `<button id="needs" class="${decisions ? "attention" : "positive"}">${decisions ? `● ${decisions} ${copy.needs}` : `✓ ${copy.noDecisions}`}</button><span>${working}/${total} ${copy.working}</span><button id="refresh">${copy.refresh}</button>`;
  status.querySelector("#refresh").onclick = () => void refresh(true);
  status.querySelector("#needs").onclick = () => { const bot = snapshot.bots?.find((entry) => entry.needsDecision); if (bot) showBotInspector(inspector, bot, api, () => void refresh(true), snapshot.settings?.language); };
}

function apply(next) {
  if (!next) return; snapshot = next; const copy = strings(snapshot.settings?.language); loading = false;
  assignments = allocateSlots(snapshot.bots || [], { ...(snapshot.settings || {}), previous: assignments }); renderHeader(copy);
  const noBots = !(snapshot.bots || []).length; empty.hidden = !noBots;
  if (noBots) empty.innerHTML = `<strong>${copy.noBots}</strong><span>${copy.noBotsDetail}</span>`;
  renderer.update({ bots: snapshot.bots || [], assignment: assignments, ownerMode: ownerState.mode || snapshot.settings?.ownerAvatarMode, ownerImage, language: snapshot.settings?.language });
}

function renderLoading() { const copy = strings(snapshot.settings?.language); renderHeader(copy); }
let bridgeAttempts = 0;
async function refresh(force = false) {
  try {
    if (loading) renderLoading();
    const [next, owner, state] = await Promise.all([api.request("office.getSnapshot", { force }), api.ownerImage(), api.ownerState()]);
    bridgeAttempts = 0; ownerImage = owner?.image || ""; ownerState = state || ownerState; apply(next);
  } catch (error) {
    if (bridgeAttempts++ < 8) { setTimeout(() => void refresh(force), 180); return; }
    loading = false; empty.hidden = false; empty.innerHTML = `<strong>Office unavailable</strong><span>${String(error.message || error)}</span>`;
  }
}

if (window.orca?.plugin?.on) window.orca.plugin.on("office.snapshot", (next) => apply(next));
window.addEventListener("keydown", (event) => { if (event.key === "Escape") closeInspector(inspector); });
window.__marvisInjectSnapshot = (next) => apply(next);
await refresh(false);
