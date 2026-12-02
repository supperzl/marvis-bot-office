import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { spawn } from "node:child_process";
import { collectOfficeSnapshot, locateOrcaBinary, runOrcaJson, snapshotHash } from "./orca-data.mjs";

export const DEFAULT_OWNER_MODE = "preset:marvis";
export const OWNER_STORAGE_KEY = "ownerAvatarState";
export const MAX_OWNER_DATA_URL_LENGTH = 300_000;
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

export function isValidOwnerDataUrl(value) {
  const raw = String(value || "").trim();
  return raw.length <= MAX_OWNER_DATA_URL_LENGTH && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(raw);
}

export function createOwnerStore({ storage, settings, readFileFn = readFile, log = () => {} } = {}) {
  async function loadPathImage(localPath) {
    const raw = String(localPath || "").trim();
    if (!raw) return "";
    if (raw.startsWith("data:image/")) {
      if (!isValidOwnerDataUrl(raw)) throw new Error("unsupported or oversized owner image data URL");
      return raw;
    }
    const mime = mimeFor(raw);
    if (!mime) throw new Error("unsupported owner image file type");
    const bytes = await readFileFn(raw);
    if (bytes.length > 1024 * 1024) throw new Error("owner image must be 1 MB or smaller");
    return `data:${mime};base64,${bytes.toString("base64")}`;
  }

  async function readStoredRecord() {
    if (!storage?.get) return null;
    try {
      const value = await storage.get(OWNER_STORAGE_KEY);
      return value && typeof value === "object" ? value : null;
    } catch (error) {
      log(`marvis owner storage read failed: ${error?.message || error}`);
      return null;
    }
  }

  async function getState() {
    const [stored, settingMode, settingPath] = await Promise.all([
      readStoredRecord(),
      settings?.get?.("ownerAvatarMode").catch(() => undefined),
      settings?.get?.("ownerAvatarPath").catch(() => undefined),
    ]);
    const mode = OWNER_MODES.has(stored?.mode)
      ? stored.mode
      : OWNER_MODES.has(settingMode)
        ? settingMode
        : DEFAULT_OWNER_MODE;
    const path = stored && typeof stored.path === "string"
      ? stored.path.trim()
      : String(settingPath || "").trim();
    let image = "";
    if (stored && typeof stored.image === "string") {
      if (stored.image) image = isValidOwnerDataUrl(stored.image) ? stored.image.trim() : "";
      else if (path) image = await loadPathImage(path).catch(() => "");
    } else if (path) {
      image = await loadPathImage(path).catch(() => "");
    }
    return { mode, path, image };
  }

  async function setState(input = {}) {
    const current = await getState();
    const mode = input.mode !== undefined ? String(input.mode) : current.mode;
    if (!OWNER_MODES.has(mode)) throw new Error("unsupported owner avatar mode");
    const clearImage = Boolean(input.clearImage);
    const hasImage = input.image !== undefined;
    const hasPath = input.path !== undefined;
    let nextPath = current.path;
    let nextImage = current.image;

    if (clearImage) {
      nextPath = "";
      nextImage = "";
    } else if (hasImage) {
      const rawImage = String(input.image || "").trim();
      if (!rawImage) {
        nextImage = "";
        nextPath = hasPath ? String(input.path || "").trim() : "";
      } else {
        if (!isValidOwnerDataUrl(rawImage)) throw new Error("unsupported or oversized owner image data URL");
        nextImage = rawImage;
        nextPath = hasPath ? String(input.path || "").trim() : "";
      }
    } else if (hasPath) {
      const rawPath = String(input.path || "").trim();
      if (rawPath.length > 600 && !rawPath.startsWith("data:image/")) throw new Error("owner image path is too long");
      if (!rawPath) {
        nextPath = "";
        nextImage = "";
      } else if (rawPath.startsWith("data:image/")) {
        if (!isValidOwnerDataUrl(rawPath)) throw new Error("unsupported or oversized owner image data URL");
        nextPath = "";
        nextImage = rawPath;
      } else {
        nextPath = rawPath;
        nextImage = await loadPathImage(rawPath);
      }
    }

    const record = { mode, path: nextPath, image: nextImage };
    let storageSaved = false;
    let settingsSaved = false;
    let lastError = null;

    if (storage?.set) {
      try {
        await storage.set(OWNER_STORAGE_KEY, record);
        storageSaved = true;
      } catch (error) {
        lastError = error;
        log(`marvis owner storage write failed: ${error?.message || error}`);
      }
    }
    if (settings?.set) {
      try {
        await settings.set("ownerAvatarMode", mode);
        await settings.set("ownerAvatarPath", nextPath);
        settingsSaved = true;
      } catch (error) {
        lastError = error;
        log(`marvis owner settings write failed: ${error?.message || error}`);
      }
    }

    if ((nextImage && !nextPath && !storageSaved) || (!storageSaved && !settingsSaved)) {
      throw lastError || new Error("failed to persist owner avatar");
    }
    return record;
  }

  async function syncFromSettings() {
    const [stored, settingMode, settingPath] = await Promise.all([
      readStoredRecord(),
      settings?.get?.("ownerAvatarMode").catch(() => undefined),
      settings?.get?.("ownerAvatarPath").catch(() => undefined),
    ]);
    const mode = OWNER_MODES.has(settingMode) ? settingMode : DEFAULT_OWNER_MODE;
    const path = String(settingPath || "").trim();
    if (!stored) return null;
    if (stored.mode === mode && (stored.path || "") === path) return null;
    const nextImage = path ? await loadPathImage(path).catch(() => "") : "";
    const record = { mode, path, image: nextImage };
    if (storage?.set) await storage.set(OWNER_STORAGE_KEY, record).catch(() => {});
    return record;
  }

  return { getState, setState, syncFromSettings };
}

function resolveStorageAdapter(orca) {
  if (orca.storage?.get && orca.storage?.set) return orca.storage;
  if (orca.host?.call) {
    return {
      get: async (key) => (await orca.host.call("storage.get", { key }))?.value ?? null,
      set: async (key, value) => { await orca.host.call("storage.set", { key, value }); },
      delete: async (key) => { await orca.host.call("storage.delete", { key }); },
    };
  }
  return null;
}

export default function activate(orca) {
  const orcaBin = locateOrcaBinary();
  let latest = null;
  let latestHash = "";
  let refreshing = null;
  let syncingOwner = false;
  const ownerStore = createOwnerStore({
    storage: resolveStorageAdapter(orca),
    settings: orca.settings,
    log: (message) => orca.log?.(message),
  });

  async function settings() {
    const get = async (key, fallback) => (await orca.settings?.get?.(key).catch(() => fallback)) ?? fallback;
    const owner = await ownerStore.getState();
    return {
      refreshIntervalSeconds: Math.max(8, Math.min(120, Number(await get("refreshIntervalSeconds", 25)) || 25)),
      idleSlackDelayMinutes: Math.max(0, Math.min(30, Number(await get("idleSlackDelayMinutes", 2)) || 0)),
      enableIdleSlacking: (await get("enableIdleSlacking", true)) !== false,
      ownerAvatarMode: owner.mode,
      ownerAvatarPath: owner.path,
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

  orca.panels.handle("office.setOwner", async (input = {}) => {
    syncingOwner = true;
    try {
      const next = await ownerStore.setState(input || {});
      if (latest?.settings) {
        latest = {
          ...latest,
          settings: {
            ...latest.settings,
            ownerAvatarMode: next.mode,
            ownerAvatarPath: next.path,
          },
        };
      }
      return next;
    } finally {
      syncingOwner = false;
    }
  });

  orca.panels.handle("office.getOwnerImage", async () => ({ image: (await ownerStore.getState()).image }));
  orca.panels.handle("office.getOwnerState", async () => ownerStore.getState());

  orca.commands.register("marvis-bot-office.open", async () => {
    const child = spawn(orcaBin, ["plugin", "open", "supperzl.marvis-bot-office", "--panel", "office"], { detached: true, stdio: "ignore" });
    child.unref();
  });
  orca.commands.register("marvis-bot-office.refresh", async () => refresh(true, true));

  for (const event of ["agent.status.changed", "workspace.created", "workspace.removed", "workspace.changed"]) {
    orca.events?.on?.(event, () => schedule(650, event === "agent.status.changed"));
  }
  orca.settings?.onDidChange?.(async () => {
    if (syncingOwner) return;
    await ownerStore.syncFromSettings().catch(() => {});
    void resetPoll();
    schedule(150, true);
  });
  void refresh(true, true);
  void resetPoll();
}

export function deactivate() {
  clearInterval(pollTimer);
  clearTimeout(debounceTimer);
  pollTimer = null;
  debounceTimer = null;
}
