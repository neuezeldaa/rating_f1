"""Разбор гонки по кругам: лидеры, борьба, сходы и разложение смены позиции.

Синтетические круги проходят через настоящий mark_laps — проверяем не форму таблиц, а смысл:
обгон за лидерство на трассе, смена лидера из-за пит-стопа, сход впереди идущего и тождество
разложения «старт → финиш».

Ниже — оценка пилота за гонку: знаки сравнения с напарником, правила сходов, шкала и герои дня.
Данные маленькие и собранные вручную: проверяется смысл правил, а не совпадение с реальностью.
"""
import numpy as np
import pandas as pd

from rating_f1.features.laps import mark_laps, overtakes, passes_by_lap
from rating_f1.race_analysis import (RACE_GROUPS, position_waterfall, race_facts, race_heroes,
                                     race_scores)


def _laps(positions, times=None):
    """Круги: positions — {пилот: [место на круге 1, 2, …]}, None — круг не проехал."""
    rows = []
    for driver, seq in positions.items():
        for lap, place in enumerate(seq, start=1):
            if place is None or pd.isna(place):
                continue
            ms = 90000 if times is None else (times[driver] if not isinstance(times[driver], list)
                                               else times[driver][lap - 1])
            rows.append((2020, 1, driver, lap, int(place), int(ms)))
    return pd.DataFrame(rows, columns=["season", "round", "driver_id", "lap", "position", "lap_ms"])


def _pits(*stops):
    return pd.DataFrame([(2020, 1, driver, lap, 20000) for driver, lap in stops],
                        columns=["season", "round", "driver_id", "lap", "pit_ms"])


def _marked(positions, times=None, stops=()):
    return mark_laps(_laps(positions, times), _pits(*stops))


def _records(grid, finish, category=None, times=None):
    """Старты пилота: решётка, классификация и категория схода."""
    rows = []
    for driver in grid:
        rows.append({
            "season": 2020, "round": 1, "driver_id": driver,
            "grid_pos": float(grid[driver]),
            "finish_pos": np.nan if finish.get(driver) is None else float(finish[driver]),
            "category": (category or {}).get(driver, "finished"),
            "crash": False, "status_detail": "", "overtakes_made": 0.0, "pit_stops": 1.0,
        })
    return pd.DataFrame(rows)


def _results(order, laps=6, times=None, lapped=()):
    rows = []
    for place, driver in enumerate(order, start=1):
        rows.append({
            "season": 2020, "round": 1, "driver_id": driver, "position": place,
            "position_text": str(place), "grid": place, "laps": laps,
            "time_ms": np.nan if driver in lapped else (times or {}).get(driver, 100000.0 + place * 500),
            "session": "R",
        })
    return pd.DataFrame(rows)


def _assert_identity(waterfall):
    """grid − finish = lap1 + passes + own_pits + retirements + other + penalties."""
    full = waterfall[waterfall["finish_pos"].notna() & waterfall["grid_pos"].notna()
                     & waterfall["last_lap_pos"].notna() & waterfall["lap1"].notna()]
    total = full[["lap1", "passes", "own_pits", "retirements", "other", "penalties"]].sum(axis=1)
    assert np.allclose(full["grid_pos"] - full["finish_pos"], total)


def test_overtake_for_lead_on_track():
    # B обгоняет A за лидерство на 4-м круге: смена лидера на трассе, а не в боксах.
    positions = {"a": [1, 1, 1, 2, 2, 2], "b": [2, 2, 2, 1, 1, 1],
                 "c": [3, 3, 3, 3, 3, 3], "d": [4, 4, 4, 4, 4, 4]}
    marked = _marked(positions)
    facts = race_facts(marked, _records({"a": 1, "b": 2, "c": 3, "d": 4},
                                        {"b": 1, "a": 2, "c": 3, "d": 4}),
                       _results(["b", "a", "c", "d"]))
    row = facts.iloc[0]
    assert row["leaders"] == 2
    assert row["lead_changes"] == 1
    assert row["lead_changes_track"] == 1
    per_lap = passes_by_lap(marked)
    got = per_lap[(per_lap["driver_id"] == "b") & (per_lap["lap"] == 4)]["made"].item()
    assert got == 1


def test_lead_change_from_pit_stop():
    # A был впереди, но на 3-м круге заехал в боксы и на 4-м отдал лидерство: смена не на трассе.
    positions = {"a": [1, 1, 1, 2, 2], "b": [2, 2, 2, 1, 1], "c": [3, 3, 3, 3, 3]}
    marked = _marked(positions, stops=(("a", 3),))
    records = _records({"a": 1, "b": 2, "c": 3}, {"b": 1, "a": 2, "c": 3})
    facts = race_facts(marked, records, _results(["b", "a", "c"], laps=5))
    row = facts.iloc[0]
    assert row["lead_changes"] == 1
    assert row["lead_changes_track"] == 0

    waterfall = position_waterfall(marked, records).set_index("driver_id")
    assert waterfall.loc["a", "own_pits"] == -1     # потерял позицию на собственном пит-стопе
    assert waterfall.loc["b", "other"] == 1         # поднялся из-за чужого пит-стопа
    _assert_identity(position_waterfall(marked, records))


def test_retirement_ahead_gives_position():
    # D шёл третьим и сошёл после 4-го круга: C поднялся с 4-го на 3-е — это не обгон.
    positions = {"a": [1, 1, 1, 1, 1], "b": [2, 2, 2, 2, 2],
                 "c": [4, 4, 4, 4, 3], "d": [3, 3, 3, 3, None]}
    marked = _marked(positions)
    records = _records({"a": 1, "b": 2, "d": 3, "c": 4}, {"a": 1, "b": 2, "c": 3, "d": None},
                       category={"d": "driver_error"})
    waterfall = position_waterfall(marked, records).set_index("driver_id")
    assert waterfall.loc["c", "retirements"] == 1
    assert waterfall.loc["c", "passes"] == 0
    _assert_identity(position_waterfall(marked, records))


def test_waterfall_identity_with_pit_pass_and_retirement():
    # B обогнал A, C потерял место на пит-стопе, но вернул его после схода D.
    positions = {"a": [1, 1, 1, 2, 2, 2], "b": [2, 2, 2, 1, 1, 1],
                 "c": [3, 3, 3, 3, 4, 3], "d": [4, 4, 4, 4, 3, None]}
    marked = _marked(positions, stops=(("c", 5),))
    records = _records({"a": 1, "b": 2, "c": 3, "d": 4}, {"b": 1, "a": 2, "c": 3, "d": None},
                       category={"d": "mechanical"})
    waterfall = position_waterfall(marked, records).set_index("driver_id")
    assert waterfall.loc["b", "passes"] == 1
    assert waterfall.loc["a", "passes"] == -1
    assert waterfall.loc["c", "own_pits"] == -1
    assert waterfall.loc["c", "retirements"] == 1
    _assert_identity(position_waterfall(marked, records))


def test_passes_by_lap_sums_to_overtakes():
    positions = {"a": [1, 1, 1, 2, 2, 2], "b": [2, 2, 2, 1, 1, 1],
                 "c": [3, 3, 3, 3, 4, 3], "d": [4, 4, 4, 4, 3, None]}
    marked = _marked(positions, stops=(("c", 5),))
    per_lap = passes_by_lap(marked)
    agg = (per_lap.groupby(["season", "round", "driver_id"])[["made", "lost"]].sum()
           .reset_index().rename(columns={"made": "made", "lost": "lost"}))
    ov = overtakes(marked).rename(columns={"overtakes_made": "made", "overtakes_lost": "lost"})
    cmp = agg.merge(ov, on=["season", "round", "driver_id"], suffixes=("_lap", "_tot"))
    assert (cmp["made_lap"] == cmp["made_tot"]).all()
    assert (cmp["lost_lap"] == cmp["lost_tot"]).all()


def test_gap12_and_lapped_second():
    positions = {"a": [1, 1, 1], "b": [2, 2, 2], "c": [3, 3, 3]}
    marked = _marked(positions)
    records = _records({"a": 1, "b": 2, "c": 3}, {"a": 1, "b": 2, "c": 3})
    facts = race_facts(marked, records, _results(["a", "b", "c"], laps=3,
                                                 times={"a": 100000.0, "b": 101234.0, "c": 102000.0}))
    assert abs(facts.iloc[0]["gap12_s"] - 1.234) < 1e-9
    assert not facts.iloc[0]["p2_lapped"]

    # Второй отстал на круг — времени финиша нет, отрыв неизвестен.
    facts = race_facts(marked, records, _results(["a", "b", "c"], laps=3,
                                                 times={"a": 100000.0}, lapped=("b",)))
    assert np.isnan(facts.iloc[0]["gap12_s"])
    assert facts.iloc[0]["p2_lapped"]


def test_close_share_counts_second_within_a_second():
    # B отстаёт на 0.5 с за круг: на 2-м круге отрыв 1.0 с (в зоне атаки), на 3-м — 1.5 с.
    positions = {"a": [1, 1, 1], "b": [2, 2, 2], "c": [3, 3, 3]}
    marked = _marked(positions, times={"a": 90000, "b": 90500, "c": 92000})
    records = _records({"a": 1, "b": 2, "c": 3}, {"a": 1, "b": 2, "c": 3})
    row = race_facts(marked, records, _results(["a", "b", "c"], laps=3)).iloc[0]
    # Пилото-круги L ≥ 2 с местом ≥ 2: B и C на 2-м и 3-м кругах — 4 штуки. В секунде до впереди
    # идущего B только на 2-м круге (1 из 4), а борьба за лидерство была на 2-м круге — 2 из 4.
    assert abs(row["close_share"] - 0.25) < 1e-9
    assert abs(row["lead_fight_share"] - 0.5) < 1e-9


def test_shuffle_is_spearman_within_each_race():
    # Ранги финиша — внутри гонки: в общей таблице места 8–10 встречаются реже, чем 1–7, и по общим
    # рангам полностью перевёрнутая гонка дала бы корреляцию не ровно −1.
    small = {d: i for i, d in enumerate("abcdefg", start=1)}
    big = {d: i for i, d in enumerate("abcdefghij", start=1)}
    recs = pd.concat([_records(small, small),
                      _records(big, {d: 11 - i for d, i in big.items()}).assign(round=2)], ignore_index=True)
    laps = pd.concat([_laps({d: [i] * 6 for d, i in small.items()}),
                      _laps({d: [11 - i] * 6 for d, i in big.items()}).assign(round=2)], ignore_index=True)
    res = pd.concat([_results(list(small)), _results(list(big)[::-1]).assign(round=2)], ignore_index=True)
    facts = race_facts(mark_laps(laps, _pits()), recs, res).set_index("round")
    assert abs(facts.loc[1, "shuffle"]) < 1e-9
    assert abs(facts.loc[2, "shuffle"] - 2.0) < 1e-9


# --- Оценка пилота за гонку ------------------------------------------------------------------


def _season_start(rnd, driver, pos, **over):
    """Старт синтетического сезона: место в гонке задаёт все признаки, лишнее — через over."""
    row = {
        "season": 2020, "round": rnd, "driver_id": driver,
        "constructor_id": "team_" + driver, "category": "finished",
        "base_points": {1: 25.0, 2: 18.0, 3: 15.0, 4: 12.0}[pos],
        "finish_pos": float(pos),
        "points_above_car": 5.0 - 3.0 * pos,
        "pos_above_car": 2.5 - 1.5 * pos,
        "quali_gap": 0.1 * (pos - 1),
        "quali_pos": float(pos),
        "pace_gap": -2.0 + 1.0 * pos,
        "consistency": 0.1 * pos,
        "lap1_vs_exp": 2.0 - pos,
        "gain_vs_exp": 1.5 - pos,
        "overtakes_made": float(4 - pos),
        "overtakes_lost": float(pos - 1),
        "crash": pos == 4,
        "collisions_caused": 0.0,
        "penalty_other": pos == 3,
        "dotd": driver == "a" and rnd == 2,
    }
    row.update(over)
    return row


def _season_records(rounds=3):
    """Три гонки по четыре пилота: a лучший по всем признакам, d — худший."""
    return pd.DataFrame([_season_start(rnd, driver, pos) for rnd in range(1, rounds + 1)
                         for pos, driver in enumerate("abcd", start=1)])


def _no_pairs():
    """Пустые таблицы напарников: каждый пилот в своей команде."""
    pairs = pd.DataFrame({
        "season": pd.Series(dtype=int), "round": pd.Series(dtype=int),
        "driver_a": pd.Series(dtype=object), "driver_b": pd.Series(dtype=object),
        "gap_pct": pd.Series(dtype=float), "valid": pd.Series(dtype=bool),
    })
    duels = pairs.assign(session=pd.Series(dtype=object), outcome=pd.Series(dtype=float))
    return pairs, pairs.copy(), duels


def _pair_records():
    """Две гонки, две команды по два пилота: a и b за t1, c и d за t2."""
    return pd.DataFrame([
        _season_start(rnd, driver, pos, constructor_id=team)
        for rnd in (1, 2)
        for pos, driver, team in ((1, "a", "t1"), (2, "b", "t1"), (3, "c", "t2"), (4, "d", "t2"))
    ])


def test_teammate_features_have_correct_signs():
    # gap_pct > 0 — A медленнее, outcome = 1 — A выше: пилоту достаётся «насколько быстрее он сам».
    quali = pd.DataFrame([
        {"season": 2020, "round": rnd, "driver_a": "a", "driver_b": "b", "gap_pct": 0.4, "valid": True}
        for rnd in (1, 2)
    ] + [
        {"season": 2020, "round": rnd, "driver_a": "c", "driver_b": "d", "gap_pct": -0.6, "valid": True}
        for rnd in (1, 2)
    ])
    pace = pd.DataFrame([
        {"season": 2020, "round": rnd, "driver_a": "a", "driver_b": "b", "gap_pct": -0.2, "valid": True}
        for rnd in (1, 2)
    ] + [
        {"season": 2020, "round": rnd, "driver_a": "c", "driver_b": "d", "gap_pct": 0.3, "valid": True}
        for rnd in (1, 2)
    ])
    duels = pd.DataFrame([
        {"season": 2020, "round": rnd, "session": "R", "driver_a": "a", "driver_b": "b",
         "outcome": 1.0, "valid": True} for rnd in (1, 2)
    ] + [
        {"season": 2020, "round": rnd, "session": "R", "driver_a": "c", "driver_b": "d",
         "outcome": 0.0, "valid": True} for rnd in (1, 2)
    ])
    scores = race_scores(_pair_records(), quali, pace, duels).set_index(["season", "round", "driver_id"])
    first = scores.loc[(2020, 1)]
    assert first.loc["a", "mate_quali"] == -0.4 and first.loc["b", "mate_quali"] == 0.4
    assert first.loc["c", "mate_quali"] == 0.6 and first.loc["d", "mate_quali"] == -0.6
    assert first.loc["a", "mate_pace"] == 0.2 and first.loc["b", "mate_pace"] == -0.2
    assert first.loc["c", "mate_pace"] == -0.3 and first.loc["d", "mate_pace"] == 0.3
    assert first.loc["a", "mate_finish"] == 1.0 and first.loc["b", "mate_finish"] == 0.0
    assert first.loc["c", "mate_finish"] == 0.0 and first.loc["d", "mate_finish"] == 1.0


def test_no_fault_retirement_clears_result_features():
    # Поломка: результат не сравниваем (даже если в записи остались нули), оцениваем часть гонки.
    records = pd.DataFrame([
        _season_start(1, "a", 1),
        _season_start(1, "b", 2),
        _season_start(1, "c", 3, category="mechanical", base_points=0.0, finish_pos=np.nan,
                      points_above_car=0.0, pos_above_car=0.0, gain_vs_exp=0.0),
        _season_start(1, "d", 4),
    ])
    row = race_scores(records, *_no_pairs()).set_index("driver_id").loc["c"]
    assert row["partial"]
    for col in ("base_points", "finish_pos", "points_above_car", "pos_above_car", "gain_vs_exp"):
        assert pd.isna(row[col])
    assert pd.notna(row["quali_pos"])      # квалификация остаётся
    assert pd.notna(row["lap1_vs_exp"])    # и первый круг


def test_own_error_counts_zero_points():
    # Своя ошибка — результат пилота: очки обнуляются, «очки сверх машины» считаются, места нет.
    records = pd.DataFrame([
        _season_start(1, "a", 1),
        _season_start(1, "b", 2),
        _season_start(1, "c", 3, category="driver_error", base_points=4.0, finish_pos=8.0,
                      points_above_car=-7.0, pos_above_car=0.5),
        _season_start(1, "d", 4),
    ])
    row = race_scores(records, *_no_pairs()).set_index("driver_id").loc["c"]
    assert not row["partial"]
    assert row["base_points"] == 0.0
    assert pd.isna(row["finish_pos"])
    assert row["points_above_car"] == -7.0


def test_best_in_every_feature_scores_highest():
    scores = race_scores(_season_records(), *_no_pairs())
    for rnd in (1, 2, 3):
        race = scores[scores["round"] == rnd]
        assert race.loc[race["score"].idxmax(), "driver_id"] == "a"
    assert scores["score"].between(0, 100).all()
    assert scores["score"].notna().all()


def test_group_scores_centered_within_season():
    scores = race_scores(_season_records(), *_no_pairs())
    for group in RACE_GROUPS:
        col = scores[f"g_{group}"]
        if col.notna().any():
            assert abs(col.mean()) < 1e-9


def test_hero_rules_on_handmade_race():
    scores = pd.DataFrame([
        # Гонка 1: герой — a, разочарование — b (проиграл напарнику и хуже всех по очкам
        # сверх машины), недооценённый — d (лучший из тройки nocar, кто не на подиуме).
        {"season": 2020, "round": 1, "driver_id": "a", "nocar": 2.0, "score": 80.0, "partial": False,
         "points_above_car": 5.0, "mate_finish": 1.0, "finish_pos": 1.0, "dotd": False},
        {"season": 2020, "round": 1, "driver_id": "b", "nocar": 1.0, "score": 60.0, "partial": False,
         "points_above_car": -4.0, "mate_finish": 0.0, "finish_pos": 2.0, "dotd": True},
        {"season": 2020, "round": 1, "driver_id": "c", "nocar": -1.0, "score": 40.0, "partial": False,
         "points_above_car": -3.0, "mate_finish": np.nan, "finish_pos": 5.0, "dotd": False},
        {"season": 2020, "round": 1, "driver_id": "d", "nocar": 1.5, "score": 70.0, "partial": False,
         "points_above_car": 1.0, "mate_finish": 1.0, "finish_pos": 6.0, "dotd": False},
        {"season": 2020, "round": 1, "driver_id": "e", "nocar": 0.2, "score": 50.0, "partial": True,
         "points_above_car": np.nan, "mate_finish": np.nan, "finish_pos": np.nan, "dotd": False},
        # Гонка 2: равный nocar — герой по большему score; все кандидаты на подиуме, поэтому
        # недооценённого нет; ни у кого нет отрицательных очков сверх машины — нет разочарования.
        {"season": 2020, "round": 2, "driver_id": "f", "nocar": 1.0, "score": 60.0, "partial": False,
         "points_above_car": 2.0, "mate_finish": 1.0, "finish_pos": 1.0, "dotd": False},
        {"season": 2020, "round": 2, "driver_id": "g", "nocar": 1.0, "score": 55.0, "partial": False,
         "points_above_car": 1.0, "mate_finish": 0.0, "finish_pos": 2.0, "dotd": False},
        {"season": 2020, "round": 2, "driver_id": "h", "nocar": 0.0, "score": 50.0, "partial": False,
         "points_above_car": 0.0, "mate_finish": 1.0, "finish_pos": 3.0, "dotd": False},
        # Гонка 3: partial-пилот выше по nocar, но не может быть ни героем, ни недооценённым;
        # герой j не на подиуме — недооценённым он быть не может, а k на подиуме: недооценённого нет.
        {"season": 2020, "round": 3, "driver_id": "i", "nocar": 2.0, "score": 70.0, "partial": True,
         "points_above_car": np.nan, "mate_finish": np.nan, "finish_pos": np.nan, "dotd": False},
        {"season": 2020, "round": 3, "driver_id": "j", "nocar": 1.0, "score": 55.0, "partial": False,
         "points_above_car": -1.0, "mate_finish": 0.0, "finish_pos": 4.0, "dotd": False},
        {"season": 2020, "round": 3, "driver_id": "k", "nocar": 0.5, "score": 52.0, "partial": False,
         "points_above_car": 1.0, "mate_finish": 1.0, "finish_pos": 1.0, "dotd": False},
        # Гонка 4: герой l финишировал шестым — недооценённым становится следующий, m.
        {"season": 2020, "round": 4, "driver_id": "l", "nocar": 2.0, "score": 75.0, "partial": False,
         "points_above_car": 6.0, "mate_finish": 1.0, "finish_pos": 6.0, "dotd": False},
        {"season": 2020, "round": 4, "driver_id": "m", "nocar": 1.5, "score": 65.0, "partial": False,
         "points_above_car": 3.0, "mate_finish": 1.0, "finish_pos": 7.0, "dotd": False},
        {"season": 2020, "round": 4, "driver_id": "n", "nocar": 1.0, "score": 70.0, "partial": False,
         "points_above_car": 0.0, "mate_finish": 1.0, "finish_pos": 1.0, "dotd": False},
    ])
    heroes = race_heroes(scores).set_index("round")
    assert heroes.loc[1, "hero"] == "a"
    assert heroes.loc[1, "disappointment"] == "b"
    assert heroes.loc[1, "underrated"] == "d"
    assert heroes.loc[1, "dotd"] == "b"
    assert heroes.loc[2, "hero"] == "f"
    assert heroes.loc[2, "disappointment"] is None
    assert heroes.loc[2, "underrated"] is None
    assert heroes.loc[2, "dotd"] is None
    assert heroes.loc[3, "hero"] == "j"
    assert heroes.loc[3, "underrated"] is None
    assert heroes.loc[4, "hero"] == "l"
    assert heroes.loc[4, "underrated"] == "m"
