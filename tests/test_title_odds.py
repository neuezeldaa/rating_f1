"""Шансы на титул: быстрые синтетические проверки модели и бэктеста."""
import numpy as np
import pandas as pd

from rating_f1 import title_odds


def _result(season, rnd, driver, team, points, position_text, session="R"):
    return (season, rnd, driver, team, float(points), str(position_text), session)


def _results(rows):
    return pd.DataFrame(rows, columns=["season", "round", "driver_id", "constructor_id", "points",
                                       "position_text", "session"])


def _races(season, rounds):
    return pd.DataFrame({"season": season, "round": rounds})


def test_weekend_points_sums_sprint_and_marks_starters():
    r = _results([
        _result(2030, 1, "a", "x", 25, 1),
        _result(2030, 1, "a", "x", 8, 1, "S"),
        _result(2030, 1, "b", "y", 0, "W"),          # снялся до старта
        _result(2030, 1, "b", "y", 7, 2, "S"),       # спринт без гонки
    ])
    w = title_odds.weekend_points(r).set_index("driver_id")
    assert w.loc["a", "points"] == 33 and w.loc["a", "started"]
    assert w.loc["b", "points"] == 7 and not w.loc["b", "started"]
    assert w.loc["a", "constructor_id"] == "x"


def test_decided_title_gives_certain_odds():
    # За этап можно получить максимум 25; к третьему из четырёх этапов отрыв 75 больше
    # оставшегося максимума — титул решён математически.
    rounds = [1, 2, 3, 4]
    pts = {r: {"a": 25, "b": 0, "c": 0} for r in rounds}
    rows = []
    for rnd in (1, 2, 3):
        for pos, d in enumerate(["a", "b", "c"], 1):
            rows.append(_result(2031, rnd, d, "t", pts[rnd][d], pos))
    odds = title_odds.title_odds(title_odds.weekend_points(_results(rows)), _races(2031, rounds), sims=300)
    after = odds[odds["round"] == 3].set_index("driver_id")["p_after"]
    assert after["a"] == 1.0
    assert after["b"] == 0.0 and after["c"] == 0.0


def test_equal_drivers_have_equal_odds():
    rounds = [1, 2, 3, 4]
    rows = []
    for rnd in rounds[:-1]:
        for pos, d in enumerate(["a", "b", "c"], 1):
            rows.append(_result(2032, rnd, d, {"a": "x", "b": "x", "c": "y"}[d],
                                25 if d != "c" else 0, pos))
    # Без сжатия копии одинаковы у a и b, поэтому равенство шансов точное, а не выборочное.
    odds = title_odds.title_odds(title_odds.weekend_points(_results(rows)), _races(2032, rounds),
                                 k0=0, sims=200)
    for rnd in (1, 2, 3):
        p = odds[odds["round"] == rnd].set_index("driver_id")["p_after"]
        assert abs(p["a"] - p["b"]) < 1e-9
        assert p["c"] == 0.0


def test_first_stage_starts_even_and_late_entrant_has_none():
    # b и c стартуют с первого этапа, d приходит только на второй.
    rounds = [1, 2]
    rows = [
        _result(2033, 1, "b", "x", 25, 1), _result(2033, 1, "c", "y", 18, 2),
        _result(2033, 2, "b", "x", 25, 1), _result(2033, 2, "c", "y", 18, 2),
        _result(2033, 2, "d", "z", 15, 3),
    ]
    odds = title_odds.title_odds(title_odds.weekend_points(_results(rows)), _races(2033, rounds), sims=500)
    before = odds[odds["round"] == 1].set_index("driver_id")["p_before"]
    assert np.allclose(before[["b", "c"]], 0.5) and before["d"] == 0.0


def test_probabilities_sum_to_one_and_significance_is_bounded():
    rounds = [1, 2, 3, 4]
    rows = []
    for rnd in rounds[:-1]:
        for pos, d in enumerate(["a", "b", "c"], 1):
            rows.append(_result(2034, rnd, d, {"a": "x", "b": "y", "c": "z"}[d],
                                [25, 18, 15][pos - 1], pos))
    odds = title_odds.title_odds(title_odds.weekend_points(_results(rows)), _races(2034, rounds), sims=400)
    sums = odds.groupby("round")[["p_before", "p_after"]].sum()
    assert np.allclose(sums.to_numpy(), 1.0)
    sig = title_odds.significance(odds)
    assert sig["sig"].between(0, 1).all()


def test_running_season_counts_only_played_rounds():
    rounds = [1, 2, 3, 4]
    rows = []
    for rnd in (1, 2):
        for pos, d in enumerate(["a", "b", "c"], 1):
            rows.append(_result(2035, rnd, d, {"a": "x", "b": "x", "c": "y"}[d], [25, 18, 15][pos - 1], pos))
    odds = title_odds.title_odds(title_odds.weekend_points(_results(rows)), _races(2035, rounds), sims=300)
    assert sorted(odds["round"].unique()) == [1, 2]
    assert np.isclose(odds[odds["round"] == 2]["p_after"].sum(), 1.0)
    prev = odds[odds["round"] == 1].set_index("driver_id")["p_after"]
    now = odds[odds["round"] == 2].set_index("driver_id")["p_before"]
    assert np.allclose(prev.sort_index().to_numpy(), now.sort_index().to_numpy())


def test_backtest_compares_model_with_leader_rule():
    rounds = [1, 2, 3, 4]
    rows = []
    for rnd in rounds:
        for pos, d in enumerate(["a", "b", "c"], 1):
            pts = 25 if d == "a" else (18 if d == "b" else 15)
            rows.append(_result(2036, rnd, d, {"a": "x", "b": "y", "c": "z"}[d], pts, pos))
    odds = title_odds.title_odds(title_odds.weekend_points(_results(rows)), _races(2036, rounds), sims=300)
    champions = pd.DataFrame({"season": [2036], "driver_id": ["a"], "champion": [True]})
    result = title_odds.backtest(odds, champions)
    assert set(result) >= {"brier_model", "brier_rule", "quarters", "calibration", "cal_error", "n"}
    assert 0 <= result["brier_model"] <= 2
    assert 0 < result["calibration"]["n"].sum() <= result["n"]
    assert 0 <= result["cal_error"]
    limited = title_odds.backtest(odds, champions, ks=[1])
    assert limited["n"] < result["n"]
