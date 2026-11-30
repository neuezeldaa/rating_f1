/* Страница «Гонки»: плитки этапов года (#2024) и разбор гонки (#2024/12, #2024/12/max_verstappen).
 * Плитки и разбор рисует js/race/view.js; этот файл — вход страницы: читает адрес, прячет и
 * показывает блоки и даёт разбору свои переходы (routes). */
(function (F1) {
  "use strict";

  const { $, el, need, start, meta, DATA, syncLangLink } = F1.core;
  const { state } = F1.engine;
  const { show, hide, setRoutes } = F1.race;

  // Текущий сезон — по данным: без якоря и с неизвестным сезоном открываются плитки текущего.
  const CURRENT = String((meta.data_through && meta.data_through.season) || "");
  const SEASONS = Object.keys(DATA.races || {}).sort((a, b) => Number(b) - Number(a));

  // Декодирование части адреса не должно ронять страницу на битом «%».
  function decode(part) {
    try {
      return decodeURIComponent(part);
    } catch (error) {
      return part;
    }
  }

  // #<сезон>[/<этап>[/<пилот>]]; неизвестный сезон — текущий, без этапа — плитки сезона.
  function hashRoute() {
    const [season, round, driver] = location.hash.replace(/^#/, "").split("/").map(decode);
    const number = Number(round);
    return {
      season: SEASONS.includes(season) ? season : CURRENT,
      round: Number.isInteger(number) && number > 0 ? number : null,
      driver: driver || null,
    };
  }

  function raceHash(race) {
    return `#${[race.season, race.round, ...(race.driver ? [race.driver] : [])].join("/")}`;
  }

  // Номер показа: ответ прошлой догрузки сезона не должен перерисовать новую гонку.
  let generation = 0;

  // Плитки этапов сезона: список сезонов, выбор сезона и карточка плиток.
  function showTiles(key) {
    generation += 1;
    state.scope = key;
    state.race = null;
    const row = $("#races-season-row");
    const view = $("#race-view");
    if (row) row.hidden = false;
    if (view) view.hidden = true;
    hide();
    const select = $("#races-season");
    if (select) select.value = key;
    F1.race.season(key);
  }

  // Разбор гонки: карточка «Влияние гонки» считает рейтинг по этапам, поэтому часть
  // season/<сезон> догружается до показа.
  function showRace(route) {
    const mine = ++generation;
    state.scope = route.season;
    if (route.driver) state.driver = route.driver;
    const race = { season: route.season, round: route.round, driver: route.driver };
    state.race = race;
    const row = $("#races-season-row");
    const card = $("#races-card");
    const view = $("#race-view");
    if (row) row.hidden = true;
    if (card) card.hidden = true;
    if (view) view.hidden = false;
    need([`season/${route.season}`], () => {
      if (mine !== generation) return;  // за это время выбрали другой адрес
      show(race);
    });
  }

  function showRoute(route) {
    if (route.round) showRace(route);
    else showTiles(route.season);
  }

  // Переходы разбора: новый адрес — запись истории (стрелки и список этапов, «Назад» возвращает
  // к прошлой гонке), выделенный пилот в итогах — без новой записи.
  const routes = {
    open(season, round, driver) {
      const hash = raceHash({ season: String(season), round: Number(round), driver: driver || null });
      if (location.hash !== hash) location.hash = hash;
    },
    close() {
      if (!state.race) return;
      const hash = `#${state.race.season}`;
      if (location.hash !== hash) location.hash = hash;
    },
    write() {
      if (!state.race) return;
      const hash = raceHash(state.race);
      if (location.hash === hash) return;
      try {
        history.replaceState(null, "", hash);
      } catch (error) {
        location.hash = hash;  // file:// без History API: якорь тоже переключает вид
      }
      syncLangLink();
    },
  };

  // Смена сезона для плиток: адрес без новой записи истории, как на f15.html.
  function choose(key) {
    if (!SEASONS.includes(key)) return;
    showTiles(key);
    const hash = `#${key}`;
    if (location.hash !== hash) {
      try {
        history.replaceState(null, "", hash);
      } catch (error) {
        location.hash = hash;
      }
    }
    syncLangLink();
  }

  // Ручная правка адреса (и «Назад»/«Вперёд») показывает вид заново и прокручивает наверх.
  function applyHash() {
    showRoute(hashRoute());
    syncLangLink();  // переключатель языка ведёт на тот же сезон и этап
    window.scrollTo(0, 0);
  }

  const initial = hashRoute();

  start({
    needs: initial.round ? [`season/${initial.season}`] : [],
    init() {
      const select = $("#races-season");
      for (const key of SEASONS) {
        const option = el("option", null, key);
        option.value = key;
        select.append(option);
      }
      select.addEventListener("change", () => choose(select.value));
      setRoutes(routes);
      showRoute(initial);
      window.addEventListener("hashchange", applyHash);
    },
  });
})(window.F1 = window.F1 || {});
