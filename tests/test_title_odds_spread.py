"""Разброс в шансах на титул: неопределённость формы, шум уикенда и сжатие начала сезона.

Синтетический сезон: у a преимущество в каждой гонке, но после нескольких этапов пилоты близки;
модель не должна выдавать исход за решённый, пока впереди длинный остаток.
"""
import numpy as np
import pandas as pd
import pytest

from rating_f1 import title_odds

POINTS = {1: 25.0, 2: 18.0, 3: 15.0, 4: 12.0}
DRIVERS = ["a", "b", "c", "d"]


def _results(order_by_round, season=2040):
    rows = []
    for rnd, order in enumerate(order_by_round, 1):
        for place, driver in enumerate(order, 1):
            rows.append((season, rnd, driver, {"a": "x", "b": "x", "c": "y", "d": "y"}[driver],
                         POINTS[place], str(place), "R"))
    return pd.DataFrame(rows, columns=["season", "round", "driver_id", "constructor_id", "points",
                                       "position_text", "session"])


def _odds(played, total, **kwargs):
    """Шансы после len(played) этапов сезона из total этапов."""
    races = pd.DataFrame({"season": 2040, "round": range(1, total + 1)})
    return title_odds.title_odds(title_odds.weekend_points(_results(played)), races, **kwargs)


@pytest.fixture(scope="module")
def early():
    # Пять гонок: a — 4 победы и одна четвёртая, b — вторая скамья; впереди ещё 17.
    return [list("abcd"), list("abcd"), list("bacd"), list("abcd"), list("abcd")]


def test_uncertain_form_and_noise_widen_the_odds(early):
    """Неопределённость формы и шум уменьшают шанс лидера на длинном остатке сезона."""
    narrow = _odds(early, 22, k0=3, alpha=None, noise=0.0, sims=3000, seed=1)
    wide = _odds(early, 22, k0=3, alpha=0.3, noise=4.0, sims=3000, seed=1)
    pick = lambda odds: float(odds[(odds["round"] == 5) & (odds["driver_id"] == "a")]["p_after"].iloc[0])
    assert pick(wide) < pick(narrow)
    assert pick(wide) > 0.5                      # но лидер остаётся фаворитом


def test_chances_stay_normalised_with_noise(early):
    odds = _odds(early, 22, sims=500)
    sums = odds.groupby("round")[["p_before", "p_after"]].sum()
    assert np.allclose(sums.to_numpy(), 1.0)
    assert odds["p_after"].between(0, 1).all()


def test_first_race_shrinkage_keeps_the_favourite_modest(early):
    """После первой гонки фаворит получает меньше, чем без сжатия начала сезона, а без сжатия — больше."""
    strong = _odds(early[:1], 22, k0=3, alpha=0.3, noise=0.0, sims=3000, seed=2)
    none = _odds(early[:1], 22, k0=0, alpha=0.3, noise=0.0, sims=3000, seed=2)
    p = lambda odds: float(odds[odds["driver_id"] == "a"]["p_after"].iloc[0])
    assert p(strong) < p(none)
    assert p(strong) < 0.85


def test_teams_keep_the_previous_model(early):
    """Кубок конструкторов считается прежними ручками: сжатие 12, без неопределённости и шума."""
    default = _odds(early, 22, by="constructor_id", sims=400)
    explicit = _odds(early, 22, by="constructor_id", k0=title_odds.K0_TEAMS, alpha=0.9, noise=9.0, sims=400)
    cols = ["round", "constructor_id", "p_after"]
    pd.testing.assert_frame_equal(default[cols].reset_index(drop=True), explicit[cols].reset_index(drop=True))


def test_decided_season_stays_decided_with_noise():
    """Отрыв больше возможного остатка не растворяется шумом: титул решён, выбывшие — ровно ноль."""
    played = [list("abcd")] * 4                    # a: 100, b: 72, за последний этап больше 25 не набрать
    after = _odds(played, 5, sims=500)
    after = after[after["round"] == 4].set_index("driver_id")["p_after"]
    assert after["a"] == 1.0
    assert (after.drop("a") == 0.0).all()


def test_same_seed_gives_the_same_odds(early):
    a, b = _odds(early, 22, sims=400, seed=5), _odds(early, 22, sims=400, seed=5)
    pd.testing.assert_frame_equal(a, b)
