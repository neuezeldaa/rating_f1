/* Подробности о пилоте: признаки, карьера, аккуратность, дождь, биография, история сезонов и ссылка.
 * Фото и внешняя ссылка — в core/blocks.js: их же берёт короткая карточка главной. */
(function (F1) {
  "use strict";

  const {
    EN, FEATURES, FIA_FROM, L, PERIOD, SEASON_KEYS, TRACK_RU, cause, drivers, el, extLink, fmtFeature, gpName, int,
    meta, meter, monoHead, name, num, ord, pct, plural, scopes, signed,
  } = F1.core;
  const { state } = F1.engine;

  function featureValue(f, e) {
    const pair = e.f[f.id];
    if (!pair) return "—";
    return f.id === "ahead" && e.career ? L(`${int(pair[0])} из ${e.career.compared}`, `${int(pair[0])} of ${e.career.compared}`)
      : fmtFeature(f.unit, pair[0]);
  }

  function featureList(groups, e) {
    const wrap = el("div", "features");
    for (const g of groups) {
      const block = el("div", "feature-group");
      const title = el("h4");
      title.append(el("span", null, g.name), el("span", null, int(e.s[g.id])));
      block.append(title);
      for (const f of FEATURES.filter((x) => x.group === g.id)) {
        const pair = e.f[f.id];
        if (!pair) continue;
        const row = el("div", "feature");
        const score = 50 + 15 * (pair[1] ?? 0);
        row.append(el("span", "fname", f.name), el("span", "fvalue", featureValue(f, e)),
          meter(score, `${f.name}: ${score > 50 ? L("лучше", "better than") : L("хуже", "worse than")} ${L("среднего", "average")}`,
            null, "thin"));
        block.append(row);
      }
      if (g.id === "clean") block.append(incidentsNote(e));
      if (g.id === "career") block.append(careerNote(e));
      wrap.append(block);
    }
    return wrap;
  }

  // Откуда «Карьера»: факты с дебюта в F1 (F1DB) и запас над средним по нашим сезонам.
  function careerNote(e) {
    const box = el("div", "incidents");
    const c = e.career;
    if (c) {
      const has = (e.titles || []).length;
      box.append(el("p", null, L(`С дебюта в ${c.debut} году: ${num(c.seasons, 1)} сезона в F1, ` +
        `впереди напарника в чемпионате — в ${c.ahead} из ${c.compared}, ` +
        `${has ? `титулы — ${e.titles.join(", ")}` : "титулов нет"}.`,
        `Since the ${c.debut} debut: ${num(c.seasons, 1)} seasons in F1, ahead of the teammate in the championship ` +
        `in ${c.ahead} of ${c.compared}, ${has ? `titles — ${e.titles.join(", ")}` : "no titles"}.`)));
    }
    box.append(el("p", "muted", L("Рекорды — семь рекордов F1 (победы, поулы, подиумы, быстрые круги, титулы, победы " +
      "за сезон и подряд): корень из лет удержания по каждому плюс бонус за побитый чужой рекорд.",
      "Records — seven F1 records (wins, poles, podiums, fastest laps, titles, wins in a season and in a row): " +
      "the square root of years held for each, plus a bonus for breaking someone else's record.")));
    box.append(el("p", "muted", L(`Запас над средним — сумма по сезонам ${meta.period[0]}–${meta.period[1]}: ` +
      "на сколько баллов пилот был выше 50 (сезоны ниже среднего не отнимают ничего).",
      `Margin above average — the sum over ${meta.period[0]}–${meta.period[1]} seasons of how many points the ` +
      "driver was above 50 (below-average seasons take nothing away).")));
    return box;
  }

  // Из чего сложилась «Аккуратность»: в сезоне — сами гонки, в сводке — счёт за все сезоны.
  function incidentsNote(e) {
    const isPeriod = state.scope === PERIOD;
    const kinds = { error: [], collision: [], penalty: [], victim: [], contact: [], mech: [], dsq: [] };
    const seasons = isPeriod ? SEASON_KEYS : [state.scope];
    for (const key of seasons) {
      const entry = key === state.scope ? e : scopes[key].find((x) => x.id === e.id);
      for (const [round, kind, detail, lap] of (entry && entry.incidents) || []) {
        if (kinds[kind]) kinds[kind].push({ key, round, detail, lap });
      }
    }
    const box = el("div", "incidents");
    const count = (list, one, few, many, enOne, enMany) =>
      `${list.length} ${plural(list.length, one, few, many, enOne, enMany)}`;
    const sec = L("с", "s");
    if (isPeriod) {
      box.append(el("p", null, L(
        `За все сезоны: ${count(kinds.error, "своя авария", "свои аварии", "своих аварий")} ` +
        `или разворота, ${count(kinds.collision, "столкновение", "столкновения", "столкновений")} по решению стюардов ` +
        `(с ${FIA_FROM} года), ${count(kinds.penalty, "другой штраф", "других штрафа", "других штрафов")} по времени.`,
        `Over all seasons: ${count(kinds.error, "", "", "", "own crash or spin", "own crashes or spins")}, ` +
        `${count(kinds.collision, "", "", "", "collision", "collisions")} per stewards' decisions (since ${FIA_FROM}), ` +
        `${count(kinds.penalty, "", "", "", "other time penalty", "other time penalties")}.`)));
      const outside = [
        [kinds.victim, "чужое столкновение", "чужих столкновения", "чужих столкновений", "collision caused by others"],
        [kinds.contact, "столкновение без виновника", "столкновения без виновника", "столкновений без виновника",
          "collision with no one to blame", "collisions with no one to blame"],
        [kinds.mech, "поломка", "поломки", "поломок", "failure"],
        [kinds.dsq, "дисквалификация", "дисквалификации", "дисквалификаций", "disqualification"]]
        .filter(([list]) => list.length).map(([list, ...forms]) => count(list, ...forms));
      if (outside.length) box.append(el("p", "muted", L(`Не в счёт: ${outside.join(", ")}.`, `Not counted: ${outside.join(", ")}.`)));
      return box;
    }
    const line = (label, list, fmt) => {
      const p = el("p");
      p.append(el("span", "muted", `${label}: `), list.length ? list.map(fmt).join("; ") : L("нет", "none"));
      return p;
    };
    const lapText = (x) => (x.lap ? L(`, ${x.lap}-й круг`, `, lap ${x.lap}`) : "");
    const collisionText = (x) => `${gpName(x.key, x.round)}` + (x.lap ? L(` (сошёл${lapText(x)})`, ` (retired${lapText(x)})`)
      : typeof x.detail === "number" && x.detail > 0 ? ` (+${int(x.detail)} ${sec})` : "");
    const collisions = Number(state.scope) < FIA_FROM
      ? el("p", null, L(`Столкновения по решению стюардов: нет данных — решения есть с ${FIA_FROM} года`,
        `Collisions per stewards' decisions: no data — decisions are available since ${FIA_FROM}`))
      : line(L("Столкновения по решению стюардов", "Collisions per stewards' decisions"), kinds.collision, collisionText);
    box.append(
      line(L("Свои аварии и развороты", "Own crashes and spins"), kinds.error,
        (x) => `${gpName(x.key, x.round)} — ${cause(x.detail, "accident")}${lapText(x)}`),
      collisions,
      line(L("Другие штрафы по времени", "Other time penalties"), kinds.penalty,
        (x) => `${gpName(x.key, x.round)} +${int(x.detail)} ${sec}`),
    );
    const outside = [
      ...kinds.victim.map((x) => `${gpName(x.key, x.round)} (${L("пострадал, наказан соперник", "victim, the rival was penalised")})`),
      ...kinds.contact.map((x) => `${gpName(x.key, x.round)} (${L("столкновение без виновника", "collision with no one to blame")})`),
      ...kinds.mech.map((x) => `${gpName(x.key, x.round)} (${cause(x.detail, L("поломка", "failure"))})`),
      ...kinds.dsq.map((x) => `${gpName(x.key, x.round)} (${L("дисквалификация", "disqualification")})`)];
    if (outside.length) box.append(el("p", "muted", L(`Не в счёт: ${outside.join("; ")}.`, `Not counted: ${outside.join("; ")}.`)));
    return box;
  }

  function conditionsBlock(id, e) {
    const isPeriod = state.scope === PERIOD;
    const c = (drivers[id] && drivers[id].conditions) || {};
    const lines = [];
    if (isPeriod && c.wet) {
      const w = c.wet;
      const share = (pair) => (pair && pair[1] ? `${Math.round((100 * pair[0]) / pair[1])}%` : "—");
      const gap = (v) => (v == null ? "—" : `${signed(v, 2)}%`);
      let text = L(`В дождь (${w.races} ${plural(w.races, "гонка", "гонки", "гонок")}): против напарника по темпу ` +
        `${gap(w.pace_wet)} (в сухих — ${gap(w.pace_dry)}), ` +
        `выше напарника на финише в ${share(w.duels_wet)} дождевых гонок (в сухих — ${share(w.duels_dry)}).`,
        `In the wet (${w.races} ${plural(w.races, "", "", "", "race")}): pace vs teammate ${gap(w.pace_wet)} ` +
        `(dry — ${gap(w.pace_dry)}), finished ahead of the teammate in ${share(w.duels_wet)} of wet races ` +
        `(dry — ${share(w.duels_dry)}).`);
      if (w.best) {
        text += L(` Лучшая дождевая гонка: ${gpName(String(w.best[0]), w.best[1])} ${w.best[0]} — ` +
          `${w.best[2]}-е место` + (w.best[3] ? ` со старта ${w.best[3]}-м.` : "."),
          ` Best wet race: ${gpName(String(w.best[0]), w.best[1])} ${w.best[0]} — ${ord(w.best[2])}` +
          (w.best[3] ? ` from ${ord(w.best[3])} on the grid.` : "."));
      }
      lines.push(text);
    }
    if (isPeriod && c.tracks) {
      const parts = ["street", "fast", "technical"].filter((t) => c.tracks[t])
        .map((t) => `${TRACK_RU[t]} ${signed(c.tracks[t].rel, 1)} (${c.tracks[t].races})`);
      if (parts.length) {
        lines.push(L(`По типам трасс — очки сверх машины относительно своего среднего: ${parts.join(", ")}.`,
          `By track type — points above the car relative to the driver's own average: ${parts.join(", ")}.`));
      }
    }
    if (!isPeriod && e.wet_races && e.wet_races.length) {
      const races = e.wet_races.map(([round, pos, grid, status]) => `${gpName(state.scope, round)} — ` +
        (pos ? L(`${pos}-е` + (grid ? ` со старта ${grid}-м` : ""), ord(pos) + (grid ? ` from ${ord(grid)}` : ""))
          : cause(status, L("сход", "retired"))));
      lines.push(L(`Дождевые гонки сезона: ${races.join("; ")}.`, `Wet races of the season: ${races.join("; ")}.`));
    }
    if (!lines.length) return null;
    const box = el("div", "conditions");
    box.append(monoHead(L("Дождь и трассы", "Rain and tracks")));
    for (const line of lines) box.append(el("p", "hint", line));
    box.append(el("p", "hint muted", L("Справка, в балл не входит: на данных она повторяется слабо (см. «Как это посчитано»).",
      "For reference, not in the score: it barely repeats in the data (see “How it is calculated”).")));
    return box;
  }

  const WIKI = /^https:\/\/(ru|en)\.wikipedia\.org\//;
  function bioBlock(bio) {
    // Длинная биография свёрнута до трёх строк: карточка начинается с цифр, а не с текста.
    const wrap = el("div", "bio");
    const text = el("p", "bio-text clamped", bio.text);
    wrap.append(text);
    if (bio.text.length > 220) {
      const more = el("button", "bio-more", L("Ещё", "More"));
      more.type = "button";
      more.addEventListener("click", () => {
        const open = text.classList.toggle("clamped") === false;
        more.textContent = open ? L("Свернуть", "Less") : L("Ещё", "More");
      });
      wrap.append(more);
    } else {
      text.classList.remove("clamped");
    }
    if (WIKI.test(bio.url)) {
      const source = el("p", "bio-source");
      if (EN) {
        source.append("From the Wikipedia article: ", extLink("read in full", bio.url), " · ",
          extLink("CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/"));
      } else {
        source.append("Из статьи «Википедии»", bio.lang === "ru" ? "" : " (англ.)", ": ",
          extLink("читать полностью", bio.url), " · ",
          extLink("CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/deed.ru"));
      }
      wrap.append(source);
    }
    return wrap;
  }

  // Ссылка на карточку: охват, пилот и сравнение уже в адресе (его пишет write), остаётся скопировать.
  function shareButton(write) {
    const label = L("Скопировать ссылку", "Copy link");
    const button = el("button", "link-btn", label);
    button.type = "button";
    button.addEventListener("click", async () => {
      write();
      let ok = false;
      try {
        await navigator.clipboard.writeText(location.href);
        ok = true;
      } catch (err) {
        ok = copyFallback(location.href);
      }
      button.textContent = ok ? L("Ссылка скопирована", "Link copied")
        : L("Не скопировалось — ссылка в адресной строке", "Could not copy — the link is in the address bar");
      setTimeout(() => { button.textContent = label; }, 2500);
    });
    return button;
  }

  function copyFallback(text) {
    const area = el("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    area.remove();
    return ok;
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
    featureValue, featureList, careerNote, incidentsNote, conditionsBlock, WIKI, bioBlock, shareButton,
    copyFallback, historyTable, teammateBlock,
  });
})(window.F1 = window.F1 || {});
