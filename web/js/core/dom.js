/* Общее ядро разметки: выбор элемента по селектору и мелкие узлы карточек, таблиц и шкал. */
(function (F1) {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Шкала балла 0–100 с засечкой среднего (50); band — вилка [от, до] светлой полосой поверх.
  function meter(score, label, band, className) {
    const box = el("div", `meter${className ? ` ${className}` : ""}`);
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", label);
    const fill = el("div", "fill");
    fill.style.width = `${Math.max(0, Math.min(100, score))}%`;
    box.append(fill);
    if (band) {
      const range = el("div", "band");
      range.style.left = `${band[0]}%`;
      range.style.width = `${Math.max(0, band[1] - band[0])}%`;
      box.append(range);
    }
    box.append(el("div", "mid"));
    return box;
  }

  // Простая полоса доли (0–100%): зрелищность и похожие показатели без среднего.
  function shareBar(value, color, className) {
    const box = el("div", `share${className ? ` ${className}` : ""}`);
    const fill = el("span");
    fill.style.width = `${value == null ? 0 : Math.max(0, Math.min(100, value))}%`;
    if (color) fill.style.background = color;
    box.append(fill);
    return box;
  }

  // Полоса дуэли: слева — доля побед won из total.
  function duelBar(won, total, color) {
    const box = el("div", "duel");
    const part = el("span");
    part.style.width = `${total ? Math.round((100 * won) / total) : 0}%`;
    if (color) part.style.background = color;
    box.append(part);
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", `${won}:${total - won}`);
    return box;
  }

  // Строка-заголовок блока: мелкие прописные слева и (если есть) пояснение справа.
  function monoHead(left, right) {
    const head = el("div", "mono-head");
    head.append(el("span", null, left));
    if (right) head.append(el("span", null, right));
    return head;
  }

  // Три главные цифры карточки: [подпись, значение, мелкое ли].
  function statStrip(cells) {
    const strip = el("div", "stat-strip");
    for (const [label, value, small] of cells) {
      const cell = el("div", "stat-cell");
      cell.append(el("span", "label", label), el("span", `value${small ? " small" : ""}`, value));
      strip.append(cell);
    }
    return strip;
  }

  // Сегмент-переключатель: items — [id, подпись]; выбор помечается aria-pressed.
  function segmented(items, active, onPick, label, className) {
    const box = el("div", `seg${className ? ` ${className}` : ""}`);
    box.setAttribute("role", "group");
    if (label) box.setAttribute("aria-label", label);
    const buttons = new Map();
    const select = (id) => {
      for (const [key, button] of buttons) button.setAttribute("aria-pressed", String(key === id));
    };
    for (const [id, text, title] of items) {
      const button = el("button", null, text);
      button.type = "button";
      if (title) button.title = title;
      button.addEventListener("click", () => {
        select(id);
        onPick(id);
      });
      buttons.set(id, button);
      box.append(button);
    }
    select(active);
    return { box, select };
  }

  F1.core = Object.assign(F1.core || {}, { $, el, meter, shareBar, duelBar, monoHead, statStrip, segmented });
})(window.F1 = window.F1 || {});
