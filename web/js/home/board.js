/* Главная: рейтинг текущего сезона с формой последних гонок, наборы весов и карточка выбранного пилота. */
(function (F1) {
  "use strict";

  const {
    $, L, country, drivers, duelBar, el, gpCode, groupBars, int, meter, monoHead, name, num, plural, scopeGroups,
    sectionHref, statStrip, store, summaryText, teamColor, driverTile,
  } = F1.core;
  const {
    PRESETS, STORE_KEYS, state: wstate, computeScope, loadSeason, precisionText, seasonForm, seasonPath, weightsFor,
  } = F1.engine;
  const { SEASON, state } = F1.home;

  const SHOWN = 15;  // столько строк в свёрнутой таблице — как на странице рейтинга
  const FORM = 6;    // столбиков формы: последние гонки сезона
  const NARROW = window.matchMedia("(max-width: 999px)");  // одна колонка, как в css/home.css

  // Пилоты сезона по баллу; места уже расставлены ядром (computeScope).
  function listed(scope) {
    return scope.entries.filter((e) => e.eligible)
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  }

  // Готовые наборы весов сегментами; свои веса со страницы рейтинга отмечены ссылкой туда.
  function renderPresets() {
    const box = $("#home-presets");
    if (!box) return;
    box.replaceChildren();
    for (const preset of PRESETS) {
      const button = el("button", null, preset.name);
      button.type = "button";
      button.title = preset.note;
      button.setAttribute("aria-pressed", String(!wstate.custom && wstate.preset === preset.id));
      button.addEventListener("click", () => choosePreset(preset.id));
      box.append(button);
    }
    if (wstate.custom) {
      const link = el("a", null, L("Свои веса", "Custom weights"));
      link.href = sectionHref("rating", `#${SEASON}`);
      link.setAttribute("aria-current", "true");
      link.title = L("Изменить на странице рейтинга", "Edit on the rating page");
      box.append(link);
    }
  }

  // Смена набора: свои веса сбрасываются, набор и он же в хранилище вкладки — как на рейтинге.
  function choosePreset(id) {
    wstate.custom = null;
    wstate.preset = id;
    store.save(STORE_KEYS.preset, id);
    store.save(STORE_KEYS.custom, null);
    renderBoard();
  }

  const presetName = () => (wstate.custom ? L("свои веса", "custom weights")
    : `${(PRESETS.find((p) => p.id === wstate.preset) || PRESETS[0]).name}`);

  // Изменение места относительно прошлого этапа: рейтинг так, будто сезон закончился на нём.
  function rankDeltas() {
    const path = seasonPath(SEASON);
    const out = new Map();
    if (!path || path.rounds.length < 2) return out;
    const last = path.rounds.length - 1;
    for (const [id, ranks] of path.ranks) {
      if (ranks[last] && ranks[last - 1]) out.set(id, ranks[last - 1] - ranks[last]);
    }
    return out;
  }

  // Столбики формы: оценки за последние гонки сезона; пустая ячейка — гонку не ехал.
  function formCell(id, form, rounds) {
    const cell = el("div", "home-form");
    cell.setAttribute("role", "cell");
    const races = (form && form.get(id)) || [];
    const byRound = new Map(races.map((item) => [item.round, item]));
    for (const round of rounds) {
      const item = byRound.get(round);
      const bar = el("span");
      if (!item || item.score == null) {
        bar.className = "none";
        bar.title = `${gpCode(SEASON, round)}: ${L("нет данных", "no data")}`;
      } else {
        const out = item.finish == null;
        bar.className = out ? "out" : item.finish <= 3 ? "podium" : item.score >= 50 ? "good" : "low";
        bar.style.height = `${Math.max(10, item.score)}%`;
        bar.title = `${gpCode(SEASON, round)}: ${out ? L("сход", "DNF") : L(`${int(item.finish)}-е место`, `P${int(item.finish)}`)} · ` +
          L(`оценка ${num(item.score, 0)}`, `race score ${num(item.score, 0)}`);
      }
      cell.append(bar);
    }
    return cell;
  }

  function headRow() {
    const head = el("div", "home-row home-row-head");
    head.setAttribute("role", "row");
    const cell = (className, text, title) => {
      const node = el("span", className, text);
      node.setAttribute("role", "columnheader");
      if (title) node.title = title;
      return node;
    };
    head.append(cell("home-rank-num", "#"),
      cell("home-delta", "±", L("Места относительно прошлого этапа", "Places gained since the last race")),
      cell("home-who", L("Пилот", "Driver")),
      cell("home-form-head", L("Форма", "Last 6"), L("Оценки за последние шесть гонок", "Race scores over the last six races")),
      cell("home-score", L("Балл · вилка", "Score · likely range")),
      cell("home-score-val", ""));
    return head;
  }

  // Таблица: место, изменение, пилот с полоской команды, форма, балл шкалой с вилкой и числом.
  function renderTable(rows) {
    const box = $("#home-table");
    if (!box) return;
    box.replaceChildren(headRow());
    const deltas = rankDeltas();
    const data = window.F1_RACES && window.F1_RACES[SEASON];
    const form = data ? seasonForm(data, weightsFor(false)) : null;
    const all = data ? data.races.map((race) => Number(race.round)).sort((a, b) => a - b) : [];
    const rounds = all.slice(-FORM);

    for (const e of (state.showAll ? rows : rows.slice(0, SHOWN))) {
      const row = el("div", `home-row${e.id === state.driver ? " selected" : ""}`);
      row.setAttribute("role", "row");
      row.tabIndex = 0;
      row.dataset.id = e.id;
      row.addEventListener("click", () => selectDriver(e.id));
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectDriver(e.id);
        }
      });

      const rank = el("span", "home-rank-num", e.rankNow ? String(e.rankNow) : "—");
      rank.setAttribute("role", "cell");
      const d = deltas.get(e.id) || 0;
      const delta = el("span", `home-delta${d > 0 ? " up" : d < 0 ? " down" : ""}`, d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : "·");
      delta.setAttribute("role", "cell");
      const who = el("div", "home-who");
      who.setAttribute("role", "cell");
      const stripe = el("span", "stripe");
      const color = teamColor(e.team);
      if (color) stripe.style.background = color;
      who.append(stripe, el("span", "home-name", name(e.id)), el("span", "home-team", (e.teams || []).join(", ")));
      const score = el("div", "home-score");
      score.setAttribute("role", "cell");
      score.append(meter(e.score, L(`${name(e.id)}: ${int(e.score)} из 100`,
        `${name(e.id)}: ${int(e.score)} of 100`), e.band));
      const value = el("span", "home-score-val", int(e.score));
      value.setAttribute("role", "cell");
      row.append(rank, delta, who, formCell(e.id, form, rounds), score, value);
      box.append(row);
    }

    const more = $("#home-show-all");
    if (more) {
      more.textContent = state.showAll
        ? L("Свернуть", "Collapse")
        : L(`Показать всех (${rows.length})`, `Show all (${rows.length})`);
      more.hidden = rows.length <= SHOWN;
    }
    const all2 = $("#home-rating-all");
    if (all2) {
      all2.href = sectionHref("rating", "#all");
      all2.textContent = L("Все сезоны и «Все времена» →", "All seasons and all time →");
    }
  }

  // Дуэль с напарником: счёт квалификаций и гонок сезона.
  function duelBlock(e) {
    const tm = e.tm;
    if (!tm || (!tm.h2h_quali && !tm.h2h_race)) return null;
    const mates = (e.teammates || []).map((id) => (drivers[id] && drivers[id].family) || name(id)).join(", ");
    const block = el("div", "block ruled");
    block.append(monoHead(mates ? L(`Против: ${mates}`, `vs ${mates}`) : L("Против напарника", "vs teammate"),
      L("квалификация · гонка", "qualifying · race")));
    const pair = el("div", "home-duels");
    for (const score of [tm.h2h_quali, tm.h2h_race]) {
      const item = el("div", "home-duel");
      if (score) {
        const [won, total] = score;
        item.append(el("span", "home-duel-val", `${won}–${total - won}`), duelBar(won, total));
      } else {
        item.append(el("span", "home-duel-val", "—"));
      }
      pair.append(item);
    }
    block.append(pair);
    return block;
  }

  // Карточка пилота: плитка с именем и командой, место, балл, вилка, группы, фраза и дуэль.
  function renderDriver(scope) {
    const box = $("#home-driver");
    if (!box) return;
    box.replaceChildren();
    const e = state.driver ? scope.byId.get(state.driver) : null;
    box.hidden = !e;
    if (!e) return;
    const driver = drivers[e.id];
    const groups = scopeGroups(SEASON);
    const zero = new Set(groups.filter((g) => !((scope.w[g.id] || 0) > 0)).map((g) => g.id));

    const head = el("div", "card-driver");
    const { tile, credit } = driverTile(e.id, driver ? driver.name : e.id, e.team, driver && driver.photo);
    const title = el("div", "card-driver-text");
    const wins = Math.round(e.stats.wins);
    const podiums = Math.round(e.stats.podiums);
    title.append(el("h3", null, driver ? driver.name : e.id),
      el("span", "card-driver-team", [(e.teams || []).join(", "), driver ? country(driver.nationality) : ""].filter(Boolean).join(" · ")),
      el("span", "card-driver-rec", `${wins} ${plural(wins, "победа", "победы", "побед", "win")} · ` +
        `${podiums} ${plural(podiums, "подиум", "подиума", "подиумов", "podium")} · ${SEASON}`));
    head.append(tile, title);
    box.append(head);
    if (credit) box.append(credit);
    box.append(statStrip([
      [L("Место", "Rank"), e.rankNow ? String(e.rankNow) : "—"],
      [L("Балл", "Score"), int(e.score)],
      [L("Вилка", "Likely range"), e.band ? `${int(e.band[0])}–${int(e.band[1])}` : "—", true],
    ]));
    const precision = precisionText(e);
    if (precision) box.append(el("p", "card-driver-note", precision));
    box.append(groupBars(groups, e.s, zero));
    box.append(el("p", "summary", summaryText(groups, e.s, e.score, zero)));
    const duel = duelBlock(e);
    if (duel) box.append(duel);
    const link = el("a", "link-btn", L("Полная карточка →", "Full card →"));
    link.href = sectionHref("driver", `#${SEASON}/${e.id}`);
    box.append(link);
  }

  // Выбор строки: карточка другого пилота; в одной колонке — прокрутка к карточке под таблицей.
  function selectDriver(id) {
    state.driver = id;
    renderBoard();
    if (NARROW.matches) {
      const card = $("#home-driver");
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  // Кнопка под таблицей: «Показать всех (N)» раскрывает список, «Свернуть» прячет обратно.
  function toggleAll() {
    state.showAll = !state.showAll;
    renderBoard();
  }

  // Общий пересчёт: выбранный пилот, наборы весов, таблица и карточка.
  function renderBoard() {
    const scope = computeScope(SEASON);
    const rows = listed(scope);
    if (!state.driver || !rows.some((e) => e.id === state.driver)) {
      state.driver = rows.length ? rows[0].id : null;
    }
    const eyebrow = $("#home-board-eyebrow");
    if (eyebrow) {
      eyebrow.textContent = `${rows.length} ${plural(rows.length, "пилот", "пилота", "пилотов", "driver")} · ${presetName()}`;
    }
    renderPresets();
    renderTable(rows);
    renderDriver(scope);
  }

  // Форма последних гонок берётся из файла сезона: он догружается после таблицы, чтобы не держать её.
  function loadForm() {
    loadSeason(SEASON, (ok) => { if (ok) renderBoard(); });
  }

  F1.home = Object.assign(F1.home || {}, { renderBoard, selectDriver, toggleAll, choosePreset, loadForm });
})(window.F1 = window.F1 || {});
