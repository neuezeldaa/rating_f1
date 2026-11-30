/* Сравнение двух пилотов в карточке: выбор пары, вклад групп, различия и история сезонов. */
(function (F1) {
  "use strict";

  const { $, FEATURES, L, LOCALE, drivers, el, int, monoHead, name, ord, pct, plural, sectionHref, signed } = F1.core;
  const { computeScope, eqRaces, gAdj, gNodes, linkText, share, state, strongestPath, surname } = F1.engine;
  const { featureValue, writeHash } = F1.rating;
  const renderDriver = (...args) => F1.rating.renderDriver(...args);

  // ---------- сравнение двух пилотов в карточке ----------
  function setCompare(id) {
    const card = $("#driver");
    const top = card.scrollTop;
    const refocus = document.activeElement && card.contains(document.activeElement) &&
      document.activeElement.closest(".compare");
    state.compare = id && id !== state.driver ? id : null;
    writeHash();
    renderDriver();
    card.scrollTop = top;
    if (refocus) {
      const select = card.querySelector(".compare select");
      if (select) select.focus();
    }
  }

  // Подписи пары для легенд: фамилии, а если они совпадают (Шумахеры, Ферстаппены) — полные имена.
  function pairLabels(a, b) {
    const [sa, sb] = [surname(a), surname(b)];
    return sa === sb ? [name(a), name(b)] : [sa, sb];
  }

  function compareBlock(id, current, other) {
    const box = el("div", "compare block ruled");
    box.append(monoHead(L("Сравнение", "Comparison"), L("почему один выше другого", "why one ranks above the other")));
    const scope = computeScope(state.scope);
    const controls = el("div", "compare-controls");
    const select = el("select");
    select.setAttribute("aria-label", L("Сравнить с пилотом", "Compare with a driver"));
    const none = el("option", null, L("Сравнить с пилотом…", "Compare with…"));
    none.value = "";
    select.append(none);
    const others = scope.entries.filter((e) => e.id !== id && drivers[e.id])
      .sort((a, b) => (a.rankNow ?? 1e9) - (b.rankNow ?? 1e9) || name(a.id).localeCompare(name(b.id), LOCALE));
    for (const e of others) {
      const option = el("option", null, e.rankNow ? `${e.rankNow}. ${name(e.id)}`
        : `${name(e.id)} (${L("без места", "no place")})`);
      option.value = e.id;
      if (other && e.id === other.id) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => setCompare(select.value || null));
    controls.append(select);
    // Быстрый выбор: соседи по таблице — «почему он выше / ниже».
    if (current.rankNow) {
      const ranked = scope.entries.filter((e) => e.rankNow).sort((a, b) => a.rankNow - b.rankNow);
      for (const [e, arrow] of [[ranked[current.rankNow - 2], "↑"], [ranked[current.rankNow], "↓"]]) {
        if (!e) continue;
        const chip = el("button", "chip", `${arrow} ${name(e.id)}, ${ord(e.rankNow)}`);
        chip.type = "button";
        chip.setAttribute("aria-pressed", String(!!other && other.id === e.id));
        chip.title = L(`Сравнить с соседом по таблице: ${name(e.id)}`, `Compare with the neighbour in the table: ${name(e.id)}`);
        chip.addEventListener("click", () => setCompare(other && other.id === e.id ? null : e.id));
        controls.append(chip);
      }
    }
    box.append(controls);
    if (other) box.append(compareResult(current, other, scope));
    return box;
  }

  function compareResult(a, b, scope) {
    const wrap = el("div", "compare-result");
    const [la, lb] = pairLabels(a.id, b.id);
    const diff = a.score - b.score;
    const leader = diff >= 0 ? a : b;
    let ahead = null;
    if (a.zDraws && b.zDraws) {
      let count = 0;
      for (let i = 0; i < a.zDraws.length; i += 1) if (a.zDraws[i] > b.zDraws[i]) count += 1;
      ahead = count / a.zDraws.length;
    }
    // Разница — по показанным (округлённым) баллам, чтобы «100 и 96» не давали «на 3 балла».
    const points = Math.abs(Math.round(a.score) - Math.round(b.score));
    let headline = `${name(a.id)} — ${int(a.score)}, ${name(b.id)} — ${int(b.score)}. `;
    if (points === 0) {
      headline += L("Почти вровень", "Almost level") +
        (ahead == null ? "." : L(`: ${name(a.id)} впереди ${share(ahead)}.`, `: ${name(a.id)} ahead ${share(ahead)}.`));
    } else {
      const p = share(leader === a ? ahead : 1 - ahead);
      headline += L(`Выше ${name(leader.id)}, на ${points} ${plural(points, "балл", "балла", "баллов")}` +
        (ahead == null ? "." : `; впереди ${p}.`),
        `${name(leader.id)} is higher by ${points} ${plural(points, "", "", "", "point")}` +
        (ahead == null ? "." : `; ahead ${p}.`));
    }
    wrap.append(el("p", "compare-head", headline));

    // Вклад группы в разницу итогов: 15 · доля веса · (z группы A − z группы B) / разброс итога по пулу.
    const { groups, w, total, sd } = scope;
    const parts = groups.map((g) => ({
      g, v: sd > 0 && total > 0 ? (15 * (w[g.id] / total) * ((a.g[g.id] ?? 0) - (b.g[g.id] ?? 0))) / sd : 0,
    }));
    const max = Math.max(1, ...parts.map((p) => Math.abs(p.v)));
    wrap.append(el("h4", null, L("Из чего складывается разница, баллы итога", "Where the gap comes from, rating points")));
    const legend = el("div", "compare-legend");
    const side = (text, cls) => {
      const span = el("span");
      span.append(el("span", `swatch ${cls}`), text);
      return span;
    };
    legend.append(side(L(`← в пользу: ${lb}`, `← favours ${lb}`), "s2"), side(L(`в пользу: ${la} →`, `favours ${la} →`), "s1"));
    wrap.append(legend);
    for (const { g, v } of parts) {
      const row = el("div", "contrib");
      const bar = el("span", "cbar");
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", `${g.name}: ${Math.abs(v) < 0.05 ? L("поровну", "even")
        : L(`${signed(v, 1)} в пользу: ${v > 0 ? la : lb}`, `${signed(v, 1)} in favour of ${v > 0 ? la : lb}`)}`);
      if (Math.abs(v) >= 0.05) {
        const fill = el("span", v > 0 ? "pos" : "neg");
        fill.style.width = `${(50 * Math.abs(v)) / max}%`;
        bar.append(fill);
      }
      row.append(el("span", "cname", g.name), bar, el("span", "cval", signed(v, 1)));
      wrap.append(row);
    }
    // Сумма вкладов равна разнице баллов, пока балл не упёрся в границу шкалы 0–100.
    const sum = parts.reduce((s, p) => s + p.v, 0);
    const clipped = [a, b].find((e) => e.score >= 99.95 || e.score <= 0.05);
    if (clipped && Math.abs(sum - diff) >= 0.5) {
      wrap.append(el("p", "muted", L(`Сумма вкладов — ${signed(sum, 1)}: балл ${name(clipped.id)} упирается ` +
        "в границу шкалы 0–100, поэтому на шкале разница меньше.",
        `The contributions sum to ${signed(sum, 1)}: ${name(clipped.id)}'s score hits the edge of the 0–100 scale, ` +
        "so the gap on the scale is smaller.")));
    }

    // Главные различия по признакам: где разница z больше и вес группы выше.
    const rows = [];
    for (const g of groups) {
      const list = FEATURES.filter((f) => f.group === g.id && a.f[f.id] && b.f[f.id]);
      for (const f of list) {
        const dz = (a.f[f.id][1] ?? 0) - (b.f[f.id][1] ?? 0);
        rows.push({ f, dz, weight: Math.abs(dz) * (w[g.id] / total) / list.length });
      }
    }
    const top = rows.filter((r) => Math.abs(r.dz) >= 0.2).sort((x, y) => y.weight - x.weight).slice(0, 5);
    if (top.length) {
      wrap.append(el("h4", null, L("Главные различия", "Main differences")));
      const table = el("table", "mini compare-table");
      const head = el("tr");
      for (const [text, cls] of [[L("Признак", "Feature"), ""], [la, "num"], [lb, "num"]]) {
        const th = el("th", cls, text);
        th.scope = "col";
        head.append(th);
      }
      const thead = el("thead");
      thead.append(head);
      const tbody = el("tbody");
      for (const { f, dz } of top) {
        const tr = el("tr");
        const va = el("td", `num${dz > 0 ? " better" : ""}`, featureValue(f, a));
        const vb = el("td", `num${dz < 0 ? " better" : ""}`, featureValue(f, b));
        tr.append(el("td", null, f.name), va, vb);
        tbody.append(tr);
      }
      table.append(thead, tbody);
      const tableWrap = el("div", "table-wrap");
      tableWrap.append(table);
      wrap.append(tableWrap, el("p", "muted", L("Жирным — лучшее значение в паре.", "Bold — the better value of the two.")));
    }

    // Напарники: прямая дуэль или путь через сеть (за весь период).
    const direct = (gAdj.get(a.id) || []).find((x) => x.to === b.id);
    if (direct) {
      wrap.append(el("p", null, L(`Были напарниками: ${linkText(direct.edge, a.id, b.id)}.`,
        `Teammates: ${linkText(direct.edge, a.id, b.id)}.`)));
    } else if (gNodes.has(a.id) && gNodes.has(b.id)) {
      const path = strongestPath(a.id, b.id);
      if (!path) {
        wrap.append(el("p", null, L("Напарниками не были и через напарников не связаны: «Против напарника» у них не сравнить.",
          "Never teammates and not linked through teammates: “Vs teammate” cannot compare them.")));
      } else {
        const eq = eqRaces(a.id, b.id);
        const n = eq == null ? null : Math.round(eq);
        const chain = [a.id, ...path.map((s) => s.to)].map(surname).join(" → ");
        const line = el("p", null, L("Напарниками не были. " + (n == null ? "" : `Через сеть напарников сравнение стоит ` +
          `примерно ${n} ${plural(n, "гонку", "гонки", "гонок")} прямой дуэли; `) + `самый сильный путь: ${chain}. `,
          "Never teammates. " + (n == null ? "" : `Through the teammate network the comparison is worth about ${n} ` +
          `${plural(n, "", "", "", "race")} of a direct duel; `) + `strongest path: ${chain}. `));
        // Граф напарников теперь своя страница: путь открывается адресом #<пилот>/<второй>.
        const go = el("a", "link-btn", L("Показать на графе", "Show on the graph"));
        go.href = sectionHref("graph", `#${a.id}/${b.id}`);
        line.append(go);
        wrap.append(line);
      }
    }
    return wrap;
  }

  function historyTable(history) {
    const wrap = el("div", "table-wrap");
    const table = el("table", "mini");
    const head = el("tr");
    for (const [title, cls] of [[L("Сезон", "Season"), ""], [L("Место", "Place"), "num"], [L("Рейтинг", "Rating"), "num"],
      [L("ЧМ", "WDC"), "num"], [L("Победы", "Wins"), "num"], [L("Подиумы", "Podiums"), "num"]]) {
      const th = el("th", cls, title);
      th.scope = "col";
      head.append(th);
    }
    const thead = el("thead");
    thead.append(head);
    const tbody = el("tbody");
    for (const { season, e } of history.slice().reverse()) {
      const tr = el("tr");
      const first = el("td", null, String(season));
      first.append(el("span", "sub", e.teams.join(" → ")));
      const place = el("td", "num", e.rankNow ?? "—");
      if (e.rankBand && e.rankBand[0] !== e.rankBand[1]) place.append(el("span", "sub", `${e.rankBand[0]}–${e.rankBand[1]}`));
      const rating = el("td", "num", int(e.score));
      if (e.band) rating.append(el("span", "sub", `${int(e.band[0])}–${int(e.band[1])}`));
      tr.append(first, place, rating,
        el("td", "num", e.standing ? `${e.standing}${e.champion ? " ★" : ""}` : "—"),
        el("td", "num", int(e.stats.wins)), el("td", "num", int(e.stats.podiums)));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    return wrap;
  }

  function teammateBlock({ season, e }) {
    const tm = e.tm;
    const block = el("div", "block");
    block.append(monoHead(L(`Против напарника, ${season}`, `Vs teammate, ${season}`)));
    const mates = (e.teammates || []).map(name).join(", ") || "—";
    const band = `${Math.round(100 * tm.strength[1])}–${Math.round(100 * tm.strength[2])}%`;
    const lines = [
      L(`Напарники: ${mates}.`, `Teammates: ${mates}.`),
      L(`Шанс обыграть среднего пилота в такой же машине (квала, темп и финиш вместе): ${pct(tm.strength[0])} ` +
        `(интервал ${band}).`,
        `Chance to beat an average driver in the same car (qualifying, pace and finish together): ${pct(tm.strength[0])} ` +
        `(interval ${band}).`),
      L(`Квала относительно среднего пилота в такой же машине: ${signed(tm.quali_s[0], 2)} с на 90-секундном круге.`,
        `Qualifying vs an average driver in the same car: ${signed(tm.quali_s[0], 2)} s on a 90-second lap.`),
    ];
    if (tm.pace_s) {
      lines.push(L(`Темп в гонке относительно среднего пилота в такой же машине: ${signed(tm.pace_s[0], 2)} с на круге.`,
        `Race pace vs an average driver in the same car: ${signed(tm.pace_s[0], 2)} s per lap.`));
    }
    if (tm.h2h_quali) {
      const score = `${tm.h2h_quali[0]}:${tm.h2h_quali[1] - tm.h2h_quali[0]}`;
      lines.push(L(`Квалификации с напарником: ${score}.`, `Qualifying vs teammate: ${score}.`));
    }
    if (tm.h2h_race) {
      const score = `${tm.h2h_race[0]}:${tm.h2h_race[1] - tm.h2h_race[0]}`;
      lines.push(L(`Гонки с напарником (кто выше на финише): ${score}.`, `Races vs teammate (who finished ahead): ${score}.`));
    }
    for (const line of lines) block.append(el("p", "hint", line));
    return block;
  }

  F1.rating = Object.assign(F1.rating || {}, {
    setCompare, pairLabels, compareBlock, compareResult, historyTable, teammateBlock,
  });
})(window.F1 = window.F1 || {});
