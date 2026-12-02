"""Ожидание места по темпу машины и старту: смысл правил на синтетике и проверка на данных.

Синтетика — минимум два сезона и две гонки в каждом: ошибка «место машины по всей таблице
вместо гонки» или «сезон попал в свою же модель» на одной гонке не видна. Рядом — проверка
на настоящих данных data/f1.duckdb (пропускается, если базы нет): ожидание должно быть точнее
«финиш = старт» и прежней оценки по уровню машины.
"""
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from rating_f1.race_expect import car_places, expectations

TEAMS = ["a", "b", "c", "d"]
DB = Path(__file__).resolve().parents[1] / "data" / "f1.duckdb"


def _race(season, rnd, gaps, order, grid=None, finish_values=None, dnf=()):
    """Одна гонка: по два пилота на команду; порядок финиша — order, решётка — grid.

    gaps — {команда: car_gap}; finish_values — {пилот: место}, если оно не по порядку order
    (нужно для обрезки ожидания); dnf — пилоты, которые сошли (места на финише нет), но машина
    в порядке сил этапа всё равно участвует. По умолчанию место на решётке равно месту на финише.
    """
    grid = grid or {}
    finish_values = finish_values or {}
    rows = []
    for team, gap in gaps.items():
        for k in (1, 2):
            driver = f"{team}{k}"
            place = finish_values.get(driver, order.index(driver) + 1 if driver in order else np.nan)
            retired = driver in dnf
            rows.append({
                "season": season, "round": rnd, "driver_id": driver,
                "constructor_id": team, "grid": float(grid.get(driver, place)),
                "finish_pos": np.nan if retired else float(place),
                "category": "mechanical" if retired else "finished",
                "car_gap": float(gap), "exp_pos": 4.0,
            })
    return pd.DataFrame(rows)


def _season(season, races):
    """Две (или больше) гонки сезона: races — [(этап, gaps, order, grid, finish_values)]."""
    return pd.concat([_race(season, rnd, gaps, order, grid, finish)
                      for rnd, gaps, order, grid, finish in races], ignore_index=True)


def _order():
    return ["a1", "a2", "b1", "b2", "c1", "c2", "d1", "d2"]


def _rank(out, records, season, rnd, team):
    """Место машины команды в гонке из результата expectations."""
    index = records[(records["season"] == season) & (records["round"] == rnd)
                    & (records["constructor_id"] == team)].index[0]
    return out.loc[index, "car_rank"]


def _synthetic():
    """Два сезона по две гонки; порядок сил в гонках разный."""
    rows = []
    for season in (2018, 2019):
        rows.append(_season(season, [
            (1, {"a": 0.0, "b": 1.0, "c": 2.0, "d": 3.0}, _order(), None, None),
            (2, {"a": 3.0, "b": 2.0, "c": 1.0, "d": 0.0}, _order()[::-1], None, None),
        ]))
    return pd.concat(rows, ignore_index=True)


def test_car_rank_is_computed_inside_each_race():
    """Место машины — внутри гонки: лидер одной гонки не тянет за собой другую."""
    records = _synthetic()
    out, _ = expectations(records)
    # В первой гонке быстрее всех a, в второй — d: порядок меняется от гонки к гонке.
    assert _rank(out, records, 2018, 1, "a") == 1
    assert _rank(out, records, 2018, 1, "d") == 4
    assert _rank(out, records, 2018, 2, "d") == 1
    assert _rank(out, records, 2018, 2, "a") == 4
    # Напарники на одной машине делят место.
    assert _rank(out, records, 2018, 1, "b") == 2
    assert _rank(out, records, 2019, 2, "b") == 3


def test_car_rank_counts_cars_that_did_not_finish():
    """Порядок сил — по всем машинам этапа: сошедшая машина место занимает и не сжимает чужие."""
    gaps = {"a": 0.0, "b": 1.0, "c": 2.0, "d": 3.0}
    records = pd.concat([
        _race(2018, 1, gaps, _order(), dnf=("b1", "b2")),
        _race(2018, 2, gaps, _order(), dnf=("b1", "b2")),
        _race(2019, 1, gaps, _order(), dnf=("b1", "b2")),
        _race(2019, 2, gaps, _order(), dnf=("b1", "b2")),
    ], ignore_index=True)
    places = car_places(records).set_index(["season", "round", "constructor_id"])["car_rank"]
    # b сошла, но по car_gap она вторая: d остаётся четвёртой, c — третьей.
    assert places.loc[(2018, 1, "b")] == 2
    assert places.loc[(2018, 1, "c")] == 3
    assert places.loc[(2018, 1, "d")] == 4


def test_car_without_car_gap_has_no_expectation():
    """У машины без данных о темпе нет ни места, ни ожидания; остальные строки считаются."""
    gaps = {"a": 0.0, "b": 1.0, "c": 2.0, "d": 3.0}
    missing = {"a": 0.0, "b": 1.0, "c": 2.0, "d": np.nan}
    records = pd.concat([
        _season(2018, [(1, gaps, _order(), None, None), (2, gaps, _order(), None, None)]),
        _season(2019, [(1, missing, _order(), None, None), (2, gaps, _order(), None, None)]),
    ], ignore_index=True)
    out, meta = expectations(records)
    lost = records[(records["season"] == 2019) & (records["round"] == 1)
                   & (records["constructor_id"] == "d")].index
    assert out.loc[lost, ["car_rank", "exp_car", "exp_finish"]].isna().all().all()
    assert out["exp_finish"].notna().sum() == len(records) - len(lost)
    assert meta["rows"] == len(records) - len(lost)   # строки без car_gap в проверку не входят
    assert out.loc[records.index.difference(lost), "exp_finish"].notna().all()


def test_season_is_not_used_in_its_own_model():
    """Модель последнего сезона обучена на соседнем сезоне, а не на самом себе."""
    records = _synthetic()
    out, meta = expectations(records)
    teams = records[["season", "round", "constructor_id", "car_gap"]].drop_duplicates()
    teams["car_rank"] = teams.groupby(["season", "round"])["car_gap"].rank(method="min")

    pool = records[(records["season"] == 2018) & records["finish_pos"].notna()]
    pool = pool.merge(teams[["season", "round", "constructor_id", "car_rank"]],
                      on=["season", "round", "constructor_id"], how="left")
    start = pool["grid"].where(pool["grid"] > 0, 8)
    y = pool["finish_pos"].to_numpy(float)
    coef, *_ = np.linalg.lstsq(np.column_stack(
        [np.ones(len(pool)), pool["car_rank"].to_numpy(float), start.to_numpy(float)]), y, rcond=None)
    assert meta["model"]["season"] == 2019
    assert meta["model"]["intercept"] == pytest.approx(coef[0], abs=1e-3)
    assert meta["model"]["car_rank"] == pytest.approx(coef[1], abs=1e-3)
    assert meta["model"]["grid"] == pytest.approx(coef[2], abs=1e-3)

    this = records[(records["season"] == 2019) & records["finish_pos"].notna()]
    this = this.merge(teams[["season", "round", "constructor_id", "car_rank"]],
                      on=["season", "round", "constructor_id"], how="left")
    expected = np.clip(coef[0] + coef[1] * this["car_rank"].to_numpy(float)
                       + coef[2] * this["grid"].to_numpy(float), 1, 8)
    assert np.allclose(out.loc[this.index, "exp_finish"], expected)


def test_pit_lane_start_counts_as_last():
    """Старт с пит-лейна (grid = 0) даёт то же ожидание, что последнее место на решётке."""
    base = {"a": 0.0, "b": 1.0, "c": 2.0, "d": 3.0}
    normal = pd.concat([
        _season(2018, [(1, base, _order(), None, None), (2, base, _order(), None, None)]),
        _season(2019, [(1, base, _order(), None, None), (2, base, _order(), None, None)]),
    ], ignore_index=True)
    pit = normal.copy()
    pit.loc[(pit["season"] == 2019) & (pit["round"] == 1) & (pit["driver_id"] == "d2"), "grid"] = 0.0

    out_normal, _ = expectations(normal)
    out_pit, _ = expectations(pit)
    index = normal[(normal["season"] == 2019) & (normal["round"] == 1)
                   & (normal["driver_id"] == "d2")].index[0]
    assert out_pit.loc[index, "exp_finish"] == pytest.approx(out_normal.loc[index, "exp_finish"])
    assert out_pit.loc[index, "exp_finish"] <= 8


def test_expectation_is_clipped_to_the_field():
    """Ожидание не выходит за [1, число стартовавших], даже если модель предсказала больше."""
    grid = {f"{team}{k}": float(2 * i + k) for i, team in enumerate(TEAMS) for k in (1, 2)}
    rows = []
    for season in (2018, 2019):
        for rnd in (1, 2):
            finish = {f"{team}{k}": 6.0 * i for i, team in enumerate(TEAMS) for k in (1, 2)}
            rows.append(_race(season, rnd, {"a": 0.0, "b": 1.0, "c": 2.0, "d": 3.0},
                              _order(), grid=grid, finish_values=finish))
    records = pd.concat(rows, ignore_index=True)
    out, _ = expectations(records)
    values = out[["exp_car", "exp_finish"]].dropna()
    assert values.to_numpy().min() >= 1
    assert values.to_numpy().max() <= 8
    # Машина d (место 4) по модели должна была финишировать 24-й — обрезано до поля.
    index = records[(records["season"] == 2019) & (records["round"] == 1)
                    & (records["constructor_id"] == "d")].index[0]
    assert out.loc[index, "exp_car"] == pytest.approx(8.0)


@pytest.mark.skipif(not DB.exists(), reason="нет данных data/f1.duckdb")
def test_real_data_expectation_beats_baselines():
    """На настоящих данных ожидание точнее «финиш = старт» и прежней оценки по уровню машины."""
    duckdb = pytest.importorskip("duckdb")
    frame = duckdb.connect(str(DB), read_only=True).sql(
        "select season, round, driver_id, constructor_id, grid, finish_pos, category, car_gap, exp_pos "
        "from race_records").df()
    out, meta = expectations(frame)
    errors = meta["error"]
    assert meta["rows"] > 8000
    assert errors["finish"] < errors["grid"] and errors["finish"] < errors["exp_pos"]
    starters = frame.groupby(["season", "round"])["driver_id"].transform("size")
    check = out.dropna()
    assert (check["exp_car"] >= 1).all() and (check["exp_car"] <= starters.loc[check.index] + 1e-6).all()
    assert (check["exp_finish"] >= 1).all() and (check["exp_finish"] <= starters.loc[check.index] + 1e-6).all()
    assert car_places(frame)["car_rank"].min() == 1
