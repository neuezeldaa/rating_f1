/* Сеть напарников: узлы, связи, самый сильный путь сравнения и расстояния между пилотами. */
(function (F1) {
  "use strict";

  const { DATA, drivers, L, int, plural, num } = F1.core;

  // ---------- граф напарников ----------
  const GRAPH = DATA.graph || null;
  const gNodes = new Map((GRAPH ? GRAPH.nodes : []).map((n) => [n.id, n]));
  const gAdj = new Map();
  for (const e of GRAPH ? GRAPH.edges : []) {
    for (const [u, v] of [[e.a, e.b], [e.b, e.a]]) {
      if (!gAdj.has(u)) gAdj.set(u, []);
      gAdj.get(u).push({ to: v, edge: e });
    }
  }
  const edgeKey = (e) => `${e.a}|${e.b}`;
  const surname = (id) => (drivers[id] ? drivers[id].family || drivers[id].name.split(" ").slice(-1)[0] : id);
  const reliabilityLabel = (score) => (score >= 80 ? L("высокая", "high") : score >= 50 ? L("средняя", "medium")
    : L("низкая", "low"));
  // У отдельных групп (не было общих напарников с основной сетью) сравнения с остальными нет вовсе.
  const reliabilityText = (n) => (n.group > 0
    ? L("нет — у этой группы не было общих напарников с остальными пилотами",
      "none — this group shared no teammates with the other drivers")
    : `${reliabilityLabel(n.reliability)} (${int(n.reliability)} ${L("из", "of")} 100)`);

  function eqRaces(a, b) {
    const i = GRAPH.order.indexOf(a);
    const j = GRAPH.order.indexOf(b);
    return i < 0 || j < 0 ? null : GRAPH.eq_races[i][j];
  }

  // Самый сильный путь: длина звена = 1 / сила связи (как сопротивление проводника), алгоритм Дейкстры.
  function strongestPath(a, b) {
    if (!a || !b || a === b) return [];
    const dist = new Map([[a, 0]]);
    const prev = new Map();
    const done = new Set();
    for (;;) {
      let u = null;
      let best = Infinity;
      for (const [k, v] of dist) if (!done.has(k) && v < best) { best = v; u = k; }
      if (u === null || u === b) break;
      done.add(u);
      for (const { to, edge } of gAdj.get(u) || []) {
        const d = best + 1 / edge.strength;
        if (d < (dist.get(to) ?? Infinity)) { dist.set(to, d); prev.set(to, { from: u, edge }); }
      }
    }
    if (!prev.has(b)) return null;
    const steps = [];
    for (let cur = b; cur !== a;) {
      const p = prev.get(cur);
      steps.unshift({ from: p.from, to: cur, edge: p.edge });
      cur = p.from;
    }
    return steps;
  }

  // Счёт пары глазами пилота who: [победы, поражения]; темп — гэп в %, минус значит who быстрее.
  function oriented(edge, who) {
    const flip = edge.a !== who;
    const turn = (pair) => (pair ? (flip ? [pair[1], pair[0]] : pair) : null);
    return { quali: turn(edge.quali), race: turn(edge.race), pace: edge.pace ? (flip ? -edge.pace[0] : edge.pace[0]) : null };
  }

  function linkText(edge, who, other) {
    const o = oriented(edge, who);
    const parts = [`${edge.races} ${plural(edge.races, "гонка", "гонки", "гонок", "race")} ${L("вместе", "together")} ` +
      `(${edge.seasons.join(", ")}, ${edge.teams.join(" → ")})`];
    if (o.quali) parts.push(`${L("квала", "qualifying")} ${o.quali[0]}:${o.quali[1]}`);
    if (o.race) parts.push(`${L("гонки", "races")} ${o.race[0]}:${o.race[1]}`);
    if (o.pace != null) {
      parts.push(Math.abs(o.pace) < 0.005 ? L("темп равный", "equal pace")
        : L(`темп: ${surname(o.pace < 0 ? who : other)} быстрее на ${num(Math.abs(o.pace), 2)}%`,
          `pace: ${surname(o.pace < 0 ? who : other)} faster by ${num(Math.abs(o.pace), 2)}%`));
    }
    return parts.join(" · ");
  }

  // Сколько шагов от выбранного пилота до остальных (поиск в ширину, не дальше limit).
  function hopDistances(src, limit) {
    const dist = new Map([[src, 0]]);
    let frontier = [src];
    for (let step = 1; step <= limit && frontier.length; step += 1) {
      const next = [];
      for (const u of frontier) {
        for (const { to } of gAdj.get(u) || []) {
          if (!dist.has(to)) {
            dist.set(to, step);
            next.push(to);
          }
        }
      }
      frontier = next;
    }
    return dist;
  }


  F1.engine = Object.assign(F1.engine || {}, {
    GRAPH, gNodes, gAdj, edgeKey, surname, reliabilityLabel, reliabilityText, eqRaces, strongestPath,
    oriented, linkText, hopDistances,
  });
})(window.F1 = window.F1 || {});
