const COPY = {
  en: {
    title: "Marvis Office", subtitle: "Local Orca bot floorplan", loading: "Loading local Bots…", noBots: "No local Bots found", noBotsDetail: "Refresh after a Bot is available in Orca.",
    needs: "Needs you", noDecisions: "No decisions", working: "working", refresh: "Refresh", decision: "Decision briefing", lounge: "Coffee · gym · lounge", smoking: "Smoking", washroom: "Washroom", office: "Open office", extra: "Meeting · nap",
    bot: "BOT", owner: "OWNER CHAIR", ownerAvatar: "Owner avatar", localImage: "Optional local image path", localImageHint: "Image path on this device", neverUpload: "Local image stays on this device; it is never uploaded.",
    reply: "Reply and press Enter", send: "Send", openHome: "Open Bot Home Chat", sent: "Sent — returning to work.", decisionLabel: "NEEDS YOU", noContext: "No decision context is available.",
  },
  zh: {
    title: "Marvis 办公室", subtitle: "本地 Orca Bot 平面图", loading: "正在读取本地 Bot…", noBots: "暂未发现本地 Bot", noBotsDetail: "Orca 中有 Bot 后可点击刷新。",
    needs: "等待你决定", noDecisions: "暂无待决策", working: "工作中", refresh: "刷新", decision: "决策汇报室", lounge: "茶水 · 健身 · 休闲", smoking: "吸烟室", washroom: "洗手间", office: "开放办公区", extra: "会议 · 午休",
    bot: "BOT", owner: "主人座位", ownerAvatar: "主人形象", localImage: "可选本地图片路径", localImageHint: "此设备上的图片路径", neverUpload: "本地图片只在本机读取，不会上传。",
    reply: "输入回复后按 Enter", send: "发送", openHome: "打开 Bot 主页对话", sent: "已发送，Bot 正返回工位。", decisionLabel: "等待你决定", noContext: "暂无待决策上下文。",
  },
};

export function resolveLanguage(setting = "auto", locale = typeof navigator === "undefined" ? "en" : navigator.language) {
  if (setting === "zh" || setting === "en") return setting;
  return String(locale || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function strings(setting = "auto") { return COPY[resolveLanguage(setting)]; }
