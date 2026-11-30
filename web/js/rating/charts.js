/* Графики карточки: рейтинг по этапам, профиль групп и рейтинг по сезонам. */
(function (F1) {
  "use strict";

  const { FONT, L, el, esc, gpName, int, monoHead, name, ord, palette, sectionHref } = F1.core;
  const { seasonPath } = F1.engine;
  const { SHORT, charts, pairLabels } = F1.rating;

  // По ходу сезона: рейтинг так, будто сезон закончился после этого этапа (by_round.py).
  // Блок сначала встаёт в карточку (parent), потом рисуется: графику нужен настоящий размер.
  function roundsBlock(parent, key, id, other) {
    const path = seasonPath(key);
    if (!path || !path.scores.has(id) || path.rounds.length < 2) return;
    const box = el("div", "rounds block ruled");
    parent.append(box);
    box.append(monoHead(L(`По ходу сезона ${key}`, `Through the ${key} season`), L("балл после этапа", "score after each round")));
    const chartBox = el("div", "chart");
    chartBox.setAttribute("role", "img");
    const s = Array.from(path.scores.get(id));
    const done = s.map((v, i) => [v, i]).filter(([v]) => !Number.isNaN(v));
    if (done.length) {
      const [first, last] = [done[0], done[done.length - 1]];
      const best = done.reduce((a, b) => (b[0] > a[0] ? b : a));
      const after = (i) => path.rounds[i];
      chartBox.setAttribute("aria-label", L(`Рейтинг после каждого этапа: после ${after(first[1])}-го — ` +
        `${int(first[0])}, лучший — ${int(best[0])} после ${after(best[1])}-го, после ${after(last[1])}-го — ${int(last[0])}`,
        `Rating after each round: after round ${after(first[1])} — ${int(first[0])}, best — ${int(best[0])} after ` +
        `round ${after(best[1])}, after round ${after(last[1])} — ${int(last[0])}`));
    }
    box.append(chartBox);
    drawRounds(chartBox, key, path, id, other && path.scores.has(other.id) ? other.id : null);
    box.append(el("p", "hint muted", L("Каким был бы рейтинг, закончись сезон после этого этапа. В начале сезона " +
      "гонок мало, поэтому баллы ближе к 50. Разница с напарником — по этапам до этого, уровень пары — " +
      "из итоговой модели сезона.",
      "What the rating would be if the season ended after that round. Early on there are few races, so scores " +
      "sit closer to 50. The gap to the teammate uses the rounds so far; the pair's level comes from the final " +
      "season model.")));
    box.append(el("p", "hint muted", L("Нажмите на этап — откроется разбор гонки.",
      "Click a round to open the race analysis.")));
  }

  function drawRounds(node, key, path, id, otherId) {
    if (!window.echarts) {
      node.replaceWith(el("p", "empty", L("График не загрузился (нет доступа к ECharts).", "The chart did not load (no access to ECharts).")));
      return;
    }
    const c = palette();
    const labels = path.rounds.map((r) => gpName(key, r));
    const [la, lb] = otherId ? pairLabels(id, otherId) : [name(id), null];
    const values = (who) => Array.from(path.scores.get(who), (v) => (Number.isNaN(v) ? null : Math.round(10 * v) / 10));
    // Этапов много — точки только при наведении, линия читается лучше.
    const series = (who, label, color) => ({
      name: label, type: "line", color, lineStyle: { width: 2 }, symbol: "circle", symbolSize: 8,
      showSymbol: path.rounds.length <= 12, itemStyle: { borderColor: c.surface, borderWidth: 2 }, data: values(who),
    });
    const line = (who, label, color, i) => {
      const v = path.scores.get(who)[i];
      if (Number.isNaN(v)) return `<div style="color:${c.muted}">${esc(label)}: ${L("ещё не выступал", "not raced yet")}</div>`;
      const rank = path.ranks.has(who) ? path.ranks.get(who)[i] : 0;
      return `<div><span style="color:${color}">●</span> ${esc(label)}: <b>${Math.round(v)}</b>` +
        (rank ? ` <span style="color:${c.muted}">${L(`${rank}-е место`, ord(rank))}</span>` : "") + "</div>";
    };
    const chart = window.echarts.init(node, null, { renderer: "svg" });
    charts.push(chart);
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: FONT },
      legend: otherId ? { top: 0, left: 0, data: [la, lb], textStyle: { color: c.text2 }, itemWidth: 16, itemHeight: 8 }
        : { show: false },
      grid: { left: 4, right: 12, top: otherId ? 32 : 12, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis", backgroundColor: c.surface, borderColor: c.border, textStyle: { color: c.text1, fontSize: 13 },
        axisPointer: { type: "line", lineStyle: { color: c.axis, width: 1 } },
        formatter: (params) => {
          const i = params[0].dataIndex;
          return `<div style="margin-bottom:4px">${L(`После ${path.rounds[i]}-го этапа`, `After round ${path.rounds[i]}`)} · ` +
            `${esc(labels[i])}</div>` +
            line(id, la, c.s1, i) + (otherId ? line(otherId, lb, c.s2, i) : "");
        },
      },
      // На оси — номера этапов (названия не помещаются), название Гран-при — в подсказке.
      xAxis: { type: "category", data: labels, boundaryGap: false, axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false }, axisLabel: { color: c.muted, hideOverlap: true, formatter: (_, i) => String(path.rounds[i]) } },
      yAxis: { type: "value", min: 0, max: 100, interval: 25, axisLabel: { color: c.muted },
        splitLine: { lineStyle: { color: c.grid, width: 1 } } },
      series: [...(otherId ? [series(otherId, lb, c.s2)] : []), series(id, la, c.s1)],
    });
    // Нажатие на этап — разбор этой гонки с выделенным пилотом на странице «Гонки».
    chart.getZr().on("click", (event) => {
      const [x] = chart.convertFromPixel({ gridIndex: 0 }, [event.offsetX, event.offsetY]);
      const i = Math.round(x);
      if (i >= 0 && i < path.rounds.length) {
        location.href = sectionHref("races", `#${key}/${path.rounds[i]}/${id}`);
      }
    });
    chart.getZr().setCursorStyle("pointer");
  }

  // other — второй пилот из сравнения: рисуется вторым цветом поверх «среднего пилота».
  function drawRadar(node, groups, e, other) {
    if (!window.echarts) {
      node.replaceWith(el("p", "empty", L("График не загрузился (нет доступа к ECharts) — баллы в списке ниже.",
        "The chart did not load (no access to ECharts) — the scores are in the list below.")));
      return;
    }
    const c = palette();
    const avg = L("Средний пилот", "Average driver");
    const [la, lb] = other ? pairLabels(e.id, other.id) : [L("Пилот", "Driver"), null];
    const chart = window.echarts.init(node, null, { renderer: "svg" });
    charts.push(chart);
    const second = other ? [{
      name: lb, value: groups.map((g) => Math.round(other.s[g.id] ?? 0)), symbol: "circle", symbolSize: 6,
      lineStyle: { color: c.s2, width: 2 }, itemStyle: { color: c.s2, borderColor: c.surface, borderWidth: 2 },
      areaStyle: { color: c.s2, opacity: 0.08 },
    }] : [];
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: FONT },
      legend: { top: 0, left: 0, data: [la, ...(other ? [lb] : []), avg], textStyle: { color: c.text2 },
        itemWidth: 16, itemHeight: 8 },
      tooltip: {
        trigger: "item", backgroundColor: c.surface, borderColor: c.border, textStyle: { color: c.text1, fontSize: 13 },
        formatter: (p) => `<div style="margin-bottom:4px">${esc(p.name)}</div>` +
          groups.map((g, i) => `${esc(g.name)}: <b>${Math.round(p.value[i])}</b>`).join("<br>"),
      },
      radar: {
        // на узком экране подписи осей («Напарник») иначе обрезаются по краю
        center: ["50%", "56%"], radius: node.clientWidth < 440 ? "54%" : "62%", splitNumber: 4,
        indicator: groups.map((g) => ({ name: SHORT[g.id] || g.name, min: 0, max: 100 })),
        axisName: { color: c.text2, fontSize: 12 },
        splitLine: { lineStyle: { color: c.grid } },
        splitArea: { show: false },
        axisLine: { lineStyle: { color: c.grid } },
      },
      series: [{
        type: "radar",
        data: [
          { name: avg, value: groups.map(() => 50), symbol: "none",
            lineStyle: { color: c.axis, width: 1 }, itemStyle: { color: c.axis } },
          ...second,
          { name: la, value: groups.map((g) => Math.round(e.s[g.id] ?? 0)), symbol: "circle", symbolSize: 6,
            lineStyle: { color: c.s1, width: 2 }, itemStyle: { color: c.s1, borderColor: c.surface, borderWidth: 2 },
            areaStyle: { color: c.s1, opacity: 0.12 } },
        ],
      }],
    });
  }

  // other — { id, history } второго пилота из сравнения: его линия — вторым цветом, без вилки.
  function drawTrend(node, history, other) {
    if (!window.echarts) {
      node.replaceWith(el("p", "empty", L("График не загрузился — значения в таблице ниже.",
        "The chart did not load — the values are in the table below.")));
      return;
    }
    const c = palette();
    const seasons = history.concat(other ? other.history : []).map((h) => h.season);
    const years = [];
    for (let y = Math.min(...seasons); y <= Math.max(...seasons); y += 1) years.push(y);
    const bySeason = new Map(history.map((h) => [h.season, h.e]));
    const otherBy = new Map(other ? other.history.map((h) => [h.season, h.e]) : []);
    const [la, lb] = other ? pairLabels(history[0].e.id, other.id) : [L("Рейтинг сезона", "Season rating"), null];
    const chart = window.echarts.init(node, null, { renderer: "svg" });
    charts.push(chart);
    const rangeText = (e) => (e.band ? L(` · вилка ${int(e.band[0])}–${int(e.band[1])}`, ` · range ${int(e.band[0])}–${int(e.band[1])}`) : "");
    const statsText = (e) => L(`чемпионат ${e.standing ?? "—"} · побед ${e.stats.wins} · подиумов ${e.stats.podiums}`,
      `championship ${e.standing ?? "—"} · wins ${e.stats.wins} · podiums ${e.stats.podiums}`);
    const line = (e, label, color) => {
      if (!e) return `<div style="color:${c.muted}">${esc(label)}: ${L("не выступал", "did not race")}</div>`;
      return `<div><span style="color:${color}">●</span> ${esc(label)}: <b>${Math.round(e.score)}</b>` +
        ` <span style="color:${c.muted}">${e.rankNow ? L(`${e.rankNow}-е место`, ord(e.rankNow)) : L("без места", "no place")}` +
        `${rangeText(e)}</span></div>` +
        `<div style="color:${c.muted};margin:0 0 4px 14px">${esc(e.teams.join(" → "))} · ${statsText(e)}</div>`;
    };
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: FONT },
      legend: other ? { top: 0, left: 0, data: [la, lb], textStyle: { color: c.text2 }, itemWidth: 16, itemHeight: 8 }
        : { show: false },
      grid: { left: 4, right: 12, top: other ? 32 : 12, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis", backgroundColor: c.surface, borderColor: c.border, textStyle: { color: c.text1, fontSize: 13 },
        axisPointer: { type: "line", lineStyle: { color: c.axis, width: 1 } },
        formatter: (params) => {
          const year = years[params[0].dataIndex];
          const e = bySeason.get(year);
          if (other) {
            return `<div style="margin-bottom:4px">${year}</div>` + line(e, la, c.s1) + line(otherBy.get(year), lb, c.s2);
          }
          if (!e) return `${year}: ${L("не выступал", "did not race")}`;
          return `<div style="margin-bottom:4px">${year} · ${esc(e.teams.join(" → "))}</div>` +
            `<div><b>${Math.round(e.score)}</b> <span style="color:${c.muted}">${L("рейтинг сезона", "season rating")}` +
            `${e.rankNow ? `, ${L(`${e.rankNow}-е место`, ord(e.rankNow))}` : ""}${rangeText(e)}</span></div>` +
            `<div style="color:${c.muted};margin-top:4px">${statsText(e)}</div>`;
        },
      },
      xAxis: { type: "category", data: years, boundaryGap: false, axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false }, axisLabel: { color: c.muted } },
      yAxis: { type: "value", min: 0, max: 100, interval: 25, axisLabel: { color: c.muted },
        splitLine: { lineStyle: { color: c.grid, width: 1 } } },
      series: [
        // Вилка — полоса между нижней и верхней границей: невидимая нижняя линия + стопка высоты вилки.
        { name: "band-low", type: "line", stack: "band", silent: true, symbol: "none", lineStyle: { opacity: 0 },
          data: years.map((y) => bandAt(y, 0)) },
        { name: "band", type: "line", stack: "band", silent: true, symbol: "none", lineStyle: { opacity: 0 },
          areaStyle: { color: c.s1, opacity: 0.16 },
          data: years.map((y) => (bandAt(y, 0) == null ? null : bandAt(y, 1) - bandAt(y, 0))) },
        ...(other ? [{ name: lb, type: "line", color: c.s2, lineStyle: { width: 2 }, symbol: "circle", symbolSize: 8,
          itemStyle: { borderColor: c.surface, borderWidth: 2 },
          data: years.map((y) => (otherBy.has(y) ? Math.round(otherBy.get(y).score) : null)) }] : []),
        { name: la, type: "line", color: c.s1, lineStyle: { width: 2 }, symbol: "circle", symbolSize: 8,
          itemStyle: { borderColor: c.surface, borderWidth: 2 },
          data: years.map((y) => (bySeason.has(y) ? Math.round(bySeason.get(y).score) : null)) },
      ],
    });

    function bandAt(year, i) {
      const e = bySeason.get(year);
      return e && e.band ? Math.round(10 * e.band[i]) / 10 : null;
    }
  }

  F1.rating = Object.assign(F1.rating || {}, { roundsBlock, drawRounds, drawRadar, drawTrend });
})(window.F1 = window.F1 || {});
