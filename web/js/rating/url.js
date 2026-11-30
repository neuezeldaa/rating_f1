/* Адрес страницы рейтинга: охват, пилот и сравнение — чтение и запись; кнопки «Назад» и «Вперёд».
 * Разбор гонки живёт на странице «Гонки»: старый адрес #race/<сезон>/<этап>[/<пилот>] переадресуется туда.
 */
(function (F1) {
  "use strict";

  const { EVER, EVER_KEY, EVER_TOP, HAS_EVER, drivers, everState, scopes, sectionHref, syncLangLink } = F1.core;
  const { state } = F1.engine;
  const render = (...args) => F1.rating.render(...args);

  // ---------- состояние в адресе ----------
  const RACE_KEY = "race";
  // Адрес, который страница показывает сейчас: события истории с тем же адресом — не переход.
  let routed = location.hash;
  function readHash() {
    const parts = decodeURIComponent(location.hash.replace(/^#/, "")).split("/");
    if (parts[0] === RACE_KEY) {
      // #race/2024/12/max_verstappen — разбор гонки: он теперь на race.html
      const [, season, round, driver] = parts;
      if (scopes[season] && Number(round) > 0) {
        location.replace(sectionHref("races", `#${[season, round, ...(driver && drivers[driver] ? [driver] : [])].join("/")}`));
        return true;
      }
      return false;
    }
    const [scope, driver, other] = parts;
    if (scope === EVER_KEY && HAS_EVER) {
      state.scope = EVER_KEY;  // #ever/ayrton-senna — раскрытая строка таблицы всех времён
      const opened = driver && EVER.drivers.find((d) => d.id === driver);
      if (opened) {
        everState.open = driver;
        everState.expanded = opened.rank > EVER_TOP;  // пилот ниже топа — показать всю таблицу
      }
      return false;
    }
    if (scopes[scope]) state.scope = scope;
    if (driver && drivers[driver]) state.driver = driver;
    if (other && drivers[other] && other !== state.driver) state.compare = other;
    return false;
  }

  function writeHash() {
    const parts = [state.scope];
    if (state.scope === EVER_KEY) {
      if (everState.open) parts.push(everState.open);
    } else {
      if (state.driver) parts.push(state.driver);
      if (state.driver && state.compare) parts.push(state.compare);
    }
    const hash = `#${parts.join("/")}`;
    if (location.hash !== hash) history.replaceState(null, "", hash);
    routed = location.hash;
    syncLangLink();
  }

  // «Назад» и «Вперёд» браузера, ссылки вида #<охват>/<пилот> внутри страницы.
  const onRoute = () => {
    if (location.hash === routed) return;
    routed = location.hash;
    if (readHash()) return;  // старый адрес разбора гонки — уходим на страницу «Гонки»
    render();
  };
  window.addEventListener("popstate", onRoute);
  window.addEventListener("hashchange", onRoute);

  F1.rating = Object.assign(F1.rating || {}, { RACE_KEY, readHash, writeHash, onRoute });
})(window.F1 = window.F1 || {});
