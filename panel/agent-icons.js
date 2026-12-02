const ALIASES = {
  agy: "antigravity", antigravity: "antigravity", "antigravity-cli": "antigravity",
  codex: "codex", "openai-codex": "codex",
  claude: "claude", "claude-agent-teams": "claude", "claude-code": "claude",
  pi: "pi", opencode: "opencode", opencode2: "opencode", "open-code": "opencode",
  copilot: "copilot", droid: "droid", cursor: "cursor", kimi: "kimi", grok: "grok", cline: "cline",
  qwen: "qwen-code", "qwen-code": "qwen-code", "qwen code": "qwen-code",
};

const LABELS = {
  antigravity: "Antigravity", codex: "Codex", claude: "Claude", pi: "Pi", opencode: "OpenCode", copilot: "Copilot", droid: "Droid", cursor: "Cursor", kimi: "Kimi", grok: "Grok", cline: "Cline", "qwen-code": "Qwen Code",
};

function normalized(engine) { return String(engine || "").trim().toLowerCase().replace(/[._]+/g, "-").replace(/\s+/g, " "); }

export function resolveAgentIcon(engine) {
  const requested = normalized(engine);
  const id = ALIASES[requested] || requested;
  return { id, label: LABELS[id] || (String(engine || "Agent").trim() || "Agent"), official: Boolean(LABELS[id]), fallback: !LABELS[id] };
}

function svgSource(asset, color) {
  const paths = asset.paths.map((path, index) => `<path d="${path}" fill="${asset.fills[index] || asset.fills.at(-1) || "currentColor"}"/>`).join("");
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${asset.viewBox}" color="${color}">${paths}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}

export class AgentIconStore {
  constructor() { this.data = null; this.images = new Map(); this.loading = null; }
  async load() {
    if (this.data) return this;
    if (!this.loading) this.loading = fetch(new URL("./agent-icons.json", import.meta.url)).then((response) => response.json()).then((data) => { this.data = data; return this; });
    return this.loading;
  }
  source(engine, color = "#334155") {
    const icon = resolveAgentIcon(engine); const asset = this.data?.[icon.id];
    if (!asset) return { ...icon, src: "" };
    return { ...icon, src: asset.type === "svgPaths" ? svgSource(asset, color) : asset.src };
  }
  image(engine, color = "#334155") {
    const resource = this.source(engine, color);
    if (!resource.src || typeof Image === "undefined") return { ...resource, image: null };
    const cacheKey = `${resource.id}:${color}`;
    let image = this.images.get(cacheKey);
    if (!image) { image = new Image(); image.src = resource.src; this.images.set(cacheKey, image); }
    return { ...resource, image };
  }
  async preload(engines, colors = ["#334155"]) {
    await this.load();
    await Promise.all([...new Set(engines)].flatMap((engine) => colors.map((color) => new Promise((resolve) => { const { image } = this.image(engine, color); if (!image || image.complete) resolve(); else { image.onload = resolve; image.onerror = resolve; } }))));
    return this;
  }
  draw(ctx, engine, x, y, size, { color = "#334155", surface = "#fff" } = {}) {
    const icon = this.image(engine, color);
    if (icon.image?.complete && icon.image.naturalWidth) { ctx.drawImage(icon.image, x - size / 2, y - size / 2, size, size); return icon; }
    ctx.save(); ctx.fillStyle = surface; ctx.beginPath(); ctx.arc(x, y, size / 2, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = color; ctx.font = `800 ${Math.max(8, size * .52)}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(icon.label[0]?.toUpperCase() || "?", x, y + .5); ctx.restore();
    return icon;
  }
  markup(engine, color = "#334155") {
    const icon = this.source(engine, color);
    return icon.src ? `<img class="agent-icon" alt="${icon.label}" title="${icon.label}" src="${icon.src}"/>` : `<span class="agent-icon fallback" aria-label="${icon.label}">${icon.label[0]?.toUpperCase() || "?"}</span>`;
  }
}

export const agentIcons = new AgentIconStore();
