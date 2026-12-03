/* Страница пилота: выбранный охват и пилот, строка охвата и линейный график без библиотек. */
(function (F1) {
  "use strict";

  const { L, PERIOD, el } = F1.core;
  const { computeScope } = F1.engine;

  // scope — сезон или весь период, id — пилот; seasons — догружены ли все сезоны (история).
  const view = { scope: null, id: null, seasons: false };

  const isPeriod = () => view.scope === PERIOD;

  // Пилоты охвата с местом — по местам: по ним ходят стрелки «выше / ниже».
  function ranked() {
    return computeScope(view.scope).entries.filter((e) => e.rankNow).sort((a, b) => a.rankNow - b.rankNow);
  }

  // Запись пилота в текущем охвате и её окружение.
  function current() {
    const scope = computeScope(view.scope);
    return { scope, entry: scope.byId.get(view.id) || null };
  }

  const NS = "http://www.w3.org/2000/svg";
  function svgNode(tag, attrs) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }
  const pairs = (points) => points.map((p) => `${p.x.toFixed(2)},${(100 - p.y).toFixed(2)}`).join(" ");

  // График балла 0–100: линия пилота, линия напарника, вилка заливкой и точки-ссылки.
  // points: [{ x, y, cls, title, href, lo, hi }], x — проценты ширины; ticks — подписи снизу.
  function lineChart({ points, mate, ticks, label }) {
    const box = el("div", "line-chart");
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", label);
    const svg = svgNode("svg", { viewBox: "0 0 100 100", preserveAspectRatio: "none", class: "line-svg" });
    for (const [y, cls] of [[0, "edge"], [50, "mid"], [100, "edge"]]) {
      svg.append(svgNode("line", { x1: 0, x2: 100, y1: y, y2: y, class: cls, "vector-effect": "non-scaling-stroke" }));
    }
    const banded = points.filter((p) => p.lo != null && p.hi != null);
    if (banded.length > 1) {
      const top = banded.map((p) => `${p.x.toFixed(2)},${(100 - p.hi).toFixed(2)}`);
      const bottom = banded.slice().reverse().map((p) => `${p.x.toFixed(2)},${(100 - p.lo).toFixed(2)}`);
      svg.append(svgNode("polygon", { points: [...top, ...bottom].join(" "), class: "band" }));
    }
    if (mate && mate.length > 1) {
      svg.append(svgNode("polyline", { points: pairs(mate), class: "mate", "vector-effect": "non-scaling-stroke" }));
    }
    if (points.length > 1) {
      svg.append(svgNode("polyline", { points: pairs(points), class: "main", "vector-effect": "non-scaling-stroke" }));
    }
    box.append(svg);
    for (const [value, text] of [[100, "100"], [50, "50"], [0, "0"]]) {
      const mark = el("span", "line-axis", text);
      mark.style.top = `${100 - value}%`;
      box.append(mark);
    }
    for (const p of points) {
      const dot = el(p.href ? "a" : "span", `line-dot ${p.cls || ""}`);
      if (p.href) dot.href = p.href;
      dot.title = p.title || "";
      dot.setAttribute("aria-label", p.title || "");
      dot.style.left = `${p.x}%`;
      dot.style.top = `${100 - p.y}%`;
      box.append(dot);
    }
    const wrap = el("div", "line-wrap");
    const axis = el("div", "line-ticks");
    for (const [x, text] of ticks) {
      const node = el("span", null, text);
      node.style.left = `${x}%`;
      axis.append(node);
    }
    wrap.append(box, axis);
    return wrap;
  }

  // Подписи легенды под графиком: [класс образца, текст].
  function legend(items) {
    const box = el("div", "chart-legend");
    for (const [cls, text] of items) {
      const item = el("span", "chart-legend-item");
      item.append(el("span", `swatch ${cls}`), text);
      box.append(item);
    }
    return box;
  }

  const scopeTitle = (key) => (key === PERIOD ? L("Все сезоны", "All seasons") : L(`Сезон ${key}`, `Season ${key}`));

  F1.driver = Object.assign(F1.driver || {}, { view, isPeriod, ranked, current, lineChart, legend, scopeTitle });
})(window.F1 = window.F1 || {});
