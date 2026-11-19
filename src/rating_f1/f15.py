"""F1.5 — чемпионат без топ-команд: очки каждой гонки заново среди остальных машин.

Справочная таблица для сайта, в рейтинг не входит: пересчёт официальной классификации, без модели.

Очки — нынешняя система для всех лет (гонка 25-18-15-12-10-8-6-4-2-1, спринт 8-7-6-5-4-3-2-1):
сезоны сравнимы, нет половинных и двойных очков, очка за быстрый круг и решений по Кубку
конструкторов (McLaren-2007 остаётся со своими очками). С 2025 года эта система и есть
официальная, поэтому без исключённых команд пересчёт обязан дать ровно официальные очки —
это проверяется перед публикацией (checks.py).

Топ-команды по умолчанию — граница в Кубке конструкторов, посчитанном по той же системе:
самая большая просадка очков между соседними командами, если искать её после 2-й…5-й команды
(в топе от двух до пяти команд). Граница видна прямо в таблице Кубка: в 2026 году — между
McLaren (398) и Racing Bulls (114). Напарник топ-пилота остаётся в топе вместе с командой, даже
если в личном зачёте он ниже (Хаджар рядом с Ферстаппеном в 2026-м). Почему не самый большой
разрыв вообще: он часто отделяет одного лидера от погони (Mercedes-2020, McLaren-2025), и тогда
в F1.5 попадают Red Bull и Ferrari. Сверка за 1996–2026: с независимым правилом «подиум хотя бы
в каждой четвёртой гонке» совпадает в 25 сезонах из 31, расходится там, где граница и правда
спорная (Jordan-1999, McLaren-2006, Williams-2014). Если вторая по величине просадка не меньше
CLOSE_SHARE от первой, сайт помечает границу как спорную. Пока в сезоне меньше MIN_RACES гонок,
очков мало и граница случайна — топ берётся из прошлого сезона. На сайте любую команду можно
исключить или вернуть.
"""
from __future__ import annotations

from collections import defaultdict

import numpy as np
import pandas as pd

RACE_POINTS = (25, 18, 15, 12, 10, 8, 6, 4, 2, 1)
SPRINT_POINTS = (8, 7, 6, 5, 4, 3, 2, 1)
TOP_MIN, TOP_MAX = 2, 5      # граница ищется после 2-й…5-й команды Кубка
MIN_RACES = 4                # пока гонок меньше — топ прошлого сезона
# Вторая просадка не меньше 65% первой — граница спорная. При таком пороге помечены 7 сезонов
# из 31: 1997, 2001–2003, 2014 (Williams), 2017, 2023 (Aston Martin и McLaren).
CLOSE_SHARE = 0.65
MODERN_FROM = 2025           # с этого сезона официальные очки считаются так же (без очка за быстрый круг)


def starters(results: pd.DataFrame) -> pd.DataFrame:
    """Стартовавшие в гонках и спринтах с очками по нынешней системе.

    Классифицированные — с местом (position_text — число); сошедшие и дисквалифицированные
    стартовали, но очков не получают; снявшиеся до старта (W) не в счёт.
    """
    r = results[results["session"].isin(["R", "S"]) & (results["position_text"].astype(str) != "W")].copy()
    r["classified"] = r["position_text"].astype(str).str.isdigit()
    race = np.array(RACE_POINTS + (0,) * 100)
    sprint = np.array(SPRINT_POINTS + (0,) * 100)
    pos = r["position"].fillna(1).astype(int).clip(lower=1).to_numpy() - 1
    pts = np.where(r["session"].to_numpy() == "R", race[pos], sprint[pos])
    r["pts"] = np.where(r["classified"].to_numpy(), pts, 0)
    return r


def team_points(season_rows: pd.DataFrame) -> pd.Series:
    """Кубок конструкторов по нынешней системе: очки команд по убыванию (при равенстве — по имени)."""
    t = season_rows.groupby("constructor_id")["pts"].sum().reset_index()
    t = t.sort_values(["pts", "constructor_id"], ascending=[False, True])
    return pd.Series(t["pts"].to_numpy(), index=t["constructor_id"].to_list())


def boundary(points: pd.Series) -> dict:
    """Граница топа: самая большая просадка очков после 2-й…5-й команды (points — по убыванию).

    Возвращает топ, размер просадки и соседей по обе стороны границы; close — почти такая же
    вторая просадка (граница спорная).
    """
    teams = list(points.index)
    v = points.to_numpy(dtype=float)
    cuts = [(v[k - 1] - v[k], k) for k in range(TOP_MIN, min(TOP_MAX, len(v) - 1) + 1)]
    if not cuts:
        return {"top": teams[:1], "kind": "drop", "drop": None, "after": None, "next": None, "close": None}
    cuts.sort(key=lambda c: (-c[0], c[1]))
    (best, k), rest = cuts[0], cuts[1:]
    close = next(((d, j) for d, j in rest if best > 0 and d >= CLOSE_SHARE * best), None)
    return {
        "top": teams[:k], "kind": "drop", "drop": int(round(best)), "after": teams[k - 1], "next": teams[k],
        "close": None if close is None else
        {"drop": int(round(close[0])), "after": teams[close[1] - 1], "next": teams[close[1]]},
    }


def payload(results: pd.DataFrame, constructors: pd.DataFrame, standings: pd.DataFrame) -> dict:
    """Данные для сайта: по сезонам — пилоты, команды, граница топа и классификация каждой гонки.

    events: [этап, спринт (0/1), число классифицированных, [пилот, команда, пилот, команда, …]] —
    сначала классифицированные по местам, потом сошедшие (индексы в drivers и teams).
    real: официальное место и очки в личном зачёте.
    """
    r = starters(results)
    names = dict(zip(constructors["constructor_id"], constructors["constructor_name"]))
    seasons, used, prev_top = {}, set(), None
    for season in sorted(int(s) for s in r["season"].unique()):
        g = r[r["season"] == season]
        points = team_points(g)
        rule = boundary(points)
        races = int(g.loc[g["session"] == "R", "round"].nunique())
        if races < MIN_RACES and prev_top:
            carried = [t for t in prev_top if t in points.index]
            if carried:
                rule = {"top": carried, "kind": "previous", "races": races}
        prev_top = rule["top"]
        drivers = sorted(g["driver_id"].unique())
        teams = list(points.index)
        di = {d: i for i, d in enumerate(drivers)}
        ti = {t: i for i, t in enumerate(teams)}
        events = []
        for (rnd, session), ev in g.groupby(["round", "session"], sort=True):
            ev = ev.assign(_pos=ev["position"].fillna(999)).sort_values(["classified", "_pos"], ascending=[False, True])
            flat = [x for d, t in zip(ev["driver_id"], ev["constructor_id"]) for x in (di[d], ti[t])]
            events.append([int(rnd), int(session == "S"), int(ev["classified"].sum()), flat])
        st = standings[standings["season"] == season].set_index("driver_id")
        real = {d: [None if pd.isna(st.at[d, "position"]) else int(st.at[d, "position"]),
                    None if pd.isna(st.at[d, "points"]) else float(st.at[d, "points"])]
                for d in drivers if d in st.index}
        used.update(teams)
        seasons[str(season)] = {"drivers": drivers, "teams": teams, "team_points": [int(x) for x in points],
                                "top": rule["top"], "rule": rule, "races": races, "events": events, "real": real}
    return {"race_points": list(RACE_POINTS), "sprint_points": list(SPRINT_POINTS),
            "names": {t: names.get(t, t) for t in sorted(used)}, "seasons": seasons}


def standings(season: dict, excluded=(), race_points=RACE_POINTS, sprint_points=SPRINT_POINTS):
    """Личный зачёт и Кубок F1.5 без команд excluded — та же логика, что на сайте (app.js, renderF15).

    Места внутри гонки — заново среди оставшихся классифицированных машин; при равенстве очков —
    больше побед, потом вторых мест и так далее (только гонки, без спринтов).
    """
    excluded = set(excluded)
    drivers, teams = season["drivers"], season["teams"]
    pts, team_pts = defaultdict(float), defaultdict(float)
    places = defaultdict(lambda: [0] * 30)
    team_places = defaultdict(lambda: [0] * 30)
    starts = defaultdict(lambda: defaultdict(int))
    for _, sprint, n_cls, flat in season["events"]:
        k = 0
        for i in range(0, len(flat), 2):
            d, t = drivers[flat[i]], teams[flat[i + 1]]
            if t in excluded:
                continue
            if not sprint:
                starts[d][t] += 1
            if i // 2 >= n_cls:
                continue
            table = sprint_points if sprint else race_points
            p = table[k] if k < len(table) else 0
            pts[d] += p
            team_pts[t] += p
            if not sprint and k < 30:
                places[d][k] += 1
                team_places[t][k] += 1
            k += 1
    rows = [{"driver_id": d, "team": max(c, key=lambda x: (c[x], x)), "points": pts[d],
             "wins": places[d][0], "podiums": sum(places[d][:3]), "_key": tuple(places[d])}
            for d, c in starts.items()]
    drv = pd.DataFrame(rows)
    if not drv.empty:
        drv = drv.sort_values(["points", "_key", "driver_id"], ascending=[False, False, True]).drop(columns="_key")
        drv.insert(0, "place", range(1, len(drv) + 1))
    con = pd.DataFrame([{"team": t, "points": team_pts[t], "wins": team_places[t][0], "_key": tuple(team_places[t])}
                        for t in {t for c in starts.values() for t in c}])
    if not con.empty:
        con = con.sort_values(["points", "_key", "team"], ascending=[False, False, True]).drop(columns="_key")
        con.insert(0, "place", range(1, len(con) + 1))
    return drv.reset_index(drop=True), con.reset_index(drop=True)
