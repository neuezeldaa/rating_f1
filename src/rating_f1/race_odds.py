"""Шансы на победу по ходу гонки: по состоянию на конец каждого круга.

Зачем модуль. Разбор гонки показывает, что происходило, но не показывает, когда исход стал ясен:
кто выигрывает на 20-м круге и насколько это надёжно. Модель переводит состояние гонки — места,
отрывы, темп, пит-стопы и возраст шин, уровень машины, старт — в вероятность победы каждого
пилота после каждого круга. В рейтинг пилотов это не идёт: здесь измеряется ход одной гонки.

Как устроено. В каждой точке (гонка, круг) вероятности — условная логит-модель внутри гонки:
p_i ∝ exp(w · x_i) по пилотам, закончившим этот круг. Коэффициенты плавно меняются по дистанции:
в точках 0, 25, 50, 75 и 100% дистанции они свои, между точками — линейно, иначе прогноз менялся бы
скачком. Коэффициенты и масштабы — по данным, без подстановок под конкретных пилотов. Для показа
сезон обучается на соседних сезонах (WINDOW) без самого себя: модель не подсматривает гонку, которую
объясняет. Для проверки — строго вперёд по времени (backtest): модель сезона Y видит только прошлые сезоны.

Без взгляда вперёд. Признак на круге L считается только по кругам до L включительно: нейтрализация —
по медиане прошлых кругов, а не всей гонки (в features/laps.mark_laps эталон берётся по всей гонке,
поэтому его пометки здесь не используются); уровень машины — по прошлым этапам; доля дистанции —
по плановому числу кругов, а не по тому, сколько проехали. Что модель не подсматривает, проверяет тест:
гонка, обрезанная после круга L, даёт на круге L те же признаки.

Чем проверено. Строго вперёд по времени (backtest): модель для сезона Y обучена на прошлых сезонах.
Сравнивается с правилами «лидер выиграет», «место», «место и отрывы» — логарифмические потери,
Брайер, доля угаданных победителей и калибровка. Прогноз на сайт попадает, только если проверка
пройдена (checks.py).
"""
from __future__ import annotations

import base64

import numpy as np
import pandas as pd
from scipy import linalg

from .features.laps import MIN_CLEAN_FIELD, NEUTRAL_FACTOR, OUTLIER_FACTOR
from .race_analysis import lap_times
from .validate import LINEAGE

KEY = ["season", "round"]
DRIVER = KEY + ["driver_id"]
LAP = KEY + ["lap"]
# Нейтрализация на круге L сравнивается с медианой медиан прошлых кругов; меньше пяти прошлых
# кругов — сравнивать не с чем, круг считается обычным.
CAUSAL_MIN_LAPS = 5
# Темп пилота — медиана последних восьми чистых кругов (примерно половина отрезка между стопами)
# и всей гонки до этого круга.
PACE_LAPS = 8
PACE_MIN = 3
# Уровень машины — средний темп её пилотов на прошлых этапах этого сезона: окно в четыре этапа,
# в начале сезона — последние этапы прошлого сезона той же команды (с учётом преемников).
CAR_ROUNDS = 4
# Точки дистанции, на которых коэффициенты свои (между ними — линейно). Число точек не подбиралось.
KNOTS = np.array([0.0, 0.25, 0.5, 0.75, 1.0])
# Сколько прошлых сезонов видит модель в проверке вперёд по времени. Перебор на чётных сезонах
# 2006–2026 (потери, меньше — лучше): 4 сезона — 0,767–0,792, 8 — 0,764–0,777, 12 — 0,756–0,769,
# 20 — 0,751, 30 (все прошлые) — 0,752–0,764: больше данных лучше, а эпохи различаются мало.
BACKTEST_BACK = 20
# Сезоны показа: ±WINDOW вокруг сезона без него самого. Прикидка на всех сезонах (с обучением на
# соседях, потери): ±6 — 0,741, ±10 — 0,737, ±15 и ±20 — 0,736–0,737, ±30 — 0,739; ±10 дешевле.
WINDOW = 10
# Сжатие коэффициентов к нулю и сглаживание соседних точек дистанции. Тот же перебор (окно 20):
# ridge 1–10 и smooth 2–50 дают 0,751–0,753, на нечётных сезонах 2005–2025 — 0,655–0,658, поэтому
# взято среднее: (5, 20).
RIDGE = 5.0
SMOOTH = 20.0
# Сжатие к нулю делает модель осторожной: фаворитов с прогнозом 0,6–0,8 она недооценивала на 6–8 п.п.
# Полезность умножается на SHARPEN. Выбор на прогнозах прошлых сезонов (для каждого сезона — по
# предыдущим) выходит 1,05–1,20; общий минимум потерь — при 1,1–1,2 (0,707 против 0,714 без шкалы),
# калибровка по корзинам — в пределах 3 п.п. вместо 6–8.
SHARPEN = 1.15
# Для обучения из каждой гонки берётся не больше этого числа кругов, равномерно по дистанции:
# соседние круги почти одинаковы и новой информации не добавляют.
TRAIN_LAPS = 15
# Точки гонки, на которых меряется точность.
CHECKS = (0.10, 0.25, 0.50, 0.75, 0.90)
# Наборы признаков: правила, с которыми сравнивается модель, и полная модель.
POSITION = ["lp", "p1", "p2", "p3"]
GAPS = POSITION + ["gl", "ga", "lead12"]
FULL = GAPS + ["pace8", "paceall", "st_rel", "age_rel", "lost", "car_prior", "lg", "quali"]


def scheduled_laps(archive) -> pd.DataFrame:
    """Плановое число кругов по F1DB: season, round, scheduled.

    Плановое число есть в архиве только у сокращённых гонок; у остальных оно равно проехавшему.
    """
    from .config import FIRST_SEASON
    from .ingest import f1db

    races = f1db.read_table(archive, "races", FIRST_SEASON)
    return pd.DataFrame({"season": races["year"].astype(int), "round": races["round"].astype(int),
                         "scheduled": races["scheduledLaps"].astype(float)})


def _causal_marks(laps: pd.DataFrame, pits: pd.DataFrame) -> pd.DataFrame:
    """Круги с пометками нейтрализации, боксов и чистого круга — только по прошлым кругам.

    Отличие от features/laps.mark_laps: эталон для нейтрализации — медиана медиан прошлых кругов,
    а не всей гонки, поэтому пометка круга L не меняется, когда гонка закончится.
    """
    m = laps[DRIVER + ["lap", "position", "lap_ms"]].copy()
    med = (m[m["lap"] >= 2].groupby(LAP)["lap_ms"].median().rename("field_med").reset_index()
           .sort_values(LAP))
    ref = med.groupby(KEY)["field_med"].transform(
        lambda s: s.shift(1).expanding(min_periods=CAUSAL_MIN_LAPS).median())
    med["neutral"] = med["field_med"] > NEUTRAL_FACTOR * ref
    m = m.merge(med[LAP + ["neutral"]], on=LAP, how="left")

    stops = pits[DRIVER + ["lap"]].drop_duplicates()
    m = m.merge(stops.assign(pit_in=True), on=DRIVER + ["lap"], how="left")
    m = m.merge(stops.assign(lap=stops["lap"] + 1, pit_out=True), on=DRIVER + ["lap"], how="left")
    for col in ("neutral", "pit_in", "pit_out"):
        m[col] = m[col].astype("boolean").fillna(False).astype(bool)
    m["clean"] = (m["lap"] >= 2) & ~m["neutral"] & ~m["pit_in"] & ~m["pit_out"]
    ref = m[m["clean"]].groupby(LAP)["lap_ms"].agg(lap_ref="median", n_ref="size").reset_index()
    m = m.merge(ref, on=LAP, how="left")
    m["rel"] = m["lap_ms"] / m["lap_ref"]
    m["clean"] &= (m["n_ref"] >= MIN_CLEAN_FIELD) & (m["rel"] <= OUTLIER_FACTOR)
    return m


def car_priors(records: pd.DataFrame) -> pd.DataFrame:
    """Уровень машины по прошлым этапам: season, round, constructor_id, car_prior (% к медиане поля).

    Темп машины на этапе — средний pace_gap её пилотов; прошлые этапы — не больше CAR_ROUNDS.
    На первом этапе сезона берётся конец прошлого сезона той же команды: преемник (Force India → …)
    считается той же командой. Нет ни того, ни другого — пусто.
    """
    team = (records.groupby(KEY + ["constructor_id"])["pace_gap"].mean().rename("pace").reset_index()
            .sort_values(["season", "constructor_id", "round"]))
    team["prior"] = team.groupby(["season", "constructor_id"])["pace"].transform(
        lambda s: s.shift(1).rolling(CAR_ROUNDS, min_periods=1).mean())
    team["lineage"] = [LINEAGE.get(c, c) for c in team["constructor_id"]]
    tail = team.sort_values("round").groupby(["season", "lineage"])["pace"].apply(
        lambda s: s.tail(CAR_ROUNDS).mean()).rename("tail").reset_index()
    tail["season"] += 1
    team = team.merge(tail, on=["season", "lineage"], how="left")
    team["car_prior"] = team["prior"].fillna(team["tail"])
    return team[KEY + ["constructor_id", "car_prior"]]


def race_states(laps: pd.DataFrame, pits: pd.DataFrame, records: pd.DataFrame, results: pd.DataFrame,
                scheduled: pd.DataFrame) -> pd.DataFrame:
    """Состояние гонки после каждого круга: строка на (гонка, круг, пилот) с признаками и исходом.

    records — старты (features/stats.race_records): решётка, квалификация, темп; results — протоколы
    (победитель); scheduled — scheduled_laps. Столбцы признаков — FULL, won — победил ли пилот,
    dist — доля дистанции по плановому числу кругов.
    """
    cols = DRIVER + ["constructor_id", "grid_pos", "quali_gap", "pace_gap"]
    base = records[cols].merge(car_priors(records), on=KEY + ["constructor_id"], how="left")
    m = lap_times(_causal_marks(laps, pits))
    m = m.merge(base.drop(columns="pace_gap"), on=DRIVER, how="inner").sort_values(DRIVER + ["lap"])
    m = m.reset_index(drop=True)

    g = m.groupby(DRIVER)
    m["y"] = (100 * np.log(m["rel"])).where(m["clean"])
    m["stops"] = g["pit_out"].cumsum()
    m["age"] = m.groupby(DRIVER + ["stops"]).cumcount() + 1
    y = m.groupby(DRIVER)["y"]
    m["pace8"] = y.transform(lambda s: s.rolling(PACE_LAPS, min_periods=2).median())
    m["paceall"] = y.transform(lambda s: s.expanding(min_periods=PACE_MIN).median())
    m["lost"] = g["position"].transform(lambda s: s - s.shift(5)).fillna(0) / 5.0

    ref = m.groupby(LAP)
    for col in ("stops", "age"):
        m[f"{col}_rel"] = m[col] - ref[col].transform("median")
    m["st_rel"] = m["stops_rel"]
    m["age_rel"] = m["age_rel"] / 10.0
    for col in ("pace8", "paceall", "car_prior"):
        best = ref[col].transform("min")
        typical = ref[col].transform("median")
        m[col] = (m[col] - best).fillna(typical - best).fillna(1.0).clip(0, 6)
    m["quali"] = m["quali_gap"].clip(0, 5).fillna(3.0)
    m["lp"] = np.log(m["position"].astype(float))
    for place in (1, 2, 3):
        m[f"p{place}"] = (m["position"] == place).astype(float)
    m["gl"] = np.log1p(m["gap_leader_s"].clip(0, 200).fillna(200))
    m["ga"] = np.log1p(m["gap_ahead_s"].clip(0, 60).fillna(0))
    second = m.loc[m["position"] == 2, LAP + ["gap_leader_s"]].rename(columns={"gap_leader_s": "lead"})
    m = m.merge(second.drop_duplicates(LAP), on=LAP, how="left")
    m["lead12"] = np.log1p(m["lead"].clip(0, 60).fillna(5)) * m["p1"]
    m["lg"] = np.log(m["grid_pos"].fillna(m.groupby(KEY)["driver_id"].transform("size")).clip(lower=1))

    m = m.merge(scheduled, on=KEY, how="left")
    m["dist"] = (m["lap"] / m["scheduled"].fillna(m.groupby(KEY)["lap"].transform("max"))).clip(0, 1)
    winners = results[(results["session"] == "R") & (results["position"] == 1)][DRIVER].assign(won=1.0)
    m = m.merge(winners, on=DRIVER, how="left")
    m["won"] = m["won"].fillna(0.0)
    keep = DRIVER + ["lap", "dist", "won", "constructor_id", "scheduled"] + FULL
    out = m[keep].sort_values(LAP + ["driver_id"], kind="mergesort").reset_index(drop=True)
    # Победитель обязан быть среди тех, кто на этом круге в гонке: иначе гонку для обучения не используем.
    out["known"] = out.groupby(LAP)["won"].transform("sum") == 1
    return out


# --- Модель ----------------------------------------------------------------------------------


def _groups(states: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Границы точек (гонка, круг) в отсортированной таблице и номер точки каждой строки."""
    key = states[LAP].to_numpy()
    new = np.r_[True, (key[1:] != key[:-1]).any(axis=1)]
    start = np.flatnonzero(new)
    return start, np.cumsum(new) - 1


def _basis(dist: np.ndarray) -> np.ndarray:
    """Вес каждого отрезка дистанции у наблюдения: соседние узлы делят его линейно, сумма — единица."""
    step = KNOTS[1] - KNOTS[0]
    return np.clip(1 - np.abs(dist[:, None] - KNOTS[None, :]) / step, 0, None)


def _design(states: pd.DataFrame, columns: list, scale: tuple | None = None):
    """Матрица модели: признак × отрезок дистанции. scale — средние и разбросы по обучению."""
    raw = states[columns].to_numpy(dtype=float)
    if scale is None:
        scale = (raw.mean(axis=0), raw.std(axis=0) + 1e-9)
    z = (raw - scale[0]) / scale[1]
    return (z[:, :, None] * _basis(states["dist"].to_numpy(float))[:, None, :]).reshape(len(z), -1), scale


def _precision(n_features: int, ridge: float, smooth: float) -> np.ndarray:
    """Матрица штрафа: сжатие к нулю и близость коэффициентов на соседних отрезках."""
    k = len(KNOTS)
    step = np.diff(np.eye(k), axis=0)
    return np.kron(np.eye(n_features), ridge * np.eye(k) + smooth * step.T @ step)


def softmax_rows(utility: np.ndarray, start: np.ndarray, group: np.ndarray) -> np.ndarray:
    """Вероятности внутри каждой точки: exp(utility) / сумма по точке."""
    shifted = utility - np.maximum.reduceat(utility, start)[group]
    grown = np.exp(shifted)
    return grown / np.add.reduceat(grown, start)[group]


def fit_logit(x: np.ndarray, won: np.ndarray, start: np.ndarray, precision: np.ndarray,
              max_iter: int = 40) -> np.ndarray:
    """Самые вероятные коэффициенты условной логит-модели со штрафом: метод Ньютона.

    won — 1 у победителя, 0 у остальных; точки без победителя среди строк не передавать.
    """
    group = np.repeat(np.arange(len(start)), np.diff(np.r_[start, len(x)]))
    w = np.zeros(x.shape[1])
    win = won.astype(bool)

    def objective(v):
        u = x @ v
        log_total = np.log(np.add.reduceat(np.exp(u - np.maximum.reduceat(u, start)[group]), start))
        return float((u[win] - np.maximum.reduceat(u, start)[group][win] - log_total[group[win]]).sum()
                     - 0.5 * v @ precision @ v)

    f = objective(w)
    for _ in range(max_iter):
        p = softmax_rows(x @ w, start, group)
        weighted = x * p[:, None]
        totals = np.add.reduceat(weighted, start, axis=0)
        grad = x[win].sum(axis=0) - weighted.sum(axis=0) - precision @ w
        hessian = weighted.T @ x - totals.T @ totals + precision
        step = linalg.solve(hessian, grad, assume_a="pos")
        t = 1.0
        while True:
            candidate = w + t * step
            f_new = objective(candidate)
            if f_new >= f - 1e-10 or t < 1e-6:
                break
            t /= 2
        w, f = candidate, f_new
        if float(np.max(np.abs(t * step))) < 1e-6:
            break
    return w


class Model:
    """Обученная модель: набор признаков, коэффициенты и масштабы."""

    def __init__(self, columns: list, coef: np.ndarray, scale: tuple):
        self.columns, self.coef, self.scale = columns, coef, scale

    def predict(self, states: pd.DataFrame) -> np.ndarray:
        """Вероятность победы каждого пилота в каждой точке (строки states, отсортированы)."""
        start, group = _groups(states)
        x, _ = _design(states, self.columns, self.scale)
        return softmax_rows(SHARPEN * (x @ self.coef), start, group)


def train_rows(states: pd.DataFrame) -> pd.DataFrame:
    """Строки обучения: до TRAIN_LAPS кругов каждой гонки, равномерно, только с известным победителем."""
    known = states[states["known"]]
    n = known.groupby(KEY)["lap"].transform("max")
    step = np.maximum(1, np.ceil((n - 1) / TRAIN_LAPS)).astype(int)
    take = known[(known["lap"] >= 2) & ((known["lap"] - 2) % step == 0)]
    return take.reset_index(drop=True)


def train(states: pd.DataFrame, columns: list, ridge: float = RIDGE, smooth: float = SMOOTH) -> Model:
    """Обучить модель на строках states (уже отобраны по сезонам)."""
    rows = train_rows(states)
    start, _ = _groups(rows)
    x, scale = _design(rows, columns)
    coef = fit_logit(x, rows["won"].to_numpy(float), start, _precision(len(columns), ridge, smooth))
    return Model(columns, coef, scale)


# --- Проверка вперёд по времени ---------------------------------------------------------------


def checkpoints(states: pd.DataFrame) -> pd.DataFrame:
    """Строки в точках проверки CHECKS: круг ближайший к доле плановой дистанции."""
    laps = states.groupby(KEY).agg(scheduled=("scheduled", "first"), last=("lap", "max")).reset_index()
    parts = []
    for share in CHECKS:
        pick = laps[KEY + ["last"]].copy()
        planned = laps["scheduled"].fillna(laps["last"])
        pick["lap"] = np.clip(np.round(planned * share), 1, pick["last"]).astype(int)
        parts.append(pick[KEY + ["lap"]].assign(share=share))
    marks = pd.concat(parts, ignore_index=True)
    out = states.merge(marks, on=LAP, how="inner")
    return out.sort_values(["share"] + LAP + ["driver_id"], kind="mergesort").reset_index(drop=True)


def _metrics(p: np.ndarray, won: np.ndarray, start: np.ndarray, group: np.ndarray) -> dict:
    """Логарифмические потери победителя, Брайер и доля угаданных — по точкам."""
    winner = won.astype(bool)
    losses = -np.log(np.clip(p[winner], 1e-12, 1.0))
    brier = np.add.reduceat((p - won) ** 2, start)
    best = np.maximum.reduceat(p, start)
    guessed = np.add.reduceat(((p == best[group]) & winner).astype(float), start)
    return {"n": int(len(start)), "ll": float(losses.mean()), "brier": float(brier.mean()),
            "accuracy": float(np.minimum(guessed, 1).mean())}


def _calibration(p: np.ndarray, won: np.ndarray) -> tuple[pd.DataFrame, float]:
    """Калибровка: средний прогноз и частота побед по корзинам шанса; ошибка — в процентных пунктах."""
    edges = np.array([0.0, 0.05, 0.15, 0.30, 0.50, 0.70, 0.85, 0.95, 1.0000001])
    bin_of = np.digitize(p, edges[1:-1], right=False)
    rows = []
    for b in range(len(edges) - 1):
        mask = bin_of == b
        if mask.any():
            rows.append({"lo": float(edges[b]), "hi": min(float(edges[b + 1]), 1.0), "n": int(mask.sum()),
                         "mean_p": float(p[mask].mean()), "freq": float(won[mask].mean())})
    table = pd.DataFrame(rows)
    weights = table["n"] / table["n"].sum()
    return table, float((weights * (table["mean_p"] - table["freq"]).abs()).sum() * 100)


SETS = {"position": POSITION, "gaps": GAPS, "model": FULL}
MIN_TRAIN_SEASONS = 4  # меньше прошлых сезонов — модель не оценить, такой сезон в проверку не идёт


def forward_predictions(states: pd.DataFrame, seasons: list | None = None, back: int = BACKTEST_BACK,
                        sets: dict | None = None, ridge: float = RIDGE, smooth: float = SMOOTH) -> pd.DataFrame:
    """Прогнозы в точках CHECKS: модель для сезона Y обучена только на сезонах [Y − back, Y − 1].

    Возвращает строки checkpoints со столбцами p_<набор> — вероятности каждого набора признаков.
    """
    sets = sets or SETS
    marks = checkpoints(states)
    all_seasons = sorted(int(s) for s in states["season"].unique())
    parts = []
    for season in (seasons if seasons is not None else all_seasons):
        train_part = states[states["season"].between(season - back, season - 1)]
        if train_part["season"].nunique() < MIN_TRAIN_SEASONS:
            continue
        test = marks[marks["season"] == season].copy()
        for name, columns in sets.items():
            test[f"p_{name}"] = _predict_by_share(train(train_part, columns, ridge, smooth), test)
        parts.append(test)
    return pd.concat(parts, ignore_index=True)


def _predict_by_share(model: Model, test: pd.DataFrame) -> np.ndarray:
    """Прогноз точек проверки: точки разных долей дистанции не смешиваются."""
    out = np.empty(len(test))
    for _, rows in test.groupby("share", sort=False):
        ordered = rows.sort_values(LAP + ["driver_id"], kind="mergesort")
        out[test.index.get_indexer(ordered.index)] = model.predict(ordered)
    return out


def score_predictions(pred: pd.DataFrame, sets: dict | None = None) -> dict:
    """Метрики прогноза по точкам проверки: каждая доля дистанции и все вместе, калибровка модели."""
    sets = sets or SETS
    known = pred[pred["known"]].sort_values(["share"] + LAP + ["driver_id"], kind="mergesort").reset_index(drop=True)
    checks = []
    for share in CHECKS:
        rows = known[known["share"] == share].reset_index(drop=True)
        start, group = _groups(rows)
        won = rows["won"].to_numpy(float)
        item = {"share": share}
        for name in sets:
            item[name] = _metrics(rows[f"p_{name}"].to_numpy(float), won, start, group)
        # Правило «лидер выиграет»: потери у него не определены (шанс 0 или 1), берутся Брайер и доля угаданных.
        leader = _metrics(rows["p1"].to_numpy(float), won, start, group)
        item["leader"] = {key: leader[key] for key in ("n", "brier", "accuracy")}
        checks.append(item)
    overall = {name: {metric: float(np.mean([item[name][metric] for item in checks]))
                      for metric in ("ll", "brier", "accuracy")} for name in sets}
    table, error = _calibration(known["p_model"].to_numpy(float), known["won"].to_numpy(float))
    return {"checks": checks, "overall": overall, "calibration": table, "cal_error": error}


def backtest(states: pd.DataFrame) -> dict:
    """Проверка вперёд по времени: точки проверки всех сезонов, где есть не меньше четырёх прошлых.

    Словарь для meta.race_analysis.win: сезоны, число гонок, метрики модели и простых правил
    в каждой точке (логарифмические потери, Брайер, доля угаданных победителей), общие средние
    и калибровка модели.
    """
    pred = forward_predictions(states)
    scored = score_predictions(pred)
    seasons = sorted(int(s) for s in pred["season"].unique())
    return {
        "seasons": [seasons[0], seasons[-1]],
        "races": int(scored["checks"][0]["model"]["n"]),
        "back": BACKTEST_BACK, "window": WINDOW,
        "checks": scored["checks"],
        "overall": scored["overall"],
        "calibration": scored["calibration"],
        "cal_error": scored["cal_error"],
    }


# --- Показ на странице ------------------------------------------------------------------------

# На странице — пилоты, у кого за гонку шанс поднимался хотя бы до этой величины (не больше SHOW_DRIVERS).
SHOW_DRIVERS = 6
SHOW_MIN = 0.10
MISSING = 255  # в файле сезона: пилот на этом круге уже не в гонке


def win_odds(states: pd.DataFrame) -> pd.Series:
    """Вероятность победы после каждого круга: модель на ±WINDOW соседних сезонах без самого сезона."""
    out = pd.Series(np.nan, index=states.index)
    for season in sorted(int(s) for s in states["season"].unique()):
        near = states[(states["season"] - season).abs().le(WINDOW) & (states["season"] != season)]
        if near["season"].nunique() < MIN_TRAIN_SEASONS:
            continue
        rows = states[states["season"] == season]
        out.loc[rows.index] = train(near, FULL).predict(rows)
    return out


def race_curves(states: pd.DataFrame, odds: pd.Series) -> dict:
    """Кривые шансов для страницы: {(сезон, этап): {"drivers", "laps", "p"}}.

    drivers — пилоты, чей шанс за гонку поднимался хотя бы до SHOW_MIN (победитель — всегда), сильнейшие
    первыми, не больше SHOW_DRIVERS; laps — номера кругов; p — целые проценты (пилот × круг),
    MISSING — пилот уже не в гонке. Гонки без модели не выводятся.
    """
    frame = states[KEY + ["lap", "driver_id", "won"]].assign(p=odds.to_numpy())
    frame = frame.dropna(subset=["p"])
    out = {}
    for key, race in frame.groupby(KEY, sort=True):
        peak = race.groupby("driver_id")["p"].max().sort_values(ascending=False)
        shown = [d for d in peak.index if peak[d] >= SHOW_MIN][:SHOW_DRIVERS]
        winner = race.loc[race["won"] == 1, "driver_id"]
        if len(winner) and winner.iloc[0] not in shown:
            shown = shown[: SHOW_DRIVERS - 1] + [winner.iloc[0]]
        laps = sorted(int(lap) for lap in race["lap"].unique())
        table = race.pivot_table(index="driver_id", columns="lap", values="p").reindex(index=shown, columns=laps)
        percent = np.where(table.isna(), MISSING, np.round(100 * table.fillna(0.0))).astype(int)
        out[(int(key[0]), int(key[1]))] = {"drivers": list(shown), "laps": laps, "p": percent}
    return out


def encode_curves(curves: dict, index_map: dict) -> dict:
    """Кривая гонки для файла сезона: пилоты — индексы season/drivers, проценты — байты в base64."""
    packed = curves["p"].astype(np.uint8)
    return {"drivers": [index_map[d] for d in curves["drivers"]], "laps": curves["laps"][-1],
            "p": base64.b64encode(packed.tobytes()).decode("ascii")}
