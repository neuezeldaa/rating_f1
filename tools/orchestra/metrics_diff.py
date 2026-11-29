"""Сравнение двух прогонов рейтинга: проверки модели, общая сводка, сезоны и «Все времена».

Ворота оркестрации сравнивают данные сайта из main (база) и из рабочей копии задачи, посчитанные
на одних и тех же данных. Так видно, изменился ли рейтинг вообще, и если да — у кого и насколько,
по всей таблице, а не только у пилотов, названных в задаче (правило проекта, AGENTS.md).

Отдельный запуск (только стандартная библиотека):
    python tools/orchestra/metrics_diff.py БАЗА/web-data КОПИЯ/web/data [--md итог.md] [--json итог.json]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOL = 1e-6          # баллы в данных сайта округлены; меньшая разница — не изменение
TOP_PERIOD = 30     # строк топа общей сводки в отчёте
TOP_ALLTIME = 20
MOVERS = 10         # сильнее всех поднялись / опустились
GROUP_NAMES = {"overall": "Итог", "results": "Результаты", "above_car": "Сверх уровня машины",
               "quali": "Квалификация", "pace": "Темп", "racecraft": "Борьба", "clean": "Аккуратность",
               "teammate": "Против напарника", "dotd": "Гонщик дня", "career": "Карьера"}


def load(folder: Path) -> dict:
    """Данные сайта одного прогона; файла нет — None."""
    def read(name: str):
        path = Path(folder) / name
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    return {"meta": read("meta.json") or {}, "scopes": read("scopes.json") or {},
            "drivers": read("drivers.json") or {}, "alltime": read("alltime.json")}


def _num(x):
    return x if isinstance(x, (int, float)) else None


def _delta(a, b):
    return None if _num(a) is None or _num(b) is None else b - a


def _validation(meta_a: dict, meta_b: dict) -> list[dict]:
    """Проверки модели: повторяемость, сохранность после смены команды и без неё, эксперты, прогноз."""
    va, vb = meta_a.get("validation") or {}, meta_b.get("validation") or {}
    ga, gb = va.get("groups") or {}, vb.get("groups") or {}
    rows = []
    for g in ["overall"] + [k for k in GROUP_NAMES if k != "overall"]:
        if g not in ga and g not in gb:
            continue
        for metric in ("reliability", "moved", "stayed"):
            a, b = (ga.get(g) or {}).get(metric), (gb.get(g) or {}).get(metric)
            rows.append({"group": g, "metric": metric, "base": a, "new": b, "delta": _delta(a, b)})
    rows.append({"group": "expert", "metric": "spearman", "base": va.get("expert_spearman"),
                 "new": vb.get("expert_spearman"), "delta": _delta(va.get("expert_spearman"), vb.get("expert_spearman"))})
    pa, pb = va.get("predictive") or {}, vb.get("predictive") or {}
    for kind in ("quali", "race"):
        a, b = (pa.get(kind) or {}).get("overall"), (pb.get(kind) or {}).get("overall")
        rows.append({"group": "predictive", "metric": kind, "base": a, "new": b, "delta": _delta(a, b),
                     "pairs": (pa.get("pairs"), pb.get("pairs"))})
    return rows


def _pool(entries: list) -> dict:
    return {e["id"]: e for e in entries or [] if e.get("eligible")}


def _scope(a_entries: list, b_entries: list) -> dict:
    """Изменения одного охвата: у кого сменились балл или место, кто вошёл в пул и кто выпал."""
    a, b = _pool(a_entries), _pool(b_entries)
    common = sorted(set(a) & set(b))
    rows = []
    for d in common:
        dr = _delta(a[d].get("rating"), b[d].get("rating")) or 0.0
        rank_a, rank_b = a[d].get("rank"), b[d].get("rank")
        rows.append({"id": d, "rank_a": rank_a, "rank_b": rank_b, "rating_a": a[d].get("rating"),
                     "rating_b": b[d].get("rating"), "d_rating": dr,
                     "d_rank": (rank_a - rank_b) if isinstance(rank_a, int) and isinstance(rank_b, int) else 0})
    changed = [r for r in rows if abs(r["d_rating"]) > TOL or r["d_rank"] != 0]
    top = lambda t: [d for d, e in sorted(t.items(), key=lambda kv: kv[1].get("rank") or 10**6)][:10]
    return {
        "pool_a": len(a), "pool_b": len(b), "changed": len(changed),
        "max_d_rating": max((abs(r["d_rating"]) for r in rows), default=0.0),
        "max_d_rank": max((abs(r["d_rank"]) for r in rows), default=0),
        "top10_same": top(a) == top(b),
        "entered": sorted(set(b) - set(a)), "left": sorted(set(a) - set(b)),
        "rows": rows,
    }


def _alltime(a: dict | None, b: dict | None) -> dict | None:
    if not a or not b:
        return None
    pick = lambda d: [{**x, "eligible": True} for x in d.get("drivers") or []]
    return _scope(pick(a), pick(b))


def compare(base: dict, new: dict) -> dict:
    """Итог сравнения: identical — ни один балл, место и ни одна проверка модели не изменились."""
    validation = _validation(base["meta"], new["meta"])
    keys = sorted(set(base["scopes"]) | set(new["scopes"]), key=lambda k: (k != "all", k))
    scopes = {k: _scope(base["scopes"].get(k, []), new["scopes"].get(k, [])) for k in keys}
    alltime = _alltime(base["alltime"], new["alltime"])
    moved_checks = [r for r in validation if r["delta"] is not None and abs(r["delta"]) > TOL]
    missing = [k for k in keys if k not in base["scopes"] or k not in new["scopes"]]
    identical = (not moved_checks and not missing
                 and all(s["changed"] == 0 and not s["entered"] and not s["left"] for s in scopes.values())
                 and (alltime is None or (alltime["changed"] == 0 and not alltime["entered"] and not alltime["left"])))
    names = {**base["drivers"], **new["drivers"]}
    return {"identical": identical, "validation": validation, "scopes": scopes, "alltime": alltime,
            "missing_scopes": missing, "names": {d: (v or {}).get("name", d) for d, v in names.items()},
            "data_through": (new["meta"].get("data_through") or {})}


def _f(x, digits=2) -> str:
    return "—" if _num(x) is None else f"{x:.{digits}f}"


def _signed(x, digits=2) -> str:
    return "—" if _num(x) is None else f"{x:+.{digits}f}"


def to_markdown(diff: dict) -> str:
    """Отчёт для ревью: проверки модели, топ общей сводки, кто сильнее всех сдвинулся, сезоны."""
    name = lambda d: diff["names"].get(d, d)
    lines = ["## Сравнение с main", ""]
    period = diff["scopes"].get("all")
    seasons = {k: s for k, s in diff["scopes"].items() if k != "all"}
    if diff["identical"]:
        lines.append("**Рейтинг не изменился**: баллы, места и проверки модели совпадают с main во всех охватах.")
        return "\n".join(lines) + "\n"
    changed_seasons = [k for k, s in seasons.items() if s["changed"] or s["entered"] or s["left"]]
    lines.append(f"**Рейтинг изменился.** Сезонов с изменениями: {len(changed_seasons)} из {len(seasons)}; "
                 f"в общей сводке изменились балл или место у {period['changed'] if period else 0} пилотов.")
    if diff["missing_scopes"]:
        lines.append(f"Охваты есть только в одном из прогонов: {', '.join(diff['missing_scopes'])}.")
    lines += ["", "### Проверки модели", "",
              "| Группа | Повторяемость в сезоне | После смены команды | Без смены |", "|---|---|---|---|"]
    by_group: dict = {}
    for r in diff["validation"]:
        by_group.setdefault(r["group"], {})[r["metric"]] = r
    for g, metrics in by_group.items():
        if g in ("expert", "predictive"):
            continue
        cell = lambda m: (f"{_f(metrics[m]['base'])} → {_f(metrics[m]['new'])} ({_signed(metrics[m]['delta'])})"
                          if m in metrics else "—")
        lines.append(f"| {GROUP_NAMES.get(g, g)} | {cell('reliability')} | {cell('moved')} | {cell('stayed')} |")
    expert = by_group.get("expert", {}).get("spearman")
    if expert:
        lines.append(f"\nСверка с опросами руководителей команд: {_f(expert['base'], 3)} → {_f(expert['new'], 3)} "
                     f"({_signed(expert['delta'], 3)}).")
    pred = by_group.get("predictive", {})
    if pred:
        pct = lambda x: "—" if _num(x) is None else f"{100 * x:.0f}%"
        pairs = (pred.get("quali") or {}).get("pairs") or (None, None)
        lines.append(f"Прогноз новых пар: квала {pct(pred['quali']['base'])} → {pct(pred['quali']['new'])}, "
                     f"финиш {pct(pred['race']['base'])} → {pct(pred['race']['new'])} (пар: {pairs[0]} → {pairs[1]}).")

    if period:
        rows = sorted(period["rows"], key=lambda r: r["rank_b"] if isinstance(r["rank_b"], int) else 10**6)
        lines += ["", f"### Общая сводка: топ-{TOP_PERIOD}", "", "| Место | Пилот | Балл | Сдвиг |", "|---|---|---|---|"]
        for r in rows[:TOP_PERIOD]:
            shift = "" if r["d_rank"] == 0 else ("▲" if r["d_rank"] > 0 else "▼") + str(abs(r["d_rank"]))
            lines.append(f"| {r['rank_b']} ({r['rank_a']}) | {name(r['id'])} | {_f(r['rating_a'], 1)} → "
                         f"{_f(r['rating_b'], 1)} | {shift} |")
        up = sorted((r for r in period["rows"] if r["d_rating"] > TOL), key=lambda r: -r["d_rating"])[:MOVERS]
        down = sorted((r for r in period["rows"] if r["d_rating"] < -TOL), key=lambda r: r["d_rating"])[:MOVERS]
        fmt = lambda r: f"{name(r['id'])} {_signed(r['d_rating'], 1)} ({r['rank_a']} → {r['rank_b']})"
        if up:
            lines += ["", "**Сильнее всех поднялись:** " + "; ".join(map(fmt, up))]
        if down:
            lines += ["", "**Сильнее всех опустились:** " + "; ".join(map(fmt, down))]
        if period["entered"] or period["left"]:
            lines += [f"Вошли в пул: {', '.join(map(name, period['entered'])) or '—'}; "
                      f"выпали: {', '.join(map(name, period['left'])) or '—'}."]

    if changed_seasons:
        lines += ["", "### Сезоны", "", "| Сезон | Изменилось пилотов | Макс. сдвиг балла | Макс. сдвиг места | Топ-10 |",
                  "|---|---|---|---|---|"]
        for k in sorted(changed_seasons, reverse=True):
            s = seasons[k]
            lines.append(f"| {k} | {s['changed']} из {s['pool_b']} | {_f(s['max_d_rating'], 1)} | {s['max_d_rank']} | "
                         f"{'тот же' if s['top10_same'] else 'изменился'} |")

    at = diff["alltime"]
    if at and (at["changed"] or at["entered"] or at["left"]):
        rows = sorted(at["rows"], key=lambda r: r["rank_b"] if isinstance(r["rank_b"], int) else 10**6)
        lines += ["", f"### Все времена: топ-{TOP_ALLTIME}", "", "| Место | Пилот | Балл |", "|---|---|---|"]
        for r in rows[:TOP_ALLTIME]:
            lines.append(f"| {r['rank_b']} ({r['rank_a']}) | {name(r['id'])} | {_f(r['rating_a'], 1)} → {_f(r['rating_b'], 1)} |")
    return "\n".join(lines) + "\n"


def summary(diff: dict) -> dict:
    """Короткая машиночитаемая сводка без построчных таблиц."""
    return {"identical": diff["identical"],
            "changed": {k: s["changed"] for k, s in diff["scopes"].items() if s["changed"]},
            "validation": [r for r in diff["validation"] if r["delta"] is not None and abs(r["delta"]) > TOL],
            "missing_scopes": diff["missing_scopes"]}


def main(argv=None) -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Сравнение двух прогонов рейтинга")
    parser.add_argument("base", type=Path, help="папка данных сайта базы (main)")
    parser.add_argument("new", type=Path, help="папка данных сайта рабочей копии")
    parser.add_argument("--md", type=Path, help="куда записать отчёт в Markdown")
    parser.add_argument("--json", type=Path, help="куда записать короткую сводку в JSON")
    args = parser.parse_args(argv)
    diff = compare(load(args.base), load(args.new))
    text = to_markdown(diff)
    if args.md:
        args.md.write_text(text, encoding="utf-8")
    if args.json:
        args.json.write_text(json.dumps(summary(diff), ensure_ascii=False, indent=2), encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
