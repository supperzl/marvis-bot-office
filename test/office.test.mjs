import assert from "node:assert/strict";
import test from "node:test";
import {
  BOT_LIST_RETRY_DELAY_MS,
  BOT_LIST_TIMEOUT_MS,
  buildOfficeSnapshot,
  collectOfficeSnapshot,
  fetchBotList,
  parseAskFromEvents,
  resolveBotLastActivityAt,
} from "../worker/orca-data.mjs";
import { buildDecisionArgs, createOwnerStore, mergeRefreshSnapshot, OWNER_STORAGE_KEY } from "../worker/main.mjs";
import {
  BUILDING_SHELL_CONFIG,
  createOfficeLayout,
  DESK_GRID_CONFIG,
  deskStationMetrics,
  EXTRA_ROOM_MIN_BUILDING_H,
  LEFT_ROOM_MINS,
  roomSlotPoint,
  STATION_METRICS,
} from "../panel/layout.js";
import {
  activityAgeMs,
  activityTimestamp,
  allocateSlots,
  assignmentsChanged,
  createSlotExpiryController,
  priorityFor,
  shouldReallocateSlots,
  SLOT_LIMITS,
  SLOT_RECHECK_INTERVAL_MS,
  ZONE_DWELL_MINUTES,
} from "../panel/slacking.js";
import {
  compactPath,
  doorwayGraph,
  easeInOutQuad,
  facingForDelta,
  hitsSolidWall,
  intersectsRect,
  isOrthogonalPath,
  isSegmentBlocked,
  MIN_SEGMENT_DURATION_MS,
  MIN_SEGMENT_LENGTH,
  nearestReachableNode,
  positionAt,
  routeNodes,
  routeToPoint,
  shortestPath,
  travelPlan,
  WALK_FPS,
  WALK_SPEED,
  WALK_SPEED_MAX,
  WALK_SPEED_MIN,
  WALK_VERTICAL_FPS,
  walkDirectionFor,
  WALKER_FOOT_BOUNDS,
} from "../panel/pathfinding.js";
import { resolveAgentIcon } from "../panel/agent-icons.js";
import { contrastRatio, parseCssRgb, readThemeFromCss, rgbFromCss, subscribeThemeChanges, themeFromColors } from "../panel/theme.js";
import { readFileSync } from "node:fs";
import {
  actorPhaseFor,
  actorScaleFor,
  ANIMATION_FPS,
  ARCHITECTURE_RENDER_CONFIG,
  assignBotStations,
  buildOfficeRenderOrder,
  CHAIR_ICON_FACTORS,
  chairIconPosition,
  coffeeMotionAt,
  DECISION_BOB,
  decisionWaitFacing,
  DEFAULT_SCARVES,
  DESK_SEAT_RENDER,
  deskWalkTarget,
  destinationFacing,
  HALF_BODY_DESK_STATES,
  hitTargets,
  isActivelyWalking,
  isBoss,
  isSeatedAtDesk,
  NAME_PILL_GAP_X,
  NAME_PILL_GAP_Y,
  NAME_PILL_HEIGHT,
  NAME_PILL_MARGIN,
  NONSEATED_OVERLAY_RENDER_PLAN,
  nonseatedPillBounds,
  OCCUPIED_STATION_RENDER_PLAN,
  orderBotsStably,
  RENDER_LOOP_CADENCE,
  RENDER_PROP_PLAN,
  renderFrameIntervalMs,
  REQUIRED_PROP_KEYS,
  resolveActorPose,
  resolveNamePillLayout,
  scarfFor,
  smokingMotionAt,
  sofaMotionAt,
  standingNamePillY,
  stationBounds,
  stepActor,
  treadmillBeltRect,
  washroomMotionAt,
} from "../panel/renderer.js";
import {
  applyOptimisticOwnerUpdate,
  applyPanelSnapshot,
  panelEmptyState,
  reconcileOwnerFromSnapshot,
  reconcileOwnerResponse,
} from "../panel/snapshot-policy.js";
import { isScarfTintPixel, SpriteAtlas, tintedSheetKey, tintRgbaBuffer } from "../panel/sprites.js";
import {
  clearOwnerImageCache,
  DEFAULT_OWNER_MODE,
  drawOwner,
  fitAvatarDimensions,
  getCachedOwnerImage,
  OWNER_PRESET_LABELS,
  OWNER_PRESETS,
  ownerPresetsForLocale,
} from "../panel/owner-presets.js";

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

test("walking plan uses calm 55-65 px/s speed, 21 FPS horizontal / 12 FPS vertical cadence, 60fps loop cadence, and faster treadmill cycle rate", () => {
  assert.ok(WALK_SPEED >= 55 && WALK_SPEED <= 65, `expected WALK_SPEED in 55..65, got ${WALK_SPEED}`);
  assert.equal(WALK_SPEED, 55);
  assert.ok(WALK_FPS >= 18 && WALK_FPS <= 21, `expected WALK_FPS in 18..21, got ${WALK_FPS}`);
  assert.equal(WALK_FPS, 21);
  assert.equal(WALK_VERTICAL_FPS, 12);
  assert.equal(ANIMATION_FPS.walk_up, 12);
  assert.equal(ANIMATION_FPS.walk_down, 12);
  assert.ok(ANIMATION_FPS.treadmill >= 9 && ANIMATION_FPS.treadmill <= 10, `expected treadmill FPS in 9..10, got ${ANIMATION_FPS.treadmill}`);
  assert.ok(ANIMATION_FPS.treadmill / 6 > WALK_FPS / 21, "treadmill should cycle visibly faster than calm upright walking");
  assert.ok(RENDER_LOOP_CADENCE.activeFps >= 60);
  assert.equal(RENDER_LOOP_CADENCE.idleMs, 125);

  const plan = travelPlan([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 4 }]);
  assert.equal(plan.speed, 55);
  assert.equal(plan.fps, WALK_FPS);
  assert.equal(plan.verticalFps, WALK_VERTICAL_FPS);
  assert.equal(plan.easing, "quadraticInOut");
  assert.equal(plan.segments[0].duration, Math.round(100 / 55 * 1000));
  assert.equal(plan.segments[1].duration, Math.max(MIN_SEGMENT_DURATION_MS, Math.round(4 / 55 * 1000)));

  assert.equal(travelPlan([{ x: 0, y: 0 }, { x: 100, y: 0 }], 10).speed, WALK_SPEED_MIN);
  assert.equal(travelPlan([{ x: 0, y: 0 }, { x: 100, y: 0 }], 999).speed, WALK_SPEED_MAX);

  const walkPose = resolveActorPose({
    actor: { plan, beganAt: 1000, facing: -1 },
    zone: "decision",
    walking: true,
    now: 2000,
  });
  const treadmillPose = resolveActorPose({ zone: "treadmill", now: 2000 });
  assert.equal(walkPose.state, "walk");
  assert.equal(walkPose.frame, WALK_FPS);
  assert.equal(walkPose.facing, -1);
  assert.equal(treadmillPose.state, "treadmill");
  assert.equal(treadmillPose.frame, 2 * ANIMATION_FPS.treadmill);
});

test("directional facing flips right, unflipped left, and holds steady on vertical segments", () => {
  assert.equal(facingForDelta(5, 1), -1);
  assert.equal(facingForDelta(-5, -1), 1);
  assert.equal(facingForDelta(0.4, -1), -1);
  assert.equal(facingForDelta(-0.4, 1), 1);

  const plan = travelPlan([
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 80, y: 60 },
    { x: 10, y: 60 },
    { x: 10, y: 10 },
  ]);
  const [segRight, segDown, segLeft, segUp] = plan.segments;
  const pRight = positionAt(plan, segRight.midTime);
  assert.ok(pRight.dx > 0.5);
  assert.deepEqual(pRight.dir, { x: 1, y: 0 });

  const actor = { x: 0, y: 0, facing: 1, target: "dest", zone: "coffee", plan, beganAt: 100 };
  stepActor(actor, 100 + segRight.midTime);
  assert.equal(actor.facing, -1);

  const tDown = 100 + segDown.midTime;
  assert.equal(positionAt(plan, tDown - 100).dx, 0);
  stepActor(actor, tDown);
  assert.equal(actor.facing, -1);

  const tLeft = 100 + segLeft.midTime;
  assert.ok(positionAt(plan, tLeft - 100).dx < -0.5);
  stepActor(actor, tLeft);
  assert.equal(actor.facing, 1);

  const tUp = 100 + segUp.midTime;
  assert.equal(positionAt(plan, tUp - 100).dx, 0);
  stepActor(actor, tUp);
  assert.equal(actor.facing, 1);
});

test("decision arrival stands on walk_0 without running in place and routes continuously from hub to slot", () => {
  const layout = createOfficeLayout(1040, 6);
  const graph = doorwayGraph(layout);
  const desk = layout.desks[0];
  const ownerCenterX = layout.rooms.decision.x + layout.rooms.decision.w / 2;

  for (const [mode, width, count] of [["wide", 1040, 6], ["narrow", 480, 6]]) {
    const modeLayout = createOfficeLayout(width, count);
    const modeGraph = doorwayGraph(modeLayout);
    const modeDesk = modeLayout.desks[0];
    for (const [zone, node] of [["decision", "decision_hub"], ["coffee", "coffee"], ["sofa", "lounge_hub"], ["smoking", "smoking_hub"]]) {
      const slot = roomSlotPoint(modeLayout, zone, 0);
      const toSlot = routeToPoint(modeGraph, modeDesk.seatEntry, modeDesk.id, node, slot);
      assert.ok(toSlot, `${mode} desk -> ${zone} slot missing`);
      assert.ok(isOrthogonalPath(toSlot), `${mode} desk -> ${zone} slot not orthogonal`);
      assert.equal(hitsSolidWall(modeGraph, toSlot), false, `${mode} desk -> ${zone} slot hits solid wall`);
      assert.equal(intersectsRect(toSlot, modeLayout.rooms.restroom), false, `${mode} desk -> ${zone} slot crosses restroom`);
      assert.deepEqual(toSlot.at(-1), { x: Math.round(slot.x), y: Math.round(slot.y) });

      const backDesk = routeToPoint(modeGraph, slot, node, modeDesk.id, modeDesk.seatEntry);
      assert.ok(backDesk, `${mode} ${zone} slot -> desk missing`);
      assert.ok(isOrthogonalPath(backDesk), `${mode} ${zone} slot -> desk not orthogonal`);
      assert.equal(hitsSolidWall(modeGraph, backDesk), false, `${mode} ${zone} slot -> desk hits solid wall`);
      assert.deepEqual(backDesk.at(-1), { x: modeDesk.seatEntry.x, y: modeDesk.seatEntry.y });
    }
  }

  const slot = roomSlotPoint(layout, "decision", 0);
  const path = routeToPoint(graph, desk.seatEntry, desk.id, "decision_hub", slot);
  const plan = travelPlan(path, WALK_SPEED);
  const actor = {
    x: desk.seatEntry.x,
    y: desk.seatEntry.y,
    facing: 1,
    target: "decision_hub",
    zone: "decision",
    originTarget: desk.id,
    originZone: "desk",
    plan,
    beganAt: 1000,
  };

  assert.equal(isActivelyWalking(actor, 500), false);
  assert.equal(isSeatedAtDesk(actor, desk, 500), true);

  assert.equal(isActivelyWalking(actor, 1500), true);
  stepActor(actor, 1500);
  assert.ok(actor.plan);

  stepActor(actor, 1000 + plan.duration);
  assert.equal(actor.plan, null);
  assert.equal(isActivelyWalking(actor, 1000 + plan.duration), false);
  assert.deepEqual({ x: actor.x, y: actor.y }, { x: Math.round(slot.x), y: Math.round(slot.y) });

  const poses = [0, 500, 1400, 5000].map((t) => resolveActorPose({
    bot: { needsDecision: true, state: "blocked" },
    actor,
    zone: "decision",
    seated: false,
    walking: false,
    now: t,
    ownerCenterX,
  }));
  for (const pose of poses) {
    assert.equal(pose.state, "walk");
    assert.equal(pose.frame, 0);
    assert.ok(Math.abs(pose.bobY) <= DECISION_BOB.amplitude);
    assert.equal(pose.facing, -1);
  }
  assert.equal(decisionWaitFacing(ownerCenterX + 50, ownerCenterX), 1);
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

test("wide 6-bot desk grid fills useful office height evenly and graph desk nodes match desk coordinates", () => {
  for (const options of [{}, { availableHeight: 820 }]) {
    const layout = createOfficeLayout(1040, 6, options);
    const graph = doorwayGraph(layout);
    const office = layout.rooms.office;
    const leftBottom = layout.rooms.restroom.y + layout.rooms.restroom.h - layout.rooms.decision.y;
    assert.equal(layout.deskColumns, 2);
    assert.equal(layout.desks.length, 6);
    assert.equal(office.h, leftBottom);

    const rowYs = [0, 1, 2].map((row) => layout.desks[row * 2].y);
    const gap01 = rowYs[1] - rowYs[0];
    const gap12 = rowYs[2] - rowYs[1];
    assert.ok(Math.abs(gap01 - gap12) < 1e-6, `unequal row gaps: ${gap01} vs ${gap12}`);
    assert.ok(gap01 >= DESK_GRID_CONFIG.minCellHeight && gap01 <= DESK_GRID_CONFIG.maxCellHeight);

    const innerH = office.h - DESK_GRID_CONFIG.topPadding - DESK_GRID_CONFIG.bottomPadding;
    const span = rowYs[2] - rowYs[0];
    assert.ok(span / office.h >= 0.55, `span ${span} too small for office height ${office.h}`);
    assert.ok(span / innerH >= 0.6, `span ${span} too small for inner height ${innerH}`);

    for (const desk of layout.desks) {
      assert.deepEqual(graph.nodes[desk.id], desk.seatEntry);
      assert.deepEqual(graph.nodes[`${desk.id}:front`], { x: Math.round(desk.front.x), y: Math.round(desk.front.y) });
      assert.deepEqual(graph.nodes[`${desk.id}:side`], { x: Math.round(desk.side.x), y: Math.round(desk.side.y) });
    }
  }

  const narrow = createOfficeLayout(480, 6);
  const narrowGraph = doorwayGraph(narrow);
  for (const desk of narrow.desks) {
    assert.deepEqual(narrowGraph.nodes[desk.id], desk.seatEntry);
  }

  const crowded = createOfficeLayout(1040, 16);
  assert.equal(crowded.deskColumns, 3);
  assert.ok(crowded.rooms.office.h > 900);
  assert.ok(crowded.desks[3].y - crowded.desks[0].y >= DESK_GRID_CONFIG.minCellHeight);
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

test("live furnished renderer routes required atlas props through the production draw path", () => {
  const required = ["desk", "desk_boss", "chair", "chair_boss", "water_bar", "treadmill", "toilet", "screen", "screen_on", "shadow", "shadow_boss"];
  assert.deepEqual([...REQUIRED_PROP_KEYS].sort(), [...new Set(Object.values(RENDER_PROP_PLAN).flat())].sort());
  for (const key of required) assert.ok(REQUIRED_PROP_KEYS.includes(key), `${key} missing from live render plan`);
  const renderer = readFileSync(new URL("../panel/renderer.js", import.meta.url), "utf8");
  assert.match(renderer, /drawProp\(ctx, atlas, "water_bar"/);
  assert.match(renderer, /drawProp\(ctx, atlas, "treadmill"/);
  assert.match(renderer, /drawProp\(ctx, atlas, "toilet"/);
  assert.match(renderer, /const deskKey = boss \? "desk_boss" : "desk"/);
  assert.match(renderer, /const key = boss \? "chair_boss" : "chair"/);
  assert.match(renderer, /const shadowKey = boss \? "shadow_boss" : "shadow"/);
});

test("occupied stations render character before chair and icon", () => {
  assert.deepEqual(OCCUPIED_STATION_RENDER_PLAN, ["shadow", "desk", "screen", "character", "chair", "agentIcon"]);
  assert.ok(OCCUPIED_STATION_RENDER_PLAN.indexOf("character") < OCCUPIED_STATION_RENDER_PLAN.indexOf("chair"));
  assert.ok(OCCUPIED_STATION_RENDER_PLAN.indexOf("chair") < OCCUPIED_STATION_RENDER_PLAN.indexOf("agentIcon"));
  assert.deepEqual(DESK_SEAT_RENDER, { scale: .68, bottomOffset: 8 });
  const renderer = readFileSync(new URL("../panel/renderer.js", import.meta.url), "utf8");
  assert.match(renderer, /if \(seated\) drawActor\([^;]+\); drawChair\([^;]+\); drawChairIcon\([^;]+\);/);
  assert.match(renderer, /Math\.round\(bounds\.scale \* 52\)/);
  assert.match(renderer, /stationBounds\(atlas, desk, isBoss\(bot, index\)\)\.chairTop \+ DESK_SEAT_RENDER\.bottomOffset/);
});

test("action-frame resolver uses full standing poses outside seated desks while keeping seated desk poses", () => {
  const coffeePose = resolveActorPose({ zone: "coffee", seated: false, walking: false, now: 4321 });
  const smokingPose = resolveActorPose({ zone: "smoking", seated: false, walking: false, now: 8765 });
  const deskWorkingPose = resolveActorPose({ bot: { state: "working" }, zone: "desk", seated: true, walking: false, now: 2000 });
  const deskIdleSeatedPose = resolveActorPose({ bot: { state: "idle" }, zone: "standby", seated: true, walking: false, now: 2000 });
  const sofaPose = resolveActorPose({ zone: "sofa", seated: false, walking: false, now: 2000 });
  const washroomPose = resolveActorPose({ zone: "washroom", seated: false, walking: false, now: 2000 });
  const napPose = resolveActorPose({ zone: "nap", seated: true, walking: false, now: 2000 });
  const decisionPose = resolveActorPose({ bot: { needsDecision: true }, actor: { x: 100 }, zone: "decision", seated: false, walking: false, now: 1200, ownerCenterX: 180 });
  const treadmillPose = resolveActorPose({ zone: "treadmill", seated: false, walking: false, now: 1000 });

  assert.equal(coffeePose.state, "walk");
  assert.equal(coffeePose.frame, 0);
  assert.equal(coffeePose.facing, 1);
  assert.ok(Math.abs(coffeePose.bobY) <= 1.5);
  assert.equal(smokingPose.state, "walk");
  assert.equal(smokingPose.frame, 0);
  assert.equal(smokingPose.facing, 1);
  assert.ok(Math.abs(smokingPose.bobY) <= 1.5);
  assert.equal(deskWorkingPose.state, "working");
  assert.equal(deskIdleSeatedPose.state, "working");
  assert.equal(sofaPose.state, "walk_down");
  assert.equal(sofaPose.frame, 0);
  assert.equal(sofaPose.facing, 1);
  assert.ok(Math.abs(sofaPose.bobY) <= 1.2);
  assert.equal(washroomPose.state, "walk");
  assert.equal(washroomPose.frame, 0);
  assert.ok(Math.abs(washroomPose.bobY) <= 1.2);
  assert.equal(napPose.state, "sleep");
  assert.equal(decisionPose.state, "walk");
  assert.equal(decisionPose.frame, 0);
  assert.equal(decisionPose.facing, -1);
  assert.equal(treadmillPose.state, "treadmill");
  assert.equal(treadmillPose.frame, ANIMATION_FPS.treadmill);
});

test("scarf tint cache is keyed by color and recoloring is not red-only", () => {
  const teal = "#00bccf"; const violet = "#6625ff";
  assert.notEqual(tintedSheetKey(teal, false), tintedSheetKey(violet, false));
  assert.notEqual(tintedSheetKey(teal, false), tintedSheetKey(teal, true));
  assert.notEqual(scarfFor({ id: "teal", scarf: teal }), scarfFor({ id: "violet", scarf: violet }));
  const sprites = readFileSync(new URL("../panel/sprites.js", import.meta.url), "utf8");
  assert.match(sprites, /const \[tr, tg, tb\] = scarfRgb\(scarf\)/);
  assert.match(sprites, /pixels\.data\[index\] = Math\.round\(tr \* factor\)/);
  assert.match(sprites, /pixels\.data\[index \+ 1\] = Math\.round\(tg \* factor\)/);
  assert.match(sprites, /pixels\.data\[index \+ 2\] = Math\.round\(tb \* factor\)/);
});

test("default scarf sequence is unique before cycling and uses distinct tint cache keys", () => {
  const scarves = Array.from({ length: 8 }, (_, index) => scarfFor({ id: `bot-${index}` }, index));
  assert.deepEqual(scarves, DEFAULT_SCARVES.slice(0, 8));
  assert.equal(new Set(scarves).size, 8);
  assert.equal(scarfFor({ id: "bot-12" }, DEFAULT_SCARVES.length), DEFAULT_SCARVES[0]);
  assert.notEqual(tintedSheetKey(scarves[0], false), tintedSheetKey(scarves[1], false));
});

test("owner selector retains all ten furnished decision-room presets", () => {
  assert.deepEqual(OWNER_PRESETS.map(([id]) => id), ["empty", "silhouette", "preset:marvis", "preset:exec-m", "preset:exec-f", "preset:hoodie", "preset:cat", "preset:shiba", "preset:astro", "preset:robot"]);
});

test("boss chair emblem centers on leather backrest above wheels and clear of scarf", () => {
  assert.deepEqual(CHAIR_ICON_FACTORS, { boss: .39, standard: .47 });
  const atlas = JSON.parse(readFileSync(new URL("../panel/assets/atlas.json", import.meta.url), "utf8"));
  const bossScale = .42;
  const bossDeskH = atlas.props.desk_boss[3] * bossScale;
  const bossChairH = atlas.props.chair_boss[3] * bossScale;
  const bossChairTop = -bossDeskH / 2 + bossDeskH * .56;
  const bossPos = chairIconPosition({ scale: bossScale, chairSize: { h: bossChairH }, chairTop: bossChairTop }, true);

  assert.equal(bossPos.factor, .39);
  assert.ok(bossPos.y < bossChairTop + bossChairH * .45, "boss emblem center must sit on backrest, not lower seat/base");
  assert.ok(bossPos.y - bossPos.size / 2 > bossChairTop, "boss emblem top must stay clear of visible scarf/head");
  assert.ok(bossPos.y + bossPos.size / 2 < bossChairTop + bossChairH * .62, "boss emblem bottom must clear lower stem/wheel zone");

  const stdScale = .44;
  const stdDeskH = atlas.props.desk[3] * stdScale;
  const stdChairH = atlas.props.chair[3] * stdScale;
  const stdChairTop = -stdDeskH / 2 + stdDeskH * .48;
  const stdPos = chairIconPosition({ scale: stdScale, chairSize: { h: stdChairH }, chairTop: stdChairTop }, false);
  assert.equal(stdPos.factor, .47);
  assert.ok(stdPos.y - stdPos.size / 2 > stdChairTop);
  assert.ok(stdPos.y + stdPos.size / 2 < stdChairTop + stdChairH * .72);
});

test("bot ordering, boss chair, station index, and scarf color remain invariant across working and Needs-you states", () => {
  const rawBots = [
    { id: "ed472a9e", name: "软件开发", agent: "codex", specialty: "Build" },
    { id: "de9a870c", name: "个人助理", agent: "antigravity", specialty: "Primary" },
    { id: "1c33ffc8", name: "运维部署", agent: "codex", specialty: "Ops" },
    { id: "b1fba282", name: "需求调研", agent: "antigravity", specialty: "Spec" },
    { id: "caa5a34b", name: "Bots Creator", agent: "antigravity", specialty: "HR" },
    { id: "7d46681a", name: "前端设计", agent: "antigravity", specialty: "UI" },
  ];
  const idleSnap = buildOfficeSnapshot(rawBots, [], new Map(), 1000);
  const workingSnap = buildOfficeSnapshot(
    rawBots,
    [{ bot: "软件开发", botHome: true, worktreeId: "wt-dev", status: "working", agents: [{ state: "working" }] }],
    new Map(),
    2000,
  );
  const needsSnap = buildOfficeSnapshot(
    rawBots,
    [{ bot: "运维部署", botHome: true, worktreeId: "wt-ops", status: "working", agents: [{ state: "working" }] }],
    new Map([["软件开发", [{ number: 12, title: "Approve", ask: { context: "Go?", questions: [] } }]]]),
    3000,
  );
  const scrambledSnap = buildOfficeSnapshot(
    [...rawBots].reverse(),
    [{ bot: "运维部署", botHome: true, worktreeId: "wt-ops", status: "working", agents: [{ state: "working" }] }],
    new Map([["软件开发", [{ number: 12, title: "Approve", ask: { context: "Go?", questions: [] } }]]]),
    4000,
  );

  const baselineIds = idleSnap.bots.map((b) => b.id);
  assert.equal(idleSnap.bots[0].name, "个人助理");
  assert.equal(idleSnap.bots[0].isBoss, true);
  assert.deepEqual(workingSnap.bots.map((b) => b.id), baselineIds);
  assert.deepEqual(needsSnap.bots.map((b) => b.id), baselineIds);
  assert.deepEqual(scrambledSnap.bots.map((b) => b.id), baselineIds);
  assert.equal(needsSnap.decisionList[0].name, "软件开发");
  assert.equal(needsSnap.bots[0].name, "个人助理");

  const mapOf = (bots) => Object.fromEntries(assignBotStations(bots).map((entry) => [entry.id, entry]));
  const baseStations = mapOf(idleSnap.bots);
  for (const variant of [workingSnap.bots, needsSnap.bots, scrambledSnap.bots, orderBotsStably([...rawBots].reverse())]) {
    const stations = mapOf(variant);
    for (const id of baselineIds) {
      assert.deepEqual(stations[id], baseStations[id]);
    }
    const devIndex = variant.findIndex((entry) => entry.name === "软件开发");
    assert.equal(isBoss(variant[devIndex], devIndex, variant), false);
    assert.equal(isBoss(variant[0], 0, variant), true);
  }

  const noIdOrderA = orderBotsStably([{ name: "Beta" }, { name: "Alpha" }, { name: "个人助理" }]);
  const noIdOrderB = orderBotsStably([{ name: "Alpha" }, { name: "个人助理" }, { name: "Beta" }]);
  assert.deepEqual(noIdOrderA.map((b) => b.name), ["个人助理", "Alpha", "Beta"]);
  assert.deepEqual(noIdOrderB.map((b) => b.name), noIdOrderA.map((b) => b.name));
});

test("bot list retry and safe refresh/panel policies preserve live bots on transient failure and allow genuine empty", async () => {
  assert.equal(BOT_LIST_TIMEOUT_MS, 12_000);
  assert.equal(BOT_LIST_RETRY_DELAY_MS, 400);

  const delays = [];
  const timeouts = [];
  let attemptCount = 0;
  const recovered = await fetchBotList(
    async (_args, timeoutMs) => {
      timeouts.push(timeoutMs);
      attemptCount += 1;
      if (attemptCount === 1) throw new Error("transient timeout");
      return { bots: [{ id: "a", name: "个人助理" }] };
    },
    { sleep: async (ms) => { delays.push(ms); } },
  );
  assert.equal(recovered.ok, true);
  assert.equal(recovered.attempts, 2);
  assert.equal(recovered.bots.length, 1);
  assert.deepEqual(timeouts, [12_000, 12_000]);
  assert.deepEqual(delays, [400]);

  const failedSnap = await collectOfficeSnapshot(
    null,
    async (args) => {
      if (args[0] === "bot") throw new Error("daemon restarting");
      return { worktrees: [] };
    },
    { sleep: async () => {} },
  );
  assert.equal(failedSnap.botListOk, false);
  assert.equal(failedSnap.bots.length, 0);
  assert.ok(failedSnap.errors.some((e) => e.includes("daemon restarting")));

  const validEmptySnap = await collectOfficeSnapshot(
    null,
    async (args) => (args[0] === "bot" ? { bots: [] } : { worktrees: [] }),
    { sleep: async () => {} },
  );
  assert.equal(validEmptySnap.botListOk, true);
  assert.equal(validEmptySnap.bots.length, 0);
  assert.equal(validEmptySnap.errors.length, 0);

  const populated = buildOfficeSnapshot([{ id: "de9a870c", name: "个人助理", agent: "antigravity" }], [], new Map(), 5000);
  const preservedWorker = mergeRefreshSnapshot(populated, { ...failedSnap, settings: { language: "zh" } });
  assert.equal(preservedWorker.bots.length, 1);
  assert.equal(preservedWorker.stale, true);
  assert.equal(preservedWorker.botListOk, true);

  const preservedErrorEmpty = mergeRefreshSnapshot(populated, { updatedAt: 6000, bots: [], errors: ["cli failed"] });
  assert.equal(preservedErrorEmpty.bots.length, 1);
  assert.equal(preservedErrorEmpty.stale, true);

  const clearedOnTrueEmpty = mergeRefreshSnapshot(populated, validEmptySnap);
  assert.equal(clearedOnTrueEmpty.bots.length, 0);
  assert.equal(clearedOnTrueEmpty.botListOk, true);
  assert.equal(clearedOnTrueEmpty.stale, false);

  assert.deepEqual(panelEmptyState({ bots: [], botListOk: false }, { initialized: false }), { showEmpty: false, kind: "loading" });
  assert.deepEqual(panelEmptyState(failedSnap, { initialized: true }), { showEmpty: false, kind: "retry" });
  assert.deepEqual(panelEmptyState(validEmptySnap, { initialized: true }), { showEmpty: true, kind: "empty" });

  const panelKept = applyPanelSnapshot(populated, failedSnap);
  assert.equal(panelKept.bots.length, 1);
  assert.equal(panelEmptyState(panelKept, { initialized: true }).showEmpty, false);
  const panelTrueEmpty = applyPanelSnapshot(populated, validEmptySnap);
  assert.equal(panelTrueEmpty.bots.length, 0);
  assert.deepEqual(panelEmptyState(panelTrueEmpty, { initialized: true }), { showEmpty: true, kind: "empty" });
});

test("wide hallway spine routes top-row desks straight up to decision without descending to hall_mid", () => {
  for (const [count, options] of [[6, {}], [6, { availableHeight: 820 }], [8, {}], [12, {}]]) {
    const layout = createOfficeLayout(1040, count, options);
    const graph = doorwayGraph(layout);
    for (const deskId of ["desk:0", "desk:1"]) {
      const route = shortestPath(graph, deskId, "decision_hub");
      assert.ok(route, `${deskId} -> decision_hub missing`);
      assert.ok(isOrthogonalPath(route));
      assert.equal(hitsSolidWall(graph, route), false);
      assert.equal(intersectsRect(route, layout.rooms.restroom), false);
      assert.ok(route.every((step) => step.y < graph.nodes.hall_mid.y), `${deskId} detoured down to hall_mid (${graph.nodes.hall_mid.y})`);
      const names = routeNodes(graph, route);
      assert.ok(names.includes("hall_top"));
      assert.ok(!names.includes("hall_mid"));

      const toSlot = routeToPoint(graph, layout.desks[Number(deskId.split(":")[1])].seatEntry, deskId, "decision_hub", roomSlotPoint(layout, "decision", 0));
      assert.ok(toSlot.every((step) => step.y < graph.nodes.hall_mid.y));
      assert.equal(hitsSolidWall(graph, toSlot), false);
    }

    const bottomDesk = layout.desks[count - 1];
    for (const target of ["decision_hub", "coffee", "smoking_hub", "restroom_hub"]) {
      const route = shortestPath(graph, bottomDesk.id, target);
      assert.ok(route && isOrthogonalPath(route) && !hitsSolidWall(graph, route));
    }
  }
});

test("four-direction walk selection chooses unflipped walk_up/walk_down at 12 FPS and left/right walk at 21 FPS", () => {
  assert.deepEqual(walkDirectionFor(0, -40, 1), { state: "walk_up", facing: 1 });
  assert.deepEqual(walkDirectionFor(10, -30, -1), { state: "walk_up", facing: 1 });
  assert.deepEqual(walkDirectionFor(0, 40, -1), { state: "walk_down", facing: 1 });
  assert.deepEqual(walkDirectionFor(-10, 30, -1), { state: "walk_down", facing: 1 });
  assert.deepEqual(walkDirectionFor(-40, 0, -1), { state: "walk", facing: 1 });
  assert.deepEqual(walkDirectionFor(-20, 20, -1), { state: "walk", facing: 1 });
  assert.deepEqual(walkDirectionFor(40, 0, 1), { state: "walk", facing: -1 });
  assert.deepEqual(walkDirectionFor(20, -20, 1), { state: "walk", facing: -1 });
  assert.deepEqual(walkDirectionFor(0.2, -0.3, -1), { state: "walk", facing: -1 });
  assert.deepEqual(walkDirectionFor(0, 0, 1), { state: "walk", facing: 1 });

  const plan = travelPlan([
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 80, y: 60 },
    { x: 10, y: 60 },
    { x: 10, y: 10 },
  ]);
  const [segRight, segDown, segLeft, segUp] = plan.segments;
  const actor = { x: 0, y: 0, facing: 1, target: "desk:0", zone: "desk", plan, beganAt: 100 };

  const tRight = 100 + segRight.midTime;
  stepActor(actor, tRight);
  const pRight = resolveActorPose({ actor, zone: "desk", walking: true, now: tRight });
  assert.equal(pRight.state, "walk");
  assert.equal(pRight.facing, -1);

  const tDown = 100 + segDown.midTime;
  stepActor(actor, tDown);
  const pDown = resolveActorPose({ actor, zone: "desk", walking: true, now: tDown });
  assert.equal(pDown.state, "walk_down");
  assert.equal(pDown.facing, 1);

  const tLeft = 100 + segLeft.midTime;
  stepActor(actor, tLeft);
  const pLeft = resolveActorPose({ actor, zone: "desk", walking: true, now: tLeft });
  assert.equal(pLeft.state, "walk");
  assert.equal(pLeft.facing, 1);

  const tUp = 100 + segUp.midTime;
  stepActor(actor, tUp);
  const pUp = resolveActorPose({ actor, zone: "desk", walking: true, now: tUp });
  assert.equal(pUp.state, "walk_up");
  assert.equal(pUp.facing, 1);

  const endpointPose = resolveActorPose({ actor, zone: "desk", walking: true, now: 100 + plan.duration });
  assert.equal(endpointPose.state, "walk_up");
  assert.equal(endpointPose.facing, 1);

  stepActor(actor, 100 + plan.duration);
  assert.equal(actor.plan, null);
  assert.equal(actor.moveDx, 0);
  assert.equal(actor.moveDy, 0);
  const waitPose = resolveActorPose({ bot: { needsDecision: true }, actor, zone: "decision", walking: false, now: 5000 });
  assert.equal(waitPose.state, "walk");
  assert.equal(waitPose.frame, 0);
  const coffeeIdle = resolveActorPose({ actor, zone: "coffee", walking: false, now: 5000 });
  assert.equal(coffeeIdle.state, "walk");
  assert.equal(coffeeIdle.frame, 0);
  assert.equal(coffeeIdle.facing, 1);
  assert.ok(Math.abs(coffeeIdle.bobY) <= 1.5);
  const smokingIdle = resolveActorPose({ actor, zone: "smoking", walking: false, now: 5000 });
  assert.equal(smokingIdle.state, "walk");
  assert.equal(smokingIdle.frame, 0);
  assert.equal(smokingIdle.facing, 1);
  assert.ok(Math.abs(smokingIdle.bobY) <= 1.5);
});

test("atlas exposes 21 walk frames plus 12 walk_up and 12 walk_down 70x101 frames compatible with SpriteAtlas drawing", () => {
  const atlasData = JSON.parse(readFileSync(new URL("../panel/assets/atlas.json", import.meta.url), "utf8"));
  const expectedSpecs = [
    ["walk", 21, 21, "side", true],
    ["walk_up", 12, 12, "back", false],
    ["walk_down", 12, 12, "front", true],
  ];
  for (const [animKey, count, fps, view, eyes] of expectedSpecs) {
    const anim = atlasData.anims[animKey];
    assert.ok(anim, `${animKey} missing from atlas.anims`);
    assert.equal(anim.n, count);
    assert.equal(anim.cw, 70);
    assert.equal(anim.ch, 101);
    assert.equal(anim.fps, fps);
    assert.deepEqual(anim.pivot, [35, 99]);
    assert.equal(anim.view, view);
    assert.equal(anim.eyes, eyes);
    assert.deepEqual(anim.scarfRgb, [233, 36, 0]);
    for (let i = 0; i < count; i += 1) {
      const rect = atlasData.chars[`${animKey}_${i}`];
      assert.ok(Array.isArray(rect) && rect.length === 4, `${animKey}_${i} missing from atlas.chars`);
      assert.equal(rect[2], 70);
      assert.equal(rect[3], 101);
    }
  }
  for (const retained of ["working", "standby", "cheer", "treadmill", "sleep"]) {
    assert.ok(atlasData.anims[retained]?.n > 0, `${retained} should remain in atlas.anims`);
  }

  const prevImage = globalThis.Image;
  globalThis.Image = class MockImage {
    constructor() { this.complete = true; this.naturalWidth = 1064; this.naturalHeight = 567; }
  };
  try {
    const atlas = new SpriteAtlas();
    atlas.meta = atlasData;
    const drawCalls = [];
    const mockCtx = {
      save() {},
      restore() {},
      translate() {},
      scale() {},
      drawImage(_img, sx, sy, sw, sh, dx, dy, dw, dh) {
        drawCalls.push({ sx, sy, sw, sh, dx, dy, dw, dh });
      },
    };
    const scale = 0.57;
    for (const [animKey, count] of [["walk", 21], ["walk_up", 12], ["walk_down", 12]]) {
      for (let frame = 0; frame < count; frame += 1) {
        const expected = atlasData.chars[`${animKey}_${frame}`];
        const drawn = atlas.tintedCharacter(mockCtx, "#e53935", false, animKey, 200, 300, scale, frame, 1);
        const call = drawCalls.at(-1);
        assert.equal(call.sx, expected[0]);
        assert.equal(call.sy, expected[1]);
        assert.equal(call.sw, expected[2]);
        assert.equal(call.sh, expected[3]);
        assert.ok(Math.abs(call.dx - (-expected[2] * scale / 2)) < 1e-6);
        assert.ok(Math.abs(call.dy - (-expected[3] * scale)) < 1e-6);
        assert.ok(Math.abs(drawn.width - expected[2] * scale) < 1e-6);
        assert.ok(Math.abs(drawn.height - expected[3] * scale) < 1e-6);
      }
    }
  } finally {
    if (prevImage === undefined) delete globalThis.Image;
    else globalThis.Image = prevImage;
  }
});

test("official --orca-* CSS theme tokens take precedence, frameless office CSS is transparent, and theme subscription is safe", () => {
  const tokens = {
    "--orca-background": "#f6f4ef",
    "--background": "#ffffff",
    "--orca-card": "#fcfaf5",
    "--card": "#eeeeee",
    "--orca-foreground": "#2b2520",
    "--orca-border": "#e5dccb",
    "--orca-muted": "#f0ebe1",
  };
  const theme = readThemeFromCss((name) => tokens[name] || "", { prefersDark: true });
  assert.deepEqual(theme.bgRgb, [246, 244, 239]);
  assert.equal(theme.bg, "rgb(246 244 239 / 1)");
  assert.equal(theme.warm, true);
  assert.equal(theme.dark, false);
  assert.deepEqual(theme.cardRgb, [252, 250, 245]);

  const legacyFallback = readThemeFromCss((name) => ({ "--background": "#12151c", "--card": "#1a1e28" }[name] || ""));
  assert.deepEqual(legacyFallback.bgRgb, [18, 21, 28]);
  assert.equal(legacyFallback.dark, true);
  assert.ok(contrastRatio(legacyFallback.fgRgb, legacyFallback.cardRgb) >= 4.5);

  let disposed = false;
  let registeredEvent = "";
  let themeHandler = null;
  let calls = 0;
  const dispose = subscribeThemeChanges(() => { calls += 1; }, {
    orca: {
      on(event, handler) {
        registeredEvent = event;
        themeHandler = handler;
        return { dispose() { disposed = true; } };
      },
    },
    doc: null,
    matchMediaFn: null,
  });
  assert.equal(registeredEvent, "theme");
  themeHandler({ colorScheme: "dark" });
  assert.equal(calls, 1);
  dispose();
  assert.equal(disposed, true);

  const safeNoOrca = subscribeThemeChanges(() => {}, { orca: null, doc: null, matchMediaFn: null });
  safeNoOrca();

  const css = readFileSync(new URL("../panel/styles.css", import.meta.url), "utf8");
  for (const token of ["--orca-background", "--orca-foreground", "--orca-card", "--orca-border", "--orca-muted", "--orca-ring", "--orca-radius", "--orca-font-sans"]) {
    assert.ok(css.includes(token), `missing ${token} in panel/styles.css`);
  }
  assert.match(css, /\.office\s*\{[^}]*background:\s*transparent;\s*border:\s*0;\s*border-radius:\s*0;/);
});

test("owner persistence store, optimistic updates, and snapshot sync handle empty, presets, and custom Data URLs", async () => {
  const storageMap = new Map();
  const settingsMap = new Map([["ownerAvatarMode", "empty"], ["ownerAvatarPath", ""]]);
  const storage = {
    get: async (key) => (storageMap.has(key) ? storageMap.get(key) : null),
    set: async (key, val) => { storageMap.set(key, val); },
  };
  const settings = {
    get: async (key) => settingsMap.get(key),
    set: async (key, val) => { settingsMap.set(key, val); },
  };
  const sampleDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";
  const store = createOwnerStore({ storage, settings });

  const initial = await store.getState();
  assert.equal(initial.mode, "empty");

  const marvis = await store.setState({ mode: "preset:marvis", clearImage: true });
  assert.deepEqual(marvis, { mode: "preset:marvis", path: "", image: "" });

  const cat = await store.setState({ mode: "preset:cat", clearImage: true });
  assert.deepEqual(cat, { mode: "preset:cat", path: "", image: "" });

  const custom = await store.setState({ mode: "preset:cat", path: "", image: sampleDataUrl });
  assert.deepEqual(custom, { mode: "preset:cat", path: "", image: sampleDataUrl });

  // Simulate fresh worker restart where settings has empty path, verifying storage restores the custom Data URL.
  const restarted = createOwnerStore({ storage, settings });
  assert.deepEqual(await restarted.getState(), { mode: "preset:cat", path: "", image: sampleDataUrl });

  const backToPreset = await restarted.setState({ mode: "preset:shiba", clearImage: true });
  assert.deepEqual(backToPreset, { mode: "preset:shiba", path: "", image: "" });
  assert.equal(storageMap.get(OWNER_STORAGE_KEY).mode, "preset:shiba");
  assert.equal(settingsMap.get("ownerAvatarMode"), "preset:shiba");

  await assert.rejects(() => store.setState({ mode: "invalid:mode" }), /unsupported owner avatar mode/);

  const brokenStore = createOwnerStore({
    storage: { get: async () => null, set: async () => { throw new Error("storage offline"); } },
    settings: { get: async () => undefined, set: async () => { throw new Error("settings offline"); } },
  });
  await assert.rejects(() => brokenStore.setState({ mode: "preset:marvis" }), /storage offline|settings offline/);

  let localOwner = { mode: "empty", path: "", image: "" };
  localOwner = applyOptimisticOwnerUpdate(localOwner, { mode: "preset:marvis", clearImage: true });
  assert.deepEqual(localOwner, { mode: "preset:marvis", path: "", image: "" });
  localOwner = applyOptimisticOwnerUpdate(localOwner, { mode: "preset:cat", clearImage: true });
  localOwner = applyOptimisticOwnerUpdate(localOwner, { path: "", image: sampleDataUrl });
  assert.equal(localOwner.image, sampleDataUrl);
  localOwner = reconcileOwnerResponse(localOwner, { mode: "preset:cat", path: "", image: sampleDataUrl });
  assert.equal(localOwner.mode, "preset:cat");

  assert.equal(
    reconcileOwnerFromSnapshot(localOwner, { settings: { ownerAvatarMode: "preset:shiba", ownerAvatarPath: "" } }, { pendingMutation: true }).mode,
    "preset:cat",
  );
  const synced = reconcileOwnerFromSnapshot(localOwner, { settings: { ownerAvatarMode: "preset:shiba", ownerAvatarPath: "" } }, { pendingMutation: false });
  assert.deepEqual(synced, { mode: "preset:shiba", path: "", image: "" });

  const keptDataUrl = reconcileOwnerFromSnapshot(
    { mode: "preset:cat", path: "", image: sampleDataUrl },
    { settings: { ownerAvatarMode: "preset:cat", ownerAvatarPath: "" } },
    { pendingMutation: false },
  );
  assert.equal(keptDataUrl.image, sampleDataUrl);
});

test("owner image cache reuses Image, triggers onload redraw callback, and fitAvatarDimensions caps at 256px", () => {
  assert.deepEqual(fitAvatarDimensions(1024, 512), { width: 256, height: 128, scale: 0.25 });
  assert.deepEqual(fitAvatarDimensions(200, 120), { width: 200, height: 120, scale: 1 });

  clearOwnerImageCache();
  const prevImage = globalThis.Image;
  const instances = [];
  globalThis.Image = class MockOwnerImage {
    constructor() {
      this.complete = false;
      this.naturalWidth = 0;
      this.onload = null;
      this.onerror = null;
      this._src = "";
      instances.push(this);
    }
    set src(val) { this._src = val; }
    get src() { return this._src; }
  };
  try {
    let redrawCount = 0;
    const onLoad = () => { redrawCount += 1; };
    const src = "data:image/webp;base64,AAAA";
    const first = getCachedOwnerImage(src, onLoad);
    const second = getCachedOwnerImage(src, onLoad);
    assert.equal(first, second);
    assert.equal(instances.length, 1);

    const calls = [];
    const mockCtx = {
      save() {}, restore() {}, translate() {}, beginPath() {}, arc() {}, clip() {}, closePath() {},
      roundRect() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, ellipse() {}, fillRect() {}, strokeRect() {},
      createLinearGradient() { return { addColorStop() {} }; },
      drawImage(img, x, y, w, h) { calls.push({ img, x, y, w, h }); },
    };
    drawOwner(mockCtx, 100, 100, "preset:marvis", src, onLoad);
    assert.equal(calls.length, 0);

    first.complete = true;
    first.naturalWidth = 128;
    first.onload();
    assert.equal(redrawCount, 1);

    drawOwner(mockCtx, 100, 100, "preset:marvis", src, onLoad);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].img, first);
    assert.deepEqual({ x: calls[0].x, y: calls[0].y, w: calls[0].w, h: calls[0].h }, { x: 80, y: 58, w: 40, h: 40 });
  } finally {
    clearOwnerImageCache();
    if (prevImage === undefined) delete globalThis.Image;
    else globalThis.Image = prevImage;
  }
});

test("owner preset labels localize cleanly in zh and en with preset:marvis default", () => {
  assert.equal(DEFAULT_OWNER_MODE, "preset:marvis");
  const manifest = JSON.parse(readFileSync(new URL("../orca-plugin.json", import.meta.url), "utf8"));
  const ownerSetting = manifest.contributes.settings.find((entry) => entry.key === "ownerAvatarMode");
  assert.equal(ownerSetting.default, "preset:marvis");
  assert.ok(manifest.capabilities.some((cap) => cap.kind === "storage:own"));

  assert.deepEqual(
    ownerPresetsForLocale("zh").map(([, label]) => label),
    ["空椅隐形", "极淡剪影", "Marvis 总监", "商务男", "知性总监", "极客卫衣", "橘猫总监", "墨镜柴犬", "太空指挥官", "核心机甲"],
  );
  assert.deepEqual(
    ownerPresetsForLocale("en").map(([, label]) => label),
    OWNER_PRESETS.map(([id]) => OWNER_PRESET_LABELS.en[id]),
  );
});

test("wide and narrow viewportHeight filling aligns column bottoms, activates extra meeting-nap room, and falls back safely", () => {
  for (const fallbackArg of [undefined, 0, NaN, -120, {}]) {
    const safeWide = createOfficeLayout(1040, 6, fallbackArg);
    assert.ok(Number.isFinite(safeWide.height) && safeWide.buildingH >= 648);
    assert.equal(safeWide.rooms.office.h, safeWide.buildingH);
    const leftSum = safeWide.rooms.decision.h + safeWide.rooms.lounge.h + safeWide.rooms.restroom.h + 20;
    assert.equal(leftSum, safeWide.buildingH);
  }

  // Tall viewport without triggering extra (< 960): fills viewport and keeps ~31/39/30% ratios with exact alignment.
  const tallNoExtra = createOfficeLayout(1040, 6, 920);
  assert.equal(tallNoExtra.buildingH, 920 - 32);
  assert.equal(tallNoExtra.rooms.extra, null);
  assert.equal(tallNoExtra.rooms.office.h, tallNoExtra.buildingH);
  assert.equal(
    tallNoExtra.rooms.restroom.y + tallNoExtra.rooms.restroom.h,
    tallNoExtra.rooms.office.y + tallNoExtra.rooms.office.h,
  );
  const avail3 = tallNoExtra.buildingH - 20;
  assert.ok(Math.abs(tallNoExtra.rooms.decision.h / avail3 - 0.31) < 0.03);
  assert.ok(Math.abs(tallNoExtra.rooms.lounge.h / avail3 - 0.39) < 0.03);
  assert.ok(Math.abs(tallNoExtra.rooms.restroom.h / avail3 - 0.30) < 0.03);

  // Trigger extra via tall viewportHeight (buildingH >= 960) and via botCount >= 10.
  for (const [botCount, viewportHeight] of [[6, 1040], [10, 0]]) {
    const layout = createOfficeLayout(1040, botCount, viewportHeight);
    assert.ok(layout.rooms.extra, `extra room expected for bots=${botCount}, vh=${viewportHeight}`);
    assert.equal(layout.rooms.office.h, layout.buildingH);
    if (viewportHeight > 0) assert.ok(layout.buildingH >= EXTRA_ROOM_MIN_BUILDING_H);
    const summedLeft = layout.rooms.decision.h + layout.rooms.lounge.h + layout.rooms.restroom.h + layout.rooms.extra.h + 30;
    assert.equal(summedLeft, layout.buildingH);
    assert.equal(layout.rooms.extra.y + layout.rooms.extra.h, layout.rooms.office.y + layout.rooms.office.h);
    assert.ok(layout.rooms.decision.h >= LEFT_ROOM_MINS.decision);
    assert.ok(layout.rooms.lounge.h >= LEFT_ROOM_MINS.lounge);
    assert.ok(layout.rooms.restroom.h >= LEFT_ROOM_MINS.lower);
    assert.ok(layout.rooms.extra.h >= LEFT_ROOM_MINS.extra);

    const graph = doorwayGraph(layout);
    assert.ok(graph.nodes.door_extra && graph.nodes.extra_hub);
    const slot = roomSlotPoint(layout, "extra", 0);
    const route = routeToPoint(graph, layout.desks[0].seatEntry, layout.desks[0].id, "extra_hub", slot);
    assert.ok(route && isOrthogonalPath(route));
    assert.equal(hitsSolidWall(graph, route), false);
    assert.equal(intersectsRect(route, layout.rooms.restroom), false);
  }

  // Narrow mode expands cleanly on tall viewports while keeping vertical order and room minimums.
  const narrowBase = createOfficeLayout(360, 6, 0);
  const narrowTall = createOfficeLayout(360, 6, 1280);
  assert.equal(narrowTall.mode, "narrow");
  assert.ok(narrowTall.height >= 1280);
  assert.ok(narrowTall.rooms.decision.y < narrowTall.rooms.office.y);
  assert.ok(narrowTall.rooms.office.y < narrowTall.rooms.lounge.y);
  assert.ok(narrowTall.rooms.lounge.y < narrowTall.rooms.restroom.y);
  assert.ok(narrowTall.rooms.lounge.h >= narrowBase.rooms.lounge.h);
});

test("tall wide office distributes desk rows uniformly within spacing limits while matching graph geometry", () => {
  for (const [count, viewportHeight] of [[6, 920], [6, 1080], [8, 1040], [12, 1040], [16, 800]]) {
    const layout = createOfficeLayout(1040, count, viewportHeight);
    const graph = doorwayGraph(layout);
    const cols = layout.deskColumns;
    const rows = Math.ceil(count / cols);
    const firstColYs = Array.from({ length: rows }, (_, row) => layout.desks[row * cols].y);
    for (let r = 1; r < firstColYs.length; r += 1) {
      const gap = firstColYs[r] - firstColYs[r - 1];
      assert.ok(gap >= DESK_GRID_CONFIG.minCellHeight && gap <= DESK_GRID_CONFIG.maxCellHeight, `row gap ${gap} out of bounds`);
      if (r >= 2) assert.ok(Math.abs(gap - (firstColYs[r - 1] - firstColYs[r - 2])) < 1e-6);
    }
    for (const desk of layout.desks) {
      assert.ok(desk.y >= layout.rooms.office.y + DESK_GRID_CONFIG.topPadding);
      assert.ok(desk.y <= layout.rooms.office.y + layout.rooms.office.h - DESK_GRID_CONFIG.bottomPadding);
      assert.deepEqual(graph.nodes[desk.id], desk.seatEntry);
      assert.deepEqual(graph.nodes[`${desk.id}:hall`], { x: Math.round(layout.hall.x), y: Math.round(desk.side.y) });
    }
  }
});

test("decision, smoking, and washroom slots stay inside safe geometry and routes never cross walls, partition panels, or sink obstacles", () => {
  const inside = (rect, pt, pad = 6) => (
    pt.x >= rect.x + pad &&
    pt.x <= rect.x + rect.w - pad &&
    pt.y >= rect.y + pad &&
    pt.y <= rect.y + rect.h - pad
  );

  for (const [width, botCount, viewportHeight] of [[700, 6, 820], [1040, 6, 1040], [360, 6, 0], [480, 7, 900]]) {
    const layout = createOfficeLayout(width, botCount, viewportHeight);
    const graph = doorwayGraph(layout);

    // Decision visitor slots: distinct positions, clear inside decision room, clean routes.
    const d0 = roomSlotPoint(layout, "decision", 0);
    const d1 = roomSlotPoint(layout, "decision", 1);
    assert.notDeepEqual(d0, d1);
    assert.ok(inside(layout.rooms.decision, d0, 12) && inside(layout.rooms.decision, d1, 12));

    // Smoking slots: both seats inside room bounds, separated, outside furniture obstacles, clean paths.
    const s0 = roomSlotPoint(layout, "smoking", 0);
    const s1 = roomSlotPoint(layout, "smoking", 1);
    assert.notDeepEqual(s0, s1);
    assert.ok(Math.hypot(s0.x - s1.x, s0.y - s1.y) >= 24);
    assert.ok(inside(layout.rooms.smoking, s0, 14) && inside(layout.rooms.smoking, s1, 14));
    for (const slot of [s0, s1]) {
      const toSlot = routeToPoint(graph, layout.desks[0].seatEntry, layout.desks[0].id, "smoking_hub", slot);
      const fromSlot = routeToPoint(graph, slot, "smoking_hub", layout.desks[0].id, layout.desks[0].seatEntry);
      for (const path of [toSlot, fromSlot]) {
        assert.ok(path && isOrthogonalPath(path));
        assert.equal(hitsSolidWall(graph, path), false, `${width}px smoking route hits wall`);
        assert.equal(intersectsRect(path, layout.rooms.restroom), false);
        for (const obstacle of graph.smokingObstacles) {
          assert.equal(intersectsRect(path, obstacle), false, `${width}px smoking route crosses ${obstacle.kind}`);
        }
      }
    }

    // Washroom slot & obstacles: sink vanity + cubicle partitions present, route goes cleanly through cubicle doorway.
    const washSlot = roomSlotPoint(layout, "washroom", 0);
    assert.ok(inside(layout.rooms.restroom, washSlot, 10));
    assert.ok(inside(layout.fixtures.washroom.cubicle, washSlot, 8));
    assert.ok(graph.washroomObstacles.some((obs) => obs.kind === "sink_vanity"));
    assert.ok(graph.washroomObstacles.some((obs) => obs.kind === "cubicle_partition"));

    for (const desk of layout.desks) {
      const toWash = routeToPoint(graph, desk.seatEntry, desk.id, "restroom_hub", washSlot);
      const backDesk = routeToPoint(graph, washSlot, "restroom_hub", desk.id, desk.seatEntry);
      for (const path of [toWash, backDesk]) {
        assert.ok(path && isOrthogonalPath(path));
        assert.equal(hitsSolidWall(graph, path), false, `${width}px ${desk.id} washroom route hits wall or partition`);
        for (const obstacle of graph.washroomObstacles) {
          assert.equal(intersectsRect(path, obstacle), false, `${width}px ${desk.id} washroom route crosses ${obstacle.kind}`);
        }
      }
    }
  }
});

test("outer building shell uses shared rounded inset/radii, rounded floor clips, and collision-free open-office decor", () => {
  assert.deepEqual(ARCHITECTURE_RENDER_CONFIG, BUILDING_SHELL_CONFIG);
  assert.ok(BUILDING_SHELL_CONFIG.outerInset >= 6 && BUILDING_SHELL_CONFIG.outerInset <= 8);
  assert.ok(BUILDING_SHELL_CONFIG.outerRadius >= 12 && BUILDING_SHELL_CONFIG.roomRadius >= 6);

  const rendererSrc = readFileSync(new URL("../panel/renderer.js", import.meta.url), "utf8");
  assert.match(rendererSrc, /function floor\([^)]*\)\s*\{[^}]*rr\(ctx,\s*room\.x,\s*room\.y,\s*room\.w,\s*room\.h,\s*radius\);[^}]*ctx\.clip\(\);/s);

  const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  for (const [width, botCount, vh] of [[700, 6, 820], [1040, 6, 903], [1040, 8, 960], [1040, 12, 1080], [360, 6, 0]]) {
    const layout = createOfficeLayout(width, botCount, vh);
    const { shell, rooms, desks, rowAisles, fixtures } = layout;
    assert.ok(shell.x >= 0 && shell.y >= 0 && shell.x + shell.w <= width && shell.y + shell.h <= layout.height);
    for (const room of Object.values(rooms).filter(Boolean)) {
      assert.ok(room.x >= shell.x + shell.inset && room.y >= shell.y + shell.inset);
      assert.ok(room.x + room.w <= shell.x + shell.w - shell.inset);
      assert.ok(room.y + room.h <= shell.y + shell.h - shell.inset);
    }

    const decorList = fixtures.office.decor;
    assert.ok(decorList.length >= 2 && decorList.length <= 4, `unexpected decor count ${decorList.length} at ${width}x${botCount}`);
    for (const item of decorList) {
      assert.ok(item.x >= rooms.office.x + 8 && item.x + item.w <= rooms.office.x + rooms.office.w - 8);
      assert.ok(item.y >= rooms.office.y + 36 && item.y + item.h <= rooms.office.y + rooms.office.h - 8);
      for (const desk of desks) {
        assert.equal(overlap(item, desk.safetyRect), false, `decor ${item.kind} overlaps ${desk.id}`);
        const egressLeg = { x: Math.round(desk.x) - 6, y: Math.round(desk.y), w: 12, h: Math.max(8, desk.aisleY - Math.round(desk.y)) };
        assert.equal(overlap(item, egressLeg), false, `decor ${item.kind} blocks ${desk.id} egress leg`);
      }
      for (const aisle of rowAisles) {
        const aisleBand = { x: rooms.office.x, y: aisle.y - 6, w: rooms.office.w - (layout.mode === "wide" ? 36 : 16), h: 12 };
        if (layout.mode === "wide") assert.equal(overlap(item, aisleBand), false, `decor ${item.kind} touches row aisle`);
      }
      if (layout.mode === "narrow") {
        assert.equal(overlap(item, { x: layout.hall.x - 12, y: rooms.office.y, w: 24, h: rooms.office.h }), false);
      }
    }
  }
});

test("every desk routes to all rooms without hitting walls, other workstations, office decor, or room furnishings", () => {
  const destSpecs = [
    ["decision", "decision_hub", 0],
    ["decision", "decision_hub", 1],
    ["coffee", "coffee", 0],
    ["coffee", "coffee", 1],
    ["sofa", "lounge_hub", 0],
    ["sofa", "lounge_hub", 1],
    ["treadmill", "treadmill", 0],
    ["smoking", "smoking_hub", 0],
    ["smoking", "smoking_hub", 1],
    ["washroom", "restroom_hub", 0],
  ];

  for (const [width, botCount, vh] of [[700, 6, 820], [1040, 6, 903], [1040, 8, 960], [1040, 12, 1080], [360, 6, 0], [480, 7, 900]]) {
    const layout = createOfficeLayout(width, botCount, vh);
    const graph = doorwayGraph(layout);
    const activeDests = layout.rooms.extra ? [...destSpecs, ["extra", "extra_hub", 0]] : destSpecs;
    const allObstacles = [
      ...graph.officeObstacles,
      ...graph.decisionObstacles,
      ...graph.loungeObstacles,
      ...graph.smokingObstacles,
      ...graph.washroomObstacles,
    ];

    for (const desk of layout.desks) {
      for (const [zone, hub, slotIndex] of activeDests) {
        const slot = roomSlotPoint(layout, zone, slotIndex);
        for (const [fromPt, fromNode, toNode, toPt, label] of [
          [desk.seatEntry, desk.id, hub, slot, `${width}px ${desk.id} -> ${zone}:${slotIndex}`],
          [slot, hub, desk.id, desk.seatEntry, `${width}px ${zone}:${slotIndex} -> ${desk.id}`],
        ]) {
          const path = routeToPoint(graph, fromPt, fromNode, toNode, toPt);
          assert.ok(path && path.length >= 2, `${label} missing`);
          assert.ok(isOrthogonalPath(path), `${label} non-orthogonal`);
          assert.equal(hitsSolidWall(graph, path), false, `${label} hits solid wall`);
          if (zone !== "washroom") assert.equal(intersectsRect(path, layout.rooms.restroom), false, `${label} enters restroom`);

          for (let i = 1; i < path.length; i += 1) {
            const segLen = Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
            assert.ok(segLen >= MIN_SEGMENT_LENGTH, `${label} has micro segment ${segLen}px`);
            const isHorizontal = path[i].y === path[i - 1].y;
            if (isHorizontal) {
              assert.equal(
                intersectsRect([path[i - 1], path[i]], desk.safetyRect),
                false,
                `${label} crosses own safetyRect horizontally`,
              );
            }
          }

          for (const other of layout.desks) {
            if (other.id === desk.id) continue;
            assert.equal(intersectsRect(path, other.safetyRect), false, `${label} crosses ${other.id} safetyRect`);
          }
          for (const obs of allObstacles) {
            assert.equal(intersectsRect(path, obs), false, `${label} crosses obstacle ${obs.kind}`);
          }
        }
      }
    }
  }
});

test("decision door uses front-of-desk visitor channel and office row aisles sit cleanly between workstation rows", () => {
  for (const [width, botCount, vh] of [[700, 6, 820], [1040, 6, 903], [1040, 12, 1080], [360, 6, 0]]) {
    const layout = createOfficeLayout(width, botCount, vh);
    const graph = doorwayGraph(layout);
    const dec = layout.fixtures.decision;
    assert.ok(dec.channelY > dec.bossDesk.y + dec.bossDesk.h, `${width}px channel not below boss desk`);
    assert.ok(dec.channelY < dec.visitorChairs[0].y - 9, `${width}px channel overlaps visitor seats`);
    assert.equal(graph.nodes.decision_hub.y, dec.channelY);
    if (layout.mode === "wide") {
      assert.equal(graph.nodes.door_decision.y, dec.channelY);
      assert.equal(graph.nodes.hall_top.y, dec.channelY);
    }

    for (const desk of layout.desks) {
      assert.ok(desk.aisleY > desk.safetyRect.y + desk.safetyRect.h, `${desk.id} aisle overlaps chair wheels`);
      const nextRowDesk = layout.desks.find((other) => other.row === desk.row + 1);
      if (nextRowDesk) {
        assert.ok(desk.aisleY < nextRowDesk.safetyRect.y, `${desk.id} aisle overlaps next row name label`);
      }
      if (layout.mode === "narrow" && desk.row === layout.rowAisles.at(-1).row) {
        const toLounge = shortestPath(graph, desk.id, "lounge_hub");
        assert.ok(!routeNodes(graph, toLounge).includes("studio_center_aisle"), "narrow bottom desk should descend directly to lounge");
      }
    }
  }
});

test("compactPath removes duplicate/collinear/tiny points while preserving doorways and travelPlan uses real short-segment timing", () => {
  const doorPoint = { x: 350, y: 164 };
  const compacted = compactPath(
    [
      { x: 400, y: 162 },
      { x: 400, y: 162 },
      { x: 400, y: 164 },
      { x: 380, y: 164 },
      doorPoint,
      { x: 300, y: 164 },
      { x: 300, y: 220 },
    ],
    { minSegment: MIN_SEGMENT_LENGTH, preserve: [doorPoint] },
  );
  assert.ok(isOrthogonalPath(compacted));
  assert.ok(compacted.some((pt) => pt.x === doorPoint.x && pt.y === doorPoint.y), "doorway waypoint must be preserved");
  for (let i = 1; i < compacted.length; i += 1) {
    const len = Math.abs(compacted[i].x - compacted[i - 1].x) + Math.abs(compacted[i].y - compacted[i - 1].y);
    assert.ok(len >= MIN_SEGMENT_LENGTH, `compacted segment ${len}px < ${MIN_SEGMENT_LENGTH}px`);
  }

  const shortTurn = travelPlan([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 1 }], 55);
  assert.equal(shortTurn.segments[0].duration, Math.round(4 / 55 * 1000));
  assert.equal(shortTurn.segments[1].duration, MIN_SEGMENT_DURATION_MS);
  assert.ok(shortTurn.segments[0].duration < 180 && shortTurn.segments[1].duration < 180);
});

test("horizontal-to-vertical turns preserve facing seamlessly and arrival facing matches amenity context", () => {
  const path = [
    { x: 0, y: 0 },
    { x: 60, y: 0 },
    { x: 60, y: -50 },
    { x: 10, y: -50 },
    { x: 10, y: 40 },
    { x: 70, y: 40 },
  ];
  const plan = travelPlan(path, WALK_SPEED, 1);
  const [rightSeg, upSeg, leftSeg, downSeg, rightAgainSeg] = plan.segments;
  assert.equal(rightSeg.facing, -1);
  assert.equal(upSeg.facing, -1);
  assert.equal(leftSeg.facing, 1);
  assert.equal(downSeg.facing, 1);
  assert.equal(rightAgainSeg.facing, -1);

  const actor = { x: 0, y: 0, facing: 1, plan, beganAt: 100, target: "coffee", zone: "coffee" };
  const tUp = 100 + upSeg.midTime;
  stepActor(actor, tUp);
  assert.deepEqual(resolveActorPose({ actor, walking: true, now: tUp }).state, "walk_up");
  assert.equal(resolveActorPose({ actor, walking: true, now: tUp }).facing, 1);

  const tDown = 100 + downSeg.midTime;
  stepActor(actor, tDown);
  assert.deepEqual(resolveActorPose({ actor, walking: true, now: tDown }).state, "walk_down");
  assert.equal(resolveActorPose({ actor, walking: true, now: tDown }).facing, 1);

  const layout = createOfficeLayout(1040, 6, 903);
  const ownerCenterX = layout.fixtures.decision.centerX;
  assert.equal(destinationFacing({ zone: "decision", slot: layout.slots.decision[0], ownerCenterX }), -1);
  assert.equal(destinationFacing({ zone: "decision", slot: layout.slots.decision[1], ownerCenterX }), 1);
  assert.equal(destinationFacing({ zone: "coffee", slot: layout.slots.coffee[0] }), -1);
  assert.equal(destinationFacing({ zone: "coffee", slot: layout.slots.coffee[1] }), 1);
  assert.equal(destinationFacing({ zone: "sofa", slot: layout.slots.sofa[0] }), -1);
  assert.equal(destinationFacing({ zone: "sofa", slot: layout.slots.sofa[1] }), 1);
  assert.equal(destinationFacing({ zone: "smoking", slot: layout.slots.smoking[0] }), -1);
  assert.equal(destinationFacing({ zone: "smoking", slot: layout.slots.smoking[1] }), 1);
  assert.equal(resolveActorPose({ bot: { state: "working" }, zone: "desk", seated: true }).facing, 1);
});

test("easeInOutQuad curve and leading vertical pre-facing operate smoothly while active loop targets 60fps", () => {
  assert.equal(easeInOutQuad(0), 0);
  assert.equal(easeInOutQuad(0.5), 0.5);
  assert.equal(easeInOutQuad(1), 1);
  for (const t of [0.1, 0.25, 0.4, 0.7]) {
    assert.ok(Math.abs(easeInOutQuad(t) + easeInOutQuad(1 - t) - 1) < 1e-9);
  }
  assert.ok(easeInOutQuad(0.1) < 0.1 && easeInOutQuad(0.9) > 0.9);
  assert.ok(easeInOutQuad(0.55) - easeInOutQuad(0.45) > easeInOutQuad(0.1) - easeInOutQuad(0));

  // Leading vertical egress pre-faces upcoming horizontal travel; purely vertical routes preserve initialFacing.
  const egressRight = travelPlan([{ x: 0, y: 0 }, { x: 0, y: 24 }, { x: 80, y: 24 }], WALK_SPEED, 1);
  assert.equal(egressRight.segments[0].facing, -1);
  assert.equal(egressRight.segments[1].facing, -1);
  const pureVertical = travelPlan([{ x: 0, y: 0 }, { x: 0, y: 60 }], WALK_SPEED, -1);
  assert.equal(pureVertical.segments[0].facing, -1);

  // Confirm active loop renders at 60 FPS (not clamped to 1000/30) while idle preserves 125ms throttle.
  const rendererSrc = readFileSync(new URL("../panel/renderer.js", import.meta.url), "utf8");
  assert.ok(rendererSrc.includes("RENDER_LOOP_CADENCE.activeFps"));
  assert.equal(rendererSrc.includes("1000 / 30"), false);

  // Confirm smoking idle stays frozen at walk_0 while allowing bounded staggered breathing motion.
  const s1 = resolveActorPose({ zone: "smoking", walking: false, now: 1000 });
  const s2 = resolveActorPose({ zone: "smoking", walking: false, now: 5500 });
  assert.equal(s1.state, "walk");
  assert.equal(s1.frame, 0);
  assert.equal(s2.state, "walk");
  assert.equal(s2.frame, 0);
  assert.ok(Math.abs(s1.bobY) <= 1.5 && Math.abs(s2.bobY) <= 1.5);
});

test("route-wide easeInOutQuad traverses multi-corner collision-free office routes continuously with zero corner stops", () => {
  for (const [width, botCount, vh, deskIndex, zone, hub] of [
    [1040, 6, 903, 4, "smoking", "smoking_hub"],
    [1040, 6, 903, 0, "decision", "decision_hub"],
    [360, 6, 0, 1, "smoking", "smoking_hub"],
  ]) {
    const layout = createOfficeLayout(width, botCount, vh);
    const graph = doorwayGraph(layout);
    const desk = layout.desks[deskIndex];
    const slot = roomSlotPoint(layout, zone, 0);
    const route = routeToPoint(graph, desk.seatEntry, desk.id, hub, slot);
    const plan = travelPlan(route, WALK_SPEED, 1);
    assert.ok(plan.segments.length >= 3, `expected multi-corner route for ${width}px ${desk.id}->${zone}`);

    // Include exact corner timestamps alongside dense 16ms samples so every step lies on one orthogonal leg.
    const times = new Set([0, plan.duration]);
    for (let elapsed = 16; elapsed < plan.duration; elapsed += 16) times.add(elapsed);
    for (const seg of plan.segments) times.add(seg.endTime);
    const sortedTimes = [...times].sort((a, b) => a - b);
    const samples = sortedTimes.map((elapsed) => ({ elapsed, pos: positionAt(plan, elapsed) }));

    let cumDist = 0;
    const stepSpeeds = [];
    for (let i = 1; i < samples.length; i += 1) {
      const dt = (samples[i].elapsed - samples[i - 1].elapsed) / 1000;
      const step = Math.hypot(samples[i].pos.x - samples[i - 1].pos.x, samples[i].pos.y - samples[i - 1].pos.y);
      cumDist += step;
      if (dt > 1e-4) stepSpeeds.push(step / dt);
      assert.ok(step >= 0);
      if (dt >= 0.01) assert.ok(step > 0, `expected continuous motion without stalls at t=${samples[i].elapsed}`);
    }
    assert.ok(Math.abs(cumDist - plan.totalLength) < 1e-6, `path length mismatch ${cumDist} vs ${plan.totalLength}`);

    // Velocity across every interior corner remains strictly positive and smooth (no reset to zero).
    for (let i = 0; i < plan.segments.length - 1; i += 1) {
      const cornerTime = plan.segments[i].endTime;
      const before = positionAt(plan, cornerTime - 16);
      const atCorner = positionAt(plan, cornerTime);
      const after = positionAt(plan, cornerTime + 16);
      const intoCorner = Math.hypot(atCorner.x - before.x, atCorner.y - before.y);
      const outOfCorner = Math.hypot(after.x - atCorner.x, after.y - atCorner.y);
      assert.ok(intoCorner > 0.25 && outOfCorner > 0.25, `corner ${i} stalled (${intoCorner}, ${outOfCorner})`);
    }

    const startSpeed = stepSpeeds[0];
    const midSpeed = stepSpeeds[Math.floor(stepSpeeds.length / 2)];
    const endSpeed = stepSpeeds.at(-1);
    assert.ok(midSpeed > startSpeed * 2 && midSpeed > endSpeed * 2, `expected bell-shaped Quadratic.InOut curve: start=${startSpeed}, mid=${midSpeed}, end=${endSpeed}`);
  }
});

test("walk_up/walk_down metadata and tintedSheet caching preserve transparent/eye/black pixels across distinct scarf colors", () => {
  const atlasData = JSON.parse(readFileSync(new URL("../panel/assets/atlas.json", import.meta.url), "utf8"));
  assert.equal(atlasData.anims.walk_up.view, "back");
  assert.equal(atlasData.anims.walk_up.eyes, false);
  assert.equal(atlasData.anims.walk_down.view, "front");
  assert.equal(atlasData.anims.walk_down.eyes, true);

  const [sr, sg, sb] = atlasData.anims.walk_up.scarfRgb;
  assert.equal(isScarfTintPixel(sr, sg, sb, 255), true);
  assert.equal(isScarfTintPixel(255, 255, 255, 255), false);
  assert.equal(isScarfTintPixel(0, 0, 0, 255), false);
  assert.equal(isScarfTintPixel(sr, sg, sb, 0), false);

  const prevDoc = globalThis.document;
  const prevImage = globalThis.Image;
  const sampleTemplate = [
    0, 0, 0, 0,         // transparent background pixel
    0, 0, 0, 255,       // black silhouette pixel
    255, 255, 255, 255, // front-view white eye pixel
    sr, sg, sb, 255,    // walk_up / walk_down scarf pixel #1
    sr, sg, sb, 255,    // walk_up / walk_down scarf pixel #2
  ];
  globalThis.Image = class MockCharsImage {
    constructor() { this.complete = true; this.naturalWidth = 5; this.naturalHeight = 1; }
  };
  globalThis.document = {
    createElement() {
      const sheet = { width: 5, height: 1, data: new Uint8ClampedArray(sampleTemplate) };
      sheet.getContext = () => ({
        drawImage() {},
        getImageData() { return { data: sheet.data }; },
        putImageData(img) { sheet.data = img.data; },
      });
      return sheet;
    },
  };
  try {
    const atlas = new SpriteAtlas();
    atlas.meta = atlasData;
    const cyan = atlas.tintedSheet("#00a7c4", false);
    const cyanCached = atlas.tintedSheet("#00a7c4", false);
    const gold = atlas.tintedSheet("#e6a700", false);
    const darkBlue = atlas.tintedSheet("#2563eb", true);

    assert.equal(cyan, cyanCached);
    assert.notEqual(cyan, gold);
    assert.ok(atlas.tintedSheets.has(tintedSheetKey("#00a7c4", false)));
    assert.ok(atlas.tintedSheets.has(tintedSheetKey("#e6a700", false)));

    // Transparent, black, and white eye pixels are untouched in light mode; scarf pixels recolor distinctly with zero red left.
    assert.deepEqual([...cyan.data.slice(0, 12)], [0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255]);
    assert.deepEqual([...gold.data.slice(0, 12)], [0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255]);
    assert.notDeepEqual([...cyan.data.slice(12)], [...gold.data.slice(12)]);
    assert.equal(isScarfTintPixel(cyan.data[12], cyan.data[13], cyan.data[14], 255), false);
    assert.ok(gold.data[13] > 150, "gold tint should elevate green channel cleanly out of deep scarf red");
    assert.ok(darkBlue.data[4] > 0 && darkBlue.data[6] > darkBlue.data[4], "dark mode lifts silhouette contrast safely");
    assert.equal(tintRgbaBuffer(new Uint8ClampedArray(sampleTemplate), "#00a7c4", false), 2);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevImage === undefined) delete globalThis.Image;
    else globalThis.Image = prevImage;
  }
});

test("four-direction resolver completes one 1s cycle at 12 FPS vertically and 21 FPS horizontally while rests stay frozen at walk_0", () => {
  const up = resolveActorPose({ walking: true, dx: 0, dy: -20, now: 1000 });
  const down = resolveActorPose({ walking: true, dx: 0, dy: 20, now: 1000 });
  const left = resolveActorPose({ walking: true, dx: -20, dy: 0, now: 1000 });
  const right = resolveActorPose({ walking: true, dx: 20, dy: 0, now: 1000 });

  assert.deepEqual(up, { state: "walk_up", frame: 12, bobY: 0, facing: 1 });
  assert.deepEqual(down, { state: "walk_down", frame: 12, bobY: 0, facing: 1 });
  assert.deepEqual(left, { state: "walk", frame: 21, bobY: 0, facing: 1 });
  assert.deepEqual(right, { state: "walk", frame: 21, bobY: 0, facing: -1 });

  // Vertical motion never mirrors sprite horizontally regardless of previous facing.
  assert.equal(walkDirectionFor(0, -10, -1).facing, 1);
  assert.equal(walkDirectionFor(0, 10, -1).facing, 1);

  // Rest poses at coffee, smoking, and decision wait remain at static walk frame 0 with preserved facing and bounded breathing.
  const actor = { x: 100, y: 100, facing: -1 };
  const coffeeRest = resolveActorPose({ actor, zone: "coffee", walking: false, now: 3456, targetCenterX: 160 });
  assert.equal(coffeeRest.state, "walk");
  assert.equal(coffeeRest.frame, 0);
  assert.equal(coffeeRest.facing, -1);
  assert.ok(Math.abs(coffeeRest.bobY) <= 1.5);
  const smokeRest = resolveActorPose({ actor, zone: "smoking", walking: false, now: 3456, targetCenterX: 40 });
  assert.equal(smokeRest.state, "walk");
  assert.equal(smokeRest.frame, 0);
  assert.equal(smokeRest.facing, 1);
  assert.ok(Math.abs(smokeRest.bobY) <= 1.5);
  const decPose = resolveActorPose({ bot: { needsDecision: true }, actor, zone: "decision", walking: false, now: 3456, ownerCenterX: 180 });
  assert.equal(decPose.state, "walk");
  assert.equal(decPose.frame, 0);
  assert.equal(decPose.facing, -1);
});

test("every desk exposes seatEntry ground target and conservative tableRect while seated rendering stays centered at desk", () => {
  const atlasData = JSON.parse(readFileSync(new URL("../panel/assets/atlas.json", import.meta.url), "utf8"));
  const atlas = { meta: atlasData };
  const pointIn = (pt, rect) => pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;

  for (const [width, bots, vh] of [[1040, 6, 903], [1040, 16, 0], [480, 6, 0]]) {
    const layout = createOfficeLayout(width, bots, vh);
    const graph = doorwayGraph(layout);
    assert.equal(layout.obstacles.deskTables.length, layout.desks.length);
    assert.equal(graph.deskTableRects.length, layout.desks.length);
    assert.ok(STATION_METRICS.ordinary.scale === 0.44 && STATION_METRICS.boss.scale === 0.42);

    for (const desk of layout.desks) {
      assert.ok(desk.seatEntry && desk.tableRect);
      assert.deepEqual(graph.nodes[desk.id], desk.seatEntry);
      assert.deepEqual(deskWalkTarget(desk), desk.seatEntry);
      assert.equal(desk.seatEntry.x, Math.round(desk.x));
      assert.ok(desk.seatEntry.y < desk.aisleY);
      assert.ok(desk.aisleY - desk.seatEntry.y >= MIN_SEGMENT_LENGTH, `${width}px ${desk.id} seatEntry->front too short`);
      assert.equal(pointIn(desk.seatEntry, desk.tableRect), false, `${width}px ${desk.id} seatEntry inside tableRect`);

      // seatEntry + 20 foot baseline strictly exceeds BOTH ordinary and boss chair/table bottoms.
      const ordBounds = stationBounds(atlas, desk, false);
      const bossBounds = stationBounds(atlas, desk, true);
      const ordMetrics = deskStationMetrics(desk, false);
      const bossMetrics = deskStationMetrics(desk, true);
      assert.ok(Math.abs(ordBounds.chairBottom - ordMetrics.chairBottom) < 1e-6);
      assert.ok(Math.abs(bossBounds.chairBottom - bossMetrics.chairBottom) < 1e-6);

      const feetY = desk.seatEntry.y + WALKER_FOOT_BOUNDS.bottomOffset;
      assert.ok(feetY > ordBounds.chairBottom && feetY > ordBounds.deskBottom, `${desk.id} ordinary clearance violated`);
      assert.ok(feetY > bossBounds.chairBottom && feetY > bossBounds.deskBottom, `${desk.id} boss clearance violated`);

      // Conservative tableRect covers minimum [desk.x - 58, desk.x + 58] x [desk.y - 52, desk.y + 40].
      assert.ok(desk.tableRect.x <= Math.round(desk.x) - 58);
      assert.ok(desk.tableRect.x + desk.tableRect.w >= Math.round(desk.x) + 58);
      assert.ok(desk.tableRect.y <= desk.y - 52);
      assert.ok(desk.tableRect.y + desk.tableRect.h >= desk.y + 40);

      // Seated hitTargets & draw anchor remain on desk coordinates rather than ground seatEntry.
      const seatedHits = hitTargets(desk, { x: desk.x, y: desk.y });
      const seatedDeskHit = seatedHits.find((t) => t.kind === "desk");
      const seatedActorHit = seatedHits.find((t) => t.kind === "actor");
      assert.equal(seatedDeskHit.x, desk.x - seatedDeskHit.w / 2);
      assert.equal(seatedDeskHit.y, desk.y - 35);
      assert.equal(seatedActorHit.x, desk.x - seatedActorHit.w / 2);
      assert.equal(seatedActorHit.y, desk.y - 82);
      assert.notEqual(seatedActorHit.y, desk.seatEntry.y - 82);
    }
  }
});

test("all bidirectional room-to-desk and desk-to-room sampled foot footprints avoid every tableRect, wall, and obstacle", () => {
  const boxesOverlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const footBoxAt = (pos) => ({
    x: pos.x - WALKER_FOOT_BOUNDS.halfW,
    y: pos.y + WALKER_FOOT_BOUNDS.topOffset,
    w: WALKER_FOOT_BOUNDS.halfW * 2,
    h: WALKER_FOOT_BOUNDS.bottomOffset - WALKER_FOOT_BOUNDS.topOffset,
  });

  const zoneTargets = [
    ["decision", "decision_hub"],
    ["coffee", "coffee"],
    ["smoking", "smoking_hub"],
    ["sofa", "lounge_hub"],
    ["treadmill", "treadmill"],
  ];

  for (const [width, bots, vh] of [[1040, 6, 903], [1040, 16, 0], [480, 6, 0]]) {
    const layout = createOfficeLayout(width, bots, vh);
    const graph = doorwayGraph(layout);
    const allFurniture = [
      ...graph.officeObstacles,
      ...graph.decisionObstacles,
      ...graph.loungeObstacles,
      ...graph.smokingObstacles,
      ...graph.washroomObstacles,
    ];

    for (const desk of layout.desks) {
      for (const [zone, hub] of zoneTargets) {
        const slot = roomSlotPoint(layout, zone, desk.index);
        for (const [fromPt, fromNode, toNode, toPt, dir] of [
          [desk.seatEntry, desk.id, hub, slot, "out"],
          [slot, hub, desk.id, desk.seatEntry, "return"],
        ]) {
          const path = routeToPoint(graph, fromPt, fromNode, toNode, toPt);
          assert.ok(path && path.length >= 2, `${width}x${bots} ${desk.id} ${dir} ${zone} missing`);
          assert.ok(isOrthogonalPath(path), `${width}x${bots} ${desk.id} ${dir} ${zone} non-orthogonal`);
          assert.equal(hitsSolidWall(graph, path), false, `${width}x${bots} ${desk.id} ${dir} ${zone} hits wall`);
          assert.equal(intersectsRect(path, layout.rooms.restroom), false, `${width}x${bots} ${desk.id} ${dir} ${zone} enters restroom`);
          for (let i = 1; i < path.length; i += 1) {
            const len = Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
            assert.ok(len >= MIN_SEGMENT_LENGTH, `${width}x${bots} ${desk.id} ${dir} ${zone} sub-3px seg (${len}px)`);
          }
          for (const obs of allFurniture) {
            assert.equal(intersectsRect(path, obs), false, `${width}x${bots} ${desk.id} ${dir} ${zone} hits ${obs.kind}`);
          }

          const plan = travelPlan(path, WALK_SPEED);
          const samples = 55;
          for (let s = 0; s <= samples; s += 1) {
            const pos = positionAt(plan, (plan.duration * s) / samples);
            const foot = footBoxAt(pos);
            for (const table of graph.deskTableRects) {
              assert.equal(
                boxesOverlap(foot, table),
                false,
                `${width}x${bots} ${desk.id} ${dir} ${zone} sample ${s}/${samples} foot ${JSON.stringify(foot)} hit ${table.deskId} ${JSON.stringify(table)}`,
              );
            }
          }
        }
      }
    }
  }
});

test("mid-route recall reroutes safely via nearestReachableNode and compactPath preserves obstacle avoidance", () => {
  for (const [width, bots, vh] of [[1040, 6, 903], [1040, 16, 0], [480, 6, 0]]) {
    const layout = createOfficeLayout(width, bots, vh);
    const graph = doorwayGraph(layout);
    const targetDesk = layout.desks[Math.min(2, layout.desks.length - 1)];
    const aisleMid = { x: Math.round((layout.desks[0].x + layout.desks[1].x) / 2), y: layout.rowAisles[0].y };
    const topCorridorY = (graph.nodes.hall_top || graph.nodes.door_dec_studio).y;
    const midCorridorY = (graph.nodes.hall_mid || graph.nodes.lounge_hub).y;
    const spineMid = { x: Math.round(layout.hall.x), y: Math.round((topCorridorY + midCorridorY) / 2) };
    const rightColBottomAisle = {
      x: Math.round(layout.desks.at(-1).x),
      y: layout.rowAisles.at(-1).y,
    };

    for (const [label, midPt] of [
      ["row0_aisle_mid", aisleMid],
      ["corridor_spine_mid", spineMid],
      ["last_row_aisle", rightColBottomAisle],
      ["other_desk_seatEntry", layout.desks[0].seatEntry],
    ]) {
      const nearest = nearestReachableNode(graph, midPt, {
        allowDeskIds: [targetDesk.id],
        targetNode: targetDesk.id,
        allowRestroom: false,
      });
      assert.ok(nearest, `${width}x${bots} ${label} returned null node`);
      assert.ok(!/^desk:\d+$/.test(nearest) || nearest === targetDesk.id, `${label} jumped to wrong desk ${nearest}`);

      const rerouted = routeToPoint(graph, midPt, nearest, targetDesk.id, targetDesk.seatEntry);
      assert.ok(rerouted && isOrthogonalPath(rerouted), `${width}x${bots} ${label} reroute invalid`);
      assert.equal(hitsSolidWall(graph, rerouted), false, `${width}x${bots} ${label} hits wall`);
      assert.deepEqual(rerouted.at(-1), targetDesk.seatEntry);

      for (const table of graph.deskTableRects) {
        assert.equal(intersectsRect(rerouted, table), false, `${width}x${bots} ${label} cuts through ${table.deskId}`);
      }
      for (let i = 1; i < rerouted.length; i += 1) {
        assert.equal(
          isSegmentBlocked(graph, rerouted[i - 1], rerouted[i], { allowRestroom: false }),
          false,
          `${width}x${bots} ${label} segment ${i} blocked`,
        );
      }
    }
  }

  // compactPath with isBlocked refuses a merge that would slice into an obstacle.
  const obstacleRect = { x: 100, y: 100, w: 40, h: 40 };
  const blocked = (a, b) => intersectsRect([a, b], obstacleRect);
  const guarded = compactPath(
    [{ x: 80, y: 120 }, { x: 80, y: 90 }, { x: 82, y: 90 }, { x: 150, y: 90 }, { x: 150, y: 150 }],
    { minSegment: MIN_SEGMENT_LENGTH, isBlocked: (a, b) => !orthogonal(a, b) || blocked(a, b) },
  );
  assert.ok(isOrthogonalPath(guarded));
  assert.equal(intersectsRect(guarded, obstacleRect), false);
});

function orthogonal(a, b) {
  return a.x === b.x || a.y === b.y;
}

test("2.5D office render order sorts stations and walkers by feet/chair baseline and keeps Needs-you bubbles on top", () => {
  const atlasData = JSON.parse(readFileSync(new URL("../panel/assets/atlas.json", import.meta.url), "utf8"));
  const atlas = { meta: atlasData };
  const layout = createOfficeLayout(1040, 6, 903);
  const stations = layout.desks.map((desk, index) => {
    const bounds = stationBounds(atlas, desk, index === 0);
    return { index, desk, bounds, baseline: bounds.chairBottom };
  });

  // Row 0 aisle walker (feetY = aisleY + 20) sits between Row 0 chairBottom and Row 1 chairBottom.
  const row0AisleWalker = {
    index: 0,
    actor: { x: layout.desks[0].x, y: layout.rowAisles[0].y },
    baseline: layout.rowAisles[0].y + 20,
  };
  const orderAisle = buildOfficeRenderOrder({ stations, walkers: [row0AisleWalker] });
  const row0StationPos = orderAisle.findIndex((e) => e.kind === "station" && e.index === 0);
  const row1StationPos = orderAisle.findIndex((e) => e.kind === "station" && e.index === 2);
  const aisleWalkerPos = orderAisle.findIndex((e) => e.kind === "walker");
  assert.ok(row0StationPos < aisleWalkerPos && aisleWalkerPos < row1StationPos);

  // Row 0 seatEntry walker (feetY = seatEntry.y + 20 > Row 0 chairBottom) draws in front of Row 0 station and before Row 1 station.
  const row0EntryWalker = {
    index: 1,
    actor: { x: layout.desks[0].seatEntry.x, y: layout.desks[0].seatEntry.y },
    baseline: layout.desks[0].seatEntry.y + 20,
  };
  const orderEntry = buildOfficeRenderOrder({ stations, walkers: [row0EntryWalker] });
  const entryRow0Pos = orderEntry.findIndex((e) => e.kind === "station" && e.index === 0);
  const entryRow1Pos = orderEntry.findIndex((e) => e.kind === "station" && e.index === 2);
  const entryWalkerPos = orderEntry.findIndex((e) => e.kind === "walker");
  assert.ok(entryRow0Pos < entryWalkerPos && entryWalkerPos < entryRow1Pos);

  // Needs-you bubbles are emitted after the depth-sorted station/walker pass as final overlay.
  const rendererSrc = readFileSync(new URL("../panel/renderer.js", import.meta.url), "utf8");
  const orderIdx = rendererSrc.indexOf("buildOfficeRenderOrder({ stations, walkers })");
  const bubbleIdx = rendererSrc.indexOf("drawBubble(ctx, bot, actor, layout, bot.decisionCount)");
  assert.ok(orderIdx > 0 && bubbleIdx > orderIdx, "drawBubble overlay must run after buildOfficeRenderOrder loop");
});

test("idle bots deterministically rotate away from expired coffee lock-in across all zones and periodic standby without exceeding capacities", () => {
  const bots = [
    { id: "bots-creator", name: "Bots Creator", state: "idle", lastActivityAt: 0 },
    { id: "frontend-designer", name: "前端设计", state: "idle", lastActivityAt: 0 },
    { id: "backend-dev", name: "软件开发", state: "idle", lastActivityAt: 0 },
    { id: "ops-deploy", name: "运维部署", state: "idle", lastActivityAt: 0 },
    { id: "researcher", name: "需求调研", state: "idle", lastActivityAt: 0 },
  ];

  let now = 30 * 60_000;
  let alloc = allocateSlots(bots, { now, idleSlackDelayMinutes: 2, enableIdleSlacking: true });
  // Identical inputs yield identical deterministic assignments.
  assert.deepEqual(alloc, allocateSlots(bots, { now, idleSlackDelayMinutes: 2, enableIdleSlacking: true }));

  const history = Object.fromEntries(bots.map((b) => [b.id, [alloc[b.id].zone]]));
  for (let step = 0; step < 60; step += 1) {
    const earliestExpiry = Math.min(...Object.values(alloc).map((entry) => entry.until));
    const prev = alloc;
    now = earliestExpiry;
    alloc = allocateSlots(bots, { now, idleSlackDelayMinutes: 2, enableIdleSlacking: true, previous: prev });

    // Validate capacities and natural dwell windows on every step.
    for (const [zone, limit] of Object.entries(SLOT_LIMITS)) {
      assert.ok(Object.values(alloc).filter((e) => e.zone === zone).length <= limit, `${zone} exceeded at step ${step}`);
    }
    for (const bot of bots) {
      const old = prev[bot.id];
      const next = alloc[bot.id];
      if (old.until > now) {
        assert.equal(next.zone, old.zone, `${bot.id} jittered before expiry`);
        assert.equal(next.slot, old.slot, `${bot.id} slot changed before expiry`);
        assert.equal(next.until, old.until, `${bot.id} until changed before expiry`);
      } else {
        assert.notEqual(next.zone, old.zone, `${bot.id} failed to rotate out of ${old.zone} at step ${step}`);
        const [minM, maxM] = ZONE_DWELL_MINUTES[next.zone];
        const actualMin = (next.until - now) / 60_000;
        assert.ok(actualMin >= minM - 1e-6 && actualMin <= maxM + 1e-6, `${bot.id} ${next.zone} dwell ${actualMin}m out of [${minM}, ${maxM}]`);
      }
      if (history[bot.id].at(-1) !== next.zone) history[bot.id].push(next.zone);
    }
  }

  for (const bot of bots) {
    const visited = new Set(history[bot.id]);
    for (const expectedZone of ["coffee", "smoking", "sofa", "treadmill", "washroom", "standby"]) {
      assert.ok(visited.has(expectedZone), `${bot.id} never rotated to ${expectedZone}: visited=${[...visited]}`);
    }
  }
});

test("shouldReallocateSlots and client expiry controller stay quiet until expiry, honor visibility, and never call worker", () => {
  const bots = [
    { id: "bots-creator", state: "idle", lastActivityAt: 0 },
    { id: "frontend-designer", state: "idle", lastActivityAt: 0 },
  ];
  let now = 20 * 60_000;
  let current = allocateSlots(bots, { now, idleSlackDelayMinutes: 2, enableIdleSlacking: true });

  assert.equal(shouldReallocateSlots(current, now + 10_000), false);
  const firstExpiry = Math.min(...Object.values(current).map((e) => e.until));
  assert.equal(shouldReallocateSlots(current, firstExpiry), true);
  // Decision / working assignments never trigger slacking expiry recheck on their own.
  assert.equal(shouldReallocateSlots({ w: { priority: 1, zone: "desk", until: 0 } }, firstExpiry), false);

  assert.equal(assignmentsChanged(current, { ...current }), false);

  const snapshot = { bots, settings: { idleSlackDelayMinutes: 2, enableIdleSlacking: true } };
  const doc = {
    hidden: false,
    listeners: new Map(),
    addEventListener(type, fn) { this.listeners.set(type, fn); },
    removeEventListener(type, fn) { if (this.listeners.get(type) === fn) this.listeners.delete(type); },
  };
  let clearedId = null;
  let updates = 0;
  const ctrl = createSlotExpiryController({
    getSnapshot: () => snapshot,
    getAssignments: () => current,
    setAssignments: (next) => { current = next; },
    onChange: () => { updates += 1; },
    intervalMs: SLOT_RECHECK_INTERVAL_MS,
    doc,
    setIntervalFn: () => 42,
    clearIntervalFn: (id) => { clearedId = id; },
    nowFn: () => now,
  });
  assert.equal(SLOT_RECHECK_INTERVAL_MS, 15_000);

  // Unexpired: stays completely quiet.
  now += 5000;
  assert.equal(ctrl.check(), false);
  assert.equal(updates, 0);

  // Hidden document: skips work even when expired; visibility restoration triggers immediate local re-allocation.
  now = firstExpiry;
  doc.hidden = true;
  assert.equal(ctrl.check(), false);
  assert.equal(updates, 0);
  doc.hidden = false;
  doc.listeners.get("visibilitychange")();
  assert.equal(updates, 1);

  ctrl.dispose();
  assert.equal(clearedId, 42);
  assert.equal(doc.listeners.has("visibilitychange"), false);
  assert.equal(ctrl.check(), false);
});

test("coffee/smoking microanimations stay restrained at walk_0 with staggered phases and 80ms micro render interval", () => {
  const botA = { id: "a", name: "前端设计" };
  const botB = { id: "b", name: "Bots Creator" };
  const phaseA = actorPhaseFor(botA, 0);
  const phaseB = actorPhaseFor(botB, 1);
  assert.notEqual(phaseA, phaseB);

  const cupOffsets = new Set();
  const handOffsets = new Set();
  const emberScales = new Set();
  for (let ms = 0; ms <= 6000; ms += 250) {
    const cm = coffeeMotionAt(ms, phaseA);
    assert.ok(Math.abs(cm.bobY) <= 1.0);
    assert.ok(cm.cupLift >= 0 && cm.cupLift <= 1);
    assert.ok(cm.cupOffsetY <= 0 && cm.cupOffsetY >= -6);
    assert.equal(cm.wisps.length, 3);
    for (const w of cm.wisps) assert.ok(w.opacity >= 0 && w.opacity <= 0.45);
    cupOffsets.add(Number(cm.cupOffsetY.toFixed(2)));

    const sm = smokingMotionAt(ms, phaseB);
    assert.ok(Math.abs(sm.bobY) <= 1.0);
    assert.ok(sm.handRaise >= 0 && sm.handRaise <= 1);
    assert.ok(sm.emberScale >= 1 && sm.emberScale <= 1.5);
    assert.equal(sm.wisps.length, 2);
    for (const w of sm.wisps) assert.ok(w.opacity >= 0 && w.opacity <= 0.38);
    handOffsets.add(Number(sm.handOffsetY.toFixed(2)));
    emberScales.add(Number(sm.emberScale.toFixed(2)));

    const poseCoffee = resolveActorPose({ bot: botA, index: 0, zone: "coffee", walking: false, now: ms });
    const poseSmoke = resolveActorPose({ bot: botB, index: 1, zone: "smoking", walking: false, now: ms });
    assert.equal(poseCoffee.state, "walk");
    assert.equal(poseCoffee.frame, 0);
    assert.ok(Math.abs(poseCoffee.bobY) <= 1.5);
    assert.equal(poseSmoke.state, "walk");
    assert.equal(poseSmoke.frame, 0);
    assert.ok(Math.abs(poseSmoke.bobY) <= 1.5);
  }
  assert.ok(cupOffsets.size >= 3 && handOffsets.size >= 3 && emberScales.size >= 2);

  // Three-tier render cadence: 60fps active motion -> 80ms coffee/smoking/sofa/washroom microanimation -> 125ms static low power.
  assert.ok(renderFrameIntervalMs({ bots: [botA], actors: new Map([[botA.id, { plan: { segments: [{}] } }]]), assignment: {} }) < 20);
  assert.equal(renderFrameIntervalMs({ bots: [botA], actors: new Map(), assignment: { [botA.id]: { zone: "coffee" } } }), 80);
  assert.equal(renderFrameIntervalMs({ bots: [botB], actors: new Map(), assignment: { [botB.id]: { zone: "smoking" } } }), 80);
  assert.equal(renderFrameIntervalMs({ bots: [botA], actors: new Map(), assignment: { [botA.id]: { zone: "sofa" } } }), 80);
  assert.equal(renderFrameIntervalMs({ bots: [botB], actors: new Map(), assignment: { [botB.id]: { zone: "washroom" } } }), 80);
  assert.equal(renderFrameIntervalMs({ bots: [botA], actors: new Map(), assignment: { [botA.id]: { zone: "desk" } } }), 125);
});

test("non-seated poses never emit cropped half-body workstation sprites and fallback stays full-body walk_0", () => {
  assert.deepEqual(HALF_BODY_DESK_STATES, ["working", "standby", "sleep"]);
  const forbidden = new Set(HALF_BODY_DESK_STATES);
  const zones = ["decision", "coffee", "smoking", "sofa", "treadmill", "washroom", "nap", "standby", "desk", "extra", "unknown", ""];
  for (const botState of ["idle", "working"]) {
    for (const zone of zones) {
      for (const now of [0, 750, 2000, 4321]) {
        const pose = resolveActorPose({
          bot: { id: `b-${zone}`, state: botState, needsDecision: zone === "decision" },
          actor: { x: 120, y: 240 },
          index: 1,
          zone,
          seated: false,
          walking: false,
          now,
          ownerCenterX: 160,
          targetCenterX: 100,
        });
        assert.equal(forbidden.has(pose.state), false, `non-seated ${zone}/${botState} emitted half-body state ${pose.state}`);
        assert.ok(["walk", "walk_up", "walk_down", "treadmill"].includes(pose.state), `unexpected pose ${pose.state} for ${zone}`);
      }
    }
  }
  assert.equal(resolveActorPose({ bot: { state: "idle" }, zone: "desk", seated: true, walking: false, now: 2000 }).state, "working");
  assert.equal(resolveActorPose({ bot: { state: "idle" }, zone: "nap", seated: true, walking: false, now: 2000 }).state, "sleep");

  const atlasData = JSON.parse(readFileSync(new URL("../panel/assets/atlas.json", import.meta.url), "utf8"));
  const prevImage = globalThis.Image;
  globalThis.Image = class MockImage {
    constructor() { this.complete = true; this.naturalWidth = 1064; this.naturalHeight = 567; }
  };
  try {
    const atlas = new SpriteAtlas();
    atlas.meta = atlasData;
    const drawnRects = [];
    const mockCtx = {
      save() {},
      restore() {},
      translate() {},
      scale() {},
      drawImage(_img, sx, sy, sw, sh) { drawnRects.push([sx, sy, sw, sh]); },
    };
    atlas.character(mockCtx, "unrecognized_state", 10, 20, 0.57, 4, 1);
    assert.deepEqual(drawnRects.at(-1), atlasData.chars.walk_0);
  } finally {
    globalThis.Image = prevImage;
  }
});

test("sofa and washroom idle microanimations stagger phases smoothly with bounded bobY", () => {
  const botA = { id: "sofa-a", name: "BotA", state: "idle" };
  const botB = { id: "sofa-b", name: "BotB", state: "idle" };
  const sofaBobsA = new Set();
  const washBobsA = new Set();
  let differedPhase = false;

  for (let ms = 0; ms <= 4000; ms += 250) {
    const poseSofaA = resolveActorPose({ bot: botA, index: 0, zone: "sofa", seated: false, walking: false, now: ms });
    const poseSofaB = resolveActorPose({ bot: botB, index: 1, zone: "sofa", seated: false, walking: false, now: ms });
    assert.equal(poseSofaA.state, "walk_down");
    assert.equal(poseSofaA.frame, 0);
    assert.equal(poseSofaA.facing, 1);
    assert.ok(Math.abs(poseSofaA.bobY) <= 1.2);
    assert.ok(Math.abs(poseSofaB.bobY) <= 1.2);
    if (Math.abs(poseSofaA.bobY - poseSofaB.bobY) > 0.05) differedPhase = true;
    sofaBobsA.add(Number(poseSofaA.bobY.toFixed(2)));

    const poseWashA = resolveActorPose({ bot: botA, index: 0, zone: "washroom", seated: false, walking: false, now: ms });
    assert.equal(poseWashA.state, "walk");
    assert.equal(poseWashA.frame, 0);
    assert.ok(Math.abs(poseWashA.bobY) <= 1.2);
    washBobsA.add(Number(poseWashA.bobY.toFixed(2)));
  }

  assert.ok(sofaBobsA.size >= 4);
  assert.ok(washBobsA.size >= 4);
  assert.equal(differedPhase, true);
  assert.ok(Math.abs(sofaMotionAt(500, 0).bobY) <= 1.2);
  assert.ok(Math.abs(washroomMotionAt(500, 0).bobY) <= 1.2);
});

test("sofa slots align full-body feet on sofa seat, clamp pills inside lounge, and route front-only without breaking obstacles", () => {
  for (const [width, bots, vh] of [[700, 6, 820], [1040, 6, 903]]) {
    const layout = createOfficeLayout(width, bots, vh);
    const graph = doorwayGraph(layout);
    const lounge = layout.rooms.lounge;
    const sofa = layout.fixtures.lounge.sofa;
    const [slot0, slot1] = layout.slots.sofa;
    const allObstacles = [
      ...graph.officeObstacles,
      ...graph.decisionObstacles,
      ...graph.loungeObstacles,
      ...graph.smokingObstacles,
      ...graph.washroomObstacles,
    ];

    assert.ok(sofa, `${width}px wide sofa missing`);
    assert.equal(slot0.y + 20, sofa.y + sofa.h - 2);
    assert.equal(slot1.y + 20, sofa.y + sofa.h - 2);
    assert.ok(slot0.x > sofa.x + 7 && slot1.x < sofa.x + sofa.w - 7);
    assert.ok(slot1.x - slot0.x >= (width >= 1040 ? 32 : 20), `${width}px sofa slots too close: ${slot1.x - slot0.x}`);

    for (const slot of [slot0, slot1]) {
      const pillY = standingNamePillY({ actor: slot, zone: "sofa", layout });
      assert.ok(pillY >= slot.y + 20, `${width}px pill overlaps feet`);
      assert.ok(pillY >= sofa.y + sofa.h, `${width}px pill overlaps sofa cushion`);
      assert.ok(pillY + NAME_PILL_HEIGHT <= lounge.y + lounge.h, `${width}px pill escapes lounge bottom`);
    }

    // Unrelated traversal across the sofa body and vertical cut through the backrest stay blocked.
    const seatCenterY = sofa.y + 20;
    assert.equal(
      isSegmentBlocked(graph, { x: sofa.x - 10, y: seatCenterY }, { x: sofa.x + sofa.w + 10, y: seatCenterY }),
      true,
      `${width}px horizontal traversal across sofa must be blocked`,
    );
    assert.equal(
      isSegmentBlocked(graph, { x: slot0.x, y: sofa.y - 12 }, { x: slot0.x, y: seatCenterY }),
      true,
      `${width}px top-down traversal through sofa backrest must be blocked`,
    );

    // Legal routes into/out of sofa slots from desk, coffee, and smoking stay orthogonal and obstacle-free.
    for (const slot of [slot0, slot1]) {
      for (const [fromPt, fromNode, label] of [
        [layout.desks[0].seatEntry, layout.desks[0].id, "desk->sofa"],
        [layout.slots.coffee[0], "coffee", "coffee->sofa"],
        [layout.slots.smoking[0], "smoking_hub", "smoking->sofa"],
      ]) {
        const toSofa = routeToPoint(graph, fromPt, fromNode, "lounge_hub", slot);
        assert.ok(toSofa && toSofa.length >= 2, `${width}px ${label} missing`);
        assert.ok(isOrthogonalPath(toSofa), `${width}px ${label} non-orthogonal`);
        assert.equal(hitsSolidWall(graph, toSofa), false, `${width}px ${label} hits wall`);
        for (const obs of allObstacles) assert.equal(intersectsRect(toSofa, obs), false, `${width}px ${label} hits ${obs.kind}`);
        const backPath = routeToPoint(graph, slot, "lounge_hub", fromNode, fromPt);
        assert.ok(backPath && backPath.length >= 2, `${width}px sofa return ${label} missing`);
        assert.ok(isOrthogonalPath(backPath), `${width}px sofa return ${label} non-orthogonal`);
        assert.equal(hitsSolidWall(graph, backPath), false, `${width}px sofa return ${label} hits wall`);
        for (const obs of allObstacles) assert.equal(intersectsRect(backPath, obs), false, `${width}px sofa return ${label} hits ${obs.kind}`);
      }
    }
  }

  for (const [width, bots, vh] of [[360, 6, 0], [480, 6, 900]]) {
    const layout = createOfficeLayout(width, bots, vh);
    const graph = doorwayGraph(layout);
    const lounge = layout.rooms.lounge;
    const slot = layout.slots.sofa[0];
    assert.equal(layout.fixtures.lounge.sofa, null);
    const pose = resolveActorPose({ bot: { id: "narrow-bot" }, actor: slot, zone: "sofa", seated: false, walking: false, now: 1200, slot });
    assert.equal(pose.state, "walk_down");
    assert.equal(pose.frame, 0);
    const pillY = standingNamePillY({ actor: slot, zone: "sofa", layout });
    assert.ok(pillY >= slot.y + 20);
    assert.ok(pillY + NAME_PILL_HEIGHT <= lounge.y + lounge.h);
    const path = routeToPoint(graph, layout.desks[0].seatEntry, layout.desks[0].id, "lounge_hub", slot);
    assert.ok(path && isOrthogonalPath(path) && !hitsSolidWall(graph, path));
  }
});

test("completed cooldown, null lastActivityAt age=Infinity, and home agent updatedAt fallback preserve priorities", () => {
  const now = 10 * 60_000;
  // Recent completed (< 2m) stays P2; completed past 2m cooldown transitions to P3.
  assert.equal(priorityFor({ state: "completed", lastActivityAt: now - 30_000 }, now, 2), 2);
  assert.equal(priorityFor({ state: "completed", lastActivityAt: now - 120_000 }, now, 2), 3);
  assert.equal(priorityFor({ state: "completed", lastActivityAt: now - 5 * 60_000 }, now, 2), 3);

  // Null/missing timestamps yield Infinity age and P3 for idle and completed bots without active workers.
  for (const state of ["idle", "completed"]) {
    for (const lastActivityAt of [null, undefined]) {
      const bot = { id: `b-${state}`, state, lastActivityAt, workingWorkers: 0, workers: [] };
      assert.equal(activityTimestamp(bot), null);
      assert.equal(activityAgeMs(bot, now), Infinity);
      assert.equal(priorityFor(bot, now, 2), 3);
    }
  }

  // Active working / working worker / decision priorities remain intact.
  assert.equal(priorityFor({ state: "working", lastActivityAt: null }, now, 2), 1);
  assert.equal(priorityFor({ state: "completed", lastActivityAt: null, workingWorkers: 1 }, now, 2), 1);
  assert.equal(priorityFor({ state: "idle", lastActivityAt: null, needsDecision: true }, now, 2), 0);

  // Snapshot activity timestamp fallback uses home.agents[0].updatedAt when primary timestamps are missing, else null.
  assert.equal(resolveBotLastActivityAt({ lastActivityAt: 5000, agents: [{ updatedAt: 9000 }] }, [{ lastActivityAt: 7000 }]), 7000);
  assert.equal(resolveBotLastActivityAt({ lastActivityAt: null, agents: [{ updatedAt: "2026-12-03T04:00:00Z" }] }, []), Date.parse("2026-12-03T04:00:00Z"));
  assert.equal(resolveBotLastActivityAt({ lastActivityAt: null, agents: [{ updatedAt: null }] }, []), null);

  const isoFallback = Date.parse("2026-12-03T04:10:00Z");
  const snap = buildOfficeSnapshot(
    [
      { id: "bot-agent-ts", name: "AgentFallback" },
      { id: "bot-null-ts", name: "NoTimestamp" },
    ],
    [
      { worktreeId: "wt-1", bot: "AgentFallback", botHome: true, status: "done", agents: [{ state: "done", updatedAt: isoFallback }] },
      { worktreeId: "wt-2", bot: "NoTimestamp", botHome: true, status: "done", agents: [{ state: "done" }] },
    ],
    new Map(),
    isoFallback + 300_000,
  );
  const agentBot = snap.bots.find((b) => b.name === "AgentFallback");
  const nullBot = snap.bots.find((b) => b.name === "NoTimestamp");
  assert.equal(agentBot.lastActivityAt, isoFallback);
  assert.equal(nullBot.lastActivityAt, null);

  // Finite P2 cooldown automatically signals reallocation once cooldown expires.
  const recentAlloc = allocateSlots([{ id: "cool", state: "completed", lastActivityAt: now - 30_000 }], { now, idleSlackDelayMinutes: 2, enableIdleSlacking: true });
  assert.equal(recentAlloc.cool.priority, 2);
  assert.equal(recentAlloc.cool.zone, "standby");
  assert.equal(shouldReallocateSlots(recentAlloc, now + 60_000), false);
  assert.equal(shouldReallocateSlots(recentAlloc, now + 90_000), true);
});

test("one working primary and five idle/completed bots including null timestamps distribute across multiple leisure zones", () => {
  const now = 20 * 60_000;
  const bots = [
    { id: "primary", name: "个人助理", isBoss: true, state: "working", lastActivityAt: now - 10_000 },
    { id: "ops", name: "运维部署", state: "idle", lastActivityAt: null },
    { id: "design", name: "前端设计", state: "idle", lastActivityAt: now - 8 * 60_000 },
    { id: "research", name: "需求调研", state: "completed", lastActivityAt: now - 10 * 60_000 },
    { id: "creator", name: "Bots Creator", state: "completed", lastActivityAt: now - 15 * 60_000 },
    { id: "dev", name: "软件开发", state: "completed", lastActivityAt: null },
  ];

  const alloc = allocateSlots(bots, { now, idleSlackDelayMinutes: 2, enableIdleSlacking: true });
  assert.equal(alloc.primary.priority, 1);
  assert.equal(alloc.primary.zone, "desk");

  const p3Entries = bots.slice(1).map((bot) => alloc[bot.id]);
  assert.ok(p3Entries.every((entry) => entry.priority === 3));
  assert.ok(p3Entries.every((entry) => ["coffee", "smoking", "sofa", "treadmill", "washroom"].includes(entry.zone)));
  assert.ok(new Set(p3Entries.map((entry) => entry.zone)).size >= 3, `expected >= 3 distinct slacking zones, got ${p3Entries.map((e) => e.zone)}`);
  for (const [zone, limit] of Object.entries(SLOT_LIMITS)) {
    assert.ok(Object.values(alloc).filter((entry) => entry.zone === zone).length <= limit, `${zone} exceeded capacity`);
  }
  assert.deepEqual(alloc, allocateSlots(bots, { now, idleSlackDelayMinutes: 2, enableIdleSlacking: true }));
});

test("wide and narrow treadmill slot, scale, belt rect, name pill, and non-entry obstacles align with true fixture geometry", () => {
  for (const [width, bots, vh, scaleRange] of [
    [700, 6, 820, [0.46, 0.50]],
    [1040, 6, 903, [0.46, 0.50]],
    [360, 6, 0, [0.38, 0.42]],
    [480, 6, 900, [0.38, 0.42]],
  ]) {
    const layout = createOfficeLayout(width, bots, vh);
    const graph = doorwayGraph(layout);
    const lounge = layout.rooms.lounge;
    const tm = layout.fixtures.lounge.treadmill;
    const slot = layout.slots.treadmill[0];
    const xRatio = (slot.x - tm.x) / tm.w;
    const feetY = slot.y + 20;
    const yRatio = (feetY - tm.y) / tm.h;

    assert.ok(xRatio >= 0.58 && xRatio <= 0.72, `${width}px treadmill x ratio ${xRatio.toFixed(3)} out of [0.58, 0.72]`);
    assert.ok(yRatio >= 0.56 && yRatio <= 0.76, `${width}px treadmill feet y ratio ${yRatio.toFixed(3)} out of [0.56, 0.76]`);
    assert.ok(feetY < tm.y + tm.h, `${width}px treadmill feet must sit above treadmill bottom`);

    const runScale = actorScaleFor({ layout, seated: false, zone: "treadmill", walking: false });
    const walkScale = actorScaleFor({ layout, seated: false, zone: "treadmill", walking: true });
    const [minScale, maxScale] = scaleRange;
    assert.ok(runScale >= minScale && runScale <= maxScale, `${width}px treadmill runner scale ${runScale} out of [${minScale}, ${maxScale}]`);
    assert.ok(runScale < walkScale, `${width}px treadmill runner scale must remain smaller than walking scale`);

    const belt = treadmillBeltRect(tm);
    assert.ok(belt && belt.x >= tm.x + tm.w * 0.4 && belt.x + belt.w <= tm.x + tm.w);
    assert.ok(belt.y >= tm.y && belt.y + belt.h <= tm.y + tm.h);

    const pillY = standingNamePillY({ actor: slot, zone: "treadmill", layout, walking: false });
    assert.ok(pillY >= tm.y + tm.h, `${width}px treadmill pill y ${pillY} overlaps treadmill bottom ${tm.y + tm.h}`);
    assert.ok(pillY + NAME_PILL_HEIGHT <= lounge.y + lounge.h, `${width}px treadmill pill escapes lounge bounds`);

    assert.equal(
      isSegmentBlocked(graph, { x: tm.x - 10, y: tm.y + Math.round(tm.h * .5) }, { x: slot.x, y: tm.y + Math.round(tm.h * .5) }),
      true,
      `${width}px horizontal cut through treadmill console must be blocked`,
    );
    assert.equal(
      isSegmentBlocked(graph, { x: slot.x, y: tm.y + tm.h + 12 }, { x: slot.x, y: slot.y }),
      true,
      `${width}px bottom-up cut through treadmill belt deck must be blocked`,
    );

    const allObstacles = [
      ...graph.officeObstacles,
      ...graph.decisionObstacles,
      ...graph.loungeObstacles,
      ...graph.smokingObstacles,
      ...graph.washroomObstacles,
    ];
    const toTm = routeToPoint(graph, layout.desks[0].seatEntry, layout.desks[0].id, "treadmill", slot);
    const backTm = routeToPoint(graph, slot, "treadmill", layout.desks[0].id, layout.desks[0].seatEntry);
    for (const path of [toTm, backTm]) {
      assert.ok(path && path.length >= 2 && isOrthogonalPath(path) && !hitsSolidWall(graph, path));
      for (const obs of allObstacles) assert.equal(intersectsRect(path, obs), false, `${width}px treadmill path crosses ${obs.kind}`);
    }
  }
});

function assertPillsValid(resolved, expectedOrder = null) {
  const gapOverlap = (a, b) => (
    a.x < b.x + b.w + NAME_PILL_GAP_X &&
    a.x + a.w + NAME_PILL_GAP_X > b.x &&
    a.y < b.y + b.h + NAME_PILL_GAP_Y &&
    a.y + a.h + NAME_PILL_GAP_Y > b.y
  );
  if (expectedOrder) assert.deepEqual(resolved.map((p) => p.text), expectedOrder);
  for (let i = 0; i < resolved.length; i += 1) {
    const a = resolved[i];
    if (a.bounds) {
      assert.ok(a.x >= a.bounds.x + NAME_PILL_MARGIN, `${a.text} x=${a.x} escapes left ${a.bounds.x + NAME_PILL_MARGIN}`);
      assert.ok(a.x + a.w <= a.bounds.x + a.bounds.w - NAME_PILL_MARGIN, `${a.text} right=${a.x + a.w} escapes ${a.bounds.x + a.bounds.w - NAME_PILL_MARGIN}`);
      assert.ok(a.y >= a.bounds.y + NAME_PILL_MARGIN, `${a.text} y=${a.y} escapes top ${a.bounds.y + NAME_PILL_MARGIN}`);
      assert.ok(a.y + a.h <= a.bounds.y + a.bounds.h - NAME_PILL_MARGIN, `${a.text} bottom=${a.y + a.h} escapes ${a.bounds.y + a.bounds.h - NAME_PILL_MARGIN}`);
    }
    for (let j = i + 1; j < resolved.length; j += 1) {
      const b = resolved[j];
      assert.equal(gapOverlap(a, b), false, `${a.text} (${a.x},${a.y},${a.w},${a.h}) collides with ${b.text} (${b.x},${b.y},${b.w},${b.h})`);
    }
  }
}

test("sofa and smoking two-person nonseated name pills resolve without overlap or room escape", () => {
  for (const [width, bots, vh] of [[1040, 6, 903], [700, 6, 820]]) {
    const layout = createOfficeLayout(width, bots, vh);

    // Sofa pair matching real occupant names ("需求调研", "Bots Creator").
    const sofaBounds = nonseatedPillBounds({ actor: layout.slots.sofa[0], zone: "sofa", layout, walking: false });
    const sofaInputs = [
      { text: "需求调研", w: 56, slot: layout.slots.sofa[0] },
      { text: "Bots Creator", w: 82, slot: layout.slots.sofa[1] },
    ].map(({ text, w, slot }) => Object.freeze({
      x: Math.round(slot.x - w / 2),
      y: standingNamePillY({ actor: slot, zone: "sofa", layout, walking: false }),
      w,
      h: NAME_PILL_HEIGHT,
      text,
      bounds: sofaBounds,
      zone: "sofa",
    }));
    const sofaResolved = resolveNamePillLayout(sofaInputs);
    assertPillsValid(sofaResolved, ["需求调研", "Bots Creator"]);
    assert.equal(sofaResolved[0].y, sofaResolved[1].y, `${width}px sofa pair should resolve on one below-sofa row`);
    assert.ok(sofaResolved[0].y > layout.fixtures.lounge.sofa.y + 22, `${width}px sofa pill jumped onto cushions`);

    // Smoking pair matching real occupant names ("前端设计", "个人助理").
    const smokeBounds = nonseatedPillBounds({ actor: layout.slots.smoking[0], zone: "smoking", layout, walking: false });
    const smokeInputs = [
      { text: "前端设计", w: 56, slot: layout.slots.smoking[0] },
      { text: "个人助理", w: 56, slot: layout.slots.smoking[1] },
    ].map(({ text, w, slot }) => Object.freeze({
      x: Math.round(slot.x - w / 2),
      y: standingNamePillY({ actor: slot, zone: "smoking", layout, walking: false }),
      w,
      h: NAME_PILL_HEIGHT,
      text,
      bounds: smokeBounds,
      zone: "smoking",
    }));
    const smokeResolved = resolveNamePillLayout(smokeInputs);
    assertPillsValid(smokeResolved, ["前端设计", "个人助理"]);
  }
});

test("coffee, decision, narrow vertical stagger, and pathological bounded name-pill fallback", () => {
  const layout = createOfficeLayout(1040, 6, 903);

  // Close coffee pair in lounge.
  const coffeeBounds = nonseatedPillBounds({ actor: layout.slots.coffee[0], zone: "coffee", layout, walking: false });
  const coffeeResolved = resolveNamePillLayout([
    Object.freeze({ x: Math.round(layout.slots.coffee[0].x - 36), y: standingNamePillY({ actor: layout.slots.coffee[0], zone: "coffee", layout }), w: 72, h: NAME_PILL_HEIGHT, text: "运维部署", bounds: coffeeBounds }),
    Object.freeze({ x: Math.round(layout.slots.coffee[1].x - 41), y: standingNamePillY({ actor: layout.slots.coffee[1], zone: "coffee", layout }), w: 82, h: NAME_PILL_HEIGHT, text: "Bots Creator", bounds: coffeeBounds }),
  ]);
  assertPillsValid(coffeeResolved, ["运维部署", "Bots Creator"]);

  // Close decision waiting queue (3 bots near center).
  const decBounds = nonseatedPillBounds({ actor: layout.slots.decision[0], zone: "decision", layout, walking: false });
  const decResolved = resolveNamePillLayout([
    Object.freeze({ x: Math.round(layout.slots.decision[0].x - 32), y: standingNamePillY({ actor: layout.slots.decision[0], zone: "decision", layout }), w: 64, h: NAME_PILL_HEIGHT, text: "需求调研", bounds: decBounds }),
    Object.freeze({ x: Math.round(layout.slots.decision[2].x - 41), y: standingNamePillY({ actor: layout.slots.decision[2], zone: "decision", layout }), w: 82, h: NAME_PILL_HEIGHT, text: "Bots Creator", bounds: decBounds }),
    Object.freeze({ x: Math.round(layout.slots.decision[1].x - 32), y: standingNamePillY({ actor: layout.slots.decision[1], zone: "decision", layout }), w: 64, h: NAME_PILL_HEIGHT, text: "前端设计", bounds: decBounds }),
  ]);
  assertPillsValid(decResolved, ["需求调研", "Bots Creator", "前端设计"]);

  // Narrow room / long-name conflict where horizontal pair push cannot fit -> vertical stagger downward first.
  const narrowBounds = { x: 10, y: 10, w: 130, h: 90 };
  const downStagger = resolveNamePillLayout([
    Object.freeze({ x: 20, y: 20, w: 80, h: NAME_PILL_HEIGHT, text: "LongAgentOne", bounds: narrowBounds }),
    Object.freeze({ x: 35, y: 20, w: 80, h: NAME_PILL_HEIGHT, text: "LongAgentTwo", bounds: narrowBounds }),
  ]);
  assertPillsValid(downStagger, ["LongAgentOne", "LongAgentTwo"]);
  assert.equal(downStagger[1].y, 20 + NAME_PILL_HEIGHT + 3);

  // Near bottom boundary -> downward stagger out of bounds, so falls back upward by -(h + 3).
  const upStagger = resolveNamePillLayout([
    Object.freeze({ x: 20, y: 74, w: 80, h: NAME_PILL_HEIGHT, text: "BottomOne", bounds: narrowBounds }),
    Object.freeze({ x: 35, y: 74, w: 80, h: NAME_PILL_HEIGHT, text: "BottomTwo", bounds: narrowBounds }),
  ]);
  assertPillsValid(upStagger, ["BottomOne", "BottomTwo"]);
  assert.ok(upStagger[1].y <= upStagger[0].y - (NAME_PILL_HEIGHT + 3));

  // Pathological tiny room where separation is mathematically impossible -> bounded least-overlap without escape.
  const tinyBounds = { x: 0, y: 0, w: 90, h: 42 };
  const pathological = resolveNamePillLayout([
    Object.freeze({ x: 10, y: 10, w: 80, h: NAME_PILL_HEIGHT, text: "GiantLabelA", bounds: tinyBounds }),
    Object.freeze({ x: 10, y: 10, w: 80, h: NAME_PILL_HEIGHT, text: "GiantLabelB", bounds: tinyBounds }),
    Object.freeze({ x: 10, y: 10, w: 80, h: NAME_PILL_HEIGHT, text: "GiantLabelC", bounds: tinyBounds }),
  ]);
  assert.equal(pathological.length, 3);
  for (const pill of pathological) {
    assert.ok(pill.x >= tinyBounds.x + NAME_PILL_MARGIN && pill.y >= tinyBounds.y + NAME_PILL_MARGIN);
    assert.ok(pill.y + pill.h <= tinyBounds.y + tinyBounds.h - NAME_PILL_MARGIN);
  }
});

test("name-pill resolver never mutates caller inputs and nonseated overlay plan renders pills after characters and before Needs-you bubbles", () => {
  const sharedBounds = Object.freeze({ x: 10, y: 10, w: 200, h: 120 });
  const input = Object.freeze([
    Object.freeze({ x: 40, y: 50, w: 68, h: NAME_PILL_HEIGHT, text: "Alpha", bounds: sharedBounds }),
    Object.freeze({ x: 60, y: 50, w: 68, h: NAME_PILL_HEIGHT, text: "Beta", bounds: sharedBounds }),
  ]);
  const resolved = resolveNamePillLayout(input);
  assert.deepEqual(input[0], { x: 40, y: 50, w: 68, h: NAME_PILL_HEIGHT, text: "Alpha", bounds: sharedBounds });
  assert.deepEqual(input[1], { x: 60, y: 50, w: 68, h: NAME_PILL_HEIGHT, text: "Beta", bounds: sharedBounds });
  assert.notEqual(resolved[0], input[0]);
  assert.notEqual(resolved[1], input[1]);
  assertPillsValid(resolved, ["Alpha", "Beta"]);

  assert.deepEqual(NONSEATED_OVERLAY_RENDER_PLAN, ["characters", "namePills", "decisionBubbles"]);
  const rendererSrc = readFileSync(new URL("../panel/renderer.js", import.meta.url), "utf8");
  const charsIdx = rendererSrc.indexOf("buildOfficeRenderOrder({ stations, walkers })");
  const pillsIdx = rendererSrc.indexOf("resolveNamePillLayout(pendingNamePills)");
  const bubbleIdx = rendererSrc.indexOf("drawBubble(ctx, bot, actor, layout, bot.decisionCount)");
  assert.ok(charsIdx > 0 && pillsIdx > charsIdx && bubbleIdx > pillsIdx);
});
