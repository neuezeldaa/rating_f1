"""Части данных сайта: имена, слияние обратно в payload и проверки перед публикацией.

Синтетические данные маленькие: проверяется контракт частей (window.F1_PARTS), то, что слияние
частей на один уровень даёт ровно payload (два сезона и all, у одного сезона нет by_round,
вариант с пустым draws), и то, что checks.parts_problems ловит потерянный охват, лишний ключ и
расхождение с JSON-файлами контракта.
"""
import json

import pytest

from rating_f1.checks import MAX_PART_KB, parts_problems, read_part_file
from rating_f1.config import WEB_DATA
from rating_f1.export import part_text, site_parts


def _payload(draws=None, by_round=None) -> dict:
    """Два сезона и all; by_round по умолчанию есть только у 2025, draws — у всех охватов."""
    scopes = {
        "all": [{"id": "a", "rating": 80.0}],
        "2025": [{"id": "a", "rating": 81.0}],
        "2024": [{"id": "b", "rating": 70.0}],
    }
    if draws is None:
        draws = {key: {"z": [1, 2]} for key in scopes}
    if by_round is None:
        by_round = {"2025": {"z": [1]}}
    return {
        "meta": {"scopes": ["all", "2025", "2024"]},
        "drivers": {"a": {"name": "A"}, "b": {"name": "B"}},
        "scopes": scopes,
        "graph": {"nodes": ["a"], "edges": []},
        "alltime": {"drivers": []},
        "draws": draws,
        "by_round": by_round,
        "f15": {"seasons": {}},
        "races": {"2024": [[1, "b"]], "2025": [[1, "a"]]},
    }


def _merge(parts: dict) -> dict:
    """Слияние частей на один уровень — так страница собирает сводку из подключённых частей."""
    merged = {}
    for part in parts.values():
        for key, value in part.items():
            merged.setdefault(key, {}).update(value)
    return merged


def _write_files(folder, payload, parts):
    """Контракт (JSON) и части (JS) в папку web/data."""
    folder.mkdir(parents=True, exist_ok=True)
    for key in payload:
        (folder / f"{key}.json").write_text(
            json.dumps(payload[key], ensure_ascii=False, indent=1), encoding="utf-8")
    for name, part in parts.items():
        path = folder / f"{name}.js"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(part_text(name, part), encoding="utf-8")


def test_part_names_cover_scopes():
    parts = site_parts(_payload())
    assert set(parts) == {"core", "season/all", "season/2025", "season/2024",
                          "alltime", "graph", "f15"}
    assert parts["core"] == {"meta": _payload()["meta"], "drivers": _payload()["drivers"],
                             "races": _payload()["races"]}
    assert parts["season/2025"]["draws"] == {"2025": {"z": [1, 2]}}
    assert parts["season/2025"]["by_round"] == {"2025": {"z": [1]}}
    assert "by_round" not in parts["season/2024"]          # у сезона нет рейтинга по этапам
    assert parts["alltime"] == {"alltime": {"drivers": []}}


def test_merge_parts_is_payload():
    payload = _payload()
    assert _merge(site_parts(payload)) == payload


def test_empty_draws_and_by_round_survive_merge():
    payload = _payload(draws={}, by_round={})
    parts = site_parts(payload)
    assert all("draws" not in part and "by_round" not in part
               for name, part in parts.items() if name.startswith("season/"))
    assert _merge(parts) == payload                    # пустые ключи не пропали


def test_part_text_reads_back(tmp_path):
    part = {"scopes": {"2024": [{"id": "b"}]}, "draws": {"2024": {"z": [1]}}}
    text = part_text("season/2024", part)
    assert text.startswith("// Сгенерировано пайплайном: python -m rating_f1.pipeline\n"
                           "window.F1_PARTS = window.F1_PARTS || {};\n"
                           'window.F1_PARTS["season/2024"] = {')
    assert text.endswith("};\n")
    path = tmp_path / "2024.js"
    path.write_text(text, encoding="utf-8")
    assert read_part_file(path) == part


def test_parts_problems_pass_good_data(tmp_path):
    payload = _payload()
    _write_files(tmp_path, payload, site_parts(payload))
    assert parts_problems(payload["meta"], tmp_path) == []


def test_parts_problems_lose_scope(tmp_path):
    payload = _payload()
    parts = site_parts(payload)
    _write_files(tmp_path, payload, parts)
    (tmp_path / "season" / "2024.js").unlink()
    found = " | ".join(parts_problems(payload["meta"], tmp_path))
    assert "нет файла season/2024.js" in found and "потерян охват" in found


def test_parts_problems_extra_key(tmp_path):
    payload = _payload()
    parts = site_parts(payload)
    parts["core"]["bogus"] = {"x": 1}
    _write_files(tmp_path, payload, parts)
    found = " | ".join(parts_problems(payload["meta"], tmp_path))
    assert "лишний ключ «bogus»" in found


def test_parts_problems_contract_mismatch(tmp_path):
    payload = _payload()
    parts = site_parts(payload)
    _write_files(tmp_path, payload, parts)
    contract = {key: payload[key] for key in payload}
    contract["scopes"]["2024"] = [{"id": "c", "rating": 60.0}]   # JSON разошёлся с частями
    found = " | ".join(parts_problems(payload["meta"], tmp_path, contract))
    assert "ключ «scopes» расходится с scopes.json" in found


def test_parts_problems_too_big(tmp_path, monkeypatch):
    payload = _payload()
    parts = site_parts(payload)
    _write_files(tmp_path, payload, parts)
    size = (tmp_path / "core.js").stat().st_size
    assert size < MAX_PART_KB * 1024
    contract = {key: payload[key] for key in payload}
    # Порог заведомо меньше обычной части: проверка размера срабатывает.
    monkeypatch.setattr("rating_f1.checks.MAX_PART_KB", size / 1024 - 1)
    found = " | ".join(parts_problems(payload["meta"], tmp_path, contract))
    assert "части core: файл" in found and "больше" in found


def test_real_data_parts_match_contract():
    """Если данные сайта уже пересчитаны — части собираются ровно в JSON-файлы контракта."""
    if not (WEB_DATA / "core.js").exists():
        pytest.skip("нет данных сайта (web/data/<часть>.js)")
    meta = json.loads((WEB_DATA / "meta.json").read_text(encoding="utf-8"))
    assert parts_problems(meta, WEB_DATA) == []
