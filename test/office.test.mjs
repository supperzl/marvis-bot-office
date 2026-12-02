import assert from "node:assert/strict";
import test from "node:test";
import { buildOfficeSnapshot, parseAskFromEvents } from "../worker/orca-data.mjs";
import { buildDecisionArgs } from "../worker/main.mjs";
import { createOfficeLayout, roomSlotPoint } from "../panel/layout.js";
import { allocateSlots, SLOT_LIMITS } from "../panel/slacking.js";
import { doorwayGraph, hitsSolidWall, intersectsRect, isOrthogonalPath, routeNodes, shortestPath, travelPlan } from "../panel/pathfinding.js";
import { resolveAgentIcon } from "../panel/agent-icons.js";
import { contrastRatio, parseCssRgb, rgbFromCss, themeFromColors } from "../panel/theme.js";
import { hitTargets } from "../panel/renderer.js";

test("snapshot parsing prioritizes Needs-you and preserves item context", () => {
  const asks = new Map([["软件开发", [{ number: 8, title: "Release", ask: { context: "Ship it", questions: [{ prompt: "Ship?", recommended: 0, options: [{ label: "Yes", detail: "" }] }] } }]]]);
  const snapshot = buildOfficeSnapshot(
    [{ id: "dev", name: "软件开发", agent: "codex", specialty: "Build" }, { id: "ops", name: "运维部署", agent: "codex", specialty: "Deploy" }],
    [{ bot: "软件开发", botHome: true, worktreeId: "home-dev", status: "working", agents: [{ state: "working", toolInput: "testing" }] }],
    asks,
    100,
  );
  assert.equal(snapshot.bots[0].name, "软件开发");
  assert.equal(snapshot.bots[0].needsDecision, true);
  assert.equal(snapshot.bots[0].needsYouItems[0].ask.questions[0].prompt, "Ship?");
  assert.equal(snapshot.summary.decisionCount, 1);
});

test("Needs-you event parser ignores answered asks", () => {
  const ask = parseAskFromEvents([
    { id: "old", kind: "commented", actor: { kind: "bot" }, data: { ask: { context: "old", questions: [] } } },
    { id: "reply", data: { requestId: "old" } },
    { id: "new", kind: "commented", actor: { kind: "bot" }, data: { ask: { context: "new", questions: [{ prompt: "Continue?", options: ["Go"] }] } } },
  ], null);
  assert.equal(ask.eventId, "new");
  assert.equal(ask.context, "new");
});

test("decision reply parameters include only the requested native item", () => {
  assert.deepEqual(buildDecisionArgs({ botName: "软件开发", itemNumber: 42, subject: "Decision", body: "Proceed" }), [
    "orchestration", "send", "--from", "plugin:marvis-bot-office", "--to", "bot:软件开发", "--item", "42", "--type", "status", "--subject", "Decision", "--body", "Proceed",
  ]);
});

test("slot pool is exclusive and priority recalls bots immediately", () => {
  const bots = Array.from({ length: 12 }, (_, index) => ({ id: `b${index}`, state: "idle", lastActivityAt: 0 }));
  bots[0].needsDecision = true; bots[1].state = "working";
  const allocation = allocateSlots(bots, { now: 31 * 60_000, idleSlackDelayMinutes: 2, enableIdleSlacking: true });
  assert.equal(allocation.b0.zone, "decision"); assert.equal(allocation.b1.zone, "desk");
  for (const [zone, limit] of Object.entries(SLOT_LIMITS)) assert.ok(Object.values(allocation).filter((entry) => entry.zone === zone).length <= limit, `${zone} exceeded`);
  assert.ok(Object.values(allocation).some((entry) => entry.zone === "nap" || entry.zone === "standby"));
});

for (const [mode, width, count] of [["wide", 1040, 9], ["narrow", 480, 7]]) {
  test(`${mode} layout routes every desk to and from decision, coffee, treadmill, smoking, and restroom through open doorways`, () => {
    const layout = createOfficeLayout(width, count); const graph = doorwayGraph(layout); const targets = ["decision_hub", "coffee", "treadmill", "smoking_hub", "restroom_hub"];
    assert.equal(layout.mode, mode); assert.equal(layout.desks.length, count);
    for (const desk of layout.desks) for (const target of targets) for (const [from, to] of [[desk.id, target], [target, desk.id]]) {
      const route = shortestPath(graph, from, to);
      assert.ok(route, `${from} -> ${to} missing`); assert.ok(isOrthogonalPath(route), `${from} -> ${to} is not orthogonal`); assert.equal(hitsSolidWall(graph, route), false, `${from} -> ${to} hits a solid wall`);
    }
  });
}

test("wide desk to smoking uses lounge and smoking door chain, never restroom", () => {
  const layout = createOfficeLayout(1040, 8); const graph = doorwayGraph(layout); const route = shortestPath(graph, layout.desks[0].id, "smoking_hub"); const names = routeNodes(graph, route);
  assert.ok(names.includes("hall_mid")); assert.ok(names.includes("door_lounge")); assert.ok(names.includes("lounge_hub")); assert.ok(names.includes("door_smoking"));
  assert.ok(!names.includes("door_restroom")); assert.equal(intersectsRect(route, layout.rooms.restroom), false);
});

test("walking plan holds 95 px/s with a seven FPS sprite cadence and tiny-turn floor", () => {
  const plan = travelPlan([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 4 }], 95);
  assert.equal(plan.speed, 95); assert.equal(plan.fps, 7); assert.equal(plan.segments[0].duration, Math.round(100 / 95 * 1000)); assert.equal(plan.segments[1].duration, 180);
});

test("official bundled model icon aliases never fall back", () => {
  for (const [alias, id] of [["agy", "antigravity"], ["antigravity", "antigravity"], ["codex", "codex"], ["claude", "claude"], ["pi", "pi"]]) {
    const icon = resolveAgentIcon(alias);
    assert.equal(icon.id, id); assert.equal(icon.official, true); assert.equal(icon.fallback, false);
  }
});

test("theme parser rejects blank values and keeps light cards readable", () => {
  const fallback = [246, 247, 249];
  assert.deepEqual(rgbFromCss("", fallback), fallback);
  assert.deepEqual(rgbFromCss("not-a-color", fallback), fallback);
  assert.deepEqual(parseCssRgb("hsl(36 80% 75%)"), [242, 201, 140]);
  assert.equal(parseCssRgb("oklch(0.7 0.1 40)").length, 3);
  const theme = themeFromColors({ bg: [246, 247, 249], card: [255, 255, 255], fg: [255, 255, 255] });
  assert.ok(contrastRatio(theme.fgRgb, theme.cardRgb) >= 4.5);
  assert.equal(theme.dark, false);
  assert.equal(themeFromColors({ bg: [246, 247, 249], forceDark: true }).dark, true);
});

test("responsive layout keeps all rooms in bounds and only uses three desks with space", () => {
  for (const width of [640, 651, 700, 1000]) {
    const layout = createOfficeLayout(width, 7);
    for (const room of Object.values(layout.rooms)) if (room) assert.ok(room.x + room.w <= width, `${width}px room overflow`);
    assert.ok(layout.rooms.office.x + layout.rooms.office.w <= width, `${width}px office overflow`);
  }
  assert.equal(createOfficeLayout(651, 7).mode, "narrow");
  assert.equal(createOfficeLayout(700, 7).deskColumns, 2);
  assert.equal(createOfficeLayout(1000, 7).deskColumns, 3);
});

test("room slots fan out coffee smoking sofa and decision queues", () => {
  const layout = createOfficeLayout(1000, 8);
  for (const zone of ["coffee", "smoking", "sofa", "decision"]) {
    const first = roomSlotPoint(layout, zone, 0); const second = roomSlotPoint(layout, zone, 1);
    assert.notDeepEqual(first, second, `${zone} must have independent slots`);
  }
  assert.equal(roomSlotPoint(layout, "treadmill", 0).x, roomSlotPoint(layout, "treadmill", 5).x);
});

test("desk and actor hit targets stay compact and separate", () => {
  const targets = hitTargets({ x: 220, y: 180 }, { x: 420, y: 250 }, { x: 385, y: 140, w: 70, h: 24 });
  assert.deepEqual(targets.map((target) => [target.kind, target.w, target.h]), [["desk", 108, 102], ["actor", 84, 96], ["bubble", 70, 24]]);
  assert.ok(targets[0].x + targets[0].w < targets[1].x, "walking actor must not inherit a tall desk hitbox");
});
