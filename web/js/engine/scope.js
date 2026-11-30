/* Расчёт охвата: баллы и места, вилки по пересчётам и путь по ходу сезона. */
(function (F1) {
  "use strict";

  const { DATA, meta, scopes, PERIOD, scopeGroups, L, int, name, ord } = F1.core;
  const { weightsFor } = F1.engine;

  // ---------- вилки: пересчёты рейтинга на перевыбранных этапах ----------
  // DATA.draws[охват]: z групп каждого пилота в каждом пересчёте (int16 × 1000, base64),
  // порядок — пилот × группа × пересчёт. Балл пересчёта собирается с текущими весами.
  const DRAWS = DATA.draws || {};
  const Q_LO = (1 - meta.interval) / 2;
  const Q_HI = 1 - Q_LO;
  const TIE_P = 0.6;  // «≈»: пилот строкой выше впереди меньше чем в 60% пересчётов — почти монетка
  const decoded = new Map();

  function drawsFor(key) {
    if (!DRAWS[key]) return null;
    if (!decoded.has(key)) {
      const d = DRAWS[key];
      const bin = atob(d.z);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      decoded.set(key, { ...d, z: new Int16Array(bytes.buffer), row: new Map(d.ids.map((id, i) => [id, i])) });
    }
    return decoded.get(key);
  }

  function quantile(sorted, q) {
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  // Каждый пересчёт меряется той же линейкой, что и основной балл (среднее и разброс по пулу),
  // поэтому вилка согласована с баллом при любых весах.
  function addBands(key, entries, pool, groups, w, total, mean, sd) {
    const d = drawsFor(key);
    if (!d || !(sd > 0) || !(total > 0)) return;
    const n = d.n;
    const parts = groups.map((g) => [d.groups.indexOf(g.id), w[g.id] / total / d.scale]).filter(([i]) => i >= 0);
    for (const e of entries) {
      const row = d.row.get(e.id);
      if (row == null) continue;
      const z = new Float64Array(n);
      for (const [gi, k] of parts) {
        const base = (row * d.groups.length + gi) * n;
        for (let b = 0; b < n; b += 1) z[b] += k * d.z[base + b];
      }
      for (let b = 0; b < n; b += 1) z[b] = (z[b] - mean) / sd;
      const scores = Array.from(z, (x) => Math.max(0, Math.min(100, 50 + 15 * x))).sort((a, b) => a - b);
      e.zDraws = z;
      e.band = [quantile(scores, Q_LO), quantile(scores, Q_HI)];
    }
    const ranked = pool.filter((e) => e.zDraws);
    const places = ranked.map(() => new Uint16Array(n));
    const order = ranked.map((_, i) => i);
    for (let b = 0; b < n; b += 1) {
      order.sort((i, j) => ranked[j].zDraws[b] - ranked[i].zDraws[b]);
      order.forEach((i, place) => { places[i][b] = place + 1; });
    }
    ranked.forEach((e, i) => {
      const sorted = Array.from(places[i]).sort((a, b) => a - b);
      e.rankBand = [sorted[Math.round((n - 1) * Q_LO)], sorted[Math.round((n - 1) * Q_HI)]];
      e.pTop = places[i].filter((p) => p === 1).length / n;
    });
    const byPlace = ranked.slice().sort((a, b) => a.rankNow - b.rankNow);
    for (let i = 0; i + 1 < byPlace.length; i += 1) {
      const upper = byPlace[i];
      const lower = byPlace[i + 1];
      let ahead = 0;
      for (let b = 0; b < n; b += 1) if (upper.zDraws[b] > lower.zDraws[b]) ahead += 1;
      upper.next = { id: lower.id, place: lower.rankNow, p: ahead / n };
      lower.prev = { id: upper.id, place: upper.rankNow, p: ahead / n };
    }
  }

  // ---------- рейтинг по ходу сезона: z групп после каждого этапа (by_round.py) ----------
  // DATA.by_round[сезон]: порядок пилот × группа × этап, int16 × 1000, missing — ещё не стартовал.
  const ROUNDS = DATA.by_round || {};
  const roundsDecoded = new Map();

  function roundsFor(key) {
    if (!ROUNDS[key]) return null;
    if (!roundsDecoded.has(key)) {
      const d = ROUNDS[key];
      const bin = atob(d.z);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      roundsDecoded.set(key, { ...d, z: new Int16Array(bytes.buffer), row: new Map(d.ids.map((id, i) => [id, i])) });
    }
    return roundsDecoded.get(key);
  }

  // Балл и место после каждого этапа при текущих весах — линейкой итогового балла сезона
  // (среднее и разброс по пулу), поэтому после последнего этапа балл совпадает с итоговым.
  function seasonPath(key) {
    const d = roundsFor(key);
    if (!d) return null;
    const scope = computeScope(key);
    if (scope.path) return scope.path;
    const { groups, w, total, mean, sd } = scope;
    const nR = d.rounds.length;
    const nG = d.groups.length;
    const parts = groups.map((g) => [d.groups.indexOf(g.id), w[g.id] / total / d.scale]).filter(([i]) => i >= 0);
    const scores = new Map();
    for (const [id, row] of d.row) {
      const s = new Float64Array(nR).fill(NaN);
      for (let r = 0; r < nR; r += 1) {
        let z = 0;
        let missing = false;
        for (const [gi, k] of parts) {
          const v = d.z[(row * nG + gi) * nR + r];
          if (v === d.missing) { missing = true; break; }
          z += k * v;
        }
        if (!missing && sd > 0) s[r] = Math.max(0, Math.min(100, 50 + (15 * (z - mean)) / sd));
      }
      scores.set(id, s);
    }
    const pool = scope.entries.filter((e) => e.eligible && scores.has(e.id)).map((e) => e.id);
    const ranks = new Map(pool.map((id) => [id, new Int16Array(nR)]));
    for (let r = 0; r < nR; r += 1) {
      pool.filter((id) => !Number.isNaN(scores.get(id)[r]))
        .sort((a, b) => scores.get(b)[r] - scores.get(a)[r])
        .forEach((id, i) => { ranks.get(id)[r] = i + 1; });
    }
    scope.path = { rounds: d.rounds, scores, ranks };
    return scope.path;
  }

  // «в 62% пересчётов» / «во всех пересчётах»
  function share(p) {
    if (p >= 1) return L("во всех пересчётах", "in all resamples");
    if (p <= 0) return L("ни в одном пересчёте", "in no resample");
    const v = Math.max(1, Math.min(99, Math.round(100 * p)));
    return L(`в ${v}% пересчётов`, `in ${v}% of resamples`);
  }
  const placeText = (pair) => (pair[0] === pair[1] ? ord(pair[0])
    : L(`с ${pair[0]}-го по ${pair[1]}-е`, `${ord(pair[0])}–${ord(pair[1])}`));

  // Строка «точности» для карточек: вилка балла, места, шанс быть первым, соседи по таблице.
  function precisionText(e) {
    if (!e.band) return null;
    const level = L(`${Math.round(100 * meta.interval)}% пересчётов`, `${Math.round(100 * meta.interval)}% of resamples`);
    const band = `${int(e.band[0])}–${int(e.band[1])}`;
    if (!e.rankBand) {
      return L(`Вилка балла ${band} (так выходит в ${level}). Мало гонок, поэтому без места.`,
        `Score range ${band} (in ${level}). Too few races for a place.`);
    }
    const parts = [L(`Вилка балла ${band}, место — ${placeText(e.rankBand)} (так выходит в ${level}).`,
      `Score range ${band}, place ${placeText(e.rankBand)} (in ${level}).`)];
    if (e.pTop > 0) parts.push(L(`Первым оказывается ${share(e.pTop)}.`, `First ${share(e.pTop)}.`));
    const mates = [];
    if (e.prev) {
      mates.push(L(`${name(e.prev.id)} (${e.prev.place}-е место) впереди ${share(e.prev.p)}`,
        `${name(e.prev.id)} (${ord(e.prev.place)}) ahead ${share(e.prev.p)}`));
    }
    if (e.next) {
      mates.push(L(`${name(e.next.id)} (${e.next.place}-е) позади ${share(e.next.p)}`,
        `${name(e.next.id)} (${ord(e.next.place)}) behind ${share(e.next.p)}`));
    }
    if (mates.length) parts.push(`${mates.join(", ")}.`);
    return parts.join(" ");
  }

  const cache = new Map();
  // weights — посчитать охват с другими весами (без вилок): нужны места при «Сбалансированном» наборе.
  function computeScope(key, weights) {
    const isPeriod = key === PERIOD;
    const w = weights || weightsFor(isPeriod);
    const cacheKey = `${key}|${weights ? "base" : ""}|${JSON.stringify(w)}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const groups = scopeGroups(key).filter((g) => (w[g.id] || 0) > 0);
    const entries = scopes[key].map((e) => ({ ...e }));
    const total = groups.reduce((s, g) => s + w[g.id], 0);
    for (const e of entries) {
      e.raw = total > 0 ? groups.reduce((s, g) => s + w[g.id] * (e.g[g.id] ?? 0), 0) / total : 0;
    }
    const pool = entries.filter((e) => e.eligible);
    const mean = pool.reduce((s, e) => s + e.raw, 0) / pool.length;
    const sd = Math.sqrt(pool.reduce((s, e) => s + (e.raw - mean) ** 2, 0) / pool.length);
    for (const e of entries) {
      const z = sd > 0 ? (e.raw - mean) / sd : 0;
      e.score = Math.max(0, Math.min(100, 50 + 15 * z));
      e.rankNow = null;
    }
    pool.sort((a, b) => b.score - a.score).forEach((e, i) => { e.rankNow = i + 1; });
    if (!weights) addBands(key, entries, pool, groups, w, total, mean, sd);
    // groups, w, total, mean, sd — линейка охвата при текущих весах: разложить разницу двух пилотов
    // по группам (сравнение в карточке) и собрать баллы после каждого этапа (seasonPath)
    const result = { entries, byId: new Map(entries.map((e) => [e.id, e])), groups, w, total, mean, sd };
    cache.set(cacheKey, result);
    return result;
  }

  F1.engine = Object.assign(F1.engine || {}, {
    DRAWS, Q_LO, Q_HI, TIE_P, decoded, drawsFor, quantile, addBands, ROUNDS, roundsDecoded,
    roundsFor, seasonPath, share, placeText, precisionText, cache, computeScope,
  });
})(window.F1 = window.F1 || {});
