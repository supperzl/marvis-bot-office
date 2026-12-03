export function tintedSheetKey(scarf = "#e51400", dark = false) { return `${String(scarf).toLowerCase()}:${dark ? "dark" : "light"}`; }

function scarfRgb(scarf) {
  const hex = String(scarf || "#e51400").trim().replace("#", "");
  const value = /^[\da-f]{6}$/i.test(hex) ? hex : "e51400";
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

export function isScarfTintPixel(r, g, b, alpha = 255) {
  return alpha >= 8 && r > 115 && r - g > 45 && r - b > 45;
}

export function tintRgbaBuffer(target, scarf = "#e51400", dark = false) {
  const pixels = target?.data ? target : { data: target };
  const [tr, tg, tb] = scarfRgb(scarf);
  let tinted = 0;
  for (let index = 0; index < pixels.data.length; index += 4) {
    const r = pixels.data[index]; const g = pixels.data[index + 1]; const b = pixels.data[index + 2]; const alpha = pixels.data[index + 3];
    if (alpha < 8) continue;
    if (isScarfTintPixel(r, g, b, alpha)) {
      const factor = Math.min(1.15, r / 229);
      pixels.data[index] = Math.round(tr * factor); pixels.data[index + 1] = Math.round(tg * factor); pixels.data[index + 2] = Math.round(tb * factor);
      tinted += 1;
    } else if (dark && r < 40 && g < 40 && b < 40) {
      pixels.data[index] = Math.min(255, r + 28); pixels.data[index + 1] = Math.min(255, g + 32); pixels.data[index + 2] = Math.min(255, b + 42);
    }
  }
  return tinted;
}

export class SpriteAtlas {
  constructor() { this.meta = null; this.props = new Image(); this.chars = new Image(); this.tintedSheets = new Map(); }
  async load() {
    const [meta] = await Promise.all([
      fetch(new URL("./assets/atlas.json", import.meta.url)).then((response) => response.json()),
      new Promise((resolve) => { this.props.onload = resolve; this.props.onerror = resolve; this.props.src = new URL("./assets/props.webp", import.meta.url); }),
      new Promise((resolve) => { this.chars.onload = resolve; this.chars.onerror = resolve; this.chars.src = new URL("./assets/chars.webp", import.meta.url); }),
    ]);
    this.meta = meta;
    return this;
  }
  prop(ctx, key, x, y, scale = 1) {
    const frame = this.meta?.props?.[key];
    if (!frame || !this.props.complete) return false;
    ctx.drawImage(this.props, frame[0], frame[1], frame[2], frame[3], x, y, frame[2] * scale, frame[3] * scale);
    return true;
  }
  tintedSheet(scarf = "#e51400", dark = false) {
    const key = tintedSheetKey(scarf, dark);
    if (this.tintedSheets.has(key)) return this.tintedSheets.get(key);
    if (!this.chars.complete || !this.chars.naturalWidth || typeof document === "undefined") return this.chars;
    const sheet = document.createElement("canvas"); sheet.width = this.chars.naturalWidth; sheet.height = this.chars.naturalHeight;
    const ctx = sheet.getContext("2d", { willReadFrequently: true }); ctx.drawImage(this.chars, 0, 0);
    const pixels = ctx.getImageData(0, 0, sheet.width, sheet.height);
    tintRgbaBuffer(pixels.data, scarf, dark);
    ctx.putImageData(pixels, 0, 0); this.tintedSheets.set(key, sheet); return sheet;
  }
  character(ctx, state, x, y, scale, frame = 0, facing = 1) {
    const known = Boolean(this.meta?.anims?.[state]);
    const name = known ? state : "walk";
    const anim = this.meta?.anims?.[name];
    const index = known ? Math.floor(frame) % (anim?.n || 1) : 0;
    const rect = this.meta?.chars?.[`${name}_${index}`];
    ctx.save(); ctx.translate(x, y); ctx.scale(facing, 1);
    if (rect && this.chars.complete) ctx.drawImage(this.chars, rect[0], rect[1], rect[2], rect[3], -rect[2] * scale / 2, -rect[3] * scale, rect[2] * scale, rect[3] * scale);
    else { ctx.fillStyle = "#f4c9a5"; ctx.beginPath(); ctx.arc(0, -20 * scale, 11 * scale, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = "#22252d"; ctx.fillRect(-11 * scale, -12 * scale, 22 * scale, 24 * scale); }
    ctx.restore();
  }
  tintedCharacter(ctx, scarf, dark, state, x, y, scale, frame = 0, facing = 1) {
    const known = Boolean(this.meta?.anims?.[state]);
    const name = known ? state : "walk";
    const anim = this.meta?.anims?.[name];
    const index = known ? Math.floor(frame) % (anim?.n || 1) : 0;
    const rect = this.meta?.chars?.[`${name}_${index}`];
    if (!rect || !this.chars.complete) return this.character(ctx, state, x, y, scale, frame, facing);
    const sheet = this.tintedSheet(scarf, dark); const width = rect[2] * scale; const height = rect[3] * scale;
    ctx.save(); ctx.translate(x, y); ctx.scale(facing, 1); ctx.drawImage(sheet, rect[0], rect[1], rect[2], rect[3], -width / 2, -height, width, height); ctx.restore();
    return { width, height };
  }
}
