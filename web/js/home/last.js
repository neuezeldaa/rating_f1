/* Главная: заголовок сезона, карточка последнего Гран-при и шесть последних гонок. */
(function (F1) {
  "use strict";

  const {
    $, DATA, EN, GP_RU, L, dateRu, el, gpName, meta, name, num, sectionHref,
  } = F1.core;
  const { SEASON } = F1.home;
  const { medalChip, raceRow, photoNote } = F1.race;

  // Строка «<сделано> из <всего> этапов · данные после <Гран-при> (<дата>)».
  function seasonLine() {
    const through = meta.data_through || {};
    const counts = (meta.season_races || {})[SEASON] || {};
    const done = counts.completed != null ? counts.completed : "";
    const all = counts.scheduled != null ? counts.scheduled : "";
    const date = through.date ? dateRu(through.date) : "";
    const gp = EN ? through.race_name : GP_RU[through.race_name] || through.race_name;
    const parts = [];
    if (done !== "" || all !== "") parts.push(L(`${done} из ${all} этапов`, `${done} of ${all} rounds`));
    if (gp) parts.push(L(`данные после Гран-при «${gp}»${date ? ` (${date})` : ""}`,
      `data through the ${gp}${date ? ` (${date})` : ""}`));
    return parts.join(" · ");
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
    renderLastRace();
  }

  // Карточка последнего Гран-при: название, дата, победитель, медали и зрелищность.
  function renderLastRace() {
    const box = $("#home-last");
    if (!box) return;
    const through = meta.data_through || {};
    const list = (DATA.races || {})[SEASON] || [];
    const round = Number(through.round);
    const row = list.find((item) => Number(item[0]) === round) || list[list.length - 1];
    box.replaceChildren();
    if (!row) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const [number, winner, spectacle, , medals] = row;
    const head = el("div", "home-last-head");
    const title = el("h2", null, L("Последний Гран-при", "Latest Grand Prix"));
    title.id = "home-last-title";
    const link = el("a", "home-more", L("Разбор гонки →", "Race analysis →"));
    link.href = sectionHref("races", `#${SEASON}/${number}`);
    head.append(title, link);
    box.append(head);

    const body = el("div", "home-last-body");
    const main = el("div", "home-last-main");
    main.append(el("h3", null, gpName(SEASON, number)),
      el("span", "home-last-date", through.date ? dateRu(through.date) : ""));
    body.append(main);

    const winnerRow = el("div", "home-last-row");
    winnerRow.append(el("span", "home-last-label", L("Победитель", "Winner")),
      el("span", "home-last-winner", winner ? name(winner) : L("неизвестен", "unknown")));
    body.append(winnerRow);

    const specRow = el("div", "home-last-row");
    specRow.append(el("span", "home-last-label", L("Зрелищность", "Spectacle")));
    const spec = el("div", "races-spec");
    spec.title = spectacle == null ? L("Зрелищность: нет данных", "Spectacle: no data")
      : L(`Зрелищность: ${num(spectacle, 1)} из 100`, `Spectacle: ${num(spectacle, 1)} of 100`);
    spec.append(el("span", "races-spec-val", spectacle == null ? "—" : num(spectacle, 1)));
    const bar = el("div", "races-bar");
    const fill = el("span");
    fill.style.width = `${spectacle == null ? 0 : Math.max(0, Math.min(100, spectacle))}%`;
    bar.append(fill);
    spec.append(bar);
    specRow.append(spec);
    body.append(specRow);

    if (medals && medals.length) {
      const chips = el("div", "races-medals");
      for (const id of medals) {
        const chip = medalChip(id, "races-medal");
        if (chip) chips.append(chip);
      }
      body.append(chips);
    }
    box.append(body);
  }

  // Шесть последних гонок сезона — теми же строками, что в рейтинге гонок, новые сверху.
  function renderLastRaces() {
    const grid = $("#home-races");
    if (!grid) return;
    const list = ((DATA.races || {})[SEASON] || []).slice(-6).reverse();
    grid.replaceChildren();
    for (const row of list) {
      grid.append(raceRow(SEASON, row, row[0], () => {
        location.href = sectionHref("races", `#${SEASON}/${row[0]}`);
      }));
    }
    const section = $("#home-races-card");
    if (section) {
      section.hidden = !list.length;
      let note = $("#home-races-note");
      if (!note) {
        note = photoNote();
        note.id = "home-races-note";
        section.append(note);
      }
    }
    const link = $("#home-races-all");
    if (link) link.href = sectionHref("races", `#${SEASON}`);
  }

  F1.home = Object.assign(F1.home || {}, { renderHeading, renderLastRace, renderLastRaces, seasonLine });
})(window.F1 = window.F1 || {});
