/* Страница «Граф напарников»: граф сам по себе, выбранный пилот и путь сравнения — в адресе. */
(function (F1) {
  "use strict";

  const { $, L, start, sectionHref } = F1.core;
  const { state, gNodes } = F1.engine;
  const { graphState, initGraph, resizeGraph, syncGraph, showPath, setPick } = F1.graph;

  // Часть адреса после # — id пилота; декодирование не должно ронять страницу на битом «%».
  function decodeId(part) {
    try {
      return decodeURIComponent(part);
    } catch (error) {
      return part;
    }
  }

  // #<пилот>[/<второй>]; неизвестные id пропускаем, чтобы старая ссылка всё равно открыла граф.
  function hashIds() {
    return location.hash.replace(/^#/, "").split("/").map(decodeId)
      .filter((id) => id && gNodes.has(id));
  }

  function updateCardLink() {
    const link = $("#graph-card-link");
    const id = graphState.from;
    if (!link || !id || !gNodes.has(id)) return;
    link.href = sectionHref("driver", `#all/${id}`);
    link.textContent = L("Полная карточка →", "Full card →");
  }

  // Адрес пишется без нового шага истории: «Назад» возвращает на прошлую страницу, а не по графу.
  function writeHash() {
    const { from, to } = graphState;
    if (!from) return;
    const hash = `#${from}${to ? `/${to}` : ""}`;
    if (location.hash !== hash) {
      try {
        history.replaceState(null, "", hash);
      } catch (error) {
        location.hash = hash;  // file:// без History API: якорь тоже переключает граф (hashchange)
      }
    }
    updateCardLink();
  }

  function pick(id) {
    state.driver = id;
    syncGraph(id);
    writeHash();
  }

  // Ручная правка адреса переключает граф так же, как нажатие на пилота.
  function applyHash() {
    const ids = hashIds();
    if (!ids.length) return;
    state.driver = ids[0];
    showPath(ids[0], ids[1] || null);
    updateCardLink();
  }

  start({
    init() {
      const ids = hashIds();
      if (ids.length) state.driver = ids[0];
      initGraph();
      if (ids[1]) showPath(ids[0], ids[1]);
      updateCardLink();
      setPick(pick);
      $("#graph-to").addEventListener("change", () => {
        showPath(graphState.from, $("#graph-to").value || null);
        writeHash();
      });
      window.addEventListener("hashchange", applyHash);
      window.addEventListener("resize", resizeGraph);
    },
  });
})(window.F1 = window.F1 || {});
