"""Файл сезона для страницы разбора гонки: формат читается обратно и проверки его ловят.

Синтетические данные маленькие: проверяется контракт файла (обёртка window.F1_RACES),
указатель гонок и то, что проверки перед публикацией не пропускают сломанные шансы и победителя.
"""
import pandas as pd

from rating_f1.checks import races_problems, read_season_file
from rating_f1.export import RACE_COLS, _index_entry, season_text
from rating_f1.race_analysis import RACE_GROUPS


def _row(driver, team, grid, finish, score):
    values = {
        "driver": driver, "team": team, "grid": grid, "finish": finish,
        "category": "finished", "detail": "Finished", "points": 25.0 if finish == 1 else 18.0,
        "base_points": 25.0 if finish == 1 else 18.0, "exp_pos": 2.0, "exp_points": 18.0,
        "points_above_car": 5.0, "quali_pos": float(grid), "quali_gap": 0.0, "pace_gap": -1.0,
        "lap1_gain": 0.0, "passes_made": 1.0, "passes_lost": 0.0, "pit_stops": 1.0,
        "penalty_s": None, "mate_quali": 0.1, "mate_pace": -0.2, "mate_finish": 1.0,
        "partial": False, "nocar": 1.0, "score": score,
    }
    return [values[col] for col in RACE_COLS]


def _season_payload():
    """Одна гонка сезона 2024: «a» финиширует первым, шансы в сумме 1."""
    return {
        "season": 2024, "drivers": ["a", "b"], "teams": ["x", "y"],
        "groups": RACE_GROUPS, "cols": RACE_COLS,
        "races": [{
            "round": 1, "name": "Гран-при", "date": "2024-03-01", "circuit": "circuit",
            "facts": {"overtakes": 3}, "spectacle": {"index": 55.0, "pct": 0.8, "rank": 1,
                                                     "parts": {"overtakes": 0.8}},
            "sig": {"drivers": 0.2, "teams": 0.1}, "medals": ["spectacle"],
            "weather": {"wet": False, "checked": True, "precip_mm": 0.0},
            "heroes": {"hero": 0, "disappointment": 1, "underrated": None, "dotd": 0},
            "rows": [_row(0, 0, 1, 1, 80.0), _row(1, 1, 2, 2, 65.0)],
            "g": [[0.1] * len(RACE_GROUPS), [-0.1] * len(RACE_GROUPS)],
            "waterfall": [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]],
            "laps": {"pos": [[1, 1], [2, 2]], "gap": [[0.0, 0.0], [1.2, 1.3]], "pit": [[], [2]]},
            "champ": {"drivers": [[0, None, 0.0, 1, 25.0], [1, None, 0.0, 2, 18.0]],
                      "teams": [[0, None, 0.0, 1, 25.0], [1, None, 0.0, 2, 18.0]]},
            "odds": {"drivers": [[0, 0.5, 0.6], [1, 0.5, 0.4]],
                     "teams": [[0, 0.5, 0.5], [1, 0.5, 0.5]]},
        }],
    }


def _meta_index():
    meta = {"scopes": ["all", "2024"], "season_races": {"2024": {"completed": 1, "scheduled": 1}}}
    index = {"2024": [[1, "a", 55.0, 0.2, ["spectacle"]]]}
    return meta, index


def test_season_file_reads_back(tmp_path):
    payload = _season_payload()
    path = tmp_path / "2024.js"
    path.write_text(season_text(2024, payload), encoding="utf-8")
    text = path.read_text(encoding="utf-8")
    assert text.startswith("window.F1_RACES = window.F1_RACES || {};\nwindow.F1_RACES[\"2024\"] = {")
    assert text.endswith("};\n")
    assert read_season_file(path) == payload


def test_races_problems_pass_good_season(tmp_path):
    payload = _season_payload()
    (tmp_path / "2024.js").write_text(season_text(2024, payload), encoding="utf-8")
    meta, index = _meta_index()
    assert races_problems(meta, index, tmp_path) == []


def test_races_problems_catch_broken_season(tmp_path):
    payload = _season_payload()
    race = payload["races"][0]
    race["odds"]["drivers"] = [[0, 0.5, 0.9], [1, 0.5, 0.4]]      # сумма «после» 1,3
    race["rows"][0][RACE_COLS.index("finish")] = 2                  # победитель в файле — «b»
    race["rows"][1][RACE_COLS.index("finish")] = 1
    race["rows"][0][RACE_COLS.index("score")] = 120.0               # балл вне шкалы
    (tmp_path / "2024.js").write_text(season_text(2024, payload), encoding="utf-8")
    meta, index = _meta_index()
    found = " | ".join(races_problems(meta, index, tmp_path))
    for text in ("сумма шансов на титул", "в указателе победитель a, в файле b", "score вне 0–100"):
        assert text in found


def test_races_problems_require_file_and_index(tmp_path):
    meta, index = _meta_index()
    found = " | ".join(races_problems(meta, {}, tmp_path))
    assert "нет записи в указателе для сезона 2024" in found
    assert "нет файла сезона 2024" in found


def _finished(pairs):
    return pd.DataFrame(pairs, columns=["driver_id", "finish_pos"])


def test_index_entry_podium_and_date_two_seasons():
    """Два сезона по две гонки: подиум по местам, дата ГГГГ-ММ-ДД, пропуск — null."""
    seasons = {
        2023: [([("a", 1), ("b", 2), ("c", 3)], "2023-03-05"),
               ([("c", 1), ("a", 2), ("b", 3)], "2023-03-19")],
        2024: [([("x", 1), ("y", 2), ("z", 3)], "2024-03-02"),
               ([("y", 1), ("z", 3)], "2024-03-09")],
    }
    for season, races in seasons.items():
        assert len(races) == 2
        for rnd, (pairs, date) in enumerate(races, start=1):
            entry = _index_entry(rnd, _finished(pairs), 55.0, 0.2, ["spectacle"], date)
            assert len(entry) == 7
            assert entry[:2] == [rnd, next(d for d, place in pairs if place == 1)]
            assert entry[2:5] == [55.0, 0.2, ["spectacle"]]
            expected = [next((d for d, place in pairs if place == position), None)
                        for position in (1, 2, 3)]
            assert entry[5] == expected
            assert entry[6] == date
            assert entry[6].startswith(str(season))
    # нет второго места: он остаётся null, а третий не съезжает на его место
    incomplete = _index_entry(2, _finished([("y", 1), ("z", 3)]), None, 0.0, [], "2024-03-09")
    assert incomplete[5] == ["y", None, "z"]


def test_races_problems_check_podium_and_date(tmp_path):
    payload = _season_payload()
    (tmp_path / "2024.js").write_text(season_text(2024, payload), encoding="utf-8")
    meta, index = _meta_index()
    index["2024"][0].extend([["a", "b", None], "2024-03-01"])
    assert races_problems(meta, index, tmp_path) == []
    index["2024"][0][5] = ["ghost", "a", None]
    index["2024"][0][6] = "01.03.2024"
    found = " | ".join(races_problems(meta, index, tmp_path))
    assert "в подиуме пилот ghost" in found
    assert "первый на подиуме ghost, победитель a" in found
    assert "дата в указателе '01.03.2024'" in found
