/* Раздел F1.5: где проходит граница топ-команд, тройка лучших из остальных и таблицы пилотов и команд. */
(function (F1) {
  "use strict";

  const { $, el, L, MINUS, name, plural, sectionHref, shareBar, teamColor, tint, meta, scopes } = F1.core;
  const { state, F15, f15Choice, f15Standings } = F1.engine;

  const teamName = (t) => (F15.names && F15.names[t]) || t;
  const MEDALS = ["gold", "silver", "bronze"];

  // Имя команды с цветной полоской.
  function teamLabel(team, className) {
    const box = el("span", className);
    const stripe = el("span", "stripe");
    const color = teamColor(team);
    if (color) stripe.style.background = color;
    box.append(stripe, el("span", "f15-team", teamName(team)));
    return box;
  }

  // Заголовок страницы: сколько гонок сезона прошло.
  function renderHead(key) {
    const done = (meta.season_races || {})[key] || {};
    const sub = $("#f15-sub");
    if (sub) {
      const races = done.scheduled && done.completed < done.scheduled
        ? L(`${done.completed} из ${done.scheduled} гонок`, `${done.completed} of ${done.scheduled} races`)
        : `${done.completed} ${plural(done.completed, "гонка", "гонки", "гонок", "race")}`;
      sub.textContent = `${L("Чемпионат без топ-команд", "The championship without the top teams")} · ${races}`;
    }
    $("#f15-hint").textContent = L(
      "Очки каждой гонки — заново среди оставшихся машин, по нынешней системе для всех лет (гонка 25-18-15-…-1, " +
      "спринт 8-7-…-1). Это пересчёт официальных результатов, в рейтинг он не входит.",
      "Every race is re-scored among the remaining cars with today's points for all years (race 25-18-15-…-1, " +
      "sprint 8-7-…-1). A recount of official results — not part of the rating.");
  }

  // Правило границы: почему эти команды в топе.
  function ruleText(season, excluded, byRule) {
    const r = season.rule || {};
    const pointsOf = Object.fromEntries(season.teams.map((t, i) => [t, season.team_points[i]]));
    let text;
    if (r.kind === "previous") {
      text = L(`В сезоне пока ${season.races} ${plural(season.races, "гонка", "гонки", "гонок")} — по очкам граница ` +
        "ещё случайна, поэтому топ взят из прошлого сезона.",
        `Only ${season.races} ${season.races === 1 ? "race" : "races"} so far — a points gap would be random, so the ` +
        "top teams are taken from last season.");
    } else {
      text = L("Правило: в топе — команды выше самой большой просадки очков в Кубке конструкторов (ищем её после " +
        `2-й…5-й команды, очки по той же системе). ${teamName(r.after)} ${pointsOf[r.after]} → ${teamName(r.next)} ` +
        `${pointsOf[r.next]}, разница ${r.drop}. Напарник топ-пилота остаётся в топе вместе с командой.`,
        "Rule: the top teams sit above the biggest points drop in the constructors' table (searched after the " +
        `2nd–5th team, same points). ${teamName(r.after)} ${pointsOf[r.after]} → ${teamName(r.next)} ` +
        `${pointsOf[r.next]}, a gap of ${r.drop}. A top driver's teammate stays out with the team.`);
      if (r.close) {
        text += L(` Граница спорная: почти такая же просадка после ${teamName(r.close.after)} (${r.close.drop}).`,
          ` The boundary is debatable: almost the same drop after ${teamName(r.close.after)} (${r.close.drop}).`);
      }
    }
    if (!byRule) text += L(" Сейчас команды выбраны вручную.", " Teams are now picked by hand.");
    return text;
  }

  // «Где проходит граница»: полосы очков команд; исключённые — приглушены и зачёркнуты.
  function renderCliff(key, season, excluded) {
    const r = season.rule || {};
    const box = $("#f15-teams");
    box.replaceChildren();
    const max = Math.max(1, ...season.team_points);
    season.teams.forEach((team, i) => {
      const off = excluded.has(team);
      const points = season.team_points[i];
      const row = el("button", `f15-row${off ? " off" : ""}`);
      row.type = "button";
      row.setAttribute("aria-pressed", String(off));
      row.title = off ? L("Исключена из F1.5 — нажмите, чтобы вернуть", "Excluded from F1.5 — press to bring back")
        : L("В F1.5 — нажмите, чтобы исключить", "In F1.5 — press to exclude");
      const track = el("div", "f15-track");
      const fill = el("span");
      fill.style.width = `${Math.max(0.6, (100 * points) / max)}%`;
      fill.style.background = off ? "var(--grid)" : tint(teamColor(team), 0.75);
      track.append(fill);
      row.append(teamLabel(team, "f15-name"), track, el("span", "f15-points", String(points)));
      row.addEventListener("click", () => {
        const next = new Set(excluded);
        if (next.has(team)) next.delete(team);
        else next.add(team);
        f15Choice.set(key, next);
        renderF15();
      });
      box.append(row);
      if (r.kind === "drop" && team === r.after) {
        const cut = el("div", "f15-cut");
        cut.append(el("span", "f15-cut-line"), el("span", "f15-cut-text", `${MINUS}${r.drop} ${L("очков · граница", "pts · the cut")}`),
          el("span", "f15-cut-line"));
        cut.title = L("Граница по правилу — самая большая просадка очков", "Rule boundary — the biggest points drop");
        box.append(cut);
      }
    });
  }

  // Тройка лучших из остальных.
  function renderPodium(key, rows, real, rated) {
    const box = $("#f15-podium");
    box.replaceChildren();
    rows.slice(0, 3).forEach((d, i) => {
      const card = el(rated.has(d.id) ? "a" : "div", "f15-hero");
      if (rated.has(d.id)) card.href = sectionHref("driver", `#${key}/${d.id}`);
      const color = teamColor(d.team);
      card.style.setProperty("--team", color || "var(--tick)");
      const top = el("div", "f15-hero-top");
      const points = el("div", "f15-hero-points");
      points.append(el("span", "f15-hero-val", String(d.pts)), el("span", "f15-hero-label", L("очков F1.5", "F1.5 points")));
      top.append(el("span", `f15-hero-pos ${MEDALS[i]}`, String(i + 1)), points);
      const text = el("div");
      const wins = d.places[0];
      const podiums = d.places[0] + d.places[1] + d.places[2];
      const official = real[d.id] ? real[d.id][0] : null;
      const record = [`${wins} ${plural(wins, "победа", "победы", "побед", "win")}`,
        `${podiums} ${plural(podiums, "подиум", "подиума", "подиумов", "podium")}`,
        official ? L(`${official}-й официально`, `P${official} officially`) : ""].filter(Boolean).join(" · ");
      text.append(el("div", "f15-hero-name", name(d.id)), el("div", "f15-hero-sub", `${teamName(d.team)} · ${record}`));
      card.append(top, text);
      box.append(card);
    });
  }

  function headRow(cols, className) {
    const row = el("div", `f15-line f15-head ${className}`);
    row.setAttribute("role", "row");
    for (const [text, cls, title] of cols) {
      const cell = el("span", cls || null, text);
      cell.setAttribute("role", "columnheader");
      if (title) cell.title = title;
      row.append(cell);
    }
    return row;
  }

  function pointsCell(points, max, color) {
    const cell = el("div", "f15-bar");
    cell.append(shareBar((100 * points) / Math.max(1, max), color), el("span", "f15-bar-val", String(points)));
    return cell;
  }

  function renderDrivers(key, rows, real, rated) {
    const box = $("#f15-drivers");
    box.replaceChildren(headRow([["#", "num"], [L("Пилот", "Driver")], [L("Очки", "Points")], [L("Побед", "Wins"), "num"],
      [L("Под.", "Pod"), "num", L("Подиумы", "Podiums")],
      [L("ЧМ", "WDC"), "num", L("Место в официальном чемпионате", "Position in the official championship")]], "drivers"));
    const max = rows.length ? rows[0].pts : 1;
    rows.forEach((d, i) => {
      const link = rated.has(d.id);
      const row = el(link ? "a" : "div", "f15-line drivers");
      row.setAttribute("role", "row");
      if (link) row.href = sectionHref("driver", `#${key}/${d.id}`);
      if (d.id === state.driver) row.classList.add("selected");
      const who = el("div", "f15-who");
      const stripe = el("span", "stripe");
      const color = teamColor(d.team);
      if (color) stripe.style.background = color;
      const text = el("div", "f15-who-text");
      text.append(el("span", "f15-who-name", name(d.id)), el("span", "f15-who-team", teamName(d.team)));
      who.append(stripe, text);
      const official = real[d.id] ? real[d.id][0] : null;
      row.append(el("span", "num f15-place", String(i + 1)), who, pointsCell(d.pts, max),
        el("span", "num", String(d.places[0])), el("span", "num", String(d.places[0] + d.places[1] + d.places[2])),
        el("span", "num f15-official", official ? String(official) : "—"));
      box.append(row);
    });
  }

  function renderTeams(cons) {
    const box = $("#f15-cons");
    box.replaceChildren(headRow([["#", "num"], [L("Команда", "Team")], [L("Очки", "Points")], [L("Побед", "Wins"), "num"]], "teams"));
    const max = cons.length ? cons[0].pts : 1;
    cons.forEach((t, i) => {
      const row = el("div", "f15-line teams");
      row.setAttribute("role", "row");
      row.append(el("span", "num f15-place", String(i + 1)), teamLabel(t.id, "f15-name"),
        pointsCell(t.pts, max, teamColor(t.id)), el("span", "num", String(t.places[0])));
      box.append(row);
    });
  }

  function renderF15() {
    const season = F15.seasons ? F15.seasons[state.scope] : null;
    $("#f15").hidden = !season;
    if (!season) return;
    const key = state.scope;
    const rule = new Set(season.top);
    const excluded = f15Choice.get(key) || rule;
    const byRule = excluded.size === rule.size && [...rule].every((t) => excluded.has(t));
    renderHead(key);
    $("#f15-rule").textContent = ruleText(season, excluded, byRule);
    $("#f15-reset").hidden = byRule;
    renderCliff(key, season, excluded);
    const { rows, cons } = f15Standings(season, excluded);
    const real = season.real || {};
    const rated = new Set((scopes[key] || []).map((e) => e.id));
    renderPodium(key, rows, real, rated);
    renderDrivers(key, rows, real, rated);
    renderTeams(cons);
  }

  F1.f15 = Object.assign(F1.f15 || {}, { renderF15 });
})(window.F1 = window.F1 || {});
