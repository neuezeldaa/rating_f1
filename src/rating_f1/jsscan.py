"""Разбор JS для проверок сайта (эвристика): комментарии, объявления, имена, пространство F1."""
import re

_IDENT = re.compile(r"[A-Za-z_$][\w$]*")
# Точка перед именем — обращение к свойству, но «...имя(» — расширение: вызов обычной функции.
_CALL = re.compile(r"(?<![\w$])(?:(?<!\.)|(?<=\.\.\.))([A-Za-z_$][\w$]*)\s*\(")
_PROP = re.compile(r"(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.")
_DECL = re.compile(r"\b(?:const|let|var)\s+")
_FUNC = re.compile(r"\bfunction\b\s*\*?\s*([A-Za-z_$][\w$]*)")
_CLASS = re.compile(r"\bclass\s+([A-Za-z_$][\w$]*)")
_EXPORT = re.compile(r"F1\.(\w+)\s*=\s*Object\.assign\(\s*F1\.\1\s*\|\|\s*\{\s*\}\s*,\s*\{")
_IMPORT = re.compile(r"\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:window\.)?F1\.(\w+)")
_ACCESS = re.compile(r"(?:window\.)?F1\.(\w+)\.(\w+)")
# После этих знаков и слов «/» начинает регулярное выражение, а не деление.
_REGEX_AFTER = set("([{,;:=!&|?+-*%^~<>")
_REGEX_KEYWORDS = set("return typeof instanceof in of new delete void throw case do else yield await".split())

# Ключевые слова: «if (», «for (» и подобные — не вызовы функций.
_KEYWORDS = set("""if for while switch catch function return typeof void delete new in of instanceof
do else try throw case var let const class extends super this yield await async get set static with
debugger import export default null true false""".split())
# Встроенные объекты JS и браузера, echarts и пространства имён сайта: их объявлять не нужно.
_GLOBALS = set("""Object Array String Number Boolean Math JSON Date RegExp Error TypeError RangeError
Promise Map Set WeakMap WeakSet Symbol BigInt Proxy Reflect Intl ArrayBuffer DataView Uint8Array
Uint8ClampedArray Int8Array Uint16Array Int16Array Uint32Array Int32Array Float32Array Float64Array
BigInt64Array BigUint64Array Infinity NaN undefined parseInt parseFloat isNaN isFinite encodeURIComponent
decodeURIComponent encodeURI decodeURI eval setTimeout clearTimeout setInterval clearInterval globalThis
queueMicrotask structuredClone window document location history navigator localStorage sessionStorage
screen requestAnimationFrame cancelAnimationFrame getComputedStyle matchMedia URL URLSearchParams Blob
File FileReader Image FormData CustomEvent Event KeyboardEvent MouseEvent HTMLElement Node NodeList
MutationObserver ResizeObserver IntersectionObserver DOMParser CSS XMLSerializer atob btoa alert
confirm prompt performance devicePixelRatio crypto TextEncoder TextDecoder AbortController Audio
Option Element EventTarget console echarts F1 F1_DATA F1_RACES fetch""".split())


def _blank(ch):
    """Заменить символ пробелом, сохранив перевод строки: длина текста не меняется."""
    return "\n" if ch == "\n" else " "


def _regex_start(out):
    """Похоже ли «/» на начало регулярного выражения, а не на деление."""
    stripped = "".join(out).rstrip()
    if not stripped or stripped[-1] in _REGEX_AFTER:
        return True
    match = re.search(r"([A-Za-z_$][\w$]*)$", stripped)
    return bool(match and match.group(1) in _REGEX_KEYWORDS)


def _skip_regex(text, start):
    """Вернуть индекс после регулярного выражения, начатого в start."""
    i = start + 1
    in_class = False
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == "[":
            in_class = True
        elif text[i] == "]":
            in_class = False
        elif text[i] == "/" and not in_class:
            i += 1
            while i < len(text) and text[i].isalpha():
                i += 1
            return i
        elif text[i] == "\n":
            return start + 1
        i += 1
    return len(text)


def strip_js(text: str) -> str:
    """Убрать комментарии, строки и регулярки; выражения в шаблонных строках оставить."""
    out = []
    modes = ["code"]
    depths = [0]
    i = 0
    while i < len(text):
        ch = text[i]
        if modes[-1] == "template":
            if ch == "`":
                modes.pop()
                depths.pop()
                out.append(" ")
                i += 1
            elif ch == "$" and i + 1 < len(text) and text[i + 1] == "{":
                out.extend("  ")
                modes.append("code")
                depths.append(0)
                i += 2
            else:
                out.append(_blank(ch))
                i += 1
            continue
        if ch == "/" and i + 1 < len(text) and text[i + 1] in "/*":
            if text[i + 1] == "/":
                end = text.find("\n", i)
                end = len(text) if end < 0 else end
                out.extend(" " * (end - i))
            else:
                end = text.find("*/", i + 2)
                end = len(text) if end < 0 else end + 2
                out.extend(_blank(text[j]) for j in range(i, end))
            i = end
            continue
        if ch in "'\"":
            j = i + 1
            while j < len(text):
                if text[j] == "\\":
                    j += 2
                    continue
                if text[j] == ch:
                    j += 1
                    break
                j += 1
            out.extend(_blank(text[k]) for k in range(i, min(j, len(text))))
            i = j
            continue
        if ch == "`":
            modes.append("template")
            depths.append(0)
            out.append(" ")
            i += 1
            continue
        if ch == "/" and _regex_start(out):
            end = _skip_regex(text, i)
            out.extend(_blank(text[j]) for j in range(i, end))
            i = end
            continue
        if ch == "{":
            depths[-1] += 1
        elif ch == "}":
            if depths[-1] == 0 and len(modes) > 1:
                modes.pop()
                depths.pop()
                out.append(" ")
                i += 1
                continue
            depths[-1] -= 1
        out.append(ch)
        i += 1
    return "".join(out)


def _skip_ws(text, i):
    """Пропустить пробелы и переводы строк."""
    while i < len(text) and text[i].isspace():
        i += 1
    return i


def _match(text, i):
    """Индекс после парной скобки для text[i] == '(' или '{' или '['."""
    pairs = {"(": ")", "{": "}", "[": "]"}
    opener, depth = text[i], 0
    while i < len(text):
        if text[i] == opener:
            depth += 1
        elif text[i] == pairs[opener]:
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return len(text)


def _skip_until(text, i, stops):
    """Пропустить выражение до символа из stops на нулевой вложенности."""
    depth = 0
    while i < len(text):
        if text[i] in "([{":
            depth += 1
        elif text[i] in ")]}":
            if depth == 0:
                return i
            depth -= 1
        elif depth == 0 and text[i] in stops:
            return i
        i += 1
    return i


def _skip_init(text, i):
    """Пропустить инициализатор объявления до запятой, «;» или конца строки."""
    depth = 0
    while i < len(text):
        ch = text[i]
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            if depth == 0:
                return i
            depth -= 1
        elif depth == 0:
            if ch in ",;":
                return i
            if ch == "\n":
                nxt = _skip_ws(text, i + 1)
                follow = text[nxt] if nxt < len(text) else "\n"
                if text[i - 1] not in "+-*/%=&|?:,([{." and follow not in ".?:+-*/%=&|)":
                    return i
        i += 1
    return i


def _pattern_names(text, i, stops):
    """Имена, которые объявляет образец деструктуризации или параметр, начиная с i."""
    names = []
    i = _skip_ws(text, i)
    if i < len(text) and text[i] in "{[":
        is_object = text[i] == "{"
        closer = "}" if is_object else "]"
        inner = {",", closer}
        i += 1
        while i < len(text):
            i = _skip_ws(text, i)
            if i >= len(text) or text[i] == closer:
                return names, i + 1
            if text[i] == ",":
                i += 1
                continue
            if text.startswith("...", i):
                match = _IDENT.match(text, i + 3)
                if match:
                    names.append(match.group())
                    i = match.end()
                else:
                    i += 3
                continue
            if text[i] in "{[":
                sub, i = _pattern_names(text, i, inner)
                names.extend(sub)
                continue
            match = _IDENT.match(text, i)
            if not match:
                i += 1
                continue
            i = _skip_ws(text, match.end())
            if is_object and i < len(text) and text[i] == ":":
                sub, i = _pattern_names(text, i + 1, inner)
                names.extend(sub)
                continue
            names.append(match.group())
            if i < len(text) and text[i] == "=":
                i = _skip_until(text, i + 1, inner)
        return names, i
    match = _IDENT.match(text, i)
    if not match:
        return names, i
    names.append(match.group())
    i = _skip_ws(text, match.end())
    if i < len(text) and text[i] == "=":
        i = _skip_until(text, i + 1, stops)
    return names, i


def _split_params(text, start, end):
    """Разобрать список параметров между start и end (индексы без скобок)."""
    names = []
    part = text[:end]
    i = start
    while i < end:
        i = _skip_ws(part, i)
        if i >= end:
            break
        sub, i = _pattern_names(part, i, {","})
        names.extend(sub)
        i = _skip_ws(part, i)
        if i >= end or part[i] != ",":
            break
        i += 1
    return names


def _match_back(text, close):
    """Индекс открывающей скобки для text[close] == ')'."""
    depth = 0
    for i in range(close, -1, -1):
        depth += 1 if text[i] == ")" else -1 if text[i] == "(" else 0
        if depth == 0 and text[i] == "(":
            return i
    return -1


def _method_definition(code, end_of_name):
    """Вызов ли это на самом деле: «имя(…) {» — определение метода объекта."""
    i = _skip_ws(code, end_of_name)
    if i >= len(code) or code[i] != "(":
        return False
    i = _skip_ws(code, _match(code, i))
    return i < len(code) and code[i] == "{"


def declared_names(code: str) -> set[str]:
    """Имена, объявленные в файле: функции, классы, переменные, параметры, catch."""
    names = {match.group(1) for match in _FUNC.finditer(code)}
    names |= {match.group(1) for match in _CLASS.finditer(code)}
    for match in _DECL.finditer(code):
        i = _skip_ws(code, match.end())
        for _ in range(64):
            sub, i = _pattern_names(code, i, {",", ";", "\n"})
            names.update(sub)
            if i < len(code) and code[i] == "=":
                i = _skip_init(code, i + 1)
            i = _skip_ws(code, i)
            if i >= len(code) or code[i] != ",":
                break
            i = _skip_ws(code, i + 1)
    for match in re.finditer(r"\bfunction\b", code):
        i = code.find("(", match.end())
        if i >= 0:
            names.update(_split_params(code, i + 1, _match(code, i) - 1))
    for match in re.finditer(r"=>", code):
        j = match.start() - 1
        while j >= 0 and code[j].isspace():
            j -= 1
        if j >= 0 and code[j] == ")":
            start = _match_back(code, j)
            if start >= 0:
                names.update(_split_params(code, start + 1, j))
        elif j >= 0:
            found = re.search(r"([A-Za-z_$][\w$]*)$", code[:j + 1])
            if found:
                names.add(found.group(1))
    for match in re.finditer(r"\bcatch\s*\(", code):
        names.update(_split_params(code, match.end(), _match(code, match.end() - 1) - 1))
    for match in _CALL.finditer(code):
        if match.group(1) in _KEYWORDS:
            continue
        if _method_definition(code, match.end(1)):
            names.update(_split_params(code, match.end(1) + 1, _match(code, match.end(1)) - 1))
    return names


def undeclared(code: str) -> list[str]:
    """Имена в вызовах и свойствах, которые нигде в файле не объявлены и не глобальные."""
    declared = declared_names(code)
    found = []
    for match in list(_CALL.finditer(code)) + list(_PROP.finditer(code)):
        name = match.group(1)
        if name in _KEYWORDS or name in _GLOBALS or name in declared:
            continue
        if match.re is _CALL and _method_definition(code, match.end(1)):
            continue
        found.append(name)
    return sorted(set(found))


def _split_top(text):
    """Разбить по запятым на нулевой вложенности скобок."""
    parts = []
    depth = 0
    start = 0
    for i, ch in enumerate(text):
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        elif ch == "," and depth == 0:
            parts.append(text[start:i])
            start = i + 1
    parts.append(text[start:])
    return parts


def export_names(code: str) -> list[tuple[str, list[str]]]:
    """Разделы и имена, которые файл отдаёт через F1.<раздел> = Object.assign(…).

    Имена — только на верхнем уровне тела: короткое имя, ключ до «:» или метод «имя(…) {».
    """
    result = []
    for match in _EXPORT.finditer(code):
        start = match.end() - 1
        body = code[start + 1:_match(code, start) - 1]
        names = []
        for entry in _split_top(body):
            entry = entry.strip()
            if not entry or entry.startswith("..."):
                continue
            key = _IDENT.match(entry)
            if not key:
                continue
            after = _skip_ws(entry, key.end())
            if after == len(entry) or entry[after] in ":(":
                names.append(key.group())
        result.append((match.group(1), names))
    return result


def import_names(code: str) -> list[tuple[str, list[str]]]:
    """Импорты вида const { a, b: c } = F1.<раздел>; возвращает (раздел, имена)."""
    result = []
    for match in _IMPORT.finditer(code):
        names = [part.split(":")[0].strip() for part in match.group(1).split(",")]
        result.append((match.group(2), [name for name in names if _IDENT.fullmatch(name)]))
    return result


def accesses(code: str) -> list[tuple[str, str]]:
    """Обращения F1.<раздел>.<имя> (кроме экспорта и импорта)."""
    return [(match.group(1), match.group(2)) for match in _ACCESS.finditer(code)]
