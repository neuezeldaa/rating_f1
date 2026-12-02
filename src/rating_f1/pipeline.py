"""Полный цикл: данные → признаки → модели → общий рейтинг → проверка → сайт.

Запуск из корня проекта:
    python -m rating_f1.pipeline              # докачает текущий сезон, прошлые — из кэша
    python -m rating_f1.pipeline --refresh    # перекачает все сезоны
    python -m rating_f1.pipeline --offline    # без сети, из data/processed
    python -m rating_f1.pipeline --no-backtest
    python -m rating_f1.pipeline --reuse-backtest   # проверку прогнозом — из прошлого прогона, если свежая
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
import time
from collections import Counter
from datetime import date

import numpy as np
import pandas as pd
import yaml

from . import alltime, by_round, f15, race_analysis, race_expect, race_odds, title_odds
from .clean.collisions import collision_status
from .clean.enrich import enrich_results, fill_missing_grid
from .clean.overrides import load_overrides
from .clean.status import classify_status
from .composite import GROUPS, PERIOD, build_scopes, expert_agreement
from .config import (BACKTEST_TARGETS, BACKTEST_WINDOW, FIRST_SEASON, LAST_SEASON, N_BOOT, N_DRAWS, OVERRIDES_PATH, RACE_FUEL_QUALI_SEASONS,
                     RACE_FUEL_QUALI_WEIGHT, RAW, REFERENCE_LAP_S, ROOT, SEED, WEIGHTS_PERIOD, WEIGHTS_SEASON)
from .evaluate import backtest
from .export import _clean as clean_json
from .export import export_web
from .features.car_level import above_car, car_levels, sprint_records
from .features.conditions import driver_conditions, track_types, wet_races
from .features.laps import lap_features, mark_laps
from .features.quali import quali_pairs
from .features.race import race_duels
from .features.stats import incident_lists, race_records
from .features.stints import stint_factor, stint_starts
from .graph import build_graph
from .ingest import f1db
from .ingest.fia import collision_verdicts, fetch_documents
from .ingest.weather import race_weather
from .ingest.wiki import driver_bios
from .intervals import bands, bootstrap
from .models.season import season_performance
from .models.teammate import build_index, fit_quali, fit_race
from .ratings import raw_stats, season_context, season_ratings, teammate_draws
from .tables import build_tables, load_tables, save_tables
from .validate import report as validation_report

EXPERT_PATH = ROOT / "annotations" / "expert_rankings.yaml"
WET_PATH = ROOT / "annotations" / "wet_races.yaml"
log = logging.getLogger("rating_f1")
# Проверка прогнозом — самая долгая часть (модель напарников заново обучается для каждого
# сезона), а её цифры от недели к неделе почти не меняются: автообновление берёт прошлый
# результат, пока ему меньше месяца.
BACKTEST_CACHE = RAW / "backtest.json"
BACKTEST_MAX_AGE_DAYS = 35


def _cached_backtest(seasons: list):
    """Проверка прогнозом из прошлого прогона, если она свежая и за те же сезоны; иначе None."""
    if not BACKTEST_CACHE.exists():
        return None
    saved = json.loads(BACKTEST_CACHE.read_text(encoding="utf-8"))
    age = (date.today() - date.fromisoformat(saved["date"])).days
    params = [BACKTEST_WINDOW, BACKTEST_TARGETS]
    if age > BACKTEST_MAX_AGE_DAYS or saved.get("seasons") != list(seasons) or saved.get("params") != params:
        return None
    log.info("Проверка прогнозом — из прогона %s (%s дн. назад)", saved["date"], age)
    return saved["result"]


def teammate_model(qp: pd.DataFrame, rd: pd.DataFrame, pp: pd.DataFrame, results: pd.DataFrame, debut: dict):
    """Модели «пилот против напарника» (квала, финиш, темп): навык по сезонам и выступление в сезоне."""
    index = build_index(qp[qp["valid"]], rd[rd["valid"]], pp[pp["valid"]])
    quali_model, q_huber = fit_quali(qp, index, debut)
    pace_model, p_huber = fit_quali(pp, index, debut)  # та же нормальная модель, но на темпе в гонке
    race_model = fit_race(rd, index, debut)
    qh, rh, ph = quali_model.hyper, race_model.hyper, pace_model.hyper
    for label, h in (("Квала", qh), ("Темп", ph)):
        log.info("%s: шум %.3f%%, разброс навыка %.3f%%, изменение за сезон %.3f%% (+%.3f%% у молодых), "
                 "новичок %+.3f%%, рост молодых %+.3f%%/сезон", label, h["sigma"], h["tau0"], h["tau_rw"],
                 h["tau_dev"], h["mu_rookie"], h["mu_dev"])
    log.info("Финиш (логиты): разброс навыка %.3f, изменение за сезон %.3f (+%.3f у молодых), "
             "новичок %+.3f, рост молодых %+.3f/сезон", rh["tau0"], rh["tau_rw"], rh["tau_dev"],
             rh["mu_rookie"], rh["mu_dev"])

    rng = np.random.default_rng(SEED)
    q_draws, r_draws, p_draws = (m.draws(N_DRAWS, rng) for m in (quali_model, race_model, pace_model))
    race_results = results[results["session"] == "R"]
    team_starts: dict = {}
    for (season, team, driver), n in race_results.groupby(["season", "constructor_id", "driver_id"]).size().items():
        team_starts.setdefault((int(season), team), {})[driver] = int(n)
    q_valid, r_valid, p_valid = qp[qp["valid"]], rd[rd["valid"]], pp[pp["valid"]]
    models = [
        {"draws": q_draws, "pairs": q_valid.assign(y=-q_valid["gap_pct"], w=q_huber), "kind": "gaussian",
         "sigma": qh["sigma"], "tau": qh["tau0"]},
        {"draws": r_draws, "pairs": r_valid.assign(y=r_valid["outcome"], w=r_valid["weight"]), "kind": "logistic",
         "tau": rh["tau0"]},
        {"draws": p_draws, "pairs": p_valid.assign(y=-p_valid["gap_pct"], w=p_huber), "kind": "gaussian",
         "sigma": ph["sigma"], "tau": ph["tau0"]},
    ]
    q_perf, r_perf, p_perf = season_performance(index, models, team_starts, rng)
    # Для рейтинга по ходу сезона (by_round.py): сравнения напарников с весами и параметры моделей.
    split_inputs = {
        "models": [{"name": name, "kind": m["kind"], "tau": m["tau"], "sigma": m.get("sigma"),
                    "pairs": m["pairs"][["season", "round", "constructor_id", "driver_a", "driver_b", "y", "w"]]}
                   for name, m in zip(("quali", "race", "pace"), models)],
        "team_starts": team_starts, "keys": set(index.keys),
    }

    starts = {(d, int(s)): int(n) for (d, s), n in race_results.groupby(["driver_id", "season"]).size().items()}
    ratings = season_ratings(index.keys, q_perf, r_perf, qh["sigma"], starts, p_perf, ph["sigma"])
    skill = season_ratings(index.keys, q_draws, r_draws, qh["sigma"], starts, p_draws, ph["sigma"])
    skill = skill[["driver_id", "season", "overall", "overall_lo", "overall_hi", "rank"]].rename(
        columns={c: f"skill_{c}" for c in ("overall", "overall_lo", "overall_hi", "rank")})
    pace_skill = {key: float(value) for key, value in zip(index.keys, pace_model.mean)}
    models_hyper = {"quali": qh, "race": rh, "pace": ph}
    # По одному варианту модели на каждый пересчёт общего рейтинга (вилки балла и места).
    car_draws = teammate_draws(index.keys, q_perf, r_perf, p_perf, starts,
                               rng.choice(N_DRAWS, size=N_BOOT, replace=False))
    return (ratings.merge(skill, on=["driver_id", "season"], how="left"), models_hyper, pace_skill, car_draws,
            split_inputs)


def _fmt(value, fmt: str = ".2f", suffix: str = "", scale: float = 1.0) -> str:
    """Число для лога; вместо пустого значения — «—» (проверка могла не посчитаться)."""
    return "—" if value is None else format(scale * value, fmt) + suffix


def _log_scope(table: pd.DataFrame, names: pd.Series, title: str, n: int) -> None:
    top = table[table["eligible"]].sort_values("rank").head(n)
    groups = [g for g in GROUPS if f"s_{g.id}" in table]
    log.info("%s (рейтинг 0–100; группы: %s):", title, ", ".join(g.name for g in groups))
    for driver, rec in top.iterrows():
        parts = " ".join(f"{rec[f's_{g.id}']:3.0f}" for g in groups)
        band = ""
        if "rating_lo" in rec:
            band = (f" ({rec['rating_lo']:2.0f}–{rec['rating_hi']:3.0f}, место {rec['rank_lo']:.0f}–{rec['rank_hi']:.0f},"
                    f" первый {100 * rec['p_top1']:3.0f}%)")
        log.info("  %2d. %-12s %5.1f%s | %s | побед %3d, подиумов %3d, гонок %3d", rec["rank"],
                 names.get(driver, driver), rec["rating"], band, parts, rec["st_wins"], rec["st_podiums"],
                 rec["starts"])


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description="Рейтинг пилотов F1: полный цикл")
    parser.add_argument("--refresh", action="store_true", help="перекачать все сезоны из Jolpica")
    parser.add_argument("--offline", action="store_true", help="не ходить в сеть, взять таблицы из data/processed")
    parser.add_argument("--no-backtest", action="store_true", help="пропустить проверку прогнозом")
    parser.add_argument("--reuse-backtest", action="store_true",
                        help=f"взять проверку прогнозом из прошлого прогона, если ей меньше {BACKTEST_MAX_AGE_DAYS} дней")
    parser.add_argument("--no-intervals", action="store_true",
                        help="не считать вилки балла и места (пересчёты на перевыбранных этапах)")
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    started = time.time()

    seasons = list(range(FIRST_SEASON, LAST_SEASON + 1))
    tables = load_tables() if args.offline else build_tables(seasons, refresh=args.refresh)
    qualifying = tables["qualifying"]
    results = fill_missing_grid(enrich_results(tables["results"], tables["f1db_results"]), qualifying)
    seasons = sorted(int(s) for s in results["season"].unique())
    debut = {d: int(s) for d, s in zip(tables["drivers"]["driver_id"], tables["drivers"]["debut_season"])}
    names = tables["drivers"].set_index("driver_id")["family_name"]
    log.info("Данные: %s сезонов, %s гонок, %s строк результатов, %s строк квалификаций",
             len(seasons), int(tables["races"]["completed"].sum()), len(results), len(qualifying))

    weather = race_weather(tables["races"], offline=args.offline)

    categories = results["status_detail"].map(classify_status)
    unclear = results.loc[categories == "unclear", "status_detail"].value_counts()
    log.info("Неясные сходы после F1DB (можно уточнить в annotations/overrides.yaml): %s",
             {k: int(v) for k, v in unclear.items()})

    overrides = load_overrides(OVERRIDES_PATH)
    # Виновники столкновений по решениям стюардов: своя ошибка или пострадавший (ручные правки главнее).
    verdicts = collision_verdicts(fetch_documents(seasons, offline=args.offline), tables["races"], results)
    auto_status = collision_status(results, verdicts, tables["laps"])
    overrides.status = {**auto_status, **overrides.status}
    log.info("Столкновения: наказаний стюардов %s (гонки %s, спринты %s); сходов после столкновений "
             "разобрано %s — виновник %s, пострадавший %s", len(verdicts), int((verdicts["session"] == "R").sum()),
             int((verdicts["session"] == "S").sum()), len(auto_status),
             sum(c == "driver_error" for c in auto_status.values()), sum(c == "victim" for c in auto_status.values()))
    qp = quali_pairs(qualifying, overrides)
    rd = race_duels(results, overrides)
    log.info("Квалификации: %s сравнений с напарником, учтено %s", len(qp), int(qp["valid"].sum()))
    log.info("Гоночные дуэли: %s, учтено %s; исключено: %s", len(rd), int(rd["valid"].sum()),
             {k: int(v) for k, v in rd.loc[~rd["valid"], "reason"].value_counts().items()})

    lap_stats, pace_pairs, _ = lap_features(tables["laps"], tables["pit_stops"], results)

    # Подменные выступления (до 3 гонок за команду в сезоне) — половинный вес во всех моделях напарников.
    starts_map = stint_starts(results)
    q_stint = stint_factor(qp, starts_map)
    qp["weight"] = qp["weight"] * q_stint  # уже меньше 1 у квалификаций с топливом на гонку (2003–2005)
    pace_pairs["weight"] = stint_factor(pace_pairs, starts_map)
    rd["weight"] = rd["weight"] * stint_factor(rd, starts_map)
    log.info("Подменные выступления с половинным весом: квалификаций %s, дуэлей %s, пар темпа %s; "
             "квалификаций с топливом на гонку (вес %s): %s",
             int((q_stint < 1).sum()), int((stint_factor(rd, starts_map) < 1).sum()),
             int((pace_pairs["weight"] < 1).sum()), RACE_FUEL_QUALI_WEIGHT,
             int(qp["season"].isin(RACE_FUEL_QUALI_SEASONS).sum()))
    log.info("Круги: темп посчитан для %s стартов, обгонов на трассе %s; пар напарников по темпу %s (учтено %s)",
             int(lap_stats["pace_gap"].notna().sum()), int(lap_stats["overtakes_made"].sum()),
             len(pace_pairs), int(pace_pairs["valid"].sum()))

    teammate, models_hyper, pace_skill, car_draws, split_inputs = teammate_model(qp, rd, pace_pairs, results, debut)
    records = race_records(results, qualifying, lap_stats, overrides.status, verdicts)
    teams = results[results["session"] == "R"][["season", "round", "driver_id", "constructor_id"]]
    # Навык в темпе из модели напарников (% быстрее среднего пилота в такой же машине) —
    # чтобы уровень машины был уровнем машины со средним пилотом.
    skill = teammate[["driver_id", "season"]].assign(skill=teammate["pace_s"] / (REFERENCE_LAP_S / 100))
    levels = car_levels(lap_stats[["season", "round", "driver_id", "pace_gap"]], teams, skill)
    records, sprints, expectations = above_car(records, sprint_records(results), levels)
    # Ожидание места для разбора гонки (в рейтинг не идёт): место машины по уровню и место на старте.
    expect_rows, expect_meta = race_expect.expectations(records)
    records = records.assign(**{col: expect_rows[col] for col in expect_rows.columns})
    expect_err = expect_meta["error"]
    log.info("Ожидание места: средняя ошибка %s (только машина %s) против %s у «финиш = старт» и %s "
             "у прежнего ожидания по уровню машины; строк %s", _fmt(expect_err["finish"]),
             _fmt(expect_err["car"]), _fmt(expect_err["grid"]), _fmt(expect_err["exp_pos"]),
             expect_meta["rows"])
    log.info("Ожидаемые очки за гонку по уровню машины (сезоны %s–%s): %s", *expectations["seasons"],
             ", ".join(f"лучшая, впереди второй на {lf:.2f}–{lt:.2f}% → {p:.1f}" if lf is not None
                       else f"отрыв {lo:.2f}–{hi:.2f}% → {p:.1f}"
                       for lo, hi, lf, lt, p in zip(expectations["gap_from"], expectations["gap_to"],
                                                    expectations["lead_from"], expectations["lead_to"],
                                                    expectations["points"])))
    car_features = teammate[["driver_id", "season", "quali_s", "race_p", "pace_s"]]
    careers = tables["careers"]
    longest = careers.sort_values("seasons", ascending=False).head(3)
    log.info("Карьера с дебюта (F1DB): %s пилотов; дольше всех в F1 — %s", len(careers),
             ", ".join(f"{names.get(d, d)} {s:.1f} сез." for d, s in zip(longest["driver_id"], longest["seasons"])))
    scopes, rulers = build_scopes(records, sprints, tables["standings"], car_features, careers)

    # Дождь и тип трассы — справка для карточки (в балл не идут, см. features/conditions.py).
    wet = wet_races(tables["races"], weather, WET_PATH)
    tracks = track_types(tables["race_info"], tables["fastest_laps"])
    conditions = driver_conditions(records, pace_pairs, rd, wet, tracks)
    log.info("Дождевых гонок: %s (по разметке %s); трассы: %s", int(wet["wet"].sum()),
             int((wet["wet"] & wet["checked"]).sum()),
             ", ".join(f"{k} {v}" for k, v in tracks["track_type"].value_counts().items()))
    draws = None
    if not args.no_intervals:
        draws = bootstrap(records, sprints, results, tables["standings"], car_draws, rulers, N_BOOT,
                          np.random.default_rng(SEED + 1), careers)
        for key, draw in draws.items():
            scopes[key] = scopes[key].join(bands(scopes[key], draw, WEIGHTS_PERIOD if key == PERIOD else WEIGHTS_SEASON))

    # Рейтинг сезона после каждого этапа — той же линейкой, что итоговый рейтинг сезона.
    rounds_out = by_round.compute(records, sprints, results, tables["standings"], car_features, rulers, split_inputs)
    log.info("По ходу сезона: после последнего этапа расхождение с итогом сезона — %.4f z",
             by_round.final_gap(rounds_out, scopes))

    # Разбор гонок: факты по кругам, оценка пилота за гонку, зрелищность, шансы на титул и медали.
    # В рейтинг не идёт: здесь измеряется ход гонки и один день, а не качество пилота.
    analysis_started = time.time()
    archive = f1db.latest_release(offline=True)  # уже скачан при сборке таблиц
    marked = mark_laps(tables["laps"], tables["pit_stops"])
    facts = race_analysis.race_facts(marked, records, results)
    spect = race_analysis.spectacle(facts, wet)
    weekend = title_odds.weekend_points(results)
    odds_drivers = title_odds.title_odds(weekend, tables["races"], by="driver_id")
    odds_teams = title_odds.title_odds(weekend, tables["races"], by="constructor_id")
    # Шансы на победу после каждого круга: модель по соседним сезонам (показ) и проверка вперёд по времени.
    win_states = race_odds.race_states(tables["laps"], tables["pit_stops"], records, results,
                                       race_odds.scheduled_laps(archive))
    win_curves = race_odds.race_curves(win_states, race_odds.win_odds(win_states))
    win_check = race_odds.backtest(win_states)
    for item in win_check["checks"]:
        log.info("Шансы на победу, %.0f%% дистанции (%s гонок): потери модели %s против %s «места и отрывов» и %s "
                 "«места»; Брайер %s / %s; угадан победитель %s (лидер — %s)", 100 * item["share"], item["model"]["n"],
                 _fmt(item["model"]["ll"], ".3f"), _fmt(item["gaps"]["ll"], ".3f"), _fmt(item["position"]["ll"], ".3f"),
                 _fmt(item["model"]["brier"], ".3f"), _fmt(item["gaps"]["brier"], ".3f"),
                 _fmt(item["model"]["accuracy"], ".0f", "%", 100), _fmt(item["leader"]["accuracy"], ".0f", "%", 100))
    log.info("Шансы на победу: средняя ошибка калибровки %s п.п., кривых гонок %s", _fmt(win_check["cal_error"], ".2f"),
             len(win_curves))
    sig_drivers = title_odds.significance(odds_drivers, "driver_id")
    sig_teams = title_odds.significance(odds_teams, "constructor_id")
    deciders = title_odds.deciders(archive)
    start_scores = race_analysis.race_scores(records, qp, pace_pairs, rd)
    waterfall = race_analysis.position_waterfall(marked, records)
    heroes = race_analysis.race_heroes(start_scores)
    medals = race_analysis.race_medals(facts, spect, sig_drivers, sig_teams, deciders, wet,
                                       race_analysis.first_wins(archive, tables["careers"]))
    season_ratings = pd.concat([
        df.loc[df["eligible"], ["rating"]].rename_axis("driver_id").reset_index().assign(season=int(key))
        for key, df in scopes.items() if key != PERIOD], ignore_index=True)
    score_check = race_analysis.score_checks(start_scores, season_ratings)
    title_check = title_odds.backtest(odds_drivers, tables["standings"])
    log.info("Оценка за гонку: повторяемость в сезоне %s, связь с рейтингом сезона %s, "
             "гонщик дня — наш герой %s, в тройке лучших %s", _fmt(score_check["reliability"]),
             _fmt(score_check["vs_season"]), _fmt(score_check["dotd_hero"], ".0f", "%", 100),
             _fmt(score_check["dotd_top3"], ".0f", "%", 100))
    log.info("Шансы на титул, бэктест по этапам (%s): Брайер модели %s, правила «лидер станет чемпионом» %s; "
             "ошибка калибровки %s п.п.", title_check["n"], _fmt(title_check["brier_model"], ".3f"),
             _fmt(title_check["brier_rule"], ".3f"), _fmt(title_check["cal_error"], ".1f"))
    medal_counts = Counter(medal for group in medals["medals"] for medal in group)
    log.info("Медали гонок: %s", ", ".join(f"{name} {n}" for name, n in medal_counts.most_common()))
    race_data = {"tables": tables, "results": results, "records": records, "marked": marked,
                 "weather": weather, "wet": wet, "facts": facts, "spectacle": spect,
                 "sig_drivers": sig_drivers, "sig_teams": sig_teams,
                 "medals": medals, "heroes": heroes, "scores": start_scores, "waterfall": waterfall,
                 "points": weekend, "odds_drivers": odds_drivers, "odds_teams": odds_teams,
                 "win": {"curves": win_curves, "check": win_check},
                 "score_checks": score_check, "backtest": title_check, "expect": expect_meta}

    graph = build_graph(results, tables["constructors"], qp, rd, pace_pairs, scopes[PERIOD], starts_map)
    gs = graph["stats"]
    log.info("Граф напарников: %s пилотов, %s пар (слабых, до %s гонок: %s), компонент %s, "
             "в среднем %.1f шага между пилотами", gs["drivers"], gs["pairs"], gs["weak_races"],
             gs["weak_pairs"], gs["components"], gs["mean_hops"])

    expert_raw = yaml.safe_load(EXPERT_PATH.read_text(encoding="utf-8")) if EXPERT_PATH.exists() else {}
    expert_lists = {int(s): v["top10"] for s, v in expert_raw.items()}
    old_ranks = {int(s): g.dropna(subset=["rank"]).set_index("driver_id")["rank"].astype(int).to_dict()
                 for s, g in teammate.groupby("season")}
    agreement = expert_agreement(scopes, expert_lists, old_ranks)
    for season, rep in sorted(agreement.items()):
        log.info("Сверка с опросом руководителей команд %s: совпало в топ-10 %s из 10 (было %s), "
                 "корреляция мест %.2f (было %.2f)", season, rep["overlap"], rep["overlap_old"],
                 rep["spearman"], rep["spearman_old"])

    validation = validation_report(records, sprints, results, tables["standings"], car_features, scopes,
                                   [g.id for g in GROUPS], agreement)
    log.info("Проверки рейтинга: повторяемость в сезоне / после смены команды (%s пар сезонов) / у оставшихся (%s):",
             validation["n_moved"], validation["n_stayed"])
    group_names = {g.id: g.name for g in GROUPS}
    for key, row in validation["groups"].items():
        log.info("  %-20s %5.2f %6.2f %6.2f", group_names.get(key, "Итог"), row["reliability"], row["moved"],
                 row["stayed"])
    pred = validation["predictive"]
    log.info("Прогноз новых пар напарников по рейтингу прошлого сезона (%s пар), угадано: квала / финиш:", pred["pairs"])
    for key in pred["quali"]:
        log.info("  %-20s %4.0f%% %5.0f%%", group_names.get(key, "Итог"), 100 * pred["quali"][key],
                 100 * pred["race"].get(key, np.nan))

    raw = raw_stats(qp, rd)
    context = season_context(results, tables["constructors"])
    scores = pd.concat([df.assign(scope=k).reset_index() for k, df in scopes.items()], ignore_index=True)
    save_tables({"quali_pairs": qp, "race_duels": rd, "pace_pairs": pace_pairs, "teammate_ratings": teammate,
                 "lap_stats": lap_stats, "car_levels": levels, "race_weather": weather,
                 "fia_verdicts": verdicts.drop(columns=["title"]).assign(title=verdicts["title"].astype(str)),
                 "race_records": records.drop(columns=["status_detail"]).assign(
                     status_detail=records["status_detail"].astype(str)),
                 "race_facts": facts, "race_scores": start_scores,
                 "scores": scores})

    check = None
    if not args.no_backtest:
        check = _cached_backtest(seasons) if args.reuse_backtest else None
        if check is None:
            check = backtest(qp, rd, seasons, debut)
            BACKTEST_CACHE.parent.mkdir(parents=True, exist_ok=True)
            check = clean_json(check)  # обычные числа и строковые ключи: и для кэша, и для сайта
            BACKTEST_CACHE.write_text(json.dumps({"date": date.today().isoformat(), "seasons": list(seasons),
                                                  "params": [BACKTEST_WINDOW, BACKTEST_TARGETS],
                                                  "result": check}), encoding="utf-8")
        q_new, r_new = check["quali"]["new_pairs"], check["race"]["new_pairs"]
        log.info("Модель напарников, новые пары: квала — сильнейший угадан в %.0f%% из %s пар; "
                 "гонка — в %.0f%% из %s пар", 100 * q_new["season_sign_accuracy"], q_new["season_pairs"],
                 100 * r_new["season_accuracy"], r_new["season_pairs"])

    counts = {
        "quali_valid": int(qp["valid"].sum()), "quali_total": int(len(qp)),
        "race_valid": int(rd["valid"].sum()), "race_total": int(len(rd)),
        "race_excluded": {str(k): int(v) for k, v in rd.loc[~rd["valid"], "reason"].value_counts().items()},
        "starts": int(len(records)),
    }
    expert_meta = {"seasons": agreement,
                   "sources": {str(s): v["source"] for s, v in expert_raw.items()}}
    counts["pace_pairs_valid"] = int(pace_pairs["valid"].sum())
    # С какого сезона есть голосование «Гонщик дня» — раньше страница эту группу не показывает.
    counts["dotd_from"] = int(records.loc[records["dotd"], "season"].min()) if records["dotd"].any() else None
    counts["overtakes"] = int(lap_stats["overtakes_made"].sum())
    bios = driver_bios(tables["drivers"], offline=args.offline, refresh=args.refresh)

    # Все времена (1950+): упрощённая модель на F1DB — результаты, квалификация, сеть напарников, карьера.
    ever = alltime.build(archive)
    ever_check = alltime.validate(ever)
    log.info("Все времена %s–%s: пилотов в пуле %s; прогноз новых пар — квала %.0f%% из %s, финиш %.0f%% из %s; "
             "итог после смены марки %.2f (%s пар)", alltime.FIRST_YEAR, seasons[-1], int(ever["alltime"]["eligible"].sum()),
             100 * ever_check["quali"], ever_check["pairs_quali"], 100 * ever_check["race"], ever_check["pairs_race"],
             ever_check["moved"], ever_check["n_moved"])
    save_tables({"alltime_ratings": ever["alltime"].rename_axis("driver_id").reset_index(),
                 "alltime_seasons": ever["seasons"]})

    # F1.5 — справочная таблица без топ-команд (в рейтинг не входит): официальная классификация,
    # очки по нынешней системе, граница топа — самая большая просадка в Кубке конструкторов.
    f15_data = f15.payload(tables["results"], tables["constructors"], tables["standings"])
    last_f15 = f15_data["seasons"][str(seasons[-1])]
    rule = last_f15["rule"]
    log.info("F1.5 %s: топ — %s%s", seasons[-1], ", ".join(last_f15["top"]),
             f" (просадка {rule['drop']} очков: {rule['after']} → {rule['next']})" if rule["kind"] == "drop" else
             " (как в прошлом сезоне: гонок пока мало)")

    cards = dict(zip(tables["careers"]["f1db_id"], tables["careers"]["driver_id"])) \
        if "f1db_id" in tables["careers"] else {}   # пилот F1DB → его полная карточка 1996+
    export_web(tables, scopes, teammate, raw, context, models_hyper, check, expert_meta, counts, expectations, graph,
               draws, bios, incident_lists(records), validation, conditions, {"wet": wet, "tracks": tracks},
               alltime.payload(ever, archive, ever_check, cards), by_round.encode(rounds_out), f15=f15_data,
               race_analysis=race_data)
    log.info("Разбор гонок: гонок %s, файлов сезонов — %s; расчёт и выгрузка — %.0f с",
             int(records[["season", "round"]].drop_duplicates().shape[0]), len(seasons),
             time.time() - analysis_started)

    _log_scope(scopes[PERIOD], names, f"Общий рейтинг {seasons[0]}–{seasons[-1]}", 15)
    _log_scope(scopes[str(seasons[-1])], names, f"Сезон {seasons[-1]}", 8)
    log.info("Готово за %.0f с. Сайт: web/index.html", time.time() - started)


if __name__ == "__main__":
    main()
