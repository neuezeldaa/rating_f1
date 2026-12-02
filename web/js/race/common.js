/* Общее разбора гонки: загрузка файла сезона, состояние вида (графики, выделенный
 * пилот, пересборка карточек), переходы между видами страницы и помощники, которыми
 * пользуются карточки. */
(function (F1) {
  "use strict";

  const { drivers, meta, num, int, ord, name, gpName, dateRu, teamColor, MINUS, L, el } = F1.core;
  const { F15 } = F1.engine;

  // Загрузка файлов сезонов: идущие (сезон → ждущие колбэки) и неудавшиеся.
  const loading = new Map();
  const failed = new Set();
  // Графики ECharts этого вида: освобождаем при смене гонки и при закрытии вида.
  const charts = [];
  // График шансов на титул в открытой карточке (его пересобирает переключатель «пилоты / команды»).
  // Пересборка карточек «ход гонки» при смене выделенного пилота в таблице итогов.
  const live = { oddsChart: null, openDriver: null, progressSync: null };
  // Переходы (открыть гонку, вернуться к сезону, записать выделенного пилота) ставит страница
  // через setRoutes: адрес на race.html и на старой index.html собирается по-разному.
  const routes = { open() {}, close() {}, write() {} };

  function setRoutes(next) {
    Object.assign(routes, next);
  }

  // Медали гонки: короткая подпись на плашке и подсказка, за что медаль (правила — race_analysis).
  const MEDALS = {
    title: { short: ["Титул", "Title"], title: ["Решился титул", "The drivers' title was decided"] },
    cup: { short: ["Кубок", "Cup"], title: ["Решился Кубок", "The constructors' title was decided"] },
    spectacle: { short: ["Зрелище", "Spectacle"], title: ["Зрелищная", "A spectacular race"] },
    turning: { short: ["Перелом", "Turning point"], title: ["Перелом в чемпионате", "The title fight turned here"] },
    photo: { short: ["Фотофиниш", "Photo finish"], title: ["Финиш в пределах секунды", "A finish within a second"] },
    rain: { short: ["Дождь", "Rain"], title: ["Дождь", "Rain"] },
    charge: { short: ["Прорыв", "Charge"], title: ["Победа из глубины", "A win from deep on the grid"] },
    maiden: { short: ["Первая победа", "First win"], title: ["Первая победа", "A first career win"] },
  };

  // Категория схода по-английски (F1DB) — запасной вариант, если конкретной причины нет.
  const CATEGORY = {
    driver_error: ["своя ошибка", "driver error"],
    mechanical: ["поломка", "mechanical"],
    victim: ["не по своей вине", "not their fault"],
    unclear: ["неясно", "unclear"],
    disqualified: ["дисквалификация", "disqualified"],
    finished: ["финиш", "finished"],
  };

  // Отставание больше этого не рисуем: хвост пелотона растянул бы шкалу и спрятал борьбу впереди.
  const GAP_CLIP_S = 90;
  // Группы оценки за гонку — те же, что RACE_GROUPS в race_analysis: рейтинг сезона без «Гонщика дня».
  // Названия по-английски дублируют GROUP_EN в F1.core: в данных meta.groups они только по-русски.
  const RACE_GROUPS = ["results", "above_car", "quali", "pace", "racecraft", "clean", "teammate"];
  const GROUP_LABEL = {
    results: ["Результаты", "Results"],
    above_car: ["Сверх уровня машины", "Above the car"],
    quali: ["Квалификация", "Qualifying"],
    pace: ["Темп в гонке", "Race pace"],
    racecraft: ["Борьба", "Racecraft"],
    clean: ["Аккуратность", "Clean driving"],
    teammate: ["Против напарника", "Vs teammate"],
  };
  // Признаки зрелищности — те же, что SPECTACLE_FEATURES в race_analysis, в том же порядке.
  const SPECTACLE_PARTS = [
    ["overtakes", ["Обгоны", "Overtakes"]],
    ["close_share", ["Борьба в пределах секунды", "Racing within a second"]],
    ["lead_fight_share", ["Борьба за лидерство", "Fighting for the lead"]],
    ["lead_changes_track", ["Смены лидера на трассе", "Lead changes on track"]],
    ["gap12_s", ["Отрыв на финише", "Winner's margin"]],
    ["shuffle", ["Перетасовка решётки", "Grid shuffle"]],
    ["events", ["События: нейтрализации и инциденты", "Events: neutralisations and incidents"]],
    ["wet", ["Дождь", "Rain"]],
  ];
  // Разложение места (race_analysis.position_waterfall), порядок столбцов waterfall.
  // Плюс — места отыграны, минус — потеряны.
  const WF_PARTS = [
    ["lap1", ["Первый круг", "First lap"], ["Отыграно или потеряно на старте и первом круге",
      "Places won or lost at the start and on lap 1"]],
    ["passes", ["Обгоны на трассе", "Passes on track"], ["Обгоны сделаны минус обгоны соперников",
      "Passes made minus passes conceded"]],
    ["own_pits", ["Свои пит-стопы", "Own pit stops"], ["Потери и отыгрыш, пока пилот был в боксах",
      "Places lost or won while in the pits"]],
    ["retirements", ["Сходы впереди", "Retirements ahead"], ["Кто-то из ехавших впереди сошёл",
      "Cars ahead retired"]],
    ["other", ["Прочее", "Other"], ["Чужие пит-стопы и нейтрализации", "Others' pit stops and neutralisations"]],
    ["penalties", ["Штрафы после финиша", "Post-race penalties"], ["Перевод позиции после финиша",
      "Places moved after the finish"]],
  ];

  const family = (id) => (drivers[id] && drivers[id].family) || name(id);
  const cause = (detail, fallback) => F1.core.cause(detail, fallback);
  const placeText = (pos) => (pos == null ? L("сход", "retired") : L(`${int(pos)}-е место`, ord(pos)));
  // Очки бывают половинными (общие машины, половинный зачёт) — целые выводим без дробной части.
  const pointsText = (value) => (Number.isInteger(value) ? int(value) : num(value, 1));
  // Прибавка за этап: знак, а дробная часть — только у половинных очков.
  const pointsSigned = (value) => {
    if (value == null || !Number.isFinite(value)) return "—";
    if (value === 0) return "0";
    return (value > 0 ? "+" : MINUS) + pointsText(Math.abs(value));
  };
  const finite = (value) => value != null && Number.isFinite(value);
  const teamName = (team) => (F15 && F15.names && F15.names[team]) || team;

  function releaseCharts() {
    for (const chart of charts) chart.dispose();
    charts.length = 0;
    live.oddsChart = null;
  }

  function dropChart(chart) {
    if (!chart) return;
    const at = charts.indexOf(chart);
    if (at >= 0) charts.splice(at, 1);
    chart.dispose();
    if (chart === live.oddsChart) live.oddsChart = null;
  }

  // Цвета линий «шансов»: команды — своим цветом (как метка у имени), остальные — из серии.
  // Дефисы и подчёркивания в идентификаторах команд считаются одним и тем же (F1.core.teamColor).
  function seriesPalette() {
    const style = getComputedStyle(document.documentElement);
    return ["--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6",
      "--series-7", "--series-8"].map((name) => style.getPropertyValue(name).trim()).filter(Boolean);
  }

  // Метка с цветом команды перед именем — как в таблице итогов.
  function nameWithStripe(text, team, className) {
    const box = el("div", `race-drv${className ? ` ${className}` : ""}`);
    const stripe = el("span", "stripe");
    const color = teamColor(team);
    if (color) stripe.style.background = color;
    box.append(stripe, el("span", "race-name", text));
    return box;
  }

  // Ссылка «← Сезон <год>»: возвращает к рейтингу сезона через routes.close страницы.
  function backLink(key) {
    const link = el("a", "race-back", L(`← Сезон ${key}`, `← Season ${key}`));
    link.href = `#${key}`;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      routes.close();
    });
    return link;
  }

  function medalChip(id, className) {
    const def = MEDALS[id];
    if (!def) return null;
    const chip = el("span", className, L(def.short[0], def.short[1]));
    chip.title = L(def.title[0], def.title[1]);
    return chip;
  }

  // Инициалы для кружка без фото: «Max Verstappen» → «MV».
  const initials = (who) => String(who || "").split(/\s+/).filter(Boolean).slice(0, 2)
    .map((word) => word[0].toUpperCase()).join("") || "?";

  // Кружок подиума: фото пилота с серверов Викисклада или инициалы, если фото нет или оно
  // не загрузилось. Победитель крупнее; подсказка — имя, автор и лицензия (их требует CC BY-SA).
  function podiumPhoto(row, place) {
    const [, winner, , , , podium] = row;
    const id = (podium && podium[place]) || (place === 0 ? winner : null);
    const who = id ? name(id) : "";
    const box = el("span", `races-ph p${place + 1}`);
    if (!id) {
      box.classList.add("empty");
      box.title = L("нет данных", "no data");
      box.append(el("span", "races-ph-initials", "—"));
      return box;
    }
    box.title = who;
    const photo = drivers[id] && drivers[id].photo;
    if (photo && photo.src) {
      const img = el("img", "races-ph-img");
      img.src = photo.src;
      img.alt = L(`${who}, фото`, `${who}, photo`);
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      const parts = [who];
      if (photo.author) parts.push(L(`автор: ${photo.author}`, `author: ${photo.author}`));
      if (photo.license) parts.push(photo.license);
      img.title = parts.join(" · ");
      img.addEventListener("error", () => {
        img.remove();
        box.append(el("span", "races-ph-initials", initials(who)));
      });
      box.append(img);
    } else {
      box.append(el("span", "races-ph-initials", initials(who)));
    }
    return box;
  }

  // Строка гонки: номер (место в рейтинге гонок или этап), подиум, название и дата, победитель,
  // «2. … · 3. …», оценка с полосой и медали. Нажатие — onOpen(). Нужна и «Гонкам сезона» на
  // race.html, и «Последним гонкам» главной.
  function raceRow(key, row, number, onOpen) {
    const [round, winner, spectacle, , medals, podium, date] = row;
    const race = el("button", "races-row");
    race.type = "button";
    race.addEventListener("click", () => onOpen());
    race.append(el("span", "races-place", number == null ? "—" : int(number)));

    const crew = el("div", "races-podium");
    for (let place = 0; place < 3; place += 1) crew.append(podiumPhoto(row, place));
    race.append(crew);

    const main = el("div", "races-main");
    const title = el("div", "races-title");
    title.append(el("span", "races-gp", gpName(key, round)));
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      title.append(el("span", "races-date", dateRu(date)));
    }
    main.append(title);
    const winnerName = winner ? name(winner) : L("победитель неизвестен", "winner unknown");
    main.append(el("span", "races-winner", winnerName));
    const others = [1, 2].map((place) => {
      const id = (podium && podium[place]) || null;
      return id ? `${place + 1}. ${name(id)}` : null;
    }).filter(Boolean);
    if (others.length) main.append(el("span", "races-rest", others.join(" · ")));
    race.append(main);

    const spec = el("div", "races-spec");
    spec.title = spectacle == null ? L("Зрелищность: нет данных", "Spectacle: no data")
      : L(`Зрелищность: ${num(spectacle, 1)} из 100`, `Spectacle: ${num(spectacle, 1)} of 100`);
    spec.append(el("span", "races-spec-val", spectacle == null ? "—" : num(spectacle, 1)));
    const bar = el("div", "races-bar");
    const fill = el("span");
    fill.style.width = `${spectacle == null ? 0 : Math.max(0, Math.min(100, spectacle))}%`;
    bar.append(fill);
    spec.append(bar);
    race.append(spec);

    const chips = el("div", "races-medals");
    for (const id of medals || []) {
      const chip = medalChip(id, "races-medal");
      if (chip) chips.append(chip);
    }
    race.append(chips);

    race.setAttribute("aria-label", L(`Разбор гонки: этап ${round}, ${gpName(key, round)}, ` +
      `победитель ${winnerName}`, `Race analysis: round ${round}, ${gpName(key, round)}, ` +
      `winner ${winnerName}`));
    return race;
  }

  // Подпись под списком гонок: откуда фото и где искать автора и лицензию.
  function photoNote() {
    return el("p", "races-photo-note", L(
      "Фото — Викисклад; автор и лицензия — в подсказке у фото.",
      "Photos — Wikimedia Commons; the author and licence are in each photo's tooltip."));
  }

  // ---------- загрузка файла сезона ----------
  function loadSeason(key, done) {
    if (window.F1_RACES && window.F1_RACES[key]) {
      done(true);
      return;
    }
    if (failed.has(key)) {
      done(false);
      return;
    }
    if (loading.has(key)) {
      loading.get(key).push(done);
      return;
    }
    loading.set(key, [done]);
    const version = (meta && meta.generated_at) || "";
    const script = document.createElement("script");
    // ?v= — тот же номер, что у частей данных: после пересчёта браузер не возьмёт старый файл из кэша.
    script.src = `data/races/${encodeURIComponent(key)}.js${version ? `?v=${encodeURIComponent(version)}` : ""}`;
    const finish = (ok) => {
      const callbacks = loading.get(key) || [];
      loading.delete(key);
      if (!ok || !(window.F1_RACES && window.F1_RACES[key])) failed.add(key);
      for (const callback of callbacks) callback(ok && Boolean(window.F1_RACES && window.F1_RACES[key]));
    };
    script.addEventListener("load", () => finish(true));
    script.addEventListener("error", () => finish(false));
    document.head.append(script);
  }

  F1.race = Object.assign(F1.race || {}, {
    loading, failed, charts, live, MEDALS, CATEGORY, GAP_CLIP_S, RACE_GROUPS, GROUP_LABEL, SPECTACLE_PARTS,
    WF_PARTS, family, cause, placeText, pointsText, pointsSigned, finite, teamName, releaseCharts, dropChart,
    seriesPalette, nameWithStripe, backLink, medalChip, raceRow, photoNote, loadSeason, routes, setRoutes,
  });
})(window.F1 = window.F1 || {});
