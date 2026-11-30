/* Общее ядро разметки: выбор элемента по селектору и мелкие узлы карточки и таблиц. */
(function (F1) {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // band — вилка балла [от, до]: рисуется тонким «усом» поверх шкалы.
  function meter(score, label, band) {
    const box = el("div", "meter");
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", label);
    const fill = el("div", "fill");
    fill.style.width = `${Math.max(0, Math.min(100, score))}%`;
    box.append(fill, el("div", "mid"));
    if (band) {
      const whisker = el("div", "band");
      whisker.style.left = `${band[0]}%`;
      whisker.style.width = `${Math.max(0, band[1] - band[0])}%`;
      box.append(whisker);
    }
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

  F1.core = Object.assign(F1.core || {}, { $, el, meter, monoHead, statStrip });
})(window.F1 = window.F1 || {});
