export class SpriteAtlas {
  constructor() { this.meta = null; this.props = new Image(); this.chars = new Image(); }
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
  character(ctx, state, x, y, scale, frame = 0, scarf = "#e51400", facing = 1) {
    const anim = this.meta?.anims?.[state] || this.meta?.anims?.standby;
    const key = `${this.meta?.anims?.[state] ? state : "standby"}_${Math.floor(frame) % (anim?.n || 1)}`;
    const rect = this.meta?.chars?.[key];
    ctx.save(); ctx.translate(x, y); ctx.scale(facing, 1);
    if (rect && this.chars.complete) ctx.drawImage(this.chars, rect[0], rect[1], rect[2], rect[3], -rect[2] * scale / 2, -rect[3] * scale, rect[2] * scale, rect[3] * scale);
    else { ctx.fillStyle = "#f4c9a5"; ctx.beginPath(); ctx.arc(0, -20 * scale, 11 * scale, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = "#22252d"; ctx.fillRect(-11 * scale, -12 * scale, 22 * scale, 24 * scale); }
    ctx.fillStyle = scarf; ctx.beginPath(); ctx.moveTo(-12 * scale, -11 * scale); ctx.lineTo(12 * scale, -11 * scale); ctx.lineTo(8 * scale, -5 * scale); ctx.lineTo(-7 * scale, -5 * scale); ctx.fill();
    ctx.restore();
  }
}
