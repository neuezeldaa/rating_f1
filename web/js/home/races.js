/* Главная: шесть последних гонок карточками — подиум, победитель, медали и зрелищность. */
(function (F1) {
  "use strict";

  const { $, DATA, L, dateShort, el, gpName, name, num, roundTag, sectionHref, shareBar } = F1.core;
  const { SEASON } = F1.home;
  const { medalChip, podiumPhoto, photoNote } = F1.race;

  const SHOWN = 6;

  function raceCard(row) {
    const [round, winner, spectacle, , medals, podium, date] = row;
    const card = el("a", "race-tile");
    card.href = sectionHref("races", `#${SEASON}/${round}`);
    const top = el("div", "race-tile-top");
    const chips = el("span", "race-tile-medals");
    for (const id of medals || []) {
      const chip = medalChip(id, "medal");
      if (chip) chips.append(chip);
    }
    top.append(el("span", "race-tile-date", `${roundTag(round)}${date ? ` · ${dateShort(date)}` : ""}`), chips);

    const who = el("div", "race-tile-who");
    const crew = el("div", "podium-photos");
    for (let place = 0; place < 3; place += 1) crew.append(podiumPhoto(row, place));
    const text = el("div", "race-tile-text");
    const others = [1, 2].map((place) => (podium && podium[place] ? `${place + 1}. ${name(podium[place])}` : null))
      .filter(Boolean).join(" · ");
    text.append(el("div", "race-tile-winner", winner ? name(winner) : L("победитель неизвестен", "winner unknown")),
      el("div", "race-tile-rest", others));
    who.append(crew, text);

    const spec = el("div", "race-tile-spec");
    spec.append(el("span", "race-tile-spec-label", L("Зрелищность", "Spectacle")), shareBar(spectacle),
      el("span", "race-tile-spec-val", spectacle == null ? "—" : num(spectacle, 1)));
    card.append(top, el("div", "race-tile-title", gpName(SEASON, round)), who, spec);
    card.setAttribute("aria-label", L(`Разбор гонки: ${gpName(SEASON, round)}`, `Race analysis: ${gpName(SEASON, round)}`));
    return card;
  }

  // Шесть последних гонок сезона, новые — первыми.
  function renderLastRaces() {
    const grid = $("#home-races");
    if (!grid) return;
    const list = ((DATA.races || {})[SEASON] || []).slice(-SHOWN).reverse();
    grid.replaceChildren(...list.map(raceCard));
    const section = $("#home-races-card");
    if (section) {
      section.hidden = !list.length;
      const eyebrow = $("#home-races-eyebrow");
      if (eyebrow && list.length) {
        const first = list[list.length - 1][0];
        eyebrow.textContent = L(`Этапы ${first}–${list[0][0]}`, `Rounds ${first}–${list[0][0]}`);
      }
      if (!$("#home-races-note")) {
        const note = photoNote();
        note.id = "home-races-note";
        section.append(note);
      }
    }
    const link = $("#home-races-all");
    if (link) link.href = sectionHref("races", `#${SEASON}`);
  }

  F1.home = Object.assign(F1.home || {}, { renderLastRaces });
})(window.F1 = window.F1 || {});
