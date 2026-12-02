/* «Как считается»: что значит каждая часть разбора и чем она проверена; цифры — из meta. */
(function (F1) {
  "use strict";

  const { meta, num, pct, int, plural, L, el } = F1.core;
  const { weightsFor } = F1.engine;
  const { MEDALS, RACE_GROUPS, GROUP_LABEL, SPECTACLE_PARTS, finite, medalChip, medalRule, calibrationTable } = F1.race;

  // ---------- «Как считается» ----------
  // Сворачиваемый блок в конце разбора: что значит каждая часть и чем она проверена.
  // Цифры проверок, пороги медалей и параметры шансов — из meta.race_analysis (их пишет
  // пайплайн), веса групп — текущие веса страницы; вручную в тексте цифр нет.
  function methodSection(title, children) {
    const section = el("div", "race-method-sec");
    section.append(el("h4", "race-subhead race-method-title", title));
    for (const child of children) if (child) section.append(child);
    return section;
  }

  const methodText = (text) => el("p", "race-method-text", text);

  // Группы оценки за гонку и их текущие веса; у нулевой группы так и видно, что в итог она не идёт.
  function groupWeightsLine() {
    const weights = weightsFor(false) || {};
    const parts = RACE_GROUPS.map((id) => {
      const pair = GROUP_LABEL[id] || [id, id];
      const name = L(pair[0], pair[1]);
      const value = Number(weights[id]);
      return Number.isFinite(value) ? `${name} ${int(value)}%` : name;
    });
    return parts.join(" · ");
  }

  // Доля гонок с 2016 года, где выбор болельщиков совпал с нашим героем / попал в тройку.
  function dotdChecks(scores) {
    const parts = [];
    if (finite(scores.dotd_hero)) {
      parts.push(L(`выбор болельщиков совпал с нашим героем в ${pct(scores.dotd_hero)} гонок`,
        `the fans' pick matched our hero in ${pct(scores.dotd_hero)} of races`));
    }
    if (finite(scores.dotd_top3)) {
      parts.push(L(`попал в нашу тройку лучших в ${pct(scores.dotd_top3)} гонок`,
        `it was in our top three in ${pct(scores.dotd_top3)} of races`));
    }
    if (!parts.length) return null;
    return L(`совпадение с голосованием болельщиков — ${parts.join(", ")} ` +
      "(при случайном выборе было бы около 5% и 15%)",
    `agreement with the fans' vote — ${parts.join(", ")} ` +
      "(random choice would give about 5% and 15%)");
  }

  function methodCard() {
    const analysis = (meta && meta.race_analysis) || {};
    const scores = analysis.scores || {};
    const backtest = analysis.backtest || {};
    const card = el("section", "race-card race-method");
    const details = el("details", "race-method-details");
    details.append(el("summary", "race-method-summary", L("Как считается", "How it is calculated")));
    const body = el("div", "race-method-body");
    details.append(body);
    card.append(details);

    // 1. Оценка за гонку.
    const rating = [
      methodText(L(
        "Каждый старт оценивается той же схемой, что рейтинг сезона: признак → z-оценка среди всех " +
        "стартов сезона, затем среднее по группе, нормировка групп, взвешенная сумма и шкала 50 + 15·z. " +
        "Пул — все старты сезона, поэтому 50 — типичный старт сезона, а не типичный пилот; " +
        "«Гонщик дня» в оценку не входит.",
        "Each start is rated with the same scheme as the season rating: a feature → z-score across all " +
        "starts of the season, then the group mean, group normalisation, a weighted sum and the " +
        "50 + 15·z scale. The pool is all starts of the season, so 50 is a typical start of the season, " +
        "not a typical driver; the fans' Driver of the Day does not count.")),
      methodText(L("Группы и веса сейчас: ", "Groups and current weights: ") + groupWeightsLine() + "."),
      methodText(L(
        "Сход не по вине пилота оценивается по части гонки — квалификация, темп до схода и первый круг; " +
        "своя ошибка даёт ноль очков за результат, остальные группы считаются как обычно.",
        "A retirement not caused by the driver is rated on the part of the race — qualifying, pace before " +
        "the stop and the first lap; the driver's own mistake gives zero points for the result while the " +
        "other groups are counted as usual.")),
    ];
    const checks = [];
    if (finite(scores.reliability)) checks.push(L(
      `повторяемость по нечётным и чётным этапам — ${num(scores.reliability, 2)}`,
      `repeatability across odd and even rounds — ${num(scores.reliability, 2)}`));
    if (finite(scores.vs_season)) checks.push(L(
      `связь со средним рейтингом сезона — ${num(scores.vs_season, 2)}`,
      `correlation with the average season rating — ${num(scores.vs_season, 2)}`));
    const dotd = dotdChecks(scores);
    if (dotd) checks.push(dotd);
    if (checks.length) rating.push(methodText(L("Проверки: ", "Checks: ") + checks.join("; ") + "."));
    body.append(methodSection(L("Оценка за гонку", "Race rating"), rating));

    // 2. Ожидание места: та же модель, что рисует карточку «Ожидание и факт», и её проверка.
    const exp = analysis.expectation || {};
    const err = exp.error || {};
    const years = Array.isArray(exp.seasons) && exp.seasons.length === 2
      ? `${exp.seasons[0]}–${exp.seasons[1]}` : null;
    const parts = [];
    if (finite(err.finish)) parts.push(L(`средняя ошибка — ${num(err.finish, 2)} позиции`,
      `the average error is ${num(err.finish, 2)} places`));
    const rivals = [];
    if (finite(err.grid)) rivals.push(L(`${num(err.grid, 2)} у «финиш = старт»`,
      `${num(err.grid, 2)} for “finish = grid”`));
    if (finite(err.exp_pos)) rivals.push(L(`${num(err.exp_pos, 2)} у прежней оценки по уровню машины`,
      `${num(err.exp_pos, 2)} for the old car-level estimate`));
    if (rivals.length) parts.push(L(`против ${rivals.join(" и ")}`, `against ${rivals.join(" and ")}`));
    const model = exp.model || {};
    const formula = finite(model.intercept) ? L(
      `Последняя модель (${model.season}): финиш ≈ ${num(model.intercept, 2)} + ` +
      `${num(model.car_rank, 2)}·место машины + ${num(model.grid, 2)}·старт.`,
      `The latest model (${model.season}): finish ≈ ${num(model.intercept, 2)} + ` +
      `${num(model.car_rank, 2)}·car place + ${num(model.grid, 2)}·grid.`) : null;
    body.append(methodSection(L("Ожидание места", "Finishing expectation"), [
      methodText(L(
        "Ожидание на карточке «Ожидание и факт» — линейная модель по финишировавшим гонкам соседних " +
        "сезонов (±2 года, сам сезон в обучение не входит): место машины по уровню (темп этого и " +
        "соседних этапов с поправкой на пилотов) среди всех машин этапа, 1 — самая быстрая, напарники " +
        "делят одно место; и место на старте (старт с пит-лейна — последнее). У машины без данных " +
        "о темпе ожидания нет. " +
        `Проверка на сезонах ${years || "1996–2026"}${finite(exp.rows) ? ` (${int(exp.rows)} строк)` : ""}: ` +
        `${parts.join(", ")}.`,
        "The expectation on the “Expectation and result” card is a linear model over finishers in " +
        "neighbouring seasons (±2 years, the season itself is not used for training): the car's place " +
        "by level (pace of this and neighbouring rounds adjusted for the drivers) among all cars of the " +
        "round, 1 is the fastest and teammates share a place; and the grid slot (a pit-lane start counts " +
        "as last). A car without pace data has no expectation. " +
        `Check on seasons ${years || "1996–2026"}` +
        `${finite(exp.rows) ? ` (${int(exp.rows)} rows)` : ""}: ${parts.join(", ")}.`)),
      formula ? methodText(formula) : null,
    ].filter(Boolean)));

    // 3. Герой, разочарование, недооценённое.
    const heroRules = el("ul", "race-method-list");
    for (const text of [
      L("Герой гонки — лучший по выступлению относительно машины (среднее оценок групп «Сверх уровня " +
        "машины» и «Против напарника») среди проехавших гонку; при равенстве — выше балл.",
        "Hero of the race — the best drive relative to the car (the mean of the “Above the car” and " +
        "“Vs teammate” groups) among those who finished the race; a tie goes to the higher score."),
      L("Главное разочарование — худший по очкам сверх ожиданий машины (ниже нуля) среди проехавших " +
        "гонку или сошедших по своей ошибке, кто проиграл напарнику или ехал без дуэли.",
        "Biggest disappointment — the worst points above the car's expectation (below zero) among those " +
        "who finished or retired through their own error, who lost to their teammate or had no duel."),
      L("Недооценённое выступление — лучший по тому же выступлению относительно машины из тройки, " +
        "кто не на подиуме, не герой гонки и не сошёл не по своей вине.",
        "Underrated drive — the best of the top three relative to the car who was not on the podium, " +
        "is not the hero and did not retire through no fault of their own."),
    ]) heroRules.append(el("li", null, text));
    body.append(methodSection(L("Герой, разочарование, недооценённое",
      "Hero, disappointment, underrated"), [heroRules]));

    // 4. Зрелищность.
    const closeGap = finite(analysis.close_gap_s) ? num(analysis.close_gap_s, 1) : null;
    const features = SPECTACLE_PARTS.map(([id, label]) => (id === "close_share" && closeGap
      ? L(`борьба в пределах ${closeGap} с`, `racing within ${closeGap} s`)
      : L(label[0], label[1]).toLowerCase())).join(", ");
    body.append(methodSection(L("Зрелищность", "Spectacle"), [methodText(L(
      `Описательный индекс по восьми фактам: ${features}. Каждый факт — перцентиль гонки среди гонок ` +
      "сезонов ±2 года; у отрыва на финише направление обратное (меньше — зрелищнее). Веса равные, " +
      "рейтинги болельщиков не используются: индекс говорит о насыщенности фактов, а не о том, " +
      "понравилась ли гонка.",
      `A descriptive index over eight facts: ${features}. Each fact is the race's percentile among the ` +
      "races of the seasons ±2 years away; the winner's margin is reversed (smaller is more spectacular). " +
      "Weights are equal and fans' ratings are not used: the index measures how eventful the facts were, " +
      "not whether the race was enjoyed."))]));

    // 5. Медали — правила и пороги те же, что в карточке оценки гонки (medalRule).
    const medalList = el("div", "race-medal-list");
    for (const id of Object.keys(MEDALS)) {
      const chip = medalChip(id, "race-medal");
      if (!chip) continue;
      const line = el("div", "race-medal-rule");
      line.append(chip, el("span", null, medalRule(id)));
      medalList.append(line);
    }
    body.append(methodSection(L("Медали", "Medals"), [
      methodText(L("Медаль отмечает отдельный факт, правило одно для всех; от индекса зрелищности " +
        "зависит только медаль зрелищности. Пороги — из того же расчёта, что и сами медали.",
        "A medal marks a separate fact and the rule is the same for everyone; only the spectacle " +
        "medal depends on the spectacle index. The thresholds come from the same calculation as the " +
        "medals themselves.")),
      medalList,
    ]));

    // 6. Шансы на титул и значимость.
    const sims = finite(analysis.sims) ? int(analysis.sims) : null;
    const k0 = finite(analysis.k0) ? int(analysis.k0) : null;
    const k0Teams = finite(analysis.k0_teams) ? int(analysis.k0_teams) : null;
    const noise = finite(analysis.noise) ? num(analysis.noise, 0) : null;
    const odds = [methodText(sims && k0
      ? L(`Остаток сезона разыгрывается ${sims} раз копиями уже прошедших уикендов этого сезона: очки ` +
        "копируются вместе с соотношениями сил. Нескольких гонок мало, чтобы знать силу пилотов точно, " +
        "поэтому в каждом розыгрыше «типичные» уикенды выбираются заново со случайными весами, а к очкам " +
        `за остаток сезона добавляется шум (около ${noise} очков на уикенд). С вероятностью ` +
        `k0 / (k + k0) очки копии переставляются случайно между стартовавшими — сжатие к равным шансам ` +
        `(k0 = ${k0}, в начале сезона сильнее; k — число сыгранных этапов). Кто математически не может ` +
        "догнать лидера, в расчёт не идёт. Кубок конструкторов считается проще: сжатие " +
        `k0 = ${k0Teams}, без шума. Значимость этапа — половина суммы изменений шансов всех ` +
        "участников, то есть какая доля шансов сменила владельца.",
        `The rest of the season is played out ${sims} times with copies of the weekends already held ` +
        "this season: points are copied together with the balance of power. A few races are too few to " +
        "know drivers' strength exactly, so each run picks the “typical” weekends anew with random " +
        `weights, and noise is added to the points over the rest of the season (about ${noise} points ` +
        "per weekend). With probability k0 / (k + k0) the copied points are shuffled randomly among the " +
        `starters — a shrink towards equal chances (k0 = ${k0}, stronger at the start of the season; k is ` +
        "the number of rounds played). Whoever cannot mathematically catch the leader is left out. The " +
        `constructors' title is simpler: a shrink of k0 = ${k0Teams} without noise. The significance of a ` +
        "round is half the sum of all participants' chance changes, i.e. what share of the chances " +
        "changed hands.")
      : L("Остаток сезона разыгрывается копиями уже прошедших уикендов с сжатием к равным шансам; " +
        "значимость этапа — половина суммы изменений шансов всех участников.",
        "The rest of the season is played out with copies of the weekends already held and a shrink " +
        "towards equal chances; a round's significance is half the sum of all participants' chance changes."))];
    const backtestChecks = [];
    if (finite(backtest.model) && finite(backtest.rule)) backtestChecks.push(L(
      `оценка Брайера модели — ${num(backtest.model, 2)} против ${num(backtest.rule, 2)} ` +
      "у правила «лидер станет чемпионом» (меньше — лучше)",
      `the model's Brier score — ${num(backtest.model, 2)} vs ${num(backtest.rule, 2)} for the ` +
      "“leader becomes champion” rule (lower is better)"));
    if (finite(backtest.cal_error)) backtestChecks.push(L(
      `средняя ошибка калибровки — ${num(backtest.cal_error, 1)} п.п.`,
      `mean calibration error — ${num(backtest.cal_error, 1)} pp.`));
    if (backtestChecks.length) {
      odds.push(methodText(L("Проверки на завершённых сезонах", "Checks on completed seasons") +
        (finite(backtest.n) ? L(` (прогнозов: ${int(backtest.n)})`, ` (predictions: ${int(backtest.n)})`) : "") +
        ": " + backtestChecks.join("; ") + "."));
    }
    const calibration = calibrationTable();
    if (calibration) {
      odds.push(methodText(L("Калибровка по корзинам шансов: прогноз — средний шанс модели, " +
        "факт — как часто он сбылся.",
        "Calibration by chance bin: predicted is the model's mean chance, actual is how often it came true.")));
      odds.push(calibration);
    }
    body.append(methodSection(L("Шансы на титул и значимость", "Title chances and significance"), odds));

    // 7. Шансы на победу по кругам: что в модели и чем проверена (цифры — meta.race_analysis.win).
    const win = analysis.win || {};
    const overall = win.overall || {};
    if (overall.model && overall.gaps) {
      const years = Array.isArray(win.seasons) ? `${win.seasons[0]}–${win.seasons[1]}` : "";
      const points = (win.checks || []).filter((item) => item.model && item.leader);
      const guess = points.map((item) => `${pct(item.share)}: ${pct(item.model.accuracy)} ` +
        `(${L("лидер", "leader")} ${pct(item.leader.accuracy)})`).join(", ");
      body.append(methodSection(L("Шансы на победу по кругам", "Win chances by lap"), [
        methodText(L(
          "После каждого круга шанс победить — условная логит-модель внутри гонки: места, отрывы, темп " +
          "последних кругов, пит-стопы и возраст шин, потерянные места, уровень машины по прошлым этапам " +
          "сезона, старт и квалификация. Коэффициенты плавно меняются по дистанции. Признак круга " +
          "считается только по кругам до него: ни нейтрализация, ни уровень машины не видят будущего. " +
          "Для сезона модель обучена на соседних сезонах без него самого.",
          "After each lap the chance of winning comes from a conditional logit within the race: positions, " +
          "gaps, recent pace, pit stops and tyre age, positions lost, car level over past rounds of the " +
          "season, grid and qualifying. The coefficients change smoothly along the distance. A lap's " +
          "features use only the laps up to it: neither neutralisation nor car level sees the future. " +
          "For a season the model is trained on neighbouring seasons without the season itself.")),
        methodText(L(
          `Проверка строго вперёд по времени (сезоны ${years}, ${int(win.races)} ` +
          `${plural(win.races, "гонка", "гонки", "гонок", "race", "races")}, обучение только ` +
          `на прошлых сезонах): Брайер ${num(overall.model.brier, 3)} против ` +
          `${num(overall.gaps.brier, 3)} у модели «место и отрывы» и ${num(overall.position.brier, 3)} ` +
          `у модели по месту; потери ${num(overall.model.ll, 3)} против ${num(overall.gaps.ll, 3)}; ` +
          `средняя ошибка калибровки ${num(win.cal_error, 1)} п.п. Угадан победитель по доле дистанции: ${guess}.`,
          `Checked strictly forward in time (seasons ${years}, ${int(win.races)} races, trained on past ` +
          `seasons only): Brier ${num(overall.model.brier, 3)} vs ${num(overall.gaps.brier, 3)} for a ` +
          `position-and-gaps model and ${num(overall.position.brier, 3)} for a position model; log loss ` +
          `${num(overall.model.ll, 3)} vs ${num(overall.gaps.ll, 3)}; mean calibration error ` +
          `${num(win.cal_error, 1)} pp. Winner guessed by share of the distance: ${guess}.`)),
      ]));
    }

    // 8. Данные. Год начала окна — из meta.period (с него есть круги RaceData), решения стюардов —
    // из meta.fia_from; год начала голосования «Гонщик дня» отдельным полем в meta не хранится.
    const firstSeason = meta && meta.period ? int(meta.period[0]) : "1996";
    const fiaFrom = meta && meta.fia_from != null ? int(meta.fia_from) : "2019";
    body.append(methodSection(L("Данные", "Data"), [methodText(L(
      `Круги и пит-стопы — RaceData с ${firstSeason} года; решения стюардов — с ${fiaFrom}; голосование ` +
      "«Гонщик дня» — с 2016 года. Данных о шинах нет, поэтому стратегия видна только по пит-стопам.",
      `Laps and pit stops come from RaceData since ${firstSeason}; stewards' decisions since ${fiaFrom}; ` +
      "the Driver of the Day vote since 2016. There is no tyre data, so strategy is visible only through " +
      "pit stops."))]));
    return card;
  }

  F1.race = Object.assign(F1.race || {}, {
    methodSection, methodText, groupWeightsLine, dotdChecks, methodCard,
  });
})(window.F1 = window.F1 || {});
