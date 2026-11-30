"""Оркестрация: исполнитель (Claude Code CLI + DeepSeek) в отдельной рабочей копии и ворота.

Оркестратор (Claude Opus в приложении Claude) пишет задачу в .orchestra/tasks/<ID>.md, запускает
исполнителя и проверяет результат. Исполнитель — Claude Code CLI без диалога (-p) на модели
DeepSeek V4.1 Flash 1017 через AITUNNEL (aitunnel.ru): Anthropic-совместимый адрес, оплата в рублях.
Каждая задача — своя рабочая копия (git worktree) .orchestra/worktrees/<ID> на ветке task/<ID>:
main исполнитель не трогает. Ветка задачи начинается от base из файла задачи (по умолчанию main):
так серия задач строится друг на друге в своей ветке, а в main попадает одним решением владельца.
Рейтинг ворота сравнивают с baseline (по умолчанию — с той же основой).

Запуск из корня репозитория основным окружением (.venv/Scripts/python.exe -I tools/orchestra/orchestra.py …):
    doctor [--ping]                — окружение, CLI, ключ, расход; --ping — один короткий запрос
    new ID "Название"              — задача из шаблона в .orchestra/tasks/ID.md
    prepare ID                     — рабочая копия задачи без запуска исполнителя
    run ID [--model pro] [--followup замечания.md] [--no-gates]
    gates ID                       — только ворота (например, после правки оркестратора)
    baseline [--ref main]          — данные сайта main для сравнения (обычно строятся сами)
    status                         — задачи, запуски и расходы
    commit ID [-m "текст"]         — коммит в ветку задачи
    merge ID --yes                 — squash-слияние ветки задачи в main (только с согласия владельца)
    clean ID [--drop-branch]       — убрать рабочую копию (и ветку)

Ключ AITUNNEL (sk-aitunnel-…) владелец хранит в пользовательской переменной окружения
DEEPSEEK_API_KEY; её читаем и из реестра Windows, поэтому перезапуск приложения не нужен. Ключ
передаётся только процессу исполнителя и запросу баланса и нигде не выводится.
"""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import yaml  # noqa: E402 — pyyaml, зависимость проекта

import gates  # noqa: E402

REPO = HERE.parents[1]
WORK = REPO / ".orchestra"
TASKS, RUNS, TREES, BASELINES = WORK / "tasks", WORK / "runs", WORK / "worktrees", WORK / "baselines"
VENV = WORK / "venv"            # окружение исполнителя: одно, направляется на копию текущей задачи
HOME = WORK / "claude-home"     # CLAUDE_CONFIG_DIR исполнителя: свои настройки, сессии и память
LOCK = WORK / "lock.json"
PINGS = WORK / "pings.jsonl"

# Провайдер — AITUNNEL: Anthropic-совместимый адрес для Claude Code (aitunnel.ru/docs/claude-code;
# CLI сам добавляет /v1/messages) и баланс счёта в рублях.
BASE_URL = "https://api.aitunnel.ru"
BALANCE_URL = "https://api.aitunnel.ru/v1/aitunnel/balance"
KEY_ENV = "DEEPSEEK_API_KEY"   # имя исторически от DeepSeek; в нём ключ AITUNNEL
# Модели и цены AITUNNEL, ₽ за 1М токенов: (ввод из кэша, ввод мимо кэша, вывод). Каталог
# api.aitunnel.ru/public/aitunnel/models/chat на 2026-11-29: у снимка Flash 1017 ввод 30 ₽, вывод
# 120 ₽ и скидка на кэш 98%; у V4 Pro — 178 ₽, 301,38 ₽ и 77,5%. Снимок 1017 закреплён: модель
# под тем же именем не поменяется. «small» — для служебных вызовов CLI и субагентов.
PROFILES = {
    "flash": {"model": "deepseek-v4.1-flash-1017", "small": "deepseek-v4.1-flash-1017", "price": (0.6, 30.0, 120.0)},
    "pro": {"model": "deepseek-v4-pro", "small": "deepseek-v4.1-flash-1017", "price": (40.0, 178.0, 301.38)},
}
# Оценка по токенам ниже настоящего списания: в первом запуске (2026-11-29) AITUNNEL списал 0,77 ₽
# при оценке 0,38 ₽. Остановка по бюджету идёт по оценке с этим запасом, итог запуска — по разнице
# баланса. Уточнять по run.json: cost_rub / cost_rub_estimate.
ESTIMATE_FACTOR = 2.0
# Бюджет владельца задан в долларах; AITUNNEL берёт рубли. Курс ЦБ на 28.11.2026.
USD_RUB = 82.27
MONTH_BUDGET_RUB = 20 * USD_RUB   # $20 в месяц
TASK_BUDGET_RUB = 2 * USD_RUB     # $2 на задачу (все её запуски), если в файле задачи не задано иное
TIMEOUT_MIN = 45
MAX_TURNS = 150           # страховка от зацикливания; главные пределы — бюджет и время
WORKER_TOOLS = "Bash,Edit,Read,Write,Glob,Grep"
# Переменные, которые приложение Claude передаёт своей оболочке. Исполнитель их не наследует:
# иначе вложенный Claude Code пошёл бы через шлюз приложения, а не в DeepSeek.
SCRUB_PREFIXES = ("CLAUDE", "ANTHROPIC", "MCP_", "OTEL_")
SCRUB_NAMES = {"BAGGAGE", "SENTRY-TRACE", "USE_LOCAL_OAUTH", "USE_STAGING_OAUTH", "AI_AGENT",
               "BUN_ENABLE_CRASH_REPORTING", "DISABLE_MICROCOMPACT", "API_TIMEOUT_MS", "DISABLE_AUTOUPDATER",
               "VIRTUAL_ENV", "PYTHONPATH", "PYTHONHOME"}
ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]*")


def say(*parts) -> None:
    print(*parts, flush=True)


def git(*args: str, cwd: Path = REPO, check: bool = True) -> str:
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if check and r.returncode != 0:
        raise SystemExit(f"git {' '.join(args)}: {(r.stderr or r.stdout).strip()}")
    return r.stdout.strip()


def stamp(t: dt.datetime | None = None) -> str:
    return (t or dt.datetime.now().astimezone()).isoformat(timespec="seconds")


def rub(x: float) -> str:
    return f"{x:.2f} ₽ (≈ ${x / USD_RUB:.2f})"


def cost(usage: dict, unit: tuple) -> float:
    """Стоимость, ₽: из ответа AITUNNEL (cost_rub), а если его нет — по токенам и ценам каталога
    (ввод из кэша почти бесплатный, запись в кэш стоит как обычный ввод)."""
    if isinstance(usage.get("cost_rub"), (int, float)):
        return float(usage["cost_rub"])
    hit, miss, out = unit
    cached = usage.get("cache_read_input_tokens") or 0
    fresh = (usage.get("input_tokens") or 0) + (usage.get("cache_creation_input_tokens") or 0)
    return (cached * hit + fresh * miss + (usage.get("output_tokens") or 0) * out) / 1e6


def balance(key: str) -> float | None:
    """Баланс счёта AITUNNEL, ₽; не удалось узнать — None. Разница до и после запуска — точный расход."""
    request = urllib.request.Request(BALANCE_URL, headers={"Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(request, timeout=20) as r:
            return float(json.load(r)["balance"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def api_key() -> str | None:
    """Ключ DeepSeek: из окружения или из пользовательских переменных Windows. Никогда не выводить."""
    key = os.environ.get(KEY_ENV, "").strip()
    if key or sys.platform != "win32":
        return key or None
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as reg:
            value, _ = winreg.QueryValueEx(reg, KEY_ENV)
    except OSError:
        return None
    return str(value).strip() or None


def claude_cli() -> Path:
    """Claude Code CLI: из PATH, иначе — самая свежая копия, которую ставит приложение Claude
    (папка с номером версии меняется при обновлении, поэтому ищем при каждом запуске)."""
    found = shutil.which("claude")
    if found:
        return Path(found)
    exes = list((Path(os.environ.get("LOCALAPPDATA", "")) / "Claude-Data").glob("*/claude-code/*/*/claude.exe"))
    if not exes:
        raise SystemExit("Не найден Claude Code CLI: поставьте его или откройте приложение Claude")
    version = lambda p: tuple(int(x) for x in p.parts[-3].split(".") if x.isdigit())
    return max(exes, key=lambda p: (version(p), p.stat().st_mtime))


def worker_env(profile: dict, key: str, tree: Path | None = None) -> dict:
    env = {k: v for k, v in os.environ.items()
           if not k.upper().startswith(SCRUB_PREFIXES) and k.upper() not in SCRUB_NAMES}
    env.update({
        "ANTHROPIC_BASE_URL": BASE_URL,
        "ANTHROPIC_AUTH_TOKEN": key,
        # Пустая строка, а не отсутствие — так велит AITUNNEL: CLI не возьмёт других учётных данных.
        "ANTHROPIC_API_KEY": "",
        "ANTHROPIC_MODEL": profile["model"],
        # Все слоты моделей — явно: иначе служебные вызовы CLI ушли бы к моделям Claude по их ценам.
        "ANTHROPIC_DEFAULT_FABLE_MODEL": profile["model"],
        "ANTHROPIC_DEFAULT_OPUS_MODEL": profile["model"],
        "ANTHROPIC_DEFAULT_SONNET_MODEL": profile["model"],
        "ANTHROPIC_DEFAULT_HAIKU_MODEL": profile["small"],
        "CLAUDE_CODE_SUBAGENT_MODEL": profile["small"],
        "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "786432",  # контекст модели 1M; CLI её не знает и считал бы меньше
        "CLAUDE_CONFIG_DIR": str(HOME),
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "DISABLE_AUTOUPDATER": "1",
        "API_TIMEOUT_MS": "600000",
    })
    if tree is not None:
        env["PATH"] = str(tree / ".venv" / "Scripts") + os.pathsep + env.get("PATH", "")
    return env


# --- окружение исполнителя -------------------------------------------------------------------

def base_python() -> Path:
    cfg = (REPO / ".venv" / "pyvenv.cfg").read_text(encoding="utf-8")
    home = next(line.split("=", 1)[1].strip() for line in cfg.splitlines() if line.split("=")[0].strip() == "home")
    return Path(home) / "python.exe"


def ensure_venv() -> None:
    """Окружение исполнителя — отдельное: основное .venv смотрит на src основной копии (editable),
    и тесты в рабочей копии молча проверяли бы код main."""
    py = VENV / "Scripts" / "python.exe"
    if py.exists():
        return
    say("Создаю окружение исполнителя:", VENV)
    subprocess.run([str(base_python()), "-m", "venv", str(VENV)], check=True)
    # constraints.txt — в UTF-8 с русскими комментариями, а pip на Windows читает его в кодировке системы.
    subprocess.run([str(py), "-m", "pip", "install", "-q", "--disable-pip-version-check", "-c", "constraints.txt",
                    "-e", ".[dev]"], cwd=REPO, check=True, env={**os.environ, "PYTHONUTF8": "1"})


def point_venv(tree: Path) -> None:
    """Направить editable-установку rating_f1 окружения исполнителя на src этой копии."""
    pth = list((VENV / "Lib" / "site-packages").glob("__editable__.rating_f1-*.pth"))
    if len(pth) != 1:
        raise SystemExit("В окружении исполнителя нет editable-установки rating_f1: удалите .orchestra/venv и повторите")
    pth[0].write_text(str(tree / "src") + "\n", encoding="utf-8")


def _alive(pid) -> bool:
    if not pid:
        return False
    r = subprocess.run(["tasklist", "/FI", f"PID eq {int(pid)}", "/NH"], capture_output=True, text=True,
                       errors="replace")
    return str(int(pid)) in r.stdout


@contextlib.contextmanager
def locked(label: str):
    """Одна операция с окружением исполнителя за раз: оно одно и смотрит на одну копию."""
    WORK.mkdir(parents=True, exist_ok=True)
    if LOCK.exists():
        info = json.loads(LOCK.read_text(encoding="utf-8"))
        if _alive(info.get("pid")):
            raise SystemExit(f"Занято: {info.get('label')} (pid {info.get('pid')}, с {info.get('since')})")
    LOCK.write_text(json.dumps({"label": label, "pid": os.getpid(), "since": stamp()}, ensure_ascii=False),
                    encoding="utf-8")
    try:
        yield
    finally:
        LOCK.unlink(missing_ok=True)


# --- задачи и рабочие копии --------------------------------------------------------------------

def check_id(task_id: str) -> str:
    if not ID_RE.fullmatch(task_id):
        raise SystemExit(f"Неверный номер задачи: {task_id!r} (латиница, цифры, - и _)")
    return task_id


def load_task(task_id: str) -> dict:
    path = TASKS / f"{check_id(task_id)}.md"
    if not path.exists():
        raise SystemExit(f"Нет задачи {path}")
    text = path.read_text(encoding="utf-8")
    meta, body = {}, text
    if text.startswith("---"):
        _, head, body = text.split("---", 2)
        meta = yaml.safe_load(head) or {}
    task = {"id": task_id, "title": "", "allowed": [], "pipeline": False, "expect_rating_change": False,
            "tests_modify": False, "budget_rub": TASK_BUDGET_RUB, "timeout_min": TIMEOUT_MIN, "max_turns": MAX_TURNS,
            "base": "main", "baseline": None}
    task.update({k: v for k, v in meta.items() if v is not None})
    task["body"] = body.strip()
    return task


def tree_of(task_id: str) -> Path:
    return TREES / task_id


def _is_link(path: Path) -> bool:
    try:
        return bool(os.lstat(path).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    except FileNotFoundError:
        return False


def prepare_tree(tree: Path) -> None:
    """Ссылка .venv на окружение исполнителя и копия данных main: тесты и пайплайн в копии работают
    на тех же данных, что в main, а пишут в свою папку."""
    link = tree / ".venv"
    if not link.exists():
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(VENV)], check=True, capture_output=True)
    for name in ("raw", "processed"):
        src, dst = REPO / "data" / name, tree / "data" / name
        if src.exists() and not dst.exists():
            shutil.copytree(src, dst)
    db = REPO / "data" / "f1.duckdb"
    if db.exists() and not (tree / "data" / "f1.duckdb").exists():
        shutil.copy2(db, tree / "data" / "f1.duckdb")
    if (REPO / "web" / "data").exists() and not (tree / "web" / "data").exists():
        shutil.copytree(REPO / "web" / "data", tree / "web" / "data")


def ensure_tree(task_id: str, base: str = "main") -> Path:
    tree = tree_of(task_id)
    if not tree.exists():
        TREES.mkdir(parents=True, exist_ok=True)
        branch = f"task/{task_id}"
        if git("branch", "--list", branch):
            git("worktree", "add", str(tree), branch)
        else:
            git("worktree", "add", "-b", branch, str(tree), base)
        say("Рабочая копия:", tree, "— ветка", branch)
    prepare_tree(tree)
    return tree


def remove_tree(tree: Path) -> None:
    """Убрать рабочую копию. Ссылку .venv — первой и только саму ссылку: удаление «вглубь» стёрло бы
    окружение исполнителя."""
    link = tree / ".venv"
    if _is_link(link):
        os.rmdir(link)
    elif link.exists():
        raise SystemExit(f"{link} — не ссылка, а папка; разберитесь вручную")
    git("worktree", "remove", "--force", str(tree))
    git("worktree", "prune")
    if (VENV / "Scripts" / "python.exe").exists():
        point_venv(REPO)  # окружение не должно смотреть в удалённую папку; запуск задачи направит его снова


def base_of(task: dict) -> str:
    """Общий предок ветки задачи и её основы (base): от него считается дифф задачи."""
    return git("merge-base", task.get("base") or "main", f"task/{task['id']}")


def data_fingerprint() -> str:
    """Отпечаток входных таблиц пайплайна: база для сравнения пересчитывается, когда они меняются."""
    from rating_f1.tables import BASE_TABLES  # основное окружение: код main
    h = hashlib.sha1()
    for name in BASE_TABLES:
        path = REPO / "data" / "processed" / f"{name}.parquet"
        h.update(name.encode())
        h.update(path.read_bytes() if path.exists() else b"-")
    return h.hexdigest()[:10]


def ensure_baseline(sha: str) -> Path:
    """Данные сайта main (коммит sha), посчитанные без сети на текущих данных, — с ними ворота
    сравнивают копию задачи. Строятся один раз на пару (коммит, данные)."""
    out = BASELINES / f"{sha[:10]}-{data_fingerprint()}"
    if (out / "web-data" / "meta.json").exists():
        return out
    tree = TREES / f"_base-{sha[:10]}"
    if tree.exists():
        remove_tree(tree)
    TREES.mkdir(parents=True, exist_ok=True)
    git("worktree", "add", "--detach", str(tree), sha)
    try:
        prepare_tree(tree)
        point_venv(tree)
        out.mkdir(parents=True, exist_ok=True)
        say(f"База для сравнения: пересчёт main {sha[:10]} без сети…")
        step = gates.run_command("Пайплайн main", [str(tree / ".venv" / "Scripts" / "python.exe"), *gates.PIPELINE],
                                 tree, gates.TIMEOUT_PIPELINE_MIN, out / "pipeline.log")
        if not step.ok:
            raise SystemExit(f"Пересчёт main не удался, см. {out / 'pipeline.log'}")
        shutil.copytree(tree / "web" / "data", out / "web-data")
        say(f"База готова за {step.seconds:.0f} с:", out)
    finally:
        remove_tree(tree)
    return out


# --- запуски и расходы ---------------------------------------------------------------------------

def runs_of(task_id: str) -> list[Path]:
    folder = RUNS / task_id
    if not folder.exists():
        return []
    return sorted((p for p in folder.iterdir() if p.is_dir() and p.name.isdigit()), key=lambda p: int(p.name))


def new_run_dir(task_id: str) -> Path:
    runs = runs_of(task_id)
    path = RUNS / task_id / str(int(runs[-1].name) + 1 if runs else 1)
    path.mkdir(parents=True)
    return path


def _rub(record: dict) -> float:
    return record.get("cost_rub") or (record.get("cost_usd") or 0.0) * USD_RUB


def spent(run_dirs) -> float:
    """Расход запусков, ₽."""
    files = [d / "run.json" for d in run_dirs]
    return sum(_rub(json.loads(f.read_text(encoding="utf-8"))) for f in files if f.exists())


def month_spent() -> float:
    """Расход за текущий месяц, ₽: запуски исполнителя и проверки связи."""
    month = dt.date.today().strftime("%Y-%m")
    records = [json.loads(f.read_text(encoding="utf-8")) for f in RUNS.glob("*/*/run.json")] if RUNS.exists() else []
    if PINGS.exists():
        records += [json.loads(line) for line in PINGS.read_text(encoding="utf-8").splitlines() if line.strip()]
    return sum(_rub(r) for r in records if str(r.get("started", "")).startswith(month))


def main_state() -> tuple[str, str]:
    return git("rev-parse", "HEAD"), git("status", "--porcelain")


def redact(folder: Path, key: str) -> None:
    """Ключ не должен попасть в логи; если попал — заменить."""
    needle = key.encode()
    for f in folder.iterdir():
        if f.is_file():
            data = f.read_bytes()
            if needle in data:
                f.write_bytes(data.replace(needle, b"***"))


# --- исполнитель ---------------------------------------------------------------------------------

def system_prompt(tree: Path, run_dir: Path) -> Path:
    """Роль исполнителя и правила проекта (AGENTS.md копии; пока его нет в main — из основной копии)."""
    rules = tree / "AGENTS.md" if (tree / "AGENTS.md").exists() else REPO / "AGENTS.md"
    path = run_dir / "system_prompt.md"
    path.write_text((HERE / "worker_prompt.md").read_text(encoding="utf-8") + "\n\n# AGENTS.md\n\n"
                    + rules.read_text(encoding="utf-8"), encoding="utf-8")
    return path


def task_prompt(task: dict, followup: str | None) -> str:
    if followup:
        return ("Замечания оркестратора к твоей работе над задачей. Исправь их в той же рабочей копии и пришли "
                "новый отчёт в том же формате.\n\n" + followup.strip())
    allowed = task.get("allowed") or []
    lines = [f"# Задача {task['id']}: {task.get('title') or ''}".rstrip(), "",
             "- Можно менять: " + (", ".join(f"`{p}`" for p in allowed) if allowed
                                  else "любые файлы, кроме защищённых: " + ", ".join(gates.PROTECTED)),
             "- Новые тесты в `tests/` добавлять можно; существующие тесты: "
             + ("можно менять" if task.get("tests_modify") else "не менять"),
             "- Рейтинг (баллы и места): " + ("может измениться" if task.get("expect_rating_change")
                                             else "меняться не должен"),
             "", task["body"]]
    return "\n".join(lines)


def run_worker(task: dict, tree: Path, run_dir: Path, profile_name: str, key: str, prompt: str,
               resume: str | None, budget: float | None) -> dict:
    """Запуск исполнителя: поток событий пишется в worker.jsonl, расход считается по ходу работы,
    исполнитель останавливается по времени и по бюджету."""
    profile = PROFILES[profile_name]
    HOME.mkdir(parents=True, exist_ok=True)
    cmd = [str(claude_cli()), "-p", "--output-format", "stream-json", "--verbose",
           "--max-turns", str(int(task["max_turns"])),
           "--permission-mode", "acceptEdits", "--permission-prompts", "none",
           "--tools", WORKER_TOOLS, "--setting-sources", "user",
           "--settings", str(HERE / "worker_settings.json"),
           "--append-system-prompt-file", str(system_prompt(tree, run_dir))]
    if resume:
        cmd += ["--resume", resume]
    (run_dir / "prompt.md").write_text(prompt, encoding="utf-8")
    state = {"stop": None, "session_id": resume, "model": None, "result": None, "subtype": None, "usage": None}
    per_message: dict = {}
    started = dt.datetime.now().astimezone()
    balance_before = balance(key)
    with open(run_dir / "worker.jsonl", "wb") as log, open(run_dir / "worker.stderr.txt", "wb") as err:
        proc = subprocess.Popen(cmd, cwd=tree, env=worker_env(profile, key, tree), stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=err)

        def stop(reason: str) -> None:
            if not state["stop"]:
                state["stop"] = reason
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)

        timer = threading.Timer(60 * float(task["timeout_min"]), stop, args=(f"время вышло ({task['timeout_min']} мин)",))
        timer.daemon = True
        timer.start()
        try:
            try:
                proc.stdin.write(prompt.encode("utf-8"))
                proc.stdin.close()
            except OSError:
                pass  # процесс уже упал — причина будет в worker.stderr.txt
            for raw in proc.stdout:
                log.write(raw)
                try:
                    event = json.loads(raw)
                except ValueError:
                    continue
                kind = event.get("type")
                if kind == "system" and event.get("subtype") == "init":
                    state["session_id"] = event.get("session_id") or state["session_id"]
                    state["model"] = event.get("model")
                elif kind == "assistant":
                    msg = event.get("message") or {}
                    # Одно сообщение может прийти несколькими событиями с одинаковым usage — считаем по id.
                    per_message[msg.get("id") or len(per_message)] = cost(msg.get("usage") or {}, profile["price"])
                    if budget is not None and ESTIMATE_FACTOR * sum(per_message.values()) > budget:
                        stop(f"исчерпан бюджет {rub(budget)}")
                elif kind == "result":
                    state.update(result=event.get("result"), subtype=event.get("subtype"), usage=event.get("usage"),
                                 is_error=bool(event.get("is_error")),
                                 session_id=event.get("session_id") or state["session_id"])
            proc.wait()
        finally:
            timer.cancel()
    estimate = sum(per_message.values())
    if state["usage"]:
        estimate = max(estimate, cost(state["usage"], profile["price"]))
    balance_after = balance(key)
    exact = (balance_before - balance_after if balance_before is not None and balance_after is not None
             else None)  # точно, если в это время ключом больше никто не пользовался
    run = {"task": task["id"], "profile": profile_name, "model": state["model"], "session_id": state["session_id"],
           "started": stamp(started), "seconds": round(time.time() - started.timestamp()),
           "exit_code": proc.returncode, "stop": state["stop"], "subtype": state["subtype"],
           "is_error": state.get("is_error", proc.returncode != 0), "turns": len(per_message),
           "usage": state["usage"],
           "cost_rub": round(exact if exact is not None and exact >= 0 else ESTIMATE_FACTOR * estimate, 4),
           "cost_rub_estimate": round(estimate, 4), "balance_rub": balance_after}
    (run_dir / "report.md").write_text(state["result"] or "(исполнитель не прислал отчёт)", encoding="utf-8")
    (run_dir / "run.json").write_text(json.dumps(run, ensure_ascii=False, indent=2), encoding="utf-8")
    redact(run_dir, key)
    return run


def run_gates(task: dict, tree: Path, run_dir: Path, key: str | None) -> dict:
    base = base_of(task)
    rows = gates.changed_files(tree, base)
    baseline = None
    if gates.needs_pipeline(task, rows):
        # Рейтинг сравнивается с baseline (например, с main, когда серия задач идёт в своей ветке).
        ref = task.get("baseline")
        baseline = ensure_baseline(git("rev-parse", ref) if ref else base) / "web-data"
        point_venv(tree)  # база направляла окружение на свою копию
    say("Ворота…")
    return gates.run_all(task, tree, base, run_dir, tree / ".venv" / "Scripts" / "python.exe", baseline, key)


def write_summary(task: dict, run_dir: Path, run: dict, gate: dict | None) -> Path:
    total = spent(runs_of(task["id"]))
    lines = [f"# {task['id']} — запуск {run_dir.name}: {task.get('title') or ''}", "",
             f"Исполнитель: {run.get('model') or '?'} ({run['profile']}), {run['seconds'] // 60} мин, "
             f"шагов {run['turns']}, {rub(run['cost_rub'])}"
             + (f"; остановлен: {run['stop']}" if run.get("stop") else "")
             + ("; **завершился с ошибкой** (см. отчёт и worker.stderr.txt)" if run.get("is_error") else ""),
             f"Задача целиком: {rub(total)} из {rub(float(task['budget_rub']))}; "
             f"месяц: {rub(month_spent())} из {rub(MONTH_BUDGET_RUB)}"
             + (f"; баланс AITUNNEL: {run['balance_rub']:.2f} ₽" if run.get("balance_rub") is not None else "")]
    if run.get("main_changed"):
        lines += ["", "**ВНИМАНИЕ: main изменился, пока работал исполнитель, — проверить, что и кем.**"]
    lines += ["", "## Отчёт исполнителя", "", (run_dir / "report.md").read_text(encoding="utf-8").strip()]
    if gate:
        lines += ["", (run_dir / "gates.md").read_text(encoding="utf-8").strip()]
        if (run_dir / "metrics.md").exists():
            lines += ["", "Сравнение метрик с main — metrics.md."]
    lines += ["", f"Файлы запуска: {run_dir}"]
    path = run_dir / "summary.md"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


# --- команды -------------------------------------------------------------------------------------

def ping(key: str, profile_name: str) -> None:
    """Один короткий запрос к модели исполнителя через тот же Claude Code CLI, без инструментов."""
    profile = PROFILES[profile_name]
    folder = WORK / "ping"
    folder.mkdir(parents=True, exist_ok=True)
    HOME.mkdir(parents=True, exist_ok=True)
    cmd = [str(claude_cli()), "-p", "--output-format", "json", "--tools", "", "--setting-sources", "user",
           "--no-session-persistence", "--permission-prompts", "none"]
    env = {**worker_env(profile, key), "CLAUDE_CODE_MAX_RETRIES": "1"}  # неверный ключ — ответ за секунды
    started = time.time()
    r = subprocess.run(cmd, cwd=folder, env=env, input="Ответь одним словом: готов".encode("utf-8"),
                       capture_output=True, timeout=300)
    out = r.stdout.decode("utf-8", errors="replace").replace(key, "***")
    err = r.stderr.decode("utf-8", errors="replace").replace(key, "***")
    try:
        data = json.loads(out)
    except ValueError:
        raise SystemExit(f"Нет ответа в JSON (код {r.returncode}):\n{out[-1500:]}\n{err[-1500:]}")
    usage = data.get("usage") or {}
    spent_now = cost(usage, profile["price"])
    with open(PINGS, "a", encoding="utf-8") as f:
        f.write(json.dumps({"started": stamp(), "cost_rub": round(spent_now, 6)}) + "\n")
    say("Ответ:", (data.get("result") or "").strip()[:300], "(ошибка)" if data.get("is_error") else "")
    say("Модели:", ", ".join((data.get("modelUsage") or {}).keys()) or "?")
    say("Токены:", {k: usage.get(k) for k in ("input_tokens", "cache_read_input_tokens", "output_tokens")})
    say(f"Стоимость: {spent_now:.4f} ₽, {time.time() - started:.0f} с")


def cmd_doctor(args) -> None:
    say("Репозиторий:", REPO)
    say("git:", git("--version"))
    try:
        cli = claude_cli()
        r = subprocess.run([str(cli), "--version"], capture_output=True, text=True, errors="replace",
                           env=worker_env(PROFILES["flash"], "-"))
        say("Claude Code CLI:", (r.stdout or r.stderr).strip(), "—", cli)
    except SystemExit as e:
        say("Claude Code CLI: нет —", e)
    py = VENV / "Scripts" / "python.exe"
    if py.exists():
        r = subprocess.run([str(py), "-I", "-c", "import sys, numpy, pandas, scipy, duckdb, pyarrow, pytest, yaml, "
                            "rating_f1; print(sys.version.split()[0], rating_f1.__file__)"],
                           capture_output=True, text=True, errors="replace")
        say("Окружение исполнителя:", r.stdout.strip() if r.returncode == 0 else "сломано — " + r.stderr.strip()[-300:])
    else:
        say("Окружение исполнителя: нет (создастся при первом запуске)")
    key = api_key()
    say(f"Ключ {KEY_ENV}:", ("задан, формат AITUNNEL" if key.startswith("sk-aitunnel-") else "задан, формат не AITUNNEL")
        if key else "не задан")
    if key:
        money = balance(key)
        say("Баланс AITUNNEL:", f"{money:.2f} ₽" if money is not None else "не удалось узнать")
    trees = sorted(p.name for p in TREES.iterdir() if p.is_dir()) if TREES.exists() else []
    say("Рабочие копии:", ", ".join(trees) or "нет")
    say(f"Расход за месяц: {rub(month_spent())} из {rub(MONTH_BUDGET_RUB)}")
    if args.ping:
        if not key:
            raise SystemExit("Проверка связи невозможна: ключа нет")
        ping(key, args.model)


def cmd_new(args) -> None:
    path = TASKS / f"{check_id(args.id)}.md"
    if path.exists():
        raise SystemExit(f"Задача уже есть: {path}")
    TASKS.mkdir(parents=True, exist_ok=True)
    text = (HERE / "task_template.md").read_text(encoding="utf-8")
    path.write_text(text.replace("{id}", args.id).replace("{title}", json.dumps(args.title, ensure_ascii=False)),
                    encoding="utf-8")
    say(path)


def cmd_run(args) -> None:
    task = load_task(args.id)
    key = api_key()
    if not key:
        raise SystemExit(f"Нет ключа {KEY_ENV}")
    month = month_spent()
    left = float(task["budget_rub"]) - spent(runs_of(task["id"]))
    if not args.force and month >= MONTH_BUDGET_RUB:
        raise SystemExit(f"Месячный бюджет исчерпан: {rub(month)} из {rub(MONTH_BUDGET_RUB)}")
    if not args.force and left <= 0:
        raise SystemExit(f"Бюджет задачи исчерпан: {rub(float(task['budget_rub']))}")
    budget = None if args.force else min(left, MONTH_BUDGET_RUB - month)
    resume, prompt = None, task_prompt(task, None)
    if args.followup:
        previous = [d for d in runs_of(task["id"]) if (d / "run.json").exists()]
        if not previous:
            raise SystemExit("Нет прошлого запуска, к которому дать замечания")
        resume = json.loads((previous[-1] / "run.json").read_text(encoding="utf-8")).get("session_id")
        prompt = task_prompt(task, Path(args.followup).read_text(encoding="utf-8"))
    with locked(f"run {task['id']}"):
        ensure_venv()
        tree = ensure_tree(task["id"], task["base"])
        point_venv(tree)
        run_dir = new_run_dir(task["id"])
        before = main_state()
        say(f"Исполнитель работает над {task['id']}, запуск {run_dir.name}"
            + (f", бюджет {rub(budget)}" if budget is not None else "") + "…")
        run = run_worker(task, tree, run_dir, args.model, key, prompt, resume, budget)
        run["main_changed"] = main_state() != before
        (run_dir / "run.json").write_text(json.dumps(run, ensure_ascii=False, indent=2), encoding="utf-8")
        gate = None if args.no_gates else run_gates(task, tree, run_dir, key)
    say(write_summary(task, run_dir, run, gate).read_text(encoding="utf-8"))


def cmd_prepare(args) -> None:
    task = load_task(args.id)
    with locked(f"prepare {task['id']}"):
        ensure_venv()
        tree = ensure_tree(task["id"], task["base"])
        point_venv(tree)
    say("Рабочая копия готова:", tree)


def cmd_gates(args) -> None:
    task = load_task(args.id)
    tree = tree_of(task["id"])
    if not tree.exists():
        raise SystemExit(f"Нет рабочей копии {tree}")
    with locked(f"gates {task['id']}"):
        ensure_venv()
        prepare_tree(tree)
        point_venv(tree)
        run_dir = RUNS / task["id"] / f"gates-{dt.datetime.now():%Y%m%d-%H%M%S}"
        run_dir.mkdir(parents=True)
        run_gates(task, tree, run_dir, api_key())
    say((run_dir / "gates.md").read_text(encoding="utf-8"))
    if (run_dir / "metrics.md").exists():
        say((run_dir / "metrics.md").read_text(encoding="utf-8"))
    say("Файлы:", run_dir)


def cmd_baseline(args) -> None:
    sha = git("rev-parse", args.ref)
    with locked("baseline"):
        ensure_venv()
        say("База:", ensure_baseline(sha))


def cmd_status(args) -> None:
    lines = []
    for path in sorted(TASKS.glob("*.md")) if TASKS.exists() else []:
        task = load_task(path.stem)
        runs = runs_of(path.stem)
        gate = "—"
        if runs and (runs[-1] / "gates.json").exists():
            gate = "пройдены" if json.loads((runs[-1] / "gates.json").read_text(encoding="utf-8"))["ok"] else "НЕ пройдены"
        lines.append(f"{path.stem}: {task.get('title') or ''} | запусков {len(runs)}, {rub(spent(runs))} "
                     f"| ворота: {gate} | рабочая копия: {'есть' if tree_of(path.stem).exists() else 'нет'}")
    say("\n".join(lines) or "Задач нет")
    say(f"Расход за месяц: {rub(month_spent())} из {rub(MONTH_BUDGET_RUB)}")


def cmd_commit(args) -> None:
    task = load_task(args.id)
    tree = tree_of(task["id"])
    git("add", "-A", cwd=tree)
    git("commit", "-q", "-m", args.message or task.get("title") or task["id"], cwd=tree)
    say(git("log", "-1", "--stat", "--format=%h %s", cwd=tree))


def cmd_merge(args) -> None:
    if not args.yes:
        raise SystemExit("Слияние в main — только с согласия владельца: добавьте --yes")
    task = load_task(args.id)
    if git("rev-parse", "--abbrev-ref", "HEAD") != "main":
        raise SystemExit("Основная копия не на ветке main")
    if git("status", "--porcelain"):
        raise SystemExit("В main есть незакоммиченные изменения — сначала разберитесь с ними")
    branch = f"task/{task['id']}"
    message = git("log", "-1", "--format=%B", branch)
    git("merge", "--squash", branch)
    git("commit", "-q", "-m", message)
    say(git("log", "-1", "--stat", "--format=%h %s"))


def cmd_clean(args) -> None:
    tree = tree_of(check_id(args.id))
    with locked(f"clean {args.id}"):
        if tree.exists():
            remove_tree(tree)
            say("Рабочая копия удалена:", tree)
        if args.drop_branch:
            git("branch", "-D", f"task/{args.id}")
            say("Ветка удалена:", f"task/{args.id}")


def main(argv=None) -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Оркестрация: исполнитель DeepSeek в рабочей копии и ворота")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor", help="окружение, CLI, ключ и расход")
    p.add_argument("--ping", action="store_true", help="один короткий запрос к DeepSeek")
    p.add_argument("--model", choices=sorted(PROFILES), default="flash")
    p.set_defaults(fn=cmd_doctor)
    p = sub.add_parser("new", help="задача из шаблона")
    p.add_argument("id")
    p.add_argument("title")
    p.set_defaults(fn=cmd_new)
    p = sub.add_parser("run", help="запустить исполнителя и ворота")
    p.add_argument("id")
    p.add_argument("--model", choices=sorted(PROFILES), default="flash")
    p.add_argument("--followup", help="файл с замечаниями: продолжить прошлую сессию исполнителя")
    p.add_argument("--no-gates", action="store_true")
    p.add_argument("--force", action="store_true", help="не останавливаться по бюджету")
    p.set_defaults(fn=cmd_run)
    p = sub.add_parser("prepare", help="рабочая копия задачи без запуска исполнителя")
    p.add_argument("id")
    p.set_defaults(fn=cmd_prepare)
    p = sub.add_parser("gates", help="только ворота")
    p.add_argument("id")
    p.set_defaults(fn=cmd_gates)
    p = sub.add_parser("baseline", help="данные сайта main для сравнения")
    p.add_argument("--ref", default="main")
    p.set_defaults(fn=cmd_baseline)
    p = sub.add_parser("status", help="задачи и расходы")
    p.set_defaults(fn=cmd_status)
    p = sub.add_parser("commit", help="коммит в ветку задачи")
    p.add_argument("id")
    p.add_argument("-m", "--message")
    p.set_defaults(fn=cmd_commit)
    p = sub.add_parser("merge", help="squash-слияние ветки задачи в main")
    p.add_argument("id")
    p.add_argument("--yes", action="store_true")
    p.set_defaults(fn=cmd_merge)
    p = sub.add_parser("clean", help="убрать рабочую копию")
    p.add_argument("id")
    p.add_argument("--drop-branch", action="store_true")
    p.set_defaults(fn=cmd_clean)
    args = parser.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
