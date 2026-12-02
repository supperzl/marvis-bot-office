function rgbFromCss(value, fallback) {
  const probe = document.createElement("span");
  probe.style.color = value || "";
  document.body.append(probe);
  const parsed = getComputedStyle(probe).color;
  probe.remove();
  const match = parsed.match(/\d+(?:\.\d+)?/g);
  return match?.length >= 3 ? match.slice(0, 3).map(Number) : fallback;
}

function mix(a, b, amount) {
  return a.map((entry, index) => Math.round(entry + (b[index] - entry) * amount));
}

function css(rgb, alpha = 1) { return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${alpha})`; }

export function readTheme() {
  const root = getComputedStyle(document.documentElement);
  const bg = rgbFromCss(root.getPropertyValue("--background"), [246, 247, 249]);
  const card = rgbFromCss(root.getPropertyValue("--card"), [255, 255, 255]);
  const fg = rgbFromCss(root.getPropertyValue("--foreground"), [24, 24, 27]);
  const border = rgbFromCss(root.getPropertyValue("--border"), [220, 221, 225]);
  const muted = rgbFromCss(root.getPropertyValue("--muted"), [240, 241, 244]);
  const dark = (fg[0] + fg[1] + fg[2]) > (bg[0] + bg[1] + bg[2]);
  const warm = !dark && bg[0] - bg[2] > 10;
  return {
    bg: css(bg), card: css(card), fg: css(fg), border: css(border), muted: css(muted), dark, warm,
    wall: css(mix(card, dark ? [82, 63, 52] : [222, 179, 125], dark ? .26 : .42)),
    wood: css(mix(card, dark ? [102, 65, 43] : [188, 124, 72], dark ? .45 : .55)),
    floor: css(mix(bg, dark ? [61, 45, 36] : [235, 206, 167], dark ? .38 : .42)),
    shadow: css(dark ? [0, 0, 0] : [79, 49, 29], dark ? .28 : .16),
    glow: dark ? "rgba(251,191,36,.18)" : "rgba(180,83,9,.12)",
  };
}
