import { createOfficeLayout, roomSlotPoint } from "./layout.js";
import { doorwayGraph, shortestPath, travelPlan, positionAt } from "./pathfinding.js";
import { readTheme } from "./theme.js";
import { SpriteAtlas } from "./sprites.js";
import { drawOwner } from "./owner-presets.js";
import { agentIcons } from "./agent-icons.js";
import { strings } from "./i18n.js";

const ZONE_DEST = { decision: "decision_hub", coffee: "coffee", smoking: "smoking_hub", sofa: "lounge_hub", treadmill: "treadmill", washroom: "restroom_hub", nap: null, desk: null, standby: null };
const ACTOR_BOX = { w: 84, h: 96 };
const DESK_BOX = { w: 108, h: 102 };

function rr(ctx, x, y, w, h, radius = 8) { ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); }
function text(ctx, value, x, y, color, align = "left") { ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(value, x, y); }
function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
function pointIn(rect, x, y) { return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h; }

export function hitTargets(desk, actor, bubble = null) {
  const targets = [
    { kind: "desk", x: desk.x - DESK_BOX.w / 2, y: desk.y - 35, w: DESK_BOX.w, h: DESK_BOX.h },
    { kind: "actor", x: actor.x - ACTOR_BOX.w / 2, y: actor.y - 82, w: ACTOR_BOX.w, h: ACTOR_BOX.h },
  ];
  if (bubble) targets.push({ kind: "bubble", x: bubble.x, y: bubble.y, w: bubble.w, h: bubble.h });
  return targets;
}

function label(ctx, value, x, y, theme, urgent = false) {
  ctx.save(); ctx.font = "700 10px system-ui"; const width = ctx.measureText(value).width + 16;
  rr(ctx, x, y, width, 20, 7); ctx.fillStyle = urgent ? "rgba(220,38,38,.12)" : theme.card; ctx.fill(); ctx.strokeStyle = urgent ? "rgba(220,38,38,.45)" : theme.border; ctx.stroke();
  text(ctx, value, x + 8, y + 13.5, urgent ? "#b91c1c" : theme.pillText); ctx.restore();
}

function room(ctx, roomInfo, title, theme, pattern = "wood", urgent = false) {
  if (!roomInfo) return;
  ctx.save(); ctx.shadowColor = theme.shadow; ctx.shadowBlur = 9; ctx.shadowOffsetY = 3; ctx.fillStyle = theme.wall; rr(ctx, roomInfo.x, roomInfo.y, roomInfo.w, roomInfo.h, 10); ctx.fill(); ctx.shadowColor = "transparent";
  ctx.fillStyle = pattern === "tile" ? theme.muted : theme.floor; rr(ctx, roomInfo.x + 7, roomInfo.y + 7, roomInfo.w - 14, roomInfo.h - 14, 7); ctx.fill(); ctx.clip();
  ctx.strokeStyle = pattern === "tile" ? theme.border : theme.wood; ctx.globalAlpha = .3; ctx.lineWidth = 1;
  for (let cursor = pattern === "tile" ? roomInfo.x : roomInfo.y; cursor < (pattern === "tile" ? roomInfo.x + roomInfo.w : roomInfo.y + roomInfo.h); cursor += pattern === "tile" ? 22 : 14) { ctx.beginPath(); if (pattern === "tile") { ctx.moveTo(cursor, roomInfo.y); ctx.lineTo(cursor, roomInfo.y + roomInfo.h); } else { ctx.moveTo(roomInfo.x, cursor); ctx.lineTo(roomInfo.x + roomInfo.w, cursor); } ctx.stroke(); }
  ctx.restore(); label(ctx, `${urgent ? "● " : ""}${title}`, roomInfo.x + 12, roomInfo.y + 12, theme, urgent);
}

function drawDoor(ctx, x, y, orientation, theme) {
  ctx.save(); ctx.strokeStyle = theme.wood; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.beginPath();
  if (orientation === "vertical") { ctx.moveTo(x, y - 15); ctx.lineTo(x, y + 15); ctx.strokeStyle = theme.card; ctx.lineWidth = 7; ctx.stroke(); ctx.strokeStyle = theme.wood; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, y - 15); ctx.lineTo(x + 13, y); ctx.stroke(); }
  else { ctx.moveTo(x - 15, y); ctx.lineTo(x + 15, y); ctx.strokeStyle = theme.card; ctx.lineWidth = 7; ctx.stroke(); ctx.strokeStyle = theme.wood; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x - 15, y); ctx.lineTo(x, y - 13); ctx.stroke(); }
  ctx.restore();
}

function drawDoorways(ctx, graph, theme) {
  const nodes = graph.nodes; const vertical = ["door_decision", "door_lounge", "door_restroom", "door_extra"];
  for (const name of vertical) if (nodes[name]) drawDoor(ctx, nodes[name].x, nodes[name].y, "vertical", theme);
  for (const name of ["door_smoking", "door_dec_studio", "door_studio_lounge", "door_lounge_smoking", "door_lounge_restroom"]) if (nodes[name]) drawDoor(ctx, nodes[name].x, nodes[name].y, "horizontal", theme);
}

function drawClock(ctx, x, y, theme) { ctx.save(); ctx.strokeStyle = theme.fg; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.stroke(); const now = new Date(); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin((now.getHours() % 12) / 12 * Math.PI * 2) * 6, y - Math.cos((now.getHours() % 12) / 12 * Math.PI * 2) * 6); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(now.getMinutes() / 60 * Math.PI * 2) * 9, y - Math.cos(now.getMinutes() / 60 * Math.PI * 2) * 9); ctx.stroke(); ctx.restore(); }

function drawDecision(ctx, layout, theme, ownerMode, ownerImage, copy) {
  const r = layout.rooms.decision; room(ctx, r, copy.decision, theme, "wood", true); drawClock(ctx, r.x + r.w - 27, r.y + 31, theme);
  ctx.save(); ctx.fillStyle = "rgba(220,38,38,.06)"; rr(ctx, r.x + 30, r.y + 56, r.w - 60, r.h - 78, 16); ctx.fill(); ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(220,38,38,.36)"; ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = theme.wood; rr(ctx, r.x + r.w / 2 - 60, r.y + 73, 120, 46, 18); ctx.fill(); for (const side of [-1, 1]) { ctx.fillStyle = "#26303e"; rr(ctx, r.x + r.w / 2 + side * 76 - 15, r.y + 78, 30, 40, 8); ctx.fill(); }
  drawOwner(ctx, r.x + r.w / 2, r.y + 108, ownerMode, ownerImage); ctx.restore();
}

function drawTreadmill(ctx, x, y, theme) {
  ctx.save(); ctx.fillStyle = "#25303a"; rr(ctx, x - 54, y - 19, 108, 38, 9); ctx.fill(); ctx.fillStyle = "#475569"; rr(ctx, x - 42, y - 11, 84, 22, 6); ctx.fill(); ctx.strokeStyle = theme.card; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 39, y - 20); ctx.lineTo(x - 50, y - 42); ctx.moveTo(x + 39, y - 20); ctx.lineTo(x + 50, y - 42); ctx.moveTo(x - 50, y - 42); ctx.lineTo(x + 50, y - 42); ctx.stroke(); ctx.restore();
}

function drawToilet(ctx, x, y, theme) {
  ctx.save(); ctx.fillStyle = theme.card; rr(ctx, x - 23, y - 25, 46, 25, 6); ctx.fill(); ctx.strokeStyle = theme.border; ctx.stroke(); ctx.beginPath(); ctx.ellipse(x, y + 15, 23, 16, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.fillStyle = theme.muted; ctx.beginPath(); ctx.ellipse(x, y + 15, 14, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}

function drawLounge(ctx, layout, theme, copy) {
  const r = layout.rooms.lounge; room(ctx, r, copy.lounge, theme, "tile"); ctx.save();
  ctx.fillStyle = theme.wood; rr(ctx, r.x + 20, r.y + 58, 96, 30, 6); ctx.fill(); ctx.fillStyle = theme.card; ctx.fillRect(r.x + 31, r.y + 51, 10, 14); ctx.fillRect(r.x + 58, r.y + 51, 10, 14);
  ctx.fillStyle = "rgba(255,255,255,.55)"; for (let index = 0; index < 3; index += 1) { ctx.beginPath(); ctx.arc(r.x + 37 + index * 17, r.y + 43 - (index % 2) * 5, 5, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = "#64748b"; rr(ctx, r.x + r.w - 47, r.y + 42, 24, 74, 5); ctx.fill(); ctx.fillStyle = "#bae6fd"; rr(ctx, r.x + r.w - 42, r.y + 49, 14, 22, 3); ctx.fill();
  ctx.fillStyle = "#86efac"; rr(ctx, r.x + 25, r.y + r.h - 60, 80, 27, 8); ctx.fill(); ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(r.x + 130, r.y + r.h - 45, 15, 0, Math.PI * 2); ctx.fill();
  drawTreadmill(ctx, r.x + r.w - 90, r.y + r.h - 62, theme); ctx.restore();
}

function drawSmoking(ctx, layout, theme, copy) { const r = layout.rooms.smoking; room(ctx, r, copy.smoking, theme); ctx.save(); ctx.strokeStyle = theme.fg; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(r.x + r.w - 35, r.y + 54, 18, 0, Math.PI * 2); ctx.stroke(); for (let index = 0; index < 4; index += 1) { ctx.beginPath(); ctx.moveTo(r.x + r.w - 35, r.y + 54); ctx.lineTo(r.x + r.w - 35 + Math.cos(index * Math.PI / 2) * 13, r.y + 54 + Math.sin(index * Math.PI / 2) * 13); ctx.stroke(); } ctx.fillStyle = "#6b7280"; rr(ctx, r.x + 28, r.y + r.h - 47, 27, 30, 7); ctx.fill(); ctx.fillStyle = "#d97706"; ctx.beginPath(); ctx.ellipse(r.x + 84, r.y + r.h - 33, 18, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
function drawRestroom(ctx, layout, theme, copy) { const r = layout.rooms.restroom; room(ctx, r, copy.washroom, theme, "tile"); drawToilet(ctx, r.x + r.w * .56, r.y + 80, theme); }
function drawExtra(ctx, layout, theme, copy) { const r = layout.rooms.extra; if (!r) return; room(ctx, r, copy.extra, theme); ctx.save(); ctx.fillStyle = "#64748b"; rr(ctx, r.x + 28, r.y + 56, 100, 44, 12); ctx.fill(); ctx.fillStyle = theme.wood; ctx.beginPath(); ctx.ellipse(r.x + r.w - 76, r.y + 90, 40, 18, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }

function drawDesk(ctx, desk, bot, theme) {
  const chair = "#f8fafc"; ctx.save(); ctx.fillStyle = theme.shadow; ctx.beginPath(); ctx.ellipse(desk.x, desk.y + 64, 51, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = chair; rr(ctx, desk.x - 36, desk.y + 14, 72, 45, 9); ctx.fill(); ctx.strokeStyle = theme.border; ctx.stroke(); ctx.fillStyle = theme.wood; rr(ctx, desk.x - 52, desk.y - 7, 104, 24, 4); ctx.fill(); ctx.fillStyle = "#1f2937"; rr(ctx, desk.x - 22, desk.y - 31, 44, 25, 3); ctx.fill(); agentIcons.draw(ctx, bot?.engine, desk.x, desk.y + 37, 23, { color: "#334155", surface: chair }); ctx.restore();
}

function drawNamePill(ctx, bot, actor, desk, standing, theme) {
  ctx.save(); ctx.font = "650 10px system-ui"; const width = ctx.measureText(bot.name).width + 16; const x = actor.x - width / 2; const y = standing ? actor.y + 25 : desk.y + 65; rr(ctx, x, y, width, 18, 9); ctx.fillStyle = theme.card; ctx.fill(); ctx.strokeStyle = theme.border; ctx.stroke(); text(ctx, bot.name, actor.x, y + 12.5, theme.pillText, "center"); ctx.restore();
}

function drawBubble(ctx, bot, actor, layout, count, copy) {
  const textValue = count > 3 ? `${copy.needs} +${count - 1}` : `${copy.needs} · #${bot.needsYouItems?.[0]?.number || "?"}`;
  ctx.save(); ctx.font = "700 10px system-ui"; const width = Math.min(134, ctx.measureText(textValue).width + 16); const room = layout.rooms.decision; const x = clamp(actor.x - width / 2, room.x + 12, room.x + room.w - width - 12); const y = clamp(actor.y - 92, room.y + 47, room.y + room.h - 55); rr(ctx, x, y, width, 24, 9); ctx.fillStyle = "#dc2626"; ctx.fill(); text(ctx, textValue, x + width / 2, y + 16, "#fff", "center"); ctx.restore(); return { x, y, w: width, h: 24 };
}

export class OfficeRenderer {
  constructor(canvas, callbacks = {}) { this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.callbacks = callbacks; this.atlas = new SpriteAtlas(); this.layout = null; this.graph = null; this.bots = []; this.assignment = {}; this.actors = new Map(); this.hitboxes = []; this.ownerMode = "preset:marvis"; this.ownerImage = ""; this.language = "auto"; this.running = false; this.lastFrame = 0; this.sizeKey = ""; this.resizeTimer = null; this.loop = this.loop.bind(this); this.observer = new ResizeObserver(() => { clearTimeout(this.resizeTimer); this.resizeTimer = setTimeout(() => this.resize(), 60); }); this.observer.observe(canvas.parentElement); this.themeObserver = new MutationObserver(() => this.draw(performance.now())); this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] }); globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => this.draw(performance.now())); document.addEventListener("visibilitychange", () => { if (!document.hidden && !this.running) { this.running = true; requestAnimationFrame(this.loop); } }); this.bind(); }
  async ready() { await Promise.all([this.atlas.load(), agentIcons.load()]); await agentIcons.preload(["antigravity", "codex", "claude", "pi", "opencode", "cursor", "kimi", "grok", "qwen-code", "cline", "copilot", "droid"], ["#334155", "#f8fafc"]); return this; }
  bind() { const hitAt = (event) => { const rect = this.canvas.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top; return [...this.hitboxes].reverse().find((entry) => pointIn(entry, x, y)); }; this.canvas.addEventListener("click", (event) => { const hit = hitAt(event); if (hit?.kind === "owner") this.callbacks.onOwner?.(); else if (hit?.bot) this.callbacks.onBot?.(hit.bot); }); this.canvas.addEventListener("mousemove", (event) => { this.canvas.style.cursor = hitAt(event) ? "pointer" : "default"; }); }
  update({ bots = [], assignment = {}, ownerMode, ownerImage, language }) { this.bots = bots; this.assignment = assignment; this.ownerMode = ownerMode || this.ownerMode; this.ownerImage = ownerImage || ""; this.language = language || this.language; if (this.layout) this.placeActors(); this.resize(); }
  resize() { const width = Math.max(320, this.canvas.parentElement?.clientWidth || 320); const sizeKey = `${width}:${this.bots.length}`; if (sizeKey === this.sizeKey) { this.draw(performance.now()); return; } this.sizeKey = sizeKey; this.layout = createOfficeLayout(width, this.bots.length); this.graph = doorwayGraph(this.layout); const ratio = Math.min(window.devicePixelRatio || 1, 2); this.canvas.width = Math.round(width * ratio); this.canvas.height = Math.round(this.layout.height * ratio); this.canvas.style.height = `${this.layout.height}px`; this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0); this.placeActors(); this.draw(performance.now()); if (!this.running && !document.hidden) { this.running = true; requestAnimationFrame(this.loop); } }
  placeActors() {
    if (!this.layout || !this.graph) return;
    for (const [index, bot] of this.bots.entries()) {
      const desk = this.layout.desks[index]; if (!desk) continue; const assignment = this.assignment[bot.id] || {}; const target = ZONE_DEST[assignment.zone] || desk.id; const initialSlot = roomSlotPoint(this.layout, assignment.zone, assignment.slot || 0); const actor = this.actors.get(bot.id) || { x: initialSlot?.x || desk.x, y: initialSlot?.y || desk.y + 8, target, plan: null, beganAt: 0 };
      if (actor.target !== target) { const from = this.nearestNode(actor.x, actor.y) || desk.id; const path = shortestPath(this.graph, from, target); actor.plan = path ? travelPlan(path, 95) : null; actor.beganAt = performance.now() + Number(assignment.stagger || 0); actor.target = target; }
      if (!actor.plan && actor.target === desk.id) { actor.x = desk.x; actor.y = desk.y + 8; }
      if (!actor.plan && actor.target !== desk.id) { const slot = roomSlotPoint(this.layout, assignment.zone, assignment.slot || 0); if (slot) { actor.x = slot.x; actor.y = slot.y; } }
      this.actors.set(bot.id, actor);
    }
  }
  nearestNode(x, y) { let nearest = null; let distance = Infinity; for (const [name, node] of Object.entries(this.graph.nodes)) { const next = Math.hypot(node.x - x, node.y - y); if (next < distance) { nearest = name; distance = next; } } return nearest; }
  loop(now) { if (document.hidden) { this.running = false; return; } const active = this.bots.some((bot) => this.actors.get(bot.id)?.plan); if (now - this.lastFrame >= (active ? 1000 / 30 : 125)) { this.lastFrame = now; this.draw(now); } requestAnimationFrame(this.loop); }
  draw(now) {
    if (!this.layout) return; const ctx = this.ctx; const theme = readTheme(); const L = this.layout; const copy = strings(this.language); ctx.clearRect(0, 0, L.width, L.height); ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, L.width, L.height);
    drawDecision(ctx, L, theme, this.ownerMode, this.ownerImage, copy); drawLounge(ctx, L, theme, copy); drawSmoking(ctx, L, theme, copy); drawRestroom(ctx, L, theme, copy); drawExtra(ctx, L, theme, copy); room(ctx, L.rooms.office, copy.office, theme, "wood"); drawDoorways(ctx, this.graph, theme);
    this.hitboxes = [{ kind: "owner", x: L.rooms.decision.x + L.rooms.decision.w / 2 - 62, y: L.rooms.decision.y + 51, w: 124, h: 91 }];
    this.bots.forEach((bot, index) => {
      const desk = L.desks[index]; if (!desk) return; drawDesk(ctx, desk, bot, theme); const actor = this.actors.get(bot.id); if (!actor) return;
      if (actor.plan && now >= actor.beganAt) { const elapsed = now - actor.beganAt; const current = positionAt(actor.plan, elapsed); if (current) { actor.x = current.x; actor.y = current.y; } if (elapsed >= actor.plan.duration) { actor.plan = null; const assignment = this.assignment[bot.id] || {}; const slot = roomSlotPoint(L, assignment.zone, assignment.slot || 0); if (slot) { actor.x = slot.x; actor.y = slot.y; } else { actor.x = desk.x; actor.y = desk.y + 8; } } }
      const assignment = this.assignment[bot.id] || {}; const standing = actor.target !== desk.id || actor.plan; const state = bot.needsDecision ? "walk" : bot.state === "working" ? "working" : assignment.zone === "treadmill" ? "treadmill" : assignment.zone === "nap" ? "sleep" : "standby";
      const visibleActor = !actor.plan && standing ? roomSlotPoint(L, assignment.zone, assignment.slot || 0) || actor : actor;
      this.atlas.character(ctx, state, visibleActor.x, visibleActor.y + (standing ? 18 : 12), standing ? .62 : .56, now / 1000 * 7, 1);
      const bubble = bot.needsDecision ? drawBubble(ctx, bot, visibleActor, L, bot.decisionCount, copy) : null; drawNamePill(ctx, bot, visibleActor, desk, standing, theme);
      for (const target of hitTargets(desk, visibleActor, bubble)) this.hitboxes.push({ ...target, bot });
    });
  }
}
