"""Проверка сайта без Node: python -I -m rating_f1.webcheck [флаги]

Статика (webstatic.problems) ловит битые пути, модули, длину файлов и ошибки пространства
имён F1; отрисовка в браузере без окна (Edge или Chrome, headless) открывает адреса из CASES
и смотрит отметки data-ready/data-error и наполненность блоков. Так исполнитель, ворота и
публикация видят то же, что посетитель, хотя окна и Node на машине нет.

Флаги: --static-only — без браузера; --require-browser — отсутствие браузера или данных
это ошибка; --only ПОДСТРОКА — только подходящие адреса; --budget МС — сколько ждать
скриптов; --stamp — проставить ?v= по содержимому файлов; --serve ПОРТ — отдать web/
с Cache-Control: no-store, чтобы правки не прятались в кэше браузера.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from functools import partial
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import webstatic

WEB = Path(__file__).resolve().parents[2] / "web"
BUDGET_MS = 10000           # хватает на ECharts с CDN и файл сезона (проверено вручную)
PAGE_TIMEOUT_S = 30         # запас сверх бюджета на запуск браузера
BROWSERS = ("msedge", "chrome", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser")
WINDOWS_BROWSERS = (
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
)

# Адреса для отрисовки. Пополнять списком: путь, ?lang и #хеш; need — id блока и минимум
# вложенных элементов. Порог с запасом: пустой блок и сломанный скрипт видны сразу.
CASES = (
    # index.html — главная: сезон, рейтинг сезона, карточка, последние гонки и разделы.
    {"path": "index.html", "query": "", "hash": "", "lang": "ru",
     "need": {"home-table": 10, "home-driver": 4, "home-races": 6, "top": 6}},
    # Старые ссылки с якорем (js/core/legacy.js) ведут на свои страницы: проверяются адреса назначения.
    {"path": "index.html", "query": "", "hash": "#2026/max_verstappen", "lang": "ru",
     "need": {"ranking-body": 10, "driver": 5}},
    {"path": "index.html", "query": "", "hash": "#race/2026/20", "lang": "ru",
     "need": {"race-view": 10}},
    {"path": "index.html", "query": "", "hash": "#f15", "lang": "ru",
     "need": {"f15-drivers": 10}},
    {"path": "index.html", "query": "", "hash": "#graph-card", "lang": "ru",
     "need": {"graph": 1}},
    {"path": "index.html", "query": "", "hash": "#method", "lang": "ru",
     "need": {"method-body": 20}},
    {"path": "index.html", "query": "?lang=en", "hash": "", "lang": "en",
     "need": {"home-table": 10, "home-races": 6}},
    {"path": "rating.html", "query": "", "hash": "", "lang": "ru",
     "need": {"ranking-body": 10, "top": 6}},
    {"path": "rating.html", "query": "", "hash": "#2026/max_verstappen", "lang": "ru",
     "need": {"driver": 5}},
    {"path": "rating.html", "query": "", "hash": "#all/max_verstappen/hamilton", "lang": "ru",
     "need": {"driver": 5}},
    {"path": "rating.html", "query": "", "hash": "#ever/ayrton-senna", "lang": "ru",
     "need": {"ranking-body": 10}},
    {"path": "rating.html", "query": "?lang=en", "hash": "#2026", "lang": "en",
     "need": {"ranking-body": 10}},
    # driver.html — страница пилота: сезон, весь период, адрес без якоря (лидер сезона) и английская версия.
    {"path": "driver.html", "query": "", "hash": "", "lang": "ru",
     "need": {"driver-hero": 8, "driver-groups": 20, "top": 6}},
    {"path": "driver.html", "query": "", "hash": "#2026/max_verstappen", "lang": "ru",
     "need": {"driver-groups": 20, "driver-path": 10, "driver-races": 10, "driver-more": 20}},
    {"path": "driver.html", "query": "", "hash": "#all/hamilton", "lang": "ru",
     "need": {"driver-groups": 20, "driver-duel": 5, "driver-races": 5}},
    {"path": "driver.html", "query": "?lang=en", "hash": "#2024/norris", "lang": "en",
     "need": {"driver-hero": 8, "driver-races": 10}},
    {"path": "method.html", "query": "", "hash": "", "lang": "ru",
     "need": {"method-cards": 4, "method-body": 20, "top": 6}},
    {"path": "method.html", "query": "?lang=en", "hash": "", "lang": "en",
     "need": {"method-cards": 4}},
    {"path": "graph.html", "query": "", "hash": "", "lang": "ru",
     "need": {"graph": 1, "graph-from": 10, "top": 6}},
    {"path": "graph.html", "query": "", "hash": "#max_verstappen/hamilton", "lang": "ru",
     "need": {"graph-path": 2}},
    {"path": "graph.html", "query": "?lang=en", "hash": "", "lang": "en",
     "need": {"graph": 1}},
    {"path": "f15.html", "query": "", "hash": "", "lang": "ru",
     "need": {"f15-drivers": 10, "f15-teams": 3, "f15-season": 5, "top": 6}},
    {"path": "f15.html", "query": "", "hash": "#2010", "lang": "ru",
     "need": {"f15-drivers": 10}},
    {"path": "f15.html", "query": "?lang=en", "hash": "", "lang": "en",
     "need": {"f15-season": 5}},
    {"path": "race.html", "query": "", "hash": "", "lang": "ru",
     "need": {"races-card": 10, "top": 6}},
    {"path": "race.html", "query": "", "hash": "#2026/20", "lang": "ru",
     "need": {"race-view": 10}},
    {"path": "race.html", "query": "", "hash": "#2024/12/max_verstappen", "lang": "ru",
     "need": {"race-view": 10}},
    {"path": "race.html", "query": "?lang=en", "hash": "#2025/24", "lang": "en",
     "need": {"race-view": 10}},
)

_VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param",
         "source", "track", "wbr"}
_TAG = re.compile(r"<(script|link)\b[^>]*>", re.I)
_ATTR = re.compile(r"([\w-]+)\s*=\s*(\"[^\"]*\"|'[^']*')")
_SCHEME = re.compile(r"^[A-Za-z][\w+.-]*:")


class _Dom(HTMLParser):
    """Отметки <html> и число вложенных элементов в блоках с нужными id."""

    def __init__(self, need):
        """Запомнить нужные id и обнулить счётчики вложенных элементов."""
        super().__init__(convert_charrefs=True)
        self.need = set(need)
        self.counts = {key: 0 for key in need}
        self.html: dict[str, str] = {}
        self.open: list[tuple[str, str | None]] = []
        self.active: set[str] = set()
        self.links: list[str] = []

    def _count(self):
        """Прибавить элемент всем открытым блокам, в которые он вложен."""
        for key in self.active:
            self.counts[key] += 1

    def handle_starttag(self, tag, attrs):
        """Посчитать элемент и открыть блок, если у него нужный id."""
        attr = {key: value or "" for key, value in attrs}
        self._count()
        if tag == "html":
            self.html = attr
        if tag == "a" and "href" in attr:
            self.links.append(attr["href"])
        ident = attr.get("id")
        fresh = ident if ident in self.need and ident not in self.active else None
        if fresh:
            self.active.add(fresh)
            self.counts[fresh] = 0
        if tag not in _VOID:
            self.open.append((tag, fresh))

    def handle_startendtag(self, tag, attrs):
        """Самозакрывающийся элемент только считается: блок он не открывает."""
        self._count()

    def handle_endtag(self, tag):
        """Закрыть блок и все вложенные, если их теги совпали."""
        for i in range(len(self.open) - 1, -1, -1):
            if self.open[i][0] == tag:
                for _, ident in self.open[i:]:
                    if ident:
                        self.active.discard(ident)
                del self.open[i:]
                return


def _handle_dom(dom: _Dom, case: dict) -> list[str]:
    """Сверить отметки <html>, язык и наполненность блоков с ожиданиями адреса."""
    found = []
    html = dom.html
    if html.get("data-ready") != "1":
        found.append("нет data-ready=\"1\"")
    error = html.get("data-error")
    if error:
        found.append(f"data-error: {error}")
    if html.get("lang") != case["lang"]:
        found.append(f"lang={html.get('lang')!r}, нужен {case['lang']!r}")
    for ident, least in case["need"].items():
        got = dom.counts.get(ident, 0)
        if got < least:
            found.append(f"#{ident}: {got} < {least}")
    return found


def _page_links(links: list[str], web: Path, page: str) -> list[str]:
    """Свои ссылки отрисованной страницы ведут на существующие файлы (путь до «?» и «#»)."""
    found = []
    base = (Path(web) / page).resolve().parent
    for value in links:
        ref = _local_ref(value)
        if ref is None:
            continue
        path = ref.split("#", 1)[0].split("?", 1)[0]
        if path and not (base / path).resolve().is_file():
            found.append(f"ссылка {value} — нет файла {path}")
    return found


def find_browser() -> str | None:
    """Найти браузер: F1_BROWSER, затем имена в PATH, затем пути Windows."""
    env = os.environ.get("F1_BROWSER")
    if env and (shutil.which(env) or Path(env).is_file()):
        return env
    for name in BROWSERS:
        found = shutil.which(name)
        if found:
            return found
    for path in WINDOWS_BROWSERS:
        if Path(path).is_file():
            return path
    return None


def _url(web: Path, case: dict) -> str:
    """Собрать file://-адрес страницы с «?lang» и хешем."""
    return (web / case["path"]).resolve().as_uri() + case["query"] + case["hash"]


def _render(browser: str, profile: Path, url: str, budget: int) -> tuple[str, float, str]:
    """Открыть адрес без окна и вернуть (DOM, секунды, ошибка запуска)."""
    # --allow-file-access-from-files: с file:// браузер иначе скрывает текст ошибки скрипта
    # за «Script error.», и в отчёте не видно, что сломалось.
    args = [browser, "--headless=new", "--disable-gpu", "--no-first-run", "--allow-file-access-from-files",
            f"--user-data-dir={profile}", f"--virtual-time-budget={budget}", "--dump-dom", url]
    if os.name != "nt":
        args.insert(1, "--no-sandbox")  # в контейнерах CI root иначе не запускается
    started = time.monotonic()
    try:
        done = subprocess.run(args, capture_output=True, timeout=budget / 1000 + PAGE_TIMEOUT_S)
    except (OSError, subprocess.TimeoutExpired) as error:
        return "", time.monotonic() - started, str(error)
    seconds = time.monotonic() - started
    text = done.stdout.decode("utf-8", "replace")
    if done.returncode and not text:
        return "", seconds, done.stderr.decode("utf-8", "replace").strip()[:300]
    return text, seconds, ""


def _local_ref(value: str) -> str | None:
    """Свой адрес из атрибута или None для внешних, пустых и путей от корня."""
    if not value or value.startswith(("#", "?", "/")) or value.startswith("//") or _SCHEME.match(value):
        return None
    return value


def _attrs(tag: str) -> dict[str, str]:
    """Атрибуты тега без кавычек: имя → значение."""
    return {match.group(1).lower(): match.group(2)[1:-1] for match in _ATTR.finditer(tag)}


def _versioned(value: str, web: Path, page: str, problems: list[str]) -> str:
    """Тот же адрес с ?v=<10 знаков sha256 содержимого файла>."""
    base, _, query = value.partition("?")
    path = (web / base).resolve()
    if not path.is_file():
        problems.append(f"{page}: нет файла {base}")
        return value
    digest = hashlib.sha256(path.read_bytes()).hexdigest()[:10]
    params = [part for part in query.split("&") if part and not part.startswith("v=")]
    params.append(f"v={digest}")
    return base + "?" + "&".join(params)


def stamp_versions(web: Path) -> list[str]:
    """Проставить ?v= у своих скриптов и стилей во всех web/*.html; вернуть проблемы."""
    web = Path(web).resolve()
    problems: list[str] = []
    for page in sorted(web.glob("*.html")):
        with page.open("r", encoding="utf-8", newline="") as handle:
            text = handle.read()  # newline="" — не менять переводы строк при публикации

        def replace(match):
            """Переписать один тег: свой адрес — с новым ?v=, внешний — как есть."""
            tag, name = match.group(0), match.group(1).lower()
            attrs = _attrs(tag)
            if name == "link" and attrs.get("rel", "").lower() != "stylesheet":
                return tag
            key = "src" if name == "script" else "href"
            old = attrs.get(key, "")
            if _local_ref(old) is None:
                return tag
            new = _versioned(old, web, page.name, problems)
            if new == old:
                return tag
            pattern = re.compile(r"(\b%s\s*=\s*)([\"'])%s\2" % (key, re.escape(old)))
            return pattern.sub(lambda m: m.group(1) + m.group(2) + new + m.group(2), tag, count=1)

        updated = _TAG.sub(replace, text)
        if updated != text:
            with page.open("w", encoding="utf-8", newline="") as handle:
                handle.write(updated)
    return problems


class _NoStore(SimpleHTTPRequestHandler):
    """Раздача web/ без кэша: правки видны сразу, даже если файл уже открывали."""

    def end_headers(self):
        """Добавить запрет кэша ко всем ответам, включая страницы и данные."""
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        """Не засорять вывод при просмотре правок."""
        pass


def serve(web: Path, port: int) -> None:
    """Отдать web/ на 127.0.0.1:port без кэша браузера."""
    httpd = ThreadingHTTPServer(("127.0.0.1", port), partial(_NoStore, directory=str(web)))
    print(f"http://127.0.0.1:{port}/ — правки видны без старых копий (Ctrl+C — остановить)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


def main(argv: list[str] | None = None) -> int:
    """Разобрать флаги, прогнать статику и отрисовку; код 1 — есть проблемы."""
    parser = argparse.ArgumentParser(description="Проверка сайта без Node и без окна браузера")
    parser.add_argument("--static-only", action="store_true", help="только статические проверки")
    parser.add_argument("--require-browser", action="store_true", help="нет браузера или данных — ошибка")
    parser.add_argument("--only", default="", help="только адреса, содержащие подстроку")
    parser.add_argument("--budget", type=int, default=BUDGET_MS, help="миллисекунды виртуального времени")
    parser.add_argument("--stamp", action="store_true", help="проставить ?v= по содержимому файлов")
    parser.add_argument("--serve", type=int, metavar="ПОРТ", help="отдать web/ локально без кэша")
    args = parser.parse_args(argv)

    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass
    web = Path(WEB)
    if args.stamp:
        problems = stamp_versions(web)
        print("Номера версий ?v= обновлены." if not problems else "Не все номера проставлены.")
        for problem in problems:
            print(f"✘ {problem}")
        return 1 if problems else 0
    if args.serve:
        serve(web, args.serve)
        return 0

    problems = webstatic.problems(web)
    for problem in problems:
        print(f"✘ статика: {problem}")
    print("Статика: проблем нет." if not problems else f"Статика: {len(problems)} проблем.")

    failed = bool(problems)
    if args.static_only:
        return 1 if failed else 0
    browser = find_browser()
    data = web / "data" / "meta.json"
    reason = ""
    if browser is None:
        reason = "браузер не найден (F1_BROWSER или Edge/Chrome)"
    elif not data.is_file():
        reason = f"нет {data} — сначала запустите пайплайн"
    if reason:
        print(f"Отрисовка пропущена: {reason}.")
        if args.require_browser:
            return 1
        return 1 if failed else 0

    profile = Path(tempfile.mkdtemp(prefix="f1-webcheck-"))
    try:
        for case in CASES:
            url = _url(web, case)
            label = case["path"] + case["query"] + case["hash"]
            if args.only and args.only not in url:
                continue
            dom_text, seconds, error = _render(browser, profile, url, args.budget)
            if error:
                print(f"✘ {seconds:4.1f} с  {label} — браузер не открыл: {error}")
                failed = True
                continue
            dom = _Dom(case["need"])
            dom.feed(dom_text)
            found = _handle_dom(dom, case)
            found.extend(_page_links(dom.links, web, case["path"]))
            mark = "✔" if not found else "✘"
            tail = "" if not found else " — " + "; ".join(found)
            print(f"{mark} {seconds:4.1f} с  {label}{tail}")
            failed = failed or bool(found)
    finally:
        shutil.rmtree(profile, ignore_errors=True)
    print("Итог: всё в порядке." if not failed else "Итог: есть проблемы.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
