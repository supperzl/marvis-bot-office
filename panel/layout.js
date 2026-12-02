const GAP = 10;
const WIDE_MIN = 700;

export const EXTRA_ROOM_MIN_BUILDING_H = 960;
export const LEFT_ROOM_MINS = Object.freeze({
  decision: 216,
  lounge: 232,
  lower: 180,
  extra: 176,
});

export const DESK_GRID_CONFIG = Object.freeze({
  topPadding: 44,
  bottomPadding: 24,
  minCellHeight: 148,
  maxCellHeight: 250,
});

function normalizeViewportHeight(viewportHeightOrOptions) {
  if (typeof viewportHeightOrOptions === "number") {
    return Number.isFinite(viewportHeightOrOptions) && viewportHeightOrOptions > 0 ? Math.round(viewportHeightOrOptions) : 0;
  }
  if (viewportHeightOrOptions && typeof viewportHeightOrOptions === "object") {
    const raw = viewportHeightOrOptions.viewportHeight ?? viewportHeightOrOptions.availableHeight ?? 0;
    return Number.isFinite(Number(raw)) && Number(raw) > 0 ? Math.round(Number(raw)) : 0;
  }
  return 0;
}

function allocateHeights(total, ratios, mins) {
  const minSum = mins.reduce((sum, v) => sum + v, 0);
  const target = Math.max(minSum, Math.round(total));
  const heights = ratios.map((ratio, index) => Math.max(mins[index], Math.round(target * ratio)));
  let diff = target - heights.reduce((sum, v) => sum + v, 0);
  while (diff !== 0) {
    let progressed = false;
    for (let index = heights.length - 1; index >= 0 && diff !== 0; index -= 1) {
      if (diff > 0) {
        heights[index] += 1;
        diff -= 1;
        progressed = true;
      } else if (heights[index] > mins[index]) {
        const take = Math.min(-diff, heights[index] - mins[index]);
        heights[index] -= take;
        diff += take;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return heights;
}

function deskGrid(room, count, columns, { distribute = false } = {}) {
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  const rows = Math.max(1, Math.ceil(Math.max(1, safeCount) / columns));
  const slots = [];
  const usableW = Math.max(176, room.w - 56);
  const innerTop = room.y + DESK_GRID_CONFIG.topPadding;
  const minHeight = DESK_GRID_CONFIG.topPadding + DESK_GRID_CONFIG.bottomPadding + rows * DESK_GRID_CONFIG.minCellHeight;
  const roomHeight = Math.max(room.h || 0, minHeight);
  const innerHeight = Math.max(rows * DESK_GRID_CONFIG.minCellHeight, roomHeight - DESK_GRID_CONFIG.topPadding - DESK_GRID_CONFIG.bottomPadding);
  const cellH = distribute
    ? Math.min(DESK_GRID_CONFIG.maxCellHeight, Math.max(DESK_GRID_CONFIG.minCellHeight, innerHeight / rows))
    : DESK_GRID_CONFIG.minCellHeight;
  const bandOffset = distribute ? Math.max(0, (innerHeight - rows * cellH) / 2) : 0;
  for (let index = 0; index < safeCount; index += 1) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = room.x + 28 + ((column + .5) * usableW) / columns;
    const y = innerTop + bandOffset + (row + .5) * cellH;
    slots.push({ id: `desk:${index}`, index, row, column, x, y, front: { x, y: y + 54 }, side: { x: x - 54, y: y + 54 } });
  }
  return { slots, rows, cellH, innerTop, innerHeight, height: minHeight };
}

function buildDecisionFixtures(room) {
  const scale = Math.min(.44, room.w / 700);
  const centerX = room.x + room.w / 2;
  const deskY = room.y + Math.min(120, Math.max(98, Math.round(room.h * .45)));
  const chairOffsetX = Math.min(54, Math.max(36, Math.round(room.w * .165)));
  const visitorY = Math.min(room.y + room.h - 32, Math.round(deskY + 67));
  const slotY = Math.min(room.y + room.h - 46, Math.max(room.y + 148, visitorY - 8));
  const visitorChairs = [
    { x: Math.round(centerX - chairOffsetX), y: visitorY },
    { x: Math.round(centerX + chairOffsetX), y: visitorY },
  ];
  return { scale, centerX, deskY, chairOffsetX, visitorY, slotY, visitorChairs };
}

function buildSmokingFixtures(room, doorX) {
  const centerX = room.x + Math.round(room.w * .5);
  const benchW = Math.min(86, Math.max(64, room.w - 52));
  const benchH = 24;
  const benchX = Math.round(centerX - benchW / 2);
  const benchY = room.y + Math.round(room.h * .45);
  const tableRadius = 12;
  const tableX = Math.round(centerX);
  const tableY = Math.min(room.y + room.h - 48, benchY + benchH + 17);
  const fan = { x: room.x + room.w - 19, y: room.y + 46, size: 22 };
  const plant = { x: room.x + 22, y: room.y + 58, w: 20, h: 24 };
  const ashColumn = { x: room.x + 15, y: room.y + room.h - 38, w: 18, h: 28 };
  const trashBin = { x: room.x + 38, y: room.y + room.h - 28, w: 15, h: 18 };
  const purifier = { x: room.x + room.w - 32, y: room.y + room.h - 42, w: 22, h: 32 };
  const entryMat = { x: Math.round(doorX - 18), y: room.y + 4, w: 36, h: 11 };
  const slots = [
    { x: Math.round(centerX - benchW * .27), y: Math.round(benchY + 10) },
    { x: Math.round(centerX + benchW * .27), y: Math.round(benchY + 10) },
  ];
  const obstacles = [
    { kind: "side_table", x: tableX - tableRadius, y: tableY - tableRadius, w: tableRadius * 2, h: tableRadius * 2 },
    { kind: "ash_column", ...ashColumn },
    { kind: "trash_bin", ...trashBin },
    { kind: "air_purifier", ...purifier },
    { kind: "snake_plant", x: plant.x - 10, y: plant.y - 12, w: 20, h: 24 },
  ];
  return {
    bench: { x: benchX, y: benchY, w: benchW, h: benchH },
    table: { x: tableX, y: tableY, r: tableRadius },
    fan,
    plant,
    ashColumn,
    trashBin,
    purifier,
    entryMat,
    slots,
    obstacles,
  };
}

function buildWashroomFixtures(room, mode) {
  if (mode === "narrow") {
    const doorX = room.x + 42;
    const cubicleW = Math.max(88, Math.min(112, Math.round(room.w * .66)));
    const cubicleH = Math.min(86, Math.max(70, Math.round(room.h * .44)));
    const cubicle = { x: room.x + 6, y: room.y + room.h - cubicleH - 6, w: cubicleW, h: cubicleH };
    const vanityW = 24;
    const vanityH = Math.min(82, Math.max(54, cubicle.y - room.y - 42));
    const vanity = { kind: "sink_vanity", x: room.x + room.w - vanityW - 6, y: room.y + 34, w: vanityW, h: vanityH };
    const doorOpenLeft = Math.max(cubicle.x + 14, doorX - 20);
    const doorOpenRight = Math.min(cubicle.x + cubicle.w - 18, doorX + 20);
    const partitionSide = { kind: "cubicle_partition", x: cubicle.x + cubicle.w - 4, y: cubicle.y, w: 4, h: cubicle.h };
    const partitionLeft = { kind: "cubicle_partition", x: cubicle.x, y: cubicle.y, w: Math.max(8, doorOpenLeft - cubicle.x), h: 4 };
    const partitionFront = { kind: "cubicle_partition", x: doorOpenRight, y: cubicle.y, w: Math.max(12, cubicle.x + cubicle.w - doorOpenRight), h: 4 };
    const cubicleDoor = { x1: doorOpenLeft, x2: doorOpenRight, y: cubicle.y + 2, orientation: "top" };
    const bin = { x: cubicle.x + cubicle.w - 15, y: cubicle.y + cubicle.h - 14, r: 5.5 };
    const entryMat = { x: doorX - 16, y: room.y + 4, w: 32, h: 11 };
    const hub = { x: doorX, y: Math.max(room.y + 40, cubicle.y - 16) };
    const slot = { x: doorX, y: Math.round(cubicle.y + 26) };
    const partitionWalls = [
      [{ x: partitionSide.x + 2, y: partitionSide.y }, { x: partitionSide.x + 2, y: partitionSide.y + partitionSide.h }],
      [{ x: partitionLeft.x, y: partitionLeft.y + 2 }, { x: partitionLeft.x + partitionLeft.w, y: partitionLeft.y + 2 }],
      [{ x: partitionFront.x, y: partitionFront.y + 2 }, { x: partitionFront.x + partitionFront.w, y: partitionFront.y + 2 }],
    ];
    return {
      mode,
      cubicle,
      vanity,
      aisleY: hub.y,
      partitionSide,
      partitionLeft,
      partitionFront,
      cubicleDoor,
      bin,
      entryMat,
      hub,
      slot,
      partitionWalls,
      obstacles: [vanity, partitionSide, partitionLeft, partitionFront],
    };
  }

  const cubicleW = Math.max(76, Math.min(102, Math.round(room.w * .65)));
  const cubicleH = Math.min(92, Math.max(70, Math.round(room.h * .40)));
  const cubicle = { x: room.x + 6, y: room.y + 34, w: cubicleW, h: cubicleH };
  const vanityH = 26;
  const vanity = { kind: "sink_vanity", x: room.x + 12, y: room.y + room.h - vanityH - 6, w: room.w - 26, h: vanityH };
  const aisleY = Math.round((cubicle.y + cubicle.h + vanity.y) / 2);
  const doorWingW = Math.round(cubicle.w * .44);
  const partitionSide = { kind: "cubicle_partition", x: cubicle.x + cubicle.w - 4, y: cubicle.y, w: 4, h: cubicle.h };
  const partitionFront = { kind: "cubicle_partition", x: cubicle.x, y: cubicle.y + cubicle.h - 4, w: doorWingW, h: 4 };
  const cubicleDoor = { x1: cubicle.x + doorWingW, x2: cubicle.x + cubicle.w - 4, y: cubicle.y + cubicle.h - 2, orientation: "bottom" };
  const doorCenterX = Math.round((cubicleDoor.x1 + cubicleDoor.x2) / 2);
  const bin = { x: cubicle.x + 12, y: cubicle.y + cubicle.h - 14, r: 5.5 };
  const entryMat = { x: room.x + room.w - 17, y: aisleY - 14, w: 12, h: 28 };
  const hub = { x: doorCenterX, y: aisleY };
  const slot = { x: doorCenterX, y: Math.round(cubicle.y + cubicle.h - 22) };
  const partitionWalls = [
    [{ x: partitionSide.x + 2, y: partitionSide.y }, { x: partitionSide.x + 2, y: partitionSide.y + partitionSide.h }],
    [{ x: partitionFront.x, y: partitionFront.y + 2 }, { x: partitionFront.x + partitionFront.w, y: partitionFront.y + 2 }],
  ];
  return {
    mode,
    cubicle,
    vanity,
    aisleY,
    partitionSide,
    partitionLeft: null,
    partitionFront,
    cubicleDoor,
    bin,
    entryMat,
    hub,
    slot,
    partitionWalls,
    obstacles: [vanity, partitionSide, partitionFront],
  };
}

function roomSlots(rooms, fixtures) {
  const { decision, lounge, extra } = rooms;
  const decFix = fixtures.decision;
  const backRowY = Math.min(decision.y + decision.h - 22, decFix.slotY + 34);
  const leftX = decFix.visitorChairs[0].x;
  const rightX = decFix.visitorChairs[1].x;
  const centerX = Math.round(decFix.centerX);
  const slots = {
    decision: [
      { x: leftX, y: decFix.slotY },
      { x: rightX, y: decFix.slotY },
      { x: centerX, y: Math.min(decFix.slotY + 12, decision.y + decision.h - 32) },
      { x: leftX, y: backRowY },
      { x: centerX, y: backRowY },
      { x: rightX, y: backRowY },
    ],
    coffee: [{ x: lounge.x + 53, y: lounge.y + 132 }, { x: lounge.x + 105, y: lounge.y + 132 }],
    sofa: [{ x: lounge.x + 58, y: lounge.y + lounge.h - 79 }, { x: lounge.x + 112, y: lounge.y + lounge.h - 79 }],
    treadmill: [{ x: lounge.x + lounge.w - 90, y: lounge.y + lounge.h - 62 }],
    smoking: fixtures.smoking.slots,
    washroom: [fixtures.washroom.slot],
  };
  if (extra) {
    const cx = Math.round(extra.x + extra.w * .38);
    const cy = Math.round(extra.y + Math.min(extra.h * .56, 106));
    slots.extra = [
      { x: cx - 36, y: cy },
      { x: cx + 36, y: cy },
      { x: Math.round(extra.x + extra.w - 52), y: Math.round(extra.y + extra.h - 28) },
    ];
  }
  return slots;
}

function wideLayout(width, botCount, viewportHeight = 0) {
  const margin = 16;
  const leftW = Math.max(260, Math.min(350, Math.round(width * .38)));
  const corridorW = 26;
  const officeX = margin + leftW + corridorW;
  const officeW = width - officeX - margin;
  const columns = botCount >= 7 && officeW >= 470 ? 3 : 2;
  const rows = Math.max(1, Math.ceil(Math.max(1, botCount) / columns));
  const minOfficeH = DESK_GRID_CONFIG.topPadding + DESK_GRID_CONFIG.bottomPadding + rows * DESK_GRID_CONFIG.minCellHeight;
  const minLeft3 = LEFT_ROOM_MINS.decision + LEFT_ROOM_MINS.lounge + LEFT_ROOM_MINS.lower + GAP * 2;
  const minLeft4 = minLeft3 + GAP + LEFT_ROOM_MINS.extra;
  const availableH = viewportHeight > 0 ? Math.max(0, viewportHeight - margin * 2) : 0;
  const prelimH = Math.max(minLeft3, minOfficeH, availableH);
  const hasExtra = botCount >= 10 || prelimH >= EXTRA_ROOM_MIN_BUILDING_H;
  const minRequiredH = Math.max(hasExtra ? minLeft4 : minLeft3, minOfficeH);
  const buildingH = Math.max(minRequiredH, availableH);

  let decisionH;
  let loungeH;
  let lowerH;
  let extraH = 0;
  if (hasExtra) {
    [decisionH, loungeH, lowerH, extraH] = allocateHeights(
      buildingH - GAP * 3,
      [.25, .31, .23, .21],
      [LEFT_ROOM_MINS.decision, LEFT_ROOM_MINS.lounge, LEFT_ROOM_MINS.lower, LEFT_ROOM_MINS.extra],
    );
  } else {
    [decisionH, loungeH, lowerH] = allocateHeights(
      buildingH - GAP * 2,
      [.31, .39, .30],
      [LEFT_ROOM_MINS.decision, LEFT_ROOM_MINS.lounge, LEFT_ROOM_MINS.lower],
    );
  }

  const decision = { x: margin, y: margin, w: leftW, h: decisionH };
  const lounge = { x: margin, y: decision.y + decision.h + GAP, w: leftW, h: loungeH };
  const smokingW = Math.round((leftW - GAP) * .54);
  const smoking = { x: margin, y: lounge.y + lounge.h + GAP, w: smokingW, h: lowerH };
  const restroom = { x: smoking.x + smoking.w + GAP, y: smoking.y, w: leftW - smokingW - GAP, h: lowerH };
  const extra = hasExtra ? { x: margin, y: smoking.y + smoking.h + GAP, w: leftW, h: extraH } : null;
  const office = { x: officeX, y: margin, w: officeW, h: buildingH };
  const grid = deskGrid(office, botCount, columns, { distribute: true });
  const rooms = { decision, lounge, smoking, restroom, extra, office };
  const fixtures = {
    decision: buildDecisionFixtures(decision),
    smoking: buildSmokingFixtures(smoking, smoking.x + smoking.w - 42),
    washroom: buildWashroomFixtures(restroom, "wide"),
  };
  return {
    mode: "wide",
    width,
    buildingH,
    height: buildingH + margin * 2,
    deskColumns: columns,
    rooms,
    fixtures,
    obstacles: {
      smoking: fixtures.smoking.obstacles,
      washroom: fixtures.washroom.obstacles,
    },
    slots: roomSlots(rooms, fixtures),
    desks: grid.slots,
    hall: {
      x: margin + leftW + corridorW / 2,
      top: decision.y + Math.round(decision.h * .5),
      mid: lounge.y + Math.round(lounge.h * .46),
      bot: fixtures.washroom.aisleY,
      extra: extra ? extra.y + Math.round(extra.h * .5) : null,
    },
  };
}

function narrowLayout(width, botCount, viewportHeight = 0) {
  const margin = 14;
  const fullW = width - margin * 2;
  const decisionMin = 214;
  const rows = Math.max(1, Math.ceil(Math.max(1, botCount) / 2));
  const officeMin = Math.max(320, DESK_GRID_CONFIG.topPadding + DESK_GRID_CONFIG.bottomPadding + rows * DESK_GRID_CONFIG.minCellHeight);
  const loungeMin = 226;
  const lowerMin = 180;
  const baseH = decisionMin + officeMin + loungeMin + lowerMin + GAP * 3;
  const availableH = viewportHeight > 0 ? Math.max(0, viewportHeight - margin * 2) : 0;
  const buildingH = Math.max(baseH, availableH);
  const [decisionH, officeH, loungeH, lowerH] = buildingH > baseH
    ? allocateHeights(buildingH - GAP * 3, [.20, .42, .21, .17], [decisionMin, officeMin, loungeMin, lowerMin])
    : [decisionMin, officeMin, loungeMin, lowerMin];

  const decision = { x: margin, y: margin, w: fullW, h: decisionH };
  const office = { x: margin, y: decision.y + decision.h + GAP, w: fullW, h: officeH };
  const grid = deskGrid(office, botCount, 2, { distribute: officeH > officeMin });
  const lounge = { x: margin, y: office.y + office.h + GAP, w: fullW, h: loungeH };
  const smokingW = Math.round((fullW - GAP) * .52);
  const smoking = { x: margin, y: lounge.y + lounge.h + GAP, w: smokingW, h: lowerH };
  const restroom = { x: margin + smokingW + GAP, y: smoking.y, w: fullW - smokingW - GAP, h: lowerH };
  const rooms = { decision, lounge, smoking, restroom, extra: null, office };
  const fixtures = {
    decision: buildDecisionFixtures(decision),
    smoking: buildSmokingFixtures(smoking, smoking.x + smoking.w - 38),
    washroom: buildWashroomFixtures(restroom, "narrow"),
  };
  return {
    mode: "narrow",
    width,
    buildingH,
    height: restroom.y + restroom.h + margin,
    deskColumns: 2,
    rooms,
    fixtures,
    obstacles: {
      smoking: fixtures.smoking.obstacles,
      washroom: fixtures.washroom.obstacles,
    },
    slots: roomSlots(rooms, fixtures),
    desks: grid.slots,
    hall: {
      x: margin + fullW / 2,
      top: decision.y + decision.h + GAP / 2,
      mid: office.y + office.h + GAP / 2,
      bot: lounge.y + lounge.h + GAP / 2,
      extra: null,
    },
  };
}

export function roomSlotPoint(layout, zone, slot = 0) {
  const list = layout?.slots?.[zone] || [];
  return list[list.length ? Math.max(0, slot) % list.length : 0] || null;
}

export function createOfficeLayout(width, botCount, viewportHeightOrOptions = 0) {
  const safeWidth = Math.max(320, Math.round(Number(width) || 320));
  const safeCount = Math.max(0, Math.round(Number(botCount) || 0));
  const viewportHeight = normalizeViewportHeight(viewportHeightOrOptions);
  return safeWidth >= WIDE_MIN ? wideLayout(safeWidth, safeCount, viewportHeight) : narrowLayout(safeWidth, safeCount, viewportHeight);
}

export { WIDE_MIN };
