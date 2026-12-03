/* Страница пилота: герой, группы с отметкой напарника, ход сезона, дуэль и плитки гонок. */
(function (F1) {
  "use strict";

  const {
    $, DATA, L, SEASON_KEYS, country, driverTile, drivers, el, gpCode, gpName, groupBars, int, meter, name,
    num, ord, plural, roundTag, scopeGroups, sectionHref, summaryText, teamColor,
  } = F1.core;
  const {
    PRESETS, state, computeScope, precisionText, seasonForm, seasonPath, surname, weightsFor,
  } = F1.engine;
  const { duelRow, periodDuels, shareButton } = F1.rating;
  const { view, isPeriod, current, lineChart, legend, scopeTitle } = F1.driver;
  const writeHash = (...args) => F1.driver.writeHash(...args);

  // Напарник сезона для отметок и линии: первый из списка, который есть в охвате.
  function mateOf(entry, scope) {
    const id = (entry.teammates || []).find((mate) => scope.byId.has(mate));
    return id ? scope.byId.get(id) : null;
  }

  const presetLabel = () => (state.custom ? L("свои веса", "custom weights")
    : (PRESETS.find((p) => p.id === state.preset) || PRESETS[0]).name);

  function cardHead(box, id, title, note) {
    const head = el("div", "card-head");
    const h2 = el("h2", null, title);
    h2.id = id;
    head.append(h2);
    if (note) head.append(el("span", "card-note", note));
    box.append(head);
  }

  // Гонки сезона по пилотам — из файла сезона (его догружает page.js); нет файла — null.
  function formOf() {
    const data = window.F1_RACES && window.F1_RACES[view.scope];
    return data ? seasonForm(data, weightsFor(false)).get(view.id) || [] : null;
  }

  // ---------- герой ----------
  function heroChips(entry) {
    const chips = [];
    const wins = Math.round(entry.stats.wins);
    const podiums = Math.round(entry.stats.podiums);
    const points = Math.round(entry.stats.top10 || 0);
    if (isPeriod()) {
      const titles = entry.titles || [];
      if (titles.length) chips.push(`${titles.length} ${plural(titles.length, "титул", "титула", "титулов", "title")}`);
    } else if (entry.standing) {
      chips.push(entry.champion ? L("чемпион", "champion") : L(`${entry.standing}-й в чемпионате`, `${ord(entry.standing)} in the championship`));
    }
    chips.push(`${wins} ${plural(wins, "победа", "победы", "побед", "win")}`,
      `${podiums} ${plural(podiums, "подиум", "подиума", "подиумов", "podium")}`,
      L(`${points} ${plural(points, "финиш", "финиша", "финишей")} в очках`, `${points} points finishes`),
      `${entry.starts} ${plural(entry.starts, "гонка", "гонки", "гонок", "race")}`);
    return chips;
  }

  function renderHero(entry) {
    const box = $("#driver-hero");
    const driver = drivers[view.id];
    box.replaceChildren();
    box.style.setProperty("--team", teamColor(entry.team) || "var(--tick)");
    const left = el("div", "driver-who");
    const { tile, credit } = driverTile(view.id, driver.name, entry.team, driver.photo, "big");
    // За весь период тон плитки — главная команда карьеры, а в списке последней стоит другая: подпись только в сезоне.
    tile.prepend(el("span", "dtile-team", isPeriod() ? "" : (entry.teams || []).slice(-1)[0] || ""));
    const text = el("div", "driver-who-text");
    const chips = el("div", "driver-chips");
    for (const chip of heroChips(entry)) chips.append(el("span", "chip", chip));
    text.append(el("span", "eyebrow", `${L("Карточка пилота", "Driver card")} · ${scopeTitle(view.scope)} · ${presetLabel()}`),
      el("h1", null, driver.name),
      el("span", "driver-team", [(entry.teams || []).join(", "), country(driver.nationality)].filter(Boolean).join(" · ")), chips);
    if (credit) text.append(credit);
    left.append(tile, text);

    const right = el("div", "driver-score");
    const numbers = el("div", "driver-numbers");
    const total = computeScope(view.scope).entries.filter((e) => e.rankNow).length;
    const rank = el("div", "driver-rank");
    const rankValue = el("span", "driver-rank-val", entry.rankNow ? String(entry.rankNow) : "—");
    rankValue.append(el("span", "driver-rank-of", ` / ${total}`));
    rank.append(el("span", "driver-label", isPeriod() ? L("Место", "Rank") : L("Место сезона", "Season rank")), rankValue);
    const score = el("div", "driver-value");
    score.append(el("span", "driver-label", entry.band
      ? L(`Балл · вилка ${int(entry.band[0])}–${int(entry.band[1])}`, `Score · likely ${int(entry.band[0])}–${int(entry.band[1])}`)
      : L("Балл", "Score")), el("span", "driver-score-val", int(entry.score)));
    numbers.append(rank, score);
    const bar = meter(entry.score, L(`Балл ${int(entry.score)} из 100`, `Score ${int(entry.score)} of 100`), entry.band, "big");
    right.append(numbers, bar);
    const note = precisionText(entry);
    if (note) right.append(el("p", "driver-note", note));
    const links = el("div", "driver-links");
    const compare = el("a", "link-btn", L("Сравнить с другим пилотом →", "Compare with another driver →"));
    compare.href = sectionHref("rating", `#${view.scope}/${view.id}`);
    links.append(compare, shareButton(writeHash));
    right.append(links);
    box.append(left, right);
  }

  // ---------- группы ----------
  function renderGroups(entry, scope) {
    const box = $("#driver-groups");
    box.replaceChildren();
    const groups = scopeGroups(view.scope);
    const zero = new Set(groups.filter((g) => !((scope.w[g.id] || 0) > 0)).map((g) => g.id));
    const pool = scope.entries.filter((e) => e.eligible);
    const ranks = {};
    for (const g of groups) {
      if (entry.s[g.id] == null) continue;
      ranks[g.id] = ord(1 + pool.filter((e) => e.s[g.id] > entry.s[g.id]).length);
    }
    const mate = isPeriod() ? null : mateOf(entry, scope);
    cardHead(box, "driver-groups-title", L("Из чего складывается балл", "What the score is made of"),
      L("к среднему пилоту (50) · место среди пилотов", "vs average driver (50) · rank in field"));
    box.append(groupBars(groups, entry.s, zero, {
      head: null, mate: mate ? mate.s : null, mateName: mate ? name(mate.id) : "", ranks,
    }));
    box.append(legend([["pos", surname(view.id)],
      ...(mate ? [["mate", L(`${surname(mate.id)} (напарник)`, `${surname(mate.id)} (teammate)`)]] : []),
      ["avg", L("средний пилот", "average driver")]]));
    box.append(el("p", "summary driver-summary", summaryText(groups, entry.s, entry.score, zero)));
  }

  // ---------- ход сезона / рейтинг по сезонам ----------
  // Точка этапа: победа, подиум, сход или обычный финиш — из файла сезона, пока его нет — из подиума.
  function roundClass(round, race) {
    if (race) {
      if (race.finish == null) return "out";
      return race.finish === 1 ? "win" : race.finish <= 3 ? "podium" : "";
    }
    const row = ((DATA.races || {})[view.scope] || []).find((item) => Number(item[0]) === Number(round));
    const at = row && row[5] ? row[5].indexOf(view.id) : -1;
    return at === 0 ? "win" : at > 0 ? "podium" : "";
  }

  function renderSeasonPath(box, entry, scope) {
    const path = seasonPath(view.scope);
    const scores = path && path.scores.get(view.id);
    cardHead(box, "driver-path-title", L("Балл по ходу сезона", "Score through the season"), L("после каждого этапа", "after each round"));
    if (!scores || path.rounds.length < 2) {
      box.append(el("p", "empty", L("Рейтинг по этапам этого сезона не посчитан.", "The per-round rating of this season was not computed.")));
      return;
    }
    const form = formOf();
    const byRound = new Map((form || []).map((item) => [item.round, item]));
    const n = path.rounds.length;
    const x = (i) => (100 * i) / (n - 1);
    const points = [];
    path.rounds.forEach((round, i) => {
      if (Number.isNaN(scores[i])) return;
      const race = byRound.get(Number(round));
      const cls = roundClass(round, race);
      const result = race ? (race.finish == null ? L("сход", "DNF") : L(`${int(race.finish)}-е место`, `P${int(race.finish)}`)) : "";
      const ranks = path.ranks.get(view.id);
      points.push({
        x: x(i), y: scores[i], cls, href: sectionHref("races", `#${view.scope}/${round}/${view.id}`),
        title: `${roundTag(round)}: ${gpName(view.scope, round)}${result ? `, ${result}` : ""} · ` +
          L(`балл после этапа ${num(scores[i], 1)}`, `score after round ${num(scores[i], 1)}`) +
          (ranks && ranks[i] ? L(`, ${ranks[i]}-е место`, `, ${ord(ranks[i])}`) : ""),
      });
    });
    const mate = mateOf(entry, scope);
    const mateScores = mate ? path.scores.get(mate.id) : null;
    const line = mateScores ? path.rounds.map((_, i) => ({ x: x(i), y: mateScores[i] })).filter((p) => !Number.isNaN(p.y)) : null;
    const at = [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1].filter((v, i, list) => list.indexOf(v) === i);
    box.append(lineChart({
      points, mate: line, label: L(`Рейтинг после каждого этапа сезона ${view.scope}`, `Rating after each round of ${view.scope}`),
      ticks: at.map((i) => [x(i), gpCode(view.scope, path.rounds[i])]),
    }));
    box.append(legend([["win", L("победа", "win")], ["podium", L("подиум", "podium")], ["out", L("сход", "retired")],
      ...(mate ? [["mateline", surname(mate.id)]] : [])]));
    box.append(el("p", "hint", L("Каким был бы рейтинг, закончись сезон после этого этапа: в начале сезона гонок мало, " +
      "поэтому баллы ближе к 50. Нажмите на точку — откроется разбор гонки.",
      "What the rating would be if the season ended after that round: early on there are few races, so scores sit closer " +
      "to 50. Click a dot to open the race analysis.")));
  }

  // История по сезонам: рейтинг каждого сезона, вилка и отметка чемпионских лет.
  function seasonHistory() {
    if (!view.seasons) return null;
    return SEASON_KEYS.slice().reverse().map((key) => ({ season: Number(key), e: computeScope(key).byId.get(view.id) }))
      .filter((h) => h.e);
  }

  function renderPeriodPath(box) {
    cardHead(box, "driver-path-title", L("Рейтинг по сезонам", "Rating by season"), L("баллы сезонов", "season scores"));
    const history = seasonHistory();
    if (!history) {
      box.append(el("p", "empty", L("Догружаем сезоны…", "Loading the seasons…")));
      return;
    }
    if (history.length < 2) {
      box.append(el("p", "empty", L("Меньше двух сезонов — графика нет.", "Fewer than two seasons — no chart.")));
      return;
    }
    const first = history[0].season;
    const last = history[history.length - 1].season;
    const x = (year) => (100 * (year - first)) / (last - first);
    const points = history.map(({ season, e }) => ({
      x: x(season), y: e.score, lo: e.band ? e.band[0] : null, hi: e.band ? e.band[1] : null,
      cls: e.champion ? "win" : "", href: sectionHref("driver", `#${season}/${view.id}`),
      title: `${season}: ${int(e.score)}${e.rankNow ? L(`, ${e.rankNow}-е место`, `, ${ord(e.rankNow)}`) : ""}` +
        `${e.champion ? L(" · чемпион", " · champion") : ""} · ${(e.teams || []).join(" → ")}`,
    }));
    box.append(lineChart({ points, mate: null, label: L("Рейтинг по сезонам", "Rating by season"),
      ticks: [first, Math.round((first + last) / 2), last].filter((v, i, list) => list.indexOf(v) === i).map((year) => [x(year), String(year)]) }));
    box.append(legend([["win", L("чемпионский год", "title season")], ["band", L("вилка балла", "likely range")]]));
  }

  function renderPath(entry, scope) {
    const box = $("#driver-path");
    box.replaceChildren();
    if (isPeriod()) renderPeriodPath(box);
    else renderSeasonPath(box, entry, scope);
  }

  // ---------- дуэль ----------
  function renderDuel(entry, scope) {
    const box = $("#driver-duel");
    box.replaceChildren();
    const color = teamColor(entry.team);
    const graph = el("a", "link-btn", L("Граф напарников →", "Teammate graph →"));
    graph.href = sectionHref("graph", `#${view.id}`);
    if (isPeriod()) {
      const duels = periodDuels(view.id);
      box.hidden = !duels.length;
      cardHead(box, "driver-duel-title", L("Против напарников", "vs teammates"), L("впереди на финише", "finished ahead"));
      for (const { id, won, lost, title } of duels.slice(0, 8)) {
        box.append(duelRow(name(id), won, lost, `${Math.round((100 * won) / (won + lost))}%`, title));
      }
      box.append(graph);
      return;
    }
    const tm = entry.tm;
    const mate = mateOf(entry, scope);
    const rows = tm ? [[tm.h2h_quali, L("Квалификация", "Qualifying")], [tm.h2h_race, L("Финиш в гонке", "Race finish")]]
      .filter(([pair]) => pair) : [];
    box.hidden = !rows.length;
    if (!rows.length) return;
    cardHead(box, "driver-duel-title", mate ? L(`Против: ${name(mate.id)}`, `vs ${name(mate.id)}`) : L("Против напарника", "vs the teammate"));
    for (const [[won, total], label] of rows) {
      const line = duelRow(label, won, total - won, `${won}–${total - won}`);
      const bar = line.querySelector(".duel > span");
      if (bar && color) bar.style.background = color;
      box.append(line);
    }
    box.append(graph);
  }

  // ---------- плитки: по гонкам или по сезонам ----------
  function tile(href, top, value, sub, cls, title) {
    const node = el(href ? "a" : "span", `driver-tile ${cls || ""}`);
    if (href) node.href = href;
    node.title = title || "";
    node.append(el("span", "driver-tile-code", top), el("span", "driver-tile-val", value), el("span", "driver-tile-sub", sub));
    return node;
  }

  function tilesHead(box, title, note) {
    const head = el("div", "card-head");
    const h2 = el("h2", "card-title", title);
    h2.id = "driver-races-title";
    head.append(h2, el("span", "card-note", note));
    box.append(head);
  }

  function renderRaces() {
    const box = $("#driver-races");
    box.replaceChildren();
    const grid = el("div", "driver-tile-grid");
    if (isPeriod()) {
      const history = seasonHistory();
      tilesHead(box, L("По сезонам", "Season by season"), L("место · балл", "rank · score"));
      for (const { season, e } of (history || []).slice().reverse()) {
        const cls = e.champion ? "win" : e.rankNow && e.rankNow <= 3 ? "podium" : e.rankNow && e.rankNow <= 10 ? "points" : "";
        grid.append(tile(sectionHref("driver", `#${season}/${view.id}`), String(season),
          e.rankNow ? ord(e.rankNow) : "—", int(e.score), cls, `${season}: ${(e.teams || []).join(" → ")}`));
      }
      if (!history) grid.append(el("p", "empty", L("Догружаем сезоны…", "Loading the seasons…")));
      box.append(grid);
      return;
    }
    tilesHead(box, L("По гонкам", "Race by race"), L("финиш · оценка за гонку", "finish · race score"));
    const form = formOf();
    if (!form) {
      box.append(el("p", "empty", L("Загрузка гонок…", "Loading the races…")));
      return;
    }
    const byRound = new Map(form.map((item) => [item.round, item]));
    for (const [round] of (DATA.races || {})[view.scope] || []) {
      const race = byRound.get(Number(round));
      const code = gpCode(view.scope, round);
      const href = sectionHref("races", `#${view.scope}/${round}/${view.id}`);
      if (!race) {
        grid.append(tile(href, code, "—", "", "none", `${gpName(view.scope, round)}: ${L("не участвовал", "did not race")}`));
        continue;
      }
      const out = race.finish == null;
      const cls = out ? "out" : race.finish === 1 ? "win" : race.finish <= 3 ? "podium" : race.finish <= 10 ? "points" : "";
      const score = race.score == null ? "—" : num(race.score, 0);
      const start = race.grid >= 1 ? L(`старт ${int(race.grid)}`, `grid ${int(race.grid)}`) : L("старт из боксов", "pit-lane start");
      grid.append(tile(href, code, out ? L("сход", "DNF") : L(String(int(race.finish)), `P${int(race.finish)}`), score, cls,
        `${gpName(view.scope, round)}: ${start}, ${out ? L("сход", "retired") : L(`финиш ${int(race.finish)}`, `finish ${int(race.finish)}`)} · ` +
        L(`оценка ${score}`, `race score ${score}`)));
    }
    box.append(grid);
  }

  function render() {
    const { scope, entry } = current();
    const missing = !entry;
    for (const id of ["driver-groups", "driver-path", "driver-duel", "driver-races"]) $(`#${id}`).hidden = missing;
    if (missing) {
      $("#driver-hero").replaceChildren(el("p", "empty", L("В этом охвате пилот не выступал — выберите другой.",
        "The driver did not race in this scope — pick another one.")));
      return;
    }
    const title = `${name(view.id)} — ${scopeTitle(view.scope)}`;
    document.title = L(`${title} — Рейтинг пилотов F1`, `${title} — F1 Driver Rating`);
    renderHero(entry);
    renderGroups(entry, scope);
    renderPath(entry, scope);
    renderDuel(entry, scope);
    renderRaces();
    F1.driver.renderMore(entry);
  }

  F1.driver = Object.assign(F1.driver || {}, { mateOf, seasonHistory, cardHead, render });
})(window.F1 = window.F1 || {});
