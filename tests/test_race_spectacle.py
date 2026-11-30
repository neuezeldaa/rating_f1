"""Зрелищность гонки и медали: перцентили внутри эпохи, знаки признаков и отметки за факты.

Данные маленькие и собранные вручную: проверяется смысл правил (равные значения делят место,
меньший отрыв лучше, второй на круге позади — худший, no_racing вне окна), а не совпадение с
реальной историей.
"""
import zipfile

import numpy as np
import pandas as pd

from rating_f1.race_analysis import SPECTACLE_FEATURES, first_wins, race_medals, spectacle


def _facts(rows):
    """Таблица гонок с разумными значениями по умолчанию; rows перекрывают нужные столбцы."""
    base = {"overtakes": 0, "close_share": 0.0, "lead_fight_share": 0.0,
            "lead_changes_track": 0, "gap12_s": 1.0, "p2_lapped": False,
            "shuffle": 0.0, "neutral_periods": 0, "incidents": 0, "winner_grid": 1.0}
    return pd.DataFrame([{**base, **row} for row in rows])


def _wet(rows, no_racing=()):
    """Условия гонок: rows — (сезон, этап, дождь); no_racing — пары (сезон, этап)."""
    return pd.DataFrame([{"season": s, "round": r, "wet": w, "checked": True,
                          "no_racing": (s, r) in no_racing} for s, r, w in rows])


def test_percentile_counts_half_of_equal_values():
    # Обгоны 1, 2, 2, 2, 3: у значения 2 меньше только первая гонка, ещё три равны.
    facts = _facts([{"season": 2000, "round": i, "overtakes": v}
                    for i, v in enumerate([1, 2, 2, 2, 3], start=1)])
    out = spectacle(facts, _wet([(2000, i, False) for i in range(1, 6)])).set_index("round")
    assert out.loc[2, "p_overtakes"] == (1 + 0.5 * 3) / 5
    assert out.loc[3, "p_overtakes"] == out.loc[2, "p_overtakes"]
    assert out.loc[5, "p_overtakes"] == (4 + 0.5) / 5


def test_smaller_gap_is_better_and_lapped_is_worst():
    rows = [{"season": 2000, "round": 1, "gap12_s": 0.5},
            {"season": 2000, "round": 2, "gap12_s": 2.0},
            {"season": 2000, "round": 3, "gap12_s": 10.0},
            {"season": 2000, "round": 4, "gap12_s": np.nan, "p2_lapped": True}]
    out = spectacle(_facts(rows), _wet([(2000, i, False) for i in range(1, 5)])).set_index("round")
    order = [out.loc[r, "p_gap12_s"] for r in (1, 2, 3, 4)]
    assert order == sorted(order, reverse=True)
    assert out.loc[4, "p_gap12_s"] < out.loc[3, "p_gap12_s"]


def test_no_racing_has_no_index_and_is_outside_the_window():
    rows = [{"season": 2000, "round": 1, "overtakes": 1},
            {"season": 2000, "round": 2, "overtakes": 2},
            {"season": 2000, "round": 3, "overtakes": 99}]
    wet = _wet([(2000, 1, False), (2000, 2, False), (2000, 3, False)], no_racing={(2000, 3)})
    out = spectacle(_facts(rows), wet).set_index("round")
    assert np.isnan(out.loc[3, "spectacle"])
    assert np.isnan(out.loc[3, "p_overtakes"])
    assert np.isnan(out.loc[3, "spectacle_pct"])
    assert pd.isna(out.loc[3, "spectacle_rank"])
    # В окне остаются две гонки: у гонки 2 перцентиль (1 + 0,5·1) / 2 = 0,75, а с гонкой
    # no_racing было бы (1 + 0,5·1) / 3 ≈ 0,5.
    assert out.loc[2, "p_overtakes"] == 0.75


def test_spectacle_is_mean_of_percentiles_in_range():
    # Первая гонка лучше второй по всем признакам; индекс — среднее перцентилей в 0–100.
    best = {"overtakes": 10, "close_share": 0.6, "lead_fight_share": 0.5,
            "lead_changes_track": 4, "gap12_s": 0.2, "shuffle": 0.8,
            "neutral_periods": 1, "incidents": 3}
    worst = {"overtakes": 1, "close_share": 0.1, "lead_fight_share": 0.0,
             "lead_changes_track": 0, "gap12_s": 20.0, "shuffle": 0.0,
             "neutral_periods": 0, "incidents": 0}
    rows = [{"season": 2000, "round": 1, **best}, {"season": 2000, "round": 2, **worst}]
    out = spectacle(_facts(rows), _wet([(2000, 1, True), (2000, 2, False)])).set_index("round")
    assert out.loc[1, "spectacle"] > out.loc[2, "spectacle"]
    assert out["spectacle"].between(0, 100).all()
    pcols = [f"p_{name}" for name, _ in SPECTACLE_FEATURES]
    assert np.allclose(out.loc[1, "spectacle"], 100 * out.loc[1, pcols].mean())


def test_each_medal_on_handmade_race_and_fixed_order():
    # Гонка 6 совпадает со всеми признаками медалей; остальные — фон для перцентилей окна.
    rounds = range(1, 11)
    facts = _facts([{"season": 2020, "round": r,
                     "gap12_s": 0.5 if r == 6 else 3.0,
                     "winner_grid": 8.0 if r == 6 else 1.0} for r in rounds])
    spect = pd.DataFrame({"season": 2020, "round": list(rounds),
                          "spectacle_pct": [0.95 if r == 6 else 0.1 for r in rounds]})
    sig = pd.DataFrame({"season": 2020, "round": list(rounds),
                        "sig": [1.0 if r == 6 else 0.0 for r in rounds]})
    dec = pd.DataFrame({"season": 2020, "round": list(rounds),
                        "decider_drivers": [r == 6 for r in rounds],
                        "decider_teams": [r == 6 for r in rounds]})
    wet = _wet([(2020, r, r == 6) for r in rounds])
    maiden = pd.DataFrame({"season": [2020], "round": [6], "driver_id": ["a"]})
    out = race_medals(facts, spect, sig, sig, dec, wet, maiden).set_index("round")
    assert out.loc[6, "medals"] == ["title", "cup", "spectacle", "turning",
                                    "photo", "rain", "charge", "maiden"]
    assert out.loc[1, "medals"] == []


def test_medal_thresholds_are_strict():
    # Ровно секунда — не фотофиниш, 6-е место на старте — не «заряд», 0,9 перцентиля — граница.
    facts = _facts([{"season": 2020, "round": 1, "gap12_s": 1.0, "winner_grid": 6.0},
                    {"season": 2020, "round": 2, "gap12_s": 1.001, "winner_grid": 7.0}])
    spect = pd.DataFrame({"season": 2020, "round": [1, 2], "spectacle_pct": [0.9, 0.899]})
    sig = pd.DataFrame({"season": 2020, "round": [1, 2], "sig": [0.0, 0.0]})
    dec = pd.DataFrame({"season": 2020, "round": [1, 2],
                        "decider_drivers": [False, False], "decider_teams": [False, False]})
    wet = _wet([(2020, 1, False), (2020, 2, False)])
    maiden = pd.DataFrame({"season": pd.Series(dtype=int), "round": pd.Series(dtype=int),
                           "driver_id": pd.Series(dtype=object)})
    out = race_medals(facts, spect, sig, sig, dec, wet, maiden).set_index("round")
    # 0,9 — уже верхние 10%; граница включается. У гонки 1 нет photo и charge.
    assert out.loc[1, "medals"] == ["spectacle"]
    assert out.loc[2, "medals"] == ["charge"]


def test_first_wins_uses_whole_history_and_our_mapping(tmp_path):
    # Победа до 1996-го не делает первую в сезоне победу первой в карьере.
    results = pd.DataFrame([
        {"year": 1994, "round": 1, "driverId": "early", "positionNumber": 1.0},
        {"year": 1996, "round": 3, "driverId": "early", "positionNumber": 1.0},
        {"year": 1996, "round": 5, "driverId": "mid", "positionNumber": 1.0},
        {"year": 1997, "round": 2, "driverId": "mid", "positionNumber": 1.0},
        {"year": 1997, "round": 4, "driverId": "late", "positionNumber": 1.0},
    ])
    archive = tmp_path / "f1db-csv.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("f1db-races-race-results.csv", results.to_csv(index=False))
    careers = pd.DataFrame({"f1db_id": ["early", "mid", "late"],
                            "driver_id": ["e", "m", "l"]})
    out = first_wins(archive, careers).sort_values(["season", "round"]).reset_index(drop=True)
    assert out.to_dict("records") == [
        {"season": 1996, "round": 5, "driver_id": "m"},
        {"season": 1997, "round": 4, "driver_id": "l"},
    ]
