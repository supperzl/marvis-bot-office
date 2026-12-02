import { createOfficeLayout } from "./layout.js";
import { doorwayGraph, shortestPath, travelPlan, positionAt } from "./pathfinding.js";
import { readTheme } from "./theme.js";
import { SpriteAtlas } from "./sprites.js";
import { drawOwner } from "./owner-presets.js";
import { agentIcons } from "./agent-icons.js";

const SCARVES = ["#e51400", "#00a8bd", "#ffbf00", "#6d28d9", "#4e9f5c", "#df5a93", "#f97316", "#0891b2"];
const ZONE_DEST = { decision: "decision_hub", coffee: "coffee", smoking: "smoking_hub", sofa: "lounge_hub", treadmill: "treadmill", washroom: "restroom_hub", nap: null, desk: null, standby: null };

function rr(ctx, x, y, w, h, radius = 8) { ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); }
function label(ctx, text, x, y, theme, urgent = false) { ctx.save(); ctx.font = "700 10px system-ui"; const w = ctx.measureText(text).width + 15; rr(ctx, x, y, w, 20, 7); ctx.fillStyle = urgent ? "rgba(220,38,38,.13)" : theme.card; ctx.fill(); ctx.strokeStyle = urgent ? "rgba(220,38,38,.38)" : theme.border; ctx.stroke(); ctx.fillStyle = urgent ? "#dc2626" : theme.fg; ctx.fillText(text, x + 8, y + 13); ctx.restore(); }
function room(ctx, roomInfo, title, theme, pattern = "wood", urgent = false) {
  if (!roomInfo) return;
  ctx.save(); ctx.shadowColor = theme.shadow; ctx.shadowBlur = 9; ctx.shadowOffsetY = 3; ctx.fillStyle = theme.wall; rr(ctx, roomInfo.x, roomInfo.y, roomInfo.w, roomInfo.h, 10); ctx.fill(); ctx.shadowColor = "transparent";
  ctx.fillStyle = pattern === "tile" ? theme.muted : theme.floor; rr(ctx, roomInfo.x + 7, roomInfo.y + 7, roomInfo.w - 14, roomInfo.h - 14, 7); ctx.fill();
  ctx.clip(); ctx.strokeStyle = pattern === "tile" ? theme.border : theme.wood; ctx.globalAlpha = .32; ctx.lineWidth = 1;
  for (let cursor = pattern === "tile" ? roomInfo.x : roomInfo.y; cursor < (pattern === "tile" ? roomInfo.x + roomInfo.w : roomInfo.y + roomInfo.h); cursor += pattern === "tile" ? 22 : 14) {
    ctx.beginPath(); if (pattern === "tile") { ctx.moveTo(cursor, roomInfo.y); ctx.lineTo(cursor, roomInfo.y + roomInfo.h); } else { ctx.moveTo(roomInfo.x, cursor); ctx.lineTo(roomInfo.x + roomInfo.w, cursor); } ctx.stroke();
  }
  ctx.restore(); label(ctx, `${urgent ? "● " : ""}${title}`, roomInfo.x + 12, roomInfo.y + 12, theme, urgent);
}

function drawClock(ctx, x, y, theme, now) { ctx.save(); ctx.strokeStyle = theme.fg; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.stroke(); const date = new Date(); const min = date.getMinutes(); const hour = date.getHours() % 12; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(hour / 12 * Math.PI * 2) * 6, y - Math.cos(hour / 12 * Math.PI * 2) * 6); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(min / 60 * Math.PI * 2) * 9, y - Math.cos(min / 60 * Math.PI * 2) * 9); ctx.stroke(); ctx.restore(); }
function drawDecision(ctx, layout, theme, ownerMode, ownerImage) {
  const r = layout.rooms.decision; room(ctx, r, "Decision briefing", theme, "wood", true); drawClock(ctx, r.x + r.w - 27, r.y + 31, theme);
  ctx.save(); ctx.fillStyle = "rgba(220,38,38,.07)"; rr(ctx, r.x + 30, r.y + 56, r.w - 60, r.h - 78, 16); ctx.fill(); ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(220,38,38,.42)"; ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = theme.wood; rr(ctx, r.x + r.w / 2 - 60, r.y + 73, 120, 46, 18); ctx.fill();
  for (let side = -1; side <= 1; side += 2) { ctx.fillStyle = "#26303e"; rr(ctx, r.x + r.w / 2 + side * 76 - 15, r.y + 78, 30, 40, 8); ctx.fill(); }
  drawOwner(ctx, r.x + r.w / 2, r.y + 108, ownerMode, ownerImage); ctx.restore();
}
function drawLounge(ctx, layout, theme, atlas) {
  const r = layout.rooms.lounge; room(ctx, r, "Coffee · gym · lounge", theme, "tile");
  ctx.save(); ctx.fillStyle = theme.wood; rr(ctx, r.x + 20, r.y + 56, 88, 30, 6); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillRect(r.x + 29, r.y + 50, 11, 14); ctx.fillRect(r.x + 56, r.y + 50, 11, 14);
  ctx.fillStyle = "rgba(255,255,255,.6)"; for (let n = 0; n < 3; n += 1) { ctx.beginPath(); ctx.arc(r.x + 36 + n * 17, r.y + 42 - (n % 2) * 5, 5, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = "#7f8c8d"; rr(ctx, r.x + r.w - 52, r.y + 40, 28, 76, 5); ctx.fill(); ctx.fillStyle = "#bfdbfe"; ctx.fillRect(r.x + r.w - 47, r.y + 47, 18, 24); ctx.fill();
  ctx.fillStyle = "#86efac"; rr(ctx, r.x + 25, r.y + r.h - 60, 76, 27, 8); ctx.fill(); ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(r.x + 128, r.y + r.h - 45, 15, 0, Math.PI * 2); ctx.fill();
  atlas.prop(ctx, "treadmill", r.x + r.w - 176, r.y + r.h - 137, .58); ctx.restore();
}
function drawSmoking(ctx, layout, theme) {
  const r = layout.rooms.smoking; room(ctx, r, "Smoking", theme, "wood"); ctx.save(); ctx.strokeStyle = theme.fg; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(r.x + r.w - 35, r.y + 54, 18, 0, Math.PI * 2); ctx.stroke(); for (let index = 0; index < 4; index += 1) { ctx.beginPath(); ctx.moveTo(r.x + r.w - 35, r.y + 54); ctx.lineTo(r.x + r.w - 35 + Math.cos(index * Math.PI / 2) * 13, r.y + 54 + Math.sin(index * Math.PI / 2) * 13); ctx.stroke(); }
  ctx.fillStyle = "#6b7280"; rr(ctx, r.x + 28, r.y + r.h - 47, 27, 30, 7); ctx.fill(); ctx.fillStyle = "#d97706"; ctx.beginPath(); ctx.ellipse(r.x + 84, r.y + r.h - 33, 18, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}
function drawRestroom(ctx, layout, theme, atlas) { const r = layout.rooms.restroom; room(ctx, r, "Washroom", theme, "tile"); atlas.prop(ctx, "toilet", r.x + 12, r.y + 35, .36); }
function drawExtra(ctx, layout, theme) { const r = layout.rooms.extra; if (!r) return; room(ctx, r, "Meeting · nap", theme); ctx.save(); ctx.fillStyle = "#64748b"; rr(ctx, r.x + 28, r.y + 56, 100, 44, 12); ctx.fill(); ctx.fillStyle = theme.wood; ctx.beginPath(); ctx.ellipse(r.x + r.w - 76, r.y + 90, 40, 18, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
function drawDesk(ctx, desk, bot, theme) {
  const owner = Boolean(bot?.isOwner); const chair = owner ? "#1f2937" : "#f8fafc"; const iconColor = owner ? "#f8fafc" : "#334155";
  ctx.save(); ctx.fillStyle = theme.shadow; ctx.beginPath(); ctx.ellipse(desk.x, desk.y + 64, 51, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = chair; rr(ctx, desk.x - 36, desk.y + 14, 72, 45, 9); ctx.fill(); ctx.strokeStyle = owner ? "#111827" : theme.border; ctx.stroke(); ctx.fillStyle = theme.wood; rr(ctx, desk.x - 52, desk.y - 7, 104, 24, 4); ctx.fill(); ctx.fillStyle = "#1f2937"; rr(ctx, desk.x - 22, desk.y - 31, 44, 25, 3); ctx.fill(); agentIcons.draw(ctx, bot?.engine, desk.x, desk.y + 39, 17, { color: iconColor, surface: chair }); ctx.restore();
}
function drawBubble(ctx, bot, actor, theme, count) { const text = count > 3 ? `Needs you +${count - 1}` : `Needs you · #${bot.needsYouItems?.[0]?.number || "?"}`; ctx.save(); ctx.font = "700 10px system-ui"; const width = Math.min(132, ctx.measureText(text).width + 16); const x = actor.x - width / 2; const y = actor.y - 91; rr(ctx, x, y, width, 24, 9); ctx.fillStyle = "#dc2626"; ctx.fill(); ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(text, actor.x, y + 16); ctx.restore(); }

export class OfficeRenderer {
  constructor(canvas, callbacks = {}) { this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.callbacks = callbacks; this.atlas = new SpriteAtlas(); this.layout = null; this.graph = null; this.bots = []; this.assignment = {}; this.actors = new Map(); this.hitboxes = []; this.ownerMode = "preset:marvis"; this.ownerImage = ""; this.running = false; this.lastFrame = 0; this.sizeKey = ""; this.resizeTimer = null; this.loop = this.loop.bind(this); this.observer = new ResizeObserver(() => { clearTimeout(this.resizeTimer); this.resizeTimer = setTimeout(() => this.resize(), 60); }); this.observer.observe(canvas.parentElement); document.addEventListener("visibilitychange", () => { if (!document.hidden && !this.running) { this.running = true; requestAnimationFrame(this.loop); } }); this.bind(); }
  async ready() { await Promise.all([this.atlas.load(), agentIcons.load()]); await agentIcons.preload(["antigravity", "codex", "claude", "pi", "opencode", "cursor", "kimi", "grok", "qwen-code", "cline", "copilot", "droid"]); return this; }
  bind() { this.canvas.addEventListener("click", (event) => { const rect = this.canvas.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top; const hit = [...this.hitboxes].reverse().find((entry) => x >= entry.x && x <= entry.x + entry.w && y >= entry.y && y <= entry.y + entry.h); if (hit?.kind === "owner") this.callbacks.onOwner?.(); else if (hit?.bot) this.callbacks.onBot?.(hit.bot); }); this.canvas.addEventListener("mousemove", (event) => { const rect = this.canvas.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top; this.canvas.style.cursor = this.hitboxes.some((entry) => x >= entry.x && x <= entry.x + entry.w && y >= entry.y && y <= entry.y + entry.h) ? "pointer" : "default"; }); }
  update({ bots = [], assignment = {}, ownerMode, ownerImage }) { this.bots = bots; this.assignment = assignment; this.ownerMode = ownerMode || this.ownerMode; this.ownerImage = ownerImage || ""; this.resize(); }
  resize() { const width = Math.max(320, this.canvas.parentElement?.clientWidth || 320); const sizeKey = `${width}:${this.bots.length}`; if (sizeKey === this.sizeKey) return; this.sizeKey = sizeKey; this.layout = createOfficeLayout(width, this.bots.length); this.graph = doorwayGraph(this.layout); const ratio = Math.min(window.devicePixelRatio || 1, 2); this.canvas.width = Math.round(width * ratio); this.canvas.height = Math.round(this.layout.height * ratio); this.canvas.style.height = `${this.layout.height}px`; this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0); this.placeActors(); this.draw(performance.now()); if (!this.running && !document.hidden) { this.running = true; requestAnimationFrame(this.loop); } }
  placeActors() { if (!this.layout || !this.graph) return; for (const [index, bot] of this.bots.entries()) { const desk = this.layout.desks[index]; if (!desk) continue; const target = ZONE_DEST[this.assignment[bot.id]?.zone] || desk.id; const desired = this.graph.nodes[target] || this.graph.nodes[desk.id]; const actor = this.actors.get(bot.id) || { x: desk.x, y: desk.y + 8, target: desk.id, plan: null, beganAt: 0 }; if (actor.target !== target) { const from = this.nearestNode(actor.x, actor.y) || desk.id; const path = shortestPath(this.graph, from, target); actor.plan = path ? travelPlan(path, 95) : null; actor.beganAt = performance.now() + Number(this.assignment[bot.id]?.stagger || 0); actor.target = target; }
      if (!actor.plan && actor.target === desk.id) { actor.x = desired.x; actor.y = desired.y; }
      this.actors.set(bot.id, actor); }
  }
  nearestNode(x, y) { let nearest = null; let distance = Infinity; for (const [name, node] of Object.entries(this.graph.nodes)) { const next = Math.hypot(node.x - x, node.y - y); if (next < distance) { nearest = name; distance = next; } } return nearest; }
  loop(now) { if (document.hidden) { this.running = false; return; } const active = this.bots.some((bot) => this.actors.get(bot.id)?.plan); if (now - this.lastFrame >= (active ? 1000 / 30 : 125)) { this.lastFrame = now; this.draw(now); } requestAnimationFrame(this.loop); }
  draw(now) { const ctx = this.ctx; const theme = readTheme(); const L = this.layout; ctx.clearRect(0, 0, L.width, L.height); ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, L.width, L.height); drawDecision(ctx, L, theme, this.ownerMode, this.ownerImage); drawLounge(ctx, L, theme, this.atlas); drawSmoking(ctx, L, theme); drawRestroom(ctx, L, theme, this.atlas); drawExtra(ctx, L, theme); room(ctx, L.rooms.office, "Open office", theme, "wood"); this.hitboxes = [{ kind: "owner", x: L.rooms.decision.x + L.rooms.decision.w / 2 - 62, y: L.rooms.decision.y + 51, w: 124, h: 91 }];
    this.bots.forEach((bot, index) => { const desk = L.desks[index]; if (!desk) return; drawDesk(ctx, desk, { ...bot, isOwner: index === 0 }, theme); const actor = this.actors.get(bot.id); if (!actor) return; if (actor.plan && now >= actor.beganAt) { const elapsed = now - actor.beganAt; const current = positionAt(actor.plan, elapsed); if (current) { actor.x = current.x; actor.y = current.y; } if (elapsed >= actor.plan.duration) { actor.plan = null; const final = actor.target && this.graph.nodes[actor.target]; if (final) { actor.x = final.x; actor.y = final.y; } } }
      const standing = actor.target !== desk.id || actor.plan; const state = bot.needsDecision ? "walk" : bot.state === "working" ? "working" : this.assignment[bot.id]?.zone === "treadmill" ? "treadmill" : this.assignment[bot.id]?.zone === "nap" ? "sleep" : "standby"; this.atlas.character(ctx, state, actor.x, actor.y + (standing ? 18 : 12), standing ? .62 : .56, now / 1000 * 7, SCARVES[index % SCARVES.length]);
      if (bot.needsDecision) drawBubble(ctx, bot, actor, theme, bot.decisionCount); ctx.save(); ctx.font = "650 10px system-ui"; const nameW = ctx.measureText(bot.name).width + 16; rr(ctx, actor.x - nameW / 2, actor.y + 22, nameW, 18, 9); ctx.fillStyle = theme.card; ctx.fill(); ctx.strokeStyle = theme.border; ctx.stroke(); ctx.fillStyle = theme.fg; ctx.textAlign = "center"; ctx.fillText(bot.name, actor.x, actor.y + 35); ctx.restore(); this.hitboxes.push({ bot, x: Math.min(desk.x - 58, actor.x - 60), y: Math.min(desk.y - 42, actor.y - 105), w: 120, h: Math.max(128, desk.y + 75 - Math.min(desk.y - 42, actor.y - 105)) }); });
  }
}
