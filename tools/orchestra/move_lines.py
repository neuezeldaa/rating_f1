"""Перенос строк из большого файла в новые — дословно, по номерам строк; проверка, что ничего не потерялось.

Распил web/app.js и web/race.js на файлы web/js/ — перенос, а не переписывание: строки кода должны
остаться теми же. Исполнитель (DeepSeek) пишет план в .orchestra/split.json своей рабочей копии
(папка не в git, план не попадает в дифф) и запускает инструмент; обёртку, импорты и экспорт он
дописывает потом сам. Перепечатка тысяч строк моделью дорога и рискованна: «по дороге» она может
поправить или потерять строку, а здесь строки переносятся байт в байт.

    .venv/Scripts/python.exe -I tools/orchestra/move_lines.py split .orchestra/split.json
    .venv/Scripts/python.exe -I tools/orchestra/move_lines.py check mpa web/app.js web/race.js

План (номера строк — исходного файла до переноса, с 1, концы включены):
    {"source": "web/app.js",
     "files": {"web/js/core/format.js": {"ranges": [[105, 232], [818, 835]],
                                         "head": "(function (F1) {\\n  \\"use strict\\";\\n",
                                         "tail": "})(window.F1 = window.F1 || {});\\n"}}}
Диапазоны не пересекаются; в файле диапазоны идут в порядке плана, из исходного они удаляются.
Новый файл ещё не существует. В существующий файл строки вставляются перед первой строкой, которая
(без отступа) начинается с "before" — например, перед экспортом: {"ranges": [[347, 371]],
"before": "F1.core = Object.assign("}; head и tail тогда не пишутся.

check REF ФАЙЛЫ — каждая непустая строка этих файлов в коммите REF есть сейчас в них же, в web/js/ или web/css/
(с точностью до отступов, с учётом повторов). Печатает потерянные строки; код выхода 1, если они есть.
"""
from __future__ import annotations

import json
import subprocess
import sys
from collections import Counter
from pathlib import Path


def _lines(text: str) -> list[str]:
    return text.splitlines(keepends=True)


def split(plan_path: Path, root: Path) -> None:
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    source = root / plan["source"]
    lines = _lines(source.read_text(encoding="utf-8"))
    taken: set[int] = set()
    for target, spec in plan["files"].items():
        if (root / target).exists() != bool(spec.get("before")):
            raise SystemExit(f"{target}: " + ("уже существует — укажите before" if (root / target).exists()
                                              else "before задан, а файла нет"))
        for start, end in spec["ranges"]:
            if not 1 <= start <= end <= len(lines):
                raise SystemExit(f"{target}: диапазон {start}–{end} вне файла (строк {len(lines)})")
            span = set(range(start, end + 1))
            if span & taken:
                raise SystemExit(f"{target}: диапазон {start}–{end} пересекается с другим")
            taken |= span
    for target, spec in plan["files"].items():
        body = [line for start, end in spec["ranges"] for line in lines[start - 1:end]]
        path = root / target
        if spec.get("before"):
            _insert(path, body, spec["before"])
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(spec.get("head", "") + "".join(body) + spec.get("tail", ""), encoding="utf-8")
        print(f"{target}: {len(body)} строк")
    rest = [line for i, line in enumerate(lines, 1) if i not in taken]
    source.write_text("".join(rest), encoding="utf-8")
    print(f"{plan['source']}: было {len(lines)} строк, перенесено {len(taken)}, осталось {len(rest)}")


def _insert(path: Path, body: list[str], before: str) -> None:
    """Вставить строки в существующий файл перед первой строкой, начинающейся (без отступа) с before."""
    lines = _lines(path.read_text(encoding="utf-8"))
    at = next((i for i, line in enumerate(lines) if line.lstrip().startswith(before)), None)
    if at is None:
        raise SystemExit(f"{path}: нет строки, начинающейся с {before!r}")
    path.write_text("".join(lines[:at] + body + lines[at:]), encoding="utf-8")


def lost_lines(ref: str, files: list[str], root: Path) -> list[tuple[str, int]]:
    """Строки файлов в коммите ref, которых не хватает сейчас (в них же и в web/js/), с числом нехватки."""
    def counter(texts):
        return Counter(line.strip() for text in texts for line in text.splitlines() if line.strip())
    before = counter(subprocess.run(["git", "show", f"{ref}:{f}"], cwd=root, capture_output=True, text=True,
                                    encoding="utf-8", check=True).stdout for f in files)
    now_paths = ([root / f for f in files if (root / f).exists()] + sorted((root / "web" / "js").rglob("*.js"))
                 + sorted((root / "web" / "css").rglob("*.css")))
    now = counter(p.read_text(encoding="utf-8") for p in now_paths)
    return sorted((line, n - now[line]) for line, n in before.items() if now[line] < n)


def main(argv: list[str]) -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    root = Path.cwd()
    if len(argv) == 2 and argv[0] == "split":
        split(Path(argv[1]), root)
    elif len(argv) >= 3 and argv[0] == "check":
        lost = lost_lines(argv[1], argv[2:], root)
        for line, n in lost:
            print(f"потеряно ×{n}: {line}")
        print(f"потерянных строк: {sum(n for _, n in lost)}")
        sys.exit(1 if lost else 0)
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
