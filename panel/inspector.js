import { OWNER_PRESETS } from "./owner-presets.js";
import { agentIcons } from "./agent-icons.js";
import { strings } from "./i18n.js";

const esc = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function closeInspector(root) { root.hidden = true; root.innerHTML = ""; }

function bindDismiss(root) {
  root.onclick = (event) => { if (event.target === root) closeInspector(root); };
  root.querySelector(".close")?.addEventListener("click", () => closeInspector(root));
}

function decisionCard(bot, item, index, copy) {
  const questions = item.ask?.questions || [];
  const promptHtml = questions.map((question, questionIndex) => `<div class="question-block">${question.prompt ? `<p class="question">${esc(question.prompt)}</p>` : ""}<div class="choices">${(question.options || []).map((option, optionIndex) => `<button type="button" data-choice="${index}:${questionIndex}:${optionIndex}" class="${question.recommended === optionIndex ? "recommended" : ""}">${esc(option.label)}</button>`).join("")}</div></div>`).join("");
  return `<article class="decision" data-item="${item.number}"><strong>#${item.number} ${esc(item.title)}</strong><p>${esc(item.ask?.context || item.doneMeans || copy.noContext)}</p>${promptHtml}<form data-form="${index}"><input aria-label="${esc(copy.reply)}" placeholder="${esc(copy.reply)}" maxlength="4000"/><button>${esc(copy.send)}</button></form><p class="send-state" aria-live="polite"></p></article>`;
}

export function showBotInspector(root, bot, api, onComplete, language = "auto") {
  const copy = strings(language); const items = bot.needsYouItems || [];
  root.hidden = false;
  root.innerHTML = `<section class="inspector" role="dialog" aria-modal="true" aria-label="${esc(bot.name)}"><button class="close" aria-label="Close">×</button><div class="eyebrow">${bot.needsDecision ? copy.decisionLabel : copy.bot}</div><h2 class="bot-title">${agentIcons.markup(bot.engine)}${esc(bot.name)} <small>${esc(agentIcons.source(bot.engine).label)}</small></h2><p class="activity">${esc(bot.activity || bot.specialty)}</p>${items.map((item, index) => decisionCard(bot, item, index, copy)).join("")}<div class="inspector-actions"><button data-home>${esc(copy.openHome)}</button></div></section>`;
  const setSending = (card, sending) => { card.querySelectorAll("button, input").forEach((control) => { control.disabled = sending; }); };
  const send = async (index, body) => {
    const item = items[index]; const card = root.querySelector(`[data-item="${item?.number}"]`); if (!item || !body?.trim() || !card) return;
    setSending(card, true); const message = card.querySelector(".send-state");
    try { await api.replyDecision({ botName: bot.name, itemNumber: item.number, subject: `Owner decision: ${item.title}`, body: body.trim() }); message.textContent = copy.sent; onComplete?.(); }
    catch (error) { message.textContent = error.message || error; setSending(card, false); }
  };
  root.querySelectorAll("[data-choice]").forEach((button) => { button.addEventListener("click", () => { const [itemIndex, questionIndex, optionIndex] = button.dataset.choice.split(":").map(Number); const question = items[itemIndex]?.ask?.questions?.[questionIndex]; const answer = question?.options?.[optionIndex]?.label; send(itemIndex, question?.prompt ? `${question.prompt}\n\n${answer}` : answer); }); });
  root.querySelectorAll("form[data-form]").forEach((form) => form.addEventListener("submit", (event) => { event.preventDefault(); send(Number(form.dataset.form), form.querySelector("input").value); }));
  root.querySelector("[data-home]")?.addEventListener("click", () => api.openBotHome({ botName: bot.name }).catch((error) => { root.querySelector(".activity").textContent = error.message || error; }));
  bindDismiss(root); root.querySelector(".close")?.focus();
}

export function showOwnerInspector(root, state, api, onComplete, language = "auto") {
  const copy = strings(language);
  root.hidden = false;
  root.innerHTML = `<section class="inspector owner" role="dialog" aria-modal="true" aria-label="${esc(copy.ownerAvatar)}"><button class="close" aria-label="Close">×</button><div class="eyebrow">${esc(copy.owner)}</div><h2>${esc(copy.ownerAvatar)}</h2><div class="presets">${OWNER_PRESETS.map(([id, label]) => `<button data-mode="${id}" class="${state.mode === id ? "selected" : ""}">${esc(label)}</button>`).join("")}</div><label>${esc(copy.localImage)}<input class="owner-path" value="${esc(state.path || "")}" placeholder="${esc(copy.localImageHint)}"/></label><p>${esc(copy.neverUpload)}</p></section>`;
  root.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", async () => { const path = root.querySelector(".owner-path").value.trim(); button.disabled = true; try { await api.setOwner({ mode: button.dataset.mode, path }); onComplete?.(); showOwnerInspector(root, { mode: button.dataset.mode, path }, api, onComplete, language); } finally { button.disabled = false; } }));
  bindDismiss(root); root.querySelector(".close")?.focus();
}
