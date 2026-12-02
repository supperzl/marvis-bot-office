const GAP = 10;
const WIDE_MIN = 700;

function deskGrid(room, count, columns) {
  const rows = Math.max(1, Math.ceil(count / columns));
  const slots = [];
  const top = room.y + 92;
  const usableW = Math.max(176, room.w - 56);
  const rowGap = 146;
  for (let index = 0; index < count; index += 1) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = room.x + 28 + ((column + .5) * usableW) / columns;
    const y = top + row * rowGap;
    slots.push({ id: `desk:${index}`, index, row, column, x, y, front: { x, y: y + 54 }, side: { x: x - 54, y: y + 54 } });
  }
  return { slots, rows, height: 102 + rows * rowGap };
}

function roomSlots(rooms) {
  const { decision, lounge, smoking, restroom } = rooms;
  return {
    decision: [
      { x: decision.x + decision.w * .25, y: decision.y + 150 }, { x: decision.x + decision.w * .5, y: decision.y + 150 }, { x: decision.x + decision.w * .75, y: decision.y + 150 },
      { x: decision.x + decision.w * .25, y: decision.y + 194 }, { x: decision.x + decision.w * .5, y: decision.y + 194 }, { x: decision.x + decision.w * .75, y: decision.y + 194 },
    ],
    coffee: [{ x: lounge.x + 53, y: lounge.y + 132 }, { x: lounge.x + 105, y: lounge.y + 132 }],
    sofa: [{ x: lounge.x + 58, y: lounge.y + lounge.h - 79 }, { x: lounge.x + 112, y: lounge.y + lounge.h - 79 }],
    treadmill: [{ x: lounge.x + lounge.w - 90, y: lounge.y + lounge.h - 62 }],
    smoking: [{ x: smoking.x + 47, y: smoking.y + smoking.h - 43 }, { x: smoking.x + Math.min(smoking.w - 35, 95), y: smoking.y + smoking.h - 43 }],
    washroom: [{ x: restroom.x + restroom.w * .56, y: restroom.y + 116 }],
  };
}

function wideLayout(width, botCount) {
  const margin = 16;
  const leftW = Math.max(260, Math.min(350, Math.round(width * .38)));
  const corridorW = 26;
  const officeX = margin + leftW + corridorW;
  const officeW = width - officeX - margin;
  const decision = { x: margin, y: margin, w: leftW, h: 220 };
  const lounge = { x: margin, y: decision.y + decision.h + GAP, w: leftW, h: 224 };
  const smokingW = Math.round((leftW - GAP) * .54);
  const smoking = { x: margin, y: lounge.y + lounge.h + GAP, w: smokingW, h: 166 };
  const restroom = { x: smoking.x + smoking.w + GAP, y: smoking.y, w: leftW - smokingW - GAP, h: 166 };
  const hasExtra = botCount >= 10;
  const extra = hasExtra ? { x: margin, y: smoking.y + smoking.h + GAP, w: leftW, h: 178 } : null;
  const columns = botCount >= 7 && officeW >= 470 ? 3 : 2;
  const seedOffice = { x: officeX, y: margin, w: officeW, h: 0 };
  const grid = deskGrid(seedOffice, botCount, columns);
  const office = { ...seedOffice, h: Math.max(736, grid.height + 56) };
  const rooms = { decision, lounge, smoking, restroom, extra, office };
  return {
    mode: "wide", width, height: Math.max(office.y + office.h + margin, (extra || restroom).y + (extra || restroom).h + margin), deskColumns: columns,
    rooms, slots: roomSlots(rooms), desks: grid.slots,
    hall: { x: margin + leftW + corridorW / 2, top: decision.y + 110, mid: lounge.y + 104, bot: restroom.y + 82 },
  };
}

function narrowLayout(width, botCount) {
  const margin = 14;
  const fullW = width - margin * 2;
  const decision = { x: margin, y: margin, w: fullW, h: 210 };
  const seedOffice = { x: margin, y: decision.y + decision.h + GAP, w: fullW, h: 0 };
  const grid = deskGrid(seedOffice, botCount, 2);
  const office = { ...seedOffice, h: Math.max(320, grid.height + 42) };
  const lounge = { x: margin, y: office.y + office.h + GAP, w: fullW, h: 222 };
  const smokingW = Math.round((fullW - GAP) * .52);
  const smoking = { x: margin, y: lounge.y + lounge.h + GAP, w: smokingW, h: 164 };
  const restroom = { x: smoking.x + smoking.w + GAP, y: smoking.y, w: fullW - smokingW - GAP, h: 164 };
  const rooms = { decision, lounge, smoking, restroom, extra: null, office };
  return {
    mode: "narrow", width, height: restroom.y + restroom.h + margin, deskColumns: 2, rooms, slots: roomSlots(rooms), desks: grid.slots,
    hall: { x: margin + fullW / 2, top: decision.y + decision.h + GAP / 2, mid: office.y + office.h + GAP / 2, bot: lounge.y + lounge.h + GAP / 2 },
  };
}

export function roomSlotPoint(layout, zone, slot = 0) {
  const list = layout?.slots?.[zone] || [];
  return list[list.length ? Math.max(0, slot) % list.length : 0] || null;
}

export function createOfficeLayout(width, botCount) {
  const safeWidth = Math.max(320, Math.round(width || 320));
  return safeWidth >= WIDE_MIN ? wideLayout(safeWidth, botCount) : narrowLayout(safeWidth, botCount);
}

export { WIDE_MIN };
