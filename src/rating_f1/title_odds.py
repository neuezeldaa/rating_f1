"""Шансы на титул по ходу сезона и значимость этапа — модель на прошедших уикендах.

Зачем модуль. Таблица чемпионата говорит, кто лидирует, но не насколько надёжно: после
одного-двух этапов лидер по очкам ещё почти ничего не значит, а к концу сезона отрыв в
несколько очков может быть решающим. Модель переводит положение в таблице в вероятность
титула после каждого этапа и показывает, насколько этап изменил эти вероятности
(significance). В рейтинг пилотов это не идёт: здесь измеряется расклад в чемпионате, а не
качество пилота.

Как устроено. Оставшиеся этапы сезона не выдумываются заново, а разыгрываются копиями уже
прошедших уикендов этого же сезона: очки всех пилотов копируются вместе, поэтому в каждом
таком уикенде сохраняются реальные соотношения сил и число очков. Выбор уикенда — с
повторениями, так что у команды, которая в сезоне была быстра, больше шансов выпасть ещё раз.

Что добавлено к перевыбору. Пять гонок — мало, чтобы знать силу пилотов, поэтому перевыбор сам
по себе ошибается в две стороны сразу: занижает будущие очки лидеров и мерит разброс итога так,
будто сила известна точно. Здесь это исправляют три вещи. С вероятностью k0 / (k + k0) очки
скопированного уикенда переставляются случайно между стартовавшими (сжатие к равным шансам:
после первой гонки почти всегда, после двадцати — редко). В каждой симуляции «типичные» уикенды
выбраны заново: веса уикендов случайны (Дирихле с параметром alpha), поэтому форма в одном
розыгрыше отличается от другого. К очкам каждого пилота за остаток добавлен шум noise·√(остаток
этапов) — то, чего в копиях нет: сходы, тактика, смена расклада за сезон. Подбор — у констант.

Чем проверено. Бэктест на завершённых сезонах 1996–2025 (backtest): оценка Брайера модели
сравнивается с правилом «лидер станет чемпионом», отдельно по четвертям сезона, и строится
таблица калибровки по корзинам вероятностей. Разброс итоговых очков проверяется отдельно: у
прежней модели факт (разница лидера и второго) попадал в 80%-ю полосу в 59% случаев, у этой —
в 81%. Модуль ни к чему не подключён: это модель, а не часть расчёта рейтинга.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

KEY = ["season", "round"]
# Чемпион определяется по очкам; при равенстве в конце сезона — по числу лучших уикендов
# (прокси побед: за уикенд с максимальными очками). Внутри симуляций равенство делит шанс.
# 4000 симуляций дают стандартную погрешность доли не больше 0,5 / sqrt(4000) ≈ 0,8 п.п.
SIMS = 4000
# Фиксированное зерно: шансы и проверки должны повторяться от запуска к запуску.
SEED = 2026
# Сжатие, неопределённость формы и шум уикенда для пилотов. Прежде ручка была одна — сжатие (K0 = 12
# по Брайеру), но оно занижало очки лидеров (в среднем на 1,4 стандартного отклонения разброса
# модели) и почти не расширяло сам разброс. Перебор на сезонах 1996–2025 (K0 0–12, alpha 0,3–2,
# noise 0–6, логарифмические потери титула): прежняя модель — 0,746 (нечётные сезоны 0,800, чётные
# 0,691), (3, 0,3, 4) — 0,686 (0,698 и 0,675). Соседние значения (K0 3–5, alpha 0,3–0,5, noise 3–5)
# дают 0,686–0,713, то есть выбор стоит на плато; на обеих половинах сезонов лучше прежней модели.
# Разброс: разница итоговых очков лидера и второго попадает в 80%-ю полосу в 81% случаев (было 59%).
K0 = 3
ALPHA = 0.3
NOISE = 4.0
# После первой гонки модели (и ручкам выше) верить рано: по одному уикенду фаворит получал 0,60
# в среднем, а чемпионом становился в 0,53 случаев. Поэтому к сжатию добавлено K0_START / k — после
# одной гонки сжатие 0,8, после пяти 0,39. Перебор K0_START на 30 сезонах: 1 даёт 0,51 против 0,53
# после первой гонки и почти не меняет потери (0,694 против 0,699 без добавки); больше двух — уже
# занижает: 0,40 против 0,53.
K0_START = 1.0
# Кубок конструкторов: эти правки его прогноз не улучшают (потери 0,458 → 0,489), поэтому там
# прежняя модель — сжатие 12 без неопределённости формы и шума.
K0_TEAMS = 12


def weekend_points(results: pd.DataFrame) -> pd.DataFrame:
    """Очки уикенда и признак старта: season, round, driver_id, constructor_id, points, started.

    Очки — гонка плюс спринт. Пилот считается стартовавшим, если в гонке этапа у него есть
    строка и это не снятие до старта (position_text == "W"); сход и дисквалификация — старт.
    Команда берётся из гонки (в спринте она та же, кроме редких замен по ходу уикенда).
    """
    r = results[results["session"].isin(["R", "S"])].copy()
    r["points"] = r["points"].fillna(0.0)
    pts = r.groupby(KEY + ["driver_id"], as_index=False)["points"].sum()
    # "R" сортируется раньше "S": команда из гонки, а без гонки — из спринта.
    cons = r.sort_values("session").groupby(KEY + ["driver_id"], as_index=False)["constructor_id"].first()
    race_starts = r[(r["session"] == "R") & (r["position_text"].astype(str) != "W")]
    started = race_starts.groupby(KEY + ["driver_id"]).size().rename("started").reset_index()
    started["started"] = True
    out = pts.merge(cons, on=KEY + ["driver_id"], how="left")
    out = out.merge(started, on=KEY + ["driver_id"], how="left")
    out["started"] = out["started"].eq(True)
    return out[KEY + ["driver_id", "constructor_id", "points", "started"]]


def _season_matrices(season: int, points: pd.DataFrame, races: pd.DataFrame, by: str):
    """Матрицы сезона: очки и старты (сущность × этап расписания); n — число этапов.

    Возвращает словарь или None, если сезон без расписания или без стартовавших.
    """
    schedule = np.sort(races.loc[races["season"] == season, "round"].unique())
    if len(schedule) == 0:
        return None
    rows = points[points["season"] == season]
    if by != "driver_id":
        rows = rows.groupby(KEY + [by], as_index=False).agg(points=("points", "sum"), started=("started", "max"))
    # В чемпионате участвуют те, кто хотя бы раз вышел на старт.
    ids = np.sort(rows.loc[rows["started"], by].unique())
    if len(ids) == 0:
        return None
    rows = rows[rows[by].isin(ids)]
    matrix = rows.pivot_table(index=by, columns="round", values="points", aggfunc="sum", fill_value=0.0)
    matrix = matrix.reindex(index=ids, columns=schedule, fill_value=0.0)
    starts = rows.pivot_table(index=by, columns="round", values="started", aggfunc="max", fill_value=False)
    starts = starts.reindex(index=ids, columns=schedule, fill_value=False)
    # Сыгранные этапы — те, что есть в результатах; расписание может быть длиннее (идёт сезон).
    played = np.sort(np.intersect1d(schedule, rows["round"].unique()))
    return {
        "schedule": schedule,
        "n": len(schedule),
        "played": played,
        "ids": ids,
        "points": matrix.to_numpy(dtype=float),
        "started": starts.to_numpy(dtype=bool),
    }


def _champion_share(totals: np.ndarray) -> np.ndarray:
    """Доля симуляций, в которых каждая строка — чемпион; равенство делит шанс поровну."""
    best = totals.max(axis=0)
    top = totals == best
    return (top / top.sum(axis=0)).mean(axis=1)


def _decided_matrix(total: np.ndarray, wins: np.ndarray) -> np.ndarray:
    """Чемпион, когда этапов не осталось: больше очков, при равенстве — больше лучших уикендов."""
    best = total.max()
    leaders = total == best
    if leaders.sum() == 1:
        return leaders.astype(float)
    best_wins = wins[leaders].max()
    leaders &= wins == best_wins
    return leaders / leaders.sum()


def _simulate(totals: np.ndarray, points: np.ndarray, started: np.ndarray, played_idx: np.ndarray,
              remaining: int, k0: float, sims: int, rng, alpha: float | None = None,
              noise: float = 0.0) -> np.ndarray:
    """p_after после k этапов: remaining оставшихся уикендов — копии сыгранных.

    Сжатие — k0 / (k + k0), в начале сезона ещё сильнее (K0_START / k); alpha — параметр весов
    уикендов в одной симуляции (Дирихле; None — уикенды равновероятны и без K0_START),
    noise — добавка к очкам за один оставшийся уикенд (стандартное отклонение; за остаток — noise·√remaining).
    """
    k = len(played_idx)
    # Добавка начала сезона пропорциональна k0: при k0 = 0 (тесты, сравнения) сжатия нет вовсе.
    strength = k0 * (1.0 + K0_START / (K0 * k)) if alpha else k0
    q = strength / (k + strength)
    # Уикенд для каждого оставшегося этапа и каждой симуляции: веса уикендов у каждой симуляции свои.
    if alpha:
        bounds = np.cumsum(rng.dirichlet(np.full(k, alpha), size=sims), axis=1)
        draw = np.minimum((rng.random((sims, remaining))[:, :, None] > bounds[:, None, :]).sum(axis=2), k - 1)
    else:
        draw = rng.integers(0, k, size=(sims, remaining))
    sim = np.repeat(totals[:, None].astype(float), sims, axis=1)
    for r in range(remaining):
        week = played_idx[draw[:, r]]
        copied = points[:, week]
        star = started[:, week]
        compress = rng.random(sims) < q
        sel = np.flatnonzero(compress)
        if sel.size:
            cp, st = copied[:, sel], star[:, sel]
            # Перестановка очков только между стартовавшими: нестартовавшие получают нули.
            penalty = np.where(st, 0.0, np.inf)
            a = np.argsort(rng.random(cp.shape) + penalty, axis=0)
            b = np.argsort(rng.random(cp.shape) + penalty, axis=0)
            values = np.take_along_axis(cp, b, axis=0)
            shuffled = np.empty_like(cp)
            np.put_along_axis(shuffled, a, values, axis=0)
            copied[:, sel] = shuffled
        sim += copied
    if noise and remaining:
        sim += rng.normal(0.0, noise * np.sqrt(remaining), size=sim.shape)
        # Шум не воскрешает выбывших: кто математически не догонит лидера (больше очков за уикенд, чем
        # в этом сезоне уже было, за остаток не набрать), в симуляциях не участвует. Иначе титул,
        # решённый на бумаге, получал бы шанс меньше единицы.
        cap = float(points[:, played_idx].max())
        alive = totals + remaining * cap >= totals.max()
        sim[~alive] = -np.inf
    return _champion_share(sim)


def title_odds(points: pd.DataFrame, races: pd.DataFrame, by: str = "driver_id", k0: float | None = None,
               sims: int = SIMS, seed: int = SEED, alpha: float | None = ALPHA,
               noise: float = NOISE) -> pd.DataFrame:
    """Шансы на титул после каждого сыгранного этапа: season, round, <by>, points_after, p_before, p_after.

    points — weekend_points (для команд суммируется по пилотам за уикенд), races — расписание
    сезона: число этапов n берётся из него, поэтому у идущего сезона остаются несыгранные.
    p_before первого этапа — равные шансы стартовавших в нём, дальше — p_after прошлого этапа.
    Участники с одинаковыми результатами получают равные шансы (симметрия модели).
    k0, alpha, noise — сжатие, неопределённость формы и шум уикенда (см. константы); для команд
    (by не driver_id) — прежние K0_TEAMS, без неопределённости формы и шума.
    """
    if by != "driver_id":
        k0, alpha, noise = K0_TEAMS if k0 is None else k0, None, 0.0
    elif k0 is None:
        k0 = K0
    frames, n_rounds = [], {}
    for season in np.sort(points["season"].unique()):
        rng = np.random.default_rng([seed, int(season)])
        data = _season_matrices(int(season), points, races, by)
        if data is None:
            continue
        ids, schedule, n = data["ids"], data["schedule"], data["n"]
        n_rounds[int(season)] = int(n)
        matrix, starts = data["points"], data["started"]
        col = {r: i for i, r in enumerate(schedule)}
        played = data["played"]
        idx = np.array([col[r] for r in played])
        # Лучшие уикенды — прокси побед для равенства очков в конце сезона.
        played_pts = matrix[:, idx]
        best = played_pts.max(axis=0)
        wins = ((played_pts == best) & ((played_pts == best).sum(axis=0) == 1)).sum(axis=1)
        # Одинаковые результаты дают и одинаковые шансы: усредняем по таким пилотам,
        # чтобы шум симуляций не разводил симметричные строки.
        _, group = np.unique(np.column_stack([matrix, starts]), axis=0, return_inverse=True)
        group_size = np.bincount(group)
        p_prev = None
        for k, rnd in enumerate(played, 1):
            k_idx = idx[:k]
            total = matrix[:, k_idx].sum(axis=1)
            remaining = n - k
            if remaining == 0:
                p_after = _decided_matrix(total, wins)
            else:
                p_after = _simulate(total, matrix, starts, k_idx, remaining, k0, sims, rng, alpha, noise)
            p_after = np.bincount(group, weights=p_after)[group] / group_size[group]
            if p_prev is None:
                first = starts[:, idx[0]]
                p_before = np.where(first, 1.0 / max(first.sum(), 1), 0.0)
            else:
                p_before = p_prev
            frames.append(pd.DataFrame({"season": int(season), "round": int(rnd), by: ids,
                                        "points_after": total, "p_before": p_before, "p_after": p_after}))
            p_prev = p_after
    out = pd.concat(frames, ignore_index=True)
    # Число этапов расписания: по нему backtest отличает завершённый сезон от идущего.
    out.attrs["n_rounds"] = n_rounds
    return out


def significance(odds: pd.DataFrame, by: str = "driver_id") -> pd.DataFrame:
    """Значимость этапа: season, round, sig = 1/2 · Σ |p_after − p_before|.

    0 — этап ничего не изменил, 1 — шансы на титул целиком сменили владельца.
    """
    d = odds.copy()
    d["sig"] = 0.5 * (d["p_after"] - d["p_before"]).abs()
    return d.groupby(KEY, as_index=False)["sig"].sum()


def deciders(archive) -> pd.DataFrame:
    """Этапы, где титул решился, по F1DB: season, round, decider_drivers, decider_teams."""
    from .config import FIRST_SEASON
    from .ingest.f1db import read_table

    races = read_table(archive, "races", FIRST_SEASON)
    out = races[["year", "round", "driversChampionshipDecider", "constructorsChampionshipDecider"]].copy()
    out.columns = ["season", "round", "decider_drivers", "decider_teams"]
    return out.astype({"season": int, "round": int, "decider_drivers": bool, "decider_teams": bool})


def _completed(odds: pd.DataFrame) -> set:
    """Завершённые сезоны: сыграны все этапы расписания (attrs) или титул уже не вероятностный."""
    last_round = odds.groupby("season")["round"].max()
    n_rounds = odds.attrs.get("n_rounds")
    if n_rounds:
        return {int(s) for s, r in last_round.items() if int(r) == int(n_rounds.get(int(s), -1))}
    last = odds[odds["round"] == odds.groupby("season")["round"].transform("max")]
    alive = last.groupby("season")["p_after"].apply(lambda s: int((s > 1e-9).sum()))
    top = last.groupby("season")["p_after"].max()
    return {int(s) for s in alive.index[(alive == 1) & (top >= 1 - 1e-9)]}


def backtest(odds: pd.DataFrame, champions: pd.DataFrame, ks=None) -> dict:
    """Проверка шансов на завершённых сезонах: Брайер, четверти сезона и калибровка.

    Сравниваются модель (p_after) и правило «лидер станет чемпионом» (лидеры по очкам делят
    шанс поровну). Этапы — до предпоследнего включительно; ks — необязательный список k.
    Для пилотов чемпион — champions (standings, столбец champion); для команд — больше очков
    за сезон, 2007 год пропускается (McLaren снят с Кубка конструкторов).
    """
    by = "driver_id" if "driver_id" in odds.columns else "constructor_id"
    done = _completed(odds)
    seasons = done & set(champions.loc[champions["champion"], "season"].astype(int))
    if by != "driver_id":
        seasons.discard(2007)
    d = odds[odds["season"].isin(seasons)].copy()
    last = d[d["round"] == d.groupby("season")["round"].transform("max")]
    d = d[d["round"] < d.groupby("season")["round"].transform("max")]
    if ks is not None:
        d = d[d["round"].isin(list(ks))]
    if by == "driver_id":
        champ = champions.loc[champions["champion"], ["season", "driver_id"]]
        d = d.merge(champ.rename(columns={"driver_id": "_champ"}), on="season", how="left")
        d["y"] = (d["driver_id"] == d["_champ"]).astype(float)
    else:
        # Чемпион команды — больше всех очков за весь сезон.
        best = last.groupby("season")["points_after"].transform("max")
        champs = last.loc[last["points_after"] == best, ["season", by]]
        d = d.merge(champs.assign(y=1.0), on=["season", by], how="left")
        d["y"] = d["y"].fillna(0.0)
    # Правило «лидер станет чемпионом».
    lead = d.groupby(KEY)["points_after"].transform("max")
    d["p_rule"] = (d["points_after"] == lead).astype(float)
    d["p_rule"] = d["p_rule"] / d.groupby(KEY)["p_rule"].transform("sum")

    n_rounds = d.groupby("season")["round"].transform("max") + 1
    d["quarter"] = np.ceil(d["round"] / n_rounds * 4).clip(1, 4).astype(int)
    # Брайер — по этапам: сумма (p − y)² по пилотам, затем среднее по этапам.
    cells = (d.assign(e_model=(d["p_after"] - d["y"]) ** 2, e_rule=(d["p_rule"] - d["y"]) ** 2)
             .groupby(KEY, as_index=False)
             .agg(e_model=("e_model", "sum"), e_rule=("e_rule", "sum"), quarter=("quarter", "first")))
    quarters = (cells.groupby("quarter", as_index=False)
                .agg(brier_model=("e_model", "mean"), brier_rule=("e_rule", "mean"), n=("e_model", "size")))

    # Калибровка: корзины 0–5–15–30–50–70–85–95–100%.
    edges = np.array([0.0, 0.05, 0.15, 0.30, 0.50, 0.70, 0.85, 0.95])
    keep = (d["p_after"] > 0) | (d["y"] == 1)
    c = d[keep].copy()
    c["bin"] = np.digitize(c["p_after"].to_numpy(), edges[1:], right=False)
    cal = (c.groupby("bin", as_index=False)
           .agg(n=("y", "size"), mean_p=("p_after", "mean"), freq=("y", "mean")))
    cal["lo"] = edges[cal["bin"]]
    cal["hi"] = np.append(edges[1:], 1.0)[cal["bin"]]
    w = cal["n"] / cal["n"].sum()
    cal_error = float((w * (cal["mean_p"] - cal["freq"]).abs()).sum()) * 100
    return {
        "brier_model": float(cells["e_model"].mean()),
        "brier_rule": float(cells["e_rule"].mean()),
        "quarters": quarters,
        "calibration": cal[["lo", "hi", "n", "mean_p", "freq"]].reset_index(drop=True),
        "cal_error": cal_error,
        "n": int(len(d)),
    }
