import { OfficeRenderer } from "./renderer.js";
import { allocateSlots } from "./slacking.js";
import { closeInspector, showBotInspector, showOwnerInspector } from "./inspector.js";

const api = {
  request(name, data) {
    const request = window.orca?.plugin?.request;
    if (!request) return Promise.reject(new Error("Orca plugin bridge is still connecting"));
    return request.call(window.orca.plugin, name, data);
  },
  replyDecision(data) { return this.request("office.replyDecision", data); },
  openBotHome(data) { return this.request("office.openBotHome", data); },
  setOwner(data) { return this.request("office.setOwner", data); },
  ownerImage() { return this.request("office.getOwnerImage", {}); },
};

const canvas = document.querySelector("canvas"); const inspector = document.querySelector("#inspector"); const status = document.querySelector("#status"); let snapshot = { bots: [], summary: {}, settings: {} }; let assignments = {}; let ownerImage = "";
const renderer = new OfficeRenderer(canvas, { onBot(bot) { showBotInspector(inspector, bot, api, () => void refresh(true)); }, onOwner() { showOwnerInspector(inspector, { mode: snapshot.settings?.ownerAvatarMode, path: snapshot.settings?.ownerAvatarPath }, api, () => void refresh(true)); } });
await renderer.ready();

function apply(next) { if (!next) return; snapshot = next; assignments = allocateSlots(snapshot.bots || [], { ...(snapshot.settings || {}), previous: assignments }); status.innerHTML = `<button id="needs">${snapshot.summary?.decisionCount ? `● ${snapshot.summary.decisionCount} Needs you` : "✓ No decisions"}</button><span>${snapshot.summary?.workingBots || 0}/${snapshot.summary?.totalBots || 0} working</span><button id="refresh">Refresh</button>`; status.querySelector("#refresh").onclick = () => void refresh(true); status.querySelector("#needs").onclick = () => { const bot = snapshot.bots?.find((entry) => entry.needsDecision); if (bot) showBotInspector(inspector, bot, api, () => void refresh(true)); }; renderer.update({ bots: snapshot.bots || [], assignment: assignments, ownerMode: snapshot.settings?.ownerAvatarMode, ownerImage }); }
let bridgeAttempts = 0;
async function refresh(force = false) { try { const [next, owner] = await Promise.all([api.request("office.getSnapshot", { force }), api.ownerImage()]); bridgeAttempts = 0; ownerImage = owner?.image || ""; apply(next); } catch (error) { if (bridgeAttempts++ < 8) { setTimeout(() => void refresh(force), 180); return; } status.textContent = `Office unavailable: ${error.message || error}`; } }
if (window.orca?.plugin?.on) window.orca.plugin.on("office.snapshot", (next) => apply(next));
window.addEventListener("keydown", (event) => { if (event.key === "Escape") closeInspector(inspector); });
await refresh(false);
