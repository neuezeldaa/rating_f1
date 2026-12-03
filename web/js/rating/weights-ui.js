/* Панель весов: готовые наборы с мини-столбиками, свои ползунки, подписи и пояснения к охвату. */
(function (F1) {
  "use strict";

  const { $, EVER, EVER_KEY, L, PERIOD, el, meta, monoHead, plural, scopeGroups, scopes } = F1.core;
  const { PRESETS, defaultWeights, state, weightShares, weightsFor } = F1.engine;
  const { groupName } = F1.rating;
  const renderAll = (...args) => F1.rating.renderAll(...args);

  // ---------- веса: готовые наборы и свои ползунки ----------
  function applyPreset(id) {
    state.preset = id;
    state.custom = null;
    renderAll();
  }

  function presetLabel() {
    if (state.custom) return L("Свои веса", "Custom weights");
    return (PRESETS.find((p) => p.id === state.preset) || PRESETS[0]).name;
  }

  // Мини-столбики: вес каждой группы охвата в наборе (высота — доля от самой весомой группы).
  function presetBars(preset, key) {
    const box = el("span", "preset-bars");
    box.title = L("Вес каждой группы", "Weight of each group");
    box.setAttribute("aria-hidden", "true");
    const w = preset.w || defaultWeights(key === PERIOD);
    const groups = scopeGroups(key);
    const max = Math.max(...groups.map((g) => w[g.id] || 0)) || 1;
    for (const g of groups) {
      const value = w[g.id] || 0;
      const bar = el("span", value > 0 ? null : "zero");
      bar.style.height = `${Math.max(2, (22 * value) / max)}px`;
      box.append(bar);
    }
    return box;
  }

  function renderWeights() {
    const ever = state.scope === EVER_KEY;
    const tabs = $("#weight-tabs");
    const presets = $("#presets");
    const sliders = $("#sliders");
    const fixed = $("#fixed-weights");
    const chips = $("#preset-chips");
    tabs.hidden = ever;
    fixed.hidden = !ever;
    chips.hidden = ever;
    $("#weights-hint").textContent = ever
      ? L("У рейтинга всех времён веса постоянные: в нём только то, что есть для всех эпох.",
        "The all-time rating has fixed weights: it only uses what exists for every era.")
      : L("Выберите готовый взгляд или задайте свои веса. Рейтинг пересчитывается сразу.",
        "Pick a view or set your own weights. The ranking updates live.");
    if (ever) {
      presets.hidden = true;
      sliders.hidden = true;
      const total = EVER.groups.reduce((s, g) => s + (EVER.weights[g.id] || 0), 0);
      fixed.replaceChildren(monoHead(L("Группа", "Group"), L("Доля в итоге", "Share of total")));
      for (const g of EVER.groups) {
        const row = el("div", "fw-row");
        row.append(el("span", null, groupName(g)),
          el("span", "share", `${Math.round((100 * (EVER.weights[g.id] || 0)) / total)}%`));
        fixed.append(row);
      }
      $("#weights-summary").textContent = L("веса постоянные", "fixed weights");
      return;
    }
    const key = state.scope;
    const isPeriod = key === PERIOD;
    const w = weightsFor(isPeriod);
    const { share } = weightShares(w, key);

    tabs.replaceChildren();
    for (const [id, label] of [["presets", L("Готовые", "Presets")], ["custom", L("Свои", "Custom")]]) {
      const button = el("button", null, label + (id === "custom" && state.custom ? " ●" : ""));
      button.type = "button";
      button.dataset.tab = id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(state.weightTab === id));
      button.addEventListener("click", () => { state.weightTab = id; renderWeights(); });
      tabs.append(button);
    }
    presets.hidden = state.weightTab !== "presets";
    sliders.hidden = state.weightTab !== "custom";

    presets.replaceChildren();
    chips.replaceChildren();
    for (const preset of PRESETS) {
      const on = !state.custom && state.preset === preset.id;
      const button = el("button", "preset");
      button.type = "button";
      button.setAttribute("aria-pressed", String(on));
      const text = el("span", "preset-text");
      text.append(el("span", "preset-name", preset.name), el("span", "preset-note", preset.note));
      button.append(text, presetBars(preset, key));
      button.addEventListener("click", () => applyPreset(preset.id));
      presets.append(button);
      const chip = el("button", null, preset.name);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(on));
      chip.addEventListener("click", () => applyPreset(preset.id));
      chips.append(chip);
    }
    const customChip = el("button", null, L("Свои веса", "Custom weights") + (state.custom ? " ●" : ""));
    customChip.type = "button";
    customChip.setAttribute("aria-pressed", String(Boolean(state.custom)));
    customChip.addEventListener("click", () => {
      state.weightTab = "custom";
      renderWeights();
      const panel = $("#weights-panel");
      panel.open = true;  // на телефоне панель весов свёрнута: раскрываем её вместе с ползунками
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    chips.append(customChip);

    sliders.replaceChildren(monoHead(L("Группа", "Group"), L("Доля в итоге", "Share of total")));
    const outputs = new Map();  // подписи ползунков — доли в итоге, меняются все сразу
    for (const group of scopeGroups(key)) {
      const box = el("label", `slider${(w[group.id] || 0) === 0 ? " zero" : ""}`);
      box.title = group.about;
      const output = el("span", "share", share(group.id));
      outputs.set(group.id, { output, box });
      const input = el("input");
      input.type = "range";
      input.min = "0";
      input.max = "100";
      input.step = "5";
      input.value = String(w[group.id] || 0);
      input.setAttribute("aria-label", group.name);
      input.addEventListener("input", () => {
        // свои веса: от текущего набора, с весами групп обоих охватов («Карьера» и «Гонщик дня»)
        const full = { ...defaultWeights(false), ...defaultWeights(true), ...weightsFor(isPeriod) };
        state.custom = { ...full, ...(state.custom || {}), [group.id]: Number(input.value) };
        const now = weightShares(state.custom, key).share;
        for (const [gid, item] of outputs) {
          item.output.textContent = now(gid);
          item.box.classList.toggle("zero", (state.custom[gid] || 0) === 0);
        }
        renderAll(false);
      });
      box.append(el("span", "sname", group.name), output, input);
      sliders.append(box);
    }
    const reset = el("button", "link-btn", L("Сбросить к «Сбалансированному»", "Reset to Balanced"));
    reset.type = "button";
    reset.addEventListener("click", () => applyPreset("default"));
    sliders.append(reset);
    syncWeightLabels();
  }

  // Подписи, которые зависят от текущих весов, но не требуют перерисовки ползунков.
  function syncWeightLabels() {
    if (state.scope === EVER_KEY) return;
    $("#weights-summary").textContent = presetLabel();
    $("#ranking-eyebrow").textContent = `${L("Веса", "Weights")}: ${presetLabel()}`;
    const custom = document.querySelector('#weight-tabs [data-tab="custom"]');
    if (custom) custom.textContent = L("Свои", "Custom") + (state.custom ? " ●" : "");
    const chips = document.querySelectorAll("#preset-chips button");
    PRESETS.forEach((preset, i) => {
      if (chips[i]) chips[i].setAttribute("aria-pressed", String(!state.custom && state.preset === preset.id));
    });
    const customChip = chips[PRESETS.length];
    if (customChip) {
      customChip.textContent = L("Свои веса", "Custom weights") + (state.custom ? " ●" : "");
      customChip.setAttribute("aria-pressed", String(Boolean(state.custom)));
    }
    document.querySelectorAll("#presets .preset").forEach((button, i) => {
      button.setAttribute("aria-pressed", String(!state.custom && state.preset === PRESETS[i].id));
    });
  }

  // Заголовок таблицы, строка под названием сайта и пояснения к шкале — по охвату.
  function renderScopeNote() {
    const key = state.scope;
    const ever = key === EVER_KEY;
    const isPeriod = key === PERIOD;
    const pool = ever ? EVER.drivers.length : scopes[key].filter((e) => e.eligible).length;
    const min = ever ? EVER.pool : isPeriod ? meta.min_starts.period : meta.min_starts.season;
    const span = ever ? `${EVER.period[0]}–${EVER.period[1]}` : isPeriod ? `${meta.period[0]}–${meta.period[1]}` : key;
    $("#subtitle").textContent = L(
      `${span} · ${pool} ${plural(pool, "пилот", "пилота", "пилотов")} от ${min} гонок`,
      `${span} · ${pool} drivers with ${min}+ races`);
    $("#ranking-title").textContent = ever ? L("Рейтинг всех времён", "All-time ranking")
      : isPeriod ? L("Общий рейтинг", "Overall ranking") : L(`Рейтинг сезона ${key}`, `${key} season ranking`);
    if (ever) $("#ranking-eyebrow").textContent = L("Веса постоянные", "Fixed weights");
    const notes = [L("Полоса — балл 0–100, светлая полоса — вилка, засечка — средний пилот (50).",
      "Bar — score 0–100, light band — likely range, tick — average driver (50).")];
    if (!ever && !isPeriod) {
      const races = meta.season_races[key];
      if (races && races.completed < races.scheduled) {
        notes.push(L(`Сезон ещё идёт: учтено ${races.completed} из ${races.scheduled} гонок.`,
          `Season in progress: ${races.completed} of ${races.scheduled} races counted.`));
      }
    }
    if (ever) {
      notes.push(L("Упрощённая модель: результаты, квалификация, сеть напарников и карьера — то, что есть для всех " +
        "эпох. Подробности — в методике.", "A simplified model: results, qualifying, the teammate network and " +
        "career — what exists for every era. Details in the methodology."));
    }
    $("#scope-note").textContent = notes.join(" ");
  }

  F1.rating = Object.assign(F1.rating || {}, {
    applyPreset, presetLabel, presetBars, renderWeights, syncWeightLabels, renderScopeNote,
  });
})(window.F1 = window.F1 || {});
