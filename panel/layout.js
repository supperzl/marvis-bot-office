const GAP = 10;

function deskGrid(room, count, columns) {
  const rows = Math.max(1, Math.ceil(count / columns));
  const slots = [];
  const top = room.y + 92;
  const usableW = room.w - 54;
  const rowGap = 146;
  for (let index = 0; index < count; index += 1) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = room.x + 28 + ((column + 0.5) * usableW) / columns;
    const y = top + row * rowGap;
    slots.push({
      id: `desk:${index}`,
      index,
      row,
      column,
      x,
      y,
      front: { x, y: y + 54 },
      side: { x: x - 66, y: y + 54 },
    });
  }
  return { slots, rows, height: 102 + rows * rowGap };
}

function wideLayout(width, botCount) {
  const margin = 16;
  const leftW = Math.max(300, Math.min(382, Math.round(width * 0.43)));
  const corridorW = 30;
  const officeX = margin + leftW + corridorW;
  const officeW = Math.max(290, width - officeX - margin);
  const decision = { x: margin, y: margin, w: leftW, h: 220 };
  const lounge = { x: margin, y: decision.y + decision.h + GAP, w: leftW, h: 224 };
  const smokingW = Math.round((leftW - GAP) * 0.54);
  const smoking = { x: margin, y: lounge.y + lounge.h + GAP, w: smokingW, h: 166 };
  const restroom = { x: smoking.x + smoking.w + GAP, y: smoking.y, w: leftW - smokingW - GAP, h: 166 };
  const hasExtra = botCount >= 10;
  const extra = hasExtra ? { x: margin, y: smoking.y + smoking.h + GAP, w: leftW, h: 178 } : null;
  const columns = botCount <= 6 ? 2 : 3;
  const seedOffice = { x: officeX, y: margin, w: officeW, h: 0 };
  const grid = deskGrid(seedOffice, botCount, columns);
  const office = { ...seedOffice, h: Math.max(736, grid.height + 56) };
  const totalHeight = Math.max(office.y + office.h + margin, (extra || restroom).y + (extra || restroom).h + margin);
  const hallX = margin + leftW + corridorW / 2;
  return {
    mode: "wide",
    width,
    height: totalHeight,
    deskColumns: columns,
    rooms: { decision, lounge, smoking, restroom, extra, office },
    desks: grid.slots,
    hall: { x: hallX, top: decision.y + 110, mid: lounge.y + 104, bot: restroom.y + 82 },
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
  const smokingW = Math.round((fullW - GAP) * 0.52);
  const smoking = { x: margin, y: lounge.y + lounge.h + GAP, w: smokingW, h: 164 };
  const restroom = { x: smoking.x + smoking.w + GAP, y: smoking.y, w: fullW - smokingW - GAP, h: 164 };
  return {
    mode: "narrow",
    width,
    height: restroom.y + restroom.h + margin,
    deskColumns: 2,
    rooms: { decision, lounge, smoking, restroom, extra: null, office },
    desks: grid.slots,
    hall: { x: margin + fullW / 2, top: decision.y + decision.h + GAP / 2, mid: office.y + office.h + GAP / 2, bot: lounge.y + lounge.h + GAP / 2 },
  };
}

export function createOfficeLayout(width, botCount) {
  const safeWidth = Math.max(320, Math.round(width || 320));
  return safeWidth >= 640 ? wideLayout(safeWidth, botCount) : narrowLayout(safeWidth, botCount);
}
