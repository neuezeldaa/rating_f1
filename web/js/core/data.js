/* Данные сайта из частей window.F1_PARTS: охваты, группы, признаки и общие константы страницы. */
(function (F1) {
  "use strict";

  const { EN } = F1.core;

  // Части данных страницы задают window.F1_PARTS (data/core.js и другие), F1_DATA — собранная
  // из них сводка. Пустые словари создаём здесь: ссылки модулей на DATA.scopes, DATA.draws и
  // DATA.by_round должны остаться на тот же объект, когда часть догрузится позже.
  window.F1_DATA = window.F1_DATA || {};
  const DATA = window.F1_DATA;
  DATA.scopes = DATA.scopes || {};
  DATA.draws = DATA.draws || {};
  DATA.by_round = DATA.by_round || {};

  // Слияние части на один уровень: объект ключа сохраняется, поэтому догруженный охват виден
  // и там, где модуль взял ссылку на DATA.scopes при загрузке.
  function mergePart(name) {
    const part = window.F1_PARTS && window.F1_PARTS[name];
    if (!part) return false;
    for (const key of Object.keys(part)) DATA[key] = Object.assign(DATA[key] || {}, part[key]);
    return true;
  }
  for (const name of Object.keys(window.F1_PARTS || {})) mergePart(name);

  const meta = DATA.meta || {};
  const drivers = DATA.drivers || {};
  const scopes = DATA.scopes;
  const PERIOD = "all";
  const GROUPS = meta.groups || [];
  const FEATURES = meta.features || [];
  // Английские названия групп и признаков (в данных — русские, composite.py).
  const GROUP_EN = {
    results: ["Results", "Points, wins, podiums, championship position — what the driver actually delivered."],
    above_car: ["Above the car", "Points and places beyond what a car of this level usually delivers; standout " +
      "races — a podium in a midfield car."],
    quali: ["Qualifying", "Poles, reaching Q3, gap to the fastest time, average position."],
    pace: ["Race pace", "Gap to the median of the field on clean laps and consistency of pace."],
    racecraft: ["Racecraft", "First lap, overtakes and defending on track, places gained beyond expectation."],
    clean: ["Clean driving", "For reference, not in the total by default: it barely repeats in the data. Own crashes " +
      "and spins, collisions per stewards' decisions, other time penalties. Failures and other drivers' collisions " +
      "do not count."],
    teammate: ["Vs teammate", "Teammate network model: qualifying, pace and finish adjusted for the strength of " +
      "teammates; share of the team's points."],
    dotd: ["Driver of the Day", "Season rating only: the share of races where fans voted the driver Driver of the " +
      "Day (Formula 1 poll, since 2016). Not part of the all-season summary."],
    career: ["Career", "All-season summary only: quality and longevity. Since the F1 debut — seasons in F1, seasons " +
      "ahead of the teammate in the championship, titles; over our seasons — margin above average."],
  };
  const FEATURE_EN = {
    ppr: "Points per race", win_rate: "Wins", podium_rate: "Podiums", top10_rate: "Points finishes", champ: "Championship position (points for it)",
    points_above_car: "Points above the car level, per race", pos_above_car: "Places above the car level",
    standout_rate: "Standout races", pole_rate: "Poles", q3_rate: "Reached Q3 (before 2006 — top 10)",
    quali_gap: "Gap to the best in qualifying", quali_pos: "Average qualifying position",
    race_pace: "Pace: gap to the field median", consistency: "Lap time spread",
    lap1_vs_exp: "First lap: places beyond expectation", overtakes: "On-track overtakes per race",
    overtaken: "Times overtaken per race", gain_vs_exp: "Places per race beyond expectation",
    err_rate: "Own crashes and spins", collision_rate: "Collisions per stewards' decisions",
    penalty_rate: "Other time penalties", car_quali: "Quali vs teammates, s/lap", car_pace: "Pace vs teammates, s/lap",
    car_race: "Finish vs teammates", team_share: "Share of team points", dotd_rate: "Driver of the Day: share of races",
    seasons: "Seasons in F1 since debut",
    ahead: "Seasons ahead of teammate", titles: "Career titles", above_avg: "Margin above average over seasons",
    records: "Records: points for years held",
  };
  if (EN) {
    for (const g of GROUPS) if (GROUP_EN[g.id]) [g.name, g.about] = GROUP_EN[g.id];
    for (const f of FEATURES) if (FEATURE_EN[f.id]) f.name = FEATURE_EN[f.id];
  }
  const MINUS = "−";
  // Три раскладки: три колонки (от 1280 px), одна колонка, телефон (до 640 px) — как в css/layout.css.
  const DESKTOP = window.matchMedia("(min-width: 1280px)");
  const MOBILE = window.matchMedia("(max-width: 639px)");
  const SEASON_KEYS = (meta.scopes || []).filter((k) => k !== PERIOD);
  // «Все времена» (1950+, alltime.py) — первая вкладка «Охвата»: та же таблица и карточка, свои группы.
  const EVER = DATA.alltime || {};
  const EVER_KEY = "ever";
  const HAS_EVER = Boolean(EVER.drivers && EVER.drivers.length);
  const everState = { sort: "rating", expanded: false, open: null };  // open — выбранный пилот
  const EVER_TOP = 25;
  // Группы охвата: «Карьера» — только в общей сводке, «Гонщик дня» — только в сезонах, где шло голосование.
  const DOTD_FROM = (meta.counts && meta.counts.dotd_from) || 2016;
  function scopeGroups(key) {
    if (key === PERIOD) return GROUPS.filter((g) => g.id !== "dotd");
    return GROUPS.filter((g) => g.id !== "career" && (g.id !== "dotd" || Number(key) >= DOTD_FROM));
  }

  // Догрузка частей данных: тег <script src="data/<имя>.js?v=<meta.generated_at>">, как loadSeason
  // в js/race/common.js. Уже подключённые и уже грузящиеся части повторно не грузятся: колбэки
  // одной части собираются в один список. Части, из которых модули что-то вычисляют уже при
  // загрузке (alltime → HAS_EVER, graph → gNodes, f15), страница обязана подключить тегом
  // <script> до своего кода: догрузка после загрузки модулей их начальные значения не обновит.
  const loading = {};
  function need(names, done) {
    const fresh = names.filter((name) => !(window.F1_PARTS && window.F1_PARTS[name]));
    if (!fresh.length) {
      done(true);
      return;
    }
    let left = fresh.length;
    let ok = true;
    for (const name of fresh) {
      const finish = (loaded) => {
        ok = ok && loaded;
        left -= 1;
        if (!left) done(ok);
      };
      if (loading[name]) {
        loading[name].push(finish);
        continue;
      }
      loading[name] = [finish];
      const tag = document.createElement("script");
      tag.src = `data/${name}.js?v=${encodeURIComponent(meta.generated_at || "")}`;
      tag.onload = () => {
        const callbacks = loading[name] || [];
        delete loading[name];
        const loaded = mergePart(name);
        for (const callback of callbacks) callback(loaded);
      };
      tag.onerror = () => {
        const callbacks = loading[name] || [];
        delete loading[name];
        for (const callback of callbacks) callback(false);
      };
      document.head.append(tag);
    }
  }

  F1.core = Object.assign(F1.core || {}, {
    DATA, meta, drivers, scopes, PERIOD, GROUPS, FEATURES, GROUP_EN, FEATURE_EN, MINUS,
    DESKTOP, MOBILE, SEASON_KEYS, EVER, EVER_KEY, HAS_EVER, everState, EVER_TOP, DOTD_FROM,
    scopeGroups, mergePart, need,
  });
})(window.F1 = window.F1 || {});
