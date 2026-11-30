/* Страница «F1.5»: чемпионат без топ-команд и выбранный сезон — в адресе (#2010). */
(function (F1) {
  "use strict";

  const { $, el, need, start, sectionHref } = F1.core;
  const { state, F15, f15Choice } = F1.engine;
  const { renderF15, setPick } = F1.f15;

  // Сезоны F1.5 — от новых к старым: список сезона начинается с последнего.
  const SEASONS = Object.keys(F15.seasons || {}).sort((a, b) => Number(b) - Number(a));
  const LAST = SEASONS[0] || "";

  // Сезон из адреса; неизвестный или пустой — последний, чтобы страница открывалась без якоря.
  function hashSeason() {
    const value = location.hash.replace(/^#/, "");
    return SEASONS.includes(value) ? value : LAST;
  }

  // Показать сезон: догрузить таблицу рейтинга этого сезона (по ней подсвечиваются пилоты) и перерисовать.
  // Часть может грузиться не сразу: рисуем только тот сезон, который выбран последним.
  let wanted = hashSeason();

  function show(season) {
    wanted = season;
    const select = $("#f15-season");
    if (select) select.value = season;
    need([`season/${season}`], (loaded) => {
      if (!loaded || wanted !== season) return;
      state.scope = season;
      renderF15();
    });
  }

  // Адрес пишется без нового шага истории: «Назад» возвращает на прошлую страницу, а не по сезонам.
  function writeHash(season) {
    const hash = `#${season}`;
    if (location.hash === hash) return;
    try {
      history.replaceState(null, "", hash);
    } catch (error) {
      location.hash = hash;  // file:// без History API: якорь тоже переключает сезон (hashchange)
    }
  }

  // Смена сезона в списке: таблица, адрес и отметка в списке.
  function choose(season) {
    if (!SEASONS.includes(season)) return;
    show(season);
    writeHash(season);
  }

  // Ручная правка адреса переключает сезон так же, как список; битый якорь правим на последний сезон.
  function applyHash() {
    const season = hashSeason();
    show(season);
    writeHash(season);
  }

  const initial = hashSeason();

  start({
    needs: [`season/${initial}`],
    init() {
      const select = $("#f15-season");
      for (const season of SEASONS) {
        const option = el("option", null, season);
        option.value = season;
        select.append(option);
      }
      select.value = initial;
      state.scope = initial;
      renderF15();
      setPick((id) => {
        location.href = sectionHref("rating", `#${state.scope}/${id}`);
      });
      select.addEventListener("change", () => choose(select.value));
      // Кнопка «Вернуть как по правилу» — как на старой странице: выбор команд сезона сбрасывается.
      $("#f15-reset").addEventListener("click", () => {
        f15Choice.delete(state.scope);
        renderF15();
      });
      window.addEventListener("hashchange", applyHash);
    },
  });
})(window.F1 = window.F1 || {});
