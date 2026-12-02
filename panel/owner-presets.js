export const OWNER_PRESETS = [
  ["empty", "Empty"], ["silhouette", "Silhouette"], ["preset:marvis", "Marvis"], ["preset:exec-m", "Executive man"], ["preset:exec-f", "Executive woman"], ["preset:hoodie", "Hoodie"], ["preset:cat", "Cat"], ["preset:shiba", "Shiba"], ["preset:astro", "Astro"], ["preset:robot", "Robot"],
];

const imageCache = new Map();

function cachedImage(src) {
  if (!src || typeof Image === "undefined") return null;
  let image = imageCache.get(src);
  if (!image) { image = new Image(); image.src = src; imageCache.set(src, image); }
  return image;
}

export function drawOwner(ctx, x, y, mode = "preset:marvis", image = "") {
  if (image) {
    const avatar = cachedImage(image);
    if (avatar.complete) { ctx.save(); ctx.beginPath(); ctx.arc(x, y - 22, 20, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(avatar, x - 20, y - 42, 40, 40); ctx.restore(); return; }
  }
  if (mode === "empty") return;
  ctx.save(); ctx.translate(x, y);
  const color = mode === "preset:astro" ? "#e2e8f0" : mode === "preset:robot" ? "#94a3b8" : mode === "preset:cat" || mode === "preset:shiba" ? "#d97706" : "#22252d";
  ctx.fillStyle = color;
  if (mode === "preset:cat" || mode === "preset:shiba") { ctx.beginPath(); ctx.moveTo(-16, -31); ctx.lineTo(-8, -45); ctx.lineTo(-2, -32); ctx.lineTo(8, -45); ctx.lineTo(16, -31); ctx.fill(); }
  ctx.beginPath(); ctx.arc(0, -26, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = mode === "preset:marvis" ? "#e51400" : "#4f46e5"; ctx.fillRect(-16, -12, 32, 7);
  ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(-18, -6, 36, 34, 9); ctx.fill();
  if (mode === "preset:robot") { ctx.fillStyle = "#0f172a"; ctx.fillRect(-10, -32, 20, 10); }
  ctx.restore();
}
