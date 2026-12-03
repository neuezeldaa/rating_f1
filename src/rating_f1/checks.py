"""Проверки данных сайта перед публикацией: python -I -m rating_f1.checks

Сайт обновляется сам (GitHub Actions), поэтому перед выкладкой проверяем то, что увидит
посетитель: все ли сезоны на месте, баллы в пределах шкалы, места без пропусков, есть ли
пересчёты для вилок, не провалились ли проверки модели, читаются ли файлы сезонов разбора
гонок (races_problems: победитель, шкалы, шансы на титул, разложение позиции и размер файла).
Если источник поменяет формат или расчёт сломается, проверка остановит выкладку — на сайте
останется прошлая версия.
"""
from __future__ import annotations

import base64
import json
import math
import re
import sys
from datetime import date
from pathlib import Path

import numpy as np

from .config import WEB_DATA
from .f15 import MODERN_FROM, TOP_MAX, standings

SEASON_DRIVERS = (15, 32)   # пилотов в пуле сезона — с запасом на подмены и малые сезоны
PERIOD_DRIVERS = 50         # в общей сводке — не меньше
MAX_DATA_AGE_DAYS = 200     # последняя гонка не старше (межсезонье — около 100 дней)
# Файл сезона грузится на странице только при открытии разбора гонки, но всё же должен оставаться
# лёгким: 400 КБ — с запасом над нынешними файлами (см. отчёт пайплайна).
MAX_RACE_FILE_KB = 400
# Части данных сайта подключаются по одной: самая большая — season/all с пересчётами вилок
# (около 870 КБ), поэтому 1200 КБ — с запасом; больше значит, что в часть попало лишнее.
MAX_PART_KB = 1200
# Ключи контракта данных сайта: из них собрана вся сводка data.js и части web/data/<часть>.js.
CONTRACT_KEYS = ("meta", "drivers", "scopes", "graph", "draws", "alltime", "by_round", "f15", "races")
# Шансы на титул упакованы с округлением до 4 знаков: на 20 участников это до 0,001.
ODDS_TOL = 0.001
# Тождество разложения позиции проверяем с запасом на округление элементов разложения.
WATERFALL_TOL = 0.01
# Калибровка шансов на победу по кругам: средняя ошибка по корзинам не больше этого (сейчас 0,2 п.п.),
# иначе цифрам на графике верить нельзя.
MAX_WIN_CAL_ERROR = 3.0
# Сумма шансов на одном круге — не больше 100% с запасом на округление до процентов.
MAX_WIN_SUM = 104


def read_season_file(path: Path) -> dict:
    """Прочитать файл сезона web/data/races/<сезон>.js: снять обёртку и вернуть JSON."""
    text = Path(path).read_text(encoding="utf-8")
    match = re.search(r'window\.F1_RACES\[[^\]]*\]\s*=\s*(\{.*\})\s*;', text, re.S)
    if match is None:
        raise ValueError(f"{path}: нет обёртки window.F1_RACES[...] = {{…}};")
    return json.loads(match.group(1))
# Нижние границы проверок модели (сейчас: повторяемость итога 0,93, после смены команды 0,65,
# сверка с экспертами 0,90): ниже — расчёт, скорее всего, сломан.
MIN_RELIABILITY = 0.85
MIN_MOVED = 0.40
MIN_EXPERTS = 0.60


def _load(name: str):
    return json.loads((WEB_DATA / name).read_text(encoding="utf-8"))


def _finite(x) -> bool:
    return isinstance(x, (int, float)) and math.isfinite(x)


def problems(meta: dict, scopes: dict, draws: dict | None, today: date | None = None) -> list[str]:
    """Список найденных проблем; пустой — можно публиковать."""
    out = []
    today = today or date.today()
    through = meta.get("data_through") or {}
    try:
        last = date.fromisoformat(through.get("date", ""))
        if last > today:
            out.append(f"последняя гонка в будущем: {last}")
        elif (today - last).days > MAX_DATA_AGE_DAYS:
            out.append(f"данные устарели: последняя гонка {last}")
    except ValueError:
        out.append("нет даты последней гонки")

    first, last_season = meta.get("period", [None, None])
    expected = {"all"} | {str(y) for y in range(first, last_season + 1)} if first and last_season else {"all"}
    missing = expected - set(scopes)
    if missing:
        out.append(f"нет охватов: {', '.join(sorted(missing))}")

    for key, entries in scopes.items():
        pool = [e for e in entries if e.get("eligible")]
        lo, hi = (PERIOD_DRIVERS, 10_000) if key == "all" else SEASON_DRIVERS
        if not lo <= len(pool) <= hi:
            out.append(f"{key}: пилотов в пуле {len(pool)} (ожидается {lo}–{hi if hi < 10_000 else '…'})")
        bad = [e["id"] for e in pool if not (_finite(e.get("rating")) and 0 <= e["rating"] <= 100)]
        if bad:
            out.append(f"{key}: балл вне 0–100 или пустой у {', '.join(bad[:5])}")
        ranks = sorted(e.get("rank") for e in pool if isinstance(e.get("rank"), int))
        if len(ranks) != len(pool) or (ranks and (ranks[0] != 1 or ranks[-1] > len(pool))):
            out.append(f"{key}: места с пропусками")
        empty = [e["id"] for e in pool if not all(_finite(v) for v in (e.get("s") or {}).values())]
        if empty:
            out.append(f"{key}: пустые баллы групп у {', '.join(empty[:5])}")
        if draws is not None and meta.get("draws") and key not in draws:
            out.append(f"{key}: нет пересчётов для вилок")

    groups = (meta.get("validation") or {}).get("groups") or {}
    overall = groups.get("overall") or {}
    if not _finite(overall.get("reliability")) or overall["reliability"] < MIN_RELIABILITY:
        out.append(f"повторяемость итога {overall.get('reliability')} < {MIN_RELIABILITY}")
    if not _finite(overall.get("moved")) or overall["moved"] < MIN_MOVED:
        out.append(f"итог после смены команды {overall.get('moved')} < {MIN_MOVED}")
    expert = (meta.get("validation") or {}).get("expert_spearman")
    if _finite(expert) and expert < MIN_EXPERTS:
        out.append(f"сверка с экспертами {expert} < {MIN_EXPERTS}")
    return out


def alltime_problems(ever: dict) -> list[str]:
    """Рейтинг всех времён: пилоты на месте, баллы в шкале, проверки модели не провалены."""
    out = []
    people = ever.get("drivers") or []
    if len(people) < 100:
        out.append(f"все времена: пилотов {len(people)} (ожидается от 100)")
    if any(not (_finite(d.get("rating")) and 0 <= d["rating"] <= 100) for d in people):
        out.append("все времена: балл вне 0–100 или пустой")
    check = ever.get("validation") or {}
    if not _finite(check.get("quali")) or check["quali"] < 0.6:
        out.append(f"все времена: прогноз новых пар в квалификации {check.get('quali')} < 0.6")
    if not _finite(check.get("moved")) or check["moved"] < MIN_MOVED:
        out.append(f"все времена: итог после смены марки {check.get('moved')} < {MIN_MOVED}")
    return out


def rounds_problems(rounds: dict, scopes: dict) -> list[str]:
    """Рейтинг по ходу сезона: есть у каждого сезона, а после последнего этапа z групп совпадают
    с итоговыми (с точностью упаковки для страницы)."""
    out = []
    missing = sorted(k for k in scopes if k != "all" and k not in rounds)
    if missing:
        out.append(f"нет рейтинга по ходу сезона: {', '.join(missing)}")
    for key, d in rounds.items():
        entries = {e["id"]: e for e in scopes.get(key, [])}
        shape = (len(d["ids"]), len(d["groups"]), len(d["rounds"]))
        packed = np.frombuffer(base64.b64decode(d["z"]), dtype="<i2")
        if packed.size != math.prod(shape):
            out.append(f"{key}: по ходу сезона — неверный размер данных")
            continue
        packed = packed.reshape(shape)
        worst = 0.0
        for i, driver in enumerate(d["ids"]):
            groups = (entries.get(driver) or {}).get("g") or {}
            for j, group in enumerate(d["groups"]):
                value = packed[i, j, -1]
                if value != d["missing"] and _finite(groups.get(group)):
                    worst = max(worst, abs(value / d["scale"] - groups[group]))
        if worst > 0.01:
            out.append(f"{key}: по ходу сезона после последнего этапа расходится с итогом на {worst:.3f} z")
    return out


def f15_problems(data: dict, scopes: dict) -> list[str]:
    """F1.5: есть у каждого сезона, в топе — команды этого сезона (не больше TOP_MAX), а с 2025 года,
    когда официальные очки считаются так же, пересчёт без исключений даёт ровно официальные очки."""
    out = []
    seasons = data.get("seasons") or {}
    missing = sorted(k for k in scopes if k != "all" and k not in seasons)
    if missing:
        out.append(f"F1.5: нет сезонов {', '.join(missing)}")
    for key, season in seasons.items():
        top = season.get("top") or []
        if not top or len(top) > TOP_MAX or not set(top) <= set(season.get("teams") or []):
            out.append(f"F1.5 {key}: странный топ {top}")
        if not season.get("events"):
            out.append(f"F1.5 {key}: нет гонок")
            continue
        if int(key) >= MODERN_FROM:
            drv, _ = standings(season)
            real = {d: v[1] for d, v in (season.get("real") or {}).items() if v and v[1] is not None}
            bad = [d for d, p in zip(drv["driver_id"], drv["points"]) if d in real and abs(p - real[d]) > 1e-6]
            if bad:
                out.append(f"F1.5 {key}: без исключений очки расходятся с официальными у {', '.join(bad[:5])}")
    return out


def calendar_problems(meta: dict) -> list[str]:
    """Календарь сезона: все этапы по порядку, даты ГГГГ-ММ-ДД по возрастанию, трасса указана.

    Нужен главной странице (ближайшая гонка); у старых данных его нет — тогда проверять нечего.
    """
    out = []
    calendar = meta.get("calendar") or {}
    for key, rows in calendar.items():
        scheduled = ((meta.get("season_races") or {}).get(key) or {}).get("scheduled")
        if scheduled is not None and len(rows) != scheduled:
            out.append(f"календарь {key}: этапов {len(rows)}, в сезоне {scheduled}")
        days = []
        for number, text, circuit in rows:
            try:
                if not isinstance(text, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
                    raise ValueError(text)
                days.append(date.fromisoformat(text))
            except ValueError:
                out.append(f"календарь {key}, этап {number}: дата {text!r} — нужна ГГГГ-ММ-ДД")
            if not circuit:
                out.append(f"календарь {key}, этап {number}: нет трассы")
        if days != sorted(days):
            out.append(f"календарь {key}: даты этапов идут не по порядку")
    return out


def _index_problems(key: str, rnd: int, drivers: list, winner: str | None, entry: list) -> list[str]:
    """Подиум и дата строки указателя: три пилота сезона, первым победитель, дата ГГГГ-ММ-ДД.

    Поля добавлены в конец строки, поэтому у старого указателя их нет — тогда проверять нечего.
    """
    out = []
    podium = entry[5] if len(entry) > 5 else None
    if podium is not None:
        if not isinstance(podium, list) or len(podium) != 3:
            out.append(f"разбор гонок {key}, этап {rnd}: подиум в указателе {podium!r} — "
                       "нужен список из трёх пилотов")
        else:
            for driver in podium:
                if driver is not None and driver not in drivers:
                    out.append(f"разбор гонок {key}, этап {rnd}: в подиуме пилот {driver}, "
                               "которого нет в файле")
            if podium[0] != winner:
                out.append(f"разбор гонок {key}, этап {rnd}: первый на подиуме {podium[0]}, "
                           f"победитель {winner}")
    if len(entry) > 6:
        text = entry[6]
        try:
            if not isinstance(text, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
                raise ValueError(text)
            date.fromisoformat(text)
        except ValueError:
            out.append(f"разбор гонок {key}, этап {rnd}: дата в указателе {text!r} — нужна ГГГГ-ММ-ДД")
    return out


def expectation_problems(meta: dict) -> list[str]:
    """Ожидание места должно быть точнее «финиш = старт» и прежней оценки по уровню машины.

    Страница обещает читателю, что ожидание по темпу машины и старту точнее простых ориентиров;
    если средняя ошибка выросла, карточка «Ожидание и факт» говорила бы неправду. Проверяем только
    при наличии сводки (у старых данных её нет — тогда проверять нечего).
    """
    errors = ((meta.get("race_analysis") or {}).get("expectation") or {}).get("error") or {}
    finish = errors.get("finish")
    if not all(_finite(errors.get(name)) for name in ("grid", "exp_pos", "finish")):
        return []
    out = []
    for name, label in (("grid", "«финиш = старт»"), ("exp_pos", "прежней оценки по уровню машины")):
        if finish >= errors[name]:
            out.append(f"ожидание места {finish} не точнее {label} ({errors[name]})")
    return out


def win_problems(meta: dict) -> list[str]:
    """Шансы на победу по кругам: модель точнее «места и отрывов» на каждой точке и откалибрована.

    Страница говорит, насколько прогнозу можно верить, поэтому если он перестал быть лучше простого
    правила, шансы на графике — неправда. Данных без блока win (старый формат) проверять не у чего.
    """
    win = (meta.get("race_analysis") or {}).get("win")
    if not win:
        return []
    out = []
    for item in win.get("checks") or []:
        share = item.get("share")
        model, gaps = item.get("model") or {}, item.get("gaps") or {}
        for key in ("ll", "brier"):
            if not (_finite(model.get(key)) and _finite(gaps.get(key))):
                out.append(f"шансы на победу, {share}: нет метрики {key}")
            elif model[key] >= gaps[key]:
                out.append(f"шансы на победу, {share}: {key} модели {model[key]:.3f} не лучше "
                           f"«места и отрывов» {gaps[key]:.3f}")
    error = win.get("cal_error")
    if not _finite(error) or error > MAX_WIN_CAL_ERROR:
        out.append(f"шансы на победу: ошибка калибровки {error} больше {MAX_WIN_CAL_ERROR} п.п.")
    return out


def _win_curve_problems(key: str, rnd: int, race: dict, drivers: list) -> list[str]:
    """Кривая шансов гонки: пилоты известны, байт ровно пилоты × круги, шансы 0–100 (255 — не в гонке)."""
    win = race.get("win")
    if win is None:
        return []
    where = f"разбор гонок {key}, этап {rnd}"
    people, laps = win.get("drivers") or [], win.get("laps")
    if not people or not all(isinstance(i, int) and 0 <= i < len(drivers) for i in people):
        return [f"{where}: в кривой шансов нет пилотов или они не из списка сезона"]
    values = np.frombuffer(base64.b64decode(win.get("p") or ""), dtype=np.uint8)
    if not isinstance(laps, int) or values.size != len(people) * laps:
        return [f"{where}: кривая шансов {values.size} байт, нужно {len(people)} × {laps}"]
    table = values.reshape(len(people), laps)
    out = []
    if not bool(((table <= 100) | (table == 255)).all()):
        out.append(f"{where}: шанс на победу вне 0–100")
    if bool((np.where(table == 255, 0, table).sum(axis=0) > MAX_WIN_SUM).any()):
        out.append(f"{where}: сумма шансов на победу на круге больше 100%")
    return out


def races_problems(meta: dict, index: dict, folder: Path) -> list[str]:
    """Разбор гонок: файл каждого сезона, его размер, победитель, шкалы и шансы на титул.

    Проверяем то, что увидит страница: у каждого сезона из meta.scopes есть файл и запись в
    указателе; гонок в файле — сколько завершено в сезоне (одного этапа может не быть: гонка с
    меньше чем 10 стартовавшими не идёт в статистику, Гран-при США 2005); у победителя из
    указателя finish = 1, у подиума — три пилота сезона и первым победитель, дата — ГГГГ-ММ-ДД;
    score и индекс зрелищности в 0–100; шансы на титул до и после этапа
    дают в сумме 1 по пилотам и командам; разложение изменения позиции сходится у
    классифицированных с полными данными; ожидание места в пределах [1, число стартовавших]
    и точнее простых ориентиров (expectation_problems); шансы на победу по кругам — в 0–100, а сама
    модель лучше «места и отрывов» и откалибрована (win_problems). Файл сезона — не больше
    MAX_RACE_FILE_KB.
    """
    out = expectation_problems(meta) + win_problems(meta) + calendar_problems(meta)
    season_races = meta.get("season_races") or {}
    folder = Path(folder)
    for key in sorted(k for k in (meta.get("scopes") or []) if k != "all"):
        entries = index.get(key) or []
        if not entries:
            out.append(f"разбор гонок: нет записи в указателе для сезона {key}")
        path = folder / f"{key}.js"
        if not path.exists():
            out.append(f"разбор гонок: нет файла сезона {key}")
            continue
        size_kb = path.stat().st_size / 1024
        if size_kb > MAX_RACE_FILE_KB:
            out.append(f"разбор гонок {key}: файл {size_kb:.0f} КБ больше {MAX_RACE_FILE_KB} КБ")
        try:
            data = read_season_file(path)
        except (ValueError, json.JSONDecodeError) as exc:
            out.append(f"разбор гонок {key}: файл не читается ({exc})")
            continue
        if int(data.get("season") or 0) != int(key):
            out.append(f"разбор гонок {key}: в файле сезон {data.get('season')}")
        races = data.get("races") or []
        completed = (season_races.get(key) or {}).get("completed")
        if completed is not None and len(races) not in (completed, completed - 1):
            out.append(f"разбор гонок {key}: гонок {len(races)}, завершено {completed}")
        cols = data.get("cols") or []
        pos = {name: i for i, name in enumerate(cols)}
        drivers = data.get("drivers") or []
        by_round = {int(e[0]): e for e in entries if e}
        winner_team = (meta.get("winner_teams") or {}).get(key) or {}
        seen = set()
        for race in races:
            rnd = int(race.get("round") or 0)
            seen.add(rnd)
            rows = race.get("rows") or []
            winners = [r for r in rows if pos.get("finish") is not None
                       and r[pos["finish"]] == 1]
            if not winners:
                out.append(f"разбор гонок {key}, этап {rnd}: нет финишировавшего первым")
            else:
                didx = winners[0][pos["driver"]] if pos.get("driver") is not None else None
                winner = drivers[didx] if isinstance(didx, int) and 0 <= didx < len(drivers) else None
                entry = by_round.get(rnd)
                if entry is None:
                    out.append(f"разбор гонок {key}, этап {rnd}: нет в указателе")
                else:
                    if entry[1] != winner:
                        out.append(f"разбор гонок {key}, этап {rnd}: в указателе победитель "
                                   f"{entry[1]}, в файле {winner}")
                    out.extend(_index_problems(key, rnd, drivers, winner, entry))
                # Команда победителя из meta — та же, что в файле сезона (цвет столбика на странице).
                teams = data.get("teams") or []
                tidx = winners[0][pos["team"]] if pos.get("team") is not None else None
                team = teams[tidx] if isinstance(tidx, int) and 0 <= tidx < len(teams) else None
                if winner_team and winner_team.get(str(rnd)) != team:
                    out.append(f"разбор гонок {key}, этап {rnd}: команда победителя "
                               f"{winner_team.get(str(rnd))}, в файле {team}")
            for r in rows:
                score = r[pos["score"]] if pos.get("score") is not None else None
                if score is not None and not (_finite(score) and 0 <= score <= 100):
                    out.append(f"разбор гонок {key}, этап {rnd}: score вне 0–100")
                    break
            # Ожидание не может быть за пределами стартового поля: больше мест, чем машин на старте,
            # в гонке нет. Проверяем только строки, где поля ожидания есть (старые файлы — без них).
            exp_idx = [pos.get(name) for name in ("exp_car", "exp_finish")]
            if all(i is not None for i in exp_idx):
                starters = len(rows)
                bad = any(v is not None and not (_finite(v) and 1 - 1e-6 <= v <= starters + 1e-6)
                          for r in rows for v in (r[i] for i in exp_idx))
                if bad:
                    out.append(f"разбор гонок {key}, этап {rnd}: ожидание места вне 1–{starters}")
            spect = (race.get("spectacle") or {}).get("index")
            if spect is not None and not (_finite(spect) and 0 <= spect <= 100):
                out.append(f"разбор гонок {key}, этап {rnd}: индекс зрелищности вне 0–100")
            odds = race.get("odds") or {}
            for kind in ("drivers", "teams"):
                cells = odds.get(kind) or []
                for col, name in ((1, "до"), (2, "после")):
                    total = sum(c[col] for c in cells)
                    if cells and abs(total - 1) > ODDS_TOL + 1e-9:
                        out.append(f"разбор гонок {key}, этап {rnd}: сумма шансов на титул "
                                   f"{name} этапа {total:.4f} ≠ 1")
            out.extend(_win_curve_problems(key, rnd, race, drivers))
            water = race.get("waterfall") or []
            if len(water) != len(rows):
                out.append(f"разбор гонок {key}, этап {rnd}: разложение не совпадает со строками")
                continue
            for r, w in zip(rows, water):
                grid = r[pos["grid"]] if pos.get("grid") is not None else None
                finish = r[pos["finish"]] if pos.get("finish") is not None else None
                if grid is None or finish is None or any(v is None for v in w):
                    continue
                if abs((grid - finish) - sum(w)) > WATERFALL_TOL:
                    out.append(f"разбор гонок {key}, этап {rnd}: разложение позиции не сходится")
                    break
        missing = sorted(set(by_round) - seen)
        if missing:
            out.append(f"разбор гонок {key}: в указателе есть этапы без файла: {missing[:5]}")
    return out


def read_part_file(path: Path) -> dict:
    """Прочитать файл части web/data/<часть>.js: снять обёртку window.F1_PARTS[...] и вернуть JSON."""
    text = Path(path).read_text(encoding="utf-8")
    match = re.search(r'window\.F1_PARTS\[[^\]]*\]\s*=\s*(\{.*\})\s*;', text, re.S)
    if match is None:
        raise ValueError(f"{path}: нет обёртки window.F1_PARTS[...] = {{…}};")
    return json.loads(match.group(1))


def parts_problems(meta: dict, folder: Path, contract: dict | None = None) -> list[str]:
    """Части данных сайта: читаются, полный набор на месте, слияние совпадает с JSON-контрактом.

    Страница подключает только нужные части и сливает их на один уровень, поэтому проверяем, что
    есть core и season/<охват> для каждого охвата из meta.scopes, что из частей собирается ровно
    payload из JSON-файлов (ни ключ, ни охват не потерян и не лишний) и что ни одна часть не больше
    MAX_PART_KB. contract — уже загруженный payload; без него JSON-файлы читаются из folder.
    """
    out = []
    folder = Path(folder)
    if contract is None:
        contract = {}
        for key in CONTRACT_KEYS:
            path = folder / f"{key}.json"
            if path.exists():
                contract[key] = json.loads(path.read_text(encoding="utf-8"))

    # Обязательные части — core и охват каждого сезона; alltime, graph и f15 читаем, если есть.
    names = ["core"] + [f"season/{key}" for key in (meta.get("scopes") or [])]
    season_dir = folder / "season"
    if season_dir.is_dir():
        for path in season_dir.glob("*.js"):
            name = f"season/{path.stem}"
            if name not in names:
                names.append(name)                    # устаревшая часть — тоже в проверку
    for name in ("alltime", "graph", "f15"):
        if (folder / f"{name}.js").exists():
            names.append(name)

    parts = {}
    for name in names:
        path = folder / f"{name}.js"
        if not path.exists():
            lost = " (потерян охват)" if name.startswith("season/") else ""
            out.append(f"части: нет файла {name}.js{lost}")
            continue
        size_kb = path.stat().st_size / 1024
        if size_kb > MAX_PART_KB:
            out.append(f"части {name}: файл {size_kb:.0f} КБ больше {MAX_PART_KB} КБ")
        try:
            parts[name] = read_part_file(path)
        except (ValueError, json.JSONDecodeError) as exc:
            out.append(f"части {name}: файл не читается ({exc})")

    merged = {}
    for name, part in parts.items():
        for key, value in part.items():
            if not isinstance(value, dict):
                out.append(f"части {name}: «{key}» — не словарь")
                continue
            merged.setdefault(key, {}).update(value)
    for key in sorted(set(merged) | set(contract)):
        if merged.get(key) == contract.get(key):
            continue
        if key not in contract:
            out.append(f"части: лишний ключ «{key}»")
        elif key not in merged:
            out.append(f"части: потерян ключ «{key}»")
        else:
            out.append(f"части: ключ «{key}» расходится с {key}.json")
    return out


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    meta, scopes = _load("meta.json"), _load("scopes.json")
    draws = _load("draws.json") if (WEB_DATA / "draws.json").exists() else None
    found = problems(meta, scopes, draws)
    if (WEB_DATA / "alltime.json").exists():
        found += alltime_problems(_load("alltime.json"))
    if (WEB_DATA / "by_round.json").exists():
        found += rounds_problems(_load("by_round.json"), scopes)
    if (WEB_DATA / "f15.json").exists():
        found += f15_problems(_load("f15.json"), scopes)
    if (WEB_DATA / "races.json").exists():
        found += races_problems(meta, _load("races.json"), WEB_DATA / "races")
    if (WEB_DATA / "core.js").exists():
        found += parts_problems(meta, WEB_DATA)
    if found:
        print("Проверки перед публикацией НЕ пройдены:")
        for p in found:
            print(" -", p)
        sys.exit(1)
    print(f"Проверки перед публикацией пройдены: {len(scopes)} охватов, "
          f"данные после этапа {meta['data_through']['race_name']} {meta['data_through']['season']}.")


if __name__ == "__main__":
    main()
