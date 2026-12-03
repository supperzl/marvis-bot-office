const ZONES = [
  { id: "coffee", capacity: 2, min: 2, max: 4 },
  { id: "smoking", capacity: 2, min: 1.5, max: 3.5 },
  { id: "sofa", capacity: 2, min: 2.5, max: 5 },
  { id: "treadmill", capacity: 1, min: 2, max: 4 },
  { id: "washroom", capacity: 1, min: 0.5, max: 1 },
];

export const ZONE_DWELL_MINUTES = Object.freeze({
  coffee: [2, 4],
  smoking: [1.5, 3.5],
  sofa: [2.5, 5],
  treadmill: [2, 4],
  washroom: [0.5, 1],
  standby: [1.5, 3],
});

export const SLOT_RECHECK_INTERVAL_MS = 15_000;

function hash(text) {
  let value = 2166136261;
  for (const char of String(text)) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
}

function seededDurationMs(seed, minMinutes, maxMinutes) {
  const steps = Math.max(0, Math.round((maxMinutes - minMinutes) * 4));
  const picked = minMinutes + (steps ? (hash(seed) % (steps + 1)) * 0.25 : 0);
  return Math.round(Math.min(maxMinutes, Math.max(minMinutes, picked)) * 60_000);
}

export function activityTimestamp(bot) {
  return typeof bot?.lastActivityAt === "number" && Number.isFinite(bot.lastActivityAt) ? bot.lastActivityAt : null;
}

export function activityAgeMs(bot, now = Date.now()) {
  const ts = activityTimestamp(bot);
  return ts === null ? Infinity : Math.max(0, Number(now) - ts);
}

export function priorityFor(bot, now, idleSlackDelayMinutes = 2) {
  if (bot.needsDecision || (bot.needsYouItems || []).length) return 0;
  if (bot.state === "working" || bot.workingWorkers || (bot.workers || []).some((worker) => worker.state === "working" || worker.needsDecision)) return 1;
  const cooldownMs = Math.max(0, Number(idleSlackDelayMinutes) || 0) * 60_000;
  return activityAgeMs(bot, now) < cooldownMs ? 2 : 3;
}

export function allocateSlots(bots, { now = Date.now(), idleSlackDelayMinutes = 2, enableIdleSlacking = true, previous = {} } = {}) {
  const cooldownMs = Math.max(0, Number(idleSlackDelayMinutes) || 0) * 60_000;
  const free = new Map(ZONES.map((zone) => [zone.id, zone.capacity]));
  const ordered = [...(bots || [])].sort((a, b) => priorityFor(a, now, idleSlackDelayMinutes) - priorityFor(b, now, idleSlackDelayMinutes) || String(a.id).localeCompare(String(b.id)));
  const output = {};
  let stagger = 0;
  const usedSlots = new Map();

  const takeSlot = (zone, preferredSlot = null) => {
    let used = usedSlots.get(zone);
    if (!used) {
      used = new Set();
      usedSlots.set(zone, used);
    }
    const zoneDef = ZONES.find((entry) => entry.id === zone);
    const maxCap = zoneDef ? zoneDef.capacity : Infinity;
    if (Number.isInteger(preferredSlot) && preferredSlot >= 0 && preferredSlot < maxCap && !used.has(preferredSlot)) {
      used.add(preferredSlot);
      return preferredSlot;
    }
    let slot = 0;
    while (used.has(slot)) slot += 1;
    used.add(slot);
    return slot;
  };

  const makeEntry = (priority, zone, until, { slot = null, staggerMs = null, round = 0, outStreak = 0, seenMask = 0 } = {}) => ({
    priority,
    zone,
    slot: takeSlot(zone, slot),
    until,
    stagger: staggerMs === null ? stagger++ * 450 : staggerMs,
    round,
    outStreak,
    seenMask,
  });

  const pendingIdle = [];
  for (const bot of ordered) {
    const priority = priorityFor(bot, now, idleSlackDelayMinutes);
    if (priority === 0) { output[bot.id] = makeEntry(priority, "decision", now); continue; }
    if (priority === 1) { output[bot.id] = makeEntry(priority, "desk", now); continue; }
    if (priority === 2 || !enableIdleSlacking) {
      const ts = activityTimestamp(bot);
      const until = enableIdleSlacking && priority === 2 && ts !== null ? ts + cooldownMs : Infinity;
      output[bot.id] = makeEntry(priority, "standby", until);
      continue;
    }

    const old = previous?.[bot.id];
    if (old && old.priority === 3 && Number(old.until) > now) {
      if (old.zone === "standby" || old.zone === "nap") {
        output[bot.id] = makeEntry(priority, old.zone, old.until, {
          slot: old.slot,
          staggerMs: 0,
          round: Number(old.round) || 0,
          outStreak: Number(old.outStreak) || 0,
          seenMask: Number(old.seenMask) || 0,
        });
        continue;
      }
      if ((free.get(old.zone) || 0) > 0) {
        free.set(old.zone, free.get(old.zone) - 1);
        output[bot.id] = makeEntry(priority, old.zone, old.until, {
          slot: old.slot,
          staggerMs: 0,
          round: Number(old.round) || 0,
          outStreak: Number(old.outStreak) || 0,
          seenMask: Number(old.seenMask) || 0,
        });
        continue;
      }
    }
    pendingIdle.push(bot);
  }

  for (const bot of pendingIdle) {
    const priority = 3;
    const old = previous?.[bot.id];
    const wasIdle = old?.priority === 3;
    const prevZone = wasIdle ? old.zone : null;
    const nextRound = wasIdle ? (Number(old.round) || 0) + 1 : 0;
    const prevStreak = wasIdle ? (Number(old.outStreak) || 0) : 0;
    const fullCycleMask = (1 << ZONES.length) - 1;
    let seenMask = wasIdle ? (Number(old.seenMask) || 0) : 0;
    if ((seenMask & fullCycleMask) === fullCycleMask) seenMask = 0;
    const idleAge = activityAgeMs(bot, now);

    // Return periodically to own desk/standby every 2-3 out-of-desk rotations before next break cycle.
    const standbyThreshold = 2 + (hash(`${bot.id}:standby-limit:${Math.floor(nextRound / 3)}`) % 2);
    if (wasIdle && prevZone && prevZone !== "standby" && prevZone !== "nap" && prevStreak >= standbyThreshold) {
      const [sMin, sMax] = ZONE_DWELL_MINUTES.standby;
      const durationMs = seededDurationMs(`${bot.id}:standby:${nextRound}`, sMin, sMax);
      output[bot.id] = makeEntry(priority, "standby", now + durationMs, { round: nextRound, outStreak: 0, seenMask });
      continue;
    }

    const step = 1 + (hash(`${bot.id}:step`) % (ZONES.length - 1));
    const start = (hash(`${bot.id}:start`) + nextRound * step) % ZONES.length;
    const candidates = Array.from({ length: ZONES.length }, (_, k) => ZONES[(start + k * step) % ZONES.length].id);
    const bitFor = (id) => 1 << ZONES.findIndex((z) => z.id === id);
    let zoneId =
      candidates.find((id) => id !== prevZone && !(seenMask & bitFor(id)) && (free.get(id) || 0) > 0) ||
      candidates.find((id) => id !== prevZone && (free.get(id) || 0) > 0);
    if (!zoneId && prevZone && (free.get(prevZone) || 0) > 0) zoneId = prevZone;

    if (!zoneId) {
      output[bot.id] = makeEntry(priority, idleAge > 30 * 60_000 ? "nap" : "standby", now + 60_000, {
        round: nextRound,
        outStreak: 0,
        seenMask,
      });
      continue;
    }

    free.set(zoneId, free.get(zoneId) - 1);
    const zone = ZONES.find((entry) => entry.id === zoneId);
    const durationMs = seededDurationMs(`${bot.id}:${zoneId}:${nextRound}`, zone.min, zone.max);
    const nextStreak = wasIdle && prevZone && prevZone !== "standby" && prevZone !== "nap" ? prevStreak + 1 : 1;
    output[bot.id] = makeEntry(priority, zoneId, now + durationMs, {
      round: nextRound,
      outStreak: nextStreak,
      seenMask: seenMask | bitFor(zoneId),
    });
  }
  return output;
}

export function shouldReallocateSlots(assignments = {}, now = Date.now()) {
  for (const entry of Object.values(assignments || {})) {
    if (!entry) continue;
    if (entry.priority !== undefined && entry.priority !== 3 && entry.priority !== 2) continue;
    if (Number.isFinite(entry.until) && Number(entry.until) <= now) return true;
  }
  return false;
}

export function assignmentsChanged(prev = {}, next = {}) {
  const prevKeys = Object.keys(prev || {});
  const nextKeys = Object.keys(next || {});
  if (prevKeys.length !== nextKeys.length) return true;
  for (const key of nextKeys) {
    const a = prev[key];
    const b = next[key];
    if (!a || !b) return true;
    if (a.zone !== b.zone || a.slot !== b.slot || a.priority !== b.priority || a.until !== b.until) return true;
  }
  return false;
}

export function createSlotExpiryController({
  getSnapshot,
  getAssignments,
  setAssignments,
  onChange,
  intervalMs = SLOT_RECHECK_INTERVAL_MS,
  doc = typeof document !== "undefined" ? document : null,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  nowFn = () => Date.now(),
} = {}) {
  let disposed = false;
  const check = () => {
    if (disposed || doc?.hidden) return false;
    const snap = getSnapshot?.();
    const bots = snap?.bots || [];
    if (!bots.length) return false;
    const current = getAssignments?.() || {};
    const now = nowFn();
    if (!shouldReallocateSlots(current, now)) return false;
    const next = allocateSlots(bots, { ...(snap?.settings || {}), previous: current, now });
    if (!assignmentsChanged(current, next)) return false;
    setAssignments?.(next);
    onChange?.(next);
    return true;
  };
  const onVisibilityChange = () => {
    if (!doc?.hidden) check();
  };
  const timerId = setIntervalFn(check, intervalMs);
  doc?.addEventListener?.("visibilitychange", onVisibilityChange);
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearIntervalFn(timerId);
    doc?.removeEventListener?.("visibilitychange", onVisibilityChange);
  };
  return { check, dispose };
}

export const SLOT_LIMITS = Object.fromEntries(ZONES.map((zone) => [zone.id, zone.capacity]));
