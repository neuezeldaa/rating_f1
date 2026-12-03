"""Статические проверки сайта и --stamp: каждое правило ловит плохой пример и не трогает хороший."""
import re
from pathlib import Path

from rating_f1 import jsscan, webcheck, webstatic

WEB = Path(__file__).resolve().parents[1] / "web"


def make_web(tmp_path, files):
    web = tmp_path / "web"
    for name, text in files.items():
        path = web / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return web


def page(*scripts, head=""):
    tags = "\n".join(f'<script src="{src}"></script>' for src in scripts)
    return f'<!doctype html><html lang="ru"><head>{head}</head><body>{tags}</body></html>'


def found(web):
    return "\n".join(webstatic.problems(web))


def test_undeclared_call_is_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": '(function () { "use strict"; missing(); })();'})
    assert "app.js" in found(web) and "missing" in found(web)


def test_declared_names_are_not_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": '(function () { function run() {} const box = run; box(); })();'})
    assert webstatic.problems(web) == []


def test_property_calls_are_not_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": "(function () { const app = { x() {} }; const obj = app; "
                                        "app.x(); obj.x(); app.y.z(); })();"})
    assert webstatic.problems(web) == []


def test_undeclared_call_after_spread_is_caught(tmp_path):
    """«...missing()» — вызов функции, а «app.missing()» — обращение к свойству."""
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": "(function () { const app = { x() {} }; app.x(); "
                                        "const all = { ...missing(), a: 1 }; return all; })();"})
    assert "app.js" in found(web) and "missing" in found(web)
    fine = make_web(tmp_path / "fine", {"index.html": page("app.js"),
                                        "app.js": "(function () { function own() { return {}; } "
                                                  "const all = { ...own() }; return all; })();"})
    assert webstatic.problems(fine) == []


def test_string_comment_and_regex_are_not_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": '(function () {\n'
                                        '  const text = "missing()";\n'
                                        '  // missing() в комментарии\n'
                                        '  const pattern = /missing\\(/;\n'
                                        '  return text + pattern;\n'
                                        '})();'})
    assert webstatic.problems(web) == []


def test_template_expression_is_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": "(function () { const text = `${missing()}`; return text; })();"})
    assert "missing" in found(web)


def test_object_method_is_not_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": '(function () { const box = { missing(a) { return a; } }; return box; })();'})
    assert webstatic.problems(web) == []


def test_parameters_and_destructuring_are_declared(tmp_path):
    web = make_web(tmp_path, {"index.html": page("app.js"),
                              "app.js": "(function () {\n"
                                        "  function draw({ a, b: c = 1 }, d = 2) { a(); c(); d(); }\n"
                                        "  const arrow = ({ e }, [f]) => { e(); f(); };\n"
                                        "  try { draw({}, 1); } catch (err) { err(); }\n"
                                        "  arrow({}, []);\n"
                                        "})();"})
    assert webstatic.problems(web) == []


def test_import_from_later_file_is_caught(tmp_path):
    web = make_web(tmp_path, {
        "index.html": page("a.js", "b.js"),
        "a.js": "(function () { const { foo } = F1.core; foo(); })();",
        "b.js": '(function (F1) { F1.core = Object.assign(F1.core || {}, { foo }); })(window.F1 = window.F1 || {});',
    })
    assert "импорт F1.core.foo" in found(web)


def test_import_after_export_is_fine(tmp_path):
    web = make_web(tmp_path, {
        "index.html": page("b.js", "a.js"),
        "a.js": "(function () { const { foo } = F1.core; foo(); })();",
        "b.js": '(function (F1) { F1.core = Object.assign(F1.core || {}, { foo }); })(window.F1 = window.F1 || {});',
    })
    assert webstatic.problems(web) == []


def test_access_to_unknown_export_is_caught(tmp_path):
    web = make_web(tmp_path, {
        "index.html": page("core.js", "app.js"),
        "core.js": '(function (F1) { F1.core = Object.assign(F1.core || {}, { ready }); '
                   'function ready() {} })(window.F1 = window.F1 || {});',
        "app.js": "(function () { window.F1.core.missing(); window.F1.core.ready(); })();",
    })
    assert "F1.core.missing" in found(web) and "F1.core.ready" not in found(web)


def test_double_export_is_caught(tmp_path):
    web = make_web(tmp_path, {
        "index.html": page("a.js", "b.js"),
        "a.js": '(function (F1) { F1.core = Object.assign(F1.core || {}, { foo }); function foo() {} })'
                "(window.F1 = window.F1 || {});",
        "b.js": '(function (F1) { F1.core = Object.assign(F1.core || {}, { foo }); function foo() {} })'
                "(window.F1 = window.F1 || {});",
    })
    assert "уже экспортирует" in found(web)


def test_broken_link_is_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page(head='<link rel="stylesheet" href="style.css">')})
    assert "нет файла style.css" in found(web)


def test_existing_link_and_anchor_are_fine(tmp_path):
    web = make_web(tmp_path, {
        "index.html": page(head='<link rel="stylesheet" href="style.css?v=1">'
                                '<a href="#top">верх</a><a href="?lang=en">en</a>'),
        "style.css": "body {}",
    })
    assert webstatic.problems(web) == []


def test_data_links_waited_for_pipeline(tmp_path):
    web = make_web(tmp_path, {"index.html": page("data/data.js")})
    assert webstatic.problems(web) == []  # в CI тесты идут до пайплайна
    (web / "data").mkdir()
    (web / "data" / "meta.json").write_text("{}", encoding="utf-8")
    assert "нет файла data/data.js" in found(web)


def test_module_and_root_paths_are_caught(tmp_path):
    web = make_web(tmp_path, {
        "index.html": '<!doctype html><html><head><script type="module" src="/app.js"></script></head></html>',
        "app.js": "(function () {})();",
    })
    text = found(web)
    assert "type=\"module\"" in text and "путь от корня" in text


def test_module_syntax_in_script_is_caught(tmp_path):
    web = make_web(tmp_path, {
        "index.html": page("js/a.js", "js/b.js"),
        "js/a.js": "const x = import('./x.js');",
        "js/b.js": "fetch('data.json');",
    })
    text = found(web)
    assert "js/a.js: модули" in text and "js/b.js: модули" in text


def test_export_names_only_top_level():
    code = jsscan.strip_js(
        '(function (F1) { F1.core = Object.assign(F1.core || {}, '
        '{ a: f(x, y), b, c(d) { return d; } }); })(window.F1 = window.F1 || {});')
    assert jsscan.export_names(code) == [("core", ["a", "b", "c"])]


def test_escaped_backslash_ends_string():
    code = jsscan.strip_js('(function () { const text = "\\\\"; missing(); return text; })();')
    assert jsscan.undeclared(code) == ["missing"]


def test_problem_of_shared_file_is_reported_once(tmp_path):
    web = make_web(tmp_path, {
        "index.html": page("shared.js"),
        "other.html": page("shared.js"),
        "shared.js": "missing();",
    })
    problems = webstatic.problems(web)
    assert sum("shared.js: имя missing не объявлено" in problem for problem in problems) == 1


def test_file_longer_than_limit_is_caught(tmp_path):
    web = make_web(tmp_path, {"index.html": page(), "js/x/big.js": "// строка\n" * 501})
    assert "501 строк" in found(web)


def test_file_at_limit_is_fine(tmp_path):
    web = make_web(tmp_path, {"index.html": page(), "js/x/ok.js": "// строка\n" * 500})
    assert webstatic.problems(web) == []


def _version(text, name):
    match = re.search(r'%s\?v=([0-9a-f]{10})' % re.escape(name), text)
    return match.group(1) if match else ""


def test_stamp_versions(tmp_path):
    web = make_web(tmp_path, {
        "index.html": '<html><head><link rel="stylesheet" href="style.css">'
                      '<link rel="stylesheet" href="https://cdn.example/x.css"></head>'
                      '<body><script src="data/data.js"></script><script src="js/app.js"></script>'
                      '<script src="https://cdn.example/x.js"></script></body></html>',
        "style.css": "body {}",
        "data/data.js": "var a = 1;",
        "js/app.js": "var b = 2;",
    })
    assert webcheck.stamp_versions(web) == []
    text = (web / "index.html").read_text(encoding="utf-8")
    for name in ("style.css", "data/data.js", "js/app.js"):
        assert _version(text, name), name
    assert "https://cdn.example/x.css" in text and "https://cdn.example/x.js" in text
    assert "cdn.example/x.css?v=" not in text

    before = (web / "js" / "app.js").read_text(encoding="utf-8")
    old = _version(text, "js/app.js")
    assert webcheck.stamp_versions(web) == []
    assert (web / "index.html").read_text(encoding="utf-8") == text  # повтор ничего не меняет

    (web / "js" / "app.js").write_text(before + "\nvar c = 3;", encoding="utf-8")
    assert webcheck.stamp_versions(web) == []
    assert _version((web / "index.html").read_text(encoding="utf-8"), "js/app.js") != old


def test_stamp_replaces_old_version(tmp_path):
    web = make_web(tmp_path, {"index.html": '<html><body><script src="app.js?v=old"></script></body></html>',
                              "app.js": "var a = 1;"})
    assert webcheck.stamp_versions(web) == []
    text = (web / "index.html").read_text(encoding="utf-8")
    assert "v=old" not in text and _version(text, "app.js")


def test_stamp_reports_missing_file(tmp_path):
    web = make_web(tmp_path, {"index.html": '<html><body><script src="gone.js"></script></body></html>'})
    assert any("gone.js" in problem for problem in webcheck.stamp_versions(web))


def test_rendered_page_links_are_checked(tmp_path):
    web = make_web(tmp_path, {"index.html": page(), "a.html": ""})
    links = ["a.html?lang=en#top", "https://example.org", "#top", "?lang=en", "/root/a.html"]
    assert webcheck._page_links(links, web, "index.html") == []
    problems = webcheck._page_links(["gone.html?x=1#top"], web, "index.html")
    assert problems and "нет файла gone.html" in problems[0]


def test_real_web_is_clean():
    assert webstatic.problems(WEB) == []
