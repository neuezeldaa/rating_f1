/* Оценка гонки: индекс зрелищности по признакам, значимость этапа и медали с правилами. */
(function (F1) {
  "use strict";

  const { meta, num, int, pct, ord, monoHead, meter, L, el } = F1.core;
  const { SPECTACLE_PARTS, finite, medalChip, significanceRank } = F1.race;

  // Правило медали — пороги из meta.race_analysis.medals, чтобы текст не расходился с расчётом.
  function medalRule(id) {
    const medals = (meta.race_analysis && meta.race_analysis.medals) || {};
    const share = (threshold) => (finite(threshold) ? pct(1 - threshold) : null);
    switch (id) {
      case "title": return L("в гонке решился титул пилотов", "the drivers' title was decided here");
      case "cup": return L("в гонке решился Кубок конструкторов", "the constructors' title was decided here");
      case "spectacle": {
        const top = share(medals.spectacle_pct);
        return top
          ? L(`индекс зрелищности в верхних ${top} гонок соседних сезонов`,
            `spectacle index in the top ${top} of races in the era`)
          : L("очень насыщенная гонка по меркам эпохи", "a very eventful race for its era");
      }
      case "turning": {
        const top = share(medals.turning_pct);
        return top
          ? L(`этап в верхних ${top} гонок эпохи по значимости для титула`,
            `a top-${top} round of the era by title significance`)
          : L("этап сильно перераспределил шансы на титул", "the round moved the title chances a lot");
      }
      case "photo": return finite(medals.photo_gap_s)
        ? L(`отрыв второго от победителя меньше ${num(medals.photo_gap_s, 1)} с`,
          `the runner-up within ${num(medals.photo_gap_s, 1)} s of the winner`)
        : L("финиш в пределах секунды", "a finish within a second");
      case "rain": return L("дождь по отчётам о гонке", "rain per race reports");
      case "charge": return finite(medals.charge_grid)
        ? L(`победа со старта не выше ${medals.charge_grid}-го места`,
          `a win from no higher than ${ord(medals.charge_grid)} on the grid`)
        : L("победа из глубины решётки", "a win from deep on the grid");
      case "maiden": return L("первая победа в карьере", "a first career win");
      default: return "";
    }
  }

  function spectacleCard(key, data, race) {
    const card = el("section", "race-card race-spec-card");
    card.append(el("h3", null, L("Оценка гонки", "Race rating")));
    const sp = race.spectacle || {};
    if (sp.index == null) {
      card.append(el("p", "hint muted", L("Индекс зрелищности для этой гонки не посчитан.",
        "The spectacle index was not computed for this race.")));
      return card;
    }

    const top = el("div", "race-spec-top");
    top.append(el("span", "race-spec-value", num(sp.index, 1)),
      el("span", "race-spec-of", L("из 100", "of 100")));
    card.append(top);
    card.append(meter(sp.index, L(`Зрелищность: ${int(sp.index)} из 100`,
      `Spectacle: ${int(sp.index)} of 100`)));

    const facts = el("div", "race-spec-facts");
    if (sp.pct != null) {
      facts.append(el("span", null, L(`Насыщеннее ${pct(sp.pct)} гонок своей эпохи.`,
        `More action than in ${pct(sp.pct)} of the races of its era.`)));
    }
    const seasonRaces = (data.races || []).filter((item) => item.spectacle && item.spectacle.index != null);
    if (sp.rank != null && seasonRaces.length) {
      facts.append(el("span", null, L(`Место в сезоне — ${ord(sp.rank)} из ${seasonRaces.length}.`,
        `In the season: ${ord(sp.rank)} of ${seasonRaces.length}.`)));
    }
    card.append(facts);

    card.append(monoHead(L("Вклад признаков", "Feature contribution"),
      L("перцентиль в эпохе", "percentile in the era")));
    const bars = el("div", "race-pct-rows");
    for (const [name, label] of SPECTACLE_PARTS) {
      const value = sp.parts ? sp.parts[name] : null;
      if (!finite(value)) continue;
      const row = el("div", "race-pct-row");
      // У отрыва на финише перцентиль перевёрнут: высокий — значит отрыв маленький.
      row.title = name === "gap12_s"
        ? L(`Перцентиль признака среди гонок окна ±2 сезона: ${pct(value)}; меньше отрыв — зрелищнее`,
          `Feature percentile among races of the ±2 season window: ${pct(value)}; a smaller margin is more spectacular`)
        : L(`Перцентиль признака среди гонок окна ±2 сезона: ${pct(value)}`,
          `Feature percentile among races of the ±2 season window: ${pct(value)}`);
      const track = el("div", "race-pct-track");
      const fill = el("span");
      fill.style.width = `${Math.max(0, Math.min(100, 100 * value))}%`;
      track.append(fill);
      row.append(el("span", null, L(label[0], label[1])), track,
        el("span", "race-pct-val", pct(value)));
      bars.append(row);
    }
    if (!bars.childElementCount) {
      bars.append(el("p", "hint muted", L("Признаки зрелищности не посчитаны.",
        "The spectacle features were not computed.")));
    }
    card.append(bars);

    const sig = race.sig ? race.sig.drivers : null;
    const sigLine = el("p", "hint race-spec-sig");
    if (sig == null) {
      sigLine.textContent = L("Значимость для титула не посчитана.", "Title significance was not computed.");
    } else {
      let text = L(`Для титула: этап перераспределил ${pct(sig)} шансов.`,
        `For the title: the round moved ${pct(sig)} of the chances.`);
      const rank = significanceRank(key, race.round, "drivers", data);
      if (rank) {
        text += " " + L(`Значимость — ${ord(rank.rank)} в сезоне из ${rank.n}.`,
          `Significance: ${ord(rank.rank)} of ${rank.n} in the season.`);
      }
      sigLine.textContent = text;
    }
    card.append(sigLine);

    card.append(el("h4", "race-subhead", L("Медали гонки", "Race medals")));
    const medals = race.medals || [];
    if (!medals.length) {
      card.append(el("p", "hint muted", L("Медалей у этой гонки нет.", "No medals for this race.")));
    } else {
      const list = el("div", "race-medal-list");
      for (const id of medals) {
        const chip = medalChip(id, "race-medal");
        if (!chip) continue;
        const line = el("div", "race-medal-rule");
        line.append(chip, el("span", null, medalRule(id)));
        list.append(line);
      }
      card.append(list);
    }

    card.append(el("p", "race-spec-note", L(
      "Индекс описательный: он считается по фактам с равными весами и сравнивает гонку с гонками " +
      "соседних двух сезонов, а не с оценками болельщиков. Медали отмечают отдельные факты и от " +
      "индекса не зависят, кроме медали зрелищности.",
      "The index is descriptive: it is built from facts with equal weights and compares the race with " +
      "the races of the adjacent two seasons, not with fans' ratings. Medals mark separate facts and do " +
      "not depend on the index, except the spectacle medal.")));
    return card;
  }

  F1.race = Object.assign(F1.race || {}, {
    medalRule, spectacleCard,
  });
})(window.F1 = window.F1 || {});
