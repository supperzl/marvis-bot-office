const LIGHT = { bg: [246, 247, 249], card: [255, 255, 255], fg: [24, 24, 27], border: [212, 214, 220], muted: [238, 240, 243] };
const DARK = { bg: [20, 24, 31], card: [29, 35, 45], fg: [241, 245, 249], border: [69, 78, 91], muted: [42, 50, 62] };

function channel(value) { return Math.max(0, Math.min(255, Math.round(Number(value) || 0))); }
function css(rgb, alpha = 1) { return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${alpha})`; }
function mix(a, b, amount) { return a.map((value, index) => Math.round(value + (b[index] - value) * amount)); }
function luminance(rgb) {
  const linear = rgb.map((value) => {
    const c = value / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
}

function hueNumber(value) { const text = String(value || "").trim().replace(/deg$/, ""); return ((Number(text) % 360) + 360) % 360; }
function hslToRgb(h, s, l) {
  const chroma = (1 - Math.abs(2 * l - 1)) * s; const middle = chroma * (1 - Math.abs((h / 60) % 2 - 1)); const match = l - chroma / 2;
  const [r, g, b] = h < 60 ? [chroma, middle, 0] : h < 120 ? [middle, chroma, 0] : h < 180 ? [0, chroma, middle] : h < 240 ? [0, middle, chroma] : h < 300 ? [middle, 0, chroma] : [chroma, 0, middle];
  return [channel((r + match) * 255), channel((g + match) * 255), channel((b + match) * 255)];
}
function oklchToRgb(lightness, chroma, hue) {
  const angle = hue * Math.PI / 180; const a = chroma * Math.cos(angle); const b = chroma * Math.sin(angle);
  const l = (lightness + .3963377774 * a + .2158037573 * b) ** 3; const m = (lightness - .1055613458 * a - .0638541728 * b) ** 3; const s = (lightness - .0894841775 * a - 1.291485548 * b) ** 3;
  return [channel((4.0767416621 * l - 3.3077115913 * m + .2309699292 * s) * 255), channel((-1.2684380046 * l + 2.6097574011 * m - .3413193965 * s) * 255), channel((-.0041960863 * l - .7034186147 * m + 1.707614701 * s) * 255)];
}

export function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((left, right) => right - left);
  return (light + .05) / (dark + .05);
}

export function parseCssRgb(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const hex = text.match(/^#([\da-f]{3,8})$/i);
  if (hex) {
    const raw = hex[1];
    const parts = raw.length <= 4 ? raw.slice(0, 3).split("").map((char) => char + char) : [raw.slice(0, 2), raw.slice(2, 4), raw.slice(4, 6)];
    return parts.map((part) => parseInt(part, 16));
  }
  const match = text.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (match) return match.slice(1, 4).map(channel);
  const hsl = text.match(/^hsla?\(\s*([^\s,]+)[,\s]+([\d.]+)%[,\s]+([\d.]+)%/i);
  if (hsl) return hslToRgb(hueNumber(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100);
  const oklch = text.match(/^oklch\(\s*([\d.]+)(%)?\s+([\d.]+)\s+([^\s/]+)/i);
  if (oklch) return oklchToRgb(Number(oklch[1]) / (oklch[2] ? 100 : 1), Number(oklch[3]), hueNumber(oklch[4]));
  return null;
}

export function themeFromColors(input = {}) {
  const bg = input.bg || LIGHT.bg;
  const dark = Boolean(input.forceDark) || luminance(bg) < .22;
  const fallback = dark ? DARK : LIGHT;
  const card = input.card || fallback.card;
  const requestedFg = input.fg || fallback.fg;
  const fg = contrastRatio(requestedFg, card) >= 4.5
    ? requestedFg
    : contrastRatio([24, 24, 27], card) >= contrastRatio([248, 250, 252], card) ? [24, 24, 27] : [248, 250, 252];
  const muted = input.muted || fallback.muted;
  const border = input.border || fallback.border;
  const warm = !dark && bg[0] - bg[2] >= 6;
  return {
    bg: css(bg), card: css(card), fg: css(fg), border: css(border), muted: css(muted), dark, warm,
    bgRgb: bg, cardRgb: card, fgRgb: fg,
    wall: css(mix(card, dark ? [86, 64, 49] : warm ? [223, 186, 137] : [215, 184, 143], dark ? .25 : .34)),
    wood: css(mix(card, dark ? [118, 78, 50] : [165, 106, 61], dark ? .44 : .53)),
    floor: css(mix(bg, dark ? [53, 43, 37] : warm ? [236, 214, 179] : [231, 220, 204], dark ? .35 : .36)),
    shadow: css(dark ? [0, 0, 0] : [79, 49, 29], dark ? .3 : .16),
    glow: dark ? "rgba(251,191,36,.16)" : "rgba(180,83,9,.1)",
    pillText: css(fg),
  };
}

export function rgbFromCss(value, fallback) {
  const raw = String(value || "").trim();
  if (!raw) return fallback;
  const direct = parseCssRgb(raw);
  if (direct) return direct;
  if (typeof document === "undefined" || !document.body) return fallback;
  const probe = document.createElement("span");
  probe.style.color = raw;
  // Invalid declarations inherit body color; only accept a value the browser assigned to this element.
  if (!probe.style.color) return fallback;
  document.body.append(probe);
  const parsed = parseCssRgb(getComputedStyle(probe).color);
  probe.remove();
  return parsed || fallback;
}

function firstTokenRgb(readProp, names) {
  for (const name of names) {
    const rgb = rgbFromCss(readProp?.(name), null);
    if (rgb) return { name, rgb };
  }
  return { name: null, rgb: null };
}

export function readThemeFromCss(readProp, { prefersDark = false, explicitDark = false } = {}) {
  const bgToken = firstTokenRgb(readProp, ["--orca-background", "--background"]);
  const hasOfficialBg = bgToken.name === "--orca-background";
  const rawBg = bgToken.rgb || LIGHT.bg;
  // Orca shot can switch the media scheme before inherited host variables update when no official token is set.
  if ((explicitDark || (!hasOfficialBg && prefersDark)) && luminance(rawBg) > .5) {
    return themeFromColors({ ...DARK, forceDark: true });
  }
  const fallback = luminance(rawBg) < .22 ? DARK : LIGHT;
  const card = firstTokenRgb(readProp, ["--orca-card", "--card"]).rgb || fallback.card;
  const fg = firstTokenRgb(readProp, ["--orca-foreground", "--orca-card-foreground", "--foreground", "--card-foreground"]).rgb || fallback.fg;
  const border = firstTokenRgb(readProp, ["--orca-border", "--orca-input", "--border"]).rgb || fallback.border;
  const muted = firstTokenRgb(readProp, ["--orca-muted", "--muted"]).rgb || fallback.muted;
  return themeFromColors({ bg: rawBg, card, fg, border, muted });
}

export function readTheme() {
  const root = getComputedStyle(document.documentElement);
  const prefersDark = typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
  const explicitDark = /dark/i.test(`${document.documentElement.className} ${document.documentElement.dataset.theme || ""} ${document.body?.className || ""}`);
  return readThemeFromCss((name) => root.getPropertyValue(name), { prefersDark, explicitDark });
}

export function subscribeThemeChanges(onChange, { orca = globalThis.window?.orca, doc = globalThis.document, matchMediaFn = globalThis.matchMedia } = {}) {
  const notify = () => { onChange?.(); };
  let orcaSub = null;
  try {
    if (typeof orca?.on === "function") orcaSub = orca.on("theme", notify);
  } catch {
    orcaSub = null;
  }
  let observer = null;
  if (typeof MutationObserver !== "undefined" && doc?.documentElement) {
    observer = new MutationObserver(notify);
    observer.observe(doc.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  }
  const media = typeof matchMediaFn === "function" ? matchMediaFn("(prefers-color-scheme: dark)") : null;
  media?.addEventListener?.("change", notify);
  return () => {
    try {
      if (typeof orcaSub === "function") orcaSub();
      else orcaSub?.dispose?.();
    } catch {}
    observer?.disconnect?.();
    media?.removeEventListener?.("change", notify);
  };
}
