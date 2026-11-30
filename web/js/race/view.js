/* Разбор гонки — отдельный вид страницы и плитки «Гонки сезона».
 *
 * Вид страницы race.html (#2024/12 и #2024/12/max_verstappen): адрес и переходы между видами
 * (routes: open, close, write) ставит страница через F1.race.setRoutes, общие данные и функции —
 * в F1.core и F1.engine; этот файл только рисует.
 * Данные сезона грузятся по требованию: data/races/<сезон>.js задаёт window.F1_RACES[сезон]
 * (обычный скрипт, а не fetch: страница открывается и двойным кликом, с file://).
 * Указатель гонок всех сезонов (победитель, зрелищность, медали) — в общей части data/core.js: DATA.races.
 * Оценка за гонку собирается здесь из оценок групп строки и текущих весов страницы — так же,
 * как рейтинг сезона (F1.engine.weightsFor); в данных лежит только её вариант при весах по умолчанию.
 * «Ход гонки» — места по кругам (ECharts, выделен выбранный пилот или герой), ожидание машины
 * (exp_pos) против старта и финиша, разложение изменения места по кругам и индекс зрелищности
 * с медалями; всё это тоже только из файла сезона. «Влияние гонки» — рейтинг сезона, личный
 * зачёт и Кубок, F1.5 и шансы на титул до и после этапа; всё считается из файла сезона и общих
 * данных страницы (F1.engine.seasonPath, F1.engine.F15). В конце — свёрнутый блок «Как считается»: что значит
 * каждая часть разбора и чем она проверена; цифры проверок и пороги берутся из meta.race_analysis,
 * веса групп — текущие веса страницы, руками в тексте ничего не вписано.
 */
(function (F1) {
  "use strict";

  const { DATA, L, el } = F1.core;
  const { F15, state, weightsFor, seasonPath, f15Standings, f15Choice } = F1.engine;
  const {
    charts, live, failed, releaseCharts, loadSeason, headerBlock, ratingsFor, resultsCard, heroesCard,
    factsCard, lapsCard, expectedCard, spectacleCard, waterfallCard, ratingImpactCard, champImpactCard,
    f15ImpactCard, oddsImpactCard, methodCard, raceTile, routes,
  } = F1.race;

  // Поколение показа: ответ загрузки, начатой прошлым показом, не должен перерисовать новый вид.
  let token = 0;

  const $ = (id) => document.getElementById(id);

  // ---------- полный вид ----------
  function draw(view, key, data, race) {
    view.replaceChildren();
    view.append(headerBlock(key, race.round, race));
    const grid = el("div", "race-grid");
    const scores = ratingsFor(data, weightsFor(false))(race);
    grid.append(resultsCard(data, race, scores), heroesCard(data, race), factsCard(race));
    view.append(grid);

    // Ход гонки: график по кругам, ожидание и факт, зрелищность и разложение места.
    // Разложение — во всю ширину: под ним таблица всех пилотов.
    const progress = el("section", "race-progress-block");
    progress.append(el("h2", "race-section-title", L("Ход гонки", "Race progress")));
    const progressGrid = el("div", "race-grid race-progress-grid");
    const laps = lapsCard(data, race);
    const expected = expectedCard(data, race);
    const spectacle = spectacleCard(key, data, race);
    const waterfall = waterfallCard(data, race);
    for (const card of [laps, expected, spectacle, waterfall]) progressGrid.append(card);
    progress.append(progressGrid);
    view.append(progress);

    const impact = el("section", "race-impact-block");
    impact.append(el("h2", "race-section-title", L("Влияние гонки", "Race impact")));
    const impactGrid = el("div", "race-grid race-impact-grid");
    const odds = oddsImpactCard(key, data, race);
    for (const card of [ratingImpactCard(data, race, seasonPath(key)), champImpactCard(data, race),
      f15ImpactCard(key, race), odds]) {
      if (card) impactGrid.append(card);
    }
    impact.append(impactGrid);
    view.append(impact);

    // В конце — свёрнутый блок «Как считается»: что значит каждая часть и чем она проверена.
    view.append(methodCard());

    // Графикам нужен настоящий размер: карточки сначала встают в вид, потом рисуем.
    for (const card of [laps, odds]) if (card && card.init) card.init();
    live.progressSync = () => {
      for (const card of [laps, expected, waterfall]) if (card.sync) card.sync();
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

  // Вид разбора гонки и плитки «Гонки сезона»; их зовёт страница при смене адреса.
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
    // Плитки «Гонки сезона» под рейтингом сезона; key = null — не сезон, блок скрыт
    season(key) {
      const card = $("races-card");
      const list = key && DATA.races ? DATA.races[String(key)] : null;
      if (!key || !list || !list.length) {
        card.hidden = true;
        card.replaceChildren();
        return;
      }
      card.hidden = false;
      card.replaceChildren();
      const head = el("div", "sec-head");
      const title = el("h2", null, L(`Гонки сезона ${key}`, `Races of the ${key} season`));
      title.id = "races-title";
      head.append(title, el("span", "hint", L("Нажмите на этап — откроется разбор гонки.",
        "Click a round to open the race analysis.")));
      card.append(head);

      const grid = el("div", "races-grid");
      for (const row of list) {
        grid.append(raceTile(key, row, () => routes.open(String(key), row[0])));
      }
      card.append(grid);
    },
  });

  F1.race = Object.assign(F1.race || {}, { draw, message });
})(window.F1 = window.F1 || {});
