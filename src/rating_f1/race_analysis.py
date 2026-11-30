"""Разбор отдельной гонки: что происходило на трассе, из чего сложилась смена мест и как
выступил каждый пилот.

Зачем модуль. Рейтинг отвечает на вопрос «насколько быстр пилот», но не показывает, как
складывалась гонка: сколько было борьбы, когда менялся лидер, кому смена позиции досталась
обгоном, а кому — чужим пит-стопом или сходом. Для страницы «Анализ гонки» нужны факты,
которые считаются только по кругам (сезоны 1996+), разложение изменения позиции
«старт → финиш» по кругам, оценка каждого пилота за гонку, герой дня и главное разочарование.
В рейтинг пилотов это не идёт: здесь измеряется ход гонки и один день, а не качество пилота,
и путать одно с другим значило бы поощрять пилотов за удачные сходы соперников.

Почему разложение устроено именно так. Место в конце круга меняется по четырём причинам:
пилот обогнал или его обогнали на трассе (passes_by_lap), он сам был в боксах, кто-то из
бывших впереди сошёл, или место «поехало» по чужой причине — чужие пит-стопы, нейтрализации,
ошибки в данных. Сумма по кругам обязана в точности дать изменение места за гонку, иначе
разложение бесполезно: остаток не прячем, а записываем в other. Штрафы и прочие переводы
позиции после финиша (penalties) — разница между местом на последнем круге и классификацией.

Почему оценка за гонку устроена как рейтинг. Каждый старт оценивается той же схемой, что и
сезон в composite: признак → z среди пула → среднее z признаков группы → нормировка группы →
взвешенная сумма → шкала 50 + 15·z. Пул здесь — все старты одного сезона (пилот × гонка),
поэтому 50 — типичный старт этого сезона, а не типичный пилот. Признаки те же по смыслу, но
за одну гонку: результат, выступление сверх машины, квалификация, темп, борьба и сравнение
с напарником. На сайте итог будет собираться из оценок групп при текущих весах страницы,
поэтому группы отдаются отдельно.

Почему сходы считаются так. Сход по технике, чужая ошибка, неясный статус и дисквалификация
ничего не говорят о пилоте: результат (очки, место, позиции сверх машины, отыгрыш за гонку)
не сравниваем, а оцениваем то, что он успел показать, — квалификацию, темп до схода и первый
круг (partial). Своя ошибка — наоборот, его результат: очки нулевые, а «очки сверх машины»
считаются, места на финише нет. Так пилот не получает очков за аварию и не наказывается
дважды за поломку.

Почему герой гонки — по nocar. Итоговый балл смешивает результат, квалификацию, темп и
борьбу, и в нём машина видна не всегда. nocar — среднее двух групп, которые меряют
выступление относительно машины («Сверх уровня машины» и «Против напарника»), поэтому герой
гонки — тот, кто сделал больше своих возможностей, а не тот, кто приехал первым на быстрой
машине. Проверки score_checks показывают, насколько такая оценка повторяема и связана с
рейтингом сезона; в рейтинг она не входит.

Почему зрелищность — перцентиль внутри эпохи, а не сырые значения. Индекс отвечает не на
вопрос «понравилась ли гонка», а на то, насколько насыщенной была борьба по фактам по
сравнению с соседними сезонами. У эпох разный масштаб: в 2000-х обгонов было вдвое меньше,
чем в эпоху DRS, а отрывы и нейтрализации менялись вместе с регламентом, поэтому каждая
гонка сравнивается с окном ±2 сезона (как уровень машины в features/car_level.by_era), и
сырое число обгонов не превращается в «зрелищность» само по себе. Веса признаков равные:
они слабо связаны между собой (корреляции Спирмена 0,05–0,39 в пробе), так что каждый
добавляет своё, а внешней цели — рейтинга болельщиков — у нас нет, и подбирать веса было бы
подгонкой под вкус. Медали гонки отмечают отдельные факты (решившийся титул, дождь, первая
победа) и от индекса не зависят, кроме медали spectacle.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from scipy import stats as scipy_stats

from .clean.status import DISQUALIFIED, DRIVER_ERROR, FINISHED, MECHANICAL, UNCLEAR, VICTIM, is_collision
from .config import FIRST_SEASON, RATING_CENTER, RATING_SCALE, WEIGHTS_SEASON
from .features.car_level import ERA_WINDOW
from .features.laps import passes_by_lap

KEY = ["season", "round"]
# Секунда — зона атаки: в эпоху DRS это ещё и порог, с которого разрешён обгон. Ближе секунды
# машина позади уже давит, а не просто едет в темпе; 1.0 выбрано как общий для всех эпох порог,
# чтобы близкая борьба в 1990-х и в 2020-х считалась одинаково.
CLOSE_GAP_S = 1.0
# Меньше классифицированных — ранговая корреляция отражает пару случайных перестановок, а не
# перетасовку пелотона.
MIN_SHUFFLE_FINISHERS = 6

# --- Зрелищность гонки и медали.
# Признаки индекса по race_facts в порядке столбцов p_<признак>: (имя, меньше — зрелищнее).
# Окно эпохи ±2 сезона — то же, что у уровня машины (features/car_level.by_era): в 2000-х гонок
# с обгонами было вдвое меньше, чем в эпоху DRS (медиана 18 против 31–39 за гонку), и общая
# шкала объявляла бы зрелищными гонки, насыщенные лишь по меркам десятилетия.
SPECTACLE_FEATURES = [
    ("overtakes", False),
    ("close_share", False),
    ("lead_fight_share", False),
    ("lead_changes_track", False),
    # Отрыв второго от победителя: меньше — зрелищнее. Второй на круг позади — худший результат,
    # хуже любого конечного отрыва (см. _spectacle_quality).
    ("gap12_s", True),
    ("shuffle", False),
    # События борьбы — нейтрализации плюс инциденты: не сама борьба, но её поводы.
    ("events", False),
    ("wet", False),
]
# Зрелищная по меркам эпохи — десятая часть самых насыщенных гонок окна: порог отсекает
# примерно две гонки сезона, чтобы медаль оставалась редкой отметкой, а не фоном.
SPECTACLE_PCT = 0.9
# Поворотный этап — верхние 10% гонок окна по значимости для титула пилотов (title_odds).
TURNING_PCT = 0.9
# Фотофиниш: отрыв меньше секунды — та же зона атаки, что CLOSE_GAP_S, но для исхода гонки.
PHOTO_GAP_S = 1.0
# Победа со старта не выше 7-го места: за пределами первой тройки рядов решётки, где обгон
# на трассе уже требует темпа, а не только старта.
CHARGE_GRID_POS = 7

# --- Оценка пилота за гонку.
# Обрезка z признака: одна гонка не должна весить больше трёх разбросов сезона (как в composite).
Z_LIMIT = 3.0
# Голосование «Гонщик дня» F1DB начинается с 2016 года; раньше сверять нечего.
DOTD_FROM = 2016
# В каждой половине сезона (нечётные и чётные этапы) — не меньше 4 стартов: с меньшим числом
# средняя — шум случайного дня, и повторяемость занижалась бы сама собой.
MIN_HALF_STARTS = 4
# Меньше пилотов — корреляция по двум-трём точкам ничего не значит.
MIN_CHECK_DRIVERS = 3
# Подиум — место не ниже третьего; у сошедших места нет, поэтому они «не на подиуме».
PODIUM_POS = 3
# Сходы не по вине пилота: результат за гонку не сравниваем, оцениваем только часть гонки.
NO_FAULT_RETIREMENT = (MECHANICAL, VICTIM, UNCLEAR, DISQUALIFIED)


@dataclass(frozen=True)
class RaceFeature:
    """Признак за одну гонку: id столбца, группа рейтинга и знак (больше — лучше)."""
    id: str
    group: str
    better: int


# Порядок групп — как в рейтинге сезона (composite.GROUPS): на сайте итог собирается из них.
RACE_GROUPS = ["results", "above_car", "quali", "pace", "racecraft", "clean", "teammate"]
RACE_FEATURES = [
    RaceFeature("base_points", "results", +1),
    RaceFeature("finish_pos", "results", -1),
    RaceFeature("points_above_car", "above_car", +1),
    RaceFeature("pos_above_car", "above_car", +1),
    RaceFeature("quali_gap", "quali", -1),
    RaceFeature("quali_pos", "quali", -1),
    RaceFeature("pace_gap", "pace", -1),
    RaceFeature("consistency", "pace", -1),
    RaceFeature("lap1_vs_exp", "racecraft", +1),
    RaceFeature("gain_vs_exp", "racecraft", +1),
    RaceFeature("net_passes", "racecraft", +1),
    RaceFeature("mate_quali", "teammate", +1),
    RaceFeature("mate_pace", "teammate", +1),
    RaceFeature("mate_finish", "teammate", +1),
    # «Аккуратность» — справка с весом 0, как в рейтинге сезона: на данных она почти не
    # повторяется и в итог по умолчанию не входит.
    RaceFeature("own_crash", "clean", -1),
    RaceFeature("collision", "clean", -1),
    RaceFeature("penalty", "clean", -1),
]
# Веса по умолчанию — веса рейтинга сезона без «Гонщика дня»: голосование болельщиков не
# признак гонки, оно нужно для сверки (score_checks).
DEFAULT_WEIGHTS = {group: WEIGHTS_SEASON[group] for group in RACE_GROUPS}


def lap_times(marked: pd.DataFrame) -> pd.DataFrame:
    """Добавить к кругам накопленное время пилота и отставание от машины впереди и от лидера.

    Накопленное время — сумма кругов пилота с начала гонки по этому кругу, в секундах. Отставание
    считается по нему же на том же круге: так в гэпе уже учтены все потери раньше, и он не зависит
    от того, насколько быстро проехали круг оба. У круга без машины впереди или без лидера
    (лидер сошёл, данные обрываются) отставание пустое.
    """
    out = marked.sort_values(KEY + ["driver_id", "lap"]).copy()
    out["t_s"] = out.groupby(KEY + ["driver_id"])["lap_ms"].cumsum() / 1000.0

    lead = (out.loc[out["position"] == 1, KEY + ["lap", "t_s"]]
            .drop_duplicates(KEY + ["lap"]).rename(columns={"t_s": "leader_s"}))
    out = out.merge(lead, on=KEY + ["lap"], how="left")
    out["gap_leader_s"] = out["t_s"] - out["leader_s"]

    ahead = (out[KEY + ["lap", "position", "t_s"]].dropna(subset=["position"])
             .drop_duplicates(KEY + ["lap", "position"]).assign(position=lambda d: d["position"] + 1)
             .rename(columns={"t_s": "ahead_s"}))
    out = out.merge(ahead, on=KEY + ["lap", "position"], how="left")
    out["gap_ahead_s"] = out["t_s"] - out["ahead_s"]
    return out.drop(columns=["leader_s", "ahead_s"])


def _merge_stat(out: pd.DataFrame, stat: pd.Series, name: str) -> pd.DataFrame:
    """Присоединить агрегат по гонке (Series с индексом season/round) к таблице гонок."""
    stat = stat.rename(name).reset_index()
    return out.merge(stat, on=KEY, how="left")


def race_facts(marked: pd.DataFrame, records: pd.DataFrame, results: pd.DataFrame) -> pd.DataFrame:
    """Факты гонки по кругам: лидеры, борьба, нейтрализации, отрывы, сходы и пит-стопы.

    Одна строка на гонку. records — старты пилота (features/stats.race_records), results —
    протоколы сессий (нужна только R: время финиша и число кругов). Отдельно считаются
    нейтрализованные круги (доля и число отрезков) и перетасовка решётки: 1 − ранговая
    корреляция старта и финиша у классифицированных.
    """
    out = results.loc[results["session"] == "R", KEY].drop_duplicates().reset_index(drop=True)
    lt = lap_times(marked)

    # --- Лидеры и смены лидера на трассе.
    lead = (marked.loc[marked["position"] == 1, KEY + ["lap", "driver_id"]]
            .sort_values(KEY + ["lap"]).copy())
    leaders = lead.groupby(KEY)["driver_id"].nunique()
    lead["prev_driver"] = lead.groupby(KEY)["driver_id"].shift()
    lead["prev_lap"] = lead.groupby(KEY)["lap"].shift()
    changes = lead[(lead["lap"] >= 2) & (lead["lap"] == lead["prev_lap"] + 1)
                   & (lead["driver_id"] != lead["prev_driver"])].copy()
    lead_changes = changes.groupby(KEY).size()

    # Смена на трассе: не нейтрализация, оба лидера проехали круг L и не были в боксах.
    flags = marked[KEY + ["driver_id", "lap", "pit_in", "pit_out"]].assign(
        pit=lambda d: d["pit_in"] | d["pit_out"])
    new = changes.merge(flags[KEY + ["lap", "driver_id", "pit"]], on=KEY + ["lap", "driver_id"], how="left")
    new = new.merge(flags[KEY + ["lap", "driver_id", "pit"]]
                    .rename(columns={"driver_id": "prev_driver", "pit": "prev_pit"}),
                    on=KEY + ["lap", "prev_driver"], how="left")
    neutral_lap = marked.groupby(KEY + ["lap"])["neutral"].first().rename("neutral").reset_index()
    new = new.merge(neutral_lap, on=KEY + ["lap"], how="left")
    new["track"] = (new["neutral"].ne(True)
                    & new["pit"].notna() & new["prev_pit"].notna()
                    & new["pit"].ne(True) & new["prev_pit"].ne(True))
    lead_changes_track = new.groupby(KEY)["track"].sum()

    # --- Борьба на дистанции: пилото-круги, где до машины впереди меньше секунды.
    cand = lt[(lt["lap"] >= 2) & ~lt["neutral"] & (lt["position"] >= 2)
              & ~lt["pit_in"] & ~lt["pit_out"]]
    close_n = cand.groupby(KEY).size().rename("close_n")
    close_hit = (cand.assign(hit=cand["gap_ahead_s"].between(0, CLOSE_GAP_S))
                 .groupby(KEY)["hit"].sum().rename("close_hit"))
    # Борьба за лидерство — свойство круга: доля кругов (L ≥ 2, без нейтрализации), где второй
    # в секунде от первого. Считается по кругам, а не по пилото-кругам: иначе круг в полном пелотоне
    # весил бы больше, чем тот же круг после сходов.
    second = lt[(lt["lap"] >= 2) & ~lt["neutral"] & (lt["position"] == 2)]
    lead_fight = (second.assign(fight=second["gap_leader_s"].between(0, CLOSE_GAP_S))
                  .groupby(KEY)["fight"].mean())

    # --- Нейтрализации: доля и число отрезков подряд идущих нейтрализованных кругов.
    nl = (marked.groupby(KEY + ["lap"])["neutral"].first().reset_index()
          .query("lap >= 2").sort_values(KEY + ["lap"]))
    neutral_share = nl.groupby(KEY)["neutral"].mean()
    prev_neutral = nl.groupby(KEY)["neutral"].shift().eq(True)
    prev_lap = nl.groupby(KEY)["lap"].shift()
    start = nl["neutral"] & (~prev_neutral | (nl["lap"] != prev_lap + 1))
    neutral_periods = start.groupby([nl["season"], nl["round"]]).sum()

    # --- Пит-стопы и сходы: старты пилота из records.
    rec = records.copy()
    finished = rec["category"] == FINISHED
    rec["retired_other"] = rec["category"].isin([VICTIM, UNCLEAR])
    rec["incident"] = (~finished) & (rec["crash"].fillna(False) | rec["status_detail"].map(is_collision).fillna(False))
    counts = rec.groupby(KEY).agg(
        starters=("driver_id", "size"),
        finishers=("category", lambda s: (s == FINISHED).sum()),
        retired_own=("category", lambda s: (s == DRIVER_ERROR).sum()),
        retired_mech=("category", lambda s: (s == MECHANICAL).sum()),
        retired_other=("retired_other", "sum"),
        disqualified=("category", lambda s: (s == DISQUALIFIED).sum()),
        incidents=("incident", "sum"),
        pit_stops=("pit_stops", "sum"),
    )
    stops_spread = (rec.loc[finished].groupby(KEY)["pit_stops"]
                    .agg(lambda s: s.max() - s.min()).rename("stops_spread"))
    overtakes_total = records.groupby(KEY)["overtakes_made"].sum()

    # --- Отрывы и классификация: протокол гонки.
    res = results[results["session"] == "R"]
    win = (res.loc[res["position"] == 1, KEY + ["laps", "time_ms"]]
           .rename(columns={"laps": "race_laps", "time_ms": "win_ms"}))
    second = res.loc[res["position"] == 2, KEY + ["time_ms"]].rename(columns={"time_ms": "p2_ms"})
    lead_lap_cars = (res.assign(lead_laps=res.groupby(KEY)["laps"].transform("max"))
                     .query("laps == lead_laps").groupby(KEY).size().rename("lead_lap_cars"))

    # --- Перетасовка решётки и место победителя на старте.
    cl = records.loc[records["finish_pos"].notna() & records["grid_pos"].notna(),
                     KEY + ["grid_pos", "finish_pos"]].copy()
    g = cl.groupby(KEY)
    cl["rg"] = g["grid_pos"].rank()
    cl["rf"] = g["finish_pos"].rank()
    g = cl.groupby(KEY)
    dg = cl["rg"] - g["rg"].transform("mean")
    df = cl["rf"] - g["rf"].transform("mean")
    cl["cov"] = dg * df
    cl["vg"] = dg ** 2
    cl["vf"] = df ** 2
    mom = cl.groupby(KEY)[["cov", "vg", "vf"]].sum()
    n_fin = cl.groupby(KEY).size()
    rho = mom["cov"] / np.sqrt(mom["vg"] * mom["vf"])
    shuffle = (1 - rho).where(n_fin >= MIN_SHUFFLE_FINISHERS).rename("shuffle")
    winner_grid = (records.loc[records["finish_pos"] == 1]
                   .set_index(KEY)["grid_pos"].rename("winner_grid"))

    for stat, name in [
        (leaders, "leaders"), (lead_changes, "lead_changes"), (lead_changes_track, "lead_changes_track"),
        (close_n, "close_n"), (close_hit, "close_hit"), (lead_fight, "lead_fight_share"),
        (neutral_share, "neutral_share"), (neutral_periods, "neutral_periods"),
        (overtakes_total, "overtakes"), (lead_lap_cars, "lead_lap_cars"),
        (stops_spread, "stops_spread"), (shuffle, "shuffle"), (winner_grid, "winner_grid"),
    ]:
        out = _merge_stat(out, stat, name)
    out = out.merge(counts.reset_index(), on=KEY, how="left")

    out = out.merge(win, on=KEY, how="left").merge(second, on=KEY, how="left")
    out["laps"] = out["race_laps"]
    out["gap12_s"] = (out["p2_ms"] - out["win_ms"]) / 1000.0
    out["p2_lapped"] = out["p2_ms"].isna()
    out["close_share"] = (out["close_hit"] / out["close_n"]).where(out["close_n"] > 0)

    cols = ["season", "round", "laps", "leaders", "lead_changes", "lead_changes_track",
            "close_share", "lead_fight_share", "neutral_share", "neutral_periods", "overtakes",
            "gap12_s", "p2_lapped", "lead_lap_cars", "shuffle", "winner_grid", "starters",
            "finishers", "retired_own", "retired_mech", "retired_other", "disqualified",
            "incidents", "pit_stops", "stops_spread"]
    out = out[cols]
    for col in ("leaders", "lead_changes", "lead_changes_track", "neutral_periods", "overtakes",
                "lead_lap_cars", "starters", "finishers", "retired_own", "retired_mech",
                "retired_other", "disqualified", "incidents"):
        out[col] = out[col].fillna(0).astype(int)
    return out


# --- Зрелищность гонки и медали --------------------------------------------------------------


def _era_percentile(season: pd.Series, values: pd.Series) -> pd.Series:
    """Перцентиль значения среди гонок окна ±ERA_WINDOW сезонов: доля меньших плюс половина равных.

    Окно — все гонки соседних сезонов, включая саму гонку; пропуски в окне не считаются, у
    пропуска в самой гонке остаётся пропуск. Половина равных — чтобы совпавшие значения делили
    место, а не получали его по порядку строк: одинаковые гонки получают одинаковый перцентиль.
    """
    seasons = season.to_numpy()
    raw = values.to_numpy(dtype=float)
    out = np.full(raw.shape, np.nan)
    for s in np.unique(seasons):
        focal = np.flatnonzero(seasons == s)
        pool = raw[np.abs(seasons - s) <= ERA_WINDOW]
        pool = pool[~np.isnan(pool)]
        if not pool.size:
            continue
        v = raw[focal]
        less = (pool[None, :] < v[:, None]).sum(axis=1)
        equal = (pool[None, :] == v[:, None]).sum(axis=1)
        p = (less + 0.5 * equal) / pool.size
        p[np.isnan(v)] = np.nan
        out[focal] = p
    return pd.Series(out, index=values.index)


def _spectacle_quality(facts: pd.DataFrame) -> pd.DataFrame:
    """Признаки индекса в направлении «больше — зрелищнее», без гонок no_racing.

    gap12_s переворачивается (отрыв меньше — лучше), а гонка со вторым на круге позади получает
    −∞: она хуже любого конечного отрыва. events — сумма нейтрализаций и инцидентов. Гонки
    no_racing исключаются из окна целиком: борьбы не было, и её нули искажали бы перцентили.
    """
    q = pd.DataFrame(index=facts.index)
    for name, reverse in SPECTACLE_FEATURES:
        if name == "events":
            x = (facts["neutral_periods"].fillna(0).astype(float)
                 + facts["incidents"].fillna(0).astype(float))
        elif name == "wet":
            x = facts["wet"].astype("boolean").astype(float)
        else:
            x = facts[name].astype(float)
        q[name] = -x if reverse else x
    q.loc[facts["p2_lapped"].eq(True), "gap12_s"] = -np.inf
    q.loc[facts["no_racing"].eq(True), :] = np.nan
    return q


def spectacle(facts: pd.DataFrame, wet: pd.DataFrame) -> pd.DataFrame:
    """Описательный индекс зрелищности гонки 0–100 и перцентили его признаков по эпохе.

    facts — race_facts (нужны overtakes, close_share, lead_fight_share, lead_changes_track,
    gap12_s, p2_lapped, shuffle, neutral_periods, incidents), wet — features/conditions.wet_races
    (wet и no_racing). Для каждой гонки p_<признак> — доля гонок соседних ±ERA_WINDOW сезонов с
    меньшим значением плюс половина равных, в направлении «больше — зрелищнее»: у gap12_s отрыв
    переворачивается, а второй на круге позади — худший. spectacle = 100 · среднее имеющихся p:
    веса равные, потому что признаки слабо связаны между собой (ρ Спирмена 0,05–0,39 в пробе),
    каждый добавляет своё, а внешней цели, под которую подбирать веса, нет.

    spectacle_pct — перцентиль самого индекса в окне эпохи (нужен для медали spectacle),
    spectacle_rank — место гонки по индексу в своём сезоне (1 — самая зрелищная). Гонки no_racing
    остаются без индекса и перцентилей и не участвуют в окне соседей.
    """
    meta = wet[KEY + ["wet"]].copy()
    meta["no_racing"] = wet["no_racing"].eq(True) if "no_racing" in wet else False
    frame = facts.merge(meta, on=KEY, how="left")
    quality = _spectacle_quality(frame)

    out = frame[KEY].copy()
    for name, _ in SPECTACLE_FEATURES:
        out[f"p_{name}"] = _era_percentile(frame["season"], quality[name])
    pcols = [f"p_{name}" for name, _ in SPECTACLE_FEATURES]
    out["spectacle"] = 100.0 * out[pcols].mean(axis=1, skipna=True)
    out["spectacle_pct"] = _era_percentile(frame["season"], out["spectacle"])
    out["spectacle_rank"] = (out.groupby("season")["spectacle"]
                             .rank(ascending=False, method="min").astype("Int64"))
    return out[KEY + pcols + ["spectacle", "spectacle_pct", "spectacle_rank"]]


def race_medals(facts: pd.DataFrame, spectacle: pd.DataFrame, sig_drivers: pd.DataFrame,
                sig_teams: pd.DataFrame, deciders: pd.DataFrame, wet: pd.DataFrame,
                first_wins: pd.DataFrame) -> pd.DataFrame:
    """Медали гонки — отметки за признаки качества в фиксированном порядке.

    title / cup — в гонке решился титул пилотов / Кубок конструкторов (F1DB, deciders);
    spectacle — spectacle_pct ≥ SPECTACLE_PCT, гонка из десятой части самых насыщенных в эпохе;
    turning — значимость для титула пилотов в верхних TURNING_PCT гонок окна эпохи (перцентиль
    sig из title_odds.significance); photo — победитель опередил второго меньше PHOTO_GAP_S;
    rain — дождевая гонка (wet); charge — победа со старта не выше CHARGE_GRID_POS;
    maiden — первая победа победителя в карьере (first_wins, вся история F1).

    Медаль — факт о гонке, а не оценка «понравилось»: правило одно для всех. sig_teams принимается
    для единого интерфейса с title_odds, но отдельной медали не даёт: Кубок отмечается фактом
    deciders, а поворотным считается этап по титулу пилотов.
    """
    frame = facts[KEY + ["gap12_s", "winner_grid"]].copy()
    frame = frame.merge(spectacle[KEY + ["spectacle_pct"]], on=KEY, how="left")
    frame = frame.merge(sig_drivers[KEY + ["sig"]].rename(columns={"sig": "sig_drivers"}),
                        on=KEY, how="left")
    frame = frame.merge(deciders[KEY + ["decider_drivers", "decider_teams"]], on=KEY, how="left")
    frame = frame.merge(wet[KEY + ["wet"]], on=KEY, how="left")
    frame = frame.merge(first_wins[KEY].drop_duplicates().assign(maiden=True), on=KEY, how="left")

    turning = _era_percentile(frame["season"], frame["sig_drivers"])
    flags = [
        ("title", frame["decider_drivers"].eq(True)),
        ("cup", frame["decider_teams"].eq(True)),
        ("spectacle", frame["spectacle_pct"] >= SPECTACLE_PCT),
        ("turning", turning >= TURNING_PCT),
        ("photo", frame["gap12_s"] < PHOTO_GAP_S),
        ("rain", frame["wet"].eq(True)),
        ("charge", frame["winner_grid"] >= CHARGE_GRID_POS),
        ("maiden", frame["maiden"].eq(True)),
    ]
    return pd.DataFrame({
        "season": frame["season"].astype(int),
        "round": frame["round"].astype(int),
        "medals": [[name for name, mask in flags if bool(mask.iloc[i])] for i in range(len(frame))],
    })


def first_wins(archive, careers: pd.DataFrame) -> pd.DataFrame:
    """Гонки первых побед в карьере по всей истории F1 (F1DB): season, round, driver_id.

    archive — архив F1DB; careers — таблица careers для перевода F1DB-имён в наши (f1db_id →
    driver_id). Берутся только первые победы наших сезонов (с FIRST_SEASON): победа до 1996 года
    не делает гонку 1996-го чьей-то первой в карьере. Одна строка на пилота.
    """
    from .ingest.f1db import read_table

    results = read_table(archive, "races-race-results")
    wins = results.loc[results["positionNumber"] == 1, ["year", "round", "driverId"]]
    wins = wins.rename(columns={"year": "season"})
    first = wins.sort_values(["season", "round"]).drop_duplicates("driverId", keep="first")
    first = first[first["season"] >= FIRST_SEASON]
    mapping = careers[["f1db_id", "driver_id"]].dropna().drop_duplicates("f1db_id")
    out = first.merge(mapping, left_on="driverId", right_on="f1db_id", how="inner")
    return pd.DataFrame({
        "season": out["season"].astype(int),
        "round": out["round"].astype(int),
        "driver_id": out["driver_id"].to_numpy(),
    })


def position_waterfall(marked: pd.DataFrame, records: pd.DataFrame) -> pd.DataFrame:
    """Разложение изменения позиции «старт → финиш» на обгоны, пит-стопы, сходы и прочее.

    Одна строка на старт. Для каждого круга L ≥ 2, который пилот проехал вместе с L−1:
    Δ_L = место на L−1 минус место на L. Из Δ вычитаются обгоны на трассе (made − lost)
    и число пилотов, которые были впереди на L−1 и не проехали L (сход впереди идущего
    поднимает на позицию). Остаток достаётся либо пилоту, если он сам был в боксах на L
    (own_pits), либо чужим причинам (other: чужой пит-стоп, нейтрализация, ошибка данных).
    Сумма по кругам плюс отыгрыш на первом круге и штрафы даёт изменение места за гонку
    точно — для классифицированных с полными данными это тождество проверяется тестом.
    """
    base = records[KEY + ["driver_id", "grid_pos", "finish_pos"]].copy()

    pos = marked[KEY + ["driver_id", "lap", "position", "pit_in", "pit_out"]].copy()
    first = (pos.loc[pos["lap"] == 1, KEY + ["driver_id", "position"]]
             .rename(columns={"position": "pos_1"}))
    base = base.merge(first, on=KEY + ["driver_id"], how="left")
    base["lap1"] = base["grid_pos"] - base["pos_1"]

    last = (pos.dropna(subset=["position"]).sort_values(KEY + ["driver_id", "lap"])
            .groupby(KEY + ["driver_id"])["position"].last().rename("last_lap_pos").reset_index())
    base = base.merge(last, on=KEY + ["driver_id"], how="left")

    prev = pos[KEY + ["driver_id", "lap", "position"]].rename(columns={"position": "pos_prev"})
    prev["lap"] += 1
    pairs = (pos[KEY + ["driver_id", "lap", "position", "pit_in", "pit_out"]]
             .rename(columns={"position": "pos_cur"})
             .merge(prev, on=KEY + ["driver_id", "lap"], how="inner"))
    pairs = pairs[pairs["pos_prev"].notna() & pairs["pos_cur"].notna()].copy()
    pairs["delta"] = pairs["pos_prev"] - pairs["pos_cur"]

    per_lap = passes_by_lap(marked)[KEY + ["driver_id", "lap", "made", "lost"]]
    pairs = pairs.merge(per_lap, on=KEY + ["driver_id", "lap"], how="left")
    pairs["passes"] = pairs["made"].fillna(0) - pairs["lost"].fillna(0)

    # Кто был впереди на круге L−1 и не проехал L: сход поднимает всех, кто был за ним.
    gone_all = (marked[KEY + ["driver_id", "lap", "position"]]
                .rename(columns={"driver_id": "gone_driver"}))
    gone_all["lap"] += 1
    gone = gone_all.merge(marked[KEY + ["driver_id", "lap"]].assign(_present=True),
                          left_on=KEY + ["gone_driver", "lap"], right_on=KEY + ["driver_id", "lap"],
                          how="left")
    gone = gone[gone["_present"].isna() & gone["position"].notna()]
    gone = gone[KEY + ["lap", "position"]].rename(columns={"position": "gone_pos"})
    # Считаем сходы впереди отдельно: join «каждый с каждым» размножил бы строки пар и суммы Δ.
    retired = (pairs[KEY + ["driver_id", "lap", "pos_prev"]]
               .merge(gone, on=KEY + ["lap"], how="left")
               .assign(retired=lambda d: (d["gone_pos"] < d["pos_prev"]).astype(int))
               .groupby(KEY + ["driver_id", "lap"])["retired"].sum().reset_index())
    pairs = pairs.merge(retired, on=KEY + ["driver_id", "lap"], how="left")

    pairs["retired"] = pairs["retired"].fillna(0)
    pairs["rest"] = pairs["delta"] - pairs["passes"] - pairs["retired"]
    own_pit = pairs["pit_in"] | pairs["pit_out"]
    pairs["own_pits"] = np.where(own_pit, pairs["rest"], 0.0)
    pairs["other"] = np.where(own_pit, 0.0, pairs["rest"])

    agg = pairs.groupby(KEY + ["driver_id"]).agg(
        passes=("passes", "sum"), own_pits=("own_pits", "sum"),
        retirements=("retired", "sum"), other=("other", "sum"))
    base = base.merge(agg.reset_index(), on=KEY + ["driver_id"], how="left")
    for col in ("passes", "own_pits", "retirements", "other"):
        base[col] = np.where(base["last_lap_pos"].notna(), base[col].fillna(0), base[col])

    base["penalties"] = (base["last_lap_pos"] - base["finish_pos"]).where(base["finish_pos"].notna())
    cols = ["season", "round", "driver_id", "grid_pos", "lap1", "passes", "own_pits",
            "retirements", "other", "penalties", "last_lap_pos", "finish_pos"]
    return base[cols].reset_index(drop=True)


# --- Оценка пилота за одну гонку -------------------------------------------------------------


def _start_frame(records: pd.DataFrame) -> pd.DataFrame:
    """Строка на старт: кто, где и сырые признаки гонки плюс пометка partial.

    Сход не по вине пилота (техника, чужая ошибка, неясная причина, дисквалификация) не
    оценивается результатом: очки, место на финише, позиции и очки сверх машины и отыгрыш за
    гонку пусты, а partial=True — пилота видно только по части гонки. Своя ошибка, наоборот,
    его результат: очки обнуляются, «очки сверх машины» остаются, места на финише нет.
    """
    rec = records.reset_index(drop=True)
    partial = rec["category"].isin(NO_FAULT_RETIREMENT)
    driver_error = rec["category"] == DRIVER_ERROR
    frame = pd.DataFrame({
        "season": rec["season"].astype(int),
        "round": rec["round"].astype(int),
        "driver_id": rec["driver_id"],
        "constructor_id": rec["constructor_id"],
        "base_points": rec["base_points"].astype(float),
        "finish_pos": rec["finish_pos"].astype(float),
        "points_above_car": rec["points_above_car"].astype(float),
        "pos_above_car": rec["pos_above_car"].astype(float),
        "quali_gap": rec["quali_gap"].astype(float),
        "quali_pos": rec["quali_pos"].astype(float),
        "pace_gap": rec["pace_gap"].astype(float),
        "consistency": rec["consistency"].astype(float),
        "lap1_vs_exp": rec["lap1_vs_exp"].astype(float),
        "gain_vs_exp": rec["gain_vs_exp"].astype(float),
        "net_passes": rec["overtakes_made"].astype(float) - rec["overtakes_lost"].astype(float),
        "own_crash": rec["crash"].fillna(False).astype(float),
        "collision": (rec["collisions_caused"].fillna(0) > 0).astype(float),
        "penalty": rec["penalty_other"].fillna(False).astype(float),
        # Справочный столбец для сверки, в итог не входит: это голосование болельщиков.
        "dotd": rec["dotd"].fillna(False).astype(bool),
        "partial": partial,
    })
    for col in ("base_points", "finish_pos", "points_above_car", "pos_above_car", "gain_vs_exp"):
        frame[col] = frame[col].where(~partial)
    frame.loc[driver_error, "base_points"] = 0.0
    frame.loc[driver_error, ["finish_pos", "pos_above_car"]] = np.nan
    return frame


def _mate_frame(quali_pairs: pd.DataFrame, pace_pairs: pd.DataFrame,
                race_duels: pd.DataFrame) -> pd.DataFrame:
    """Признаки против напарника по гонкам: на сколько % быстрее в квале и темпе, кто выше финишировал.

    Пары описаны как A и B: gap_pct = 100·ln(t_A / t_B) > 0 значит A медленнее (features/quali,
    features/laps), outcome = 1 — A выше B (features/race). Пилоту A достаётся −gap_pct, пилоту
    B — +gap_pct, так что больше — лучше. Учитываются только valid; в дуэлях — только гонки.
    """
    parts = []
    for pairs, name in ((quali_pairs, "mate_quali"), (pace_pairs, "mate_pace")):
        valid = pairs.loc[pairs["valid"].fillna(False)].reset_index(drop=True)
        gap = valid["gap_pct"].astype(float)
        for driver, value in (("driver_a", -gap), ("driver_b", gap)):
            parts.append(pd.DataFrame({"season": valid["season"].astype(int),
                                       "round": valid["round"].astype(int),
                                       "driver_id": valid[driver], name: value}))
    duels = race_duels.loc[race_duels["valid"].fillna(False) & (race_duels["session"] == "R")]
    duels = duels.reset_index(drop=True)
    outcome = duels["outcome"].astype(float)
    for driver, value in (("driver_a", outcome), ("driver_b", 1.0 - outcome)):
        parts.append(pd.DataFrame({"season": duels["season"].astype(int),
                                   "round": duels["round"].astype(int),
                                   "driver_id": duels[driver], "mate_finish": value}))
    out = pd.concat(parts, ignore_index=True)
    return out.groupby(KEY + ["driver_id"], as_index=False)[
        ["mate_quali", "mate_pace", "mate_finish"]].mean()


def _z_by_season(season: pd.Series, values: pd.DataFrame, columns, signs) -> pd.DataFrame:
    """z столбцов по всем стартам сезона, где значение есть: знак·(x − μ)/σ, σ с ddof=0, обрезка ±3.

    Среднее и разброс — по стартам сезона, где признак есть (у частичных сходов нет результата),
    а не по всем: иначе пропуски тянули бы центр. Где разброса нет, z=0 — признак ничего не
    различает; где нет значения, остаётся пропуск.
    """
    out = pd.DataFrame(index=values.index)
    for col, sign in zip(columns, signs):
        x = values[col].astype(float)
        mean = x.groupby(season).transform("mean")
        sd = np.sqrt(((x - mean) ** 2).groupby(season).transform("mean"))
        ok = sd > 0
        z = sign * (x - mean) / sd.where(ok, 1.0)
        z = z.where(x.notna()).where(ok | x.isna(), 0.0).clip(-Z_LIMIT, Z_LIMIT)
        out[col] = z
    return out


def _group_means(z: pd.DataFrame) -> pd.DataFrame:
    """Оценка группы — среднее имеющихся z её признаков; если ни одного — пропуск."""
    out = pd.DataFrame(index=z.index)
    for group in RACE_GROUPS:
        cols = [f.id for f in RACE_FEATURES if f.group == group]
        out[group] = z[cols].mean(axis=1, skipna=True)
    return out


def _totals(grades: pd.DataFrame, season: pd.Series, weights: dict) -> tuple[pd.Series, pd.Series]:
    """Итог T = Σ w·g / Σ w по группам с данными и балл 50 + 15·(T − μ_T)/σ_T в пределах 0–100.

    Среднее и разброс T — по стартам сезона, где T посчитан, поэтому 50 — типичный старт сезона.
    """
    w = pd.Series({group: float(weights.get(group, 0.0)) for group in RACE_GROUPS})
    have = grades.notna().mul(w, axis=1)
    denom = have.sum(axis=1)
    total = grades.fillna(0.0).mul(w, axis=1).sum(axis=1) / denom.where(denom > 0)
    mean = total.groupby(season).transform("mean")
    sd = np.sqrt(((total - mean) ** 2).groupby(season).transform("mean"))
    z = (total - mean) / sd.where(sd > 0, 1.0)
    z = z.where(sd > 0, 0.0).where(total.notna())
    score = (RATING_CENTER + RATING_SCALE * z.fillna(0.0)).clip(0, 100).where(total.notna())
    return total, score


def race_scores(records: pd.DataFrame, quali_pairs: pd.DataFrame, pace_pairs: pd.DataFrame,
                race_duels: pd.DataFrame, weights: dict | None = None) -> pd.DataFrame:
    """Оценка каждого старта за гонку: сырые признаки, z групп, nocar и балл 0–100.

    records — старты пилота (features/stats.race_records), пары и дуэли — data/processed
    (features/quali, features/laps, features/race); берутся только valid, дуэли — только гонки.
    Пул — все старты сезона, поэтому z и балл сравнивают пилота с типичной гонкой сезона, а не
    с типичным пилотом. weights — веса групп (по умолчанию веса сезона без «Гонщика дня»).

    Столбцы: season, round, driver_id, constructor_id, сырые признаки, dotd (справка),
    g_<группа> — нормированные оценки групп, nocar — среднее имеющихся g_above_car и
    g_teammate (выступление относительно машины), score, partial (сход не по вине пилота),
    groups_n — сколько групп с данными.
    """
    weights = DEFAULT_WEIGHTS if weights is None else weights
    frame = _start_frame(records)
    frame = frame.merge(_mate_frame(quali_pairs, pace_pairs, race_duels), on=KEY + ["driver_id"], how="left")
    frame = frame.sort_values(KEY + ["driver_id"]).reset_index(drop=True)

    feature_ids = [f.id for f in RACE_FEATURES]
    z = _z_by_season(frame["season"], frame, feature_ids, [f.better for f in RACE_FEATURES])
    grades = _z_by_season(frame["season"], _group_means(z), RACE_GROUPS, [1] * len(RACE_GROUPS))
    _, score = _totals(grades, frame["season"], weights)

    out = frame[["season", "round", "driver_id", "constructor_id"] + feature_ids + ["dotd"]].copy()
    for group in RACE_GROUPS:
        out[f"g_{group}"] = grades[group]
    out["nocar"] = grades[["above_car", "teammate"]].mean(axis=1, skipna=True)
    out["score"] = score
    out["partial"] = frame["partial"]
    out["groups_n"] = grades[RACE_GROUPS].notna().sum(axis=1).astype(int)
    return out


def _by_nocar(group: pd.DataFrame) -> pd.DataFrame:
    """Строки гонки по убыванию nocar; при равенстве — по убыванию score."""
    return group.dropna(subset=["nocar"]).sort_values(
        ["nocar", "score"], ascending=[False, False], na_position="last", kind="mergesort")


def _hero(group: pd.DataFrame):
    """Герой гонки — лучший по nocar среди проехавших гонку (не partial); при равенстве — с большим score.

    Сошедшего не по своей вине видно только по квалификации и темпу до схода: его nocar держится
    на одной дуэли с напарником, а героем гонки должен быть тот, кто её проехал.
    """
    ranked = _by_nocar(group[~group["partial"]])
    return None if ranked.empty else ranked["driver_id"].iloc[0]


def _disappointment(group: pd.DataFrame):
    """Главное разочарование — худший points_above_car < 0 среди тех, кто не сошёл не по своей вине.

    Считаются финишировавшие и сошедшие по своей ошибке (у обоих partial=False), кто проиграл
    напарнику или дуэли не было (это пропуск, а не победа). Если ниже ожидания оба напарника,
    претендент один — тот, кто проиграл дуэль: другой как минимум не хуже напарника, и винить
    его в плохом дне машины не за что.
    """
    lost_or_no_duel = group["mate_finish"].isna() | (group["mate_finish"] == 0)
    cand = group[(~group["partial"]) & (group["points_above_car"] < 0) & lost_or_no_duel]
    cand = cand.sort_values(["points_above_car", "score"], ascending=[True, True],
                            na_position="last", kind="mergesort")
    return None if cand.empty else cand["driver_id"].iloc[0]


def _underrated(group: pd.DataFrame, hero=None):
    """Недооценённое выступление — лучший по nocar из тройки лучших (не partial), кто не на подиуме
    и не герой гонки: то, что не видно в протоколе и ещё не названо."""
    top = _by_nocar(group[~group["partial"]]).head(3)
    top = top[(top["driver_id"] != hero) & (top["finish_pos"].isna() | (top["finish_pos"] > PODIUM_POS))]
    return None if top.empty else top["driver_id"].iloc[0]


def race_heroes(scores: pd.DataFrame) -> pd.DataFrame:
    """Герой, главное разочарование, недооценённое выступление и гонщик дня по каждой гонке.

    scores — race_scores. Герой — лучший по nocar среди проехавших гонку (см. _hero),
    разочарование — худший points_above_car среди проигравших напарнику или без дуэли
    (см. _disappointment), недооценённый — лучший по nocar из трёх лучших, кто не на подиуме,
    не герой и не сошёл не по своей вине (см. _underrated). dotd — выбор болельщиков
    (records.dotd), только для сверки. Нет кандидата — пусто. Правила одинаковые для всех.
    """
    rows = []
    for (season, rnd), group in scores.groupby(KEY, sort=True):
        dotd = group.loc[group["dotd"].fillna(False).astype(bool), "driver_id"]
        hero = _hero(group)
        rows.append({
            "season": int(season), "round": int(rnd),
            "hero": hero,
            "disappointment": _disappointment(group),
            "underrated": _underrated(group, hero),
            "dotd": None if dotd.empty else dotd.iloc[0],
        })
    return pd.DataFrame(rows, columns=KEY + ["hero", "disappointment", "underrated", "dotd"])


def _reliability(scores: pd.DataFrame):
    """Повторяемость внутри сезона: корреляция средних score по нечётным и чётным этапам, медиана.

    Пилоты — с MIN_HALF_STARTS стартами в каждой половине; сезоны с меньшим числом пилотов
    пропускаются: корреляция по паре точек — это ±1 из ничего.
    """
    parity = scores["round"] % 2 == 1
    values = []
    for _, group in scores.groupby("season"):
        odd = group[parity.loc[group.index]]
        even = group[~parity.loc[group.index]]
        odd = odd.groupby("driver_id")["score"].agg(mean_odd="mean", n_odd="count")
        even = even.groupby("driver_id")["score"].agg(mean_even="mean", n_even="count")
        both = odd.join(even, how="inner")
        both = both[(both["n_odd"] >= MIN_HALF_STARTS) & (both["n_even"] >= MIN_HALF_STARTS)]
        both = both.dropna(subset=["mean_odd", "mean_even"])
        if len(both) >= MIN_CHECK_DRIVERS and both["mean_odd"].std() > 0 and both["mean_even"].std() > 0:
            values.append(float(both["mean_odd"].corr(both["mean_even"])))
    return float(np.median(values)) if values else None


def _vs_season(scores: pd.DataFrame, season_ratings: pd.DataFrame):
    """Связь с рейтингом сезона: медиана ρ Спирмена между средним score и рейтингом сезона.

    season_ratings — season, driver_id, rating, только пилоты пула (scores.parquet, scope сезона,
    eligible=True). Средний score пилота за сезон должен идти в ту же сторону, что рейтинг.
    """
    mean = scores.groupby(["season", "driver_id"], as_index=False)["score"].mean()
    ratings = season_ratings[["season", "driver_id", "rating"]].copy()
    ratings["season"] = ratings["season"].astype(int)
    merged = mean.merge(ratings, on=["season", "driver_id"], how="inner")
    merged = merged.dropna(subset=["score", "rating"])
    values = []
    for _, group in merged.groupby("season"):
        if (len(group) >= MIN_CHECK_DRIVERS and group["score"].std() > 0 and group["rating"].std() > 0):
            values.append(float(scipy_stats.spearmanr(group["score"], group["rating"]).statistic))
    return float(np.median(values)) if values else None


def _dotd_shares(scores: pd.DataFrame):
    """Доля гонок с 2016 года, где выбор болельщиков — наш герой / в тройке лучших по nocar."""
    recent = scores[scores["season"] >= DOTD_FROM]
    hero_hits = top_hits = total = 0
    for _, group in recent.groupby(KEY, sort=True):
        dotd = group.loc[group["dotd"].fillna(False).astype(bool), "driver_id"]
        if dotd.empty:
            continue  # гонка без голосования болельщиков
        total += 1
        hero_hits += dotd.iloc[0] == _hero(group)
        top_hits += dotd.iloc[0] in set(_by_nocar(group).head(3)["driver_id"])
    if not total:
        return None, None
    return hero_hits / total, top_hits / total


def score_checks(scores: pd.DataFrame, season_ratings: pd.DataFrame) -> dict:
    """Проверки оценки за гонку: повторяемость, связь с рейтингом сезона, сверка с гонщиком дня.

    reliability — медиана по сезонам корреляции средних score пилотов по нечётным и чётным
    этапам (пилоты от 4 стартов в каждой половине); vs_season — медиана по сезонам ρ Спирмена
    между средним score пилота за сезон и его рейтингом сезона (season_ratings — только пул);
    dotd_hero и dotd_top3 — доля гонок с 2016 года, где гонщик дня болельщиков — наш герой или
    в тройке лучших по nocar.
    """
    dotd_hero, dotd_top3 = _dotd_shares(scores)
    return {
        "reliability": _reliability(scores),
        "vs_season": _vs_season(scores, season_ratings),
        "dotd_hero": dotd_hero,
        "dotd_top3": dotd_top3,
    }
