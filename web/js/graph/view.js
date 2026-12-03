/* Страница графа напарников: раскладка, отрисовка, путь сравнения и карточка выбранного пилота. */
(function (F1) {
  "use strict";

  const { $, el, L, LOCALE, drivers, meta, name, int, ord, esc, plural, FONT, palette, ramp } = F1.core;
  const {
    state, GRAPH, gNodes, gAdj, edgeKey, surname, reliabilityText, oriented, strongestPath, linkText,
    hopDistances, eqRaces,
  } = F1.engine;

  const graphState = { from: null, to: null, ready: false };
  let graphChart = null;
  // Что делать при выборе пилота: старая страница выбирает его в рейтинге, graph.html — переключает граф.
  let pickDriver = () => {};
  function setPick(fn) {
    pickDriver = typeof fn === "function" ? fn : () => {};
  }
  // Что показывать: прямых напарников, два шага или всю сеть (0).
  const HOPS = [[1, L("Прямые напарники", "Direct teammates")], [2, L("Два шага", "Two steps")],
    [0, L("Вся сеть", "Full network")]];
  let graphLayoutKey = null;  // раскладка сменилась (пилот или число шагов) — масштаб и сдвиг сбрасываются

  function drawGraph() {
    const node = $("#graph");
    if (!node) return;
    if (!window.echarts) {
      node.replaceWith(el("p", "empty", L("Граф не загрузился (нет доступа к ECharts) — путь и напарники рядом.",
        "The graph did not load (no access to ECharts) — the path and teammates are next to it.")));
      return;
    }
    const c = palette();
    const sel = graphState.from;
    const path = graphState.to ? strongestPath(sel, graphState.to) || [] : [];
    const pathEdges = new Set(path.map((s) => edgeKey(s.edge)));
    const pathNodes = new Set(path.length ? [sel, ...path.map((s) => s.to)] : []);
    const ratings = GRAPH.nodes.map((n) => n.rating ?? 50);
    const rMin = Math.min(...ratings);
    const rMax = Math.max(...ratings);
    const tone = (n) => ramp(((n.rating ?? 50) - rMin) / (rMax - rMin || 1));
    const full = state.hops === 0;
    const dist = full ? null : hopDistances(sel, state.hops);

    // Раскладка. Вся сеть — готовые координаты; иначе выбранный в центре, напарники — по эллипсу
    // вокруг (чем больше гонок вместе, тем ближе к началу круга), их напарники — по внешнему эллипсу.
    // Отношение сторон поля: ECharts растягивает граф на весь прямоугольник, поэтому координаты берём
    // в его пропорции — иначе на узком экране круги становятся овалами.
    const ratio = Math.max(0.3, (node.clientHeight - 44) / Math.max(1, node.clientWidth - 48)) || 0.64;
    const pos = new Map();
    const anchors = [];
    if (full) {
      for (const n of GRAPH.nodes) pos.set(n.id, [n.x * 1000, n.y * 1000 * ratio]);
    } else {
      const [w, h] = state.hops === 2 ? [400, 400 * ratio] : [250, 250 * ratio];
      const together = new Map((gAdj.get(sel) || []).map((x) => [x.to, x.edge.races]));
      const ring1 = [...dist].filter(([, d]) => d === 1).map(([id]) => id)
        .sort((a, b) => (together.get(b) || 0) - (together.get(a) || 0));
      const angle = new Map();
      pos.set(sel, [0, 0]);
      ring1.forEach((id, i) => {
        const a = -Math.PI / 2 + (i / ring1.length) * 2 * Math.PI;
        angle.set(id, a);
        pos.set(id, [Math.cos(a) * (state.hops === 2 ? 190 : 0.76 * w), Math.sin(a) * (state.hops === 2 ? 190 * ratio : 0.75 * h)]);
      });
      const parent = new Map();
      const ring2 = [...dist].filter(([, d]) => d === 2).map(([id]) => id);
      for (const id of ring2) {
        let best = null;
        for (const { to, edge } of gAdj.get(id) || []) {
          if (dist.get(to) === 1 && (!best || edge.races > best.edge.races)) best = { to, edge };
        }
        parent.set(id, best ? best.to : ring1[0]);
      }
      ring2.sort((a, b) => angle.get(parent.get(a)) - angle.get(parent.get(b)) || name(a).localeCompare(name(b), LOCALE));
      ring2.forEach((id, i) => {
        const a = -Math.PI / 2 + ((i + 0.5) / ring2.length) * 2 * Math.PI - Math.PI / Math.max(ring1.length, 1);
        pos.set(id, [Math.cos(a) * 0.9 * w, Math.sin(a) * 0.9 * h]);
      });
      // невидимые углы рамки: масштаб не скачет, когда у пилота один-два напарника
      for (const [x, y] of [[-w, -h], [w, h]]) {
        anchors.push({ id: `anchor${x}`, anchor: true, x, y, symbolSize: 0, silent: true, label: { show: false },
          itemStyle: { opacity: 0 }, tooltip: { show: false } });
      }
    }

    const visible = full ? GRAPH.nodes : GRAPH.nodes.filter((n) => dist.has(n.id));
    const shown = new Set(visible.map((n) => n.id));
    const data = visible.map((n) => {
      const d = full ? null : dist.get(n.id);
      const isSel = n.id === sel;
      const inPath = pathNodes.has(n.id);
      const strong = isSel || inPath;
      const [x, y] = pos.get(n.id);
      return {
        id: n.id,
        name: full ? (drivers[n.id] && drivers[n.id].code) || surname(n.id) : surname(n.id),
        x,
        y,
        symbolSize: full ? n.size + (isSel ? 8 : 0) : isSel ? 30 : d === 1 ? 20 : 12,
        itemStyle: {
          color: isSel ? c.accentSoft : tone(n),
          borderColor: inPath && !isSel ? c.s2 : c.stage,
          borderWidth: inPath && !isSel ? 2 : full ? 1 : 3,
        },
        label: {
          show: true, position: full ? "right" : "bottom", distance: full ? 3 : 6,
          fontSize: full ? 11 : isSel ? 14 : d === 1 ? 13 : 11,
          color: strong ? c.text1 : full || d === 1 ? c.text2 : c.muted, fontWeight: isSel ? 600 : 400,
          backgroundColor: full ? "transparent" : c.stage, padding: full ? 0 : [1, 5], borderRadius: 4,
        },
      };
    });
    const links = GRAPH.edges.filter((e) => shown.has(e.a) && shown.has(e.b)
      && (full || dist.get(e.a) < 2 || dist.get(e.b) < 2)).map((e) => {
      const onPath = pathEdges.has(edgeKey(e));
      const incident = e.a === sel || e.b === sel;
      return {
        source: e.a,
        target: e.b,
        edge: e,
        lineStyle: {
          color: onPath ? c.s2 : "rgb(236,234,230)",
          width: onPath ? 3 : full ? 0.6 + 1.1 * Math.log1p(e.races / 4) : 1 + 0.7 * Math.log1p(e.races / 10),
          opacity: onPath ? 1 : incident ? 0.45 : full ? (e.weak ? 0.06 : 0.14) : 0.15,
        },
      };
    });

    const layoutKey = `${state.hops}|${full ? "" : sel}`;
    const view = graphLayoutKey === layoutKey ? graphView() : {};
    graphLayoutKey = layoutKey;
    if (!graphChart) {
      graphChart = window.echarts.init(node, null, { renderer: "svg" });
      graphChart.on("click", (p) => {
        if (p.dataType === "node" && !p.data.anchor) pickDriver(p.data.id);
      });
    }
    graphChart.setOption({
      animation: false,
      textStyle: { fontFamily: FONT },
      tooltip: {
        confine: true, backgroundColor: c.surface, borderColor: c.border, textStyle: { color: c.text1, fontSize: 13 },
        formatter: (p) => {
          if (p.dataType === "edge") {
            const e = p.data.edge;
            return `<b>${esc(name(e.a))} — ${esc(name(e.b))}</b><br>${esc(linkText(e, e.a, e.b))}` +
              (e.strength < e.races ? L("<br>подменное выступление: вес связи вполовину",
                "<br>stand-in appearance: the link counts half") : "");
          }
          const n = gNodes.get(p.data.id);
          if (!n) return "";
          return `<b>${esc(name(n.id))}</b> · ${L("рейтинг", "rating")} ${int(n.rating)}` +
            `${n.rank ? `, ${L(`${n.rank}-е место`, ord(n.rank))}` : ""}` +
            L(`<br>напарников ${n.teammates}, гонок с ними ${n.races_with_mates}`,
              `<br>teammates ${n.teammates}, races with them ${n.races_with_mates}`) +
            `<br>${L("надёжность сравнения", "comparison reliability")}: ${reliabilityText(n)}` +
            (n.bridge_cut ? L(`<br>мост: без него от сети отрываются пилотов — ${n.bridge_cut}`,
              `<br>bridge: without them ${n.bridge_cut} drivers split off the network`) : "");
        },
      },
      series: [{
        type: "graph", layout: "none", roam: true, data: [...data, ...anchors], links,
        left: 24, right: 24, top: 16, bottom: 28,
        zoom: view.zoom || 1,
        ...(view.center ? { center: view.center } : {}),
        emphasis: { focus: "adjacency", lineStyle: { width: 3 } },
        labelLayout: { hideOverlap: !full && state.hops === 2 },
      }],
    }, true);
  }

  // Текущий масштаб и центр: пользователь мог приблизить или сдвинуть граф мышью — не сбрасываем.
  function graphView() {
    if (!graphChart) return {};
    const series = (graphChart.getOption().series || [])[0] || {};
    return { zoom: series.zoom, center: series.center };
  }

  function zoomGraph(factor) {
    if (!graphChart) return;
    const zoom = Math.min(8, Math.max(0.5, (graphView().zoom || 1) * factor));
    graphChart.setOption({ series: [{ zoom }] });
  }

  // Изменение размера окна: поле меняет пропорции, поэтому координаты считаются заново.
  function resizeGraph() {
    if (!graphChart) return;
    graphChart.resize();
    drawGraph();
  }

  function resetGraph() {
    graphLayoutKey = null;
    drawGraph();
  }

  function renderPath() {
    const list = $("#graph-path");
    list.replaceChildren();
    const summary = $("#graph-summary");
    const { from, to } = graphState;
    if (!from || !to || from === to) {
      summary.textContent = "";
      return;
    }
    const path = strongestPath(from, to);
    if (!path) {
      summary.textContent = L("Эти пилоты не связаны через напарников.", "These drivers are not linked through teammates.");
      return;
    }
    const eq = eqRaces(from, to);
    const n = eq == null ? null : Math.round(eq);
    const eqText = n == null ? "" : L(` Через все пути сети сразу это сравнение стоит примерно ${n} ` +
      `${plural(n, "гонку", "гонки", "гонок")} прямой дуэли.`,
      ` Using all paths of the network at once, this comparison is worth about ${n} ${plural(n, "", "", "", "race")} ` +
      "of a direct duel.");
    summary.textContent = L(`${name(from)} и ${name(to)}: самый сильный путь — ${path.length} ` +
      `${plural(path.length, "звено", "звена", "звеньев")}.`,
      `${name(from)} and ${name(to)}: the strongest path has ${path.length} ${plural(path.length, "", "", "", "link")}.`) + eqText;
    for (const step of path) {
      const li = el("li");
      li.append(el("strong", null, `${surname(step.from)} → ${surname(step.to)}`),
        document.createTextNode(` · ${linkText(step.edge, step.from, step.to)}`));
      if (step.edge.weak) li.append(el("span", "badge", L("слабое звено", "weak link")));
      if (step.edge.strength < step.edge.races) li.append(el("span", "badge", L("подмена, вес ½", "stand-in, weight ½")));
      list.append(li);
    }
  }

  // Карточка выбранного пилота: балл, строка о месте в сети и напарники с долей впереди.
  const MATES_SHOWN = 7;
  function renderSelected() {
    const who = graphState.from;
    const node = who ? gNodes.get(who) : null;
    $("#graph-selected-name").textContent = who ? name(who) : "";
    $("#graph-selected-score").textContent = node ? int(node.rating) : "";
    $("#graph-selected-note").textContent = node
      ? L(`напарников ${node.teammates} · надёжность сравнения: ${reliabilityText(node)}`,
        `teammates ${node.teammates} · comparison reliability: ${reliabilityText(node)}`) : "";
    const box = $("#graph-mates");
    box.replaceChildren();
    if (!who) return;
    const mates = (gAdj.get(who) || []).slice().sort((x, y) => y.edge.races - x.edge.races);
    const row = ({ to, edge }) => {
      const o = oriented(edge, who);
      const pair = o.race && o.race[0] + o.race[1] > 0 ? o.race : o.quali;
      const item = el("button", "graph-mate");
      item.type = "button";
      item.title = linkText(edge, who, to);
      const duel = pair && pair[0] + pair[1] > 0
        ? L(`впереди в ${Math.round((100 * pair[0]) / (pair[0] + pair[1]))}%`, `${Math.round((100 * pair[0]) / (pair[0] + pair[1]))}% ahead`)
        : "—";
      const where = `${edge.teams.join(" → ")}, ${edge.seasons.length > 1 ? `${edge.seasons[0]}–${edge.seasons[edge.seasons.length - 1]}` : edge.seasons[0]}`;
      const label = el("span", "graph-mate-name", name(to));
      if (edge.weak) label.append(el("span", "badge", L("слабая связь", "weak link")));
      item.append(label, el("span", "graph-mate-duel", duel), el("span", "graph-mate-where", where),
        el("span", "graph-mate-races", `${edge.races} ${plural(edge.races, "гонка", "гонки", "гонок", "race")}`));
      item.addEventListener("click", () => pickDriver(to));
      return item;
    };
    mates.slice(0, MATES_SHOWN).forEach((mate) => box.append(row(mate)));
    if (mates.length > MATES_SHOWN) {
      const more = el("button", "link-btn", L(`Ещё напарников: ${mates.length - MATES_SHOWN}`, `${mates.length - MATES_SHOWN} more teammates`));
      more.type = "button";
      more.addEventListener("click", () => {
        more.remove();
        mates.slice(MATES_SHOWN).forEach((mate) => box.append(row(mate)));
      });
      box.append(more);
    }
  }

  function updateGraph() {
    $("#graph-from").value = graphState.from;
    $("#graph-to").value = graphState.to || "";
    $("#graph-title").textContent = L(`Граф напарников · ${name(graphState.from)}`, `Teammate graph · ${name(graphState.from)}`);
    for (const button of document.querySelectorAll("#graph-hops button")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.hops) === state.hops));
    }
    drawGraph();
    renderPath();
    renderSelected();
  }

  // Показать путь между двумя пилотами; если он уходит за показанные шаги — раскрыть всю сеть.
  function showPath(from, to) {
    graphState.from = from;
    graphState.to = to && to !== from ? to : null;
    if (graphState.to && state.hops !== 0) {
      const path = strongestPath(from, graphState.to) || [];
      const dist = hopDistances(from, state.hops);
      if (path.some((s) => !dist.has(s.to))) state.hops = 0;
    }
    updateGraph();
  }

  function syncGraph(id) {
    if (!graphState.ready || !gNodes.has(id)) return;
    graphState.from = id;
    if (graphState.to === id) graphState.to = null;
    updateGraph();
  }

  function initGraph() {
    if (!GRAPH) {
      $("#graph-card").hidden = true;
      return;
    }
    const s = GRAPH.stats;
    $("#graph-sub").textContent = L(
      `Сеть ${meta.period[0]}–${meta.period[1]} · ${s.drivers} пилотов · ${s.pairs} пар напарников`,
      `Network ${meta.period[0]}–${meta.period[1]} · ${s.drivers} drivers · ${s.pairs} teammate pairs`);
    const scale = $("#graph-scale");
    if (scale) {
      const bar = el("span", "ramp");
      bar.style.background = `linear-gradient(90deg, ${ramp(0.05)}, ${ramp(0.55)}, ${ramp(1)})`;
      scale.replaceChildren(L("балл", "score"), bar, el("span", "mono", L("выше", "higher")));
    }
    const hops = $("#graph-hops");
    for (const [value, label] of HOPS) {
      const button = el("button", null, label);
      button.type = "button";
      button.dataset.hops = String(value);
      button.addEventListener("click", () => { state.hops = value; updateGraph(); });
      hops.append(button);
    }
    const key = $("#graph-key");
    for (const [cls, text] of [
      ["key-dot", L("Яркость узла — балл пилота: чем ярче, тем выше.", "Node brightness is the driver's score. Brighter is higher.")],
      ["key-line", L("Линия — пилоты были напарниками. Чем толще, тем больше гонок вместе.",
        "A line means they shared a car. Thicker means more races together.")],
      ["key-ring", L("Пилоты сравниваются только через эти связи, поэтому у пилотов с большим числом связей вилки уже.",
        "Drivers are only compared directly through these links, so well-connected drivers have tighter ranges.")],
      ["key-path", L("Цветная линия — самый сильный путь сравнения двух пилотов.",
        "The coloured line is the strongest comparison path between two drivers.")],
    ]) {
      const row = el("div", "key-row");
      row.append(el("span", cls), el("span", null, text));
      key.append(row);
    }
    const isolated = s.isolated || [];
    const groupsText = isolated.map((g) => g.map(surname).join(L(" и ", " and "))).join("; ");
    if (isolated.length) {
      key.append(el("p", "hint", L(`Без общих напарников с остальными — ${groupsText}.`,
        `No teammates shared with the rest — ${groupsText}.`)));
    }

    const ids = GRAPH.nodes.map((n) => n.id).sort((a, b) => name(a).localeCompare(name(b), LOCALE));
    const none = el("option", null, L("Выберите пилота", "Choose driver"));
    none.value = "";
    $("#graph-to").append(none);
    for (const select of [$("#graph-from"), $("#graph-to")]) {
      for (const id of ids) {
        const option = el("option", null, name(id));
        option.value = id;
        select.append(option);
      }
    }
    const byRank = GRAPH.nodes.filter((n) => n.rank).sort((a, b) => a.rank - b.rank);
    graphState.from = gNodes.has(state.driver) ? state.driver : byRank[0].id;
    graphState.to = null;
    $("#graph-from").addEventListener("change", (event) => pickDriver(event.target.value));
    $("#graph-to").addEventListener("change", (event) => showPath(graphState.from, event.target.value || null));
    $("#graph-zoom-in").addEventListener("click", () => zoomGraph(1.4));
    $("#graph-zoom-out").addEventListener("click", () => zoomGraph(1 / 1.4));
    $("#graph-reset").addEventListener("click", resetGraph);
    $("#graph").setAttribute("aria-label", L("Граф напарников: узлы — пилоты, линии — пары напарников. " +
      "Путь сравнения и список напарников — в тексте рядом.",
      "Teammate graph: nodes are drivers, lines are teammate pairs. The comparison path and the list of teammates " +
      "are in the text next to it."));
    graphState.ready = true;
    updateGraph();
  }


  F1.graph = Object.assign(F1.graph || {}, {
    graphState, HOPS, drawGraph, graphView, zoomGraph, resetGraph, renderPath, renderSelected, updateGraph,
    showPath, syncGraph, initGraph, resizeGraph, setPick,
  });
})(window.F1 = window.F1 || {});
