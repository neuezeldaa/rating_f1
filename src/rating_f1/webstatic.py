"""Статические проверки сайта: пути, модули, длина файлов, пространство имён F1, имена.

Битый путь или опечатка в имени видны только в браузере, которого в CI нет. Разбор JS —
в rating_f1.jsscan; здесь проверки страниц и всего web/, а отрисовку делает rating_f1.webcheck.
"""
from __future__ import annotations

import re
from html.parser import HTMLParser
from pathlib import Path

from . import jsscan

MAX_LINES = 500  # предел файлов web/js и web/css: большие файлы распилены, новых таких не заводим
GENERATED = ("data",)  # данные пишет пайплайн: их текст не разбираем


class _Page(HTMLParser):
    """Ссылки, скрипты и признаки страницы из одного прохода по HTML."""

    def __init__(self):
        """Начать пустую страницу: ссылки, скрипты и признаки появятся при разборе."""
        super().__init__(convert_charrefs=True)
        self.refs = []
        self.scripts = []
        self.root_paths = []
        self.module = False

    def handle_starttag(self, tag, attrs):
        """Собрать src/href, порядок скриптов и признаки модуля."""
        attr = {key: value or "" for key, value in attrs}
        if tag == "script":
            self.module = self.module or attr.get("type", "").lower() == "module"
            if attr.get("src"):
                self.scripts.append(attr["src"])
        for key in ("src", "href"):
            value = attr.get(key)
            if not value:
                continue
            self.refs.append(value)
            if value.startswith("/") and not value.startswith("//"):
                self.root_paths.append(value)


def _own_ref(value):
    """Свой относительный путь из атрибута или None для внешних, пустых и якорей."""
    if not value or value.startswith(("#", "?", "/")) or re.match(r"^[A-Za-z][\w+.-]*:", value):
        return None
    return value.split("#", 1)[0].split("?", 1)[0]


def _link_problems(page, web, has_data):
    """Битые свои ссылки и запрещённые пути от корня на одной странице."""
    parser = _Page()
    parser.feed(page.read_text(encoding="utf-8"))
    out = []
    if parser.module:
        out.append(f"{page.name}: есть type=\"module\" — сайт открывается и двойным кликом, модули не годятся")
    for value in parser.root_paths:
        out.append(f"{page.name}: путь от корня {value} — на GitHub Pages сайт живёт в /rating_f1/")
    for value in parser.refs:
        ref = _own_ref(value)
        if ref is None:
            continue
        if ref.startswith("data/") and not has_data:
            continue  # данные пишет пайплайн: в CI тесты идут до него
        if not (page.parent / ref).resolve().is_file():
            out.append(f"{page.name}: нет файла {ref} (ссылка {value})")
    return parser, out


def _script_problems(page, web, parser):
    """Пространство имён F1 и необъявленные имена по скриптам страницы в порядке подключения."""
    out = []
    earlier = {}
    everything = {}
    owners = {}
    pending = []
    for src in parser.scripts:
        ref = _own_ref(src)
        path = (page.parent / ref).resolve() if ref else None
        if path is None or not path.is_file() or path.suffix != ".js":
            continue
        if path.relative_to(web).parts[0] in GENERATED:
            continue
        rel = path.relative_to(web).as_posix()
        code = jsscan.strip_js(path.read_text(encoding="utf-8"))
        previous = {section: set(names) for section, names in earlier.items()}
        for section, names in jsscan.export_names(code):
            for exported in names:
                owner = owners.get((section, exported))
                if owner and owner != rel:
                    out.append(f"{rel}: имя F1.{section}.{exported} уже экспортирует {owner}")
                owners.setdefault((section, exported), rel)
                everything.setdefault(section, set()).add(exported)
                earlier.setdefault(section, set()).add(exported)
        for section, names in jsscan.import_names(code):
            for imported in names:
                if imported not in previous.get(section, set()):
                    out.append(f"{rel}: импорт F1.{section}.{imported} — имя не экспортировано "
                               f"файлом, подключённым раньше")
        pending.extend((rel, section, used) for section, used in jsscan.accesses(code))
        for problem_name in jsscan.undeclared(code):
            out.append(f"{rel}: имя {problem_name} не объявлено")
    for rel, section, used in pending:
        if used not in everything.get(section, set()):
            out.append(f"{rel}: обращение к F1.{section}.{used} — такого имени не экспортирует "
                       f"ни один файл страницы")
    return out


def _page_problems(page, web, has_data):
    """Все статические проблемы одной страницы: ссылки, пространство имён, имена."""
    parser, out = _link_problems(page, web, has_data)
    out.extend(_script_problems(page, web, parser))
    return out


def _script_paths(web):
    """Свои скрипты сайта: app.js и race.js в корне и файлы web/js/."""
    paths = list(web.glob("*.js"))
    if (web / "js").is_dir():
        paths.extend((web / "js").rglob("*.js"))
    return paths


def _code_problems(web):
    """Предел длины файлов web/js и web/css и запрещённые модули/fetch в скриптах."""
    out = []
    for folder, suffix in (("js", ".js"), ("css", ".css")):
        root = web / folder
        if not root.is_dir():
            continue
        for path in sorted(root.rglob(f"*{suffix}")):
            lines = len(path.read_text(encoding="utf-8").splitlines())
            if lines > MAX_LINES:
                out.append(f"{path.relative_to(web).as_posix()}: {lines} строк — предел {MAX_LINES}")
    module = re.compile(r"\b(?:import|export)\b|import\s*\(|\bfetch\s*\(")
    for path in sorted(_script_paths(web)):
        code = jsscan.strip_js(path.read_text(encoding="utf-8"))
        if module.search(code):
            out.append(f"{path.relative_to(web).as_posix()}: модули или fetch — "
                       f"сайт открывается двойным кликом")
    return out


def problems(web: Path) -> list[str]:
    """Все статические проблемы сайта: пустой список — можно проверять отрисовку.

    Файл, подключённый на нескольких страницах, проверяется на каждой, но его проблема
    попадает в список один раз — в порядке первого появления.
    """
    web = Path(web).resolve()
    has_data = (web / "data" / "meta.json").is_file()
    found = []
    for page in sorted(web.glob("*.html")):
        found.extend(_page_problems(page, web, has_data))
    found.extend(_code_problems(web))
    unique = []
    seen = set()
    for problem in found:
        if problem not in seen:
            seen.add(problem)
            unique.append(problem)
    return unique
