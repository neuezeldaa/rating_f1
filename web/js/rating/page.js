/* Рейтинг пилотов F1 — страница rating.html: охват, веса, таблица, карточка пилота и сравнение.
 * В адресе хранится охват, пилот и с кем он сравнивается: #all/max_verstappen, #2026/antonelli,
 * #all/max_verstappen/hamilton. Граф напарников, F1.5, методика и разбор гонки — свои страницы.
 */
(function (F1) {
  "use strict";

  const {
    $, L, DATA, meta, scopes, EVER, EVER_KEY, everState, DESKTOP, MOBILE, store, start,
  } = F1.core;
  const { STORE_KEYS, state, cache, computeScope } = F1.engine;
  const {
    readHash, writeHash, renderHeader, syncScopeSeg, renderWeights, syncWeightLabels, renderScopeNote,
    renderTable, renderDriver, renderMobileBar, charts, closeSheet,
  } = F1.rating;

  if (!DATA || !DATA.scopes) {
    $("#subtitle").textContent = L("Нет данных: запустите python -m rating_f1.pipeline",
      "No data: run python -m rating_f1.pipeline");
    return;
  }

  // ---------- общий рендер ----------
  function renderAll(withWeights = true) {
    cache.clear();
    // Выбранные веса переходят на другие страницы вкладки (js/core/store.js).
    store.save(STORE_KEYS.preset, state.preset);
    store.save(STORE_KEYS.custom, state.custom);
    if (withWeights) renderWeights();
    else syncWeightLabels();
    renderTable();
    renderDriver();
    renderMobileBar();
  }

  function render() {
    const ever = state.scope === EVER_KEY;
    if (ever) {
      // «Все времена»: та же таблица и карточка, но свои пилоты (F1DB) и свои группы
      if (!EVER.drivers.some((d) => d.id === everState.open)) {
        everState.open = EVER.drivers.reduce((a, b) => (b.rank < a.rank ? b : a)).id;
      }
    } else {
      if (!state.driver || !scopes[state.scope].some((e) => e.id === state.driver)) {
        const first = computeScope(state.scope).entries.filter((e) => e.eligible).sort((a, b) => b.score - a.score)[0];
        state.driver = first ? first.id : null;
        state.compare = null;
      }
      if (state.compare && (state.compare === state.driver || !scopes[state.scope].some((e) => e.id === state.compare))) {
        state.compare = null;
      }
    }
    syncScopeSeg();
    renderScopeNote();
    renderAll();
    writeHash();
  }

  // Страна по-английски — из идентификатора F1DB: «united-kingdom» → «United Kingdom».
  const EVER_COUNTRY_EN = { "united-states-of-america": "USA", "united-kingdom": "UK" };
  const everCountry = (id) => (!id ? null : EVER_COUNTRY_EN[id]
    || id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" "));

  // Панель весов: на большом экране и в листе на телефоне раскрыта, в одной колонке — сворачивается.
  function syncLayout() {
    $("#weights-panel").open = DESKTOP.matches || MOBILE.matches;
    if (!MOBILE.matches) closeSheet();
  }

  // Экспорт до начального рендера: заглушки в других файлах зовут эти функции уже при первой отрисовке.
  F1.rating = Object.assign(F1.rating || {}, { renderAll, render, EVER_COUNTRY_EN, everCountry, syncLayout });

  // Карточке пилота нужна история по всем сезонам, поэтому догружаются все season/<охват>.
  start({
    needs: (meta.scopes || []).map((key) => `season/${key}`),
    init() {
      if (readHash()) return;  // #race/… — уходим на страницу «Гонки»
      renderHeader();
      syncLayout();
      render();
      $("#sheet-backdrop").addEventListener("click", closeSheet);
      for (const button of document.querySelectorAll("[data-sheet-close]")) button.addEventListener("click", closeSheet);
      document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeSheet(); });
      window.addEventListener("resize", () => charts.forEach((c) => c.resize()));
      for (const query of [DESKTOP, MOBILE]) {
        query.addEventListener("change", () => {
          syncLayout();
          renderDriver();
        });
      }
    },
  });
})(window.F1 = window.F1 || {});
