/* Раздел F1.5: таблицы пилотов и команд без топ-команд и выбор исключённых команд. */
(function (F1) {
  "use strict";

  const { $, el, L, MINUS, name, plural, teamColor, meta, scopes } = F1.core;
  const { state, F15, f15Choice, f15Standings } = F1.engine;

  // Что делать при выборе пилота: старая страница выбирает его в рейтинге, f15.html — открывает карточку.
  let pickDriver = () => {};
  function setPick(fn) {
    pickDriver = typeof fn === "function" ? fn : () => {};
  }

  function f15Who(colorTeam, label, sub) {
    const box = el("div", "f15-who");
    const stripe = el("span", "stripe");
    const color = teamColor(colorTeam);
    if (color) stripe.style.background = color;
    const text = el("div", "f15-who-text");
    text.append(label);
    if (sub) text.append(el("span", "sub", sub));
    box.append(stripe, text);
    return box;
  }

  function f15Head(cols) {
    const head = el("thead");
    const row = el("tr");
    for (const [text, cls, title] of cols) {
      const th = el("th", cls, text);
      if (title) th.title = title;
      row.append(th);
    }
    head.append(row);
    return head;
  }

  function renderF15() {
    const season = F15.seasons ? F15.seasons[state.scope] : null;
    $("#f15").hidden = !season;
    if (!season) return;
    const key = state.scope;
    const rule = new Set(season.top);
    const excluded = f15Choice.get(key) || rule;
    const byRule = excluded.size === rule.size && [...rule].every((t) => excluded.has(t));
    const teamName = (t) => (F15.names && F15.names[t]) || t;
    const pointsOf = Object.fromEntries(season.teams.map((t, i) => [t, season.team_points[i]]));
    const done = meta.season_races[key] || {};

    $("#f15-hint").textContent = L(
      "Очки каждой гонки — заново среди оставшихся машин, по нынешней системе для всех лет (гонка 25-18-15-…-1, " +
      "спринт 8-7-…-1). Это пересчёт официальных результатов, в рейтинг он не входит. Нажмите на команду, " +
      "чтобы исключить её или вернуть." +
      (done.completed < done.scheduled ? ` Сезон идёт: ${done.completed} из ${done.scheduled} гонок.` : ""),
      "Every race is re-scored among the remaining cars, with today's points for all years (race 25-18-15-…-1, " +
      "sprint 8-7-…-1). It is a recount of official results and is not part of the rating. Press a team to exclude " +
      "it or bring it back." +
      (done.completed < done.scheduled ? ` Season in progress: ${done.completed} of ${done.scheduled} races.` : ""));

    const r = season.rule || {};
    let text;
    if (r.kind === "previous") {
      text = L(`В сезоне пока ${season.races} ${plural(season.races, "гонка", "гонки", "гонок")} — по очкам граница ` +
        "ещё случайна, поэтому топ взят из прошлого сезона.",
        `Only ${season.races} ${season.races === 1 ? "race" : "races"} so far — a points gap would be random, so the ` +
        "top teams are taken from last season.");
    } else {
      text = L(`По правилу в топе — команды выше самой большой просадки очков в Кубке конструкторов (ищем её после ` +
        `2-й…5-й команды, очки по той же системе): ${teamName(r.after)} ${pointsOf[r.after]} → ${teamName(r.next)} ` +
        `${pointsOf[r.next]}, разница ${r.drop}. Напарник топ-пилота остаётся в топе вместе с командой.`,
        "By the rule, the top teams are those above the biggest points drop in the constructors' table (looked for " +
        `after the 2nd…5th team, same points): ${teamName(r.after)} ${pointsOf[r.after]} → ${teamName(r.next)} ` +
        `${pointsOf[r.next]}, a gap of ${r.drop}. A top driver's teammate stays in the top with the team.`);
      if (r.close) {
        text += L(` Граница спорная: почти такая же просадка после ${teamName(r.close.after)} (${r.close.drop}).`,
          ` The boundary is debatable: almost the same drop after ${teamName(r.close.after)} (${r.close.drop}).`);
      }
    }
    if (!byRule) text += L(" Сейчас команды выбраны вручную.", " Teams are now picked by hand.");
    $("#f15-rule").textContent = text;
    $("#f15-reset").hidden = byRule;

    // Команды в порядке Кубка (очки по той же системе); пунктир — граница по правилу.
    const box = $("#f15-teams");
    box.replaceChildren();
    season.teams.forEach((team, i) => {
      const off = excluded.has(team);
      const chip = el("button", "chip f15-chip");
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(off));
      chip.title = off ? L("Исключена из F1.5 — нажмите, чтобы вернуть", "Excluded from F1.5 — press to bring back")
        : L("В F1.5 — нажмите, чтобы исключить", "In F1.5 — press to exclude");
      const stripe = el("span", "stripe");
      const color = teamColor(team);
      if (color) stripe.style.background = color;
      chip.append(stripe, el("span", "f15-team", teamName(team)), el("span", "mono f15-pts", String(season.team_points[i])));
      chip.addEventListener("click", () => {
        const next = new Set(excluded);
        if (next.has(team)) next.delete(team);
        else next.add(team);
        f15Choice.set(key, next);
        renderF15();
      });
      box.append(chip);
      if (r.kind === "drop" && team === r.after) {
        const cut = el("span", "f15-cut mono", `${MINUS}${r.drop}`);
        cut.title = L("Граница по правилу — самая большая просадка очков", "Rule boundary — the biggest points drop");
        box.append(cut);
      }
    });

    const { rows, cons } = f15Standings(season, excluded);
    const real = season.real || {};
    const rated = new Set((scopes[key] || []).map((e) => e.id));
    const drv = $("#f15-drivers");
    drv.replaceChildren(f15Head([
      ["#", "num"], [L("Пилот", "Driver")], [L("Очки", "Points"), "num"], [L("Победы", "Wins"), "num"],
      [L("Подиумы", "Podiums"), "num"],
      [L("В чемпионате", "In the WDC"), "num", L("Место в настоящем личном зачёте", "Place in the real drivers' championship")],
    ]));
    const body = el("tbody");
    rows.forEach((d, i) => {
      const tr = el("tr");
      let label;
      if (rated.has(d.id)) {
        label = el("button", "dname", name(d.id));
        label.type = "button";
        label.title = L("Открыть карточку пилота", "Open the driver card");
        label.addEventListener("click", () => pickDriver(d.id));
      } else {
        label = el("span", "dname", name(d.id));
      }
      const who = el("td");
      who.append(f15Who(d.team, label, teamName(d.team)));
      const pos = real[d.id] ? real[d.id][0] : null;
      tr.append(el("td", "num", String(i + 1)), who, el("td", "num", String(d.pts)), el("td", "num", String(d.places[0])),
        el("td", "num", String(d.places[0] + d.places[1] + d.places[2])), el("td", "num", pos ? String(pos) : "—"));
      if (d.id === state.driver) tr.className = "selected";
      body.append(tr);
    });
    drv.append(body);

    const con = $("#f15-cons");
    con.replaceChildren(f15Head([["#", "num"], [L("Команда", "Team")], [L("Очки", "Points"), "num"],
      [L("Победы", "Wins"), "num"]]));
    const cbody = el("tbody");
    cons.forEach((t, i) => {
      const tr = el("tr");
      const who = el("td");
      who.append(f15Who(t.id, el("span", "f15-team", teamName(t.id))));
      tr.append(el("td", "num", String(i + 1)), who, el("td", "num", String(t.pts)), el("td", "num", String(t.places[0])));
      cbody.append(tr);
    });
    con.append(cbody);
  }


  F1.f15 = Object.assign(F1.f15 || {}, { f15Who, f15Head, renderF15, setPick });
})(window.F1 = window.F1 || {});
