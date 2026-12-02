import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const BLOCKING = new Set(["blocked", "permission", "waiting"]);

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

async function itemContext(orcaBin, item) {
  let cursor = null;
  const events = [];
  let itemMeta = item;
  const targetId = item?.question?.eventId || null;
  for (let page = 0; page < 6; page += 1) {
    const args = ["bot", "item", "show", String(item.number)];
    if (cursor) args.push("--after", cursor);
    const detail = await runOrcaJson(orcaBin, args, 6500);
    itemMeta = detail?.item || itemMeta;
    events.push(...(Array.isArray(detail?.events) ? detail.events : []));
    if ((targetId && events.some((event) => event?.id === targetId)) || !detail?.nextCursor) break;
    cursor = String(detail.nextCursor);
  }
  return parseAskFromEvents(events, itemMeta?.question || item?.question);
}

export async function loadNeedsYouItems(orcaBin, botName) {
  const result = await runOrcaJson(
    orcaBin,
    ["bot", "item", "list", "--bot", botName, "--status", "needs-you", "--limit", "15"],
    7000,
  );
  const items = Array.isArray(result?.items) ? result.items : [];
  return Promise.all(items.filter((item) => !item.snoozedUntil || Number(item.snoozedUntil) <= Date.now()).map(async (item) => ({
    number: Number(item.number),
    title: cleanText(item.title || `#${item.number}`, 160),
    doneMeans: cleanText(item.doneMeans, 360),
    updatedAt: Number(item.updatedAt || item.lastActivityAt || 0) || null,
    ask: await itemContext(orcaBin, item).catch(() => normalizeAsk(null, item.question?.text || item.description || "", item.question?.eventId)),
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

export function buildOfficeSnapshot(rawBots = [], rawWorktrees = [], needsByBot = new Map(), now = Date.now()) {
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
      worktreeId: home?.worktreeId || null,
      state,
      needsDecision,
      needsYouItems,
      decisionCount: needsYouItems.length + (state === "blocked" && !needsYouItems.length ? 1 : 0) + botWorkers.filter((worker) => worker.needsDecision).length,
      activity: cleanText(needsYouItems[0]?.ask?.questions?.[0]?.prompt || needsYouItems[0]?.title || botWorkers[0]?.activity || home?.agents?.[0]?.toolInput || raw.specialty || "", 180),
      workers: botWorkers,
      workingWorkers,
      lastActivityAt: Math.max(Number(home?.lastActivityAt || 0), Number(botWorkers[0]?.lastActivityAt || 0)) || null,
    };
  }).sort((a, b) => Number(b.needsDecision) - Number(a.needsDecision) || Number(b.state === "working") - Number(a.state === "working"));
  const summary = {
    totalBots: bots.length,
    workingBots: bots.filter((bot) => bot.state === "working" || bot.workingWorkers > 0).length,
    decisionCount: bots.reduce((total, bot) => total + bot.decisionCount, 0),
    idleBots: bots.filter((bot) => !bot.needsDecision && bot.state !== "working" && !bot.workingWorkers).length,
  };
  return { updatedAt: now, bots, summary, decisionList: bots.filter((bot) => bot.needsDecision) };
}

export async function collectOfficeSnapshot(orcaBin) {
  const errors = [];
  const [botResult, worktreeResult] = await Promise.all([
    runOrcaJson(orcaBin, ["bot", "list"]).catch((error) => { errors.push(`bots: ${cleanText(error?.message, 160)}`); return { bots: [] }; }),
    runOrcaJson(orcaBin, ["worktree", "ps", "--since", "7d"]).catch((error) => { errors.push(`worktrees: ${cleanText(error?.message, 160)}`); return { worktrees: [] }; }),
  ]);
  const rawBots = Array.isArray(botResult?.bots) ? botResult.bots : [];
  const needsByBot = new Map();
  await Promise.all(rawBots.map(async (bot) => {
    try { needsByBot.set(bot.name, await loadNeedsYouItems(orcaBin, bot.name)); }
    catch (error) { errors.push(`needs-you ${bot.name}: ${cleanText(error?.message, 120)}`); needsByBot.set(bot.name, []); }
  }));
  return { ...buildOfficeSnapshot(rawBots, worktreeResult?.worktrees || [], needsByBot), errors };
}

export function snapshotHash(snapshot) {
  return createHash("sha1").update(JSON.stringify({
    summary: snapshot?.summary,
    bots: (snapshot?.bots || []).map((bot) => [bot.id, bot.state, bot.decisionCount, bot.lastActivityAt, bot.workers?.map((worker) => [worker.worktreeId, worker.state, worker.lastActivityAt])]),
  })).digest("hex");
}
