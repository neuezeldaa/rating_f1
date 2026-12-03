/* Влияние гонки: рейтинг сезона, личный зачёт и Кубок, F1.5 — до и после этапа. */
(function (F1) {
  "use strict";

  const { num, int, ord, sectionHref, signed, name, teamColor, L, el } = F1.core;
  const { F15, f15Standings, f15Choice } = F1.engine;
  const { pointsText, pointsSigned, finite, teamName, nameWithStripe, columns } = F1.race;

  // ---------- влияние гонки ----------
  // Общая логика: до этапа — значение после предыдущего, после — после текущего.
  // У первого этапа «до» нет; у дебютанта посреди сезона тоже.
  function roundIndex(path, round) {
    if (!path || !path.rounds) return -1;
    return path.rounds.findIndex((value) => Number(value) === Number(round));
  }

  // Балл и место одной строкой: «12,4 · 3-е». 0 у места — пилота ещё нет в таблице.
  function scorePlace(score, rank) {
    const value = finite(score) ? num(score, 1) : "—";
    const place = rank ? ord(rank) : "—";
    return `${value} · ${place}`;
  }

  // Одна строка изменения рейтинга: имя, «было → стало», изменение балла; места — в подсказке.
  function addMoveRow(box, item) {
    const row = el("a", "move-row");
    row.href = sectionHref("driver", `#${item.season}/${item.id}`);
    row.title = L(`Балл и место: ${scorePlace(item.before, item.beforeRank)} → ${scorePlace(item.after, item.afterRank)}`,
      `Score and place: ${scorePlace(item.before, item.beforeRank)} → ${scorePlace(item.after, item.afterRank)}`);
    const stripe = el("span", "stripe");
    const color = teamColor(item.team);
    if (color) stripe.style.background = color;
    const delta = el("span", "move-delta");
    if (item.delta == null) delta.textContent = "—";
    else if (Math.abs(item.delta) < 0.05) delta.textContent = "=";
    else {
      delta.classList.add(item.delta > 0 ? "up" : "down");
      delta.textContent = signed(item.delta, 1);
    }
    row.append(stripe, el("span", "move-name", name(item.id)),
      el("span", "move-from", `${finite(item.before) ? num(item.before, 1) : "—"} → ${finite(item.after) ? num(item.after, 1) : "—"}`),
      delta);
    box.append(row);
  }

  // Рейтинг сезона до и после этапа. Балл — та же линейка, что в рейтинге сезона при текущих
  // весах (F1.engine.seasonPath); поэтому в начале сезона гонок мало и изменения крупнее.
  function ratingImpactCard(data, race, path) {
    const C = columns(data);
    const card = el("section", "card race-impact-rating");
    const head = el("div", "card-head");
    head.append(el("h2", null, L("Влияние на рейтинг", "Rating impact")),
      el("span", "card-note", L("балл сезона до → после", "season score before → after")));
    card.append(head);

    const index = roundIndex(path, race.round);
    if (!path || index < 0) {
      card.append(el("p", "hint muted", L("Рейтинг по ходу этого сезона не посчитан.",
        "The rating through this season was not computed.")));
      return card;
    }

    const driverTeam = new Map();
    const seen = new Set();
    const items = [];
    for (const row of race.rows) {
      const driverIndex = row[C.driver];
      const id = data.drivers[driverIndex];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      driverTeam.set(id, data.teams[row[C.team]]);
      const scores = path.scores.get(id);
      const ranks = path.ranks.get(id);
      const after = scores ? scores[index] : NaN;
      const before = index > 0 && scores ? scores[index - 1] : NaN;
      const afterRank = ranks ? ranks[index] : 0;
      const beforeRank = index > 0 && ranks ? ranks[index - 1] : 0;
      const delta = finite(before) && finite(after) ? after - before : null;
      items.push({ id, season: data.season, team: driverTeam.get(id), after, before, afterRank, beforeRank, delta });
    }

    const rows = el("div", "race-moves");

    if (index === 0) {
      card.append(el("p", "hint", L("Это первый этап сезона — рейтинга до него нет.",
        "This is the first round of the season, so there is no rating before it.")));
      items.sort((a, b) => (a.afterRank || 999) - (b.afterRank || 999));
      for (const item of items) addMoveRow(rows, item);
      card.append(rows);
      return card;
    }

    const changed = items.filter((item) => item.delta != null && Math.abs(item.delta) >= 0.05);
    const gains = changed.filter((item) => item.delta > 0).sort((a, b) => b.delta - a.delta);
    const losses = changed.filter((item) => item.delta < 0).sort((a, b) => a.delta - b.delta);
    const top = [...gains.slice(0, 3), ...losses.slice(0, 3)];
    // Остальные — все, кто не попал в тройки выросших и упавших (в том числе с изменениями).
    const topSet = new Set(top);
    const rest = items.filter((item) => !topSet.has(item)).sort((a, b) => {
      const da = a.delta == null ? -1 : Math.abs(a.delta);
      const db = b.delta == null ? -1 : Math.abs(b.delta);
      return db - da || (a.afterRank || 999) - (b.afterRank || 999);
    });
    if (!top.length) {
      items.sort((a, b) => (a.afterRank || 999) - (b.afterRank || 999));
      for (const item of items) addMoveRow(rows, item);
      card.append(rows, el("p", "hint muted", L("Баллы после этого этапа не изменились.",
        "The scores did not change after this round.")));
      return card;
    }
    for (const item of top) addMoveRow(rows, item);
    if (rest.length) {
      const more = el("div", "race-more-list");
      more.hidden = true;
      for (const item of rest) addMoveRow(more, item);
      const button = el("button", "link-btn", L(`Показать остальных (${rest.length})`,
        `Show the rest (${rest.length})`));
      button.type = "button";
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", () => {
        more.hidden = !more.hidden;
        button.setAttribute("aria-expanded", String(!more.hidden));
        button.textContent = more.hidden ? L(`Показать остальных (${rest.length})`, `Show the rest (${rest.length})`)
          : L("Свернуть", "Collapse");
      });
      rows.append(button, more);
    }
    card.append(rows);
    return card;
  }

  // Одна таблица зачёта: место после, изменение места, имя, очки и прибавка за этап.
  function champSection(entries, kind, data, race, C) {
    const box = el("div", "race-champ-block");
    box.append(el("h4", "race-subhead", kind === "drivers" ? L("Личный зачёт", "Drivers' championship")
      : L("Кубок конструкторов", "Constructors' championship")));
    const driverTeam = new Map();
    for (const row of race.rows) driverTeam.set(Number(row[C.driver]), data.teams[row[C.team]]);
    const nameOf = (index) => (kind === "drivers" ? name(data.drivers[index]) : teamName(data.teams[index]));
    const teamOf = (index) => (kind === "drivers" ? driverTeam.get(Number(index)) || null : data.teams[index]);

    const beforeLeader = entries.find((item) => item[1] === 1);
    const afterLeader = entries.find((item) => item[3] === 1);
    if (beforeLeader && afterLeader && beforeLeader[0] !== afterLeader[0]) {
      box.append(el("p", "race-leader", L(`Лидер сменился: ${nameOf(beforeLeader[0])} → ${nameOf(afterLeader[0])}.`,
        `The leader changed: ${nameOf(beforeLeader[0])} → ${nameOf(afterLeader[0])}.`)));
    }

    const top = entries.filter((item) => item[3] != null && item[3] <= 10).sort((a, b) => a[3] - b[3]);
    if (!top.length) {
      box.append(el("p", "hint muted", L("Зачёта после этого этапа в данных нет.",
        "There is no standings data after this round.")));
      return box;
    }
    const wrap = el("div", "race-table-wrap");
    const table = el("table", "race-table race-champ-table");
    const thead = el("thead");
    const head = el("tr");
    const th = (text, className, title) => {
      const cell = el("th", className, text);
      if (title) cell.title = title;
      return cell;
    };
    head.append(
      th(L("Место", "Pos"), "race-th-pos", L("Место после этапа", "Place after the round")),
      th(L("Изм.", "Change"), "num", L("Изменение места за этап", "Place change over the round")),
      th(kind === "drivers" ? L("Пилот", "Driver") : L("Команда", "Team")),
      th(L("Очки", "Points"), "num"),
      th(L("За этап", "Gain"), "num", L("Прибавка очков за этап", "Points gained in the round")));
    thead.append(head);
    table.append(thead);
    const tbody = el("tbody");
    for (const item of top) {
      const tr = el("tr");
      const change = el("td", "num race-delta");
      if (item[1] == null) {
        change.classList.add("flat");
        change.textContent = "—";
      } else {
        const move = item[1] - item[3];
        if (move > 0) {
          change.classList.add("up");
          change.textContent = `▲ ${move}`;
        } else if (move < 0) {
          change.classList.add("down");
          change.textContent = `▼ ${Math.abs(move)}`;
        } else {
          change.classList.add("flat");
          change.textContent = "=";
        }
      }
      const gain = finite(item[4]) && finite(item[2]) ? item[4] - item[2] : null;
      const gainCell = el("td", `num race-delta${gain > 0 ? " up" : gain < 0 ? " down" : " flat"}`,
        pointsSigned(gain));
      tr.append(
        el("td", "race-pos", int(item[3])),
        change,
        el("td", null, ""),
        el("td", "num", finite(item[4]) ? pointsText(item[4]) : "—"),
        gainCell);
      tr.children[2].append(nameWithStripe(nameOf(item[0]), teamOf(item[0])));
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    box.append(wrap);
    return box;
  }

  function champImpactCard(data, race) {
    const C = columns(data);
    const card = el("section", "card race-champ");
    card.append(el("h2", null, L("Личный зачёт и Кубок", "Championship and Cup")));
    const medals = race.medals || [];
    if (medals.includes("title")) {
      card.append(el("p", "race-decided", L("В этой гонке решился титул.",
        "The drivers' title was decided in this race.")));
    }
    if (medals.includes("cup")) {
      card.append(el("p", "race-decided", L("В этой гонке решился Кубок.",
        "The constructors' title was decided in this race.")));
    }
    const champ = race.champ || {};
    card.append(champSection(champ.drivers || [], "drivers", data, race, C));
    card.append(champSection(champ.teams || [], "teams", data, race, C));
    return card;
  }

  // F1.5: та же таблица, что на странице сезона, но срезом до и после этапа.
  function f15ImpactCard(key, race) {
    const season = F15 && F15.seasons ? F15.seasons[String(key)] : null;
    if (!season) return null;
    const card = el("section", "card race-f15");
    card.append(el("h2", null, L("F1.5: до и после этапа", "F1.5: before and after the round")));
    const excluded = f15Choice.get(String(key)) || new Set(season.top || []);
    const excludedNames = [...excluded].map(teamName);
    card.append(el("p", "hint", excludedNames.length
      ? L(`Исключены: ${excludedNames.join(", ")}.`, `Excluded: ${excludedNames.join(", ")}.`)
      : L("Никто не исключён.", "No teams excluded.")));

    const rounds = (season.events || []).map((event) => Number(event[0]));
    const index = rounds.indexOf(Number(race.round));
    const after = f15Standings(season, excluded, Number(race.round));
    const before = index > 0 ? f15Standings(season, excluded, rounds[index - 1]) : { rows: [], cons: [] };
    if (index === 0) {
      card.append(el("p", "hint", L("Это первый этап сезона — таблицы до него нет.",
        "This is the first round of the season, so there is no table before it.")));
    } else if (index < 0) {
      card.append(el("p", "hint", L("В данных F1.5 этого этапа нет — таблица только после него.",
        "F1.5 data has no such round, so the table is shown after it only.")));
    }

    const table = (rows, beforeRows, kind) => {
      const box = el("div", "race-f15-block");
      box.append(el("h4", "race-subhead", kind === "drivers" ? L("Пилоты", "Drivers") : L("Команды", "Teams")));
      const top = rows.slice(0, 10);
      if (!top.length) {
        box.append(el("p", "hint muted", L("Нет данных F1.5 после этапа.", "No F1.5 data after the round.")));
        return box;
      }
      const beforeRank = new Map(beforeRows.map((item, i) => [item.id, i + 1]));
      const wrap = el("div", "race-table-wrap");
      const tableNode = el("table", "race-table race-f15-table");
      const thead = el("thead");
      const head = el("tr");
      const th = (text, className, title) => {
        const cell = el("th", className, text);
        if (title) cell.title = title;
        return cell;
      };
      head.append(
        th(L("Место", "Pos"), "race-th-pos", L("Место после этапа", "Place after the round")),
        th(L("Было", "Before"), "num", L("Место до этапа", "Place before the round")),
        th(kind === "drivers" ? L("Пилот", "Driver") : L("Команда", "Team")),
        th(L("Очки", "Points"), "num"));
      thead.append(head);
      tableNode.append(thead);
      const tbody = el("tbody");
      top.forEach((item, i) => {
        const tr = el("tr");
        const team = kind === "drivers" ? item.team : item.id;
        const label = kind === "drivers" ? name(item.id) : teamName(item.id);
        tr.append(
          el("td", "race-pos", int(i + 1)),
          el("td", "num", beforeRank.has(item.id) ? int(beforeRank.get(item.id)) : "—"),
          el("td", null, ""),
          el("td", "num", pointsText(item.pts)));
        tr.children[2].append(nameWithStripe(label, team));
        tbody.append(tr);
      });
      tableNode.append(tbody);
      wrap.append(tableNode);
      box.append(wrap);
      return box;
    };

    card.append(table(after.rows, before.rows, "drivers"));
    card.append(table(after.cons, before.cons, "teams"));
    return card;
  }

  F1.race = Object.assign(F1.race || {}, {
    roundIndex, scorePlace, addMoveRow, ratingImpactCard, champSection, champImpactCard, f15ImpactCard,
  });
})(window.F1 = window.F1 || {});
