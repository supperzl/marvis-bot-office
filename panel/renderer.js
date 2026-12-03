import { BUILDING_SHELL_CONFIG, createOfficeLayout, roomSlotPoint } from "./layout.js";
import { doorwayGraph, facingForDelta, nearestReachableNode, positionAt, routeToPoint, travelPlan, WALK_FPS, WALK_SPEED, WALK_VERTICAL_FPS, walkDirectionFor } from "./pathfinding.js";
import { readTheme, subscribeThemeChanges } from "./theme.js";
import { SpriteAtlas } from "./sprites.js";
import { drawOwner } from "./owner-presets.js";
import { agentIcons } from "./agent-icons.js";
import { strings } from "./i18n.js";

export const ARCHITECTURE_RENDER_CONFIG = BUILDING_SHELL_CONFIG;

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
export const ANIMATION_FPS = Object.freeze({ walk: WALK_FPS, walk_up: WALK_VERTICAL_FPS, walk_down: WALK_VERTICAL_FPS, treadmill: 9.5, working: 5.5, standby: 3.5, sleep: 2.5 });
export const HALF_BODY_DESK_STATES = Object.freeze(["working", "standby", "sleep"]);
export const NAME_PILL_HEIGHT = 18;
export const NAME_PILL_MARGIN = 4;
export const NAME_PILL_GAP_X = 3;
export const NAME_PILL_GAP_Y = 2;
export const NAME_PILL_STAGGER_GAP = 3;
export const NONSEATED_OVERLAY_RENDER_PLAN = Object.freeze(["characters", "namePills", "decisionBubbles"]);
export const TREADMILL_SCALE_FACTOR = 0.92;
export const RENDER_LOOP_CADENCE = Object.freeze({ activeFps: 60, microMs: 80, idleMs: 125 });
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
  const dark = Boolean(theme.dark);
  const warm = Boolean(theme.warm);
  return {
    wall: theme.wall, wallTop: theme.card, shadow: theme.shadow, border: theme.border, card: theme.card, fg: theme.fg, sub: theme.pillText,
    studio: dark ? "#242a35" : warm ? "#f4efe6" : "#f5f1eb",
    decision: dark ? "#302731" : warm ? "#f8ede6" : "#fbefe8",
    pantry: dark ? "#293138" : warm ? "#f4ede1" : "#f7f0e4",
    gym: dark ? "#233a39" : "#e3f1ea",
    smoking: dark ? "#29303b" : "#edf0f5",
    restroom: dark ? "#253543" : "#e8f3fb",
    extra: dark ? "#2d2a37" : warm ? "#f5eee8" : "#f6f0ea",
    rug: dark ? "rgba(239,68,68,.12)" : "rgba(229,20,0,.06)",
    rugBorder: dark ? "rgba(239,68,68,.22)" : "rgba(229,20,0,.16)",
    line: dark ? "rgba(255,255,255,.055)" : "rgba(15,23,42,.06)",
    wood: dark ? "#6f4e37" : "#a97449",
    woodDark: dark ? "#4a3222" : "#7c4f2b",
    woodLight: dark ? "#8c6649" : "#cfa278",
    leather: dark ? "#5b3b29" : "#8b5a3c",
    cushion: dark ? "#3b4252" : warm ? "#f3ede2" : "#eef2f6",
    cushionStroke: dark ? "rgba(255,255,255,.16)" : "rgba(15,23,42,.15)",
    metal: dark ? "#64748b" : "#cbd5e1",
    metalDark: dark ? "#475569" : "#94a3b8",
    ceramic: dark ? "#cbd5e1" : "#f8fafc",
    marble: dark ? "#384252" : warm ? "#f2efe9" : "#f1f5f9",
    partition: dark ? "#3a4659" : "#dde6ef",
    partitionEdge: dark ? "#526077" : "#b8c7d8",
    mat: dark ? "rgba(148,163,184,.22)" : "rgba(100,116,139,.18)",
    baseboard: dark ? "rgba(15,23,42,.28)" : "rgba(15,23,42,.06)",
    plantPot: dark ? "#475569" : warm ? "#d6cbbd" : "#e2e8f0",
    leafDark: "#15803d",
    leafMid: "#16a34a",
    leafLight: "#22c55e",
    lampGlow: theme.glow || (dark ? "rgba(251,191,36,.16)" : "rgba(180,83,9,.1)"),
    indicatorOk: dark ? "#34d399" : "#16a34a",
  };
}

function drawProp(ctx, atlas, key, x, y, scale = 1, alpha = 1) { ctx.save(); ctx.globalAlpha = alpha; const drawn = atlas.prop(ctx, key, x, y, scale); ctx.restore(); return drawn; }

function roomLabel(ctx, room, title, sub, colors, urgent = false) {
  ctx.save(); ctx.font = "700 10px system-ui"; const width = ctx.measureText(title).width + 16; rr(ctx, room.x + 10, room.y + 10, width, 20, 7);
  ctx.fillStyle = colors.card; ctx.globalAlpha = .88; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = urgent ? "rgba(220,38,38,.5)" : colors.border; ctx.stroke();
  text(ctx, title, room.x + 18, room.y + 23.5, urgent ? "#b91c1c" : colors.sub); if (sub) { ctx.font = "600 9px system-ui"; text(ctx, sub, room.x + room.w - 11, room.y + 23, colors.sub, "right"); }
  ctx.restore();
}

function floor(ctx, room, fill, colors, pattern = "planks", radius = BUILDING_SHELL_CONFIG.roomRadius) {
  if (!room) return;
  ctx.save();
  rr(ctx, room.x, room.y, room.w, room.h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1;
  const step = pattern === "tile" ? 22 : 24;
  if (pattern !== "planks") {
    for (let x = room.x + step; x < room.x + room.w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, room.y);
      ctx.lineTo(x, room.y + room.h);
      ctx.stroke();
    }
  }
  for (let y = room.y + step; y < room.y + room.h; y += step) {
    ctx.beginPath();
    ctx.moveTo(room.x, y);
    ctx.lineTo(room.x + room.w, y);
    ctx.stroke();
  }
  const shade = ctx.createLinearGradient(0, room.y, 0, room.y + 18);
  shade.addColorStop(0, "rgba(15,23,42,.11)");
  shade.addColorStop(1, "rgba(15,23,42,0)");
  ctx.fillStyle = shade;
  ctx.fillRect(room.x, room.y, room.w, 18);
  ctx.restore();
}

function drawDoor(ctx, x, y, orientation, colors) {
  ctx.save(); ctx.lineCap = "round"; ctx.strokeStyle = colors.card; ctx.lineWidth = 8; ctx.beginPath(); if (orientation === "vertical") { ctx.moveTo(x, y - 16); ctx.lineTo(x, y + 16); } else { ctx.moveTo(x - 16, y); ctx.lineTo(x + 16, y); } ctx.stroke(); ctx.strokeStyle = colors.wallTop; ctx.lineWidth = 1.4; ctx.beginPath(); if (orientation === "vertical") { ctx.moveTo(x, y - 15); ctx.lineTo(x + 13, y); } else { ctx.moveTo(x - 15, y); ctx.lineTo(x, y - 13); } ctx.stroke(); ctx.restore();
}

function drawDoorways(ctx, graph, colors) {
  for (const name of ["door_decision", "door_lounge", "door_restroom", "door_extra"]) if (graph.nodes[name]) drawDoor(ctx, graph.nodes[name].x, graph.nodes[name].y, "vertical", colors);
  for (const name of ["door_smoking", "door_dec_studio", "door_studio_lounge", "door_lounge_smoking", "door_lounge_restroom"]) if (graph.nodes[name]) drawDoor(ctx, graph.nodes[name].x, graph.nodes[name].y, "horizontal", colors);
}

function drawArchitecture(ctx, layout, graph, colors, copy) {
  const shell = layout.shell || {
    x: 9,
    y: 9,
    w: layout.width - 18,
    h: layout.height - 18,
    outerRadius: BUILDING_SHELL_CONFIG.outerRadius,
    roomRadius: BUILDING_SHELL_CONFIG.roomRadius,
  };
  ctx.save();
  ctx.fillStyle = colors.shadow;
  ctx.globalAlpha = .48;
  rr(ctx, shell.x + 2, shell.y + 4, shell.w, shell.h, shell.outerRadius);
  ctx.fill();
  ctx.globalAlpha = 1;
  rr(ctx, shell.x, shell.y, shell.w, shell.h, shell.outerRadius);
  ctx.fillStyle = colors.wall;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.globalAlpha = .35;
  rr(ctx, shell.x + 1, shell.y + 1, shell.w - 2, shell.h - 2, Math.max(4, shell.outerRadius - 1));
  ctx.strokeStyle = colors.wallTop;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  const rRad = shell.roomRadius;
  floor(ctx, layout.rooms.decision, colors.decision, colors, "planks", rRad);
  floor(ctx, layout.rooms.office, colors.studio, colors, "planks", rRad);
  floor(ctx, layout.rooms.lounge, colors.pantry, colors, "tile", rRad);
  floor(ctx, layout.rooms.smoking, colors.smoking, colors, "tile", rRad);
  floor(ctx, layout.rooms.restroom, colors.restroom, colors, "tile", rRad);
  if (layout.rooms.extra) floor(ctx, layout.rooms.extra, colors.extra, colors, "planks", rRad);
  const rug = layout.rooms.decision; ctx.save(); rr(ctx, rug.x + 19, rug.y + 43, rug.w - 38, rug.h - 56, 12); ctx.fillStyle = colors.rug; ctx.fill(); ctx.strokeStyle = colors.rugBorder; ctx.stroke(); ctx.restore();
  drawDoorways(ctx, graph, colors);
  roomLabel(ctx, layout.rooms.decision, `● ${copy.decision}`, "OWNER", colors, true); roomLabel(ctx, layout.rooms.office, copy.office, `${layout.desks.length} BOTS`, colors); roomLabel(ctx, layout.rooms.lounge, copy.lounge, "PANTRY · GYM", colors); roomLabel(ctx, layout.rooms.smoking, copy.smoking, "AIR", colors); roomLabel(ctx, layout.rooms.restroom, copy.washroom, "", colors); if (layout.rooms.extra) roomLabel(ctx, layout.rooms.extra, copy.extra, "MEET · NAP", colors);
}

function drawClock(ctx, x, y, colors) {
  const now = new Date(); const minute = now.getMinutes() / 60 * Math.PI * 2; const hour = (now.getHours() % 12) / 12 * Math.PI * 2 + minute / 12;
  ctx.save(); ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke(); ctx.strokeStyle = colors.fg; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(hour) * 6, y - Math.cos(hour) * 6); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(minute) * 9, y - Math.cos(minute) * 9); ctx.stroke(); ctx.restore();
}

function drawMonsteraPlant(ctx, x, y, colors, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.ellipse(0, 12, 13, 4.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, -8.5, -3, 17, 15, 4);
  ctx.fillStyle = colors.plantPot;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, -3, 8.5, 2.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.woodDark;
  ctx.fill();
  const leaves = [
    [-9, -11, -.65, 8.5, 4.4, colors.leafDark],
    [9, -12, .65, 8.5, 4.4, colors.leafMid],
    [-6, -18, -.28, 7.8, 4.2, colors.leafMid],
    [6, -18, .28, 7.8, 4.2, colors.leafLight],
    [0, -21, 0, 7.2, 4.1, colors.leafMid],
    [-1, -13, -.08, 6.2, 3.4, colors.leafLight],
  ];
  for (const [lx, ly, rot, rx, ry, fill] of leaves) {
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.16)";
    ctx.lineWidth = .7;
    ctx.beginPath();
    ctx.moveTo(-rx * .65, 0);
    ctx.lineTo(rx * .65, 0);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawExecutiveShelf(ctx, room, centerX, colors, theme) {
  const shelfW = Math.min(168, Math.max(116, room.w - 116));
  const sx = Math.round(centerX - shelfW / 2);
  const sy = room.y + 42;
  const sh = 17;
  ctx.save();
  rr(ctx, sx, sy + 2, shelfW, sh, 3);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, sx, sy, shelfW, sh, 3);
  ctx.fillStyle = colors.wood;
  ctx.fill();
  ctx.strokeStyle = colors.woodDark;
  ctx.lineWidth = 1;
  ctx.stroke();
  rr(ctx, sx + 4, sy + 3, shelfW - 8, sh - 6, 2);
  ctx.fillStyle = theme.dark ? "rgba(15,23,42,.36)" : "rgba(255,255,255,.26)";
  ctx.fill();

  // Left bay: muted colorful book spines
  const books = ["#c2410c", "#0f766e", "#1d4ed8", "#a16207", "#7e22ce"];
  for (let i = 0; i < books.length; i += 1) {
    const bx = sx + 7 + i * 5;
    if (bx + 4 >= centerX - 28) break;
    rr(ctx, bx, sy + 4, 3.6, sh - 8, 1);
    ctx.fillStyle = books[i];
    ctx.fill();
  }

  // Right bay: slim executive award trophy & vertical folios (keeping center clear for owner avatar)
  const rightStart = Math.round(centerX + 30);
  if (rightStart + 26 < sx + shelfW - 5) {
    rr(ctx, rightStart + 2, sy + 4, 4, sh - 8, 1);
    ctx.fillStyle = "#334155";
    ctx.fill();
    rr(ctx, rightStart + 7, sy + 5, 4, sh - 9, 1);
    ctx.fillStyle = "#b45309";
    ctx.fill();
    const cupX = sx + shelfW - 14;
    ctx.fillStyle = "#d97706";
    ctx.fillRect(cupX - 2.5, sy + sh - 6, 5, 2.5);
    ctx.beginPath();
    ctx.arc(cupX, sy + 7.5, 3.4, 0, Math.PI, false);
    ctx.fillStyle = "#f59e0b";
    ctx.fill();
  }
  ctx.restore();
}

function drawBossDeskItems(ctx, atlas, centerX, deskY, desk, screen, colors, scale) {
  ctx.save();
  // Warm architect desk lamp at upper-left corner of desk_boss
  const lampX = centerX - desk.w * .36;
  const lampY = deskY - desk.h * .12;
  ctx.beginPath();
  ctx.ellipse(lampX + 4, lampY + 5, 11 * scale / .44, 6 * scale / .44, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.lampGlow;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(lampX, lampY + 3, 5, 2.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.metalDark;
  ctx.fill();
  ctx.strokeStyle = colors.metalDark;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(lampX, lampY + 2);
  ctx.lineTo(lampX - 2, lampY - 7);
  ctx.lineTo(lampX + 4, lampY - 10);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(lampX + 2, lampY - 11);
  ctx.lineTo(lampX + 8, lampY - 8);
  ctx.lineTo(lampX + 5, lampY - 6);
  ctx.closePath();
  ctx.fillStyle = colors.woodLight;
  ctx.fill();

  // Tiny open executive notebook on left-front desk area
  const noteX = centerX - desk.w * .25;
  const noteY = deskY - desk.h * .02;
  rr(ctx, noteX - 6, noteY - 4, 12, 8.5, 1.5);
  ctx.fillStyle = colors.ceramic;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = .8;
  ctx.stroke();
  ctx.strokeStyle = "#b45309";
  ctx.beginPath();
  ctx.moveTo(noteX - 3, noteY - 1.5);
  ctx.lineTo(noteX + 3.5, noteY - 1.5);
  ctx.moveTo(noteX - 3, noteY + 1);
  ctx.lineTo(noteX + 2.5, noteY + 1);
  ctx.stroke();

  // Coffee cup on mini saucer right of center monitor (clear of PC tower)
  const cupX = centerX + screen.w * .57;
  const cupY = deskY - desk.h * .05;
  ctx.beginPath();
  ctx.ellipse(cupX, cupY + 2, 5.2, 2.8, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.ceramic;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.stroke();
  drawProp(ctx, atlas, "coffee_cup", cupX - 3.6, cupY - 5.2, scale * .86);
  ctx.restore();
}

function drawVisitorChair(ctx, x, y, colors, activeCue = false) {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x, y + 7, 13, 4.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();

  // Wood-trimmed backrest along bottom edge (facing up toward boss desk)
  rr(ctx, x - 11, y - 7, 22, 15, 6);
  ctx.fillStyle = colors.cushion;
  ctx.fill();
  ctx.strokeStyle = colors.cushionStroke;
  ctx.lineWidth = 1;
  ctx.stroke();

  rr(ctx, x - 10, y + 3, 20, 5, 3);
  ctx.fillStyle = colors.wood;
  ctx.fill();
  ctx.strokeStyle = colors.woodDark;
  ctx.lineWidth = .8;
  ctx.stroke();

  // Subtle cushion stitch
  ctx.strokeStyle = colors.cushionStroke;
  ctx.beginPath();
  ctx.moveTo(x - 6, y - 1);
  ctx.lineTo(x + 6, y - 1);
  ctx.stroke();

  if (activeCue) {
    ctx.beginPath();
    ctx.ellipse(x, y - 11, 12, 3.8, 0, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(220,38,38,.45)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawDecision(ctx, atlas, layout, colors, theme, ownerMode, ownerImage, onAssetLoad, hasNeedsDecision = false) {
  const room = layout.rooms.decision;
  const fix = layout.fixtures.decision;
  const scale = fix.scale;
  const desk = propFrame(atlas, "desk_boss", scale);
  const chair = propFrame(atlas, "chair_boss", scale * .8);
  const centerX = fix.centerX;
  const deskY = fix.deskY;

  drawClock(ctx, room.x + room.w - 27, room.y + 38, colors);
  drawMonsteraPlant(ctx, room.x + 31, room.y + 68, colors, Math.min(1, room.w / 320));
  drawExecutiveShelf(ctx, room, centerX, colors, theme);

  drawProp(ctx, atlas, "shadow_boss", centerX - desk.w * .78, deskY + desk.h * .05, scale * .86, .42);
  drawProp(ctx, atlas, "chair_boss", centerX - chair.w / 2, deskY - desk.h * .57, scale * .8);
  drawOwner(ctx, centerX, deskY - desk.h * .15, ownerMode, ownerImage, onAssetLoad);
  drawProp(ctx, atlas, "desk_boss", centerX - desk.w / 2, deskY - desk.h * .34, scale);
  const screen = propFrame(atlas, "screen", scale);
  drawProp(ctx, atlas, "screen", centerX - screen.w / 2, deskY - desk.h * .38, scale);
  drawProp(ctx, atlas, "screen_on", centerX - screen.w * .46, deskY - desk.h * .35, scale * .94, .9);
  drawBossDeskItems(ctx, atlas, centerX, deskY, desk, screen, colors, scale);

  for (const chairPos of fix.visitorChairs) {
    drawVisitorChair(ctx, chairPos.x, chairPos.y, colors, hasNeedsDecision);
  }

  // Optional balanced tea sideboard in safe lower-left corner clear of rug & door
  if (fix.sideboard) {
    const { x: sx, y: sy, w: sw, h: sh } = fix.sideboard;
    ctx.save();
    rr(ctx, sx, sy + 2, sw, sh, 4);
    ctx.fillStyle = colors.shadow;
    ctx.fill();
    rr(ctx, sx, sy, sw, sh, 4);
    ctx.fillStyle = colors.wood;
    ctx.fill();
    ctx.strokeStyle = colors.woodDark;
    ctx.lineWidth = .9;
    ctx.stroke();
    rr(ctx, sx + 3, sy + 4, sw - 6, sh - 8, 2.5);
    ctx.fillStyle = colors.marble;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx + sw / 2, sy + 11, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = colors.metalDark;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx + sw / 2 - 3, sy + 19, 1.8, 0, Math.PI * 2);
    ctx.arc(sx + sw / 2 + 3, sy + 19, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = colors.ceramic;
    ctx.fill();
    ctx.restore();
  }
}

function drawPottedPlant(ctx, x, y, colors, scale = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale); ctx.beginPath(); ctx.ellipse(0, 13, 14, 5, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(15,23,42,.12)"; ctx.fill(); rr(ctx, -9, -1, 18, 14, 4); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke();
  [[-8, -10, -.5, "#15803d"], [8, -11, .5, "#16a34a"], [-4, -17, -.2, "#22c55e"], [5, -16, .25, "#10b981"], [0, -13, 0, "#34d399"]].forEach(([lx, ly, rot, color]) => { ctx.save(); ctx.translate(lx, ly); ctx.rotate(rot); ctx.beginPath(); ctx.ellipse(0, 0, 7, 3.7, 0, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); ctx.restore(); }); ctx.restore();
}

function appliance(ctx, x, y, w, h, kind, colors, theme) {
  ctx.save(); rr(ctx, x - 2, y + 4, w, h, 5); ctx.fillStyle = "rgba(15,23,42,.1)"; ctx.fill(); rr(ctx, x, y, w, h, 5); ctx.fillStyle = colors.card; ctx.fill(); ctx.strokeStyle = colors.border; ctx.stroke();
  if (kind === "cooler") { rr(ctx, x + 3, y + 4, w - 6, h - 9, 3); ctx.fillStyle = theme.dark ? "#172538" : "#eaf6ff"; ctx.fill(); for (let row = 0; row < 3; row += 1) { ctx.fillStyle = "rgba(15,23,42,.13)"; ctx.fillRect(x + 5, y + 10 + row * (h - 15) / 3, w - 10, 1); for (let col = 0; col < 3; col += 1) { rr(ctx, x + 7 + col * (w - 15) / 3, y + 5 + row * (h - 15) / 3, 5, 6, 1); ctx.fillStyle = ["#ef4444", "#38bdf8", "#f59e0b", "#a855f7", "#22c55e"][row + col]; ctx.fill(); } } } else if (kind === "fridge") { ctx.beginPath(); ctx.moveTo(x + 2, y + h * .36); ctx.lineTo(x + w - 2, y + h * .36); ctx.stroke(); ctx.fillStyle = "#fbbf24"; rr(ctx, x + w * .5, y + h * .5, 7, 6, 1); ctx.fill(); ctx.fillStyle = "#ef4444"; ctx.beginPath(); ctx.arc(x + w * .76, y + h * .2, 2, 0, Math.PI * 2); ctx.fill(); } else { ctx.beginPath(); ctx.arc(x + w / 2, y + 9, w * .32, 0, Math.PI * 2); ctx.fillStyle = "rgba(125,211,252,.55)"; ctx.fill(); rr(ctx, x + 4, y + h * .47, w - 8, h * .25, 2); ctx.fillStyle = theme.dark ? "#111827" : "#e5e7eb"; ctx.fill(); } ctx.restore();
}

export function treadmillBeltRect(treadmill) {
  if (!treadmill) return null;
  return {
    x: treadmill.x + treadmill.w * 0.43,
    y: treadmill.y + treadmill.h * 0.46,
    w: treadmill.w * 0.50,
    h: treadmill.h * 0.13,
  };
}

export function actorScaleFor({ layout = null, seated = false, zone = "desk", walking = false } = {}) {
  if (seated) return DESK_SEAT_RENDER.scale;
  const base = layout?.mode === "wide" ? .57 : .48;
  if (!walking && zone === "treadmill") {
    const tmScale = Number(layout?.fixtures?.lounge?.treadmillScale || 0);
    if (tmScale > 0) return Math.min(base, Number((tmScale * TREADMILL_SCALE_FACTOR).toFixed(4)));
  }
  return base;
}

function drawPantry(ctx, atlas, layout, colors, theme, now, hasTreadmillRunner = false) {
  const f = layout.fixtures.lounge;
  const narrow = layout.mode === "narrow";
  const barScale = f.barScale;
  const treadmillScale = f.treadmillScale;
  const bar = f.bar;
  const treadmill = f.treadmill;

  ctx.save();
  rr(ctx, treadmill.x - 10, treadmill.y - 9, treadmill.w + 20, treadmill.h + 15, 10);
  ctx.fillStyle = colors.gym;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.stroke();
  ctx.restore();
  drawProp(ctx, atlas, "water_bar", bar.x, bar.y, barScale);
  drawProp(ctx, atlas, "treadmill", treadmill.x, treadmill.y, treadmillScale);
  if (hasTreadmillRunner) {
    const belt = treadmillBeltRect(treadmill);
    if (belt && belt.w > 4 && belt.h > 2) {
      const step = Math.max(7, Math.round(belt.w / 4));
      const offset = ((Math.max(0, Number(now) || 0) / 1000) * 28) % step;
      ctx.save();
      ctx.beginPath();
      ctx.rect(belt.x, belt.y, belt.w, belt.h);
      ctx.clip();
      ctx.strokeStyle = theme.dark ? "rgba(226,232,240,.24)" : "rgba(255,255,255,.34)";
      ctx.lineWidth = 1.2;
      for (let x = belt.x - step + offset; x < belt.x + belt.w + step; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, belt.y + 1);
        ctx.lineTo(x + 2, belt.y + belt.h - 1);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  const stool = (x, y) => {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x, y + 6, 9, 4, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(15,23,42,.12)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fillStyle = theme.dark ? "#5c4b3b" : "#e6d3bd";
    ctx.fill();
    ctx.strokeStyle = colors.border;
    ctx.stroke();
    ctx.restore();
  };
  if (!narrow) {
    stool(bar.x + bar.w * .30, f.barStoolsY);
    stool(bar.x + bar.w * .74, f.barStoolsY);
  }
  const appX = f.appliances.x;
  const appY = f.appliances.y;
  appliance(ctx, appX, appY + 4, 25, 45, "water", colors, theme);
  appliance(ctx, appX + 30, appY, 40, 53, "cooler", colors, theme);
  if (!narrow) appliance(ctx, appX + 75, appY, 37, 53, "fridge", colors, theme);

  if (!narrow && f.sofa) {
    const s = f.sofa;
    rr(ctx, s.x - 2, s.y + 5, s.w + 4, s.h + 2, 10);
    ctx.fillStyle = "rgba(15,23,42,.1)";
    ctx.fill();
    rr(ctx, s.x, s.y, s.w, s.h, 10);
    ctx.fillStyle = theme.dark ? "#2a3342" : "#e3e8ee";
    ctx.fill();
    ctx.strokeStyle = colors.border;
    ctx.stroke();
    rr(ctx, s.x + 8, s.y + 11, 15, 11, 4);
    ctx.fillStyle = "#e59866";
    ctx.fill();
    rr(ctx, s.x + s.w - 23, s.y + 11, 15, 11, 4);
    ctx.fillStyle = "#7fb3d5";
    ctx.fill();

    if (f.coffeeTable) {
      const ct = f.coffeeTable;
      ctx.beginPath();
      ctx.arc(ct.x, ct.y, ct.r, 0, Math.PI * 2);
      ctx.fillStyle = "#eddcc8";
      ctx.fill();
      ctx.strokeStyle = colors.border;
      ctx.stroke();
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(ct.x - 3, ct.y - 2, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(ct.x + 2, ct.y - 3, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (f.plant) drawPottedPlant(ctx, f.plant.x, f.plant.y, colors, .68);
  }

  const rackX = f.rack.x + 9;
  const rackY = f.rack.y + 18;
  ctx.save();
  rr(ctx, rackX - 9, rackY - 18, 18, 31, 4);
  ctx.fillStyle = theme.dark ? "#1e2430" : "#e5e7eb";
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.stroke();
  for (let index = 0; index < 3; index += 1) {
    const y = rackY - 11 + index * 9;
    ctx.fillStyle = "#475569";
    ctx.fillRect(rackX - 5, y, 10, 2);
    ctx.fillStyle = "#334155";
    rr(ctx, rackX - 8, y - 2, 3, 6, 1);
    ctx.fill();
    rr(ctx, rackX + 5, y - 2, 3, 6, 1);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(rackX, rackY + 26, 9, 0, Math.PI * 2);
  ctx.fillStyle = "#3b82f6";
  ctx.fill();
  ctx.restore();

  for (let index = 0; index < 2; index += 1) {
    const phase = (now / 1000 * .9 + index * .48) % 1;
    ctx.save();
    ctx.strokeStyle = `rgba(120,113,108,${.35 * (1 - phase)})`;
    ctx.beginPath();
    ctx.moveTo(bar.x + bar.w * .76 + index * 5, bar.y + 17 - phase * 9);
    ctx.quadraticCurveTo(bar.x + bar.w * .78 + index * 5, bar.y + 10 - phase * 9, bar.x + bar.w * .74 + index * 5, bar.y + 6 - phase * 9);
    ctx.stroke();
    ctx.restore();
  }
}

function drawBaseboardAndMat(ctx, room, entryMat, colors) {
  ctx.save();
  ctx.strokeStyle = colors.baseboard;
  ctx.lineWidth = 3;
  rr(ctx, room.x + 1.5, room.y + 1.5, room.w - 3, room.h - 3, Math.max(4, BUILDING_SHELL_CONFIG.roomRadius - 1.5));
  ctx.stroke();
  if (entryMat) {
    rr(ctx, entryMat.x, entryMat.y, entryMat.w, entryMat.h, 3);
    ctx.fillStyle = colors.mat;
    ctx.fill();
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = .8;
    ctx.stroke();
    ctx.strokeStyle = colors.line;
    if (entryMat.w >= entryMat.h) {
      for (let x = entryMat.x + 6; x < entryMat.x + entryMat.w - 3; x += 6) {
        ctx.beginPath();
        ctx.moveTo(x, entryMat.y + 2);
        ctx.lineTo(x, entryMat.y + entryMat.h - 2);
        ctx.stroke();
      }
    } else {
      for (let y = entryMat.y + 6; y < entryMat.y + entryMat.h - 3; y += 6) {
        ctx.beginPath();
        ctx.moveTo(entryMat.x + 2, y);
        ctx.lineTo(entryMat.x + entryMat.w - 2, y);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawSnakePlant(ctx, x, y, colors) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.ellipse(0, 10, 9, 3.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, -6, -1, 12, 11, 3);
  ctx.fillStyle = colors.plantPot;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = .9;
  ctx.stroke();
  for (const [dx, topY, lean, color] of [[-4, -14, -1.5, colors.leafDark], [0, -17, 0, colors.leafMid], [4, -13, 1.5, colors.leafLight], [-2, -12, -.6, colors.leafLight]]) {
    ctx.beginPath();
    ctx.moveTo(dx - 2, -1);
    ctx.quadraticCurveTo(dx + lean * .5, topY + 3, dx + lean, topY);
    ctx.quadraticCurveTo(dx + lean * .5 + 2.2, topY + 4, dx + 2, -1);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.restore();
}

function drawSmoking(ctx, layout, colors, theme, now) {
  const room = layout.rooms.smoking;
  const f = layout.fixtures.smoking;
  drawBaseboardAndMat(ctx, room, f.entryMat, colors);
  drawSnakePlant(ctx, f.plant.x, f.plant.y, colors);

  // Louvered exhaust fan + spinning rotor
  const halfFan = f.fan.size / 2;
  ctx.save();
  rr(ctx, f.fan.x - halfFan, f.fan.y - halfFan, f.fan.size, f.fan.size, 4);
  ctx.fillStyle = colors.card;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = colors.metalDark;
  ctx.lineWidth = .7;
  for (let ly = -halfFan + 4; ly <= halfFan - 4; ly += 4) {
    ctx.beginPath();
    ctx.moveTo(f.fan.x - halfFan + 3, f.fan.y + ly);
    ctx.lineTo(f.fan.x + halfFan - 3, f.fan.y + ly);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(f.fan.x, f.fan.y, halfFan - 3.5, 0, Math.PI * 2);
  ctx.fillStyle = theme.dark ? "rgba(15,23,42,.38)" : "rgba(226,232,240,.55)";
  ctx.fill();
  ctx.save();
  ctx.translate(f.fan.x, f.fan.y);
  ctx.rotate(now / 1000 * 2.4);
  ctx.fillStyle = colors.sub;
  for (let index = 0; index < 4; index += 1) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.ellipse(4.5, 0, 3.6, 1.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(f.fan.x + halfFan - 3.5, f.fan.y - halfFan + 3.5, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = colors.indicatorOk;
  ctx.fill();
  ctx.restore();

  // Wood + leather 2-seat relaxation bench
  const b = f.bench;
  ctx.save();
  rr(ctx, b.x - 1, b.y + 4, b.w + 2, b.h, 6);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, b.x, b.y, b.w, b.h, 6);
  ctx.fillStyle = colors.wood;
  ctx.fill();
  ctx.strokeStyle = colors.woodDark;
  ctx.lineWidth = 1;
  ctx.stroke();
  // Walnut top backrest rail
  rr(ctx, b.x + 2, b.y - 4, b.w - 4, 6, 3);
  ctx.fillStyle = colors.woodDark;
  ctx.fill();
  // Twin leather cushions
  const seatW = (b.w - 10) / 2;
  for (let i = 0; i < 2; i += 1) {
    const cx = b.x + 3 + i * (seatW + 4);
    rr(ctx, cx, b.y + 3, seatW, b.h - 6, 4);
    ctx.fillStyle = colors.leather;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.14)";
    ctx.lineWidth = .7;
    ctx.stroke();
  }
  ctx.restore();

  // Circular metal side table + small ashtray
  const t = f.table;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(t.x, t.y + 4, t.r + 1, t.r * .85, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
  ctx.fillStyle = colors.metal;
  ctx.fill();
  ctx.strokeStyle = colors.metalDark;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(t.x, t.y, t.r - 3, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255,255,255,.22)";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(t.x, t.y, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = colors.ceramic;
  ctx.fill();
  ctx.strokeStyle = colors.metalDark;
  ctx.lineWidth = .8;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(t.x, t.y, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = colors.metalDark;
  ctx.fill();
  ctx.restore();

  // Stainless smoke-extinguishing column (bottom-left)
  const ash = f.ashColumn;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(ash.x + ash.w / 2, ash.y + ash.h, ash.w * .6, 3.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, ash.x + 2, ash.y + 2, ash.w - 4, ash.h - 3, 3);
  ctx.fillStyle = colors.metal;
  ctx.fill();
  ctx.strokeStyle = colors.metalDark;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(ash.x + ash.w / 2, ash.y + 4, ash.w * .42, 2.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#334155";
  ctx.fill();
  ctx.restore();

  // Small trash bin next to extinguishing column
  const bin = f.trashBin;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(bin.x + bin.w / 2, bin.y + bin.h, bin.w * .55, 2.8, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, bin.x + 1, bin.y + 2, bin.w - 2, bin.h - 2, 3);
  ctx.fillStyle = colors.metalDark;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(bin.x + bin.w / 2, bin.y + 2.5, bin.w * .45, 2.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = theme.dark ? "#1e293b" : "#475569";
  ctx.fill();
  ctx.restore();

  // Upright air purifier with quiet indicator (lower-right)
  const pur = f.purifier;
  ctx.save();
  rr(ctx, pur.x - 1, pur.y + 3, pur.w + 2, pur.h, 5);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, pur.x, pur.y, pur.w, pur.h, 5);
  ctx.fillStyle = colors.card;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  rr(ctx, pur.x + 3, pur.y + 4, pur.w - 6, 6, 2);
  ctx.fillStyle = colors.metal;
  ctx.fill();
  ctx.strokeStyle = colors.metalDark;
  ctx.lineWidth = .7;
  for (let row = 0; row < 4; row += 1) {
    const gy = pur.y + 15 + row * 3.5;
    ctx.beginPath();
    ctx.moveTo(pur.x + 4, gy);
    ctx.lineTo(pur.x + pur.w - 4, gy);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(pur.x + pur.w / 2, pur.y + 7, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = colors.indicatorOk;
  ctx.fill();
  ctx.restore();
}

function drawRestroom(ctx, atlas, layout, colors, theme) {
  const room = layout.rooms.restroom;
  const f = layout.fixtures.washroom;
  drawBaseboardAndMat(ctx, room, f.entryMat, colors);

  // Subtle cubicle tile backing inside partial partition bounds
  ctx.save();
  rr(ctx, f.cubicle.x, f.cubicle.y, f.cubicle.w, f.cubicle.h, 4);
  ctx.fillStyle = theme.dark ? "rgba(255,255,255,.03)" : "rgba(255,255,255,.28)";
  ctx.fill();
  ctx.restore();

  // Mini lidded cubicle bin
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(f.bin.x, f.bin.y + 3, f.bin.r + 1, 2.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(f.bin.x, f.bin.y, f.bin.r, 0, Math.PI * 2);
  ctx.fillStyle = colors.metal;
  ctx.fill();
  ctx.strokeStyle = colors.metalDark;
  ctx.lineWidth = .9;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(f.bin.x - 1, f.bin.y - 1, 1.6, 0, Math.PI * 2);
  ctx.fillStyle = colors.card;
  ctx.fill();
  ctx.restore();

  // True toilet prop inside cubicle without hiding toilet bowl or paper holder
  const scale = Math.min(.36, (f.cubicle.w - 10) / 224, (f.cubicle.h - 8) / 185);
  drawProp(ctx, atlas, "toilet", f.cubicle.x + 5, f.cubicle.y + 4, scale, .96);

  // Light partial cubicle partition + visible door seam
  ctx.save();
  const panels = [f.partitionSide, f.partitionFront, f.partitionLeft].filter(Boolean);
  for (const panel of panels) {
    rr(ctx, panel.x, panel.y + 1, panel.w, panel.h, 1.5);
    ctx.fillStyle = colors.shadow;
    ctx.fill();
    rr(ctx, panel.x, panel.y, panel.w, panel.h, 1.5);
    ctx.fillStyle = colors.partition;
    ctx.fill();
    ctx.strokeStyle = colors.partitionEdge;
    ctx.lineWidth = .9;
    ctx.stroke();
  }
  const door = f.cubicleDoor;
  ctx.strokeStyle = colors.partitionEdge;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(door.x1, door.y);
  ctx.lineTo(door.x2 - 4, door.y + (door.orientation === "top" ? -6 : 6));
  ctx.stroke();
  ctx.fillStyle = colors.metalDark;
  ctx.beginPath();
  ctx.arc(door.x1, door.y, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Opposite-wall vanity sink counter, ceramic basin, faucet, mirror highlight, soap, dryer/paper
  const v = f.vanity;
  ctx.save();
  rr(ctx, v.x, v.y + 2, v.w, v.h, 4);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, v.x, v.y, v.w, v.h, 4);
  ctx.fillStyle = colors.marble;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (v.w >= v.h) {
    // Horizontal vanity against lower wall
    const cx = v.x + v.w * .45;
    const cy = v.y + v.h * .48;
    // Mirror strip along wall edge
    rr(ctx, v.x + 8, v.y + v.h - 4, v.w - 16, 2.5, 1.2);
    ctx.fillStyle = "rgba(186,230,253,.65)";
    ctx.fill();
    // Ceramic oval basin + silver faucet
    ctx.beginPath();
    ctx.ellipse(cx, cy - 1, 13, 7.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = colors.ceramic;
    ctx.fill();
    ctx.strokeStyle = colors.metalDark;
    ctx.lineWidth = .9;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy - 1, 2, 0, Math.PI * 2);
    ctx.fillStyle = colors.metalDark;
    ctx.fill();
    ctx.strokeStyle = colors.metalDark;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 7);
    ctx.lineTo(cx, cy + 2.5);
    ctx.stroke();
    // Soap dispenser bottle
    rr(ctx, v.x + 8, v.y + 6, 6, 7, 2);
    ctx.fillStyle = "#0ea5e9";
    ctx.fill();
    // Paper / hand dryer box near right end of counter
    rr(ctx, v.x + v.w - 17, v.y + 5, 11, 12, 2.5);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.strokeStyle = colors.metalDark;
    ctx.lineWidth = .8;
    ctx.stroke();
    ctx.fillStyle = colors.metalDark;
    ctx.fillRect(v.x + v.w - 15, v.y + 13, 7, 1.5);
  } else {
    // Vertical vanity along right wall in narrow mode
    const cx = v.x + v.w * .45;
    const cy = v.y + v.h * .52;
    rr(ctx, v.x + v.w - 4, v.y + 6, 2.5, v.h - 12, 1.2);
    ctx.fillStyle = "rgba(186,230,253,.65)";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy, 6.2, 11, 0, 0, Math.PI * 2);
    ctx.fillStyle = colors.ceramic;
    ctx.fill();
    ctx.strokeStyle = colors.metalDark;
    ctx.lineWidth = .9;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = colors.metalDark;
    ctx.fill();
    ctx.strokeStyle = colors.metalDark;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx + 6, cy);
    ctx.lineTo(cx + 2, cy);
    ctx.stroke();
    rr(ctx, v.x + 5, v.y + 6, 6, 6, 2);
    ctx.fillStyle = "#0ea5e9";
    ctx.fill();
    rr(ctx, v.x + 5, v.y + v.h - 15, 10, 9, 2);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.strokeStyle = colors.metalDark;
    ctx.lineWidth = .8;
    ctx.stroke();
  }
  ctx.restore();
}

function drawExtra(ctx, layout, colors, theme) {
  const room = layout.rooms.extra;
  if (!room) return;
  const cx = Math.round(room.x + room.w * .38);
  const cy = room.y + Math.round(room.h * .5);

  // Meeting area rug + oval wood conference table + backed chairs
  ctx.save();
  rr(ctx, cx - 54, cy - 34, 108, 68, 12);
  ctx.fillStyle = colors.rug;
  ctx.fill();
  ctx.strokeStyle = colors.rugBorder;
  ctx.lineWidth = .8;
  ctx.stroke();

  for (const [dx, dy] of [[-46, 0], [46, 0], [0, -29], [0, 29]]) {
    ctx.beginPath();
    ctx.arc(cx + dx, cy + dy, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = colors.cushion;
    ctx.fill();
    ctx.strokeStyle = colors.cushionStroke;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy + 3, 38, 19, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy, 38, 19, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.woodLight;
  ctx.fill();
  ctx.strokeStyle = colors.woodDark;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  rr(ctx, cx - 14, cy - 5, 10, 7, 1.5);
  rr(ctx, cx + 4, cy - 3, 10, 7, 1.5);
  ctx.fillStyle = colors.ceramic;
  ctx.fill();
  ctx.restore();

  // Quiet nap daybed in bottom-right corner below doorway clearance
  const nx = Math.round(room.x + room.w - 78);
  const ny = Math.round(room.y + room.h - 40);
  ctx.save();
  rr(ctx, nx, ny + 3, 56, 26, 7);
  ctx.fillStyle = colors.shadow;
  ctx.fill();
  rr(ctx, nx, ny, 56, 26, 7);
  ctx.fillStyle = colors.cushion;
  ctx.fill();
  ctx.strokeStyle = colors.cushionStroke;
  ctx.lineWidth = 1;
  ctx.stroke();
  rr(ctx, nx + 5, ny + 5, 13, 16, 4);
  ctx.fillStyle = colors.ceramic;
  ctx.fill();
  rr(ctx, nx + 24, ny + 3, 27, 20, 5);
  ctx.fillStyle = theme.dark ? "#334155" : "#dbeafe";
  ctx.fill();
  ctx.restore();

  drawPottedPlant(ctx, room.x + 28, room.y + room.h - 28, colors, .85);
}

function drawOfficeDecor(ctx, layout, colors, theme) {
  const officeFix = layout.fixtures?.office;
  if (!officeFix) return;
  if (officeFix.wallArt) {
    const a = officeFix.wallArt;
    ctx.save();
    rr(ctx, a.x, a.y + 1, a.w, a.h, 3);
    ctx.fillStyle = colors.shadow;
    ctx.fill();
    rr(ctx, a.x, a.y, a.w, a.h, 3);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.strokeStyle = colors.woodDark;
    ctx.lineWidth = .9;
    ctx.stroke();
    rr(ctx, a.x + 5, a.y + 3, 14, 8, 1.5);
    ctx.fillStyle = theme.dark ? "rgba(56,189,248,.24)" : "rgba(180,83,9,.16)";
    ctx.fill();
    rr(ctx, a.x + 23, a.y + 3, 14, 8, 1.5);
    ctx.fillStyle = theme.dark ? "rgba(52,211,153,.24)" : "rgba(22,163,74,.16)";
    ctx.fill();
    rr(ctx, a.x + 41, a.y + 3, 14, 8, 1.5);
    ctx.fillStyle = theme.dark ? "rgba(251,191,36,.24)" : "rgba(217,119,6,.16)";
    ctx.fill();
    ctx.restore();
  }
  for (const d of officeFix.decor || []) {
    if (d.kind === "plant_ficus") {
      drawMonsteraPlant(ctx, d.x + d.w / 2, d.y + d.h * .58, colors, .78);
    } else if (d.kind === "plant_snake") {
      drawSnakePlant(ctx, d.x + d.w / 2, d.y + d.h * .58, colors);
    } else if (d.kind === "plant_fern") {
      drawPottedPlant(ctx, d.x + d.w / 2, d.y + d.h * .46, colors, .72);
    } else if (d.kind === "credenza") {
      ctx.save();
      rr(ctx, d.x + 1, d.y + 2, d.w, d.h, 4);
      ctx.fillStyle = colors.shadow;
      ctx.fill();
      rr(ctx, d.x, d.y, d.w, d.h, 4);
      ctx.fillStyle = colors.wood;
      ctx.fill();
      ctx.strokeStyle = colors.woodDark;
      ctx.lineWidth = 1;
      ctx.stroke();
      const spines = ["#b45309", "#0f766e", "#334155", "#7e22ce"];
      if (d.w < d.h) {
        rr(ctx, d.x + 3, d.y + 3, d.w - 6, d.h - 6, 2);
        ctx.fillStyle = theme.dark ? "rgba(15,23,42,.35)" : "rgba(255,255,255,.22)";
        ctx.fill();
        for (let i = 0; i < spines.length; i += 1) {
          rr(ctx, d.x + 4, d.y + 7 + i * 7, d.w - 8, 4.5, 1);
          ctx.fillStyle = spines[i];
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(d.x + d.w / 2, d.y + d.h - 11, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = colors.leafMid;
        ctx.fill();
      } else {
        rr(ctx, d.x + 3, d.y + 3, d.w - 6, d.h - 6, 2);
        ctx.fillStyle = theme.dark ? "rgba(15,23,42,.35)" : "rgba(255,255,255,.22)";
        ctx.fill();
        for (let i = 0; i < spines.length; i += 1) {
          rr(ctx, d.x + 7 + i * 7, d.y + 4, 4.5, d.h - 8, 1);
          ctx.fillStyle = spines[i];
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(d.x + d.w - 11, d.y + d.h / 2, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = colors.leafMid;
        ctx.fill();
      }
      ctx.restore();
    }
  }
}

export function stationBounds(atlas, desk, boss) {
  const scale = boss ? .42 : .44;
  const deskSize = propFrame(atlas, boss ? "desk_boss" : "desk", scale);
  const chairSize = propFrame(atlas, boss ? "chair_boss" : "chair", scale);
  const top = desk.y - deskSize.h / 2;
  const chairTop = top + deskSize.h * (boss ? .56 : .48);
  return {
    scale,
    deskSize,
    chairSize,
    left: desk.x - deskSize.w / 2,
    top,
    deskBottom: top + deskSize.h,
    screenY: top - deskSize.h * (boss ? .04 : .25),
    chairTop,
    chairBottom: chairTop + chairSize.h,
  };
}

export function deskWalkTarget(desk) {
  const entry = desk?.seatEntry || desk;
  return { x: Math.round(entry?.x || 0), y: Math.round(entry?.y || 0) };
}

export function buildOfficeRenderOrder({ stations = [], walkers = [] } = {}) {
  const items = [
    ...(stations || []).map((station) => ({
      ...station,
      kind: "station",
      baseline: Number(station.baseline ?? station.chairBottom ?? 0),
    })),
    ...(walkers || []).map((walker) => ({
      ...walker,
      kind: "walker",
      baseline: Number(walker.baseline ?? (Number(walker.actor?.y || 0) + 20)),
    })),
  ];
  return items.sort((a, b) => {
    const diff = a.baseline - b.baseline;
    if (Math.abs(diff) > 1e-6) return diff;
    if (a.kind !== b.kind) return a.kind === "station" ? -1 : 1;
    return (a.index || 0) - (b.index || 0);
  });
}

function drawStationBase(ctx, atlas, desk, bot, index, theme, colors, now, bots) {
  const boss = isBoss(bot, index, bots); const bounds = stationBounds(atlas, desk, boss); const deskKey = boss ? "desk_boss" : "desk"; const shadowKey = boss ? "shadow_boss" : "shadow"; drawProp(ctx, atlas, shadowKey, bounds.left - bounds.deskSize.w * .26, bounds.top + bounds.deskSize.h * (boss ? .52 : .44), bounds.scale * .84, .42); drawProp(ctx, atlas, deskKey, bounds.left, bounds.top, bounds.scale);
  const screen = propFrame(atlas, "screen", bounds.scale); const screenX = desk.x - screen.w / 2; drawProp(ctx, atlas, "screen", screenX, bounds.screenY, bounds.scale); const working = bot.state === "working" || bot.workingWorkers; if (working) { drawProp(ctx, atlas, "screen_on", screenX + screen.w * .04, bounds.screenY + screen.w * .04, bounds.scale * .94, .94); ctx.save(); ctx.fillStyle = "rgba(255,255,255,.75)"; rr(ctx, screenX + screen.w * .18, bounds.screenY + screen.h * .38, screen.w * (.26 + Math.sin(now / 350 + desk.x) * .09), 2.5, 2); ctx.fill(); ctx.restore(); }
  ctx.save(); ctx.font = "650 10px system-ui"; text(ctx, bot.name, desk.x + 4, bounds.screenY - 9, colors.fg, "center"); ctx.beginPath(); ctx.arc(desk.x - ctx.measureText(bot.name).width / 2 - 5, bounds.screenY - 13, 3, 0, Math.PI * 2); ctx.fillStyle = scarfFor(bot, index); ctx.fill(); ctx.restore(); return bounds;
}

function drawChair(ctx, atlas, desk, bot, index, bounds, bots) { const boss = isBoss(bot, index, bots); const key = boss ? "chair_boss" : "chair"; drawProp(ctx, atlas, key, desk.x - bounds.chairSize.w / 2, bounds.chairTop, bounds.scale); }
function drawChairIcon(ctx, desk, bot, index, bounds, bots) { const boss = isBoss(bot, index, bots); const { y, size } = chairIconPosition(bounds, boss); agentIcons.draw(ctx, bot.engine, desk.x, y, size, { color: boss ? "#f8fafc" : "#334155", surface: "transparent" }); }

export function standingNamePillY({ actor = {}, zone = "", layout = null, walking = false } = {}) {
  const baseY = Math.round(Number(actor?.y || 0) + 25);
  if (!layout?.rooms?.lounge) return baseY;
  const room = layout.rooms.lounge;
  const maxY = Math.round(room.y + room.h - NAME_PILL_HEIGHT - 2);
  if (!walking && zone === "treadmill" && layout.fixtures?.lounge?.treadmill) {
    const tm = layout.fixtures.lounge.treadmill;
    return Math.min(maxY, Math.round(tm.y + tm.h + 4));
  }
  if (zone !== "sofa") return baseY;
  const sofa = layout.fixtures?.lounge?.sofa;
  const minY = sofa ? Math.round(Math.max(baseY, sofa.y + sofa.h)) : baseY;
  return Math.min(minY, maxY);
}

export function nonseatedPillBounds({ actor = {}, zone = "", layout = null, walking = false } = {}) {
  if (!layout) return null;
  const canvasBounds = { x: 0, y: 0, w: Math.max(0, Number(layout.width || 0)), h: Math.max(0, Number(layout.height || 0)) };
  const rooms = layout.rooms || {};
  let room = null;
  if (!walking) {
    if (zone === "decision") room = rooms.decision;
    else if (zone === "coffee" || zone === "sofa" || zone === "treadmill") room = rooms.lounge;
    else if (zone === "smoking") room = rooms.smoking;
    else if (zone === "washroom") room = rooms.restroom;
    else if (zone === "extra") room = rooms.extra;
  }
  if (!room) {
    const ax = Number(actor?.x);
    const ay = Number(actor?.y);
    if (Number.isFinite(ax) && Number.isFinite(ay)) {
      for (const cand of Object.values(rooms)) {
        if (cand && ax >= cand.x && ax <= cand.x + cand.w && ay >= cand.y && ay <= cand.y + cand.h) {
          room = cand;
          break;
        }
      }
    }
  }
  if (!room) return canvasBounds;
  if (!walking && zone === "treadmill" && room === rooms.lounge) {
    const doorGuard = layout.mode === "narrow" ? layout.fixtures?.washroom?.doorX : layout.fixtures?.lounge?.spineX;
    if (Number.isFinite(doorGuard)) {
      const leftEdge = Math.max(room.x, Math.round(doorGuard + 8));
      const trimmedW = room.x + room.w - leftEdge;
      if (trimmedW >= 60) return { x: leftEdge, y: room.y, w: trimmedW, h: room.h };
    }
  }
  return { x: room.x, y: room.y, w: room.w, h: room.h };
}

function pillBoundsLimits(pill) {
  const bounds = pill?.bounds;
  const w = Math.max(0, Number(pill?.w || 0));
  const h = Math.max(0, Number(pill?.h || NAME_PILL_HEIGHT));
  if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !Number.isFinite(bounds.w) || !Number.isFinite(bounds.h)) {
    return { minX: -Infinity, maxX: Infinity, minY: -Infinity, maxY: Infinity };
  }
  const minX = bounds.x + NAME_PILL_MARGIN;
  const maxX = Math.max(minX, bounds.x + bounds.w - w - NAME_PILL_MARGIN);
  const minY = bounds.y + NAME_PILL_MARGIN;
  const maxY = Math.max(minY, bounds.y + bounds.h - h - NAME_PILL_MARGIN);
  return { minX, maxX, minY, maxY };
}

function pillsOverlap(a, b, gapX = NAME_PILL_GAP_X, gapY = NAME_PILL_GAP_Y) {
  return (
    a.x < b.x + b.w + gapX &&
    a.x + a.w + gapX > b.x &&
    a.y < b.y + b.h + gapY &&
    a.y + a.h + gapY > b.y
  );
}

function overlapArea(a, b, gapX = 0, gapY = 0) {
  const ox = Math.max(0, Math.min(a.x + a.w + gapX, b.x + b.w) - Math.max(a.x, b.x - gapX));
  const oy = Math.max(0, Math.min(a.y + a.h + gapY, b.y + b.h) - Math.max(a.y, b.y - gapY));
  return ox * oy;
}

export function resolveNamePillLayout(pills = []) {
  if (!Array.isArray(pills) || !pills.length) return [];
  const placed = [];

  const fitsAlone = (cand, list, skipIdx = -1) => {
    const lim = pillBoundsLimits(cand);
    if (cand.x < lim.minX || cand.x > lim.maxX || cand.y < lim.minY || cand.y > lim.maxY) return false;
    for (let j = 0; j < list.length; j += 1) {
      if (j === skipIdx) continue;
      if (pillsOverlap(cand, list[j])) return false;
    }
    return true;
  };

  const rowCandidatesX = (cand, rowY, list, baseX) => {
    const lim = pillBoundsLimits(cand);
    const xs = [clamp(baseX, lim.minX, lim.maxX)];
    for (const other of list) {
      const sameRowBand = rowY < other.y + other.h + NAME_PILL_GAP_Y && rowY + cand.h + NAME_PILL_GAP_Y > other.y;
      if (!sameRowBand) continue;
      xs.push(clamp(other.x - cand.w - NAME_PILL_GAP_X, lim.minX, lim.maxX));
      xs.push(clamp(other.x + other.w + NAME_PILL_GAP_X, lim.minX, lim.maxX));
    }
    xs.push(lim.minX, lim.maxX);
    const seen = new Set();
    return xs
      .map((x) => Math.round(x))
      .filter((x) => {
        if (seen.has(x)) return false;
        seen.add(x);
        return true;
      })
      .sort((a, b) => Math.abs(a - baseX) - Math.abs(b - baseX) || a - b);
  };

  for (let i = 0; i < pills.length; i += 1) {
    const src = pills[i] || {};
    const w = Math.max(0, Math.round(Number(src.w || 0)));
    const h = Math.max(1, Math.round(Number(src.h || NAME_PILL_HEIGHT)));
    const entry = { ...src, w, h };
    const lim = pillBoundsLimits(entry);
    const initX = clamp(Math.round(Number(src.x || 0)), lim.minX, lim.maxX);
    const initY = clamp(Math.round(Number(src.y || 0)), lim.minY, lim.maxY);
    let cand = { ...entry, x: initX, y: initY };

    if (!placed.some((other) => pillsOverlap(cand, other))) {
      placed.push(cand);
      continue;
    }

    // 1. Try symmetric horizontal pair push against a single colliding pill on the same row.
    let resolved = false;
    const blockers = [];
    for (let j = 0; j < placed.length; j += 1) {
      if (pillsOverlap(cand, placed[j])) blockers.push(j);
    }
    if (blockers.length === 1) {
      const bIdx = blockers[0];
      const partner = placed[bIdx];
      const pLim = pillBoundsLimits(partner);
      const partnerCenter = partner.x + partner.w / 2;
      const candCenter = cand.x + cand.w / 2;
      const partnerIsLeft = Math.abs(partnerCenter - candCenter) < 1e-6 ? partner.x <= cand.x : partnerCenter < candCenter;
      const left = partnerIsLeft ? { pill: partner, lim: pLim, isPartner: true } : { pill: cand, lim, isPartner: false };
      const right = partnerIsLeft ? { pill: cand, lim, isPartner: false } : { pill: partner, lim: pLim, isPartner: true };
      const need = left.pill.x + left.pill.w + NAME_PILL_GAP_X - right.pill.x;
      if (need > 0) {
        const halfLeft = Math.ceil(need / 2);
        const halfRight = need - halfLeft;
        const maxLeftPush = Math.max(0, left.pill.x - left.lim.minX);
        const maxRightPush = Math.max(0, right.lim.maxX - right.pill.x);
        let shiftLeft = Math.min(halfLeft, maxLeftPush);
        let shiftRight = Math.min(halfRight, maxRightPush);
        const rem = need - shiftLeft - shiftRight;
        if (rem > 0) {
          const extraLeft = Math.min(rem, maxLeftPush - shiftLeft);
          shiftLeft += extraLeft;
          shiftRight += Math.min(rem - extraLeft, maxRightPush - shiftRight);
        }
        if (shiftLeft + shiftRight >= need) {
          const nextPartner = { ...partner, x: Math.round(partnerIsLeft ? partner.x - shiftLeft : partner.x + shiftRight) };
          const nextCand = { ...cand, x: Math.round(partnerIsLeft ? cand.x + shiftRight : cand.x - shiftLeft) };
          if (fitsAlone(nextPartner, placed, bIdx) && fitsAlone(nextCand, placed, bIdx) && !pillsOverlap(nextPartner, nextCand)) {
            placed[bIdx] = nextPartner;
            placed.push(nextCand);
            resolved = true;
          }
        }
      }
    }
    if (resolved) continue;

    // 2. Try bounded horizontal slide on the original row before vertical stagger.
    for (const rx of rowCandidatesX(cand, initY, placed, initX)) {
      const trial = { ...cand, x: rx, y: initY };
      if (fitsAlone(trial, placed)) {
        placed.push(trial);
        resolved = true;
        break;
      }
    }
    if (resolved) continue;

    // 3. Vertically stagger: prefer downward by (h + 3), else upward by (h + 3), bounded loop.
    const stepY = h + NAME_PILL_STAGGER_GAP;
    const candidateYs = [];
    const seenY = new Set([initY]);
    for (let k = 1; k <= 12; k += 1) {
      for (const rawY of [initY + k * stepY, initY - k * stepY]) {
        if (rawY < lim.minY || rawY > lim.maxY || seenY.has(rawY)) continue;
        seenY.add(rawY);
        candidateYs.push(rawY);
      }
    }
    for (const edgeY of [Math.round(lim.maxY), Math.round(lim.minY)]) {
      if (!seenY.has(edgeY)) {
        seenY.add(edgeY);
        candidateYs.push(edgeY);
      }
    }
    for (const ry of candidateYs) {
      for (const rx of rowCandidatesX(cand, ry, placed, initX)) {
        const trial = { ...cand, x: rx, y: ry };
        if (fitsAlone(trial, placed)) {
          placed.push(trial);
          resolved = true;
          break;
        }
      }
      if (resolved) break;
    }
    if (resolved) continue;

    // 4. Deterministic bounded least-overlap fallback for pathological constrained boxes.
    const yOptions = [initY, ...candidateYs];
    const minXi = Math.round(lim.minX);
    const maxXi = Math.round(lim.maxX);
    const midXi = Math.round((minXi + maxXi) / 2);
    let best = cand;
    let bestScore = null;
    for (const ry of yOptions) {
      const xs = [...new Set([...rowCandidatesX(cand, ry, placed, initX), minXi, midXi, maxXi])];
      for (const rx of xs) {
        const trial = { ...cand, x: clamp(rx, minXi, maxXi), y: clamp(ry, Math.round(lim.minY), Math.round(lim.maxY)) };
        let bodyOv = 0;
        let gapOv = 0;
        for (const other of placed) {
          bodyOv += overlapArea(trial, other, 0, 0);
          gapOv += overlapArea(trial, other, NAME_PILL_GAP_X, NAME_PILL_GAP_Y);
        }
        const dist = Math.abs(trial.x - initX) + Math.abs(trial.y - initY);
        if (
          !bestScore ||
          bodyOv < bestScore.bodyOv ||
          (bodyOv === bestScore.bodyOv && (
            gapOv < bestScore.gapOv ||
            (gapOv === bestScore.gapOv && (
              dist < bestScore.dist ||
              (dist === bestScore.dist && (trial.y < best.y || (trial.y === best.y && trial.x < best.x)))
            ))
          ))
        ) {
          best = trial;
          bestScore = { bodyOv, gapOv, dist };
        }
      }
    }
    placed.push(best);
  }
  return placed;
}

function drawResolvedNamePill(ctx, pill, colors) {
  ctx.save();
  ctx.font = "650 10px system-ui";
  rr(ctx, pill.x, pill.y, pill.w, pill.h, 9);
  ctx.fillStyle = colors.card;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.stroke();
  text(ctx, pill.text, pill.x + pill.w / 2, pill.y + 12.5, colors.fg, "center");
  ctx.restore();
}

function drawNamePill(ctx, bot, actor, desk, standing, colors, zone = "", layout = null, walking = false, pendingNamePills = null) {
  ctx.save();
  ctx.font = "650 10px system-ui";
  const width = Math.ceil(ctx.measureText(bot.name).width + 16);
  ctx.restore();
  const y = standing ? standingNamePillY({ actor, zone, layout, walking }) : desk.y + 65;
  const x = Math.round(actor.x - width / 2);
  const pill = {
    x,
    y,
    w: width,
    h: NAME_PILL_HEIGHT,
    text: bot.name,
    bounds: standing ? nonseatedPillBounds({ actor, zone, layout, walking }) : null,
    zone,
  };
  if (standing && pendingNamePills) {
    pendingNamePills.push(pill);
    return;
  }
  const [resolved] = pill.bounds ? resolveNamePillLayout([pill]) : [pill];
  drawResolvedNamePill(ctx, resolved, colors);
}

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

export function destinationFacing({ zone = "desk", actor = {}, slot = null, targetCenterX = null, ownerCenterX = null } = {}) {
  if (zone === "decision") return decisionWaitFacing(actor?.x ?? slot?.x, ownerCenterX);
  if (zone === "washroom") return slot?.facing === -1 ? -1 : 1;
  if (zone === "coffee" || zone === "sofa" || zone === "smoking") {
    if (slot?.facing === 1 || slot?.facing === -1) return slot.facing;
    if (Number.isFinite(actor?.x) && Number.isFinite(targetCenterX)) return actor.x < targetCenterX - 4 ? -1 : 1;
    return 1;
  }
  return 1;
}

export function renderFrameIntervalMs({ bots = [], actors = new Map(), assignment = {} } = {}) {
  const getActor = (id) => (actors instanceof Map ? actors.get(id) : actors?.[id]);
  const hasActiveMotion = (bots || []).some((bot) => Boolean(getActor(bot.id)?.plan) || assignment?.[bot.id]?.zone === "treadmill" || Boolean(bot.needsDecision));
  if (hasActiveMotion) return (1000 / RENDER_LOOP_CADENCE.activeFps) * 0.9;
  const hasMicro = (bots || []).some((bot) => {
    const zone = assignment?.[bot.id]?.zone;
    return zone === "coffee" || zone === "smoking" || zone === "sofa" || zone === "washroom";
  });
  return hasMicro ? RENDER_LOOP_CADENCE.microMs : RENDER_LOOP_CADENCE.idleMs;
}

function smooth01(x) {
  const u = Math.max(0, Math.min(1, x));
  return u * u * (3 - 2 * u);
}

export function actorPhaseFor(bot, index = 0) {
  const id = botIdentity(bot, index);
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (((h >>> 0) % 6283) / 1000);
}

export function coffeeMotionAt(now = 0, phase = 0) {
  const t = Math.max(0, Number(now) || 0) / 1000;
  const ph = Number(phase) || 0;
  const bobY = Math.sin((t * Math.PI * 2) / 2.8 + ph) * 0.85;
  const cycle = ((t + ph * 0.79) % 5.0 + 5.0) % 5.0;
  let cupLift = 0;
  if (cycle < 0.45) cupLift = smooth01(cycle / 0.45);
  else if (cycle < 0.95) cupLift = 1;
  else if (cycle < 1.4) cupLift = smooth01((1.4 - cycle) / 0.45);
  const cupOffsetX = cupLift * 2.2;
  const cupOffsetY = -cupLift * 5.2;
  const wisps = [0, 1, 2].map((i) => {
    const wPhase = ((t * 0.52 + i * 0.33 + ph * 0.1) % 1 + 1) % 1;
    return {
      rise: 3 + wPhase * 13,
      driftX: Math.sin(wPhase * Math.PI * 2 + i * 1.4) * 2.2,
      opacity: Math.sin(wPhase * Math.PI) * 0.42,
    };
  });
  return { bobY, cupLift, cupOffsetX, cupOffsetY, wisps };
}

export function smokingMotionAt(now = 0, phase = 0) {
  const t = Math.max(0, Number(now) || 0) / 1000;
  const ph = Number(phase) || 0;
  const bobY = Math.sin((t * Math.PI * 2) / 2.9 + ph) * 0.85;
  const cycle = ((t + ph * 0.87) % 5.5 + 5.5) % 5.5;
  let handRaise = 0;
  if (cycle < 0.45) handRaise = smooth01(cycle / 0.45);
  else if (cycle < 1.0) handRaise = 1;
  else if (cycle < 1.5) handRaise = smooth01((1.5 - cycle) / 0.5);
  const inhaleGlow = cycle >= 0.35 && cycle <= 1.15 ? Math.sin(((cycle - 0.35) / 0.8) * Math.PI) : 0;
  const handOffsetX = handRaise * 2.4;
  const handOffsetY = -handRaise * 3.8;
  const emberScale = 1 + inhaleGlow * 0.45;
  const emberAlpha = 0.72 + inhaleGlow * 0.28;
  const wisps = [0, 1].map((i) => {
    const wPhase = ((t * 0.48 + i * 0.45 + ph * 0.11) % 1 + 1) % 1;
    return {
      rise: 3 + wPhase * 15,
      driftX: Math.sin(wPhase * Math.PI * 2 + i * 1.6) * 2.6,
      radius: 2.2 + wPhase * 2.6,
      opacity: Math.sin(wPhase * Math.PI) * 0.34,
    };
  });
  return { bobY, handRaise, handOffsetX, handOffsetY, inhaleGlow, emberScale, emberAlpha, wisps };
}

export function sofaMotionAt(now = 0, phase = 0) {
  const t = Math.max(0, Number(now) || 0) / 1000;
  const ph = Number(phase) || 0;
  return { bobY: Math.sin((t * Math.PI * 2) / 3.2 + ph) * 0.7 };
}

export function washroomMotionAt(now = 0, phase = 0) {
  const t = Math.max(0, Number(now) || 0) / 1000;
  const ph = Number(phase) || 0;
  return { bobY: Math.sin((t * Math.PI * 2) / 3.0 + ph) * 0.65 };
}

export function resolveActorPose({
  bot = {},
  actor = {},
  index = 0,
  zone = "desk",
  seated = false,
  walking = false,
  now = 0,
  ownerCenterX = null,
  slot = null,
  targetCenterX = null,
  dx = null,
  dy = null,
} = {}) {
  const timeMs = Number(now || 0);
  if (walking) {
    const elapsedMs = actor?.plan ? Math.max(0, timeMs - Number(actor.beganAt || 0)) : timeMs;
    let vx = 0;
    let vy = 0;
    let carryFacing = actor?.facing;
    if (Number.isFinite(dx) || Number.isFinite(dy)) {
      vx = Number(dx || 0);
      vy = Number(dy || 0);
    } else if (actor?.plan?.segments?.length) {
      const current = positionAt(actor.plan, elapsedMs);
      vx = current?.dx || 0;
      vy = current?.dy || 0;
      if (current?.facing === 1 || current?.facing === -1) carryFacing = current.facing;
    } else if (Number.isFinite(actor?.moveDx) || Number.isFinite(actor?.moveDy)) {
      vx = Number(actor.moveDx || 0);
      vy = Number(actor.moveDy || 0);
    }
    const motion = walkDirectionFor(vx, vy, carryFacing);
    const walkFps = motion.state === "walk"
      ? (actor?.plan?.fps || ANIMATION_FPS.walk)
      : (actor?.plan?.verticalFps || ANIMATION_FPS[motion.state] || WALK_VERTICAL_FPS);
    return { state: motion.state, frame: (elapsedMs / 1000) * walkFps, bobY: 0, facing: motion.facing };
  }
  if (seated) {
    if (zone === "nap") {
      return { state: "sleep", frame: (timeMs / 1000) * ANIMATION_FPS.sleep, bobY: 0, facing: 1 };
    }
    return { state: "working", frame: (timeMs / 1000) * ANIMATION_FPS.working, bobY: 0, facing: 1 };
  }
  if (bot.needsDecision || zone === "decision") {
    return {
      state: "walk",
      frame: 0,
      bobY: Math.sin((timeMs / 1000) * DECISION_BOB.speed) * DECISION_BOB.amplitude,
      facing: destinationFacing({ zone: "decision", actor, slot, ownerCenterX }),
    };
  }
  if (zone === "coffee") {
    const motion = coffeeMotionAt(timeMs, actorPhaseFor(bot, index));
    return {
      state: "walk",
      frame: 0,
      bobY: motion.bobY,
      facing: destinationFacing({ zone, actor, slot, targetCenterX }),
      motion,
    };
  }
  if (zone === "smoking") {
    const motion = smokingMotionAt(timeMs, actorPhaseFor(bot, index));
    return {
      state: "walk",
      frame: 0,
      bobY: motion.bobY,
      facing: destinationFacing({ zone, actor, slot, targetCenterX }),
      motion,
    };
  }
  if (zone === "sofa") {
    const motion = sofaMotionAt(timeMs, actorPhaseFor(bot, index));
    return {
      state: "walk_down",
      frame: 0,
      bobY: motion.bobY,
      facing: 1,
      motion,
    };
  }
  if (zone === "treadmill") {
    return { state: "treadmill", frame: (timeMs / 1000) * ANIMATION_FPS.treadmill, bobY: 0, facing: 1 };
  }
  if (zone === "washroom") {
    const motion = washroomMotionAt(timeMs, actorPhaseFor(bot, index));
    return {
      state: "walk",
      frame: 0,
      bobY: motion.bobY,
      facing: destinationFacing({ zone, actor, slot, targetCenterX }),
      motion,
    };
  }
  return { state: "walk", frame: 0, bobY: 0, facing: 1 };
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
    actor.facing = current.facing === 1 || current.facing === -1 ? current.facing : facingForDelta(current.dx, actor.facing);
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

function zoneTargetCenterX(layout, zone) {
  if (zone === "decision") return layout?.fixtures?.decision?.centerX ?? (layout?.rooms?.decision ? layout.rooms.decision.x + layout.rooms.decision.w / 2 : null);
  if (zone === "coffee") return layout?.fixtures?.lounge?.barCenterX ?? null;
  if (zone === "sofa") return layout?.fixtures?.lounge?.sofaCenterX ?? null;
  if (zone === "smoking") return layout?.fixtures?.smoking?.tableCenterX ?? null;
  return null;
}

function drawActor(ctx, atlas, bot, index, actor, desk, assignment, layout, theme, colors, now, seated, pendingNamePills = null) {
  const waitingStart = Boolean(actor.plan) && now < Number(actor.beganAt || 0);
  const zone = waitingStart ? actor.originZone || "desk" : assignment.zone || "desk";
  const walking = isActivelyWalking(actor, now);
  const ownerCenterX = zoneTargetCenterX(layout, "decision");
  const slot = roomSlotPoint(layout, zone, assignment.slot || 0);
  const targetCenterX = zoneTargetCenterX(layout, zone);
  const pose = resolveActorPose({ bot, actor, index, zone, seated, walking, now, ownerCenterX, slot, targetCenterX });
  const scale = actorScaleFor({ layout, seated, zone, walking });
  const drawX = seated ? desk.x : actor.x;
  const y = seated ? stationBounds(atlas, desk, isBoss(bot, index)).chairTop + DESK_SEAT_RENDER.bottomOffset : actor.y + 20 + pose.bobY;
  const sprite = atlas.tintedCharacter(ctx, scarfFor(bot, index), theme.dark, pose.state, drawX, y, scale, pose.frame, pose.facing) || { width: 42, height: 62 };
  const dir = pose.facing === -1 ? -1 : 1;
  if (!seated && zone === "coffee" && !walking) {
    const m = pose.motion || coffeeMotionAt(now, actorPhaseFor(bot, index));
    const cupX = (dir === -1 ? actor.x + sprite.width * .18 : actor.x - sprite.width * .52) - dir * m.cupOffsetX;
    const cupY = actor.y - sprite.height * .19 + m.bobY + m.cupOffsetY;
    const steamX = (dir === -1 ? actor.x + sprite.width * .32 : actor.x - sprite.width * .25) - dir * m.cupOffsetX;
    const steamY = actor.y - sprite.height * .32 + m.bobY + m.cupOffsetY;
    drawProp(ctx, atlas, "coffee_cup", cupX, cupY, scale * .9);
    ctx.save();
    ctx.lineWidth = 1.1;
    ctx.lineCap = "round";
    for (let i = 0; i < m.wisps.length; i += 1) {
      const wisp = m.wisps[i];
      if (wisp.opacity <= 0.02) continue;
      ctx.strokeStyle = theme.dark
        ? `rgba(226,232,240,${(wisp.opacity * 0.85).toFixed(3)})`
        : `rgba(120,113,108,${wisp.opacity.toFixed(3)})`;
      const wx = steamX + (i - 1) * 2.2;
      ctx.beginPath();
      ctx.moveTo(wx, steamY);
      ctx.quadraticCurveTo(wx + wisp.driftX, steamY - wisp.rise * 0.55, wx + wisp.driftX * 0.65, steamY - wisp.rise);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (!seated && zone === "smoking" && !walking) {
    const m = pose.motion || smokingMotionAt(now, actorPhaseFor(bot, index));
    const x = (dir === -1 ? actor.x + sprite.width * .32 : actor.x - sprite.width * .42) - dir * m.handOffsetX;
    const tipX = x - dir * 10;
    const ySmoke = actor.y - sprite.height * .26 + m.bobY + m.handOffsetY;
    ctx.save();
    ctx.strokeStyle = theme.dark ? "#e2e8f0" : "#f8fafc";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x, ySmoke);
    ctx.lineTo(tipX, ySmoke - 2);
    ctx.stroke();
    if (m.inhaleGlow > 0.05) {
      ctx.fillStyle = `rgba(249,115,22,${(0.24 * m.inhaleGlow).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(tipX - dir, ySmoke - 2, 3.2 * m.emberScale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `rgba(234,88,12,${m.emberAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(tipX - dir, ySmoke - 2, 1.7 * m.emberScale, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.1;
    for (const wisp of m.wisps) {
      if (wisp.opacity <= 0.02) continue;
      ctx.strokeStyle = theme.dark
        ? `rgba(203,213,225,${wisp.opacity.toFixed(3)})`
        : `rgba(100,116,139,${wisp.opacity.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(tipX - dir * 2 + wisp.driftX, ySmoke - 4 - wisp.rise, wisp.radius, 0, Math.PI * 1.45);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (!seated) drawNamePill(ctx, bot, actor, desk, true, colors, zone, layout, walking, pendingNamePills);
}

export class OfficeRenderer {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.callbacks = callbacks; this.atlas = new SpriteAtlas(); this.layout = null; this.graph = null; this.bots = []; this.assignment = {}; this.actors = new Map(); this.hitboxes = []; this.ownerMode = "preset:marvis"; this.ownerImage = ""; this.language = "auto"; this.running = false; this.lastFrame = 0; this.sizeKey = ""; this.resizeTimer = null; this.loop = this.loop.bind(this);
    this.requestRedraw = () => this.draw(performance.now());
    const scheduleResize = () => { clearTimeout(this.resizeTimer); this.resizeTimer = setTimeout(() => this.resize(), 60); };
    this.observer = new ResizeObserver(scheduleResize); this.observer.observe(canvas.parentElement);
    if (typeof window !== "undefined") window.addEventListener("resize", scheduleResize);
    this.disposeTheme = subscribeThemeChanges(this.requestRedraw);
    document.addEventListener("visibilitychange", () => { if (!document.hidden && !this.running) { this.running = true; requestAnimationFrame(this.loop); } });
    this.bind();
  }
  destroy() { this.disposeTheme?.(); this.observer?.disconnect?.(); }
  async ready() { await Promise.all([this.atlas.load(), agentIcons.load()]); await agentIcons.preload(["antigravity", "codex", "claude", "pi", "opencode", "cursor", "kimi", "grok", "qwen-code", "cline", "copilot", "droid"], ["#334155", "#f8fafc"]); return this; }
  bind() { const hitAt = (event) => { const rect = this.canvas.getBoundingClientRect(); return [...this.hitboxes].reverse().find((entry) => pointIn(entry, event.clientX - rect.left, event.clientY - rect.top)); }; this.canvas.addEventListener("click", (event) => { const hit = hitAt(event); if (hit?.kind === "owner") this.callbacks.onOwner?.(); else if (hit?.bot) this.callbacks.onBot?.(hit.bot); }); this.canvas.addEventListener("mousemove", (event) => { this.canvas.style.cursor = hitAt(event) ? "pointer" : "default"; }); }
  update({ bots = [], assignment = {}, ownerMode, ownerImage, language }) { this.bots = orderBotsStably(bots); this.assignment = assignment; this.ownerMode = ownerMode || this.ownerMode; this.ownerImage = ownerImage || ""; this.language = language || this.language; if (this.layout) this.placeActors(false); this.resize(); }
  resize() {
    const parent = this.canvas.parentElement;
    const width = Math.max(320, parent?.clientWidth || 320);
    const canvasTop = parent ? Math.max(0, Math.round(parent.offsetTop || 0)) : 0;
    const bottomPadding = 8;
    const viewportHeight = typeof window !== "undefined" && Number.isFinite(window.innerHeight) && window.innerHeight > 0
      ? Math.max(0, Math.round(window.innerHeight - canvasTop - bottomPadding))
      : 0;
    const sizeKey = `${width}:${viewportHeight}:${this.bots.length}`;
    if (sizeKey === this.sizeKey) { this.draw(performance.now()); return; }
    this.sizeKey = sizeKey;
    const resized = Boolean(this.layout);
    this.layout = createOfficeLayout(width, this.bots.length, viewportHeight);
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
      const dest = slot ? { x: Math.round(slot.x), y: Math.round(slot.y) } : deskWalkTarget(desk);
      const destId = `${target}:${zone}:${assignment.slot || 0}`;
      const actor = this.actors.get(bot.id) || {
        x: dest.x, y: dest.y, target, zone, destId, node: target, originTarget: target, originZone: zone, plan: null, beganAt: 0, facing: 1, moveDx: 0, moveDy: 0,
      };
      if (actor.destId !== destId) {
        if (!actor.plan) { actor.originTarget = actor.target; actor.originZone = actor.zone || "desk"; }
        else if (now >= actor.beganAt) { actor.originTarget = null; actor.originZone = "desk"; }
        const fromNode = (!actor.plan || now < actor.beganAt) && actor.node && this.graph.nodes[actor.node]
          ? actor.node
          : this.nearestNode(actor.x, actor.y, { allowDeskIds: [desk.id], targetNode: target, allowRestroom: target === "restroom_hub" || actor.node === "restroom_hub" }) || desk.id;
        const path = routeToPoint(this.graph, actor, fromNode, target, dest);
        const plan = path ? travelPlan(path, WALK_SPEED, actor.facing) : null;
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
        const fromNode = this.nearestNode(actor.x, actor.y, { allowDeskIds: [desk.id], targetNode: target, allowRestroom: target === "restroom_hub" || actor.node === "restroom_hub" }) || desk.id;
        const path = routeToPoint(this.graph, actor, fromNode, target, dest);
        const plan = path ? travelPlan(path, WALK_SPEED, actor.facing) : null;
        actor.plan = plan?.segments?.length ? plan : null;
        actor.beganAt = Math.max(now, actor.beganAt);
        if (!actor.plan) {
          actor.x = dest.x; actor.y = dest.y; actor.moveDx = 0; actor.moveDy = 0; actor.node = target; actor.originTarget = target; actor.originZone = zone;
        }
      }
      this.actors.set(bot.id, actor);
    }
  }
  nearestNode(x, y, options = {}) {
    return nearestReachableNode(this.graph, { x, y }, options);
  }
  loop(now) {
    if (document.hidden) { this.running = false; return; }
    const minInterval = renderFrameIntervalMs({ bots: this.bots, actors: this.actors, assignment: this.assignment });
    if (now - this.lastFrame >= minInterval) { this.lastFrame = now; this.draw(now); }
    requestAnimationFrame(this.loop);
  }
  advance(actor, now) { stepActor(actor, now); }
  draw(now) {
    if (!this.layout) return; const ctx = this.ctx; const theme = readTheme(); const colors = palette(theme); const layout = this.layout; const copy = strings(this.language); ctx.clearRect(0, 0, layout.width, layout.height);
    if (!this.atlas.meta || !this.atlas.props.complete || !this.atlas.chars.complete) { ctx.fillStyle = colors.sub; ctx.font = "13px system-ui"; text(ctx, "Loading furnished Marvis office…", layout.width / 2, layout.height / 2, colors.sub, "center"); return; }
    const hasNeedsDecision = this.bots.some((bot) => Boolean(bot.needsDecision));
    const stations = [];
    const walkers = [];
    let hasTreadmillRunner = false;
    this.bots.forEach((bot, index) => {
      const desk = layout.desks[index];
      const actor = this.actors.get(bot.id);
      if (!desk || !actor) return;
      this.advance(actor, now);
      const seated = isSeatedAtDesk(actor, desk, now);
      const bounds = stationBounds(this.atlas, desk, isBoss(bot, index, this.bots));
      stations.push({ index, bot, desk, actor, bounds, seated, baseline: bounds.chairBottom });
      if (!seated) {
        const assignment = assignmentFallback(this.assignment, bot);
        const waitingStart = Boolean(actor.plan) && now < Number(actor.beganAt || 0);
        const zone = waitingStart ? actor.originZone || "desk" : assignment.zone || "desk";
        if (!isActivelyWalking(actor, now) && zone === "treadmill") hasTreadmillRunner = true;
        walkers.push({ index, bot, desk, actor, assignment, baseline: actor.y + 20 });
      }
    });
    drawArchitecture(ctx, layout, this.graph, colors, copy);
    drawDecision(ctx, this.atlas, layout, colors, theme, this.ownerMode, this.ownerImage, this.requestRedraw, hasNeedsDecision);
    drawPantry(ctx, this.atlas, layout, colors, theme, now, hasTreadmillRunner);
    drawSmoking(ctx, layout, colors, theme, now);
    drawRestroom(ctx, this.atlas, layout, colors, theme);
    drawExtra(ctx, layout, colors, theme);
    drawOfficeDecor(ctx, layout, colors, theme);
    const deskY = layout.fixtures?.decision?.deskY ?? (layout.rooms.decision.y + 106);
    this.hitboxes = [{ kind: "owner", x: layout.rooms.decision.x + layout.rooms.decision.w / 2 - 72, y: Math.round(deskY - 62), w: 144, h: 107 }];
    const pendingNamePills = [];
    for (const entry of buildOfficeRenderOrder({ stations, walkers })) {
      if (entry.kind === "station") {
        const { bot, index, desk, actor, bounds, seated } = entry;
        drawStationBase(ctx, this.atlas, desk, bot, index, theme, colors, now, this.bots);
        if (seated) drawActor(ctx, this.atlas, bot, index, actor, desk, assignmentFallback(this.assignment, bot), layout, theme, colors, now, true); drawChair(ctx, this.atlas, desk, bot, index, bounds, this.bots); drawChairIcon(ctx, desk, bot, index, bounds, this.bots);
      } else {
        const { bot, index, desk, actor, assignment } = entry;
        drawActor(ctx, this.atlas, bot, index, actor, desk, assignment, layout, theme, colors, now, false, pendingNamePills);
      }
    }
    for (const pill of resolveNamePillLayout(pendingNamePills)) {
      drawResolvedNamePill(ctx, pill, colors);
    }
    for (const station of stations) {
      if (!station.seated) continue;
      const { bot, desk } = station;
      for (const target of hitTargets(desk, { x: desk.x, y: desk.y })) this.hitboxes.push({ ...target, bot });
    }
    for (const station of stations) {
      if (station.seated) continue;
      const { bot, desk, actor } = station;
      const bubble = bot.needsDecision ? drawBubble(ctx, bot, actor, layout, bot.decisionCount) : null;
      for (const target of hitTargets(desk, actor, bubble)) this.hitboxes.push({ ...target, bot });
    }
  }
}

function assignmentFallback(assignments, bot) { return assignments?.[bot.id] || {}; }
