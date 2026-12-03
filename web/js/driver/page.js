/* Страница пилота driver.html: вход. Охват и пилот — в адресе (#2026/max_verstappen, #all/hamilton);
 * сначала рисуется по части охвата, затем догружаются файл гонок сезона и остальные сезоны (история). */
(function (F1) {
  "use strict";

  const { $, L, PERIOD, SEASON_KEYS, drivers, el, meta, need, scopes, sectionHref, start, syncLangLink, name } = F1.core;
  const { loadSeason, state } = F1.engine;
  const { view, ranked, render, scopeTitle } = F1.driver;

  const SCOPES = [PERIOD, ...SEASON_KEYS];
  const CURRENT = String((meta.data_through && meta.data_through.season) || SEASON_KEYS[0] || "");

  function decode(part) {
    try {
      return decodeURIComponent(part);
    } catch (error) {
      return part;
    }
  }

  // #<охват>/<пилот>: неизвестный охват — текущий сезон; пилот без записи выбирается после загрузки охвата.
  function readHash() {
    const [scope, id] = location.hash.replace(/^#/, "").split("/").map(decode);
    return { scope: SCOPES.includes(scope) ? scope : CURRENT, id: id && drivers[id] ? id : null };
  }

  const hashOf = () => `#${view.scope}/${view.id}`;

  // Адрес пишется без новой записи истории: «Назад» возвращает на прошлую страницу, а не по пилотам.
  function writeHash() {
    const hash = hashOf();
    if (location.hash !== hash) {
      try {
        history.replaceState(null, "", hash);
      } catch (error) {
        location.hash = hash;  // file:// без History API: якорь тоже переключает страницу
      }
    }
    syncLangLink();
  }

  // Список пилотов охвата и кнопки «выше / ниже».
  function renderPicker() {
    const list = ranked();
    const select = $("#driver-pick");
    select.replaceChildren();
    for (const e of list) {
      const option = el("option", null, `${e.rankNow}. ${name(e.id)}`);
      option.value = e.id;
      select.append(option);
    }
    const at = list.findIndex((e) => e.id === view.id);
    if (at < 0 && view.id) {
      const option = el("option", null, name(view.id));
      option.value = view.id;
      select.append(option);
    }
    select.value = view.id || "";
    $("#driver-up").disabled = at <= 0;
    $("#driver-down").disabled = at < 0 || at >= list.length - 1;
    const scopeSelect = $("#driver-scope");
    scopeSelect.value = view.scope;
    const back = $("#driver-back");
    back.textContent = view.scope === PERIOD ? L("← Рейтинг за все сезоны", "← All-season rating")
      : L("← Рейтинг сезона", "← Season rating");
    back.href = sectionHref("rating", `#${view.scope}/${view.id}`);
  }

  // Показать пилота в охвате; нет пилота или его нет в охвате — лидер таблицы.
  let generation = 0;
  function show(scope, id) {
    const mine = ++generation;
    view.scope = scope;
    state.scope = scope;  // детали карточки (аккуратность, дождь) смотрят на охват движка
    need([`season/${scope}`], (ok) => {
      if (mine !== generation || !ok) return;
      const list = ranked();
      const known = id && scopes[scope].some((e) => e.id === id);
      view.id = known ? id : id && drivers[id] ? id : list.length ? list[0].id : null;
      state.driver = view.id;
      render();
      renderPicker();
      writeHash();
      // Догружается следом: файл гонок сезона (плитки, точки на графике) и остальные сезоны (история).
      if (scope !== PERIOD) loadSeason(scope, (loaded) => { if (loaded && mine === generation) render(); });
      if (!view.seasons) {
        need(SCOPES.map((key) => `season/${key}`), (loaded) => {
          view.seasons = Boolean(loaded);
          if (mine === generation) render();
        });
      }
    });
  }

  function step(shift) {
    const list = ranked();
    const at = list.findIndex((e) => e.id === view.id);
    const next = list[at + shift];
    if (next) show(view.scope, next.id);
  }

  const initial = readHash();
  start({
    needs: [`season/${initial.scope}`],
    init() {
      const scopeSelect = $("#driver-scope");
      for (const key of SCOPES) {
        const option = el("option", null, scopeTitle(key));
        option.value = key;
        scopeSelect.append(option);
      }
      scopeSelect.addEventListener("change", () => show(scopeSelect.value, view.id));
      $("#driver-pick").addEventListener("change", (event) => show(view.scope, event.target.value));
      $("#driver-up").addEventListener("click", () => step(-1));
      $("#driver-down").addEventListener("click", () => step(1));
      window.addEventListener("hashchange", () => {
        const next = readHash();
        if (next.scope !== view.scope || next.id !== view.id) show(next.scope, next.id);
      });
      show(initial.scope, initial.id);
    },
  });

  F1.driver = Object.assign(F1.driver || {}, { writeHash });
})(window.F1 = window.F1 || {});
