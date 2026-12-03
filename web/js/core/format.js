/* Форматирование чисел, имён, этапов и цветов, общее для страниц. */
(function (F1) {
  "use strict";

  const { EN, L, LOCALE, MINUS, meta, drivers } = F1.core;

  // ---------- форматирование ----------
  const num = (x, digits) => (EN ? x.toFixed(digits) : x.toFixed(digits).replace(".", ","));
  const signed = (x, digits) => {
    const text = num(Math.abs(x), digits);
    if (Number(Math.abs(x).toFixed(digits)) === 0) return text;
    return (x > 0 ? "+" : MINUS) + text;
  };
  const pct = (x) => {
    if (x == null) return "—";
    const v = 100 * x;
    return `${v > 0 && v < 10 ? num(v, 1) : Math.round(v)}%`;
  };
  const int = (x) => (x == null ? "—" : String(Math.round(x)));
  const dateRu = (iso) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" });
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const name = (id) => (drivers[id] ? drivers[id].name : id);
  const COUNTRIES = {
    American: "США", Argentine: "Аргентина", Argentinian: "Аргентина", Australian: "Австралия",
    Austrian: "Австрия", Belgian: "Бельгия", Brazilian: "Бразилия", British: "Великобритания",
    Canadian: "Канада", Chinese: "Китай", Danish: "Дания", Dutch: "Нидерланды", Finnish: "Финляндия",
    French: "Франция", German: "Германия", Italian: "Италия", Japanese: "Япония", Mexican: "Мексика",
    Monegasque: "Монако", "New Zealander": "Новая Зеландия", Polish: "Польша", Russian: "Россия",
    Spanish: "Испания", Swedish: "Швеция", Swiss: "Швейцария", Thai: "Таиланд",
  };
  const country = (nationality) => (EN ? nationality : COUNTRIES[nationality] || nationality);

  // Этапы и причины сходов по-русски — для списка происшествий в «Аккуратности».
  const GP_RU = {
    "70th Anniversary Grand Prix": "Гран-при 70-летия", "Abu Dhabi Grand Prix": "Абу-Даби",
    "Australian Grand Prix": "Австралия", "Austrian Grand Prix": "Австрия", "Azerbaijan Grand Prix": "Азербайджан",
    "Bahrain Grand Prix": "Бахрейн", "Bahrain Grand Prix in Malaysia": "Бахрейн (в Малайзии)",
    "Barcelona Grand Prix": "Барселона", "Belgian Grand Prix": "Бельгия", "Brazilian Grand Prix": "Бразилия",
    "British Grand Prix": "Великобритания", "Canadian Grand Prix": "Канада", "Chinese Grand Prix": "Китай",
    "Dutch Grand Prix": "Нидерланды", "Eifel Grand Prix": "Айфель", "Emilia Romagna Grand Prix": "Эмилия-Романья",
    "French Grand Prix": "Франция", "German Grand Prix": "Германия", "Hungarian Grand Prix": "Венгрия",
    "Italian Grand Prix": "Италия", "Japanese Grand Prix": "Япония", "Las Vegas Grand Prix": "Лас-Вегас",
    "Mexican Grand Prix": "Мексика", "Mexico City Grand Prix": "Мехико", "Miami Grand Prix": "Майами",
    "Monaco Grand Prix": "Монако", "Portuguese Grand Prix": "Португалия", "Qatar Grand Prix": "Катар",
    "Russian Grand Prix": "Россия", "Sakhir Grand Prix": "Сахир", "Saudi Arabian Grand Prix": "Саудовская Аравия",
    "Singapore Grand Prix": "Сингапур", "Spanish Grand Prix": "Испания", "Styrian Grand Prix": "Штирия",
    "São Paulo Grand Prix": "Сан-Паулу", "Turkish Grand Prix": "Турция", "Tuscan Grand Prix": "Тоскана",
    "United States Grand Prix": "США", "Korean Grand Prix": "Корея", "Indian Grand Prix": "Индия",
    "European Grand Prix": "Европа", "Malaysian Grand Prix": "Малайзия", "San Marino Grand Prix": "Сан-Марино",
    "Argentine Grand Prix": "Аргентина", "Luxembourg Grand Prix": "Люксембург",
  };
  const CAUSE_RU = {
    Accident: "авария", "Spun off": "разворот", "Accident damage": "повреждения после аварии",
    "Accident on formation lap": "авария на прогревочном круге", Collision: "столкновение",
    "Collision damage": "повреждения после столкновения",
    Engine: "двигатель", Gearbox: "коробка передач", Brakes: "тормоза", Hydraulics: "гидравлика",
    "Power unit": "силовая установка", Suspension: "подвеска", Overheating: "перегрев", "Power loss": "потеря мощности",
    "Oil leak": "утечка масла", Electrical: "электрика", Undertray: "днище", Puncture: "прокол",
    "Water pressure": "давление воды", Wheel: "колесо", Mechanical: "техника", "Fuel system": "топливная система",
    Battery: "батарея", Clutch: "сцепление", "Water leak": "утечка воды", Transmission: "трансмиссия",
    Turbo: "турбина", Turbocharger: "турбина", Exhaust: "выхлоп", "Oil pressure": "давление масла",
    "Fuel pump": "топливный насос", "Fuel leak": "утечка топлива", "Fuel pressure": "давление топлива",
    "Rear wing": "заднее антикрыло", "Front wing": "переднее антикрыло", Vibrations: "вибрации",
    Electronics: "электроника", "Coolant leak": "утечка охлаждающей жидкости", "Wheel nut": "колёсная гайка",
    Handling: "управляемость", Tyre: "шина", Steering: "рулевое управление", Chassis: "шасси",
    Disqualified: "дисквалификация",
  };
  const FIA_FROM = meta.fia_from || 2019;  // с этого года есть решения стюардов о столкновениях

  function gpName(season, round) {
    const en = ((meta.race_names || {})[season] || {})[round];
    if (!en) return L(`${round}-й этап`, `round ${round}`);
    return EN ? en.replace(/ Grand Prix/, " GP") : GP_RU[en] || en.replace(/ Grand Prix$/, "");
  }
  // Коды этапов, как в телетрансляции: короткая подпись клетки в полосе сезона и на графиках.
  const GP_CODE = {
    "70th Anniversary Grand Prix": "70A", "Abu Dhabi Grand Prix": "ABU", "Argentine Grand Prix": "ARG",
    "Australian Grand Prix": "AUS", "Austrian Grand Prix": "AUT", "Azerbaijan Grand Prix": "AZE",
    "Bahrain Grand Prix": "BHR", "Bahrain Grand Prix in Malaysia": "MAL", "Barcelona Grand Prix": "BCN",
    "Belgian Grand Prix": "BEL", "Brazilian Grand Prix": "BRA", "British Grand Prix": "GBR",
    "Canadian Grand Prix": "CAN", "Chinese Grand Prix": "CHN", "Dutch Grand Prix": "NED",
    "Eifel Grand Prix": "EIF", "Emilia Romagna Grand Prix": "EMI", "European Grand Prix": "EUR",
    "French Grand Prix": "FRA", "German Grand Prix": "GER", "Hungarian Grand Prix": "HUN",
    "Indian Grand Prix": "IND", "Italian Grand Prix": "ITA", "Japanese Grand Prix": "JPN",
    "Korean Grand Prix": "KOR", "Las Vegas Grand Prix": "LVG", "Luxembourg Grand Prix": "LUX",
    "Malaysian Grand Prix": "MAS", "Mexican Grand Prix": "MEX", "Mexico City Grand Prix": "MEX",
    "Miami Grand Prix": "MIA", "Monaco Grand Prix": "MON", "Portuguese Grand Prix": "POR",
    "Qatar Grand Prix": "QAT", "Russian Grand Prix": "RUS", "Sakhir Grand Prix": "SKH",
    "San Marino Grand Prix": "SMR", "Saudi Arabian Grand Prix": "SAU", "Singapore Grand Prix": "SGP",
    "Spanish Grand Prix": "ESP", "Styrian Grand Prix": "STY", "São Paulo Grand Prix": "SAO",
    "Turkish Grand Prix": "TUR", "Tuscan Grand Prix": "TUS", "United States Grand Prix": "USA",
  };
  // Короткая подпись этапа: «Этап 20» / «R20» (моноширинная «Э20» читается как «320»).
  const roundTag = (round) => L(`Этап ${round}`, `R${round}`);
  const gpCode = (season, round) => {
    const en = ((meta.race_names || {})[season] || {})[round];
    return GP_CODE[en] || `R${round}`;
  };
  // Код пилота из трёх букв: из данных, а без него — начало фамилии.
  const codeOf = (id) => {
    const d = drivers[id];
    return (d && d.code) || String((d && (d.family || d.name)) || id).slice(0, 3).toUpperCase();
  };
  const dateShort = (iso) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE, { day: "numeric", month: "short" }).replace(".", "");

  // Причина схода: в данных — по-английски (F1DB), на русской версии — перевод.
  const cause = (detail, fallback) => (EN ? String(detail || fallback).toLowerCase()
    : CAUSE_RU[detail] || String(detail || fallback).toLowerCase());
  // Порядковый: «3-е» / «3rd»
  const ord = (n) => {
    if (!EN) return `${n}-е`;
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
  };

  function fmtFeature(unit, v) {
    if (v == null) return "—";
    switch (unit) {
      case "pct": return pct(v);
      case "gap": return `${num(v, 2)}%`;
      case "signedgap": return `${signed(v, 2)}%`;
      case "pos": case "num1": return num(v, 1);
      case "signed1": return signed(v, 1);
      case "sec": return `${signed(v, 2)} ${L("с", "s")}`;
      default: return int(v);
    }
  }

  // Русские формы (1, 2–4, 5+); для английской версии — enOne/enMany (без них — множественное по-русски).
  function plural(n, one, few, many, enOne, enMany) {
    if (EN && enOne) return n === 1 ? enOne : enMany || `${enOne}s`;
    const m10 = n % 10;
    const m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  // Цвет команды для метки у имени. Ключ — идентификатор команды (дефис и подчёркивание равны).
  const TEAM_COLORS = {
    ferrari: "#e8463a", mclaren: "#ff8a1f", mercedes: "#27c2b0", red_bull: "#3d5bd9", williams: "#6cc4f2",
    alpine: "#3a8ee6", aston_martin: "#2e8b57", haas: "#b6babd", sauber: "#5a8fd4", kick_sauber: "#52e252",
    alfa: "#a83a45", alfa_romeo: "#a83a45", audi: "#bfb8ae", cadillac: "#d0d0d0", rb: "#6692ff",
    racing_bulls: "#6692ff", alphatauri: "#5e7fa3", toro_rosso: "#4662c4", minardi: "#c9b037",
    renault: "#f5c518", lotus_f1: "#c8a548", benetton: "#4db87a", force_india: "#f48cb6", racing_point: "#f48cb6",
    jordan: "#f2c200", mf1: "#ff7f3f", spyker_mf1: "#ff7f3f", spyker: "#ff7f3f", bmw_sauber: "#7fa8d9",
    toyota: "#f06a6a", honda: "#c7c7c7", bar: "#d9d9d9", brawn: "#d9f25e", jaguar: "#1f9d55", stewart: "#e0e0e0",
    arrows: "#f2762e", footwork: "#d9534f", prost: "#3b6fd4", ligier: "#4a90d9", tyrrell: "#2f6fb5",
    forti: "#e6c100", super_aguri: "#e25555", lotus_racing: "#2f9e5b", caterham: "#2f9e5b", virgin: "#d9483b",
    marussia: "#d9483b", manor: "#e0503f", hrt: "#a89a7c",
    lotus: "#3f9c57", brabham: "#2f8f7a", cooper: "#2c6e49", brm: "#3b7a57", maserati: "#c0392b", march: "#e0703a",
    matra: "#3f7fd9", vanwall: "#2c6e49", lola: "#5b8dd9", dallara: "#d9483b", surtees: "#4a90d9",
    shadow: "#8a8a8a", osella: "#7fa8d9", fittipaldi: "#e6c100", leyton_house: "#63c7c1",
  };
  const teamColor = (team) => (team && TEAM_COLORS[String(team).replace(/-/g, "_")]) || null;

  // Полупрозрачный тон цвета команды: подложки плиток и блоков; без цвета — нейтральный.
  const tint = (color, alpha) => {
    const n = /^#[0-9a-f]{6}$/i.test(color || "") ? parseInt(color.slice(1), 16) : null;
    return n == null ? `rgba(255,255,255,${alpha / 3})` : `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
  };

  const cssVar = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const FONT = '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
  const palette = () => ({
    stage: cssVar("--stage"), accentSoft: cssVar("--accent-soft"),
    s1: cssVar("--series-1"), s2: cssVar("--series-2"),
    text1: cssVar("--text-1"), text2: cssVar("--text-2"), muted: cssVar("--muted"),
    grid: cssVar("--grid"), axis: cssVar("--axis"), surface: cssVar("--surface"), border: cssVar("--border"),
  });

  // Дождь и типы трасс — справка, в балл не входят (проверка: features/conditions.py).
  const CIRCUIT_RU = {
    monaco: "Монако", "marina-bay": "Сингапур", madring: "Мадрид", baku: "Баку", montreal: "Монреаль",
    miami: "Майами", melbourne: "Мельбурн", "las-vegas": "Лас-Вегас", jeddah: "Джидда", "mexico-city": "Мехико",
    hungaroring: "Хунгароринг", austin: "Остин", sepang: "Сепанг", istanbul: "Стамбул", shanghai: "Шанхай",
    zandvoort: "Зандворт", bahrain: "Бахрейн", nurburgring: "Нюрбургринг", portimao: "Портимао",
    interlagos: "Интерлагос", catalunya: "Барселона", hockenheimring: "Хоккенхайм", "yas-marina": "Яс-Марина",
    sirius: "Сочи", "paul-ricard": "Поль Рикар", suzuka: "Сузука", imola: "Имола", spielberg: "Шпильберг",
    lusail: "Лусаил", "spa-francorchamps": "Спа", silverstone: "Сильверстоун", mugello: "Муджелло", monza: "Монца",
    buddh: "Будда (Индия)", valencia: "Валенсия", yeongam: "Йонам",
    "magny-cours": "Маньи-Кур", indianapolis: "Индианаполис", fuji: "Фудзи",
    "buenos-aires": "Буэнос-Айрес", estoril: "Эшторил", jerez: "Херес",
  };
  const TRACK_RU = EN ? { street: "street", fast: "fast", technical: "technical" }
    : { street: "уличные", fast: "скоростные", technical: "технические" };
  // Трасса по-английски — из идентификатора F1DB: «marina-bay» → «Marina Bay».
  const circuitName = (id) => (EN ? id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")
    : CIRCUIT_RU[id] || id);


  // Шкала яркости из макета — oklch(0,20+0,58·t  0,015+0,15·t  250). Переводим в rgb сами: один цвет
  // и в таблице, и на графе ECharts, и в браузерах без oklch.
  function ramp(t) {
    const k = Math.max(0, Math.min(1, t));
    const light = 0.2 + 0.58 * k;
    const chroma = 0.015 + 0.15 * k;
    const hue = (250 * Math.PI) / 180;
    const a = chroma * Math.cos(hue);
    const b = chroma * Math.sin(hue);
    const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const linear = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    const rgb = linear.map((v) => {
      const c = Math.max(0, Math.min(1, v));
      return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
    });
    return `rgb(${rgb.join(",")})`;
  }

  F1.core = Object.assign(F1.core || {}, {
    num, signed, pct, int, dateRu, esc, name, COUNTRIES, country, GP_RU, CAUSE_RU, FIA_FROM,
    gpName, gpCode, roundTag, codeOf, dateShort, cause, ord, fmtFeature, plural, TEAM_COLORS, teamColor, tint, cssVar,
    FONT, palette, ramp,
    CIRCUIT_RU, TRACK_RU, circuitName,
  });
})(window.F1 = window.F1 || {});
