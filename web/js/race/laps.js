/* Ход гонки графиком: места и отставание по кругам, пит-стопы и выделенный пилот. */
(function (F1) {
  "use strict";

  const { num, ord, signed, name, teamColor, esc, L, el, FONT } = F1.core;
  const { charts, live, GAP_CLIP_S, family, finite, dropChart, seriesPalette, columns } = F1.race;

  // ---------- ход гонки: места по кругам, ожидание и факт, разложение места, зрелищность ----------
  function heroDriver(data, race) {
    const index = race.heroes && race.heroes.hero;
    return index == null ? null : data.drivers[index] || null;
  }

  // Кого выделять: выбранного в таблице итогов пилота, а без выбора — героя гонки.
  function selectedDriver(data, race) {
    const C = columns(data);
    if (live.openDriver && race.rows.some((row) => data.drivers[row[C.driver]] === live.openDriver)) return live.openDriver;
    return heroDriver(data, race);
  }

  // Знак и значение разложения: целые — без дробной части, половинные — с одной.
  function deltaText(value) {
    if (!finite(value)) return "—";
    if (Math.abs(value) < 0.05) return "0";
    return signed(value, Number.isInteger(value) ? 0 : 1);
  }

  function drawLapChart(node, data, race, mode, hiId) {
    const C = columns(data);
    const c = F1.core.palette();
    const palette = seriesPalette();
    const pos = (race.laps && race.laps.pos) || [];
    const gap = (race.laps && race.laps.gap) || [];
    const pits = (race.laps && race.laps.pit) || [];
    const lapsCount = Math.max((race.facts && race.facts.laps) || 0,
      ...pos.map((list) => list.length), ...gap.map((list) => list.length));
    const laps = Array.from({ length: lapsCount }, (_, i) => i + 1);

    const series = [];
    let hiValues = null;
    race.rows.forEach((row, i) => {
      const id = data.drivers[row[C.driver]];
      if (!id) return;
      const raw = mode === "pos" ? pos[i] : gap[i];
      if (!raw || !raw.some(finite)) return;
      const color = teamColor(data.teams[row[C.team]]) || palette[i % palette.length] || c.s1;
      const values = Array.from({ length: lapsCount }, (_, k) => {
        const value = raw[k];
        if (!finite(value)) return null;
        if (mode === "gap" && value > GAP_CLIP_S) return null;
        return mode === "gap" ? Math.round(10 * value) / 10 : value;
      });
      if (id === hiId) hiValues = values;
      const highlighted = id === hiId;
      series.push({
        id, name: family(id), type: "line", color, data: values,
        showSymbol: false,
        lineStyle: {
          width: highlighted ? 3 : hiId ? 1 : 1.5,
          opacity: highlighted ? 1 : hiId ? 0.3 : 0.75, cap: "round",
        },
        itemStyle: { color },
        z: highlighted ? 10 : 2,
        emphasis: { disabled: true },
      });
    });

    const hiIndex = hiId ? race.rows.findIndex((row) => data.drivers[row[C.driver]] === hiId) : -1;
    if (hiValues && hiIndex >= 0 && (pits[hiIndex] || []).length) {
      const points = [];
      for (const lap of pits[hiIndex]) {
        const value = hiValues[lap - 1];
        if (finite(value)) points.push([lap - 1, value]);
      }
      if (points.length) {
        series.push({
          id: "pits", name: L("Пит-стоп", "Pit stop"), type: "scatter", data: points,
          symbol: "diamond", symbolSize: 8, z: 20,
          itemStyle: { color: c.text1, borderColor: c.surface, borderWidth: 1 },
          emphasis: { disabled: true },
        });
      }
    }

    const maxPlace = Math.max(2, ...pos.flat().filter(finite));
    const chart = window.echarts.init(node, null, { renderer: "svg" });
    charts.push(chart);
    const tooltipRows = (params) => params
      .filter((param) => param.seriesId !== "pits" && param.value != null && param.value !== "-")
      .filter((param) => finite(Number(param.value)))
      .sort((a, b) => Number(a.value) - Number(b.value))
      .map((param) => {
        const value = Number(param.value);
        const text = mode === "pos" ? L(`${value}-е`, ord(value)) : `${num(value, 1)} ${L("с", "s")}`;
        const bold = param.seriesId === hiId ? "font-weight:600;" : "";
        return `<div style="${bold}"><span style="color:${param.color}">●</span> ` +
          `${esc(family(param.seriesId))}: <b>${text}</b></div>`;
      });
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: FONT },
      grid: { left: 4, right: 16, top: 10, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis", confine: true, backgroundColor: c.surface, borderColor: c.border,
        textStyle: { color: c.text1, fontSize: 12 },
        axisPointer: { type: "line", lineStyle: { color: c.axis, width: 1 } },
        formatter: (params) => {
          const i = params[0].dataIndex;
          const rows = tooltipRows(params);
          const pit = params.some((param) => param.seriesId === "pits");
          return `<div style="margin-bottom:4px">${L(`Круг ${i + 1}`, `Lap ${i + 1}`)}</div>` + rows.join("") +
            (pit ? `<div style="color:${c.muted}">◆ ${L("пит-стоп", "pit stop")}</div>` : "");
        },
      },
      // По горизонтали — номер круга (названия не нужны), по вертикали — место или секунды.
      xAxis: {
        type: "category", data: laps, boundaryGap: false,
        axisLine: { lineStyle: { color: c.axis } }, axisTick: { show: false },
        axisLabel: { color: c.muted, hideOverlap: true },
      },
      yAxis: mode === "pos" ? {
        type: "value", inverse: true, min: 1, max: maxPlace, minInterval: 1,
        axisLabel: { color: c.muted, formatter: "{value}" },
        splitLine: { lineStyle: { color: c.grid, width: 1 } },
      } : {
        type: "value", min: 0, max: GAP_CLIP_S, interval: 15,
        axisLabel: { color: c.muted, formatter: (value) => `${value} ${L("с", "s")}` },
        splitLine: { lineStyle: { color: c.grid, width: 1 } },
      },
      series,
    });
    node.setAttribute("role", "img");
    const hiText = hiId ? L(` Выделен ${name(hiId)}.`, ` Highlighted: ${name(hiId)}.`) : "";
    node.setAttribute("aria-label", L(
      `График ${mode === "pos" ? "мест" : "отставания от лидера"} по кругам.${hiText}`,
      `Chart of ${mode === "pos" ? "positions" : "gaps to the leader"} by lap.${hiText}`));
    return chart;
  }

  function lapsCard(data, race) {
    const card = el("section", "race-card race-laps");
    const head = el("div", "sec-head");
    head.append(el("h3", null, L("Как менялись позиции", "Positions by lap")));
    card.append(head);
    const pos = (race.laps && race.laps.pos) || [];
    const gap = (race.laps && race.laps.gap) || [];
    if (!pos.some((list) => list.some(finite)) && !gap.some((list) => list.some(finite))) {
      card.append(el("p", "hint muted", L("Данных по кругам для этой гонки нет.",
        "There is no lap-by-lap data for this race.")));
      return card;
    }
    if (!window.echarts) {
      card.append(el("p", "hint muted", L("График не загрузился (нет доступа к ECharts).",
        "The chart did not load (no access to ECharts).")));
      return card;
    }

    const tabs = el("div", "seg race-laps-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", L("Места или отставание от лидера", "Positions or gap to the leader"));
    const chartBox = el("div", "race-chart race-laps-chart");
    const hint = el("p", "hint race-laps-note");
    card.append(tabs, chartBox, hint);

    let mode = "pos";
    let chart = null;
    const render = () => {
      const selected = selectedDriver(data, race);
      hint.textContent = (mode === "pos"
        ? L("Место в конце каждого круга, первое место — сверху.",
          "Position at the end of each lap; first place is at the top.")
        : L(`Отставание от лидера в секундах; больше ${GAP_CLIP_S} с не показано.`,
          `Gap to the leader in seconds; gaps over ${GAP_CLIP_S} s are not shown.`)) +
        (selected ? " " + L(`Толще — ${name(selected)}; ромбы — его пит-стопы.`,
          `Thicker: ${name(selected)}; diamonds mark their pit stops.`) : "");
      if (chart) {
        dropChart(chart);
        chart = null;
      }
      chartBox.replaceChildren();
      chart = drawLapChart(chartBox, data, race, mode, selected);
    };

    const buttons = [["pos", L("Места", "Positions")], ["gap", L("Отставание от лидера", "Gap to leader")]]
      .map(([value, text]) => {
        const button = el("button", null, text);
        button.type = "button";
        button.dataset.mode = value;
        button.addEventListener("click", () => {
          if (mode === value) return;
          mode = value;
          syncTabs();
          render();
        });
        return button;
      });
    const syncTabs = () => {
      for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    };
    syncTabs();
    tabs.append(...buttons);
    // Графику нужен настоящий размер: карточка сначала встаёт в вид, потом рисуем.
    card.init = render;
    card.sync = render;
    return card;
  }

  F1.race = Object.assign(F1.race || {}, {
    heroDriver, selectedDriver, deltaText, drawLapChart, lapsCard,
  });
})(window.F1 = window.F1 || {});
