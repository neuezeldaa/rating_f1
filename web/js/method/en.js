/* Английский текст методики: отдельный файл, чтобы русский renderMethod оставался читаемым. */
(function (F1) {
  "use strict";

  const { meta, num, pct, plural, circuitName, EVER, DOTD_FROM } = F1.core;
  const { TIE_P } = F1.engine;

  // Методика по-английски: те же разделы, что в renderMethod, короче там, где речь о русских источниках.
  function methodEn({ groupRows, expRows, q, r, unclear, expText, expSeasons, v, checkRows, pr, predRows }) {
    const level = Math.round(100 * meta.interval);
    const tie = Math.round(100 * TIE_P);
    const [p0, p1] = meta.period;
    const tracks = (kind) => ((meta.track_types || {})[kind] || []).map(([c]) => circuitName(c)).join(", ");
    const ev = EVER.validation || {};
    const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
    return `
      <p><strong>Idea.</strong> The rating combines everything visible in the classification into one score: results,
        qualifying, the race, clean driving and how much the driver gets out of the car. The car explains most of
        the result (about 86–88% according to research), so results alone are not enough — but the teammate
        comparison alone is not enough either: a champion in the best car should be at the top.</p>
      <div class="table-wrap"><table class="mini"><thead><tr><th>Group</th><th>Features</th><th class="num">Weight: all seasons / season</th></tr></thead>
        <tbody>${groupRows}</tbody></table></div>
      <ul>
        <li><strong>Reading the table.</strong> The rating and group scores are on a 0–100 scale, 50 is an average driver.
          The thin line on the bar is the score range and the small numbers under the place are the range of places:
          what ${level}% of ${meta.draws} resamples of the rating on randomly redrawn rounds give. “≈” — the order with
          the row above holds in fewer than ${tie}% of resamples. Click a column header to sort, or a driver to open
          the card.</li>
        <li><strong>Comparing two drivers.</strong> In the card, pick a second driver or a neighbour in the table. The gap
          between the totals is split by group: a group's contribution is its share of the weights × the difference of
          its scores, and the contributions add up to the gap (unless a score hits 0 or 100). It also shows how often the
          driver is ahead across resamples, the main feature differences and their duel if they were teammates — or the
          path through the teammate network. The page address keeps the scope, driver and comparison, so the link can
          be shared.</li>
        <li><strong>Through the season.</strong> The season card shows the rating after each round: what it would be if
          the season ended there. Races, qualifying and championship position use the rounds so far; the gap to the
          teammate uses their comparisons in those rounds, while the pair's level comes from the final season model.
          The ruler is the final season rating's: early on there are few races and scores sit near 50, and after the
          last round the score equals the final one. Places are among the drivers who get a place at the end of the
          season.</li>
        <li><strong>Scale.</strong> Each feature becomes a z-score among the drivers of the scope (all seasons:
          ${meta.min_starts.period}+ races; a season: ${meta.min_starts.season}+). Group scores and the total are
          50 + 15·z: 50 is average, 80 is two standard deviations better.</li>
        <li><strong>Few races, less trust.</strong> Shares and averages are shrunk towards the pool's typical driver
          (the median) as if ${meta.shrink_races} of their races were added. The median, not the mean: a few leaders pull
          the mean of points, wins and podiums up, and a driver with 6 pointless races would otherwise get imaginary
          races worth a 6th–7th place.</li>
        <li><strong>Points</strong> use one scale, 25-18-15-…-1, for races only, without sprints or the fastest-lap bonus,
          so that ${p0}–${p1} are comparable.</li>
        <li><strong>Eras.</strong> Racing changed: refuelling until 2009, half as many overtakes before DRS, hardly any
          time penalties. So in the all-season summary each feature is first compared with the rivals of its own season
          (in that season's spread), and seasons are combined weighted by races — otherwise 2000s drivers would look
          different because of the rules, not because of themselves. Expectations (points for a car of this level,
          places usually gained from this grid slot) use neighbouring seasons. Qualifying: in 2006–2009 the gaps use Q2
          (Q3 was run with race fuel), in 2003–2005 teammate comparisons count half (a single lap with race fuel), and
          before 2006 “reached Q3” means top 10. A driver who did not start is not a starter, and the 2005 US Grand Prix
          (6 cars started) is excluded.</li>
        <li><strong>Above the car.</strong> The car level at a round is the pace it would show with an average driver:
          the average clean-lap pace of its two drivers adjusted by half of their skill from the teammate model,
          smoothed over neighbouring rounds; outliers are clipped first, so a race with a damaged car (Red Bull,
          Hungary 2021) is not read as the car's pace. Half — because the model knows the gap between teammates well but the
          absolute level of the pair less so: with the full adjustment the 2023 Red Bull (21 wins out of 22) came out
          no faster than the Mercedes “with an average driver”. From races in neighbouring seasons (±2 years) we
          estimate how many points a car usually scores with such a gap to the best car, and the best car with such a
          margin over the second${expSeasons}: ${expText}. The driver gets the difference between the result and this
          expectation. A standout race is at least 8 points above expectation; a standout sprint is a podium in a car
          that usually finishes 7th or lower. Sprints count with weight 0.5.</li>
        <li><strong>Pace and racecraft</strong> come from the position and time of every lap. A clean lap has no safety
          car or VSC (seen as a sharp slowdown of the whole field) and no pit entry or exit. Pace is compared with the
          field median on the same laps, so fuel and track evolution cancel out. An overtake counts when a driver was
          behind a rival at the end of the previous lap and ahead at the end of this one, and neither pitted
          (${meta.counts.overtakes || "—"} overtakes in total).</li>
        <li><strong>Vs teammate</strong> — three teammate-network models (qualifying, pace on shared clean laps, who
          finished ahead): Ridge regression with a chain of seasons and a rookie experience curve, plus the driver's
          share of the team's points. Stand-in appearances (up to 3 races for a team in a season) count half: without
          preparation in someone else's car a driver is usually below their level.</li>
        <li><strong>Teammate graph and reliability.</strong> In a model on teammate differences the error of comparing
          two drivers is proportional to the effective resistance between them in a network where each shared race is
          a conductor. Hence each driver's “comparison reliability” and the estimate of how many races of a direct duel
          a comparison is worth.</li>
        <li><strong>Clean driving</strong> — three non-overlapping kinds of incidents: own crashes and spins, collisions per
          stewards' decisions and other time penalties. The culprit of a collision comes from FIA stewards' decisions
          (document titles “Offence / Infringement — Car N — causing a collision”, since 2019): it counts only against
          the penalised driver; a driver who retired because of someone else's mistake loses nothing, and their duel
          with the teammate is not counted, while a penalised driver who retired loses the duel. Failures and
          unpenalised collisions (racing incidents) do not count. Most drivers have zero or one incident per season,
          so the group barely repeats even within a season and does not follow the driver after a team change — it is
          noise, not skill. That is why it is for reference: not in the total by default, but a slider can bring it
          back.</li>
        <li><strong>Driver of the Day</strong> — season rating only, about 5% of the total: the share of races
          where fans voted the driver Driver of the Day (Formula 1 poll, since ${DOTD_FROM}; earlier seasons have no
          such group). It is an opinion, not a measurement, so the weight is small; with it the season top 10 agrees
          slightly better with the team principals' polls. It is not part of the all-season summary.</li>
        <li><strong>Career</strong> — all-season summary only: quality and longevity. A period average punishes a long
          career by itself: years in weak cars and age drag it down, which a young driver in a top car never sees. So
          seasons in F1, titles and seasons ahead of the teammate in the final standings count from the debut, using
          F1DB (the whole history since 1950): drivers who started before ${p0} get their earlier seasons too. A partial
          season counts as a share of races; the teammate is the one with the most starts for the same team, and a
          season counts if both did at least a third of its races. Records are seven all-time F1 records (wins, poles,
          podiums, fastest laps, titles, wins in a season and in a row): for each, the square root of the years held
          (co-holders share the time), plus a bonus for breaking someone else's record that grows with how long it
          had stood. The margin above average is the sum over our seasons
          of how many points the driver was above 50: it grows with both level and length. Longevity cannot be checked
          with data like the other groups — it is part of the definition of the “best driver of the period”, so its
          weight is a slider.</li>
        ${EVER.drivers ? `<li><strong>All time (${EVER.period[0]}–${EVER.period[1]}).</strong> A separate simplified model on
          F1DB data: there are no laps before 1996, so it only uses what exists for every era — results (points on one
          scale, wins, podiums, championship position), qualifying (poles, position, gap to pole), vs teammate
          (qualifying gap and who finished ahead, adjusted for teammate strength across the whole network like the main
          model) and career. A teammate is a driver of the same entrant in the same make: in the 1950s one make often
          had 4–5 privateer cars. Features are compared within the season; the Indianapolis 500 (1950–1960) is excluded.
          Checks: predicting new teammate pairs from last season's score — qualifying ${pct(ev.quali)} of
          ${ev.pairs_quali} pairs, finish ${pct(ev.race)} of ${ev.pairs_race}; the total after a change of make keeps a
          correlation of ${num(ev.moved, 2)} (${ev.n_moved} season pairs).</li>` : ""}
        <li><strong>Rain and track types are for reference, not part of the score.</strong> Wet races are marked by hand
          from race reports (${(meta.wet && meta.wet.races) || "—"} in ${p0}–${p1}, file annotations/wet_races.yaml); for new
          races precipitation from the Open-Meteo archive gives a hint, but reanalysis often errs, confusing rain before
          the start or a downpour nearby. Track type: street circuits from F1DB, permanent circuits split in half by the
          average speed of the fastest lap${meta.track_types ? ` (fast: ${tracks("fast")}; technical: ${tracks("technical")})` : ""}.
          They are not in the score because they barely repeat in the data: the wet-weather gain vs the teammate,
          computed on halves of the wet races, agrees at 0.1–0.3 (rating groups: 0.86–0.98), and track-type
          “specialisation” only holds on street circuits (0.6) — and may come from the car.</li>
        <li><strong>Retirements</strong> are classified by the F1DB cause: an accident or spin is a driver error, a failure
          is not their fault. In teammate duels, collisions without a culprit count for no one (${unclear}
          ${plural(unclear, "", "", "", "race duel")}).</li>
        <li><strong>Weights</strong> are an opinion, not a measurement: the sliders above the table recompute everything on
          the fly. The “By the data” preset relies on the checks below: more weight to groups that measure the driver
          rather than the car.</li>
        ${meta.draws ? `<li><strong>Score and place ranges.</strong> The rating is recomputed ${meta.draws} times. In each
          resample the rounds of a season are drawn at random with replacement (a whole weekend — race and sprint of all
          drivers, so every race still has one winner), the championship and titles are recomputed from the points of
          the drawn rounds, and the “Vs teammate” group takes one of the teammate model's variants. The
          ${meta.shrink_races} imaginary races used for shrinkage are driven by a random pool driver rather than a
          perfectly average one, so a driver with one or two races gets a wide range, not a narrow one. All resamples
          use the same ruler as the main score (pool means and spreads). The range holds ${level}% of resamples; “≈” —
          the order of the pair holds in fewer than ${tie}% of them. It only captures randomness: group weights are not
          part of it (it is recomputed with the score), nor are systematic errors such as an inaccurate car level for a
          whole team, and the teammate model is not refitted in resamples.</li>` : ""}
      </ul>
      ${expRows ? `<p><strong>Expert check.</strong> For 2021–2025 our top 10 is compared with the poll of F1 team
        principals (each names a top 10, the votes are summed). In brackets — the previous version, built only on the
        teammate comparison.</p>
        <div class="table-wrap"><table class="mini"><thead><tr><th>Season</th><th class="num">Overlap in top 10</th>
        <th class="num">Rank correlation</th></tr></thead><tbody>${expRows}</tbody></table></div>` : ""}
      ${checkRows ? `<p><strong>Rating checks.</strong> Each run checks what the groups measure. <em>Repeatability</em> —
        how well the scores computed separately on odd and even rounds of a season agree (1 — fully, 0 — noise).
        <em>After a team change</em> — the correlation of a driver's scores in adjacent seasons for those who moved to
        another team (${v.n_moved} season pairs; a renamed team is not a move): a group that measures the driver
        persists, one that measures the car does not. <em>Stayed</em> — the same for those who stayed (${v.n_stayed}).</p>
        <div class="table-wrap"><table class="mini"><thead><tr><th>Group</th><th class="num">Repeatability</th>
        <th class="num">After a team change</th><th class="num">Stayed</th></tr></thead>
        <tbody>${checkRows}</tbody></table></div>
        <p class="hint">* The teammate model is trained on all races of the season, so its repeatability is overstated.
        “Results”, “Qualifying” and “Pace” mostly measure the car: that is by design, it is what the driver delivered.
        The “By the data” preset gives a group weight in proportion to its correlation after a team change (negative —
        zero; “Career” cannot be checked this way). There are not many moves, so the figures are approximate: about
        ±0.2.</p>` : ""}
      ${predRows ? `<p><strong>Predictive check of the whole rating.</strong> For pairs who become teammates for the first
        time (${pr.pairs} pairs with both scored last season): does the gap in last season's scores predict who comes
        out ahead in the new one — more often ahead in qualifying, and ahead at the finish when both finished. Teammates
        share a car, so this checks whether the rating measures the driver. 50% is a coin flip; there are few pairs, so
        the error is about ±11%.</p>
        <div class="table-wrap"><table class="mini"><thead><tr><th>Last season's score</th>
        <th class="num">Qualifying</th><th class="num">Finish</th></tr></thead><tbody>${predRows}</tbody></table></div>` : ""}
      ${q && r ? `<p><strong>Predictive check of the teammate model.</strong> For pairs who had not raced together
        before, the model picked the faster qualifier over the season in ${Math.round(100 * q.season_sign_accuracy)}% of
        cases (${q.season_pairs} pairs), and the winner of the season's race duel in ${Math.round(100 * r.season_accuracy)}%
        (${r.season_pairs} pairs): race duels of new pairs are no better than a coin flip.</p>` : ""}
      <p><strong>F1.5 — the championship without the top teams.</strong> A separate table under the season rating, not
        part of the score: every race is re-scored among the remaining cars with today's points for all years
        (25-18-15-12-10-8-6-4-2-1, sprint 8-7-6-5-4-3-2-1), without half or double points and the fastest-lap point. Since
        2025 this is the official system, so with no teams excluded the table must match the official one — this is
        checked before every release. By default the top teams are those above the biggest points drop in the
        constructors' table (same points), looked for after the 2nd…5th team: the boundary sits where you can see it in
        the table, and a top driver's teammate stays in the top with the team. The biggest gap overall does not work: it
        often separates one leader from the chasers (Mercedes 2020, McLaren 2025), which would put Red Bull and Ferrari into
        F1.5. Check over 1996–2026: the boundary matches an independent rule “a podium in at least every fourth race” in 25
        seasons of 31 and differs where it is genuinely debatable (Jordan 1999, McLaren 2006, Williams 2014). If the second
        drop is at least 65% of the first, the boundary is marked as debatable. For the first three races of a season the
        top is taken from last season. Any team can be excluded or brought back.</p>
      <p><strong>Foundations.</strong>
        ${link("https://www.degruyterbrill.com/document/doi/10.1515/jqas-2015-0050/html", "Bell et al. (2016)")} —
        a multilevel driver / team / team-season model;
        ${link("https://arxiv.org/abs/2203.08489", "van Kesteren and Bergkamp (2023)")} — a Bayesian ranking model,
        car share ~88%; ${link("https://martiningram.github.io/f1-model", "M. Ingram")} — skill as a random walk over
        seasons and a separate retirement model; E. Phillips (F1metrics, 2014) — adjusted points and splitting
        retirements into driver and car fault; AWS Fastest Driver — teammate comparison in qualifying.</p>
      <p><strong>Data sources.</strong>
        ${link("https://api.jolpi.ca", "Jolpica F1 API")} — results and qualifying;
        ${link("https://github.com/f1db/f1db", "F1DB")} — retirement causes, penalties, standings (CC BY 4.0);
        ${link("https://github.com/TracingInsights/RaceData", "TracingInsights RaceData")} — position and time of every
        driver on every lap, pit stops; ${link("https://en.wikipedia.org", "Wikipedia")} — short driver biographies
        (article lead, CC BY-SA 4.0); ${link("https://commons.wikimedia.org", "Wikimedia Commons")} — driver photos (free
        licences only, author and licence under each photo); ${link("https://www.fia.com/documents", "FIA documents")} —
        stewards' decisions on collisions (since 2019); ${link("https://open-meteo.com", "Open-Meteo")} — precipitation
        at the circuits (a hint for marking wet races, CC BY 4.0).</p>
      <p><strong>Not yet included.</strong> Tyres: compounds and wear exist only in the heavy season archives of
        TracingInsights. The car level comes from its own drivers' pace, so a strong driver slightly “speeds up” the car
        in the model's eyes (half of the teammate-model skill is used as a correction).</p>`;
  }


  F1.method = Object.assign(F1.method || {}, { methodEn });
})(window.F1 = window.F1 || {});
