import { resolveLanguage } from "./i18n.js";

export const DEFAULT_OWNER_MODE = "preset:marvis";
export const MAX_AVATAR_DIMENSION = 256;
export const MAX_AVATAR_DATA_URL_LENGTH = 260_000;

export const OWNER_PRESETS = [
  ["empty", "Empty"],
  ["silhouette", "Silhouette"],
  ["preset:marvis", "Marvis"],
  ["preset:exec-m", "Executive man"],
  ["preset:exec-f", "Executive woman"],
  ["preset:hoodie", "Hoodie"],
  ["preset:cat", "Cat"],
  ["preset:shiba", "Shiba"],
  ["preset:astro", "Astro"],
  ["preset:robot", "Robot"],
];

export const OWNER_PRESET_LABELS = Object.freeze({
  zh: Object.freeze({
    empty: "空椅隐形",
    silhouette: "极淡剪影",
    "preset:marvis": "Marvis 总监",
    "preset:exec-m": "商务男",
    "preset:exec-f": "知性总监",
    "preset:hoodie": "极客卫衣",
    "preset:cat": "橘猫总监",
    "preset:shiba": "墨镜柴犬",
    "preset:astro": "太空指挥官",
    "preset:robot": "核心机甲",
  }),
  en: Object.freeze({
    empty: "Empty",
    silhouette: "Silhouette",
    "preset:marvis": "Marvis",
    "preset:exec-m": "Executive man",
    "preset:exec-f": "Executive woman",
    "preset:hoodie": "Hoodie",
    "preset:cat": "Cat",
    "preset:shiba": "Shiba",
    "preset:astro": "Astro",
    "preset:robot": "Robot",
  }),
});

export function ownerPresetLabel(mode, language = "auto") {
  const locale = resolveLanguage(language);
  return OWNER_PRESET_LABELS[locale]?.[mode] || OWNER_PRESET_LABELS.en[mode] || String(mode || "");
}

export function ownerPresetsForLocale(language = "auto") {
  return OWNER_PRESETS.map(([id]) => [id, ownerPresetLabel(id, language)]);
}

export function fitAvatarDimensions(width, height, maxDim = MAX_AVATAR_DIMENSION) {
  const safeMax = Math.max(16, Math.round(Number(maxDim) || MAX_AVATAR_DIMENSION));
  const safeW = Math.max(1, Number(width) || 1);
  const safeH = Math.max(1, Number(height) || 1);
  const scale = Math.min(1, safeMax / Math.max(safeW, safeH));
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

function readBlobAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read selected image"));
    reader.readAsDataURL(file);
  });
}

function loadDomImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Unsupported or unreadable image file"));
    image.src = src;
  });
}

export async function compressAvatarImage(file, { maxDim = MAX_AVATAR_DIMENSION, maxLength = MAX_AVATAR_DATA_URL_LENGTH } = {}) {
  if (!file) throw new Error("No image selected");
  const rawUrl = typeof URL !== "undefined" && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : await readBlobAsDataUrl(file);
  try {
    const image = await loadDomImage(rawUrl);
    const { width, height } = fitAvatarDimensions(image.naturalWidth || image.width || maxDim, image.naturalHeight || image.height || maxDim, maxDim);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, width, height);
    for (const [mime, quality] of [["image/webp", .88], ["image/webp", .76], ["image/webp", .62], ["image/png", undefined]]) {
      const candidate = quality === undefined ? canvas.toDataURL(mime) : canvas.toDataURL(mime, quality);
      if (candidate.startsWith("data:image/") && candidate.length <= maxLength) return candidate;
    }
    throw new Error("Image exceeds maximum encoded avatar size");
  } finally {
    if (rawUrl.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(rawUrl);
    }
  }
}

const imageCache = new Map();

export function clearOwnerImageCache() {
  imageCache.clear();
}

export function getCachedOwnerImage(src, onLoad = null) {
  if (!src || typeof Image === "undefined") return null;
  let entry = imageCache.get(src);
  if (!entry) {
    const image = new Image();
    entry = { image, listeners: new Set() };
    if (typeof onLoad === "function") entry.listeners.add(onLoad);
    imageCache.set(src, entry);
    image.onload = () => {
      const pending = [...entry.listeners];
      entry.listeners.clear();
      for (const callback of pending) callback(image);
    };
    image.onerror = () => {
      entry.listeners.clear();
    };
    image.src = src;
    return image;
  }
  if (!entry.image.complete && typeof onLoad === "function") entry.listeners.add(onLoad);
  return entry.image;
}

export function drawOwner(ctx, x, y, mode = DEFAULT_OWNER_MODE, image = "", onImageLoad = null) {
  if (image) {
    const avatar = getCachedOwnerImage(image, onImageLoad);
    if (avatar && avatar.complete && (avatar.naturalWidth ?? 1) > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y - 22, 20, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(avatar, x - 20, y - 42, 40, 40);
      ctx.restore();
      return;
    }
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
