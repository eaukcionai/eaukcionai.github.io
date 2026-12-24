"use strict";

function itemCount(auctionId) {
  // Every item on the auction, including ones the filter hides, so a lot price is not treated as one sibling's price.
  if (!itemCountByAuction) {
    itemCountByAuction = new Map(
      query("SELECT auction_id, count(*) AS n FROM items GROUP BY auction_id").map((row) => [row.auction_id, row.n]),
    );
  }
  return itemCountByAuction.get(auctionId) ?? 1;
}

function inWindow(obs, f) {
  if (Watch.skipDefaultWindow(watchOnly, f.end_from, f.end_to, DEFAULT_FILTERS.end_from)) return true;
  if (f.end_from && (!obs.endDay || obs.endDay < f.end_from)) return false;
  if (f.end_to && (!obs.endDay || obs.endDay > f.end_to)) return false;
  return true;
}

function loadObservations(f) {
  const { sql, params } = buildWhere(f, { dates: false });
  return query(
    "SELECT auction_id, status, type, end_date, municipality, settlement, subtype, share_sold, area_m2, starting_price_eur, highest_bid_eur"
      + ` FROM item_rows ${sql}`,
    params,
  ).map((row) => AuctionStats.observe(row, itemCount(row.auction_id)));
}

function money(value) {
  return value == null ? "–" : eur.format(value);
}

function rate(value) {
  return value == null ? "–" : pct.format(value);
}

function wonText(wonRate, won, decided) {
  return wonRate == null ? "–" : `${rate(wonRate)} (${won}/${decided})`;
}

const TIP = {
  items: "Objektų skaičius po dabartiniais filtrais. Viena eilutė yra vienas objektas.",
  auctions: "Skirtingi aukcionai. Keli to paties aukciono objektai skaičiuojami vieną kartą.",
  live: "Būsena Paskelbtas, Paskelbtos, Vykstančios arba Vykstantis.",
  wonRate: "Įvykusios, padalinta iš įvykusių ir neįvykusių. Atšaukti ir gyvi neįeina. Įvykusios apima Įvykęs, Baigtas ir Baigtos.",
  cancelled: "Būsena Atšauktos, įskaitant Atšauktas.",
  starting: "Pradinės kainos mediana. Viena reikšmė vienam aukcionui.",
  achieved: "Didžiausios kainos mediana. Tik įvykę aukcionai, kurių pradinė kaina didesnė už nulį.",
  premium: "Didžiausios ir pradinės kainos santykio mediana, minus 1. Tik įvykę aukcionai.",
  atStart: "Įvykusių dalis, kurių didžiausia kaina lygi pradinei.",
  soon: "Gyvi aukcionai, kurių pabaiga yra per 7 dienas nuo archyvo atnaujinimo datos.",
  subtype: "Turto potipis.",
  askingM2: "Pradinė kaina, padalinta iš ploto. Tik vienas objektas, dalis 1/1, plotas didesnis už nulį.",
  achievedM2: "Didžiausia kaina, padalinta iš ploto. Tos pačios sąlygos, ir tik įvykęs aukcionas.",
  period: "Pabaigos data. Savaitė prasideda pirmadienį. Mėnuo yra kalendorinis.",
  timeAuctions: "Aukcionai, kurių pabaiga patenka į šį laikotarpį ir į dabartinius filtrus.",
  place: "Savivaldybė arba vietovė, paimta iš adreso pradžios.",
  placeAuctions: "Visi laikotarpiai. Kiti filtrai galioja, pabaigos datos filtras ne.",
  placeLive: "Gyvi iš dabartinių filtrų, įskaitant pabaigos datą.",
  placeWon: "Įvykusių dalis iš visų laikų šioje vietoje. Datos filtras negalioja.",
  placeAchievedM2: "Įvykusių Eur/m² mediana iš visų laikų. Datos filtras negalioja.",
  placeAskingM2: "Gyvų pradinės Eur/m² mediana iš dabartinių filtrų.",
  gap: "Skelbiama Eur/m², padalinta iš pasiektos, minus 1. Neigiama reiškia pigiau už įvykusius.",
  rounds: "Gyvų aukcionų skaičius pagal tipą, pavyzdžiui Pirmosios ar Pakartotinis.",
};

const tip = document.createElement("div");
tip.className = "tip";
tip.id = "metric-tip";
tip.setAttribute("role", "tooltip");
tip.hidden = true;
document.body.append(tip);
let tipTarget = null;
document.addEventListener("click", (event) => {
  if (tipTarget && !tipTarget.contains(event.target)) hideTip();
});

function hideTip() {
  tip.hidden = true;
  if (tipTarget) tipTarget.removeAttribute("aria-describedby");
  tipTarget = null;
}

function showTip(el, text, { place = "auto", maxWidth = 280 } = {}) {
  if (tipTarget && tipTarget !== el) tipTarget.removeAttribute("aria-describedby");
  tipTarget = el;
  el.setAttribute("aria-describedby", tip.id);
  tip.hidden = false;
  tip.textContent = text;
  const rect = el.getBoundingClientRect();
  const width = Math.min(maxWidth, window.innerWidth - 16);
  tip.style.maxWidth = `${width}px`;
  tip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  tip.style.top = "0px";
  const above = rect.top - tip.offsetHeight - 6;
  const below = rect.bottom + 6;
  const top = place === "above"
    ? (above >= 8 ? above : below)
    : (below + tip.offsetHeight > window.innerHeight - 8 ? above : below);
  tip.style.top = `${Math.max(8, top)}px`;
}

function bindTip(el, text, { focusable = true, toggleOnClick = true, place = "auto", maxWidth = 280, keepWhileFocused = false, hideOnChange = false } = {}) {
  if (focusable) {
    el.classList.add("metric");
    el.tabIndex = 0;
  }
  const show = () => showTip(el, text, { place, maxWidth });
  el.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "touch") show();
  });
  el.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "touch") return;
    if (keepWhileFocused && document.activeElement === el) return;
    hideTip();
  });
  el.addEventListener("focus", show);
  el.addEventListener("blur", hideTip);
  if (hideOnChange) el.addEventListener("change", hideTip);
  if (!toggleOnClick) return;
  el.addEventListener("click", (event) => {
    event.stopPropagation();
    if (tip.hidden || tipTarget !== el) show();
    else hideTip();
  });
}

function card(value, label, definition) {
  const div = document.createElement("div");
  div.className = "card";
  const strong = document.createElement("b");
  strong.textContent = value;
  const span = document.createElement("span");
  span.textContent = label;
  bindTip(span, definition);
  div.append(strong, span);
  return div;
}

function choice(options, current, onPick) {
  const span = document.createElement("span");
  span.className = "views";
  for (const [id, label] of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-pressed", String(id === current));
    button.addEventListener("click", () => onPick(id));
    span.append(button);
  }
  return span;
}

function statsTable(headers, rows) {
  const table = document.createElement("table");
  const head = document.createElement("tr");
  for (const header of headers) {
    const th = document.createElement("th");
    bindTip(th, header.tip);
    th.textContent = header.label;
    head.append(th);
  }
  const thead = document.createElement("thead");
  thead.append(head);
  const tbody = document.createElement("tbody");
  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = headers.length;
    td.textContent = "Nėra duomenų.";
    tr.append(td);
    tbody.append(tr);
  }
  for (const cells of rows) {
    const tr = document.createElement("tr");
    cells.forEach((value, index) => {
      const td = document.createElement("td");
      const header = headers[index];
      td.dataset.label = header.label;
      bindTip(td, header.tip, { focusable: false });
      if (index > 0) td.className = "num";
      td.textContent = value ?? "–";
      tr.append(td);
    });
    tbody.append(tr);
  }
  table.append(thead, tbody);
  return table;
}

function section(title, note, controls, table) {
  const wrap = document.createElement("section");
  const head = document.createElement("div");
  head.className = "stat-head";
  const heading = document.createElement("h2");
  heading.textContent = title;
  head.append(heading, controls);
  const caption = document.createElement("p");
  caption.className = "note";
  caption.textContent = note;
  wrap.append(head, caption, table);
  return wrap;
}

function col(label, tipText) {
  return { label, tip: tipText };
}

function renderStats(f) {
  hideTip();
  for (const nav of pagers) nav.hidden = true;
  const market = loadObservations(f);
  const current = market.filter((obs) => inWindow(obs, f));
  const asOf = (query("SELECT max(last_fetched) AS t FROM auctions")[0].t || "").slice(0, 10);
  const summary = AuctionStats.summarize(current, asOf);
  // A median over land and flats together means nothing, so Eur/m² needs exactly one subtype.
  const showM2 = f.subtype?.length === 1;
  countEl.textContent = items(summary.items);
  const root = document.createElement("div");
  root.className = "stats";

  const cards = document.createElement("div");
  cards.className = "cards";
  cards.append(
    card(String(summary.items), "Objektai", TIP.items),
    card(String(summary.auctions), "Aukcionai", TIP.auctions),
    card(String(summary.live), "Gyvi", TIP.live),
    card(wonText(summary.wonRate, summary.won, summary.decided), "Įvykusių dalis", TIP.wonRate),
    card(String(summary.cancelled), "Atšaukta", TIP.cancelled),
    card(money(summary.startingMedian), "Pradinė kaina, mediana", TIP.starting),
    card(money(summary.achievedMedian), "Pasiekta kaina, mediana", TIP.achieved),
    card(summary.premiumMedian == null ? "–" : rate(summary.premiumMedian - 1), "Antkainis, mediana", TIP.premium),
    card(rate(summary.soldAtStart), "Parduota už pradinę", TIP.atStart),
    card(String(summary.endingWithin7Days), "Baigiasi per 7 dienas", TIP.soon),
  );
  root.append(cards);

  const m2Headers = [col("Potipis", TIP.subtype), col("Pradinė, Eur/m²", TIP.askingM2), col("Pasiekta, Eur/m²", TIP.achievedM2)];
  const m2Rows = summary.eurM2.map((row) => [row.subtype, formatPerM2(row.askingMedian), formatPerM2(row.achievedMedian)]);
  root.append(section(
    "Eur/m²",
    "Vienas objektas, parduodamas visas. Pasiekta kaina tik įvykusiems.",
    document.createElement("span"),
    statsTable(m2Headers, m2Rows),
  ));

  if (summary.rounds.length) {
    const rounds = document.createElement("p");
    rounds.className = "rounds";
    const roundsLabel = document.createElement("span");
    roundsLabel.textContent = "Gyvi pagal etapą.";
    bindTip(roundsLabel, TIP.rounds);
    rounds.append(roundsLabel, ` ${summary.rounds.map((round) => `${round.type} ${round.n}`).join(", ")}.`);
    root.append(rounds);
  }

  const timeHeaders = [
    col("Laikotarpis", TIP.period),
    col("Aukcionai", TIP.timeAuctions),
    col("Įvyko", TIP.wonRate),
    col("Pradinė", TIP.starting),
    col("Pasiekta", TIP.achieved),
    col("Antkainis", TIP.premium),
  ];
  if (showM2) timeHeaders.push(col("Pradinė, Eur/m²", TIP.askingM2), col("Pasiekta, Eur/m²", TIP.achievedM2));
  const timeRows = AuctionStats.byTime(current, grain).map((row) => {
    const cells = [
      row.period,
      String(row.auctions),
      wonText(row.wonRate, row.won, row.decided),
      money(row.startingMedian),
      money(row.achievedMedian),
      row.premiumMedian == null ? "–" : rate(row.premiumMedian - 1),
    ];
    if (showM2) cells.push(formatPerM2(row.askingMedian), formatPerM2(row.achievedM2Median));
    return cells;
  });
  root.append(section(
    "Pagal laiką",
    "Pagal pabaigos datą, su tais pačiais filtrais. Eur/m² atsiranda pasirinkus vieną potipį.",
    choice([["day", "Diena"], ["week", "Savaitė"], ["month", "Mėnuo"]], grain, (next) => {
      grain = next;
      render();
    }),
    statsTable(timeHeaders, timeRows),
  ));

  const placeHeaders = [
    col("Vieta", TIP.place),
    col("Aukcionai", TIP.placeAuctions),
    col("Gyvi", TIP.placeLive),
    col("Įvyko", TIP.placeWon),
  ];
  if (showM2) {
    placeHeaders.push(
      col("Pasiekta, Eur/m²", TIP.placeAchievedM2),
      col("Skelbiama, Eur/m²", TIP.placeAskingM2),
      col("Skirtumas", TIP.gap),
    );
  }
  const placeRows = AuctionStats.byPlace(market, current, placeLevel, showM2).map((row) => {
    const cells = [row.place, String(row.auctions), String(row.live), wonText(row.wonRate, row.won, row.decided)];
    if (showM2) cells.push(formatPerM2(row.achievedMedian), formatPerM2(row.liveAskingMedian), rate(row.gap));
    return cells;
  });
  root.append(section(
    "Pagal vietą",
    "Įvykusių dalis ir pasiekta kaina yra iš visų laikų. Gyvi ir skelbiama kaina yra iš dabartinių filtrų. Pigiausios vietos viršuje, kai pasirinktas vienas potipis.",
    choice([["municipality", "Savivaldybė"], ["settlement", "Vietovė"]], placeLevel, (next) => {
      placeLevel = next;
      render();
    }),
    statsTable(placeHeaders, placeRows),
  ));
  results.replaceChildren(root);
}
