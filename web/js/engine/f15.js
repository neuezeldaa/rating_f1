/* Таблица F1.5: очки каждой гонки заново среди оставшихся машин — логика f15.standings. */
(function (F1) {
  "use strict";

  const { DATA } = F1.core;

  // ---------- F1.5: чемпионат без топ-команд (f15.py) ----------
  // Очки каждой гонки — заново среди оставшихся машин, по нынешней системе для всех лет. По умолчанию
  // исключены команды выше самой большой просадки в Кубке конструкторов; любую можно исключить или вернуть.
  // Логика та же, что в f15.standings (Python): с 2025 года checks.py сверяет её с официальными очками.
  const F15 = DATA.f15 || {};
  const f15Choice = new Map();  // сезон → исключённые команды, если читатель менял выбор

  // upTo — только этапы до этого включительно (разбор гонки: таблица до и после этапа).
  function f15Standings(season, excluded, upTo = Infinity) {
    const drivers = new Map();
    const teams = new Map();
    const entry = (map, id) => {
      if (!map.has(id)) map.set(id, { id, pts: 0, places: new Array(30).fill(0), starts: new Map() });
      return map.get(id);
    };
    for (const [round, sprint, classified, flat] of season.events) {
      if (round > upTo) continue;
      let place = 0;
      for (let i = 0; i < flat.length; i += 2) {
        const team = season.teams[flat[i + 1]];
        if (excluded.has(team)) continue;
        const d = entry(drivers, season.drivers[flat[i]]);
        const t = entry(teams, team);
        if (!sprint) {
          d.starts.set(team, (d.starts.get(team) || 0) + 1);
          t.starts.set(team, 1);
        }
        if (i / 2 >= classified) continue;  // сошёл: стартовал, но без места
        const table = sprint ? F15.sprint_points : F15.race_points;
        const points = place < table.length ? table[place] : 0;
        d.pts += points;
        t.pts += points;
        if (!sprint && place < 30) {
          d.places[place] += 1;
          t.places[place] += 1;
        }
        place += 1;
      }
    }
    // при равенстве очков — больше побед, потом вторых мест и так далее (только гонки)
    const countback = (a, b) => {
      for (let i = 0; i < a.places.length; i++) if (a.places[i] !== b.places[i]) return b.places[i] - a.places[i];
      return 0;
    };
    const order = (a, b) => b.pts - a.pts || countback(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const mainTeam = (d) => [...d.starts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0][0];
    return {
      rows: [...drivers.values()].filter((d) => d.starts.size).sort(order).map((d) => ({ ...d, team: mainTeam(d) })),
      cons: [...teams.values()].filter((t) => t.starts.size).sort(order),
    };
  }


  F1.engine = Object.assign(F1.engine || {}, { F15, f15Choice, f15Standings });
})(window.F1 = window.F1 || {});
