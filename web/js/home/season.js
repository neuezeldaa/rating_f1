/* Главная: заголовок сезона, полоса этапов и герой последнего Гран-при с влиянием на рейтинг. */
(function (F1) {
  "use strict";

  const {
    $, DATA, EN, GP_RU, L, circuitName, dateRu, dateShort, drivers, el, gpCode, gpName, meta, name, num, scopes,
    sectionHref, shareBar, signed, teamColor, tint,
  } = F1.core;
  const { seasonPath } = F1.engine;
  const { SEASON } = F1.home;
  const { medalChip } = F1.race;

  const family = (id) => (drivers[id] && drivers[id].family) || name(id);
  const rows = () => (DATA.races || {})[SEASON] || [];
  const through = () => meta.data_through || {};
  // Команда пилота в этом сезоне: цвет его плиток и полосок.
  const teamOf = (id) => {
    const entry = (scopes[SEASON] || []).find((e) => e.id === id);
    return entry ? entry.team : null;
  };
  const winnerTeam = (round, winner) =>
    ((meta.winner_teams || {})[SEASON] || {})[round] || teamOf(winner);
  // Дата и трасса этапа из календаря сезона: [этап, дата, трасса].
  const calendarRow = (round) => ((meta.calendar || {})[SEASON] || []).find((item) => item[0] === Number(round));

  // «20 из 23 этапов · данные после Гран-при «Бразилия»» — надзаголовок сезона.
  function seasonLine() {
    const counts = (meta.season_races || {})[SEASON] || {};
    const parts = [];
    if (counts.completed != null && counts.scheduled != null) {
      parts.push(L(`Этап ${counts.completed} из ${counts.scheduled}`, `Round ${counts.completed} of ${counts.scheduled}`));
    }
    const gp = EN ? through().race_name : GP_RU[through().race_name] || through().race_name;
    if (gp) {
      parts.push(L(`данные после Гран-при «${gp}»`, `data through the ${String(gp).replace(/ Grand Prix/, " GP")}`));
    }
    return parts.join(" · ");
  }

  // Ближайшая гонка: первая по календарю, которой ещё не было и чья дата не прошла.
  function nextRace() {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    return ((meta.calendar || {})[SEASON] || [])
      .find(([round, date]) => round > Number(through().round) && date >= iso) || null;
  }

  function renderNext() {
    const box = $("#home-next");
    if (!box) return;
    const next = nextRace();
    box.hidden = !next;
    if (!next) return;
    const [round, date, circuit] = next;
    box.replaceChildren(el("span", "home-next-label", L("ДАЛЬШЕ", "NEXT")),
      el("strong", null, gpName(SEASON, round)),
      el("span", null, [dateShort(date), circuitName(String(circuit).replace(/_/g, "-"))].join(" · ")));
  }

  // Полоса этапов: верхняя грань — команда победителя, заливка снизу — зрелищность гонки.
  function renderStrip() {
    const box = $("#home-strip");
    if (!box) return;
    box.replaceChildren();
    const names = (meta.race_names || {})[SEASON] || {};
    const byRound = new Map(rows().map((row) => [Number(row[0]), row]));
    const last = Number(through().round);
    const total = Object.keys(names).length || rows().length;
    for (let round = 1; round <= total; round += 1) {
      const row = byRound.get(round);
      const cell = el(row ? "a" : "span", "home-cell");
      const color = row ? teamColor(winnerTeam(round, row[1])) : null;
      cell.style.setProperty("--team", color || "var(--track-2)");
      if (!row) cell.classList.add("future");
      if (round === last) cell.classList.add("last");
      if (row) {
        cell.href = sectionHref("races", `#${SEASON}/${round}`);
        const fill = el("span", "home-cell-fill");
        fill.style.height = `${row[2] == null ? 0 : Math.max(0, Math.min(100, row[2]))}%`;
        cell.append(fill);
        const spec = row[2] == null ? "" : ` · ${L("зрелищность", "spectacle")} ${num(row[2], 1)}`;
        cell.title = L(`Этап ${round}. ${gpName(SEASON, round)} — победил ${row[1] ? name(row[1]) : "неизвестен"}${spec}`,
          `R${round} ${gpName(SEASON, round)} — won by ${row[1] ? name(row[1]) : "unknown"}${spec}`);
      } else {
        const date = calendarRow(round);
        cell.title = `${L(`Этап ${round}.`, `R${round}`)} ${gpName(SEASON, round)}${date ? ` — ${dateRu(date[1])}` : ""}`;
      }
      cell.append(el("span", "home-cell-n", String(round)), el("span", "home-cell-code", gpCode(SEASON, round)));
      box.append(cell);
    }
    const wins = new Map();
    for (const row of rows()) if (row[1]) wins.set(row[1], (wins.get(row[1]) || 0) + 1);
    const list = [...wins].sort((a, b) => b[1] - a[1] || (family(a[0]) < family(b[0]) ? -1 : 1))
      .map(([id, n]) => `${family(id)} ${n}`).join(" · ");
    const foot = $("#home-strip-foot");
    if (foot) {
      foot.replaceChildren(
        el("span", null, L("Верхняя грань — команда победителя · заливка — зрелищность гонки",
          "Top edge — winner's team · fill — how spectacular the race was")),
        el("span", null, list ? L(`Победы: ${list}`, `Wins: ${list}`) : ""));
    }
  }

  // Заголовок: <title>, <h1> «Сезон <год>» и строка о том, докуда дошли данные.
  function renderHeading() {
    document.title = L(`Рейтинг пилотов F1 — сезон ${SEASON}`, `F1 Driver Rating — season ${SEASON}`);
    const title = $("#home-title");
    if (title) title.textContent = L(`Сезон ${SEASON}`, `Season ${SEASON}`);
    const sub = $("#home-sub");
    if (sub) {
      sub.textContent = seasonLine();
      sub.hidden = !sub.textContent;
    }
    renderNext();
    renderStrip();
    renderLastRace();
  }

  // Ступени подиума по порядку 2-1-3: имя и команда над плиткой в тоне команды.
  function podiumSteps(podium) {
    const box = el("div", "home-podium");
    const steps = [[1, 92, "silver"], [0, 128, "gold"], [2, 70, "bronze"]];
    for (const [place, height, medal] of steps) {
      const id = podium && podium[place];
      const step = el("div", "home-step");
      const color = id ? teamColor(teamOf(id)) : null;
      const who = el("div", "home-step-who");
      const stripe = el("span", "stripe");
      if (color) stripe.style.background = color;
      const text = el("div", "home-step-text");
      const entry = id ? (scopes[SEASON] || []).find((e) => e.id === id) : null;
      text.append(el("div", "home-step-name", id ? name(id) : "—"),
        el("div", "home-step-team", entry && entry.teams ? entry.teams[entry.teams.length - 1] : ""));
      who.append(stripe, text);
      const block = el("div", `home-step-block ${medal}`);
      block.style.height = `${height}px`;
      block.style.background = tint(color, 0.14);
      block.append(el("span", "home-step-pos", String(place + 1)), el("span", "home-step-code", id ? F1.core.codeOf(id) : ""));
      step.append(who, block);
      box.append(step);
    }
    return box;
  }

  // Кто больше всех прибавил и потерял в рейтинге сезона за последний этап (по два пилота).
  function ratingMoves(round) {
    const path = seasonPath(SEASON);
    const at = path ? path.rounds.findIndex((value) => Number(value) === round) : -1;
    if (at <= 0) return [];
    const items = [];
    for (const [id, scores] of path.scores) {
      const before = scores[at - 1];
      const after = scores[at];
      if (Number.isNaN(before) || Number.isNaN(after) || Math.abs(after - before) < 0.05) continue;
      items.push({ id, before, after, delta: after - before });
    }
    items.sort((a, b) => b.delta - a.delta);
    const up = items.filter((item) => item.delta > 0).slice(0, 2);
    const down = items.filter((item) => item.delta < 0).slice(-2).reverse();
    return [...up, ...down];
  }

  function moveRow(item) {
    const row = el("div", "move-row");
    const stripe = el("span", "stripe");
    const color = teamColor(teamOf(item.id));
    if (color) stripe.style.background = color;
    row.append(stripe, el("span", "move-name", name(item.id)),
      el("span", "move-from", `${num(item.before, 1)} → ${num(item.after, 1)}`),
      el("span", `move-delta ${item.delta > 0 ? "up" : "down"}`, signed(item.delta, 1)));
    return row;
  }

  // Герой: последний Гран-при — подиум слева, зрелищность и влияние на рейтинг справа.
  function renderLastRace() {
    const box = $("#home-last");
    if (!box) return;
    const list = rows();
    const round = Number(through().round);
    const row = list.find((item) => Number(item[0]) === round) || list[list.length - 1];
    box.replaceChildren();
    box.hidden = !row;
    if (!row) return;
    const [number, , spectacle, , medals, podium, date] = row;

    const left = el("div", "home-hero-left");
    const text = el("div", "home-hero-text");
    const eyebrow = el("span", "eyebrow", L(`Последний Гран-при · этап ${number}`, `Latest Grand Prix · Round ${number}`));
    const title = el("h2", "home-hero-title", gpName(SEASON, number));
    title.id = "home-last-title";
    const where = calendarRow(number);
    const metaLine = [date || (where && where[1]) ? dateRu(date || where[1]) : "",
      where && where[2] ? circuitName(String(where[2]).replace(/_/g, "-")) : ""].filter(Boolean).join(" · ");
    text.append(eyebrow, title, el("span", "home-hero-meta", metaLine));
    if (medals && medals.length) {
      const chips = el("div", "home-hero-medals");
      for (const id of medals) {
        const chip = medalChip(id, "medal");
        if (chip) chips.append(chip);
      }
      text.append(chips);
    }
    left.append(text, podiumSteps(podium));

    const right = el("div", "home-hero-right");
    const top = el("div", "home-hero-spec");
    const value = el("div", "home-spec");
    const ranked = list.filter((item) => item[2] != null).sort((a, b) => b[2] - a[2]);
    const place = ranked.findIndex((item) => Number(item[0]) === Number(number)) + 1;
    const of = el("span", "home-spec-of", "/ 100" + (place > 0
      ? L(` · ${place}-я из ${ranked.length} в сезоне`, ` · ${F1.core.ord(place)} of ${ranked.length} this season`) : ""));
    const numbers = el("div", "home-spec-num");
    numbers.append(el("span", "home-spec-val", spectacle == null ? "—" : num(spectacle, 1)), of);
    value.append(el("span", "eyebrow", L("Зрелищность", "Spectacle")), numbers);
    const link = el("a", "pill", L("Разбор гонки →", "Race analysis →"));
    link.href = sectionHref("races", `#${SEASON}/${number}`);
    top.append(value, link);
    right.append(top, shareBar(spectacle));

    const moves = ratingMoves(Number(number));
    if (moves.length) {
      const block = el("div", "home-impact");
      block.append(F1.core.monoHead(L("Влияние на рейтинг", "Rating impact"), L("до → после", "before → after")));
      for (const item of moves) block.append(moveRow(item));
      right.append(block);
    }
    box.append(left, right);
  }

  F1.home = Object.assign(F1.home || {}, { renderHeading, renderLastRace, seasonLine, moveRow, teamOf });
})(window.F1 = window.F1 || {});
