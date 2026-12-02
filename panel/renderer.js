import { createOfficeLayout, roomSlotPoint } from "./layout.js";
import { doorwayGraph, facingForDelta, positionAt, routeToPoint, travelPlan, WALK_FPS, WALK_SPEED, walkDirectionFor } from "./pathfinding.js";
import { readTheme } from "./theme.js";
import { SpriteAtlas } from "./sprites.js";
import { drawOwner } from "./owner-presets.js";
import { agentIcons } from "./agent-icons.js";
import { strings } from "./i18n.js";

const ZONE_DEST = { decision: "decision_hub", coffee: "coffee", smoking: "smoking_hub", sofa: "lounge_hub", treadmill: "treadmill", washroom: "restroom_hub", nap: null, desk: null, standby: null };
const ACTOR_BOX = { w: 84, h: 96 };
const DESK_BOX = { w: 108, h: 102 };
// Stable sequence colors cycle only after the first eight unique Bot assignments.
export const DEFAULT_SCARVES = Object.freeze(["#e53935", "#00a7c4", "#e6a700", "#7c3aed", "#16a34a", "#db2777", "#0f8b8d", "#ea580c", "#2563eb", "#9333ea", "#65a30d", "#e11d48"]);

// Kept as data and consumed by the live draw helpers below so coverage can verify atlas-backed furniture, not placeholders.
export const RENDER_PROP_PLAN = Object.freeze({
  decision: ["shadow_boss", "chair_boss", "desk_boss", "screen", "screen_on"],
  office: ["shadow", "shadow_boss", "desk", "desk_boss", "chair", "chair_boss", "screen", "screen_on"],
  leisure: ["water_bar", "treadmill", "toilet", "coffee_cup"],
});
export const REQUIRED_PROP_KEYS = Object.freeze([...new Set(Object.values(RENDER_PROP_PLAN).flat())]);
export const OCCUPIED_STATION_RENDER_PLAN = Object.freeze(["shadow", "desk", "screen", "character", "chair", "agentIcon"]);
export const DESK_SEAT_RENDER = Object.freeze({ scale: .68, bottomOffset: 8 });
export const ANIMATION_FPS = Object.freeze({ walk: WALK_FPS, treadmill: 9.5, working: 5.5, standby: 3.5, sleep: 2.5 });
export const DECISION_BOB = Object.freeze({ speed: 2.5, amplitude: 1.2 });
export const PRIMARY_BOT_NAME = "个人助理";
export const CHAIR_ICON_FACTORS = Object.freeze({ boss: .39, standard: .47 });

function rr(ctx, x, y, w, h, radius = 8) { ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); }
function text(ctx, value, x, y, color, align = "left") { ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(value, x, y); }
function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
function pointIn(rect, x, y) { return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h; }
function propFrame(atlas, key, scale = 1) { const frame = atlas.meta?.props?.[key] || [0, 0, 0, 0]; return { w: frame[2] * scale, h: frame[3] * scale }; }

export function botIdentity(bot, fallbackIndex = 0) {
  return String(bot?.id || "").trim() || String(bot?.name || "").trim() || `bot:${fallbackIndex}`;
}

export function isPrimaryBotRecord(bot) {
  return Boolean(bot?.isBoss) || String(bot?.name || "").trim() === PRIMARY_BOT_NAME;
}

export function orderBotsStably(bots = []) {
  return [...(bots || [])].sort((a, b) => {
    const primaryDelta = (isPrimaryBotRecord(a) ? 0 : 1) - (isPrimaryBotRecord(b) ? 0 : 1);
    if (primaryDelta !== 0) return primaryDelta;
    const aKey = String(a?.id || "").trim() || String(a?.name || "").trim();
    const bKey = String(b?.id || "").trim() || String(b?.name || "").trim();
    const byKey = aKey.localeCompare(bKey, "en");
    if (byKey !== 0) return byKey;
    return String(a?.name || "").localeCompare(String(b?.name || ""), "zh-Hans-CN");
  });
}

export function resolvePrimaryBotId(bots = []) {
  if (!Array.isArray(bots) || !bots.length) return null;
  const explicit = bots.find((bot) => isPrimaryBotRecord(bot));
  if (explicit) return botIdentity(explicit);
  return botIdentity(orderBotsStably(bots)[0]);
}

export function isBoss(bot, index = 0, bots = null) {
  if (isPrimaryBotRecord(bot)) return true;
  if (Array.isArray(bots) && bots.length) return botIdentity(bot, index) === resolvePrimaryBotId(bots);
  return index === 0;
}

export function scarfFor(bot, index = 0) { return bot?.scarf || DEFAULT_SCARVES[index % DEFAULT_SCARVES.length]; }

export function assignBotStations(bots = []) {
  const ordered = orderBotsStably(bots);
  const primaryId = resolvePrimaryBotId(ordered);
  return ordered.map((bot, index) => ({
    id: botIdentity(bot, index),
    name: bot.name,
    deskIndex: index,
    deskId: `desk:${index}`,
    isBoss: isPrimaryBotRecord(bot) || botIdentity(bot, index) === primaryId,
    scarf: scarfFor(bot, index),
  }));
}

export function chairIconPosition(bounds, boss) {
  const factor = boss ? CHAIR_ICON_FACTORS.boss : CHAIR_ICON_FACTORS.standard;
  const size = Math.round(bounds.scale * 52);
  return { factor, size, y: bounds.chairTop + bounds.chairSize.h * factor };
}

export function hitTargets(desk, actor, bubble = null) {
  const targets = [
    { kind: "desk", x: desk.x - DESK_BOX.w / 2, y: desk.y - 35, w: DESK_BOX.w, h: DESK_BOX.h },
    { kind: "actor", x: actor.x - ACTOR_BOX.w / 2, y: actor.y - 82, w: ACTOR_BOX.w, h: ACTOR_BOX.h },
  ];
  if (bubble) targets.push({ kind: "bubble", x: bubble.x, y: bubble.y, w: bubble.w, h: bubble.h });
  return targets;
}

function palette(theme) {
  return {
    wall: theme.wall, wallTop: theme.card, shadow: theme.shadow, border: theme.border, card: theme.card, fg: theme.fg, sub: theme.pillText,
    studio: theme.dark ? "#242a35" : "#f5f1eb", decision: theme.dark ? "#302731" : "#fbefe8", pantry: theme.dark ? "#293138" : "#f7f0e4",
    gym: theme.dark ? "#233a39" : "#e3f1ea", smoking: theme.dark ? "#29303b" : "#edf0f5", restroom: theme.dark ? "#253543" : "#e8f3fb",
    rug: theme.dark ? "rgba(239,68,68,.12)" : "rgba(229,20,0,.06)", line: theme.dark ? "rgba(255,255,255,.055)" : "rgba(15,23,42,.06)",
  };
}

function drawProp(ctx, atlas, key, x, y, scale = 1, alpha = 1) { ctx.save(); ctx.globalAlpha = alpha; const drawn = atlas.prop(ctx, key, x, y, scale); ctx.restore(); return drawn; }

function roomLabel(ctx, room, title, sub, colors, urgent = false) {
  ctx.save(); ctx.font = "700 10px system-ui"; const width = ctx.measureText(title).width + 16; rr(ctx, room.x + 10, room.y + 10, width, 20, 7);
  ctx.fillStyle = colors.card; ctx.globalAlpha = .88; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = urgent ? "rgba(220,38,38,.5)" : colors.border; ctx.stroke();
  text(ctx, title, room.x + 18, room.y + 23.5, urgent ? "#b91c1c" : colors.sub); if (sub) { ctx.font = "600 9px system-ui"; text(ctx, sub, room.x + room.w - 11, room.y + 23, colors.sub, "right"); }
  ctx.restore();
}

function floor(ctx, room, fill, colors, pattern = "planks") {
  if (!room) return;
  ctx.save(); ctx.fillStyle = fill; ctx.fillRect(room.x, room.y, room.w, room.h); ctx.beginPath(); ctx.rect(room.x, room.y, room.w, room.h); ctx.clip();
  ctx.strokeStyle = colors.line; ctx.lineWidth = 1; const step = pattern === "tile" ? 22 : 24;
  if (pattern !== "planks") for (let x = room.x + step; x < room.x + room.w; x += step) { ctx.beginPath(); ctx.moveTo(x, room.y); ctx.lineTo(x, room.y + room.h); ctx.stroke(); }
  for (let y = room.y + step; y < room.y + room.h; y += step) { ctx.beginPath(); ctx.moveTo(room.x, y); ctx.lineTo(room.x + room.w, y); ctx.stroke(); }
  const shade = ctx.createLinearGradient(0, room.y, 0, room.y + 18); shade.addColorStop(0, "rgba(15,23,42,.11)"); shade.addColorStop(1, "rgba(15,23,42,0)"); ctx.fillStyle = shade; ctx.fillRect(room.x, room.y, room.w, 18); ctx.restore();
}

function drawDoor(ctx, x, y, orientation, colors) {
  ctx.save(); ctx.lineCap = "round"; ctx.strokeStyle = colors.card; ctx.lineWidth = 8; ctx.beginPath(); if (orientation === "vertical") { ctx.moveTo(x, y - 16); ctx.lineTo(x, y + 16); } else { ctx.moveTo(x - 16, y); ctx.lineTo(x + 16, y); } ctx.stroke(); ctx.strokeStyle = colors.wallTop; ctx.lineWidth = 1.4; ctx.beginPath(); if (orientation === "vertical") { ctx.moveTo(x, y - 15); ctx.lineTo(x + 13, y); } else { ctx.moveTo(x - 15, y); ctx.lineTo(x, y - 13); } ctx.stroke(); ctx.restore();
}

function drawDoorways(ctx, graph, colors) {
  for (const name of ["door_decision", "door_lounge", "door_restroom", "door_extra"]) if (graph.nodes[name]) drawDoor(ctx, graph.nodes[name].x, graph.nodes[name].y, "vertical", colors);
  for (const name of ["door_smoking", "door_dec_studio", "door_studio_lounge", "door_lounge_smoking", "door_lounge_restroom"]) if (graph.nodes[name]) drawDoor(ctx, graph.nodes[name].x, graph.nodes[name].y, "horizontal", colors);
}

function drawArchitecture(ctx, layout, graph, colors, copy) {
  const rooms = Object.values(layout.rooms).filter(Boolean); const left = Math.min(...rooms.map((room) => room.x)); const top = Math.min(...rooms.map((room) => room.y)); const right = Math.max(...rooms.map((room) => room.x + room.w)); const bottom = Math.max(...rooms.map((room) => room.y + room.h));
  ctx.save(); ctx.fillStyle = colors.shadow; ctx.globalAlpha = .52; rr(ctx, left + 3, top + 5, right - left, bottom - top, 12); ctx.fill(); ctx.globalAlpha = 1; rr(ctx, left, top, right - left, bottom - top, 10); ctx.fillStyle = colors.wall; ctx.fill(); ctx.strokeStyle = colors.wallTop; ctx.lineWidth = 1.2; ctx.stroke(); ctx.restore();
  floor(ctx, layout.rooms.decision, colors.decision, colors, "planks"); floor(ctx, layout.rooms.office, colors.studio, colors, "planks"); floor(ctx, layout.rooms.lounge, colors.pantry, colors, "tile"); floor(ctx, layout.rooms.smoking, colors.smoking, colors, "tile"); floor(ctx, layout.rooms.restroom, colors.restroom, colors, "tile"); if (layout.rooms.extra) floor(ctx, layout.rooms.extra, colors.decision, colors, "planks");
  const rug = layout.rooms.decision; ctx.save(); rr(ctx, rug.x + 19, rug.y + 43, rug.w - 38, rug.h - 56, 12); ctx.fillStyle = colors.rug; ctx.fill(); ctx.strokeStyle = "rgba(229,20,0,.16)"; ctx.stroke(); ctx.restore();
  drawDoorways(ctx, graph, colors);
  roomLabel(ctx, layout.rooms.decision, `● ${copy.decision}`, "OWNER", colors, true); roomLabel(ctx, layout.rooms.office, copy.office, `${layout.desks.length} BOTS`, colors); roomLabel(ctx, layout.rooms.lounge, copy.lounge, "PANTRY · GYM", colors); roomLabel(ctx, layout.rooms.smoking, copy.smoking, "AIR", colors); roomLabel(ctx, layout.rooms.restroom, copy.washroom, "", colors); if (layout.rooms.extra) roomLabel(ctx, layout.rooms.extra, copy.extra, "MEET · NAP", colors);
}

function drawClock(ctx, x, y, colors) {
  const now = new Date(); const minute = now.getMinutes() / 60 * Math.PI * 2; const hour = (now.getHours() % 12) / 12 * Math.PI * 2 + minute / 12;
  ctx.save(); ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.strokeStyle = colors.fg; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(hour) * 6, y - Math.cos(hour) * 6); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(minute) * 9, y - Math.cos(minute) * 9); ctx.stroke(); ctx.restore();
}

function drawDecision(ctx, atlas, layout, colors, theme, ownerMode, ownerImage) {
  const room = layout.rooms.decision; const scale = Math.min(.44, room.w / 700); const desk = propFrame(atlas, "desk_boss", scale); const chair = propFrame(atlas, "chair_boss", scale * .8); const centerX = room.x + room.w / 2; const deskY = room.y + Math.min(110, room.h * .52);
  drawClock(ctx, room.x + room.w - 27, room.y + 38, colors); drawProp(ctx, atlas, "shadow_boss", centerX - desk.w * .78, deskY + desk.h * .05, scale * .86, .42); drawProp(ctx, atlas, "chair_boss", centerX - chair.w / 2, deskY - desk.h * .57, scale * .8); drawOwner(ctx, centerX, deskY - desk.h * .15, ownerMode, ownerImage); drawProp(ctx, atlas, "desk_boss", centerX - desk.w / 2, deskY - desk.h * .34, scale);
  const screen = propFrame(atlas, "screen", scale); drawProp(ctx, atlas, "screen", centerX - screen.w / 2, deskY - desk.h * .38, scale); drawProp(ctx, atlas, "screen_on", centerX - screen.w * .46, deskY - desk.h * .35, scale * .94, .9);
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = theme.dark ? "rgba(252,165,165,.5)" : "rgba(220,38,38,.35)"; ctx.beginPath(); ctx.ellipse(centerX - 58, deskY + 76, 22, 6, 0, 0, Math.PI * 2); ctx.ellipse(centerX + 58, deskY + 76, 22, 6, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
}

function drawPottedPlant(ctx, x, y, colors, scale = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale); ctx.beginPath(); ctx.ellipse(0, 13, 14, 5, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(15,23,42,.12)"; ctx.fill(); rr(ctx, -9, -1, 18, 14, 4); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke();
  [[-8, -10, -.5, "#15803d"], [8, -11, .5, "#16a34a"], [-4, -17, -.2, "#22c55e"], [5, -16, .25, "#10b981"], [0, -13, 0, "#34d399"]].forEach(([lx, ly, rot, color]) => { ctx.save(); ctx.translate(lx, ly); ctx.rotate(rot); ctx.beginPath(); ctx.ellipse(0, 0, 7, 3.7, 0, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); ctx.restore(); }); ctx.restore();
}

function appliance(ctx, x, y, w, h, kind, colors, theme) {
  ctx.save(); rr(ctx, x - 2, y + 4, w, h, 5); ctx.fillStyle = "rgba(15,23,42,.1)"; ctx.fill(); rr(ctx, x, y, w, h, 5); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke();
  if (kind === "cooler") { rr(ctx, x + 3, y + 4, w - 6, h - 9, 3); ctx.fillStyle = theme.dark ? "#172538" : "#eaf6ff"; ctx.fill(); for (let row = 0; row < 3; row += 1) { ctx.fillStyle = "rgba(15,23,42,.13)"; ctx.fillRect(x + 5, y + 10 + row * (h - 15) / 3, w - 10, 1); for (let col = 0; col < 3; col += 1) { rr(ctx, x + 7 + col * (w - 15) / 3, y + 5 + row * (h - 15) / 3, 5, 6, 1); ctx.fillStyle = ["#ef4444", "#38bdf8", "#f59e0b", "#a855f7", "#22c55e"][row + col]; ctx.fill(); } } } else if (kind === "fridge") { ctx.beginPath(); ctx.moveTo(x + 2, y + h * .36); ctx.lineTo(x + w - 2, y + h * .36); ctx.stroke(); ctx.fillStyle = "#fbbf24"; rr(ctx, x + w * .5, y + h * .5, 7, 6, 1); ctx.fill(); ctx.fillStyle = "#ef4444"; ctx.beginPath(); ctx.arc(x + w * .76, y + h * .2, 2, 0, Math.PI * 2); ctx.fill(); } else { ctx.beginPath(); ctx.arc(x + w / 2, y + 9, w * .32, 0, Math.PI * 2); ctx.fillStyle = "rgba(125,211,252,.55)"; ctx.fill(); rr(ctx, x + 4, y + h * .47, w - 8, h * .25, 2); ctx.fillStyle = theme.dark ? "#111827" : "#e5e7eb"; ctx.fill(); } ctx.restore();
}

function drawPantry(ctx, atlas, layout, colors, theme, now) {
  const room = layout.rooms.lounge; const narrow = layout.mode === "narrow"; const barScale = narrow ? .49 : .58; const treadmillScale = narrow ? .47 : .56; const bar = propFrame(atlas, "water_bar", barScale); const treadmill = propFrame(atlas, "treadmill", treadmillScale); const barX = room.x + 16; const barY = room.y + 42; const treadmillX = room.x + room.w - treadmill.w - 20; const treadmillY = room.y + room.h - treadmill.h - 22;
  ctx.save(); rr(ctx, treadmillX - 12, treadmillY - 11, treadmill.w + 24, treadmill.h + 18, 10); ctx.fillStyle = colors.gym; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.restore(); drawProp(ctx, atlas, "water_bar", barX, barY, barScale); drawProp(ctx, atlas, "treadmill", treadmillX, treadmillY, treadmillScale);
  const stool = (x, y) => { ctx.save(); ctx.beginPath(); ctx.ellipse(x, y + 6, 9, 4, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(15,23,42,.12)"; ctx.fill(); ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fillStyle = theme.dark ? "#5c4b3b" : "#e6d3bd"; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.restore(); };
  if (!narrow) { stool(barX + bar.w * .32, barY + bar.h + 9); stool(barX + bar.w * .76, barY + bar.h + 9); }
  const rightX = narrow ? room.x + room.w - 102 : room.x + room.w - 125; appliance(ctx, rightX, room.y + 39, 25, 45, "water", colors, theme); appliance(ctx, rightX + 30, room.y + 35, 40, 53, "cooler", colors, theme); if (!narrow) appliance(ctx, rightX + 75, room.y + 35, 37, 53, "fridge", colors, theme);
  if (!narrow) { const sx = room.x + 18; const sy = room.y + room.h - 65; rr(ctx, sx - 3, sy + 6, 90, 48, 10); ctx.fillStyle = "rgba(15,23,42,.1)"; ctx.fill(); rr(ctx, sx, sy, 90, 45, 10); ctx.fillStyle = theme.dark ? "#2a3342" : "#e3e8ee"; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); rr(ctx, sx + 9, sy + 12, 17, 12, 4); ctx.fillStyle = "#e59866"; ctx.fill(); rr(ctx, sx + 62, sy + 12, 17, 12, 4); ctx.fillStyle = "#7fb3d5"; ctx.fill(); const tx = sx + 117; const ty = sy + 28; ctx.beginPath(); ctx.arc(tx, ty, 17, 0, Math.PI * 2); ctx.fillStyle = "#eddcc8"; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.fillStyle = "#ef4444"; ctx.beginPath(); ctx.arc(tx - 5, ty - 3, 2.6, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(tx, ty - 5, 2.4, 0, Math.PI * 2); ctx.fill(); drawPottedPlant(ctx, room.x + 30, room.y + room.h - 82, colors, .8); }
  const rackX = treadmillX - 16; const rackY = treadmillY + 15; ctx.save(); rr(ctx, rackX - 9, rackY - 18, 18, 31, 4); ctx.fillStyle = theme.dark ? "#1e2430" : "#e5e7eb"; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); for (let index = 0; index < 3; index += 1) { const y = rackY - 11 + index * 9; ctx.fillStyle = "#475569"; ctx.fillRect(rackX - 5, y, 10, 2); ctx.fillStyle = "#334155"; rr(ctx, rackX - 8, y - 2, 3, 6, 1); ctx.fill(); rr(ctx, rackX + 5, y - 2, 3, 6, 1); ctx.fill(); } ctx.beginPath(); ctx.arc(rackX, rackY + 28, 11, 0, Math.PI * 2); ctx.fillStyle = "#3b82f6"; ctx.fill(); ctx.restore();
  for (let index = 0; index < 2; index += 1) { const phase = (now / 1000 * .9 + index * .48) % 1; ctx.save(); ctx.strokeStyle = `rgba(120,113,108,${.35 * (1 - phase)})`; ctx.beginPath(); ctx.moveTo(barX + bar.w * .76 + index * 5, barY + 17 - phase * 9); ctx.quadraticCurveTo(barX + bar.w * .78 + index * 5, barY + 10 - phase * 9, barX + bar.w * .74 + index * 5, barY + 6 - phase * 9); ctx.stroke(); ctx.restore(); }
}

function drawSmoking(ctx, layout, colors, theme, now) {
  const room = layout.rooms.smoking; const fanX = room.x + room.w - 28; const fanY = room.y + 48; ctx.save(); rr(ctx, fanX - 12, fanY - 12, 24, 24, 4); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.translate(fanX, fanY); ctx.rotate(now / 1000 * 2.4); ctx.fillStyle = colors.sub; for (let index = 0; index < 4; index += 1) { ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.ellipse(5, 0, 4, 1.7, 0, 0, Math.PI * 2); ctx.fill(); } ctx.restore();
  ctx.save(); const ashX = room.x + 28; const ashY = room.y + room.h - 54; ctx.beginPath(); ctx.ellipse(ashX, ashY + 18, 11, 4, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(15,23,42,.12)"; ctx.fill(); rr(ctx, ashX - 7, ashY - 9, 14, 27, 3); ctx.fillStyle = theme.dark ? "#475569" : "#d1d5db"; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.beginPath(); ctx.ellipse(ashX, ashY - 8, 8, 3, 0, 0, Math.PI * 2); ctx.fillStyle = "#334155"; ctx.fill(); const stoolX = room.x + room.w - 33; const stoolY = room.y + room.h - 34; ctx.beginPath(); ctx.arc(stoolX, stoolY, 9, 0, Math.PI * 2); ctx.fillStyle = theme.dark ? "#5c4b3b" : "#e3ceb5"; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.restore();
}

function drawRestroom(ctx, atlas, layout) { const room = layout.rooms.restroom; const scale = Math.min(.44, room.w / 330); const toilet = propFrame(atlas, "toilet", scale); drawProp(ctx, atlas, "toilet", room.x + (room.w - toilet.w) / 2, room.y + Math.min(52, room.h * .3), scale, .96); }

function drawExtra(ctx, layout, colors, theme) { const room = layout.rooms.extra; if (!room) return; const cx = room.x + room.w * .54; const cy = room.y + Math.min(room.h * .54, 112); ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, 42, 22, 0, 0, Math.PI * 2); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); [[-50, 0], [50, 0], [0, -31], [0, 31]].forEach(([dx, dy]) => { ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 9, 0, Math.PI * 2); ctx.fillStyle = theme.dark ? "#334155" : "#e2e8f0"; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); }); ctx.restore(); drawPottedPlant(ctx, room.x + 33, room.y + room.h - 33, colors, .9); drawPottedPlant(ctx, room.x + room.w - 33, room.y + room.h - 33, colors, .9); }

function stationBounds(atlas, desk, boss) { const scale = boss ? .42 : .44; const deskSize = propFrame(atlas, boss ? "desk_boss" : "desk", scale); const chairSize = propFrame(atlas, boss ? "chair_boss" : "chair", scale); const top = desk.y - deskSize.h / 2; const chairTop = top + deskSize.h * (boss ? .56 : .48); return { scale, deskSize, chairSize, left: desk.x - deskSize.w / 2, top, screenY: top - deskSize.h * (boss ? .04 : .25), chairTop }; }

function drawStationBase(ctx, atlas, desk, bot, index, theme, colors, now, bots) {
  const boss = isBoss(bot, index, bots); const bounds = stationBounds(atlas, desk, boss); const deskKey = boss ? "desk_boss" : "desk"; const shadowKey = boss ? "shadow_boss" : "shadow"; drawProp(ctx, atlas, shadowKey, bounds.left - bounds.deskSize.w * .26, bounds.top + bounds.deskSize.h * (boss ? .52 : .44), bounds.scale * .84, .42); drawProp(ctx, atlas, deskKey, bounds.left, bounds.top, bounds.scale);
  const screen = propFrame(atlas, "screen", bounds.scale); const screenX = desk.x - screen.w / 2; drawProp(ctx, atlas, "screen", screenX, bounds.screenY, bounds.scale); const working = bot.state === "working" || bot.workingWorkers; if (working) { drawProp(ctx, atlas, "screen_on", screenX + screen.w * .04, bounds.screenY + screen.w * .04, bounds.scale * .94, .94); ctx.save(); ctx.fillStyle = "rgba(255,255,255,.75)"; rr(ctx, screenX + screen.w * .18, bounds.screenY + screen.h * .38, screen.w * (.26 + Math.sin(now / 350 + desk.x) * .09), 2.5, 2); ctx.fill(); ctx.restore(); }
  ctx.save(); ctx.font = "650 10px system-ui"; text(ctx, bot.name, desk.x + 4, bounds.screenY - 9, colors.fg, "center"); ctx.beginPath(); ctx.arc(desk.x - ctx.measureText(bot.name).width / 2 - 5, bounds.screenY - 13, 3, 0, Math.PI * 2); ctx.fillStyle = scarfFor(bot, index); ctx.fill(); ctx.restore(); return bounds;
}

function drawChair(ctx, atlas, desk, bot, index, bounds, bots) { const boss = isBoss(bot, index, bots); const key = boss ? "chair_boss" : "chair"; drawProp(ctx, atlas, key, desk.x - bounds.chairSize.w / 2, bounds.chairTop, bounds.scale); }
function drawChairIcon(ctx, desk, bot, index, bounds, bots) { const boss = isBoss(bot, index, bots); const { y, size } = chairIconPosition(bounds, boss); agentIcons.draw(ctx, bot.engine, desk.x, y, size, { color: boss ? "#f8fafc" : "#334155", surface: "transparent" }); }

function drawNamePill(ctx, bot, actor, desk, standing, colors) { ctx.save(); ctx.font = "650 10px system-ui"; const width = ctx.measureText(bot.name).width + 16; const y = standing ? actor.y + 25 : desk.y + 65; rr(ctx, actor.x - width / 2, y, width, 18, 9); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); text(ctx, bot.name, actor.x, y + 12.5, colors.fg, "center"); ctx.restore(); }

function drawBubble(ctx, bot, actor, layout, count) { const value = count > 3 ? `Needs you +${count - 1}` : `Needs you · #${bot.needsYouItems?.[0]?.number || "?"}`; ctx.save(); ctx.font = "700 10px system-ui"; const width = Math.min(134, ctx.measureText(value).width + 16); const room = layout.rooms.decision; const x = clamp(actor.x - width / 2, room.x + 12, room.x + room.w - width - 12); const y = clamp(actor.y - 92, room.y + 47, room.y + room.h - 55); rr(ctx, x, y, width, 24, 9); ctx.fillStyle = "#dc2626"; ctx.fill(); text(ctx, value, x + width / 2, y + 16, "#fff", "center"); ctx.restore(); return { x, y, w: width, h: 24 }; }

export function isActivelyWalking(actor, now) {
  return Boolean(actor?.plan?.segments?.length) && Number(now) >= Number(actor.beganAt || 0);
}

export function isSeatedAtDesk(actor, desk, now) {
  if (!actor || !desk) return false;
  if (!actor.plan) return actor.target === desk.id;
  return Number(now) < Number(actor.beganAt || 0) && actor.originTarget === desk.id;
}

export function decisionWaitFacing(actorX, ownerCenterX) {
  if (!Number.isFinite(actorX) || !Number.isFinite(ownerCenterX)) return 1;
  return actorX < ownerCenterX - 6 ? -1 : 1;
}

export function resolveActorPose({ bot = {}, actor = {}, zone = "desk", seated = false, walking = false, now = 0, ownerCenterX = null, dx = null, dy = null } = {}) {
  const timeMs = Number(now || 0);
  if (walking) {
    const elapsedMs = actor?.plan ? Math.max(0, timeMs - Number(actor.beganAt || 0)) : timeMs;
    const walkFps = actor?.plan?.fps || ANIMATION_FPS.walk;
    let vx = 0;
    let vy = 0;
    if (Number.isFinite(dx) || Number.isFinite(dy)) {
      vx = Number(dx || 0);
      vy = Number(dy || 0);
    } else if (actor?.plan?.segments?.length) {
      const current = positionAt(actor.plan, elapsedMs);
      vx = current?.dx || 0;
      vy = current?.dy || 0;
    } else if (Number.isFinite(actor?.moveDx) || Number.isFinite(actor?.moveDy)) {
      vx = Number(actor.moveDx || 0);
      vy = Number(actor.moveDy || 0);
    }
    const motion = walkDirectionFor(vx, vy, actor?.facing);
    return { state: motion.state, frame: (elapsedMs / 1000) * walkFps, bobY: 0, facing: motion.facing };
  }
  if (!seated && (bot.needsDecision || zone === "decision")) {
    return {
      state: "walk",
      frame: 0,
      bobY: Math.sin((timeMs / 1000) * DECISION_BOB.speed) * DECISION_BOB.amplitude,
      facing: decisionWaitFacing(actor?.x, ownerCenterX),
    };
  }
  if (!seated && (zone === "coffee" || zone === "smoking")) {
    return { state: "walk", frame: 0, bobY: 0, facing: 1 };
  }
  if (!seated && zone === "treadmill") {
    return { state: "treadmill", frame: (timeMs / 1000) * ANIMATION_FPS.treadmill, bobY: 0, facing: 1 };
  }
  if (zone === "nap") {
    return { state: "sleep", frame: (timeMs / 1000) * ANIMATION_FPS.sleep, bobY: 0, facing: 1 };
  }
  if (seated || bot.state === "working") {
    return { state: "working", frame: (timeMs / 1000) * ANIMATION_FPS.working, bobY: 0, facing: 1 };
  }
  return { state: "standby", frame: (timeMs / 1000) * ANIMATION_FPS.standby, bobY: 0, facing: 1 };
}

export function stepActor(actor, now) {
  if (!actor?.plan?.segments?.length || now < actor.beganAt) return actor;
  const elapsed = Math.max(0, now - actor.beganAt);
  const current = positionAt(actor.plan, elapsed);
  if (current) {
    actor.x = current.x;
    actor.y = current.y;
    actor.moveDx = current.dx;
    actor.moveDy = current.dy;
    actor.facing = facingForDelta(current.dx, actor.facing);
  }
  if (elapsed >= actor.plan.duration) {
    const end = actor.plan.segments.at(-1)?.to;
    if (end) {
      actor.x = end.x;
      actor.y = end.y;
    }
    actor.plan = null;
    actor.moveDx = 0;
    actor.moveDy = 0;
    actor.node = actor.target;
    actor.originTarget = actor.target;
    actor.originZone = actor.zone || "desk";
  }
  return actor;
}

function drawActor(ctx, atlas, bot, index, actor, desk, assignment, layout, theme, colors, now, seated) {
  const waitingStart = Boolean(actor.plan) && now < Number(actor.beganAt || 0);
  const zone = waitingStart ? actor.originZone || "desk" : assignment.zone || "desk";
  const walking = isActivelyWalking(actor, now);
  const ownerCenterX = layout?.rooms?.decision ? layout.rooms.decision.x + layout.rooms.decision.w / 2 : null;
  const pose = resolveActorPose({ bot, actor, zone, seated, walking, now, ownerCenterX });
  const scale = seated ? DESK_SEAT_RENDER.scale : layout.mode === "wide" ? .57 : .48;
  const y = seated ? stationBounds(atlas, desk, isBoss(bot, index)).chairTop + DESK_SEAT_RENDER.bottomOffset : actor.y + 20 + pose.bobY;
  const sprite = atlas.tintedCharacter(ctx, scarfFor(bot, index), theme.dark, pose.state, actor.x, y, scale, pose.frame, pose.facing) || { width: 42, height: 62 };
  if (!seated && zone === "coffee" && !walking) { drawProp(ctx, atlas, "coffee_cup", actor.x - sprite.width * .52, actor.y - sprite.height * .19, scale * .9); ctx.save(); ctx.strokeStyle = "rgba(120,113,108,.42)"; ctx.beginPath(); ctx.moveTo(actor.x - sprite.width * .25, actor.y - sprite.height * .32); ctx.quadraticCurveTo(actor.x - sprite.width * .12, actor.y - sprite.height * .51, actor.x - sprite.width * .2, actor.y - sprite.height * .62); ctx.stroke(); ctx.restore(); }
  if (!seated && zone === "smoking" && !walking) { const x = actor.x - sprite.width * .42; const ySmoke = actor.y - sprite.height * .26; ctx.save(); ctx.strokeStyle = "#f8fafc"; ctx.lineWidth = 2.3; ctx.beginPath(); ctx.moveTo(x, ySmoke); ctx.lineTo(x - 10, ySmoke - 2); ctx.stroke(); ctx.fillStyle = "#f97316"; ctx.beginPath(); ctx.arc(x - 11, ySmoke - 2, 2, 0, Math.PI * 2); ctx.fill(); for (let part = 0; part < 3; part += 1) { const phase = (now / 1000 * .75 + part * .32) % 1; ctx.strokeStyle = `rgba(100,116,139,${.4 * (1 - phase)})`; ctx.beginPath(); ctx.arc(x - 12 - Math.sin(phase * 5 + part) * 4, ySmoke - 5 - phase * 22, 3 + phase * 4, 0, Math.PI * 1.5); ctx.stroke(); } ctx.restore(); }
  if (!seated) drawNamePill(ctx, bot, actor, desk, true, colors);
}

export class OfficeRenderer {
  constructor(canvas, callbacks = {}) { this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.callbacks = callbacks; this.atlas = new SpriteAtlas(); this.layout = null; this.graph = null; this.bots = []; this.assignment = {}; this.actors = new Map(); this.hitboxes = []; this.ownerMode = "preset:marvis"; this.ownerImage = ""; this.language = "auto"; this.running = false; this.lastFrame = 0; this.sizeKey = ""; this.resizeTimer = null; this.loop = this.loop.bind(this); const scheduleResize = () => { clearTimeout(this.resizeTimer); this.resizeTimer = setTimeout(() => this.resize(), 60); }; this.observer = new ResizeObserver(scheduleResize); this.observer.observe(canvas.parentElement); if (typeof window !== "undefined") window.addEventListener("resize", scheduleResize); this.themeObserver = new MutationObserver(() => this.draw(performance.now())); this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] }); globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => this.draw(performance.now())); document.addEventListener("visibilitychange", () => { if (!document.hidden && !this.running) { this.running = true; requestAnimationFrame(this.loop); } }); this.bind(); }
  async ready() { await Promise.all([this.atlas.load(), agentIcons.load()]); await agentIcons.preload(["antigravity", "codex", "claude", "pi", "opencode", "cursor", "kimi", "grok", "qwen-code", "cline", "copilot", "droid"], ["#334155", "#f8fafc"]); return this; }
  bind() { const hitAt = (event) => { const rect = this.canvas.getBoundingClientRect(); return [...this.hitboxes].reverse().find((entry) => pointIn(entry, event.clientX - rect.left, event.clientY - rect.top)); }; this.canvas.addEventListener("click", (event) => { const hit = hitAt(event); if (hit?.kind === "owner") this.callbacks.onOwner?.(); else if (hit?.bot) this.callbacks.onBot?.(hit.bot); }); this.canvas.addEventListener("mousemove", (event) => { this.canvas.style.cursor = hitAt(event) ? "pointer" : "default"; }); }
  update({ bots = [], assignment = {}, ownerMode, ownerImage, language }) { this.bots = orderBotsStably(bots); this.assignment = assignment; this.ownerMode = ownerMode || this.ownerMode; this.ownerImage = ownerImage || ""; this.language = language || this.language; if (this.layout) this.placeActors(false); this.resize(); }
  resize() {
    const width = Math.max(320, this.canvas.parentElement?.clientWidth || 320);
    const offsetTop = this.canvas.parentElement?.offsetTop || 0;
    const availableHeight = typeof window !== "undefined" && window.innerHeight ? Math.max(0, Math.round(window.innerHeight - offsetTop - 10)) : 0;
    const sizeKey = `${width}:${availableHeight}:${this.bots.length}`;
    if (sizeKey === this.sizeKey) { this.draw(performance.now()); return; }
    this.sizeKey = sizeKey;
    const resized = Boolean(this.layout);
    this.layout = createOfficeLayout(width, this.bots.length, { availableHeight });
    this.graph = doorwayGraph(this.layout);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(this.layout.height * ratio);
    this.canvas.style.height = `${this.layout.height}px`;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.placeActors(resized);
    this.draw(performance.now());
    if (!this.running && !document.hidden) { this.running = true; requestAnimationFrame(this.loop); }
  }
  placeActors(resized = false) {
    if (!this.layout || !this.graph) return;
    const now = performance.now();
    for (const [index, bot] of this.bots.entries()) {
      const desk = this.layout.desks[index];
      if (!desk) continue;
      const assignment = this.assignment[bot.id] || {};
      const zone = assignment.zone || "desk";
      const target = ZONE_DEST[zone] || desk.id;
      const slot = roomSlotPoint(this.layout, zone, assignment.slot || 0);
      const dest = slot ? { x: Math.round(slot.x), y: Math.round(slot.y) } : { x: Math.round(desk.x), y: Math.round(desk.y) };
      const destId = `${target}:${zone}:${assignment.slot || 0}`;
      const actor = this.actors.get(bot.id) || {
        x: dest.x, y: dest.y, target, zone, destId, node: target, originTarget: target, originZone: zone, plan: null, beganAt: 0, facing: 1, moveDx: 0, moveDy: 0,
      };
      if (actor.destId !== destId) {
        if (!actor.plan) { actor.originTarget = actor.target; actor.originZone = actor.zone || "desk"; }
        else if (now >= actor.beganAt) { actor.originTarget = null; actor.originZone = "desk"; }
        const fromNode = (!actor.plan || now < actor.beganAt) && actor.node && this.graph.nodes[actor.node] ? actor.node : this.nearestNode(actor.x, actor.y) || desk.id;
        const path = routeToPoint(this.graph, actor, fromNode, target, dest);
        const plan = path ? travelPlan(path, WALK_SPEED) : null;
        actor.plan = plan?.segments?.length ? plan : null;
        actor.beganAt = now + Number(assignment.stagger || 0);
        actor.target = target;
        actor.zone = zone;
        actor.destId = destId;
        if (!actor.plan) {
          actor.x = dest.x; actor.y = dest.y; actor.moveDx = 0; actor.moveDy = 0; actor.node = target; actor.originTarget = target; actor.originZone = zone;
        }
      } else if (!actor.plan) {
        actor.x = dest.x; actor.y = dest.y; actor.moveDx = 0; actor.moveDy = 0; actor.node = target; actor.originTarget = target; actor.originZone = zone;
      } else if (resized && actor.plan) {
        const fromNode = this.nearestNode(actor.x, actor.y) || desk.id;
        const path = routeToPoint(this.graph, actor, fromNode, target, dest);
        const plan = path ? travelPlan(path, WALK_SPEED) : null;
        actor.plan = plan?.segments?.length ? plan : null;
        actor.beganAt = Math.max(now, actor.beganAt);
        if (!actor.plan) {
          actor.x = dest.x; actor.y = dest.y; actor.moveDx = 0; actor.moveDy = 0; actor.node = target; actor.originTarget = target; actor.originZone = zone;
        }
      }
      this.actors.set(bot.id, actor);
    }
  }
  nearestNode(x, y) { let nearest = null; let distance = Infinity; for (const [name, node] of Object.entries(this.graph.nodes)) { const next = Math.hypot(node.x - x, node.y - y); if (next < distance) { nearest = name; distance = next; } } return nearest; }
  loop(now) {
    if (document.hidden) { this.running = false; return; }
    const active = this.bots.some((bot) => Boolean(this.actors.get(bot.id)?.plan) || this.assignment[bot.id]?.zone === "treadmill" || Boolean(bot.needsDecision));
    if (now - this.lastFrame >= (active ? 1000 / 30 : 125)) { this.lastFrame = now; this.draw(now); }
    requestAnimationFrame(this.loop);
  }
  advance(actor, now) { stepActor(actor, now); }
  draw(now) {
    if (!this.layout) return; const ctx = this.ctx; const theme = readTheme(); const colors = palette(theme); const layout = this.layout; const copy = strings(this.language); ctx.clearRect(0, 0, layout.width, layout.height); ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, layout.width, layout.height);
    if (!this.atlas.meta || !this.atlas.props.complete || !this.atlas.chars.complete) { ctx.fillStyle = colors.sub; ctx.font = "13px system-ui"; text(ctx, "Loading furnished Marvis office…", layout.width / 2, layout.height / 2, colors.sub, "center"); return; }
    drawArchitecture(ctx, layout, this.graph, colors, copy); drawDecision(ctx, this.atlas, layout, colors, theme, this.ownerMode, this.ownerImage); drawPantry(ctx, this.atlas, layout, colors, theme, now); drawSmoking(ctx, layout, colors, theme, now); drawRestroom(ctx, this.atlas, layout); drawExtra(ctx, layout, colors, theme);
    this.hitboxes = [{ kind: "owner", x: layout.rooms.decision.x + layout.rooms.decision.w / 2 - 72, y: layout.rooms.decision.y + 44, w: 144, h: 107 }]; const stations = [];
    this.bots.forEach((bot, index) => { const desk = layout.desks[index]; if (desk) stations[index] = drawStationBase(ctx, this.atlas, desk, bot, index, theme, colors, now, this.bots); });
    this.bots.forEach((bot, index) => { const desk = layout.desks[index]; const actor = this.actors.get(bot.id); if (!desk || !actor) return; this.advance(actor, now); const seated = isSeatedAtDesk(actor, desk, now); if (seated) drawActor(ctx, this.atlas, bot, index, actor, desk, assignmentFallback(this.assignment, bot), layout, theme, colors, now, true); drawChair(ctx, this.atlas, desk, bot, index, stations[index], this.bots); drawChairIcon(ctx, desk, bot, index, stations[index], this.bots); });
    this.bots.forEach((bot, index) => { const desk = layout.desks[index]; const actor = this.actors.get(bot.id); if (!desk || !actor || isSeatedAtDesk(actor, desk, now)) return; const assignment = assignmentFallback(this.assignment, bot); drawActor(ctx, this.atlas, bot, index, actor, desk, assignment, layout, theme, colors, now, false); const bubble = bot.needsDecision ? drawBubble(ctx, bot, actor, layout, bot.decisionCount) : null; for (const target of hitTargets(desk, actor, bubble)) this.hitboxes.push({ ...target, bot }); });
    this.bots.forEach((bot, index) => { const desk = layout.desks[index]; const actor = this.actors.get(bot.id); if (desk && actor && isSeatedAtDesk(actor, desk, now)) for (const target of hitTargets(desk, actor)) this.hitboxes.push({ ...target, bot }); });
  }
}

function assignmentFallback(assignments, bot) { return assignments?.[bot.id] || {}; }
