/* Общие блоки карточки пилота: полосы групп, одна фраза о пилоте, фото и внешняя ссылка.
 * Зависят только от ядра (разметка, перевод, числа), поэтому живут в core и годятся
 * и для полной карточки рейтинга (js/rating/card-more.js), и для короткой карточки главной.
 */
(function (F1) {
  "use strict";

  const { el, monoHead, L, int } = F1.core;

  // Балл группы относительно среднего пилота (50): вправо — выше, влево — ниже.
  // zero — группы с нулевым весом (в итог не идут): их подписи приглушены.
  function groupBars(groups, scores, zero) {
    const block = el("div", "block");
    block.append(monoHead(L("По группам", "By group"), L("к среднему (50)", "vs average (50)")));
    for (const g of groups) {
      const v = scores[g.id];
      if (v == null) continue;
      const row = el("div", `gbar${zero.has(g.id) ? " zero" : ""}`);
      row.title = (g.about ? `${g.name}: ${g.about}` : g.name) +
        (zero.has(g.id) ? L(" (сейчас в итог не входит)", " (not in the total now)") : "");
      const d = Math.max(-50, Math.min(50, v - 50));
      const track = el("div", "gtrack");
      track.setAttribute("role", "img");
      track.setAttribute("aria-label", `${g.name}: ${int(v)}, ${d >= 0 ? L("выше среднего", "above average") : L("ниже среднего", "below average")}`);
      const fill = el("div", `gfill ${d >= 0 ? "pos" : "neg"}`);
      fill.style.left = `${d >= 0 ? 50 : 50 + d}%`;
      fill.style.width = `${Math.abs(d)}%`;
      track.append(fill);
      row.append(el("span", "gname", g.name), track, el("span", "gval", int(v)));
      block.append(row);
    }
    return block;
  }

  // Одна фраза о пилоте: две сильнейшие группы, слабейшая и уровень относительно среднего.
  function summaryText(groups, scores, score, zero) {
    const ranked = groups.filter((g) => !zero.has(g.id) && scores[g.id] != null)
      .map((g) => ({ n: g.name, v: scores[g.id] })).sort((a, b) => b.v - a.v);
    const level = score >= 75 ? L("Заметно выше среднего пилота.", "Clearly above an average driver.")
      : score >= 60 ? L("Выше среднего пилота.", "Above an average driver.")
        : score >= 40 ? L("Близко к среднему пилоту.", "Close to an average driver.")
          : L("Ниже среднего пилота.", "Below an average driver.");
    if (ranked.length < 3) return level;
    const [a, b] = ranked;
    const c = ranked[ranked.length - 1];
    return L(`Сильнее всего — «${a.n}» и «${b.n}», слабее всего — «${c.n}». ${level}`,
      `Strongest in ${a.n.toLowerCase()} and ${b.n.toLowerCase()}; weakest in ${c.n.toLowerCase()}. ${level}`);
  }

  function extLink(text, href) {
    const a = el("a", null, text);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  }

  // Фото — миниатюра с серверов Викисклада (только свободные лицензии, ingest/wiki.py) и подпись:
  // автор, лицензия, страница файла. Не загрузилось — убираем и фото, и подпись.
  const MEDIA = /^https:\/\/(upload|thumb)\.wikimedia\.org\//;
  const FILE_PAGE = /^https:\/\/(commons\.wikimedia|en\.wikipedia)\.org\/wiki\/File:/;
  function photoBlock(photo, who) {
    if (!photo || !MEDIA.test(photo.src) || !FILE_PAGE.test(photo.page)) return null;
    const img = el("img", "photo");
    img.src = photo.src;
    img.alt = L(`${who}, фото`, `${who}, photo`);
    img.width = 68;
    img.height = 84;
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    const credit = el("p", "photo-credit");
    const license = photo.license_url && /^https?:\/\//.test(photo.license_url)
      ? extLink(photo.license, photo.license_url) : photo.license;
    credit.append(extLink(L("Фото", "Photo"), photo.page), photo.author ? `: ${photo.author}` : "", " · ", license,
      L(" · Викисклад", " · Wikimedia Commons"));
    img.addEventListener("error", () => { img.remove(); credit.remove(); });
    return { img, credit };
  }

  F1.core = Object.assign(F1.core || {}, { groupBars, summaryText, extLink, MEDIA, FILE_PAGE, photoBlock });
})(window.F1 = window.F1 || {});
