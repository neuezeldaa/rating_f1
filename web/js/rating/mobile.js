/* Телефон: нижние листы и закреплённая строка выбранного пилота. */
(function (F1) {
  "use strict";

  const { $, EVER, EVER_KEY, L, el, everState, int, name } = F1.core;
  const { computeScope, state } = F1.engine;
  const { charts } = F1.rating;

  // ---------- телефон: строка выбранного пилота и нижние листы ----------
  function openSheet(which) {
    document.body.dataset.sheet = which;
    $("#sheet-backdrop").hidden = false;
    if (which === "driver") setTimeout(() => charts.forEach((c) => c.resize()), 220);
  }

  function closeSheet() {
    delete document.body.dataset.sheet;
    $("#sheet-backdrop").hidden = true;
  }

  function renderMobileBar() {
    const bar = $("#mobile-bar");
    const ever = state.scope === EVER_KEY;
    let title = null;
    let sub = "";
    if (ever) {
      const d = EVER.drivers.find((x) => x.id === everState.open);
      if (d) {
        title = d.name;
        sub = `#${d.rank} · ${L("балл", "score")} ${int(d.rating)}`;
      }
    } else {
      const e = state.driver && computeScope(state.scope).byId.get(state.driver);
      if (e) {
        title = name(e.id);
        sub = `${e.rankNow ? `#${e.rankNow} · ` : ""}${L("балл", "score")} ${int(e.score)}` +
          (e.band ? ` · ${int(e.band[0])}–${int(e.band[1])}` : "");
      }
    }
    bar.hidden = !title;
    if (!title) return;
    const text = el("div", "mb-text");
    text.append(el("span", "mb-name", title), el("span", "mb-sub", sub));
    const open = el("button", "mb-open", L("Подробнее ↑", "Details ↑"));
    open.type = "button";
    open.addEventListener("click", () => openSheet("driver"));
    bar.replaceChildren(text, open);
  }

  F1.rating = Object.assign(F1.rating || {}, { openSheet, closeSheet, renderMobileBar });
})(window.F1 = window.F1 || {});
