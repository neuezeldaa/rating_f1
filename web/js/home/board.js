/* Главная: рейтинг текущего сезона, наборы весов и короткая карточка выбранного пилота. */
(function (F1) {
  "use strict";

  const {
    $, L, drivers, el, groupBars, int, meter, name, photoBlock, scopeGroups, sectionHref, statStrip, store,
    summaryText, teamColor,
  } = F1.core;
  const { PRESETS, STORE_KEYS, state: wstate, computeScope, precisionText } = F1.engine;
  const { SEASON, state } = F1.home;

  const SHOWN = 15;  // столько строк в свёрнутой таблице — как на странице рейтинга

  // Пилоты сезона по баллу; места уже расставлены ядром (computeScope).
  function listed(scope) {
    return scope.entries.filter((e) => e.eligible)
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  }

  // Готовые наборы весов строкой; свои веса со страницы рейтинга отмечены ссылкой туда.
  function renderPresets() {
    const box = $("#home-presets");
    if (!box) return;
    box.replaceChildren();
    for (const preset of PRESETS) {
      const button = el("button", "home-preset", preset.name);
      button.type = "button";
      button.title = preset.note;
      button.setAttribute("aria-pressed", String(!wstate.custom && wstate.preset === preset.id));
      button.addEventListener("click", () => choosePreset(preset.id));
      box.append(button);
    }
    if (wstate.custom) {
      const note = el("span", "home-custom");
      const link = el("a", null, L("изменить", "change"));
      link.href = sectionHref("rating", `#${SEASON}`);
      note.append(L("Свои веса", "Custom weights"), " · ", link);
      box.append(note);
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

  // Компактная таблица: место, пилот с полоской команды, балл шкалой с вилкой и числом.
  function renderTable(rows) {
    const box = $("#home-table");
    if (!box) return;
    box.replaceChildren();
    const head = el("div", "home-row home-row-head");
    head.setAttribute("role", "row");
    const header = (className, text) => {
      const cell = el("span", className, text);
      cell.setAttribute("role", "columnheader");
      return cell;
    };
    head.append(header("home-rank-num", L("Место", "Rank")),
      header("home-who", L("Пилот", "Driver")),
      header("home-score", L("Балл", "Score")));
    box.append(head);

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
      const who = el("div", "home-who");
      who.setAttribute("role", "cell");
      const stripe = el("span", "stripe");
      const color = teamColor(e.team);
      if (color) stripe.style.background = color;
      who.append(stripe, el("span", "home-name", name(e.id)));
      const score = el("div", "home-score");
      score.setAttribute("role", "cell");
      score.append(meter(e.score, L(`${name(e.id)}: ${int(e.score)} из 100`,
        `${name(e.id)}: ${int(e.score)} of 100`), e.band), el("span", "home-score-val", int(e.score)));
      row.append(rank, who, score);
      box.append(row);
    }

    const more = $("#home-show-all");
    if (more) {
      more.textContent = state.showAll
        ? L("Свернуть", "Collapse")
        : L(`Показать всех (${rows.length})`, `Show all (${rows.length})`);
      more.hidden = rows.length <= SHOWN;
    }
    const all = $("#home-rating-all");
    if (all) {
      all.href = sectionHref("rating", "#all");
      all.textContent = L("Все сезоны и «Все времена» →", "All seasons and all time →");
    }
  }

  // Короткая карточка: фото с именем и командой, место, балл, вилка, полосы групп, фраза и полная карточка.
  function renderDriver(scope) {
    const box = $("#home-driver");
    if (!box) return;
    box.replaceChildren();
    const e = state.driver ? scope.byId.get(state.driver) : null;
    if (!e) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const driver = drivers[e.id];
    const groups = scopeGroups(SEASON);
    const zero = new Set(groups.filter((g) => !((scope.w[g.id] || 0) > 0)).map((g) => g.id));

    // Фото — слева от имени, подпись об авторстве — под шапкой; нет фото — шапка без него.
    const head = el("div", "home-driver-head");
    const photo = photoBlock(driver && driver.photo, driver ? driver.name : e.id);
    if (photo) head.append(photo.img);
    const title = el("div", "home-driver-title");
    title.append(el("h2", null, driver ? driver.name : e.id),
      el("span", "home-driver-team", (e.teams || []).join(", ")));
    head.append(title);
    box.append(head);
    if (photo) box.append(photo.credit);
    box.append(statStrip([
      [L("Место", "Rank"), e.rankNow ? String(e.rankNow) : "—"],
      [L("Балл", "Score"), int(e.score)],
      [L("Вилка", "Likely range"), e.band ? `${int(e.band[0])}–${int(e.band[1])}` : "—", true],
    ]));
    const precision = precisionText(e);
    if (precision) box.append(el("p", "home-driver-note", precision));
    box.append(groupBars(groups, e.s, zero));
    box.append(el("p", "summary", summaryText(groups, e.s, e.score, zero)));
    const link = el("a", "home-driver-link", L("Полная карточка →", "Full card →"));
    link.href = sectionHref("rating", `#${SEASON}/${e.id}`);
    box.append(link);
  }

  // Выбор строки: карточка другого пилота; на телефоне — прокрутка к карточке под таблицей.
  function selectDriver(id) {
    state.driver = id;
    renderBoard();
    if (window.innerWidth < 1000) {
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
    renderPresets();
    renderTable(rows);
    renderDriver(scope);
  }

  F1.home = Object.assign(F1.home || {}, { renderBoard, selectDriver, toggleAll, choosePreset });
})(window.F1 = window.F1 || {});
