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
  if (mode === "silhouette") { ctx.globalAlpha = .42; ctx.fillStyle = "#64748b"; ctx.beginPath(); ctx.roundRect(-15, -15, 30, 19, 9); ctx.fill(); ctx.beginPath(); ctx.arc(0, -29, 12, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
  const style = {
    "preset:marvis": ["#1e293b", "#0f172a", "#f59e0b"], "preset:exec-m": ["#1e3a5f", "#0f172a", "#e11d48"], "preset:exec-f": ["#881337", "#4c0519", "#fde68a"],
    "preset:hoodie": ["#0369a1", "#0c4a6e", "#38bdf8"], "preset:cat": ["#334155", "#1e293b", "#f43f5e"], "preset:shiba": ["#1f2937", "#111827", "#f59e0b"],
    "preset:astro": ["#e2e8f0", "#94a3b8", "#0ea5e9"], "preset:robot": ["#1e293b", "#0f172a", "#14b8a6"],
  }[mode] || ["#334155", "#1e293b", "#38bdf8"];
  const [top, bottom, accent] = style; const ink = "#111827";
  const torso = ctx.createLinearGradient(0, -18, 0, 4); torso.addColorStop(0, top); torso.addColorStop(1, bottom);
  ctx.beginPath(); ctx.roundRect(-17, -17, 34, 22, 8); ctx.fillStyle = torso; ctx.fill(); ctx.strokeStyle = ink; ctx.lineWidth = 1.1; ctx.stroke();
  if (mode === "preset:cat" || mode === "preset:shiba") {
    ctx.fillStyle = accent; ctx.beginPath(); ctx.moveTo(-11, -33); ctx.lineTo(-12, -46); ctx.lineTo(-3, -38); ctx.lineTo(3, -38); ctx.lineTo(12, -46); ctx.lineTo(11, -33); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(0, -30, 13, 0, Math.PI * 2); ctx.fillStyle = "#f59e0b"; ctx.fill(); ctx.strokeStyle = ink; ctx.stroke();
    ctx.fillStyle = "#fffbeb"; ctx.beginPath(); ctx.ellipse(0, -25, 9, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(-4.5, -31, 1.6, 0, Math.PI * 2); ctx.arc(4.5, -31, 1.6, 0, Math.PI * 2); ctx.fill();
    if (mode === "preset:shiba") { ctx.beginPath(); ctx.roundRect(-10, -34, 8, 5, 1.5); ctx.roundRect(2, -34, 8, 5, 1.5); ctx.fill(); ctx.fillRect(-2, -32, 4, 1); }
  } else if (mode === "preset:astro") {
    ctx.beginPath(); ctx.arc(0, -30, 14, 0, Math.PI * 2); ctx.fillStyle = "#dbeafe"; ctx.fill(); ctx.strokeStyle = ink; ctx.stroke(); ctx.beginPath(); ctx.roundRect(-10, -35, 20, 11, 5); ctx.fillStyle = "#0f3c6e"; ctx.fill(); ctx.strokeStyle = accent; ctx.stroke();
  } else if (mode === "preset:robot") {
    ctx.strokeStyle = accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, -42); ctx.lineTo(0, -48); ctx.stroke(); ctx.beginPath(); ctx.arc(0, -50, 2, 0, Math.PI * 2); ctx.fillStyle = "#5eead4"; ctx.fill();
    ctx.beginPath(); ctx.roundRect(-13, -40, 26, 21, 7); ctx.fillStyle = "#334155"; ctx.fill(); ctx.strokeStyle = ink; ctx.stroke(); ctx.beginPath(); ctx.roundRect(-9, -34, 18, 10, 4); ctx.fillStyle = "#090e1a"; ctx.fill(); ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(-4, -29, 2, 0, Math.PI * 2); ctx.arc(4, -29, 2, 0, Math.PI * 2); ctx.fill();
  } else {
    if (mode === "preset:exec-f") { ctx.beginPath(); ctx.roundRect(-15, -41, 30, 25, 10); ctx.fillStyle = "#3b2314"; ctx.fill(); }
    ctx.beginPath(); ctx.arc(0, -30, 12, 0, Math.PI * 2); ctx.fillStyle = "#f1c49d"; ctx.fill(); ctx.strokeStyle = ink; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -34, 12.5, Math.PI * 1.04, Math.PI * 1.96); ctx.closePath(); ctx.fillStyle = mode === "preset:exec-f" ? "#3b2314" : "#1e293b"; ctx.fill();
    ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(-4, -29, 1.5, 0, Math.PI * 2); ctx.arc(4, -29, 1.5, 0, Math.PI * 2); ctx.fill();
    if (mode === "preset:exec-m") { ctx.strokeStyle = "#334155"; ctx.strokeRect(-8, -32, 6, 4); ctx.strokeRect(2, -32, 6, 4); }
  }
  ctx.fillStyle = accent; ctx.beginPath(); ctx.roundRect(-8, -15, 16, 4, 2); ctx.fill();
  if (mode === "preset:marvis") { ctx.beginPath(); ctx.moveTo(-8, -42); ctx.lineTo(-9, -51); ctx.lineTo(-3, -46); ctx.lineTo(0, -53); ctx.lineTo(3, -46); ctx.lineTo(9, -51); ctx.lineTo(8, -42); ctx.closePath(); ctx.fillStyle = "#f59e0b"; ctx.fill(); ctx.strokeStyle = "#92400e"; ctx.stroke(); }
  ctx.restore();
}
