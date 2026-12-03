"""Выгрузка для сайта: JSON-контракт, части данных для браузера и файлы сезонов.

Сайт открывается и двойным кликом (file://), поэтому данные подключаются обычными скриптами:
части задают window.F1_PARTS[<имя>], а web/data/races/<сезон>.js — window.F1_RACES[<сезон>].
Файл сезона грузится только при открытии разбора гонки и собирается export_races из таблиц
пайплайна.

Странице не нужна вся сводка сразу: главной хватает текущего сезона. Поэтому данные лежат
частями: core.js (meta, drivers, races), season/<охват>.js (scopes, draws, by_round одного
охвата), alltime.js, graph.js, f15.js. Каждая часть — обычный скрипт с обёрткой
window.F1_PARTS[<имя>] = {…}; (общий реестр), поэтому подключается тегом <script> и работает
с file://; страница берёт нужные части и сливает их на один уровень. JSON-файлы остаются
контрактом данных: их читают checks.py, report.py и сравнение прогонов.
"""
from __future__ import annotations

import json
import math
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from .composite import FEATURES, GROUPS, PERIOD
from .config import (
    INTERVAL,
    MIN_RACES_FOR_RANK,
    MIN_RACES_PERIOD,
    QUALI_MAX_GAP_PCT,
    REFERENCE_LAP_S,
    SHRINK_RACES,
    SPRINT_WEIGHT,
    WEB_DATA,
    WEIGHTS_PERIOD,
    WEIGHTS_SEASON,
)
from .ingest.fia import FIRST_SEASON as FIA_FIRST_SEASON
from .ingest.wiki import FILE_PAGES, IMAGE_HOSTS
from .intervals import encode
from .race_analysis import (CHARGE_GRID_POS, CLOSE_GAP_S, PHOTO_GAP_S, RACE_GROUPS,
                            SPECTACLE_FEATURES, SPECTACLE_PCT, TURNING_PCT, lap_times)
from .race_expect import EXPECT_COLS
from .race_odds import encode_curves
from .title_odds import ALPHA as TITLE_ALPHA
from .title_odds import K0 as TITLE_K0
from .title_odds import K0_TEAMS as TITLE_K0_TEAMS
from .title_odds import NOISE as TITLE_NOISE
from .title_odds import SIMS as TITLE_SIMS

STAT_COLS = ["points", "wins", "podiums", "top10", "poles", "fastest_laps", "grand_slams", "dotd",
             "driver_errors", "crashes", "collisions", "contacts", "victims", "mechanical", "penalties",
             "penalties_other", "finished", "overtakes_total", "standouts"]
WIKI_LINK = ("https://ru.wikipedia.org/", "https://en.wikipedia.org/")
# Столбцы строки гонки в файле сезона — общие для всех гонок; порядок читает site/race.js.
# Ожидание места из race_expect (EXPECT_COLS) дописывается в конец: старые файлы без него
# читаются, а страница находит поля по списку cols.
RACE_COLS = ["driver", "team", "grid", "finish", "category", "detail", "points", "base_points",
             "exp_pos", "exp_points", "points_above_car", "quali_pos", "quali_gap", "pace_gap",
             "lap1_gain", "passes_made", "passes_lost", "pit_stops", "penalty_s", "mate_quali",
             "mate_pace", "mate_finish", "partial", "nocar", "score"]
# Ключ season/round гонки — как в race_analysis и title_odds.
RACE_KEY = ["season", "round"]


def _clean(obj):
    """numpy → обычные типы, NaN → null, округление до 4 знаков."""
    if isinstance(obj, dict):
        return {str(k): _clean(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_clean(v) for v in obj]
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, (float, np.floating)):
        value = float(obj)
        return None if math.isnan(value) else round(value, 4)
    if isinstance(obj, np.bool_):
        return bool(obj)
    if obj is pd.NA or obj is pd.NaT:
        return None
    return obj


def _num(value):
    return None if value is None or value is pd.NA or (isinstance(value, float) and math.isnan(value)) else value


def _teammate_block(rec: dict) -> dict:
    """Оценки модели «пилот против напарника» за сезон (для карточки пилота)."""
    def band(name):
        return [rec[name], rec[f"{name}_lo"], rec[f"{name}_hi"]]

    def pair(wins, n):
        return None if _num(n) is None else [int(wins), int(n)]

    return {
        "strength": band("overall"),
        "skill": [rec["skill_overall"], rec["skill_overall_lo"], rec["skill_overall_hi"]],
        "quali_s": band("quali_s"),
        "pace_s": band("pace_s"),
        "race_p": band("race_p"),
        "rank": _num(rec.get("rank")),
        "h2h_quali": pair(rec.get("quali_wins"), rec.get("quali_n")),
        "h2h_race": pair(rec.get("race_wins"), rec.get("race_n")),
        "quali_gap_pct": _num(rec.get("quali_gap_median")),
    }


def _entries(table: pd.DataFrame, teams: dict, extra: dict) -> list:
    rows = table.sort_values(["eligible", "rating"], ascending=[False, False])
    out = []
    for driver, rec in rows.iterrows():
        entry = {
            "id": driver,
            "starts": int(rec["starts"]),
            "eligible": bool(rec["eligible"]),
            "rank": _num(rec["rank"]),
            "rating": rec["rating"],
            "s": {g.id: rec[f"s_{g.id}"] for g in GROUPS if f"s_{g.id}" in rec},
            "g": {g.id: rec[f"g_{g.id}"] for g in GROUPS if f"g_{g.id}" in rec},
            "f": {f.id: [rec[f"v_{f.id}"], rec[f"z_{f.id}"]] for f in FEATURES if f"v_{f.id}" in rec},
            "stats": {c: rec[f"st_{c}"] for c in STAT_COLS if f"st_{c}" in rec},
            "teams": teams.get(driver, []),
        }
        entry.update(extra.get(driver, {}))
        out.append(entry)
    return out


def season_text(season: int, payload: dict) -> str:
    """Текст файла сезона: обёртка window.F1_RACES[<сезон>] и JSON без пробелов (страница — file://)."""
    return ("window.F1_RACES = window.F1_RACES || {};\n"
            f'window.F1_RACES["{int(season)}"] = '
            + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n")


def site_parts(payload: dict) -> dict[str, dict]:
    """Части данных сайта: имя части → подмножество ключей payload.

    core — meta, drivers, races; season/<охват> — scopes, draws и by_round только своего охвата;
    alltime, graph, f15 — по одному ключу. Слияние частей на один уровень (merged[ключ].update)
    даёт ровно payload: каждый ключ и каждый охват попадает в одну часть. Пустые draws и by_round
    (пересчёт без вилок и без рейтинга по этапам) не попадают ни в одну часть по охватам, поэтому
    кладём их пустыми в core — иначе при слиянии ключ бы пропал.
    """
    parts = {"core": {"meta": payload["meta"], "drivers": payload["drivers"],
                      "races": payload["races"]}}
    draws = payload.get("draws") or {}
    rounds = payload.get("by_round") or {}
    for scope in payload["scopes"]:
        part = {"scopes": {scope: payload["scopes"][scope]}}
        if scope in draws:
            part["draws"] = {scope: draws[scope]}
        if scope in rounds:
            part["by_round"] = {scope: rounds[scope]}
        parts[f"season/{scope}"] = part
    for key in ("alltime", "graph", "f15"):
        if key in payload:
            parts[key] = {key: payload[key]}
    for key in ("draws", "by_round"):
        if key in payload and not payload[key]:
            parts["core"][key] = {}
    return parts


def part_text(name: str, part: dict) -> str:
    """Текст файла части: обёртка window.F1_PARTS[<имя>] и JSON без пробелов (страница — file://)."""
    return ("// Сгенерировано пайплайном: python -m rating_f1.pipeline\n"
            "window.F1_PARTS = window.F1_PARTS || {};\n"
            f'window.F1_PARTS["{name}"] = '
            + json.dumps(part, ensure_ascii=False, separators=(",", ":")) + ";\n")


def _places(points, wins) -> np.ndarray:
    """Места по очкам, при равенстве — больше побед; полностью равные делят место (method="min")."""
    pts = np.asarray(points, dtype=float)
    wn = np.asarray(wins, dtype=float)
    out = np.ones(len(pts), dtype=int)
    for i in range(len(pts)):
        out[i] += int(np.sum((pts > pts[i]) | ((pts == pts[i]) & (wn > wn[i]))))
    return out


def _cum_wins(race_wins: pd.DataFrame, season: int, by: str, ids: list, rounds: list) -> pd.DataFrame:
    """Победы по этапам нарастающим итогом: строки — этапы сезона, столбцы — участники."""
    w = race_wins[race_wins["season"] == season]
    if w.empty:
        return pd.DataFrame(0.0, index=rounds, columns=ids)
    pivot = w.groupby(["round", by]).size().unstack(fill_value=0)
    return pivot.reindex(index=rounds, columns=ids, fill_value=0).cumsum()


def _champ_rows(odds: pd.DataFrame, by: str, season: int, rounds: list, ids: list, index_map: dict,
                wins_cum: pd.DataFrame, standings: pd.Series | None = None) -> dict:
    """Зачёт до и после этапа: [индекс, место до, очки до, место после, очки после] по этапам.

    Очки — points_after из title_odds (официальные очки уикенда нарастающим итогом), очки «до» —
    сумма к прошлому этапу. Место — по очкам, при равенстве больше побед, полностью равные делят
    место. До первого этапа места нет: турнирной таблицы ещё не существует. После последнего
    этапа завершённого сезона место пилота — официальное (standings), очки — по-прежнему points_after.
    """
    d = odds[odds["season"] == season]
    table = (d.pivot(index=by, columns="round", values="points_after")
             .reindex(index=ids, columns=rounds).fillna(0.0))
    before = table.shift(axis=1).fillna(0.0)
    n_rounds = odds.attrs.get("n_rounds") or {}
    last_done = bool(rounds) and int(rounds[-1]) == int(n_rounds.get(int(season), -1))
    out = {}
    for k, rnd in enumerate(rounds):
        after = table[rnd].to_numpy(dtype=float)
        place_after = _places(after, wins_cum.loc[rnd].to_numpy(dtype=float))
        if k == 0:
            prev, place_before = np.zeros_like(after), None
        else:
            prev = before[rnd].to_numpy(dtype=float)
            place_before = _places(prev, wins_cum.loc[rounds[k - 1]].to_numpy(dtype=float))
        if standings is not None and last_done and rnd == rounds[-1]:
            # Официальное место есть не у всех (вне классификации — пусто): там оставляем своё.
            official = [standings.get(i) for i in ids]
            place_after = np.array([place_after[j] if pd.isna(pos) else int(pos)
                                    for j, pos in enumerate(official)])
        out[int(rnd)] = [
            [index_map.get(i), None if place_before is None else int(place_before[j]),
             float(prev[j]), int(place_after[j]), float(after[j])]
            for j, i in enumerate(ids) if prev[j] > 0 or after[j] > 0
        ]
    return out


def _odds_rows(odds: pd.DataFrame, by: str, rnd: int, index_map: dict) -> list:
    """Шансы на титул после этапа: [индекс, p до, p после] только у тех, у кого шанс не нулевой."""
    d = odds[odds["round"] == rnd]
    d = d[(d["p_before"] > 0) | (d["p_after"] > 0)]
    return [[index_map.get(i), float(b), float(a)]
            for i, b, a in zip(d[by], d["p_before"], d["p_after"])]


def _driver_index(value, index_map: dict):
    """Индекс пилота (команды) в списке сезона; пустое значение — null."""
    if value is None or value is pd.NA or pd.isna(value):
        return None
    return index_map.get(value)


def _podium(finished: pd.DataFrame) -> list:
    """Подиум гонки по местам финиша: [1-й, 2-й, 3-й], недостающие места — None.

    Берём именно места, а не первые три строки протокола: тогда пропуск (дисквалификация)
    остаётся null, а второй и третий не сдвигаются на чужие места.
    """
    podium = [None, None, None]
    for place in (1, 2, 3):
        done = finished[finished["finish_pos"] == place]
        if not done.empty:
            podium[place - 1] = done.iloc[0]["driver_id"]
    return podium


def _index_entry(rnd: int, finished: pd.DataFrame, spectacle, significance, medals,
                 date_value) -> list:
    """Строка указателя гонок: [этап, победитель, зрелищность, значимость, медали, подиум, дата]."""
    winner = finished[finished["finish_pos"] == 1]["driver_id"]
    if isinstance(date_value, pd.Timestamp):
        date_text = date_value.strftime("%Y-%m-%d")
    else:
        date_text = None if pd.isna(date_value) else str(date_value)[:10]
    return [int(rnd), None if winner.empty else winner.iloc[0], spectacle, significance, medals,
            _podium(finished), date_text]


def season_calendar(races: pd.DataFrame, race_info: pd.DataFrame) -> dict[str, list]:
    """Календарь последнего сезона: [этап, дата, трасса F1DB] — и прошедшие этапы, и будущие.

    Странице нужны дата и трасса ближайшей гонки: они известны до этапа, а указатель гонок знает
    только завершённые. Трасса — тот же идентификатор F1DB, что в файлах гонок, чтобы название
    на двух языках бралось одинаково; нет его — идентификатор Jolpica.
    """
    if races.empty:
        return {}
    season = int(races["season"].max())
    frame = races[races["season"] == season].sort_values("round")
    ids = race_info.drop_duplicates(["season", "round"]).set_index(["season", "round"])["circuit"]
    return {str(season): [[int(r["round"]), str(r["date"])[:10],
                           ids.get((season, int(r["round"])), r["circuit_id"])]
                          for r in frame.to_dict("records")]}


def winner_teams(results: pd.DataFrame) -> dict[str, dict[str, str]]:
    """Команда победителя каждой гонки: сезон → этап → команда (цвет столбика в «Гонках сезона»)."""
    wins = results[(results["session"] == "R") & (results["position"] == 1)]
    out: dict[str, dict[str, str]] = {}
    for rec in wins.drop_duplicates(["season", "round"]).to_dict("records"):
        out.setdefault(str(int(rec["season"])), {})[str(int(rec["round"]))] = rec["constructor_id"]
    return out


def _win_meta(check: dict | None) -> dict | None:
    """Проверка шансов на победу для страницы: без таблицы калибровки — списком строк."""
    if check is None:
        return None
    out = dict(check)
    out["calibration"] = check["calibration"].to_dict("records")
    return out


def export_races(data: dict) -> dict:
    """Файлы сезонов web/data/races/<сезон>.js и указатель гонок для races.json и части core.

    data — заранее посчитанные таблицы пайплайна: tables, results, records, marked, weather, wet,
    facts, spectacle, sig_drivers, sig_teams, medals, heroes, scores, waterfall, points,
    odds_drivers, odds_teams, win, score_checks, backtest, expect. Возвращает {"index": …для races.json
    и core.js, "meta": …итоги проверок для meta.race_analysis (включая точность ожидания места
    и шансов на победу по кругам)}.
    Один файл на сезон с гонками: на странице
    сезон грузится отдельным тегом <script> (обычный файл, а не fetch: сайт открывают и с file://).
    Пилоты и команды заменены индексами в drivers/teams сезона, чтобы файл не раздувался именами.
    Указатель гонки — [этап, победитель, зрелищность, значимость, медали, подиум, дата]: подиум
    нужен для фотографий на сайте, дата — для подписи строки, а первые пять полей прежние.
    """
    tables = data["tables"]
    results, records, marked = data["results"], data["records"], data["marked"]
    facts, spectacle = data["facts"], data["spectacle"]
    curves = (data.get("win") or {}).get("curves") or {}
    scores, waterfall, points = data["scores"], data["waterfall"], data["points"]
    odds_d, odds_t = data["odds_drivers"], data["odds_teams"]
    sig_d, sig_t = data["sig_drivers"], data["sig_teams"]
    medals, heroes = data["medals"], data["heroes"]
    wet = data["wet"]

    races_meta = tables["races"].drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    # Трасса — идентификатор F1DB (как в справке о типах трасс): по нему сайт берёт русское название.
    circuit_ids = tables["race_info"].drop_duplicates(RACE_KEY).set_index(RACE_KEY)["circuit"]
    wet_idx = wet.drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    weather = data["weather"].drop_duplicates(RACE_KEY).set_index(RACE_KEY) if len(data["weather"]) else None
    spect_idx = spectacle.drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    sig_d_idx = sig_d.drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    sig_t_idx = sig_t.drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    medal_idx = medals.drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    hero_idx = heroes.drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    fact_idx = facts.drop_duplicates(RACE_KEY).set_index(RACE_KEY)
    point_idx = points.set_index(["season", "round", "driver_id"])["points"]
    score_idx = {k: g.set_index("driver_id") for k, g in scores.groupby(RACE_KEY)}
    wf_idx = {k: g.set_index("driver_id") for k, g in waterfall.groupby(RACE_KEY)}
    laps_idx = {k: g for k, g in lap_times(marked).groupby(RACE_KEY)}
    race_wins = results[(results["session"] == "R") & (results["position"] == 1)]
    standings = tables["standings"]
    score_cols = ["mate_quali", "mate_pace", "mate_finish", "partial", "nocar", "score"] + [
        f"g_{group}" for group in RACE_GROUPS]

    seasons = sorted(int(s) for s in records["season"].unique())
    race_dir = WEB_DATA / "races"
    race_dir.mkdir(parents=True, exist_ok=True)
    index = {}
    for season in seasons:
        rec = records[records["season"] == season]
        od = odds_d[odds_d["season"] == season]
        td = odds_t[odds_t["season"] == season]
        ids = sorted(set(rec["driver_id"]) | set(od["driver_id"]))
        teams = sorted(set(rec["constructor_id"]) | set(td["constructor_id"]))
        dmap = {d: i for i, d in enumerate(ids)}
        tmap = {t: i for i, t in enumerate(teams)}
        rounds = sorted(int(r) for r in rec["round"].unique())
        wins_d = _cum_wins(race_wins, season, "driver_id", ids, rounds)
        wins_t = _cum_wins(race_wins, season, "constructor_id", teams, rounds)
        st = standings[standings["season"] == season].set_index("driver_id")["position"]
        champ_d = _champ_rows(od, "driver_id", season, rounds, ids, dmap, wins_d, st)
        champ_t = _champ_rows(td, "constructor_id", season, rounds, teams, tmap, wins_t)

        races_list, season_index = [], []
        for rnd in rounds:
            key = (season, rnd)
            sc = score_idx.get(key)
            frame = rec[rec["round"] == rnd]
            frame = frame.join(sc[score_cols], on="driver_id") if sc is not None else frame
            finished = frame[frame["finish_pos"].notna()].sort_values(
                ["finish_pos", "driver_id"], kind="mergesort")
            retired = frame[frame["finish_pos"].isna()].sort_values(
                ["laps", "driver_id"], ascending=[False, True], na_position="last", kind="mergesort")
            ordered = pd.concat([finished, retired])
            lt = laps_idx.get(key)
            wf = wf_idx.get(key)
            rows, groups, wfs, pos_l, gap_l, pit_l = [], [], [], [], [], []
            for r in ordered.to_dict("records"):
                driver = r["driver_id"]
                rows.append([
                    dmap.get(driver), tmap.get(r["constructor_id"]), r["grid_pos"], r["finish_pos"],
                    "" if pd.isna(r["category"]) else str(r["category"]),
                    "" if pd.isna(r["status_detail"]) else str(r["status_detail"]),
                    point_idx.get((season, rnd, driver)), r["base_points"], r["exp_pos"], r["exp_points"],
                    r["points_above_car"], r["quali_pos"], r["quali_gap"], r["pace_gap"],
                    r["lap1_gain"], r["overtakes_made"], r["overtakes_lost"], r["pit_stops"],
                    r["time_penalty_s"], r.get("mate_quali"), r.get("mate_pace"), r.get("mate_finish"),
                    r.get("partial"), r.get("nocar"), r.get("score"),
                    r.get("car_rank"), r.get("exp_car"), r.get("exp_finish"),
                ])
                groups.append([r.get(f"g_{group}") for group in RACE_GROUPS])
                if wf is not None and driver in wf.index:
                    w = wf.loc[driver]
                    wfs.append([w[c] for c in ("lap1", "passes", "own_pits", "retirements", "other", "penalties")])
                else:
                    wfs.append([None] * 6)
                sub = lt[lt["driver_id"] == driver].sort_values("lap") if lt is not None else None
                if sub is None or sub.empty:
                    pos_l.append([])
                    gap_l.append([])
                    pit_l.append([])
                else:
                    pos_l.append([None if pd.isna(v) else int(v) for v in sub["position"]])
                    gap_l.append([None if pd.isna(v) else round(float(v), 1) for v in sub["gap_leader_s"]])
                    pit_l.append([int(v) for v in sub.loc[sub["pit_in"], "lap"]])

            sp = spect_idx.loc[key] if key in spect_idx.index else None
            spec = {
                "index": None if sp is None else sp["spectacle"],
                "pct": None if sp is None else sp["spectacle_pct"],
                "rank": None if sp is None or pd.isna(sp["spectacle_rank"]) else int(sp["spectacle_rank"]),
                "parts": {} if sp is None else {name: sp[f"p_{name}"] for name, _ in SPECTACLE_FEATURES},
            }
            sig = {"drivers": float(sig_d_idx.loc[key, "sig"]) if key in sig_d_idx.index else None,
                   "teams": float(sig_t_idx.loc[key, "sig"]) if key in sig_t_idx.index else None}
            medal_list = list(medal_idx.loc[key, "medals"]) if key in medal_idx.index else []
            hr = hero_idx.loc[key] if key in hero_idx.index else None
            hero_entry = {"hero": _driver_index(hr["hero"], dmap) if hr is not None else None,
                          "disappointment": _driver_index(hr["disappointment"], dmap) if hr is not None else None,
                          "underrated": _driver_index(hr["underrated"], dmap) if hr is not None else None,
                          "dotd": _driver_index(hr["dotd"], dmap) if hr is not None else None}
            w = wet_idx.loc[key] if key in wet_idx.index else None
            wm = weather.loc[key] if weather is not None and key in weather.index else None
            weather_entry = {"wet": None if w is None else bool(w["wet"]),
                             "checked": None if w is None else bool(w["checked"]),
                             "precip_mm": None if wm is None else wm["precip_mm"]}
            info = races_meta.loc[key]
            fact = {c: v for c, v in fact_idx.loc[key].items() if c not in RACE_KEY}
            races_list.append({
                "round": int(rnd), "name": info["race_name"], "date": info["date"],
                "circuit": circuit_ids.get(key, info["circuit_id"]), "facts": fact, "spectacle": spec, "sig": sig,
                "medals": medal_list, "weather": weather_entry, "heroes": hero_entry,
                "rows": rows, "g": groups, "waterfall": wfs,
                "laps": {"pos": pos_l, "gap": gap_l, "pit": pit_l},
                "champ": {"drivers": champ_d.get(rnd, []), "teams": champ_t.get(rnd, [])},
                "odds": {"drivers": _odds_rows(od, "driver_id", rnd, dmap),
                         "teams": _odds_rows(td, "constructor_id", rnd, tmap)},
                "win": encode_curves(curves[key], dmap) if key in curves else None,
            })
            season_index.append(_index_entry(rnd, finished, spec["index"], sig["drivers"],
                                             medal_list, info["date"]))
        index[str(season)] = season_index
        payload = {"season": season, "drivers": ids, "teams": teams, "groups": RACE_GROUPS,
                   "cols": RACE_COLS + EXPECT_COLS, "races": races_list}
        (race_dir / f"{season}.js").write_text(season_text(season, _clean(payload)), encoding="utf-8")

    keep = {f"{s}.js" for s in seasons}
    for old in race_dir.glob("*.js"):
        if old.name not in keep:
            old.unlink()

    bt = data["backtest"]
    meta = {
        "scores": data["score_checks"],
        "backtest": {
            "model": bt["brier_model"], "rule": bt["brier_rule"],
            "quarters": bt["quarters"].to_dict("records"),
            "calibration": bt["calibration"].to_dict("records"),
            "cal_error": bt["cal_error"], "n": bt["n"],
        },
        "k0": TITLE_K0, "k0_teams": TITLE_K0_TEAMS, "alpha": TITLE_ALPHA, "noise": TITLE_NOISE,
        "sims": TITLE_SIMS, "close_gap_s": CLOSE_GAP_S,
        "medals": {"spectacle_pct": SPECTACLE_PCT, "turning_pct": TURNING_PCT,
                   "photo_gap_s": PHOTO_GAP_S, "charge_grid": CHARGE_GRID_POS},
        "expectation": data.get("expect"),
        "win": _win_meta((data.get("win") or {}).get("check")),
    }
    return {"index": _clean(index), "meta": _clean(meta)}


def export_web(tables, scopes: dict, teammate: pd.DataFrame, raw: pd.DataFrame, context: pd.DataFrame,
               models: dict, backtest, expert: dict, counts: dict, expectations: dict, graph: dict,
               draws: dict | None = None, bios: dict | None = None, incidents: dict | None = None,
               validation: dict | None = None, conditions: tuple | None = None, races_extra: dict | None = None,
               alltime: dict | None = None, rounds: dict | None = None, f15: dict | None = None,
               race_analysis: dict | None = None) -> dict:
    """draws — пересчёты для вилок балла и места (intervals.bootstrap); None — без вилок.
    rounds — z групп после каждого этапа сезона (by_round.encode); alltime — рейтинг всех времён.
    f15 — чемпионат без топ-команд (f15.payload): классификация гонок и граница топа по сезонам.
    bios — краткие биографии из Википедии; incidents — происшествия по сезонам (stats.incident_lists);
    validation — проверки рейтинга (validate.report); conditions — дождь и типы трасс
    (features/conditions.driver_conditions); races_extra — разметка гонок: wet, tracks;
    race_analysis — таблицы разбора гонок (export_races): файлы сезонов и указатель гонок.
    """
    bios, incidents = bios or {}, incidents or {}
    cond_period, cond_season = conditions or ({}, {})
    race = export_races(race_analysis) if race_analysis else {"index": {}, "meta": None}
    races = tables["races"]
    done = races[races["completed"]].sort_values(["season", "round"])
    last = done.iloc[-1]
    standings = tables["standings"]

    # Команды по сезонам и за весь период
    team_lists = {int(s): dict(zip(g["driver_id"], g["teams"])) for s, g in context.groupby("season")}
    period_teams = {}
    for rec in context.sort_values("season").to_dict("records"):
        period_teams.setdefault(rec["driver_id"], [])
        for team in rec["teams"]:
            if team not in period_teams[rec["driver_id"]]:
                period_teams[rec["driver_id"]].append(team)

    # Основная команда (больше всего гонок) — для цветной метки в таблице.
    starts = tables["results"][tables["results"]["session"] == "R"]
    main_season = starts.groupby(["season", "driver_id"])["constructor_id"].agg(lambda s: s.mode().iat[0])
    main_period = starts.groupby("driver_id")["constructor_id"].agg(lambda s: s.mode().iat[0])

    tm = teammate.merge(raw, on=["driver_id", "season"], how="left").merge(
        context[["driver_id", "season", "teammates"]], on=["driver_id", "season"], how="left")
    scope_json = {}
    for key, table in scopes.items():
        if key == PERIOD:
            seasons_of = context.groupby("driver_id")["season"].apply(lambda s: sorted(int(x) for x in s))
            best = standings.groupby("driver_id")["position"].min()
            # Титулы и карьера — с дебюта в F1 (features/career.py), как в группе «Карьера».
            careers = tables["careers"].set_index("driver_id")
            extra = {}
            for d in table.index:
                c = careers.loc[d] if d in careers.index else None
                extra[d] = {
                    "team": main_period.get(d),
                    "seasons": seasons_of.get(d, []), "best_standing": _num(best.get(d)),
                    "titles": [int(y) for y in c["title_years"].split()] if c is not None else [],
                    "career": None if c is None else {
                        "debut": int(c["debut"]), "seasons": float(c["seasons"]),
                        "ahead": int(c["ahead"]), "compared": int(c["compared"]),
                        "records": float(c["records"]) if "records" in c else 0.0},
                }
            scope_json[key] = _entries(table, period_teams, extra)
        else:
            season = int(key)
            st = standings[standings["season"] == season].set_index("driver_id")
            tm_season = tm[tm["season"] == season].set_index("driver_id")
            extra = {}
            for d in table.index:
                item = {"team": main_season.get((season, d)),
                        "standing": _num(st["position"].get(d)) if d in st.index else None,
                        "champion": bool(st["champion"].get(d, False)) if d in st.index else False,
                        "incidents": incidents.get((d, season), []),
                        "wet_races": cond_season.get((d, season), [])}
                if d in tm_season.index:
                    rec = tm_season.loc[d].to_dict()
                    item["tm"] = _teammate_block(rec)
                    mates = rec.get("teammates")
                    item["teammates"] = list(mates) if isinstance(mates, (list, np.ndarray)) else []
                extra[d] = item
            scope_json[key] = _entries(table, team_lists.get(season, {}), extra)

    drivers_df = tables["drivers"].set_index("driver_id")
    rated = set(scopes[PERIOD].index)
    drivers = {
        d: {
            "code": drivers_df.at[d, "code"],
            "name": f'{drivers_df.at[d, "given_name"]} {drivers_df.at[d, "family_name"]}',
            "family": drivers_df.at[d, "family_name"],
            "nationality": drivers_df.at[d, "nationality"],
            "dob": drivers_df.at[d, "dob"],
            "debut": _num(drivers_df.at[d, "debut_season"]),
        }
        for d in sorted(rated) if d in drivers_df.index
    }
    for d, bio in bios.items():
        if d in drivers and bio["url"].startswith(WIKI_LINK):
            drivers[d]["bio"] = {k: bio[k] for k in ("text", "url", "lang")}
            if bio.get("en") and bio["en"]["url"].startswith(WIKI_LINK):
                drivers[d]["bio_en"] = bio["en"]   # для английской версии сайта
            photo = bio.get("photo")
            if photo and photo["src"].startswith(IMAGE_HOSTS) and photo["page"].startswith(FILE_PAGES):
                drivers[d]["photo"] = photo
    for d, item in cond_period.items():
        if d in drivers:
            drivers[d]["conditions"] = item
    tracks_meta, wet_meta = None, None
    if races_extra:
        t, w = races_extra["tracks"], races_extra["wet"]
        circuits = t.groupby(["track_type", "circuit"])["kmh"].median().round(0).reset_index()
        tracks_meta = {k: [[c, float(v)] for c, v in zip(g["circuit"], g["kmh"])]
                       for k, g in circuits.sort_values("kmh").groupby("track_type")}
        wet_meta = {"races": int(w["wet"].sum()), "checked": int((w["wet"] & w["checked"]).sum())}

    meta = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "data_through": {"season": int(last["season"]), "round": int(last["round"]),
                         "race_name": last["race_name"], "date": last["date"]},
        "scopes": [PERIOD] + sorted((k for k in scopes if k != PERIOD), reverse=True),
        "period": [int(races["season"].min()), int(races["season"].max())],
        "season_races": {str(int(s)): {"completed": int(g["completed"].sum()), "scheduled": int(len(g))}
                         for s, g in races.groupby("season")},
        "race_names": {str(int(s)): {str(int(r)): n for r, n in zip(g["round"], g["race_name"])}
                       for s, g in races.groupby("season")},
        "calendar": season_calendar(races, tables["race_info"]),
        "winner_teams": winner_teams(tables["results"]),
        "groups": [{"id": g.id, "name": g.name, "about": g.about} for g in GROUPS],
        "features": [{"id": f.id, "group": f.group, "name": f.name, "unit": f.unit, "better": f.better}
                     for f in FEATURES],
        "weights": {"period": WEIGHTS_PERIOD, "season": WEIGHTS_SEASON},
        "min_starts": {"period": MIN_RACES_PERIOD, "season": MIN_RACES_FOR_RANK},
        "shrink_races": SHRINK_RACES,
        "interval": INTERVAL,
        "draws": next((d["z"].shape[2] for d in draws.values()), None) if draws else None,
        "reference_lap_s": REFERENCE_LAP_S,
        "sprint_weight": SPRINT_WEIGHT,
        "quali_max_gap_pct": QUALI_MAX_GAP_PCT,
        "models": models,
        "counts": counts,
        "car_expectations": expectations,
        "validation": validation,
        "track_types": tracks_meta,
        "wet": wet_meta,
        "fia_from": FIA_FIRST_SEASON,
        "backtest": backtest,
        "race_analysis": race["meta"],
        "expert": expert,
        "sources": [
            {"name": "Jolpica F1 API", "url": "https://api.jolpi.ca", "what": "результаты, квалификации, спринты"},
            {"name": "F1DB", "url": "https://github.com/f1db/f1db",
             "what": "причины сходов, штрафы, лучшие круги, гонщик дня, таблицы чемпионатов (CC BY 4.0)"},
            {"name": "TracingInsights RaceData", "url": "https://github.com/TracingInsights/RaceData",
             "what": "позиции и время каждого пилота на каждом круге, пит-стопы"},
            {"name": "Опрос руководителей команд F1", "url": "https://www.formula1.com",
             "what": "только для сверки, 2021–2025"},
            {"name": "Википедия", "url": "https://ru.wikipedia.org",
             "what": "краткие биографии пилотов (CC BY-SA 4.0)"},
            {"name": "Викисклад", "url": "https://commons.wikimedia.org",
             "what": "фото пилотов, только со свободной лицензией; автор и лицензия — под фото"},
            {"name": "FIA", "url": "https://www.fia.com/documents",
             "what": "решения стюардов о столкновениях, с 2019 года"},
            {"name": "Open-Meteo", "url": "https://open-meteo.com",
             "what": "осадки на трассе — подсказка для разметки дождевых гонок (CC BY 4.0)"},
        ],
    }

    payload = _clean({"meta": meta, "drivers": drivers, "scopes": scope_json, "graph": graph,
                      "alltime": alltime or {}})
    payload["draws"] = encode(draws) if draws else {}
    payload["by_round"] = rounds or {}
    payload["f15"] = f15 or {}
    payload["races"] = race["index"]
    WEB_DATA.mkdir(parents=True, exist_ok=True)
    # data.js — сводка старой одностраничной версии; страницы берут части, поэтому старый файл
    # от прошлых прогонов не должен оставаться на сайте (как seasons.json).
    for old in ("seasons.json", "data.js"):
        (WEB_DATA / old).unlink(missing_ok=True)
    for name in ("meta", "drivers", "scopes", "graph", "draws", "alltime", "by_round", "f15", "races"):
        (WEB_DATA / f"{name}.json").write_text(
            json.dumps(payload[name], ensure_ascii=False, indent=1), encoding="utf-8")
    # Данные для браузера частями: страница подключает только нужные и сливает их на один уровень.
    parts = site_parts(payload)
    season_dir = WEB_DATA / "season"
    season_dir.mkdir(parents=True, exist_ok=True)
    for name, part in parts.items():
        path = WEB_DATA / f"{name}.js"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(part_text(name, part), encoding="utf-8")
    season_keep = {f"{name.rsplit('/', 1)[-1]}.js" for name in parts if name.startswith("season/")}
    for old in season_dir.glob("*.js"):
        if old.name not in season_keep:
            old.unlink()
    return payload
