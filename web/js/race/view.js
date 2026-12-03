/* Разбор гонки — отдельный вид страницы и список гонок сезона с графиком зрелищности.
 *
 * Вид страницы race.html (#2024/12 и #2024/12/max_verstappen): адрес и переходы между видами
 * (routes: open, close, write) ставит страница через F1.race.setRoutes, общие данные и функции —
 * в F1.core и F1.engine; этот файл только рисует.
 * Данные сезона грузятся по требованию: data/races/<сезон>.js задаёт window.F1_RACES[сезон]
 * (обычный скрипт, а не fetch: страница открывается и двойным кликом, с file://).
 * Указатель гонок всех сезонов (победитель, зрелищность, медали) — в общей части data/core.js: DATA.races.
 * Оценка за гонку собирается здесь из оценок групп строки и текущих весов страницы — так же,
 * как рейтинг сезона (F1.engine.weightsFor); в данных лежит только её вариант при весах по умолчанию.
 * Сверху — шапка, подиум и две колонки: итоги (старт, ожидание места exp_finish и финиш на одной
 * шкале) с фактами слева, история гонки, зрелищность и влияние на рейтинг справа. «Ход гонки» — места
 * по кругам (ECharts, выделен выбранный пилот или герой), шансы на победу после каждого круга и
 * разложение изменения места; всё это только из файла сезона. «Влияние гонки» — личный зачёт
 * и Кубок, F1.5 и шансы на титул до и после этапа; считается из файла сезона и общих
 * данных страницы (F1.engine.seasonPath, F1.engine.F15). В конце — свёрнутый блок «Как считается»: что значит
 * каждая часть разбора и чем она проверена; цифры проверок и пороги берутся из meta.race_analysis,
 * веса групп — текущие веса страницы, руками в тексте ничего не вписано.
 */
(function (F1) {
  "use strict";

  const {
    DATA, L, el, gpCode, gpName, meta, name, num, plural, roundTag, segmented, store, teamColor, tint,
  } = F1.core;
  const { failed, loadSeason, ratingsFor, seasonPath, weightsFor } = F1.engine;
  const {
    charts, live, releaseCharts, headerBlock, podiumCards, resultsCard, heroesCard, factsCard, lapsCard,
    spectacleCard, waterfallCard, ratingImpactCard, champImpactCard, f15ImpactCard, oddsImpactCard, winCard,
    methodCard, raceRow, photoNote,
  } = F1.race;

  // Поколение показа: ответ загрузки, начатой прошлым показом, не должен перерисовать новый вид.
  let token = 0;

  const $ = (id) => document.getElementById(id);

  // ---------- полный вид ----------
  function draw(view, key, data, race) {
    view.replaceChildren();
    view.append(headerBlock(key, race.round, race));
    const scores = ratingsFor(data, weightsFor(false))(race);
    const podium = podiumCards(key, data, race, scores);
    if (podium) view.append(podium);

    // Итоги и факты слева, справа — история гонки, зрелищность и влияние на рейтинг.
    const main = el("div", "race-main");
    const left = el("div", "race-side");
    left.append(resultsCard(data, race, scores), factsCard(race));
    const side = el("div", "race-side");
    side.append(heroesCard(data, race), spectacleCard(key, data, race), ratingImpactCard(data, race, seasonPath(key)));
    main.append(left, side);
    view.append(main);

    // Ход гонки: график мест по кругам, шансы на победу и разложение места (под ним — все пилоты).
    const progress = el("section", "race-section");
    progress.append(el("h2", "sec-title", L("Ход гонки", "Race progress")));
    const progressGrid = el("div", "race-duo");
    const laps = lapsCard(data, race);
    const win = winCard(data, race);
    const waterfall = waterfallCard(data, race);
    for (const card of [laps, win]) if (card) progressGrid.append(card);
    progress.append(progressGrid, waterfall);
    view.append(progress);

    const impact = el("section", "race-section");
    impact.append(el("h2", "sec-title", L("Влияние гонки", "Race impact")));
    const impactGrid = el("div", "race-duo");
    const odds = oddsImpactCard(key, data, race);
    for (const card of [champImpactCard(data, race), f15ImpactCard(key, race)]) if (card) impactGrid.append(card);
    impact.append(impactGrid);
    if (odds) impact.append(odds);
    view.append(impact);

    // В конце — свёрнутый блок «Как считается»: что значит каждая часть и чем она проверена.
    view.append(methodCard());

    // Графикам нужен настоящий размер: карточки сначала встают в вид, потом рисуем.
    for (const card of [laps, win, odds]) if (card && card.init) card.init();
    live.progressSync = () => {
      for (const card of [laps, win, waterfall]) if (card && card.sync) card.sync();
    };
  }

  // Сообщение вместо вида: нет данных сезона, файл не загрузился, гонки нет.
  function message(view, key, round, text, retry) {
    view.replaceChildren();
    view.append(headerBlock(key, round, null));
    const box = el("p", "empty race-message", text);
    view.append(box);
    if (retry) {
      const button = el("button", "link-btn", L("Повторить загрузку", "Try loading again"));
      button.type = "button";
      button.addEventListener("click", retry);
      view.append(button);
    }
  }

  // Ширина окна изменилась — графики разбора пересчитывают размер (вид живёт вне рейтинга).
  window.addEventListener("resize", () => charts.forEach((chart) => chart.resize()));

  // Порядок строк «Гонок сезона»: по оценке (лучшие сверху, без оценки — в конце) или по дате
  // (номера этапов по порядку). Выбор помнится в хранилище вкладки.
  const SORT_KEY = "races-sort";
  function orderedRaces(rows, mode) {
    const copy = rows.slice();
    if (mode === "date") {
      copy.sort((a, b) => a[0] - b[0]);
      return copy.map((row) => ({ row, num: row[0] }));
    }
    copy.sort((a, b) => {
      if (a[2] == null && b[2] == null) return a[0] - b[0];
      if (a[2] == null) return 1;
      if (b[2] == null) return -1;
      return b[2] - a[2] || a[0] - b[0];
    });
    return copy.map((row, at) => ({ row, num: at + 1 }));
  }

  // Надзаголовок и заголовок страницы списка: сезон и сколько этапов пройдено.
  function seasonHead(key, rows) {
    const title = $("races-title");
    if (title) title.textContent = L(`Гонки ${key}`, `Races of ${key}`);
    const sub = $("races-sub");
    const counts = (meta.season_races || {})[key];
    if (sub) {
      const done = counts && counts.scheduled && counts.completed < counts.scheduled
        ? L(`${counts.completed} из ${counts.scheduled} этапов`, `${counts.completed} of ${counts.scheduled} rounds`)
        : `${rows.length} ${plural(rows.length, "гонка", "гонки", "гонок", "race")}`;
      sub.textContent = L(`${done} · нажмите на гонку, чтобы открыть разбор`, `${done} · click a race for the full analysis`);
    }
  }

  // «Сезон целиком»: столбик на этап — высота по зрелищности, цвет команды победителя, пунктир — среднее.
  function glance(key, rows) {
    const box = el("section", "card races-glance");
    const values = rows.map((row) => row[2]).filter((value) => value != null);
    const avg = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const head = el("div", "card-head");
    head.append(el("h2", null, L("Сезон целиком", "Season at a glance")),
      el("span", "card-note", L("высота — зрелищность · цвет — команда победителя", "bar height — spectacle · colour — winner's team") +
        (avg == null ? "" : L(` · пунктир — среднее ${num(avg, 1)}`, ` · dashed — season average ${num(avg, 1)}`))));
    const chart = el("div", "races-chart");
    const codes = el("div", "races-codes");
    if (avg != null) {
      const line = el("span", "races-avg");
      line.style.bottom = `${avg}%`;  // та же шкала, что у столбиков: проценты высоты поля
      chart.append(line);
    }
    for (const row of rows) {
      const [round, winner, spectacle] = row;
      const color = teamColor(((meta.winner_teams || {})[key] || {})[round]);
      const col = el("a", "races-col");
      col.href = `#${key}/${round}`;
      col.style.height = `${spectacle == null ? 2 : Math.max(2, Math.min(100, spectacle))}%`;
      col.style.background = tint(color, 0.22);
      col.style.setProperty("--team", color || "var(--track-2)");
      col.title = `${roundTag(round)}: ${gpName(key, round)} · ${L("зрелищность", "spectacle")} ` +
        `${spectacle == null ? "—" : num(spectacle, 1)}${winner ? ` · ${L("победил", "won by")} ${name(winner)}` : ""}`;
      col.append(el("span", null, spectacle == null ? "—" : num(spectacle, 0)));
      chart.append(col);
      codes.append(el("span", null, gpCode(key, round)));
    }
    box.append(head, chart, codes);
    return box;
  }

  // Вид разбора гонки и гонки сезона; их зовёт страница при смене адреса.
  F1.race = Object.assign(F1.race || {}, {
    // Открыть вид разбора гонки: route = { season, round, driver }
    show(route) {
      const generation = ++token;
      releaseCharts();
      live.progressSync = null;
      live.openDriver = route.driver || null;
      const view = $("race-view");
      const key = route.season == null ? "" : String(route.season);
      const rounds = (DATA.races || {})[key];
      const round = Number(route.round);
      if (!rounds || !rounds.length) {
        message(view, key, round, L(`Для сезона ${key} нет разбора гонок.`,
          `No race analysis for the ${key} season.`));
        return;
      }
      view.replaceChildren();
      view.append(headerBlock(key, round, null));
      view.append(el("p", "race-loading", L("Загрузка…", "Loading…")));
      loadSeason(key, (ok) => {
        if (generation !== token) return;
        if (!ok) {
          message(view, key, round, L("Не удалось загрузить данные сезона. Проверьте файл data/races/" +
            `${key}.js.`, `Could not load the season data. Check the file data/races/${key}.js.`),
          () => {
            failed.delete(key);
            F1.race.show({ season: key, round, driver: live.openDriver });
          });
          return;
        }
        const data = window.F1_RACES[key];
        const race = data && data.races.find((item) => Number(item.round) === round);
        if (!race) {
          message(view, key, round, L("В данных сезона нет этой гонки.", "This race is not in the season data."));
          return;
        }
        draw(view, key, data, race);
      });
    },
    // Вид разбора закрыт — освободить графики и не дать догрузке перерисовать скрытый вид
    hide() {
      token += 1;
      live.openDriver = null;
      live.progressSync = null;
      releaseCharts();
      const view = $("race-view");
      if (view) view.replaceChildren();
    },
    // Гонки сезона: столбики зрелищности и строки, по умолчанию по оценке; key = null — блок скрыт
    season(key) {
      const card = $("races-card");
      const rows = key && DATA.races ? DATA.races[String(key)] : null;
      if (!key || !rows || !rows.length) {
        card.hidden = true;
        card.replaceChildren();
        return;
      }
      card.hidden = false;
      seasonHead(String(key), rows);
      const list = el("div", "races-list");
      const draw = (mode) => {
        list.replaceChildren(...orderedRaces(rows, mode).map(({ row, num: place }) => raceRow(String(key), row, place)));
      };
      const mode = store.load(SORT_KEY, "score") === "date" ? "date" : "score";
      const sort = segmented([["score", L("По зрелищности", "By spectacle")], ["date", L("По дате", "By date")]], mode,
        (id) => { store.save(SORT_KEY, id); draw(id); }, L("Порядок гонок", "Race order"));
      const tools = $("races-sort");
      if (tools) tools.replaceChildren(sort.box);
      draw(mode);
      card.replaceChildren(glance(String(key), rows), list, photoNote());
    },
  });

  F1.race = Object.assign(F1.race || {}, { draw, message });
})(window.F1 = window.F1 || {});
