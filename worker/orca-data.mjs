import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const BLOCKING = new Set(["blocked", "permission", "waiting"]);
export const PRIMARY_BOT_NAME = "个人助理";
export const BOT_LIST_TIMEOUT_MS = 12_000;
export const BOT_LIST_RETRY_DELAY_MS = 400;

export function isPrimaryBot(bot) {
  return Boolean(bot?.isBoss) || String(bot?.name || "").trim() === PRIMARY_BOT_NAME;
}

export function stableBotCompare(a, b) {
  const primaryDelta = (isPrimaryBot(a) ? 0 : 1) - (isPrimaryBot(b) ? 0 : 1);
  if (primaryDelta !== 0) return primaryDelta;
  const aKey = String(a?.id || "").trim() || String(a?.name || "").trim();
  const bKey = String(b?.id || "").trim() || String(b?.name || "").trim();
  const byKey = aKey.localeCompare(bKey, "en");
  if (byKey !== 0) return byKey;
  return String(a?.name || "").localeCompare(String(b?.name || ""), "zh-Hans-CN");
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchBotList(runner, { timeoutMs = BOT_LIST_TIMEOUT_MS, retryDelayMs = BOT_LIST_RETRY_DELAY_MS, sleep = defaultSleep } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await runner(["bot", "list"], timeoutMs);
      if (!result || !Array.isArray(result.bots)) throw new Error("invalid bot list response");
      return { ok: true, bots: result.bots, error: null, attempts: attempt + 1 };
    } catch (error) {
      lastError = error;
      if (attempt === 0) await sleep(retryDelayMs);
    }
  }
  return { ok: false, bots: [], error: cleanText(lastError?.message || lastError || "bot list failed", 160), attempts: 2 };
}

export function locateOrcaBinary(env = process.env) {
  const bundled = "/Applications/Orca.app/Contents/Resources/bin/orca";
  return env.ORCA_CLI_COMMAND || (process.platform === "darwin" && existsSync(bundled) ? bundled : "orca");
}

export async function runOrcaJson(orcaBin, args, timeoutMs = 9000) {
  try {
    const { stdout } = await execFileAsync(orcaBin, [...args, "--json"], {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      env: process.env,
    });
    const payload = JSON.parse(stdout);
    if (!payload?.ok) throw new Error(payload?.error?.message || `orca ${args.join(" ")} failed`);
    return payload.result || {};
  } catch (error) {
    try {
      const parsed = JSON.parse(error?.stdout || "");
      throw new Error(parsed?.error?.message || String(error?.message || error));
    } catch (parseError) {
      if (parseError?.message !== "Unexpected end of JSON input") throw parseError;
      throw error;
    }
  }
}

export function cleanText(value, max = 180) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

export function normalizeAsk(ask, fallback = "", eventId = null) {
  const questions = Array.isArray(ask?.questions)
    ? ask.questions.map((question) => ({
        prompt: cleanText(question?.prompt, 500),
        recommended: Number.isInteger(question?.recommended) ? question.recommended : null,
        options: Array.isArray(question?.options)
          ? question.options.map((option) => typeof option === "string"
            ? { label: cleanText(option, 200), detail: "" }
            : { label: cleanText(option?.label, 200), detail: cleanText(option?.detail, 240) })
          : [],
      }))
    : [];
  return { eventId: eventId || null, context: cleanText(ask?.context || fallback, 1200), questions };
}

export function parseAskFromEvents(events, itemQuestion) {
  const question = itemQuestion && typeof itemQuestion === "object" ? itemQuestion : {};
  const targetId = question.eventId || null;
  const fallback = question.text || question.gist || (typeof itemQuestion === "string" ? itemQuestion : "");
  if (targetId) {
    const event = (events || []).find((entry) => entry?.id === targetId);
    if (event?.data?.ask) return normalizeAsk(event.data.ask, event.data.text || fallback, targetId);
    return normalizeAsk(null, event?.data?.text || fallback, targetId);
  }
  if (fallback) return normalizeAsk(null, fallback, null);
  const answered = new Set((events || []).map((entry) => entry?.data?.requestId).filter(Boolean));
  for (const event of [...(events || [])].reverse()) {
    if (event?.kind === "commented" && event?.actor?.kind === "bot" && event?.data?.ask && !answered.has(event.id)) {
      return normalizeAsk(event.data.ask, event.data.text, event.id);
    }
  }
  return normalizeAsk(null, "", null);
}

async function itemContext(orcaBin, item, runner = (args, timeoutMs) => runOrcaJson(orcaBin, args, timeoutMs)) {
  let cursor = null;
  const events = [];
  let itemMeta = item;
  const targetId = item?.question?.eventId || null;
  for (let page = 0; page < 6; page += 1) {
    const args = ["bot", "item", "show", String(item.number)];
    if (cursor) args.push("--after", cursor);
    const detail = await runner(args, 6500);
    itemMeta = detail?.item || itemMeta;
    events.push(...(Array.isArray(detail?.events) ? detail.events : []));
    if ((targetId && events.some((event) => event?.id === targetId)) || !detail?.nextCursor) break;
    cursor = String(detail.nextCursor);
  }
  return parseAskFromEvents(events, itemMeta?.question || item?.question);
}

export async function loadNeedsYouItems(orcaBin, botName, runner = (args, timeoutMs) => runOrcaJson(orcaBin, args, timeoutMs)) {
  const result = await runner(
    ["bot", "item", "list", "--bot", botName, "--status", "needs-you", "--limit", "15"],
    7000,
  );
  const items = Array.isArray(result?.items) ? result.items : [];
  return Promise.all(items.filter((item) => !item.snoozedUntil || Number(item.snoozedUntil) <= Date.now()).map(async (item) => ({
    number: Number(item.number),
    title: cleanText(item.title || `#${item.number}`, 160),
    doneMeans: cleanText(item.doneMeans, 360),
    updatedAt: Number(item.updatedAt || item.lastActivityAt || 0) || null,
    ask: await itemContext(orcaBin, item, runner).catch(() => normalizeAsk(null, item.question?.text || item.description || "", item.question?.eventId)),
  })));
}

function stateFor(agents, fallback) {
  const states = (agents || []).map((agent) => String(agent?.state || "").toLowerCase());
  if (states.some((state) => BLOCKING.has(state))) return "blocked";
  if (states.some((state) => state === "working" || state === "active")) return "working";
  if (states.some((state) => state === "done")) return "completed";
  const state = String(fallback || "idle").toLowerCase();
  if (BLOCKING.has(state)) return "blocked";
  if (state === "working" || state === "active") return "working";
  if (state === "done") return "completed";
  return "idle";
}

function workerFrom(worktree) {
  const agent = (worktree.agents || []).find((entry) => BLOCKING.has(String(entry?.state || "")))
    || (worktree.agents || []).find((entry) => ["working", "active"].includes(String(entry?.state || "")))
    || worktree.agents?.[0];
  const state = stateFor(worktree.agents, worktree.status);
  return {
    worktreeId: worktree.worktreeId,
    name: cleanText(worktree.displayName || "Worker", 70),
    state,
    needsDecision: state === "blocked",
    agent: cleanText(agent?.agentType || "", 36),
    activity: cleanText(agent?.toolInput || agent?.taskTitle || agent?.lastAssistantMessage || worktree.comment || worktree.preview || "", 180),
    lastActivityAt: Number(agent?.updatedAt || worktree.lastActivityAt || 0) || null,
  };
}

function finiteTimestamp(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function resolveBotLastActivityAt(home = null, botWorkers = []) {
  const primary = Math.max(finiteTimestamp(home?.lastActivityAt) || 0, finiteTimestamp(botWorkers?.[0]?.lastActivityAt) || 0);
  if (primary > 0) return primary;
  return finiteTimestamp(home?.agents?.[0]?.updatedAt);
}

export function buildOfficeSnapshot(rawBots = [], rawWorktrees = [], needsByBot = new Map(), now = Date.now(), { botListOk = true } = {}) {
  const homes = new Map();
  const workers = new Map();
  for (const worktree of rawWorktrees || []) {
    if (worktree?.isArchived || !worktree?.bot) continue;
    if (worktree.botHome) homes.set(worktree.bot, worktree);
    else {
      const list = workers.get(worktree.bot) || [];
      list.push(workerFrom(worktree));
      workers.set(worktree.bot, list);
    }
  }
  const bots = (rawBots || []).map((raw) => {
    const home = homes.get(raw.name);
    const botWorkers = (workers.get(raw.name) || []).sort((a, b) => Number(b.lastActivityAt || 0) - Number(a.lastActivityAt || 0));
    const needsYouItems = needsByBot.get(raw.name) || [];
    const state = stateFor(home?.agents, home?.status);
    const hasWorkerDecision = botWorkers.some((worker) => worker.needsDecision);
    const workingWorkers = botWorkers.filter((worker) => worker.state === "working").length;
    const needsDecision = needsYouItems.length > 0 || state === "blocked" || hasWorkerDecision;
    return {
      id: raw.id,
      name: cleanText(raw.name || "Bot", 70),
      engine: cleanText(raw.agent || "agent", 36),
      specialty: cleanText(raw.specialty || "", 180),
      isBoss: isPrimaryBot(raw),
      worktreeId: home?.worktreeId || null,
      state,
      needsDecision,
      needsYouItems,
      decisionCount: needsYouItems.length + (state === "blocked" && !needsYouItems.length ? 1 : 0) + botWorkers.filter((worker) => worker.needsDecision).length,
      activity: cleanText(needsYouItems[0]?.ask?.questions?.[0]?.prompt || needsYouItems[0]?.title || botWorkers[0]?.activity || home?.agents?.[0]?.toolInput || raw.specialty || "", 180),
      workers: botWorkers,
      workingWorkers,
      lastActivityAt: resolveBotLastActivityAt(home, botWorkers),
    };
  }).sort(stableBotCompare);
  const summary = {
    totalBots: bots.length,
    workingBots: bots.filter((bot) => bot.state === "working" || bot.workingWorkers > 0).length,
    decisionCount: bots.reduce((total, bot) => total + bot.decisionCount, 0),
    idleBots: bots.filter((bot) => !bot.needsDecision && bot.state !== "working" && !bot.workingWorkers).length,
  };
  const decisionList = bots
    .filter((bot) => bot.needsDecision)
    .sort((a, b) => (b.decisionCount - a.decisionCount) || stableBotCompare(a, b));
  return { updatedAt: now, botListOk: Boolean(botListOk), bots, summary, decisionList };
}

export async function collectOfficeSnapshot(orcaBin, runner = (args, timeoutMs) => runOrcaJson(orcaBin, args, timeoutMs), options = {}) {
  const errors = [];
  const [botList, worktreeResult] = await Promise.all([
    fetchBotList(runner, options),
    runner(["worktree", "ps", "--since", "7d"], 9000).catch((error) => { errors.push(`worktrees: ${cleanText(error?.message, 160)}`); return { worktrees: [] }; }),
  ]);
  if (!botList.ok) errors.push(`bots: ${botList.error}`);
  const rawBots = botList.ok ? botList.bots : [];
  const needsByBot = new Map();
  if (botList.ok && rawBots.length > 0) {
    await Promise.all(rawBots.map(async (bot) => {
      try { needsByBot.set(bot.name, await loadNeedsYouItems(orcaBin, bot.name, runner)); }
      catch (error) { errors.push(`needs-you ${bot.name}: ${cleanText(error?.message, 120)}`); needsByBot.set(bot.name, []); }
    }));
  }
  return { ...buildOfficeSnapshot(rawBots, worktreeResult?.worktrees || [], needsByBot, Date.now(), { botListOk: botList.ok }), botListOk: botList.ok, errors };
}

export function snapshotHash(snapshot) {
  return createHash("sha1").update(JSON.stringify({
    botListOk: snapshot?.botListOk !== false,
    stale: Boolean(snapshot?.stale),
    summary: snapshot?.summary,
    bots: (snapshot?.bots || []).map((bot) => [bot.id, bot.state, bot.decisionCount, bot.lastActivityAt, bot.workers?.map((worker) => [worker.worktreeId, worker.state, worker.lastActivityAt])]),
  })).digest("hex");
}
