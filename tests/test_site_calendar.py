"""Календарь сезона и команды победителей для страниц сайта: выгрузка и проверка данных."""
import pandas as pd

from rating_f1.checks import calendar_problems
from rating_f1.export import season_calendar, winner_teams


def _races():
    return pd.DataFrame({
        "season": [2025, 2025, 2026, 2026, 2026], "round": [1, 2, 1, 2, 3],
        "date": ["2025-03-16", "2025-03-23", "2026-03-08", "2026-03-15", "2026-03-29"],
        "circuit_id": ["albert_park", "shanghai", "albert_park", "shanghai", "suzuka"]})


def test_calendar_keeps_future_rounds_of_the_last_season():
    """В календаре — весь последний сезон, а трасса взята из F1DB, если она там есть."""
    info = pd.DataFrame({"season": [2026, 2026], "round": [1, 2], "circuit": ["melbourne", "shanghai"]})
    assert season_calendar(_races(), info) == {"2026": [
        [1, "2026-03-08", "melbourne"], [2, "2026-03-15", "shanghai"], [3, "2026-03-29", "suzuka"]]}
    assert season_calendar(_races().iloc[:0], info) == {}


def test_winner_teams_take_the_first_place_of_races_only():
    results = pd.DataFrame({
        "season": [2026, 2026, 2026, 2026], "round": [1, 1, 1, 2],
        "session": ["R", "R", "S", "R"], "position": [1, 2, 1, 1],
        "constructor_id": ["mercedes", "ferrari", "mclaren", "red_bull"]})
    assert winner_teams(results) == {"2026": {"1": "mercedes", "2": "red_bull"}}


def test_calendar_problems_report_bad_rows():
    meta = {"season_races": {"2026": {"completed": 1, "scheduled": 2}},
            "calendar": {"2026": [[1, "2026-03-15", "shanghai"], [2, "08.03.2026", ""]]}}
    found = " | ".join(calendar_problems(meta))
    assert "дата '08.03.2026'" in found and "нет трассы" in found
    good = dict(meta, calendar={"2026": [[1, "2026-03-08", "melbourne"], [2, "2026-03-15", "shanghai"]]})
    assert calendar_problems(good) == []
    short = dict(meta, calendar={"2026": [[1, "2026-03-08", "melbourne"]]})
    assert "этапов 1, в сезоне 2" in " | ".join(calendar_problems(short))
    assert calendar_problems({}) == []
