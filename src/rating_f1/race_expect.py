"""Ожидание места на финише по темпу машины и месту на старте.

Зачем модуль. В разборе гонки читателю нужно понятное ожидание: где обычно финиширует
машина такого темпа и с такого места на старте. Прежнее ожидание (features/car_level.exp_pos)
берёт среднее место машин такого же уровня по корзинам отрыва и не смотрит на старт: машина
со старта 3-го и со старта 18-го получает одно и то же. Поэтому здесь ожидание считается
двумя способами — только по темпу машины (exp_car) и по темпу плюс старт (exp_finish) — и
сверяется с фактом. В рейтинг это не идёт: exp_pos остаётся признаком «Сверх уровня машины»,
а новые поля нужны только разбору гонки.

Как считается. Место машины по уровню — внутри этапа: car_gap (отрыв от лучшей машины, %:
темп этого и соседних ±2 этапов с поправкой на пилотов, features/car_level) сортируется среди
всех машин этого этапа, включая сошедших; 1 — самая быстрая, напарники едут на одной машине
и делят место. Берётся именно car_gap, а не темп самой гонки: темп гонки зависит от того,
как проехал пилот, и ожидание по нему объясняло бы результат самим результатом — блестящая
гонка поднимала бы и планку. car_gap — тот же уровень машины, что в рейтинге, и не знает
исхода, который объясняет. Строка без car_gap (у машины нет данных о темпе) остаётся без
ожидания. Старт — место на решётке; старт с пит-лейна (grid = 0) и неизвестный — последнее
место среди стартовавших. Для каждого сезона отдельно обучается линейная модель (МНК)
по финишировавшим гонкам соседних ±WINDOW сезонов, сам сезон в обучение не входит: так
модель не подсматривает исход гонок, которые объясняет. Ожидание обрезается до [1, число
стартовавших]: в гонке не может финишировать больше машин, чем вышло на старт.

Почему старт с пит-лейна — последнее место. У такой машины нет места на решётке, но по правилам
она стартует позади всех; считать её первой или пропускать значило бы выбросить из проверки
именно те гонки, где старт решает больше всего.

Почему точность меряется по финишировавшим с местом на решётке. У старта с пит-лейна нет места,
с которым сравнивать «финиш = старт», и его ошибка раздула бы именно эту базовую оценку. Само
ожидание для таких машин считается — оно есть в файлах сезонов, — а в среднюю ошибку идут
гонки, где все четыре ориентира определены одинаково.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .clean.status import FINISHED

KEY = ["season", "round"]
# Окно соседних сезонов — как у уровня машины (features/car_level.ERA_WINDOW): регламент, надёжность
# и плотность пелотона меняются от эпохи к эпохе, и общая модель по 30 годам смазала бы ожидание.
WINDOW = 2
# Три коэффициента полной модели — меньше трёх строк её не определяют.
MIN_TRAIN = 3
# Поля, которые модуль добавляет к строкам гонки.
EXPECT_COLS = ["car_rank", "exp_car", "exp_finish"]


def car_places(records: pd.DataFrame) -> pd.DataFrame:
    """Место машины по уровню на каждом этапе: (сезон, этап, команда) → 1 — самая быстрая.

    car_gap — отрыв от лучшей машины этого же этапа (features/car_level): темп этого и соседних
    ±2 этапов с поправкой на пилотов; меньше — быстрее. Сортировка идёт внутри (сезон, этап)
    среди всех машин этапа, включая сошедших: общий ранжир по всей таблице поставил бы машину
    слабого этапа позади машин быстрого. Напарники делят место (у них один car_gap), следующая
    машина получает место за ними. У машины без car_gap места нет — и ожидания тоже.
    """
    car = records[KEY + ["constructor_id", "car_gap"]].drop_duplicates(KEY + ["constructor_id"])
    car["car_rank"] = car.groupby(KEY)["car_gap"].rank(method="min", ascending=True)
    return car[KEY + ["constructor_id", "car_rank"]]


def start_places(grid: pd.Series, starters: pd.Series) -> pd.Series:
    """Место на старте: grid; пит-лейн (0) и неизвестное — последнее среди стартовавших."""
    start = grid.astype(float)
    return start.where(start > 0, starters)


def _fit(y: np.ndarray, car: np.ndarray, start: np.ndarray):
    """МНК: финиш ≈ a + b·место машины + c·старт и отдельно финиш ≈ a + b·место машины."""
    full = np.column_stack([np.ones(len(y)), car, start])
    coef, *_ = np.linalg.lstsq(full, y, rcond=None)
    only_car = np.column_stack([np.ones(len(y)), car])
    coef_car, *_ = np.linalg.lstsq(only_car, y, rcond=None)
    return coef, coef_car


def _frame(records: pd.DataFrame) -> pd.DataFrame:
    """Строки гонок с местом машины и стартом; starters — сколько машин вышло на старт."""
    cols = KEY + ["driver_id", "constructor_id", "grid", "finish_pos", "category", "car_gap"]
    frame = records[cols].copy()
    frame["starters"] = frame.groupby(KEY)["driver_id"].transform("size")
    places = car_places(records).set_index(KEY + ["constructor_id"])["car_rank"]
    keys = pd.MultiIndex.from_frame(frame[KEY + ["constructor_id"]])
    frame["car_rank"] = places.reindex(keys).to_numpy(dtype=float)
    frame["start"] = start_places(frame["grid"], frame["starters"])
    return frame


def expectations(records: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Ожидание места для каждой строки гонки и сводка проверки точности.

    records — старты пилота (features/stats.race_records): season, round, driver_id,
    constructor_id, grid, finish_pos, category, car_gap и exp_pos прежнего ожидания (если есть).
    Возвращает таблицу с индексом records.index и столбцами EXPECT_COLS и сводку для
    meta.race_analysis.expectation: окно, сезоны, строк проверки, средние ошибки exp_pos,
    «финиш = старт», exp_car и exp_finish (в местах) и коэффициенты модели последнего сезона.

    Ожидание есть у всех строк, где известны место машины и старт, включая сошедших: на карточке
    разбора гонки отметка нужна и им. У машины без car_gap ожидания нет (пусто), и в оценке
    точности такие строки не участвуют. Модель для каждого сезона обучается на финишировавших
    соседних ±WINDOW сезонов и обрезает прогноз до числа стартовавших.
    """
    frame = _frame(records)
    frame["exp_pos"] = records["exp_pos"].to_numpy(dtype=float) if "exp_pos" in records else np.nan
    known = frame["car_rank"].notna() & frame["start"].notna()
    finished = (frame["category"] == FINISHED) & frame["finish_pos"].notna() & known
    pool_all = frame[finished]

    out = pd.DataFrame(np.nan, index=records.index, columns=EXPECT_COLS)
    out["car_rank"] = frame["car_rank"].to_numpy(dtype=float)
    seasons = sorted(int(s) for s in frame["season"].unique())
    model = None
    for season in seasons:
        pool = pool_all[(pool_all["season"] - season).abs().between(1, WINDOW)]
        if len(pool) < MIN_TRAIN:
            continue
        coef, coef_car = _fit(pool["finish_pos"].to_numpy(float),
                              pool["car_rank"].to_numpy(float),
                              pool["start"].to_numpy(float))
        rows = frame[frame["season"] == season]
        car = rows["car_rank"].to_numpy(float)
        start = rows["start"].to_numpy(float)
        limit = rows["starters"].to_numpy(float)
        out.loc[rows.index, "exp_car"] = np.clip(coef_car[0] + coef_car[1] * car, 1.0, limit)
        out.loc[rows.index, "exp_finish"] = np.clip(
            coef[0] + coef[1] * car + coef[2] * start, 1.0, limit)
        if season == seasons[-1]:
            model = {
                "season": season,
                "intercept": round(float(coef[0]), 4),
                "car_rank": round(float(coef[1]), 4),
                "grid": round(float(coef[2]), 4),
                "car_only": {"intercept": round(float(coef_car[0]), 4),
                             "car_rank": round(float(coef_car[1]), 4)},
            }

    # Точность — на финишировавших с местом на решётке: у старта с пит-лейна «финиш = старт»
    # сравнивать не с чем (см. докстринг модуля).
    check = pool_all[pool_all["grid"] > 0].copy()
    check["exp_car"] = out.loc[check.index, "exp_car"]
    check["exp_finish"] = out.loc[check.index, "exp_finish"]
    check = check.dropna(subset=["exp_pos", "exp_car", "exp_finish"])

    errors = {}
    for name, values in (("exp_pos", check["exp_pos"]), ("grid", check["start"]),
                         ("car", check["exp_car"]), ("finish", check["exp_finish"])):
        errors[name] = round(float((values - check["finish_pos"]).abs().mean()), 2) if len(check) else None
    summary = {
        "window": WINDOW,
        "seasons": [seasons[0], seasons[-1]] if seasons else [],
        "rows": int(len(check)),
        "error": errors,
        "model": model,
    }
    return out, summary
