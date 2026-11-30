"""Ворота: автоматические проверки результата исполнителя до ревью оркестратора.

Порядок — дешёвые проверки всегда, дорогие — пока проходят предыдущие:
1. Границы диффа: изменены только разрешённые задачей файлы, защищённые не тронуты, существующие
   тесты — только с разрешения задачи (новые тесты в tests/ можно всегда, в том числе дописанные
   в существующий файл, если прежние строки, кроме импортов, не тронуты).
2. Секреты: в добавленных строках нет ключей, в том числе самого ключа исполнителя.
3. Импорт: rating_f1 берётся из этой рабочей копии. Пакет стоит в окружении как editable, и без
   проверки тесты молча гоняли бы код main, а пайплайн писал бы в данные main.
4. Сайт: изменённый скрипт или стиль — с новым ?v= на каждой странице, где он подключён с номером
   (иначе браузеры возьмут старую версию из кэша).
5. Компиляция и тесты.
6. Пайплайн без сети, rating_f1.checks и сравнение с main (metrics_diff) — если задача это просит
   или исполнитель менял src/: изменение кода расчёта должно быть видно по всей таблице.
7. Отрисовка: страницы сайта в браузере без окна (rating_f1.webcheck, если он есть в копии) — если
   менялся сайт или был пересчёт. Как страница выглядит, оркестратор смотрит сам.
"""
from __future__ import annotations

import fnmatch
import json
import posixpath
import re
import subprocess
import time
from dataclasses import asdict, dataclass
from pathlib import Path

import metrics_diff

# Защищённые файлы: менять только если задача назвала их в allowed явно.
PROTECTED = ("AGENTS.md", "CLAUDE.md", ".gitignore", ".github/*", ".claude/*", "constraints.txt",
             "pyproject.toml", "annotations/expert_rankings.yaml", "data/*", "tools/orchestra/*")
SECRETS = (re.compile(r"sk-[A-Za-z0-9_-]{20,}"), re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
           re.compile(r"AKIA[0-9A-Z]{16}"))
PIPELINE = ["-I", "-m", "rating_f1.pipeline", "--offline", "--no-backtest", "--no-intervals"]
TIMEOUT_TESTS_MIN = 20
# Ссылка страницы на свой файл: src="js/core/i18n.js?v=3", href="style.css". Внешние адреса (https:),
# якоря (#…), ссылки от корня и ?lang=en сюда не попадают. Номер ?v= нужен, чтобы браузер не взял
# старую копию файла из кэша: был номер — после правки файла он должен смениться.
LOCAL_REF = re.compile(r'(?:src|href)="(?![A-Za-z][A-Za-z0-9+.-]*:|[#?/])([^"?#]+)(?:\?v=([^"&#]*))?')
TIMEOUT_RENDER_MIN = 10
# Строка импорта (или её продолжение в скобках: одно имя на строке) — её правка в файле тестов
# не считается изменением существующих тестов.
IMPORT_LINE = re.compile(r"^\s*(from\s+\S+\s+import\b|import\s|[A-Za-z_]\w*(\s+as\s+\w+)?,?\s*\)?\s*$|\)\s*$)")
TIMEOUT_PIPELINE_MIN = 45


@dataclass
class Step:
    name: str
    ok: bool | None          # None — пропущено или нужна ручная проверка
    detail: str = ""
    seconds: float = 0.0


def _git(cwd: Path, *args: str) -> str:
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout


def changed_files(wt: Path, base: str) -> list[tuple[str, str]]:
    """(статус, путь) относительно base: A — новый (в том числе не добавленный в git), M — изменён, D — удалён."""
    rows = {}
    for line in _git(wt, "diff", "--name-status", "--no-renames", base).splitlines():
        status, path = line.split("\t", 1)
        rows[path] = status[0]
    for path in _git(wt, "ls-files", "--others", "--exclude-standard").splitlines():
        rows.setdefault(path, "A")
    return sorted((s, p) for p, s in rows.items())


def needs_pipeline(task: dict, rows: list) -> bool:
    """Пересчёт нужен, если задача его просит или изменён код пакета."""
    return bool(task.get("pipeline")) or any(p.startswith("src/") for _, p in rows)


def _match(path: str, patterns) -> bool:
    return any(fnmatch.fnmatchcase(path, pat) for pat in patterns)


def _only_appended(wt: Path, base: str, path: str) -> bool:
    """Файл тестов только дополнен: из прежних строк убраны разве что пустые и импорты.

    Новые тесты удобно дописывать в файл того же модуля; при этом обычно расширяется и строка
    импорта. Это не правка существующих тестов, а любая другая удалённая или изменённая строка —
    правка (в R2 серии «Анализ гонки» ворота отклонили ровно такой дописанный файл).
    """
    removed = [line[1:] for line in _git(wt, "diff", base, "--", path).splitlines()
               if line.startswith("-") and not line.startswith("---")]
    return all(not line.strip() or IMPORT_LINE.match(line) for line in removed)


def check_scope(task: dict, rows: list, wt: Path | None = None, base: str | None = None) -> Step:
    allowed = list(task.get("allowed") or [])
    if not rows:
        return Step("Границы диффа", False, "изменений нет")
    problems = []
    for status, path in rows:
        named = _match(path, allowed)
        if _match(path, PROTECTED) and not named:
            problems.append(f"{path}: защищённый файл")
        elif path.startswith("tests/"):
            appended = status == "M" and wt is not None and base is not None and _only_appended(wt, base, path)
            if status != "A" and not appended and not task.get("tests_modify"):
                problems.append(f"{path}: существующий тест изменён без разрешения задачи")
        elif allowed and not named:
            problems.append(f"{path}: нет в списке «Можно менять»")
    summary = ", ".join(f"{s} {p}" for s, p in rows)
    return Step("Границы диффа", not problems, "\n".join(problems) or f"файлов: {len(rows)} ({summary})")


def check_secrets(wt: Path, base: str, key: str | None) -> Step:
    _git(wt, "add", "-A", "-N")  # новые файлы попадают в git diff, в индекс — только намерение
    added = [line[1:] for line in _git(wt, "diff", base).splitlines()
             if line.startswith("+") and not line.startswith("+++")]
    hits = sorted({p.pattern for p in SECRETS for line in added if p.search(line)})
    if key and any(key in line for line in added):
        hits.append("ключ исполнителя")
    return Step("Секреты", not hits, ("найдено: " + ", ".join(hits)) if hits else "не найдено")


def check_import(py: Path, wt: Path) -> Step:
    r = subprocess.run([str(py), "-I", "-c", "import rating_f1; print(rating_f1.__file__)"], cwd=wt,
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    where = r.stdout.strip()
    ok = r.returncode == 0 and Path(where).resolve().is_relative_to((wt / "src").resolve())
    return Step("Импорт из рабочей копии", ok, where or r.stderr.strip()[-500:])


def page_refs(html: str) -> dict[str, str]:
    """Свои файлы страницы → номер версии ?v= ("" — без номера)."""
    return dict(LOCAL_REF.findall(html))


def _versioned(html: str) -> set[tuple[str, str]]:
    """Адреса своих файлов страницы с номером: (путь от корня репозитория, ?v=)."""
    return {(posixpath.normpath(posixpath.join("web", ref)), v) for ref, v in page_refs(html).items() if v}


def check_web(wt: Path, base: str, rows: list) -> Step | None:
    """Изменённый скрипт или стиль — с новым ?v= на каждой странице, где он подключён с номером.

    Браузер кэширует файл по адресу вместе с ?v=, а общий файл подключают несколько страниц
    (web/*.html): прежний адрес с любой страницы основы — уже в кэше, в том числе для новой страницы.
    Файл без номера проверять не на чем — такие номера ставит публикация по содержимому файла.
    """
    if not any(p.startswith("web/") for _, p in rows):
        return None
    changed = {p for s, p in rows if s == "M" and p.startswith("web/")}
    cached = set()
    for name in _git(wt, "ls-tree", "--name-only", base, "web/").splitlines():
        if name.endswith(".html"):
            cached |= _versioned(_git(wt, "show", f"{base}:{name}"))
    problems, pages = [], sorted((wt / "web").glob("*.html"))
    for page in pages:
        for path, version in sorted(_versioned(page.read_text(encoding="utf-8"))):
            if path in changed and (path, version) in cached:
                problems.append(f"{path} изменён, а в web/{page.name} он подключён с прежним ?v={version}")
    return Step("Сайт", False if problems else None,
                "\n".join(problems) or f"страниц: {len(pages)}, номера версий в порядке")


def needs_render(wt: Path, rows: list, pipeline: bool) -> bool:
    """Отрисовка страниц — если в копии есть проверка и менялся сайт или данные."""
    return (wt / "src" / "rating_f1" / "webcheck.py").exists() and (
        pipeline or any(p.startswith("web/") for _, p in rows))


def run_command(name: str, args: list, cwd: Path, timeout_min: float, log: Path) -> Step:
    started = time.time()
    try:
        r = subprocess.run(args, cwd=cwd, capture_output=True, timeout=60 * timeout_min)
    except subprocess.TimeoutExpired:
        return Step(name, False, f"не уложился в {timeout_min:g} мин", time.time() - started)
    text = (r.stdout + b"\n" + r.stderr).decode("utf-8", errors="replace")
    log.write_text(text, encoding="utf-8")
    tail = "\n".join(text.strip().splitlines()[-12:])
    return Step(name, r.returncode == 0, tail, time.time() - started)


def check_metrics(task: dict, baseline: Path, wt: Path, run_dir: Path) -> Step:
    diff = metrics_diff.compare(metrics_diff.load(baseline), metrics_diff.load(wt / "web" / "data"))
    text = metrics_diff.to_markdown(diff)
    (run_dir / "metrics.md").write_text(text, encoding="utf-8")
    (run_dir / "metrics.json").write_text(json.dumps(metrics_diff.summary(diff), ensure_ascii=False, indent=2),
                                          encoding="utf-8")
    first = next((line for line in text.splitlines() if line.startswith("**")), "")
    if diff["identical"]:
        return Step("Сравнение с main", True, first)
    if task.get("expect_rating_change"):
        return Step("Сравнение с main", None, first + " Задача это допускает — разбор в metrics.md.")
    return Step("Сравнение с main", False, first + " А задача изменений рейтинга не ждёт — см. metrics.md.")


def run_all(task: dict, wt: Path, base: str, run_dir: Path, py: Path, baseline: Path | None,
            key: str | None = None) -> dict:
    """Все проверки по порядку; итог пишется в run_dir/gates.json и gates.md."""
    rows = changed_files(wt, base)
    steps = [check_scope(task, rows, wt, base), check_secrets(wt, base, key), check_import(py, wt)]
    web = check_web(wt, base, rows)
    if web:
        steps.append(web)
    chain = [("Компиляция", [str(py), "-I", "-m", "compileall", "-q", "src", "tests"], 5, "compile.log"),
             ("Тесты", [str(py), "-I", "-m", "pytest", "-q"], TIMEOUT_TESTS_MIN, "pytest.log")]
    pipeline = needs_pipeline(task, rows)
    if pipeline:
        chain += [("Пайплайн без сети", [str(py), *PIPELINE], TIMEOUT_PIPELINE_MIN, "pipeline.log"),
                  ("Проверки сайта", [str(py), "-I", "-m", "rating_f1.checks"], 5, "checks.log")]
    broken = steps[2].ok is False  # код не из этой копии — дальше проверять нечего
    for name, args, timeout, log in chain:
        if broken:
            steps.append(Step(name, None, "пропущено: предыдущая проверка не пройдена"))
            continue
        step = run_command(name, args, wt, timeout, run_dir / log)
        steps.append(step)
        broken = step.ok is False
    if pipeline:
        if broken or baseline is None:
            steps.append(Step("Сравнение с main", None, "пропущено: нет пересчёта или базы"))
        else:
            steps.append(check_metrics(task, baseline, wt, run_dir))
    # Отрисовка — последней и сама по себе: её ошибка не должна отменять сравнение рейтинга с main.
    if needs_render(wt, rows, pipeline):
        steps.append(Step("Отрисовка страниц", None, "пропущено: предыдущая проверка не пройдена") if broken
                     else run_command("Отрисовка страниц", [str(py), "-I", "-m", "rating_f1.webcheck"], wt,
                                      TIMEOUT_RENDER_MIN, run_dir / "webcheck.log"))
    result = {"ok": all(s.ok is not False for s in steps), "pipeline": pipeline, "files": rows,
              "steps": [asdict(s) for s in steps]}
    (run_dir / "gates.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    (run_dir / "gates.md").write_text(to_markdown(result), encoding="utf-8")
    return result


def to_markdown(result: dict) -> str:
    mark = {True: "✔", False: "✘", None: "—"}
    lines = ["## Ворота: " + ("пройдены" if result["ok"] else "НЕ пройдены"), "",
             "| | Проверка | Итог | Время |", "|---|---|---|---|"]
    for s in result["steps"]:
        first = (s["detail"].splitlines() or [""])[0][:160]
        lines.append(f"| {mark[s['ok']]} | {s['name']} | {first} | {s['seconds']:.0f} с |")
    failed = [s for s in result["steps"] if s["ok"] is False and "\n" in s["detail"]]
    for s in failed:
        lines += ["", f"### {s['name']}", "```", s["detail"], "```"]
    return "\n".join(lines) + "\n"
