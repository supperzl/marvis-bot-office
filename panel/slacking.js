const ZONES = [
  { id: "coffee", capacity: 2, min: 3, max: 6 },
  { id: "smoking", capacity: 2, min: 2, max: 5 },
  { id: "sofa", capacity: 2, min: 4, max: 8 },
  { id: "treadmill", capacity: 1, min: 3, max: 6 },
  { id: "washroom", capacity: 1, min: 0.5, max: 1 },
];

function hash(text) {
  let value = 2166136261;
  for (const char of String(text)) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
}

export function priorityFor(bot, now, idleSlackDelayMinutes = 2) {
  if (bot.needsDecision || (bot.needsYouItems || []).length) return 0;
  if (bot.state === "working" || bot.workingWorkers || (bot.workers || []).some((worker) => worker.state === "working" || worker.needsDecision)) return 1;
  const age = Math.max(0, now - Number(bot.lastActivityAt || now));
  if (bot.state === "completed" || age < idleSlackDelayMinutes * 60_000) return 2;
  return 3;
}

export function allocateSlots(bots, { now = Date.now(), idleSlackDelayMinutes = 2, enableIdleSlacking = true, previous = {} } = {}) {
  const free = new Map(ZONES.map((zone) => [zone.id, zone.capacity]));
  const ordered = [...bots].sort((a, b) => priorityFor(a, now, idleSlackDelayMinutes) - priorityFor(b, now, idleSlackDelayMinutes) || String(a.id).localeCompare(String(b.id)));
  const output = {};
  let stagger = 0;
  const occupied = new Map();
  const place = (priority, zone, until) => {
    const slot = occupied.get(zone) || 0;
    occupied.set(zone, slot + 1);
    return { priority, zone, slot, until, stagger: stagger++ * 450 };
  };
  for (const bot of ordered) {
    const priority = priorityFor(bot, now, idleSlackDelayMinutes);
    if (priority === 0) { output[bot.id] = place(priority, "decision", now); continue; }
    if (priority === 1) { output[bot.id] = place(priority, "desk", now); continue; }
    if (priority === 2 || !enableIdleSlacking) { output[bot.id] = place(priority, "standby", now); continue; }
    const old = previous[bot.id];
    const candidates = old?.until > now && free.get(old.zone) > 0 ? [old.zone] : ZONES.map((zone) => zone.id);
    const zoneId = candidates.find((id) => free.get(id) > 0);
    const idleAge = now - Number(bot.lastActivityAt || now);
    if (!zoneId) {
      output[bot.id] = place(priority, idleAge > 30 * 60_000 ? "nap" : "standby", now + 60_000);
      continue;
    }
    free.set(zoneId, free.get(zoneId) - 1);
    const zone = ZONES.find((entry) => entry.id === zoneId);
    const minutes = zone.min + (hash(`${bot.id}:${zoneId}`) % Math.round((zone.max - zone.min) * 2 + 1)) / 2;
    output[bot.id] = place(priority, zoneId, now + minutes * 60_000);
  }
  return output;
}

export const SLOT_LIMITS = Object.fromEntries(ZONES.map((zone) => [zone.id, zone.capacity]));
