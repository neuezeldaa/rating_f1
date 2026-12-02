"""Шансы на победу по кругам: признаки без взгляда вперёд, модель и упаковка для страницы.

Синтетика — семь сезонов по три гонки: сезоны нужны, чтобы модель было на чём обучать, а ошибки
«сезон попал в свою же модель» и «признак знает будущее» видны только на них.
"""
import base64

import numpy as np
import pandas as pd
import pytest

from rating_f1 import race_odds as ro
from rating_f1.checks import MAX_WIN_CAL_ERROR, _win_curve_problems, win_problems

SEASONS = range(2010, 2017)
ROUNDS = (1, 2, 3)
LAPS = 14
DRIVERS = [f"d{i}" for i in range(6)]
TEAMS = {d: f"t{i // 2}" for i, d in enumerate(DRIVERS)}
# Скорость пилота в процентах от круга: чем меньше, тем быстрее.
PACE = {d: 0.25 * i for i, d in enumerate(DRIVERS)}


def _race(season, rnd, rng):
    """Одна гонка: времена кругов, пит-стопы, решётка, протокол, темп и квалификация."""
    base = 90_000
    form = {d: PACE[d] + rng.normal(0, 0.15) for d in DRIVERS}  # форма пилота в этой гонке
    lap_ms = {d: base * (1 + form[d] / 100) + rng.normal(0, 150, LAPS) for d in DRIVERS}
    stop = {d: int(rng.integers(5, 10)) for d in DRIVERS}
    total = {d: np.cumsum(lap_ms[d] + (np.arange(LAPS) + 1 == stop[d] + 1) * 22_000) for d in DRIVERS}
    laps, pits, order = [], [], []
    for lap in range(1, LAPS + 1):
        ranked = sorted(DRIVERS, key=lambda d: total[d][lap - 1])
        for pos, d in enumerate(ranked, 1):
            laps.append((season, rnd, d, lap, pos, int(lap_ms[d][lap - 1] + (lap == stop[d] + 1) * 22_000)))
    final = sorted(DRIVERS, key=lambda d: total[d][-1])
    for d in DRIVERS:
        pits.append((season, rnd, d, 1, stop[d]))
    grid = {d: i + 1 for i, d in enumerate(sorted(DRIVERS, key=lambda x: form[x]))}
    records = [(season, rnd, d, TEAMS[d], float(grid[d]), abs(form[d]) + 0.1, float(form[d])) for d in DRIVERS]
    results = [(season, rnd, "R", d, final.index(d) + 1) for d in DRIVERS]
    return laps, pits, records, results


def _world(seed=7):
    """Таблицы лаповых данных за несколько сезонов в формате пайплайна."""
    rng = np.random.default_rng(seed)
    laps, pits, records, results = [], [], [], []
    for season in SEASONS:
        for rnd in ROUNDS:
            a, b, c, d = _race(season, rnd, rng)
            laps += a
            pits += b
            records += c
            results += d
    return (pd.DataFrame(laps, columns=["season", "round", "driver_id", "lap", "position", "lap_ms"]),
            pd.DataFrame(pits, columns=["season", "round", "driver_id", "stop", "lap"]),
            pd.DataFrame(records, columns=["season", "round", "driver_id", "constructor_id", "grid_pos",
                                           "quali_gap", "pace_gap"]),
            pd.DataFrame(results, columns=["season", "round", "session", "driver_id", "position"]))


def _scheduled():
    return pd.DataFrame([(s, r, float(LAPS)) for s in SEASONS for r in ROUNDS],
                        columns=["season", "round", "scheduled"])


@pytest.fixture(scope="module")
def world():
    return _world()


@pytest.fixture(scope="module")
def states(world):
    laps, pits, records, results = world
    return ro.race_states(laps, pits, records, results, _scheduled())


def test_state_rows_cover_every_driver_lap_and_know_the_winner(states):
    assert len(states) == len(SEASONS) * len(ROUNDS) * LAPS * len(DRIVERS)
    assert states["known"].all()
    won = states.groupby(ro.LAP)["won"].sum()
    assert (won == 1).all()
    assert states[ro.FULL].notna().all().all()
    assert states["dist"].between(0, 1).all() and states["dist"].max() == 1.0


def test_features_do_not_look_ahead(world):
    """Гонка, обрезанная после круга, даёт на нём те же признаки, что и полная."""
    laps, pits, records, results = world
    cut = 8
    key = (2014, 2)
    full = ro.race_states(laps, pits, records, results, _scheduled())
    one = (laps["season"] == key[0]) & (laps["round"] == key[1])
    short_laps = laps[~one | (laps["lap"] <= cut)]
    stop_mask = (pits["season"] == key[0]) & (pits["round"] == key[1]) & (pits["lap"] > cut)
    short = ro.race_states(short_laps, pits[~stop_mask], records, results, _scheduled())
    pick = lambda frame: (frame[(frame["season"] == key[0]) & (frame["round"] == key[1]) & (frame["lap"] <= cut)]
                          .sort_values(ro.LAP + ["driver_id"]).reset_index(drop=True))
    a, b = pick(full), pick(short)
    assert len(a) == cut * len(DRIVERS) == len(b)
    for col in ro.FULL + ["dist"]:
        assert np.allclose(a[col], b[col]), f"признак {col} зависит от кругов после {cut}"


def test_neutralisation_uses_only_past_laps():
    """Медленный круг не становится «обычным» от того, что дальше все круги такие же медленные."""
    rows = []
    for lap in range(1, 21):
        slow = 1.3 if lap >= 8 else 1.0
        for i in range(6):
            rows.append((2014, 1, f"d{i}", lap, i + 1, int(90_000 * slow)))
    laps = pd.DataFrame(rows, columns=["season", "round", "driver_id", "lap", "position", "lap_ms"])
    marks = ro._causal_marks(laps, pd.DataFrame(columns=["season", "round", "driver_id", "stop", "lap"]))
    flags = marks.groupby("lap")["neutral"].first()
    assert flags[8] and flags[9]               # первые медленные круги видны сразу
    assert not flags.loc[:7].any()


def test_car_priors_take_past_rounds_and_previous_season():
    rows = []
    for season, rnd, pace in ((2014, 1, 0.0), (2014, 2, 2.0), (2014, 3, 4.0), (2015, 1, 6.0)):
        rows.append((season, rnd, "a1", "renault", 1.0, 0.0, pace))
        rows.append((season, rnd, "a2", "renault", 2.0, 0.0, pace))
    rec = pd.DataFrame(rows, columns=["season", "round", "driver_id", "constructor_id", "grid_pos", "quali_gap",
                                      "pace_gap"])
    rec.loc[rec["season"] == 2015, "constructor_id"] = "alpine"  # преемник Renault
    priors = ro.car_priors(rec).set_index(["season", "round"])["car_prior"]
    assert np.isnan(priors[(2014, 1)])          # прошлых этапов нет
    assert priors[(2014, 2)] == 0.0 and priors[(2014, 3)] == 1.0
    assert priors[(2015, 1)] == pytest.approx(2.0)  # три последних этапа прошлого сезона Renault


def test_basis_and_penalty_are_sound():
    b = ro._basis(np.array([0.0, 0.1, 0.5, 1.0]))
    assert np.allclose(b.sum(axis=1), 1.0) and b.shape[1] == len(ro.KNOTS)
    q = ro._precision(3, 1.0, 2.0)
    assert np.allclose(q, q.T) and (np.linalg.eigvalsh(q) > 0).all()


def test_fit_logit_recovers_known_weights():
    rng = np.random.default_rng(1)
    true = np.array([1.5, -0.8])
    xs, ys, start, row = [], [], [], 0
    for _ in range(1500):
        x = rng.normal(size=(8, 2))
        u = x @ true
        p = np.exp(u - u.max()) / np.exp(u - u.max()).sum()
        winner = rng.choice(8, p=p)
        start.append(row)
        xs.append(x)
        ys.append((np.arange(8) == winner).astype(float))
        row += 8
    w = ro.fit_logit(np.vstack(xs), np.concatenate(ys), np.array(start), np.eye(2) * 1e-3)
    assert np.allclose(w, true, atol=0.2)
    p = ro.softmax_rows(np.vstack(xs) @ w, np.array(start), np.repeat(np.arange(1500), 8))
    assert np.allclose(np.add.reduceat(p, np.array(start)), 1.0)


def test_win_odds_are_probabilities_and_ignore_their_own_season(states):
    p = ro.win_odds(states)
    assert p.notna().all() and p.between(0, 1).all()
    assert np.allclose(states.assign(p=p).groupby(ro.LAP)["p"].sum(), 1.0)
    # Победитель сезона 2013 подменён: прогноз самого сезона 2013 не меняется, у соседей меняется.
    other = states.copy()
    season = other["season"] == 2013
    other["won"] = np.where(season, 0.0, other["won"])
    last = other[season].groupby(ro.LAP)["driver_id"].transform("last")
    other.loc[other.index[season], "won"] = (other.loc[season, "driver_id"] == last).astype(float)
    q = ro.win_odds(other)
    assert np.allclose(p[season], q[season])
    assert not np.allclose(p[~season], q[~season])


def test_favourites_grow_as_the_race_goes_and_fast_driver_leads(states):
    """Самый быстрый пилот к концу гонки — фаворит; на последнем круге шанс победителя близок к 1."""
    p = ro.win_odds(states)
    s = states.assign(p=p)
    best = s[s["driver_id"] == "d0"]
    early = best[best["lap"] == 2]["p"].mean()
    late = best[best["lap"] == LAPS]["p"].mean()
    assert late > early
    end = s[(s["lap"] == LAPS) & (s["won"] == 1)]["p"]
    assert end.mean() > 0.8


def test_checkpoints_use_planned_distance(states):
    marks = ro.checkpoints(states)
    planned = {share: int(round(LAPS * share)) for share in ro.CHECKS}
    for share, lap in planned.items():
        assert (marks[marks["share"] == share]["lap"] == lap).all()


def test_backtest_trains_only_on_earlier_seasons(states):
    pred = ro.forward_predictions(states)
    assert set(pred["season"]) == set(range(min(SEASONS) + ro.MIN_TRAIN_SEASONS, max(SEASONS) + 1))
    # Подмена результатов будущих сезонов не меняет прогноз прошлых.
    altered = states.copy()
    future = altered["season"] == 2016
    altered["won"] = np.where(future, 0.0, altered["won"])
    altered.loc[future, "won"] = (altered.loc[future].groupby(ro.LAP)["driver_id"].transform("last")
                                  == altered.loc[future, "driver_id"]).astype(float)
    again = ro.forward_predictions(altered)
    early = pred["season"] == 2014
    assert np.allclose(pred.loc[early, "p_model"].to_numpy(float), again.loc[again["season"] == 2014, "p_model"])
    scored = ro.score_predictions(pred)
    assert scored["checks"][0]["model"]["ll"] < np.log(len(DRIVERS))   # лучше равных шансов


def test_curves_show_contenders_and_winner_and_survive_packing(states):
    p = ro.win_odds(states)
    curves = ro.race_curves(states, p)
    assert len(curves) == len(SEASONS) * len(ROUNDS)
    key = (2012, 2)
    winner = states[(states["season"] == 2012) & (states["round"] == 2) & (states["won"] == 1)]["driver_id"].iloc[0]
    item = curves[key]
    assert winner in item["drivers"] and len(item["drivers"]) <= ro.SHOW_DRIVERS
    assert item["p"].shape == (len(item["drivers"]), LAPS)
    assert item["p"].max() <= 100
    packed = ro.encode_curves(item, {d: i for i, d in enumerate(DRIVERS)})
    back = np.frombuffer(base64.b64decode(packed["p"]), dtype=np.uint8).reshape(item["p"].shape)
    assert (back == item["p"]).all()
    assert packed["laps"] == LAPS and all(isinstance(i, int) for i in packed["drivers"])


def test_retired_driver_is_marked_missing(world):
    laps, pits, records, results = world
    gone = laps[~((laps["season"] == 2012) & (laps["round"] == 2) & (laps["driver_id"] == "d5") & (laps["lap"] > 6))]
    st = ro.race_states(gone, pits, records, results, _scheduled())
    curves = ro.race_curves(st, ro.win_odds(st))[(2012, 2)]
    if "d5" in curves["drivers"]:
        row = curves["p"][curves["drivers"].index("d5")]
        assert (row[6:] == ro.MISSING).all() and (row[:6] <= 100).all()


def _meta(model=0.5, gaps=0.8, error=1.0):
    check = {"share": 0.5, "model": {"ll": model, "brier": model / 2}, "gaps": {"ll": gaps, "brier": gaps / 2}}
    return {"race_analysis": {"win": {"checks": [check], "cal_error": error}}}


def test_publication_check_stops_a_model_that_is_not_better():
    assert win_problems(_meta()) == []
    assert any("не лучше" in p for p in win_problems(_meta(model=0.9)))
    assert any("калибровки" in p for p in win_problems(_meta(error=MAX_WIN_CAL_ERROR + 1)))
    assert win_problems({}) == []


def test_publication_check_reads_the_packed_curve():
    good = {"win": {"drivers": [0, 1], "laps": 3,
                    "p": base64.b64encode(np.array([[60, 50, 100], [40, 50, 0]], np.uint8).tobytes()).decode()}}
    assert _win_curve_problems("2012", 2, good, ["a", "b"]) == []
    wrong = {"win": {**good["win"], "p": base64.b64encode(b"\x00\x01").decode()}}
    assert any("байт" in p for p in _win_curve_problems("2012", 2, wrong, ["a", "b"]))
    over = {"win": {"drivers": [0], "laps": 1, "p": base64.b64encode(np.array([120], np.uint8).tobytes()).decode()}}
    assert any("вне 0–100" in p for p in _win_curve_problems("2012", 2, over, ["a"]))
    assert _win_curve_problems("2012", 2, {"win": None}, []) == []
