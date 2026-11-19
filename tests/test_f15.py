"""F1.5: очки по нынешней системе, граница топа по Кубку конструкторов, пересчёт без топ-команд."""
import pandas as pd

from rating_f1 import f15


def _points(values):
    return pd.Series(values, index=[f"t{i}" for i in range(len(values))])


def test_boundary_is_biggest_drop_from_second_team():
    # как 2026 год: лидер далеко, но граница — между четвёртой и пятой командой
    rule = f15.boundary(_points([652, 510, 415, 398, 114, 69, 31]))
    assert rule["top"] == ["t0", "t1", "t2", "t3"]
    assert (rule["drop"], rule["after"], rule["next"]) == (284, "t3", "t4")
    assert rule["close"] is None


def test_lone_leader_does_not_make_a_one_team_top():
    # как 2023 год: огромный отрыв лидера не считается, граница — после пятой команды
    rule = f15.boundary(_points([849, 406, 404, 300, 279, 120, 28]))
    assert rule["top"] == ["t0", "t1", "t2", "t3", "t4"]
    assert rule["close"]["after"] == "t2"           # просадка после третьей — почти такая же


def test_top_has_two_to_five_teams():
    assert len(f15.boundary(_points([900, 800, 100, 90, 80, 70, 60]))["top"]) == 2
    assert len(f15.boundary(_points([900, 800, 700, 600, 500, 100, 90]))["top"]) == 5


def _results():
    """Два сезона: в 2030-м четыре гонки и спринт, в 2031-м пока две гонки."""
    rows = []
    order = ["a1", "a2", "b1", "b2", "c1", "c2"]
    team = {"a1": "a", "a2": "a", "b1": "b", "b2": "b", "c1": "c", "c2": "c"}
    for rnd in range(1, 5):
        for pos, d in enumerate(order, 1):
            text = "R" if (rnd == 1 and d == "c2") else str(pos)
            rows.append((2030, rnd, d, team[d], "R", pos, text))
    for pos, d in enumerate(["c1", "a1", "b1", "a2", "b2", "c2"], 1):
        rows.append((2030, 2, d, team[d], "S", pos, str(pos)))
    for rnd in range(1, 3):
        for pos, d in enumerate(["c1", "c2", "b1", "b2", "a1", "a2"], 1):
            rows.append((2031, rnd, d, team[d], "R", pos, str(pos)))
    rows.append((2031, 2, "x", "c", "R", 7, "W"))      # снялся до старта — не в счёт
    return pd.DataFrame(rows, columns=["season", "round", "driver_id", "constructor_id", "session", "position",
                                       "position_text"])


def _payload():
    constructors = pd.DataFrame({"constructor_id": ["a", "b", "c"], "constructor_name": ["A", "B", "C"]})
    standings = pd.DataFrame({"season": [2030], "driver_id": ["a1"], "position": [1], "points": [100.0]})
    return f15.payload(_results(), constructors, standings)


def test_points_follow_the_modern_system():
    r = f15.starters(_results())
    first = r[(r["season"] == 2030) & (r["round"] == 1) & (r["session"] == "R")].set_index("driver_id")["pts"]
    assert first.to_dict() == {"a1": 25, "a2": 18, "b1": 15, "b2": 12, "c1": 10, "c2": 0}   # c2 сошёл
    sprint = r[(r["session"] == "S")].set_index("driver_id")["pts"]
    assert sprint["c1"] == 8 and sprint["c2"] == 3
    assert "x" not in set(r["driver_id"])


def test_recount_without_top_teams():
    season = _payload()["seasons"]["2030"]
    assert season["teams"][0] == "a" and season["races"] == 4
    drv, con = f15.standings(season, excluded={"a"})
    top = drv.set_index("driver_id")
    # без команды «a» пилоты «b» выигрывают каждую гонку, «c1» — третий и выигрывает спринт
    assert top.loc["b1", "points"] == 4 * 25 + 7 and top.loc["b1", "wins"] == 4
    assert top.loc["c1", "points"] == 4 * 15 + 8
    assert top.loc["c2", "points"] == 3 * 12 + 5     # в первой гонке сошёл, но стартовал
    assert "a1" not in top.index
    assert con.iloc[0]["team"] == "b"


def test_no_exclusions_give_plain_modern_points_and_countback():
    drv, _ = f15.standings(_payload()["seasons"]["2030"])
    assert drv.iloc[0]["driver_id"] == "a1" and drv.iloc[0]["points"] == 4 * 25 + 7
    assert list(drv["place"]) == list(range(1, len(drv) + 1))


def test_early_season_keeps_last_years_top():
    season = _payload()["seasons"]["2031"]
    assert season["races"] == 2 and season["rule"]["kind"] == "previous"
    assert season["top"] == _payload()["seasons"]["2030"]["top"]
