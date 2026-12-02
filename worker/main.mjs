import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { spawn } from "node:child_process";
import { collectOfficeSnapshot, locateOrcaBinary, runOrcaJson, snapshotHash } from "./orca-data.mjs";

const OWNER_MODES = new Set(["empty", "silhouette", "preset:marvis", "preset:exec-m", "preset:exec-f", "preset:hoodie", "preset:cat", "preset:shiba", "preset:astro", "preset:robot"]);
let pollTimer = null;
let debounceTimer = null;

export function buildDecisionArgs({ botName, itemNumber, subject, body }) {
  const args = ["orchestration", "send", "--from", "plugin:marvis-bot-office", "--to", `bot:${botName}`, "--type", "status", "--subject", subject, "--body", body];
  if (Number.isSafeInteger(itemNumber) && itemNumber > 0) args.splice(6, 0, "--item", String(itemNumber));
  return args;
}

export function mergeRefreshSnapshot(previous, candidate) {
  if (!candidate) return previous || null;
  const hasPriorBots = Boolean(previous?.bots?.length);
  const candidateBots = Array.isArray(candidate.bots) ? candidate.bots : [];
  const candidateErrors = Array.isArray(candidate.errors) ? candidate.errors : [];
  const failedEmpty = candidate.botListOk === false || (candidateErrors.length > 0 && candidateBots.length === 0);
  if (failedEmpty && hasPriorBots) {
    return {
      ...previous,
      updatedAt: candidate.updatedAt || previous.updatedAt,
      settings: candidate.settings || previous.settings,
      botListOk: true,
      stale: true,
      refreshError: candidateErrors[0] || "refresh failed",
      errors: candidateErrors,
    };
  }
  return {
    ...candidate,
    bots: candidateBots,
    botListOk: candidate.botListOk !== false,
    stale: false,
    refreshError: candidateErrors[0] || "",
  };
}

function status(summary = {}) {
  const decisions = Number(summary.decisionCount || 0);
  const working = Number(summary.workingBots || 0);
  return {
    id: "marvis-bot-office-status",
    icon: "bot",
    text: decisions ? `Marvis · ${decisions} needs you` : `Marvis · ${working} working`,
    tooltip: decisions ? `${decisions} item(s) need your decision` : "Open Marvis Office",
    command: "marvis-bot-office.open",
    kind: decisions ? "danger" : working ? "accent" : "neutral",
  };
}

function mimeFor(path) {
  return ({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" })[extname(path).toLowerCase()] || "";
}

export default function activate(orca) {
  const orcaBin = locateOrcaBinary();
  let latest = null;
  let latestHash = "";
  let refreshing = null;

  async function settings() {
    const get = async (key, fallback) => (await orca.settings?.get?.(key).catch(() => fallback)) ?? fallback;
    return {
      refreshIntervalSeconds: Math.max(8, Math.min(120, Number(await get("refreshIntervalSeconds", 25)) || 25)),
      idleSlackDelayMinutes: Math.max(0, Math.min(30, Number(await get("idleSlackDelayMinutes", 2)) || 0)),
      enableIdleSlacking: (await get("enableIdleSlacking", true)) !== false,
      ownerAvatarMode: OWNER_MODES.has(await get("ownerAvatarMode", "preset:marvis")) ? await get("ownerAvatarMode", "preset:marvis") : "preset:marvis",
      ownerAvatarPath: String(await get("ownerAvatarPath", "") || ""),
      language: await get("language", "auto"),
    };
  }

  async function refresh(broadcast = true, force = false) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const candidate = await collectOfficeSnapshot(orcaBin);
      candidate.settings = await settings();
      const priorCount = latest?.bots?.length || 0;
      const merged = mergeRefreshSnapshot(latest, candidate);
      if (merged?.stale && priorCount > 0) {
        orca.log?.(`marvis office transient refresh failure (retained ${priorCount} bots): ${merged.refreshError}`);
      }
      latest = merged;
      const nextHash = snapshotHash(merged);
      if (force || nextHash !== latestHash) {
        latestHash = nextHash;
        await orca.host?.call?.("statusBar.update", status(merged.summary)).catch(() => {});
        if (broadcast) orca.panels?.post?.("office.snapshot", merged);
      }
      return merged;
    })().catch((error) => {
      orca.log?.(`marvis office refresh failed: ${error?.message || error}`);
      return latest;
    }).finally(() => { refreshing = null; });
    return refreshing;
  }

  function schedule(delay = 650, force = false) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { void refresh(true, force); }, delay);
  }

  async function resetPoll() {
    clearInterval(pollTimer);
    const interval = (await settings()).refreshIntervalSeconds * 1000;
    pollTimer = setInterval(() => { void refresh(true, false); }, interval);
  }

  orca.panels.handle("office.getSnapshot", async (input) => {
    const force = Boolean(input?.force);
    return latest && !force ? latest : refresh(false, force);
  });
  orca.panels.handle("office.refresh", async () => refresh(true, true));

  orca.panels.handle("office.replyDecision", async (input = {}) => {
    const botName = String(input.botName || "").trim();
    const body = String(input.body || "").trim().slice(0, 4000);
    const itemNumber = Number(input.itemNumber);
    if (!botName || !body) throw new Error("botName and reply body are required");
    const bot = latest?.bots?.find((entry) => entry.name === botName);
    if (!bot || (Number.isFinite(itemNumber) && !bot.needsYouItems.some((item) => item.number === itemNumber))) throw new Error("decision is no longer available");
    const subject = String(input.subject || `Owner decision: ${botName}`).trim().slice(0, 140);
    const result = await runOrcaJson(orcaBin, buildDecisionArgs({ botName, itemNumber, subject, body }), 12000);
    schedule(1200, true);
    return { sent: true, result };
  });

  orca.panels.handle("office.openBotHome", async ({ botName } = {}) => {
    const bot = latest?.bots?.find((entry) => entry.name === String(botName || ""));
    if (!bot?.worktreeId) throw new Error("Bot Home is unavailable");
    return orca.host.call("workspace.open", { workspaceId: bot.worktreeId });
  });

  orca.panels.handle("office.setOwner", async ({ mode, path = "" } = {}) => {
    if (!OWNER_MODES.has(mode)) throw new Error("unsupported owner avatar mode");
    const localPath = String(path || "").trim();
    if (localPath.length > 600) throw new Error("owner image path is too long");
    await orca.settings.set("ownerAvatarMode", mode);
    await orca.settings.set("ownerAvatarPath", localPath);
    schedule(80, true);
    return { mode, hasLocalImage: Boolean(localPath) };
  });

  orca.panels.handle("office.getOwnerImage", async () => {
    const path = String(await orca.settings.get("ownerAvatarPath").catch(() => "") || "").trim();
    const mime = mimeFor(path);
    if (!path || !mime) return { image: "" };
    const bytes = await readFile(path);
    if (bytes.length > 1024 * 1024) throw new Error("owner image must be 1 MB or smaller");
    return { image: `data:${mime};base64,${bytes.toString("base64")}` };
  });

  orca.panels.handle("office.getOwnerState", async () => ({
    mode: String(await orca.settings.get("ownerAvatarMode").catch(() => "preset:marvis") || "preset:marvis"),
    path: String(await orca.settings.get("ownerAvatarPath").catch(() => "") || ""),
  }));

  orca.commands.register("marvis-bot-office.open", async () => {
    const child = spawn(orcaBin, ["plugin", "open", "supperzl.marvis-bot-office", "--panel", "office"], { detached: true, stdio: "ignore" });
    child.unref();
  });
  orca.commands.register("marvis-bot-office.refresh", async () => refresh(true, true));

  for (const event of ["agent.status.changed", "workspace.created", "workspace.removed", "workspace.changed"]) {
    orca.events?.on?.(event, () => schedule(650, event === "agent.status.changed"));
  }
  orca.settings?.onDidChange?.(() => { void resetPoll(); schedule(150, true); });
  void refresh(true, true);
  void resetPoll();
}

export function deactivate() {
  clearInterval(pollTimer);
  clearTimeout(debounceTimer);
  pollTimer = null;
  debounceTimer = null;
}
