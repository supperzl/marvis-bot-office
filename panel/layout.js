const GAP = 10;
const WIDE_MIN = 700;

export const BUILDING_SHELL_CONFIG = Object.freeze({
  outerInset: 7,
  outerRadius: 14,
  roomRadius: 8,
});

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

// Derived directly from panel/assets/atlas.json prop dimensions and renderer stationBounds scales.
export const STATION_METRICS = Object.freeze({
  ordinary: Object.freeze({
    scale: 0.44,
    deskW: 268 * 0.44,
    deskH: 154 * 0.44,
    chairW: 91 * 0.44,
    chairH: 135 * 0.44,
    screenW: 105 * 0.44,
    screenH: 68 * 0.44,
    chairTopRatio: 0.48,
    screenOffsetRatio: 0.25,
  }),
  boss: Object.freeze({
    scale: 0.42,
    deskW: 268 * 0.42,
    deskH: 187 * 0.42,
    chairW: 111 * 0.42,
    chairH: 137 * 0.42,
    screenW: 105 * 0.42,
    screenH: 68 * 0.42,
    chairTopRatio: 0.56,
    screenOffsetRatio: 0.04,
  }),
});

export function deskStationMetrics(desk, boss = false) {
  const spec = boss ? STATION_METRICS.boss : STATION_METRICS.ordinary;
  const top = desk.y - spec.deskH / 2;
  const deskBottom = desk.y + spec.deskH / 2;
  const screenTop = top - spec.deskH * spec.screenOffsetRatio;
  const chairTop = top + spec.deskH * spec.chairTopRatio;
  const chairBottom = chairTop + spec.chairH;
  return {
    scale: spec.scale,
    left: desk.x - spec.deskW / 2,
    right: desk.x + spec.deskW / 2,
    top,
    deskBottom,
    screenTop,
    chairTop,
    chairBottom,
  };
}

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

function rectsOverlap(a, b, pad = 0) {
  return (
    a.x - pad < b.x + b.w &&
    a.x + a.w + pad > b.x &&
    a.y - pad < b.y + b.h &&
    a.y + a.h + pad > b.y
  );
}

function buildShell(rooms) {
  const list = Object.values(rooms).filter(Boolean);
  const left = Math.min(...list.map((r) => r.x));
  const top = Math.min(...list.map((r) => r.y));
  const right = Math.max(...list.map((r) => r.x + r.w));
  const bottom = Math.max(...list.map((r) => r.y + r.h));
  const inset = BUILDING_SHELL_CONFIG.outerInset;
  return {
    x: left - inset,
    y: top - inset,
    w: (right - left) + inset * 2,
    h: (bottom - top) + inset * 2,
    inset,
    outerRadius: BUILDING_SHELL_CONFIG.outerRadius,
    roomRadius: BUILDING_SHELL_CONFIG.roomRadius,
  };
}

function deskGrid(room, count, columns, { distribute = false, mode = "wide" } = {}) {
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  const rows = Math.max(1, Math.ceil(Math.max(1, safeCount) / columns));
  const slots = [];
  const rowAisles = [];
  const usableW = Math.max(176, room.w - 56);
  const innerTop = room.y + DESK_GRID_CONFIG.topPadding;
  const minHeight = DESK_GRID_CONFIG.topPadding + DESK_GRID_CONFIG.bottomPadding + rows * DESK_GRID_CONFIG.minCellHeight;
  const roomHeight = Math.max(room.h || 0, minHeight);
  const innerHeight = Math.max(rows * DESK_GRID_CONFIG.minCellHeight, roomHeight - DESK_GRID_CONFIG.topPadding - DESK_GRID_CONFIG.bottomPadding);
  const cellH = distribute
    ? Math.min(DESK_GRID_CONFIG.maxCellHeight, Math.max(DESK_GRID_CONFIG.minCellHeight, innerHeight / rows))
    : DESK_GRID_CONFIG.minCellHeight;
  const bandOffset = distribute ? Math.max(0, (innerHeight - rows * cellH) / 2) : 0;
  const ordRel = deskStationMetrics({ x: 0, y: 0 }, false);
  const bossRel = deskStationMetrics({ x: 0, y: 0 }, true);
  // Ensure standing foot baseline (seatEntryY + 20) strictly clears both chairBottom and tableBottom,
  // while leaving at least 3px below seatEntry to approach/depart along the row aisle cleanly above next row's tableTop.
  const minSeatEntryOffset = Math.ceil(Math.max(46, Math.floor(Math.max(ordRel.chairBottom, bossRel.chairBottom) - 19)));
  const minAisleOffset = Math.max(71, minSeatEntryOffset + 6);
  const maxSafeNextRowAisleOffset = Math.floor(cellH - 75);
  const aisleOffset = Math.round(Math.min(maxSafeNextRowAisleOffset, Math.min(82, Math.max(minAisleOffset, 64 + (cellH - 134) / 2))));
  const safetyHalfW = Math.min(59, Math.max(46, Math.floor((usableW / columns) / 2) - 1));
  const maxSafeTableHalfW = Math.max(58, Math.floor((usableW / columns) / 2) - 11);
  const centerX = room.x + room.w / 2;

  for (let index = 0; index < safeCount; index += 1) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = room.x + 28 + ((column + .5) * usableW) / columns;
    const y = innerTop + bandOffset + (row + .5) * cellH;
    const aisleY = Math.min(room.y + room.h - 14, Math.round(y + aisleOffset));
    const seatEntryY = Math.min(aisleY - 4, Math.round(y + minSeatEntryOffset));
    const seatEntry = { x: Math.round(x), y: seatEntryY };
    const sideX = mode === "wide"
      ? Math.max(room.x + 12, Math.round(x - 54))
      : x < centerX
        ? Math.round(x + Math.min(28, (centerX - x) / 2))
        : Math.round(x - Math.min(28, (x - centerX) / 2));
    const ordM = deskStationMetrics({ x, y }, false);
    const bossM = deskStationMetrics({ x, y }, true);
    const activeM = index === 0 ? bossM : ordM;
    const tableHalfW = Math.min(Math.ceil(Math.max(58, activeM.right - x)), maxSafeTableHalfW);
    const tableTop = Math.floor(Math.min(y - 52, ordM.screenTop, bossM.screenTop));
    const tableBottom = Math.ceil(Math.max(y + 40, ordM.deskBottom, bossM.deskBottom));
    const tableRect = {
      kind: "desk_table",
      deskId: `desk:${index}`,
      index,
      row,
      column,
      x: Math.round(x - tableHalfW),
      y: tableTop,
      w: tableHalfW * 2,
      h: tableBottom - tableTop,
    };
    const safetyRect = {
      deskId: `desk:${index}`,
      index,
      row,
      column,
      x: Math.round(x - safetyHalfW),
      y: Math.round(y - 68),
      w: safetyHalfW * 2,
      h: 131,
    };
    if (!rowAisles.some((entry) => entry.row === row)) rowAisles.push({ row, y: aisleY });
    slots.push({
      id: `desk:${index}`,
      index,
      row,
      column,
      x,
      y,
      aisleY,
      seatEntry,
      tableRect,
      front: { x: Math.round(x), y: aisleY },
      side: { x: sideX, y: aisleY },
      safetyRect,
    });
  }
  rowAisles.sort((a, b) => a.row - b.row);
  return { slots, rows, rowAisles, cellH, innerTop, innerHeight, height: minHeight };
}

function buildOfficeFixtures(room, desks, rowAisles, mode, hallX) {
  const protectedRects = [
    { x: room.x, y: room.y, w: room.w, h: 36 }, // header title & bot count badges
  ];
  for (const desk of desks) {
    protectedRects.push(desk.safetyRect);
    protectedRects.push({
      x: Math.round(desk.x) - 8,
      y: Math.round(desk.y),
      w: 16,
      h: Math.max(8, desk.aisleY - Math.round(desk.y) + 6),
    });
  }
  for (const aisle of rowAisles) {
    const rowDesks = desks.filter((d) => d.row === aisle.row);
    if (!rowDesks.length) continue;
    const minX = mode === "wide" ? room.x : Math.min(...rowDesks.map((d) => Math.round(d.x))) - 10;
    const maxX = Math.max(...rowDesks.map((d) => Math.round(d.x))) + 10;
    protectedRects.push({ x: minX, y: aisle.y - 8, w: Math.max(16, maxX - minX), h: 16 });
  }
  if (mode === "narrow") {
    protectedRects.push({ x: Math.round(hallX) - 14, y: room.y, w: 28, h: room.h });
  }

  const innerBounds = { x: room.x + 8, y: room.y + 8, w: room.w - 16, h: room.h - 16 };
  const decor = [];
  const tryAdd = (candidate) => {
    if (
      candidate.x < innerBounds.x ||
      candidate.y < innerBounds.y ||
      candidate.x + candidate.w > innerBounds.x + innerBounds.w ||
      candidate.y + candidate.h > innerBounds.y + innerBounds.h
    ) {
      return false;
    }
    if (protectedRects.some((rect) => rectsOverlap(candidate, rect, 4))) return false;
    if (decor.some((rect) => rectsOverlap(candidate, rect, 6))) return false;
    decor.push(candidate);
    return true;
  };

  tryAdd({ kind: "plant_ficus", x: room.x + room.w - 30, y: room.y + 40, w: 20, h: 24 });
  tryAdd({ kind: "plant_snake", x: room.x + room.w - 32, y: room.y + room.h - 34, w: 20, h: 24 });
  tryAdd({ kind: "plant_fern", x: room.x + 12, y: room.y + room.h - 32, w: 22, h: 22 });

  if (mode === "wide") {
    const credenzaPlaced = tryAdd({
      kind: "credenza",
      x: room.x + room.w - 28,
      y: room.y + Math.round(room.h * .42),
      w: 18,
      h: 64,
    });
    if (!credenzaPlaced) {
      tryAdd({
        kind: "credenza",
        x: room.x + room.w - 108,
        y: room.y + room.h - 28,
        w: 62,
        h: 18,
      });
    }
  }

  const wallArtRect = room.w >= 380
    ? { kind: "wall_art", x: Math.round(room.x + room.w * .5 - 30), y: room.y + 11, w: 60, h: 14 }
    : null;
  const wallArt = wallArtRect && !desks.some((d) => rectsOverlap(wallArtRect, d.safetyRect, 4))
    ? wallArtRect
    : null;

  return {
    decor,
    wallArt,
    obstacles: decor.map((d) => ({ kind: d.kind, x: d.x, y: d.y, w: d.w, h: d.h })),
  };
}

function buildDecisionFixtures(room) {
  const scale = Math.min(.44, room.w / 700);
  const centerX = room.x + room.w / 2;
  const deskY = room.y + Math.min(112, Math.max(96, Math.round(room.h * .42)));
  const deskW = Math.round(268 * scale);
  const deskH = Math.round(187 * scale);
  const bossDesk = {
    kind: "boss_desk",
    x: Math.round(centerX - deskW / 2),
    y: Math.round(deskY - deskH * .34),
    w: deskW,
    h: deskH,
  };
  const bossDeskBottom = bossDesk.y + bossDesk.h;
  const chairOffsetX = Math.min(54, Math.max(36, Math.round(room.w * .165)));
  const visitorY = Math.min(room.y + room.h - 24, Math.max(bossDeskBottom + 36, room.y + room.h - 30));
  const visitorChairs = [
    { x: Math.round(centerX - chairOffsetX), y: visitorY },
    { x: Math.round(centerX + chairOffsetX), y: visitorY },
  ];
  const visitorChairRects = visitorChairs.map((c) => ({
    kind: "visitor_chair",
    x: c.x - 12,
    y: c.y - 9,
    w: 24,
    h: 18,
  }));
  const channelY = Math.round((bossDeskBottom + (visitorY - 9)) / 2);
  const shelfW = Math.min(168, Math.max(116, room.w - 116));
  const plant = { kind: "decision_plant", x: room.x + 18, y: room.y + 44, w: 26, h: 36 };
  const shelf = { kind: "decision_shelf", x: Math.round(centerX - shelfW / 2), y: room.y + 40, w: shelfW, h: 20 };
  const sideboard = room.w >= 280 && room.h >= 214
    ? { kind: "decision_sideboard", x: room.x + 14, y: room.y + room.h - 46, w: 22, h: 28 }
    : null;
  const obstacles = [bossDesk, ...visitorChairRects, plant, shelf, ...(sideboard ? [sideboard] : [])];
  const slotXSpread = Math.min(Math.round(chairOffsetX * 1.45), Math.round(room.w * .27));
  const slots = [
    { x: Math.round(centerX - chairOffsetX), y: channelY, facing: -1 },
    { x: Math.round(centerX + chairOffsetX), y: channelY, facing: 1 },
    { x: Math.round(centerX), y: channelY, facing: 1 },
    { x: Math.round(centerX - slotXSpread), y: channelY, facing: -1 },
    { x: Math.round(centerX - 18), y: channelY, facing: -1 },
    { x: Math.round(centerX + slotXSpread), y: channelY, facing: 1 },
  ];
  return {
    scale,
    centerX,
    deskY,
    bossDesk,
    chairOffsetX,
    visitorY,
    channelY,
    slotY: channelY,
    visitorChairs,
    plant,
    shelf,
    sideboard,
    slots,
    obstacles,
  };
}

function buildLoungeFixtures(room, mode, doorSmokingX, doorRestroomX) {
  if (mode === "narrow") {
    const barScale = .45;
    const barW = Math.round(227 * barScale);
    const barH = Math.round(144 * barScale);
    const bar = { kind: "water_bar", x: room.x + 16, y: room.y + 38, w: barW, h: barH };
    const appliances = { kind: "appliances", x: room.x + room.w - 94, y: room.y + 35, w: 72, h: 53 };
    const treadmillScale = .42;
    const treadmillW = Math.round(162 * treadmillScale);
    const treadmillH = Math.round(130 * treadmillScale);
    const treadmillX = Math.max(doorRestroomX + 14, room.x + room.w - treadmillW - 12);
    const treadmill = {
      kind: "treadmill",
      x: treadmillX,
      y: room.y + room.h - treadmillH - 24,
      w: treadmillW,
      h: treadmillH,
    };
    const rack = { kind: "gym_rack", x: room.x + 16, y: room.y + room.h - 58, w: 20, h: 48 };
    const loungeDoorY = room.y + 118;
    const coffeeLaneY = loungeDoorY;
    const sofaLaneY = room.y + 144;
    const barCenterX = Math.round(bar.x + bar.w / 2);
    const sofaCenterX = room.x + 84;
    const coffeeSlots = [
      { x: Math.round(room.x + 54), y: coffeeLaneY, facing: -1 },
      { x: Math.round(room.x + 98), y: coffeeLaneY, facing: 1 },
    ];
    const sofaSlots = [
      { x: Math.round(room.x + 60), y: sofaLaneY, facing: -1 },
      { x: Math.round(room.x + 106), y: sofaLaneY, facing: 1 },
    ];
    const treadmillSlot = {
      x: Math.round(treadmill.x + treadmill.w * .64),
      y: Math.round(treadmill.y + treadmill.h * .64 - 20),
      facing: 1,
    };
    const consoleW = Math.round(treadmill.w * .44);
    const treadmillObstacles = [
      { kind: "treadmill_console", x: treadmill.x, y: treadmill.y, w: consoleW, h: treadmill.h },
      { kind: "treadmill_deck", x: treadmill.x + consoleW, y: treadmillSlot.y + 4, w: treadmill.w - consoleW, h: Math.max(8, (treadmill.y + treadmill.h) - (treadmillSlot.y + 4)) },
    ];
    const coffeeNode = { x: Math.round(room.x + 76), y: coffeeLaneY };
    const obstacles = [bar, appliances, rack, ...treadmillObstacles];
    return {
      mode,
      barScale,
      treadmillScale,
      bar,
      barStoolsY: bar.y + bar.h + 9,
      appliances,
      treadmill,
      rack,
      sofa: null,
      coffeeTable: null,
      plant: null,
      spineX: Math.round(room.x + room.w / 2),
      loungeDoorY,
      coffeeLaneY,
      sofaLaneY,
      barCenterX,
      sofaCenterX,
      sofaApproachY: null,
      coffeeNode,
      coffeeSlots,
      sofaSlots,
      treadmillSlot,
      obstacles,
    };
  }

  const spineX = doorSmokingX;
  const leftLaneMaxX = spineX - 10;
  const barScale = Math.min(.56, Math.max(.36, (leftLaneMaxX - (room.x + 16)) / 227));
  const barW = Math.round(227 * barScale);
  const barH = Math.round(144 * barScale);
  const bar = { x: room.x + 16, y: room.y + 40, w: barW, h: barH };
  const appliances = { kind: "appliances", x: Math.max(spineX + 18, room.x + room.w - 125), y: room.y + 35, w: 112, h: 53 };
  const maxTreadSpace = Math.max(66, room.x + room.w - (spineX + 42));
  const treadmillScale = Math.min(.54, Math.max(.40, maxTreadSpace / 162));
  const treadmillW = Math.round(162 * treadmillScale);
  const treadmillH = Math.round(130 * treadmillScale);
  const treadmill = {
    x: room.x + room.w - treadmillW - 18,
    y: room.y + room.h - treadmillH - 24,
    w: treadmillW,
    h: treadmillH,
  };
  const rack = { kind: "gym_rack", x: Math.max(spineX + 14, treadmill.x - 24), y: treadmill.y - 3, w: 20, h: 56 };
  const tableR = Math.min(13, Math.max(8, Math.round((leftLaneMaxX - room.x) * .09)));
  const sofaW = Math.min(80, Math.max(46, leftLaneMaxX - (room.x + 30) - tableR * 2 - 8));
  const sofa = { kind: "sofa", x: room.x + 30, y: room.y + room.h - 62, w: sofaW, h: 42 };
  const coffeeTable = { x: sofa.x + sofa.w + tableR + 4, y: sofa.y + 24, r: tableR };
  const plant = { x: room.x + 18, y: sofa.y + 20, w: 16, h: 18 };
  const loungeDoorY = Math.round(Math.max(appliances.y + appliances.h + 16, Math.min(rack.y - 14, room.y + room.h * .48)));
  const barCenterX = Math.round(bar.x + bar.w / 2);
  const sofaCenterX = Math.round(sofa.x + sofa.w / 2);
  const coffeeLaneY = Math.round(bar.y + bar.h + 24);
  const sofaLaneY = Math.round(sofa.y + 20);
  const sofaApproachY = Math.round(sofa.y + sofa.h + 6);
  const coffeeNode = { x: Math.round(bar.x + bar.w * .52), y: coffeeLaneY };
  const coffeeSlots = [
    { x: Math.round(bar.x + bar.w * .28), y: coffeeLaneY, facing: -1 },
    { x: Math.round(bar.x + bar.w * .74), y: coffeeLaneY, facing: 1 },
  ];
  const sofaSlots = [
    { x: Math.round(sofa.x + sofa.w * .24), y: sofaLaneY, facing: -1 },
    { x: Math.round(sofa.x + sofa.w * .76), y: sofaLaneY, facing: 1 },
  ];
  const treadmillSlot = {
    x: Math.round(treadmill.x + treadmill.w * .64),
    y: Math.round(treadmill.y + treadmill.h * .64 - 20),
    facing: 1,
  };
  const consoleW = Math.round(treadmill.w * .44);
  const treadmillObstacles = [
    { kind: "treadmill_console", x: treadmill.x, y: treadmill.y, w: consoleW, h: treadmill.h },
    { kind: "treadmill_deck", x: treadmill.x + consoleW, y: treadmillSlot.y + 4, w: treadmill.w - consoleW, h: Math.max(8, (treadmill.y + treadmill.h) - (treadmillSlot.y + 4)) },
  ];
  const sofaObstacles = [
    { kind: "sofa", x: sofa.x, y: sofa.y, w: sofa.w, h: 18 },
    { kind: "sofa_arm_left", x: sofa.x, y: sofa.y, w: 7, h: sofa.h },
    { kind: "sofa_arm_right", x: sofa.x + sofa.w - 7, y: sofa.y, w: 7, h: sofa.h },
  ];
  const obstacles = [
    { kind: "water_bar", x: bar.x, y: bar.y, w: bar.w, h: bar.h + 16 },
    appliances,
    rack,
    ...sofaObstacles,
    ...treadmillObstacles,
    { kind: "coffee_table", x: coffeeTable.x - coffeeTable.r, y: coffeeTable.y - coffeeTable.r, w: coffeeTable.r * 2, h: coffeeTable.r * 2 },
    { kind: "lounge_plant", x: plant.x - 8, y: plant.y - 9, w: 16, h: 18 },
  ];
  return {
    mode,
    barScale,
    treadmillScale,
    bar,
    barStoolsY: bar.y + bar.h + 9,
    appliances,
    treadmill,
    rack,
    sofa,
    coffeeTable,
    plant,
    spineX,
    loungeDoorY,
    coffeeLaneY,
    sofaLaneY,
    barCenterX,
    sofaCenterX,
    sofaApproachY,
    coffeeNode,
    coffeeSlots,
    sofaSlots,
    treadmillSlot,
    obstacles,
  };
}

function buildSmokingFixtures(room, doorX) {
  const centerX = room.x + Math.round(room.w * .46);
  const benchW = Math.min(82, Math.max(58, room.w - 56));
  const benchH = 22;
  const benchX = Math.max(room.x + 12, Math.min(doorX - benchW - 10, Math.round(centerX - benchW / 2)));
  const benchY = room.y + Math.round(room.h * .41);
  const slotY = benchY + benchH + 10;
  const tableRadius = 11;
  const tableX = Math.round(benchX + benchW / 2);
  const tableY = Math.min(room.y + room.h - 46, slotY + 23);
  const fan = { x: room.x + room.w - 15, y: room.y + 46, size: 18 };
  const plant = { x: room.x + 20, y: room.y + 56, w: 18, h: 22 };
  const ashColumn = { x: room.x + 14, y: room.y + room.h - 36, w: 16, h: 26 };
  const trashBin = { x: room.x + 35, y: room.y + room.h - 26, w: 14, h: 16 };
  const purifier = { x: room.x + room.w - 30, y: Math.max(slotY + 18, room.y + room.h - 40), w: 20, h: 30 };
  const entryMat = { x: Math.round(doorX - 16), y: room.y + 4, w: 32, h: 10 };
  const hub = { x: Math.round(doorX), y: room.y + 40 };
  const slots = [
    { x: Math.round(benchX + benchW * .25), y: slotY, facing: -1 },
    { x: Math.round(benchX + benchW * .75), y: slotY, facing: 1 },
  ];
  const obstacles = [
    { kind: "smoking_bench", x: benchX, y: benchY - 4, w: benchW, h: benchH + 4 },
    { kind: "side_table", x: tableX - tableRadius, y: tableY - tableRadius, w: tableRadius * 2, h: tableRadius * 2 },
    { kind: "exhaust_fan", x: fan.x - fan.size / 2, y: fan.y - fan.size / 2, w: fan.size, h: fan.size },
    { kind: "ash_column", ...ashColumn },
    { kind: "trash_bin", ...trashBin },
    { kind: "air_purifier", ...purifier },
    { kind: "snake_plant", x: plant.x - 9, y: plant.y - 11, w: 18, h: 22 },
  ];
  return {
    bench: { x: benchX, y: benchY, w: benchW, h: benchH },
    table: { x: tableX, y: tableY, r: tableRadius },
    tableCenterX: tableX,
    fan,
    plant,
    ashColumn,
    trashBin,
    purifier,
    entryMat,
    hub,
    slots,
    obstacles,
  };
}

function buildWashroomFixtures(room, mode) {
  if (mode === "narrow") {
    const doorX = room.x + 36;
    const cubicleW = Math.max(88, Math.min(112, Math.round(room.w * .66)));
    const cubicleH = Math.min(86, Math.max(70, Math.round(room.h * .44)));
    const cubicle = { x: room.x + 6, y: room.y + room.h - cubicleH - 6, w: cubicleW, h: cubicleH };
    const vanityW = 24;
    const vanityH = Math.min(82, Math.max(54, cubicle.y - room.y - 42));
    const vanity = { kind: "sink_vanity", x: room.x + room.w - vanityW - 6, y: room.y + 34, w: vanityW, h: vanityH };
    const doorOpenLeft = Math.max(cubicle.x + 12, doorX - 18);
    const doorOpenRight = Math.min(cubicle.x + cubicle.w - 16, doorX + 18);
    const partitionSide = { kind: "cubicle_partition", x: cubicle.x + cubicle.w - 4, y: cubicle.y, w: 4, h: cubicle.h };
    const partitionLeft = { kind: "cubicle_partition", x: cubicle.x, y: cubicle.y, w: Math.max(8, doorOpenLeft - cubicle.x), h: 4 };
    const partitionFront = { kind: "cubicle_partition", x: doorOpenRight, y: cubicle.y, w: Math.max(12, cubicle.x + cubicle.w - doorOpenRight), h: 4 };
    const cubicleDoor = { x1: doorOpenLeft, x2: doorOpenRight, y: cubicle.y + 2, orientation: "top" };
    const bin = { x: cubicle.x + cubicle.w - 15, y: cubicle.y + cubicle.h - 14, r: 5.5 };
    const binRect = { kind: "cubicle_bin", x: Math.round(bin.x - bin.r), y: Math.round(bin.y - bin.r), w: Math.round(bin.r * 2), h: Math.round(bin.r * 2) };
    const entryMat = { x: doorX - 15, y: room.y + 4, w: 30, h: 10 };
    const hub = { x: doorX, y: Math.max(room.y + 40, cubicle.y - 16) };
    const slot = { x: doorX, y: Math.round(cubicle.y + 26), facing: 1 };
    const partitionWalls = [
      [{ x: partitionSide.x + 2, y: partitionSide.y }, { x: partitionSide.x + 2, y: partitionSide.y + partitionSide.h }],
      [{ x: partitionLeft.x, y: partitionLeft.y + 2 }, { x: partitionLeft.x + partitionLeft.w, y: partitionLeft.y + 2 }],
      [{ x: partitionFront.x, y: partitionFront.y + 2 }, { x: partitionFront.x + partitionFront.w, y: partitionFront.y + 2 }],
    ];
    return {
      mode,
      doorX,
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
      obstacles: [vanity, partitionSide, partitionLeft, partitionFront, binRect],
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
  const binRect = { kind: "cubicle_bin", x: Math.round(bin.x - bin.r), y: Math.round(bin.y - bin.r), w: Math.round(bin.r * 2), h: Math.round(bin.r * 2) };
  const entryMat = { x: room.x + room.w - 17, y: aisleY - 14, w: 12, h: 28 };
  const hub = { x: doorCenterX, y: aisleY };
  const slot = { x: doorCenterX, y: Math.round(cubicle.y + cubicle.h - 22), facing: 1 };
  const partitionWalls = [
    [{ x: partitionSide.x + 2, y: partitionSide.y }, { x: partitionSide.x + 2, y: partitionSide.y + partitionSide.h }],
    [{ x: partitionFront.x, y: partitionFront.y + 2 }, { x: partitionFront.x + partitionFront.w, y: partitionFront.y + 2 }],
  ];
  return {
    mode,
    doorX: room.x + room.w,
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
    obstacles: [vanity, partitionSide, partitionFront, binRect],
  };
}

function roomSlots(rooms, fixtures) {
  const { extra } = rooms;
  const slots = {
    decision: fixtures.decision.slots,
    coffee: fixtures.lounge.coffeeSlots,
    sofa: fixtures.lounge.sofaSlots,
    treadmill: [fixtures.lounge.treadmillSlot],
    smoking: fixtures.smoking.slots,
    washroom: [fixtures.washroom.slot],
  };
  if (extra) {
    const cx = Math.round(extra.x + extra.w * .38);
    const cy = extra.y + Math.round(extra.h * .5);
    slots.extra = [
      { x: cx - 36, y: cy, facing: -1 },
      { x: cx + 36, y: cy, facing: 1 },
      { x: Math.round(extra.x + extra.w - 52), y: Math.round(extra.y + extra.h - 28), facing: 1 },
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
  const hallX = margin + leftW + corridorW / 2;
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
  const grid = deskGrid(office, botCount, columns, { distribute: true, mode: "wide" });
  const rooms = { decision, lounge, smoking, restroom, extra, office };
  const doorSmokingX = smoking.x + smoking.w - Math.min(38, Math.max(24, Math.round(smoking.w * .20)));
  const officeFix = buildOfficeFixtures(office, grid.slots, grid.rowAisles, "wide", hallX);
  const decisionFix = buildDecisionFixtures(decision);
  const loungeFix = buildLoungeFixtures(lounge, "wide", doorSmokingX, restroom.x + restroom.w);
  const smokingFix = buildSmokingFixtures(smoking, doorSmokingX);
  const washroomFix = buildWashroomFixtures(restroom, "wide");
  const fixtures = {
    office: officeFix,
    decision: decisionFix,
    lounge: loungeFix,
    smoking: smokingFix,
    washroom: washroomFix,
  };
  return {
    mode: "wide",
    width,
    buildingH,
    height: buildingH + margin * 2,
    deskColumns: columns,
    shell: buildShell(rooms),
    rooms,
    rowAisles: grid.rowAisles,
    fixtures,
    obstacles: {
      office: officeFix.obstacles,
      deskTables: grid.slots.map((desk) => desk.tableRect),
      decision: decisionFix.obstacles,
      lounge: loungeFix.obstacles,
      smoking: smokingFix.obstacles,
      washroom: washroomFix.obstacles,
    },
    slots: roomSlots(rooms, fixtures),
    desks: grid.slots,
    hall: {
      x: hallX,
      top: decisionFix.channelY,
      mid: loungeFix.loungeDoorY,
      bot: washroomFix.aisleY,
      extra: extra ? extra.y + Math.round(extra.h * .5) : null,
    },
  };
}

function narrowLayout(width, botCount, viewportHeight = 0) {
  const margin = 14;
  const fullW = width - margin * 2;
  const centerX = margin + fullW / 2;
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
  const grid = deskGrid(office, botCount, 2, { distribute: officeH > officeMin, mode: "narrow" });
  const lounge = { x: margin, y: office.y + office.h + GAP, w: fullW, h: loungeH };
  const smokingW = Math.round((fullW - GAP) * .52);
  const smoking = { x: margin, y: lounge.y + lounge.h + GAP, w: smokingW, h: lowerH };
  const restroom = { x: margin + smokingW + GAP, y: smoking.y, w: fullW - smokingW - GAP, h: lowerH };
  const rooms = { decision, lounge, smoking, restroom, extra: null, office };
  const doorSmokingX = smoking.x + smoking.w - 34;
  const doorRestroomX = restroom.x + 36;
  const officeFix = buildOfficeFixtures(office, grid.slots, grid.rowAisles, "narrow", centerX);
  const decisionFix = buildDecisionFixtures(decision);
  const loungeFix = buildLoungeFixtures(lounge, "narrow", doorSmokingX, doorRestroomX);
  const smokingFix = buildSmokingFixtures(smoking, doorSmokingX);
  const washroomFix = buildWashroomFixtures(restroom, "narrow");
  const fixtures = {
    office: officeFix,
    decision: decisionFix,
    lounge: loungeFix,
    smoking: smokingFix,
    washroom: washroomFix,
  };
  return {
    mode: "narrow",
    width,
    buildingH,
    height: restroom.y + restroom.h + margin,
    deskColumns: 2,
    shell: buildShell(rooms),
    rooms,
    rowAisles: grid.rowAisles,
    fixtures,
    obstacles: {
      office: officeFix.obstacles,
      deskTables: grid.slots.map((desk) => desk.tableRect),
      decision: decisionFix.obstacles,
      lounge: loungeFix.obstacles,
      smoking: smokingFix.obstacles,
      washroom: washroomFix.obstacles,
    },
    slots: roomSlots(rooms, fixtures),
    desks: grid.slots,
    hall: {
      x: centerX,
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
