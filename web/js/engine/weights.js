/* Веса групп: готовые наборы, текущее состояние весов и доли групп в итоге. */
(function (F1) {
  "use strict";

  const { L, meta, PERIOD, scopeGroups, store } = F1.core;

  // ---------- веса и пересчёт ----------
  const ZERO = { results: 0, above_car: 0, quali: 0, pace: 0, racecraft: 0, clean: 0, teammate: 0, dotd: 0, career: 0 };
  const PRESETS = [
    { id: "default", name: L("Сбалансированный", "Balanced"),
      note: L("Обычная смесь всех групп", "Default mix of all groups") },
    { id: "results", name: L("Важнее результаты", "Results first"),
      note: L("Победы и очки весят больше всего", "Wins and points weigh most"),
      w: { ...ZERO, results: 40, above_car: 15, quali: 10, pace: 10, racecraft: 5, teammate: 15, career: 5 } },
    { id: "skill", name: L("Чистое мастерство", "Pure skill"),
      note: L("Убирает влияние машины", "Strips out the car"),
      w: { ...ZERO, results: 5, above_car: 20, quali: 15, pace: 15, racecraft: 15, teammate: 30 } },
    { id: "only", name: L("Только результаты", "Results only"),
      note: L("Ничего, кроме результатов", "Nothing but results"), w: { ...ZERO, results: 100 } },
  ];
  // «По данным»: вес группы пропорционален тому, насколько её балл следует за пилотом при смене
  // команды (validate.py). Округляем до 5%, как шаг ползунков.
  const DATA_WEIGHTS = meta.validation && meta.validation.data_weights;
  if (DATA_WEIGHTS) {
    PRESETS.push({ id: "data", name: L("По данным", "By the data"),
      note: L("Больше веса тому, что следует за пилотом", "More weight to what follows the driver"),
      w: { ...ZERO, ...Object.fromEntries(Object.entries(DATA_WEIGHTS).map(([k, v]) => [k, 5 * Math.round(20 * v)])) } });
  }

  const TOP_N = 15;  // столько строк показывать в свёрнутой таблице
  // Ключи sessionStorage: по ним выбранные веса переходят между страницами вкладки (js/core/store.js).
  const STORE_KEYS = { preset: "weights.preset", custom: "weights.custom" };
  const state = {
    scope: PERIOD, showAll: false, driver: null, compare: null, sort: "score", preset: "default", custom: null,
    expanded: false,
    weightTab: "presets",  // вкладка весов: готовые наборы или свои ползунки
    hops: 1,               // граф: 1 — прямые напарники, 2 — два шага, 0 — вся сеть
    more: false,           // раскрыт ли блок «Подробнее» в карточке
    race: null,            // открытый разбор гонки: { season, round, driver } (js/race)
  };
  // Восстанавливаем только известное: набор из PRESETS и объект весов с числовыми значениями.
  // Чужое или испорченное хранилище не должно менять рейтинг.
  const savedPreset = store.load(STORE_KEYS.preset, "default");
  if (PRESETS.some((preset) => preset.id === savedPreset)) state.preset = savedPreset;
  const savedCustom = store.load(STORE_KEYS.custom, null);
  const customKeys = savedCustom && typeof savedCustom === "object" && !Array.isArray(savedCustom)
    ? Object.keys(savedCustom) : [];
  if (customKeys.length && customKeys.every((key) => key in ZERO)
      && customKeys.every((key) => typeof savedCustom[key] === "number" && Number.isFinite(savedCustom[key]))) {
    state.custom = savedCustom;
  }

  // Веса «Сбалансированного» набора (config.py), в процентах.
  function defaultWeights(isPeriod) {
    const base = isPeriod ? meta.weights.period : meta.weights.season;
    return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Math.round(100 * v)]));
  }
  const isDefaultWeights = () => !state.custom && state.preset === "default";

  function weightsFor(isPeriod) {
    if (state.custom) return state.custom;
    const preset = PRESETS.find((p) => p.id === state.preset);
    if (preset && preset.w) return preset.w;
    return defaultWeights(isPeriod);
  }

  // Доля группы в итоге: итог делится на сумму весов, а она не обязана быть 100.
  function weightShares(weights, key) {
    const groups = scopeGroups(key);
    const total = groups.reduce((s, g) => s + (weights[g.id] || 0), 0);
    const share = (gid) => `${total > 0 ? Math.round(100 * (weights[gid] || 0) / total) : 0}%`;
    return { share, summary: groups.map((g) => `${g.name} ${share(g.id)}`).join(" · ") };
  }

  F1.engine = Object.assign(F1.engine || {}, {
    ZERO, PRESETS, DATA_WEIGHTS, TOP_N, STORE_KEYS, state, defaultWeights, isDefaultWeights, weightsFor,
    weightShares,
  });
})(window.F1 = window.F1 || {});
