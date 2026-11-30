/* Охват страницы рейтинга: сегменты «Все времена»/«Все сезоны», список сезонов и выбранный охват. */
(function (F1) {
  "use strict";

  const {
    $, EN, EVER, EVER_KEY, HAS_EVER, L, PERIOD, SEASON_KEYS, el, meta, scopes,
  } = F1.core;
  const { state } = F1.engine;
  const render = (...args) => F1.rating.render(...args);

  // ---------- шапка: охват, ссылки, язык ----------
  function scopeLabel(key) {
    if (key === EVER_KEY) return L(`Все времена ${EVER.period[0]}–${EVER.period[1]}`, `All time ${EVER.period[0]}–${EVER.period[1]}`);
    return key === PERIOD ? L(`Все сезоны ${meta.period[0]}–${meta.period[1]}`, `All seasons ${meta.period[0]}–${meta.period[1]}`)
      : L(`Сезон ${key}`, `Season ${key}`);
  }

  function setScope(key) {
    state.scope = key;
    if (key !== EVER_KEY && !scopes[key].some((e) => e.id === state.driver)) state.driver = null;
    render();
  }

  // Охват — сегменты: «Все времена», весь период и сезон (список сезонов — в третьем сегменте).
  function renderHeader() {
    const seg = $("#scope-seg");
    seg.replaceChildren();
    for (const key of [...(HAS_EVER ? [EVER_KEY] : []), PERIOD]) {
      const button = el("button", null, scopeLabel(key));
      button.type = "button";
      button.dataset.scope = key;
      button.addEventListener("click", () => setScope(key));
      seg.append(button);
    }
    const select = el("select");
    select.id = "scope-season";
    select.setAttribute("aria-label", L("Сезон", "Season"));
    const placeholder = el("option", null, L("Сезон", "Season"));
    placeholder.value = "";
    select.append(placeholder);
    for (const key of SEASON_KEYS) {
      const option = el("option", null, scopeLabel(key));
      option.value = key;
      select.append(option);
    }
    select.addEventListener("change", () => { if (select.value) setScope(select.value); });
    seg.append(select);
  }

  function syncScopeSeg() {
    for (const button of document.querySelectorAll("#scope-seg button")) {
      button.setAttribute("aria-pressed", String(button.dataset.scope === state.scope));
    }
    const select = $("#scope-season");
    const isSeason = state.scope !== PERIOD && state.scope !== EVER_KEY;
    select.value = isSeason ? state.scope : "";
    select.classList.toggle("active", isSeason);
  }

  F1.rating = Object.assign(F1.rating || {}, { scopeLabel, setScope, renderHeader, syncScopeSeg });
})(window.F1 = window.F1 || {});
