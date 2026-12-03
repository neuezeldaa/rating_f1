/* Файлы сезонов data/races/<сезон>.js: загрузка по требованию, столбцы строк и оценка за гонку при
 * текущих весах. Нужны разбору гонки, странице пилота и форме последних гонок на главной. */
(function (F1) {
  "use strict";

  const { meta } = F1.core;

  // Загрузка файлов сезонов: идущие (сезон → ждущие колбэки) и неудавшиеся.
  const loading = new Map();
  const failed = new Set();

  function loadSeason(key, done) {
    if (window.F1_RACES && window.F1_RACES[key]) {
      done(true);
      return;
    }
    if (failed.has(key)) {
      done(false);
      return;
    }
    if (loading.has(key)) {
      loading.get(key).push(done);
      return;
    }
    loading.set(key, [done]);
    const version = (meta && meta.generated_at) || "";
    const script = document.createElement("script");
    // ?v= — тот же номер, что у частей данных: после пересчёта браузер не возьмёт старый файл из кэша.
    script.src = `data/races/${encodeURIComponent(key)}.js${version ? `?v=${encodeURIComponent(version)}` : ""}`;
    const finish = (ok) => {
      const callbacks = loading.get(key) || [];
      loading.delete(key);
      if (!ok || !(window.F1_RACES && window.F1_RACES[key])) failed.add(key);
      for (const callback of callbacks) callback(ok && Boolean(window.F1_RACES && window.F1_RACES[key]));
    };
    script.addEventListener("load", () => finish(true));
    script.addEventListener("error", () => finish(false));
    document.head.append(script);
  }

  // Имя столбца строки гонки → его номер.
  function columns(data) {
    const map = {};
    data.cols.forEach((name, i) => { map[name] = i; });
    return map;
  }

  // Оценка за гонку при текущих весах: T строки — взвешенное среднее z групп (null — группы без
  // данных), затем 50 + 15·(T − μ)/σ по всем стартам сезона, как балл группы в карточке пилота.
  // Веса страницы — проценты, для среднего важен только их масштаб, поэтому пересчёт в доли не нужен.
  function ratingsFor(data, weights) {
    const groups = data.groups.map((id, i) => [i, Math.max(0, Number(weights[id]) || 0)])
      .filter(([, weight]) => weight > 0);
    const tOf = (g) => {
      if (!g || !groups.length) return null;
      let sum = 0;
      let total = 0;
      for (const [i, weight] of groups) {
        const value = g[i];
        if (value == null || !Number.isFinite(value)) continue;
        sum += weight * value;
        total += weight;
      }
      return total > 0 ? sum / total : null;
    };
    const byRound = new Map();
    const all = [];
    for (const race of data.races) {
      const values = (race.g || []).map(tOf);
      byRound.set(Number(race.round), values);
      for (const value of values) if (value != null) all.push(value);
    }
    const n = all.length;
    const mean = n ? all.reduce((s, v) => s + v, 0) / n : 0;
    const sd = n ? Math.sqrt(all.reduce((s, v) => s + (v - mean) ** 2, 0) / n) : 0;
    return (race) => (byRound.get(Number(race.round)) || []).map((t) => {
      if (t == null) return null;
      return Math.max(0, Math.min(100, sd > 0 ? 50 + (15 * (t - mean)) / sd : 50));
    });
  }

  // Гонки сезона по пилотам: id → [{ round, grid, finish, score, team, row, index, race }] по этапам.
  // finish = null — не классифицирован (сход, дисквалификация).
  function seasonForm(data, weights) {
    const C = columns(data);
    const scoresOf = ratingsFor(data, weights);
    const out = new Map();
    for (const race of data.races.slice().sort((a, b) => Number(a.round) - Number(b.round))) {
      const scores = scoresOf(race);
      race.rows.forEach((row, index) => {
        const id = data.drivers[row[C.driver]];
        if (!id) return;
        if (!out.has(id)) out.set(id, []);
        out.get(id).push({
          round: Number(race.round), grid: row[C.grid], finish: row[C.finish], score: scores[index],
          team: data.teams[row[C.team]], row, index, race,
        });
      });
    }
    return out;
  }

  F1.engine = Object.assign(F1.engine || {}, {
    loading, failed, loadSeason, columns, ratingsFor, seasonForm,
  });
})(window.F1 = window.F1 || {});
