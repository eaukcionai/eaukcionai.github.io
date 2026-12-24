"use strict";

const byLithuanian = new Intl.Collator("lt").compare;
const SEARCHABLE_FROM = 10;
const chipsEl = document.getElementById("chips");
const multiSelects = Object.fromEntries(
  [...form.querySelectorAll("[data-multi]")].map((field) => [field.dataset.multi, createMultiSelect(field)]),
);

function readForm() {
  const values = Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ""));
  for (const [name, select] of Object.entries(multiSelects)) {
    if (select.selected().length) values[name] = select.selected();
  }
  return values;
}

function writeForm(values) {
  for (const [name, select] of Object.entries(multiSelects)) select.choose(values[name] ?? []);
  for (const el of form.elements) {
    if (!el.name) continue;
    const value = values[el.name] ?? "";
    // The recent file lacks some values of the full archive. Without an option the select would drop the filter.
    if (value && el.tagName === "SELECT" && ![...el.options].some((option) => option.value === value)) {
      el.add(new Option(value, value));
    }
    el.value = value;
  }
}

function optionCounts(name) {
  const { [name]: own, ...others } = readForm();
  const { sql, params } = buildWhere(others);
  const counts = new Map(
    query(`SELECT ${name} AS v, count(*) AS n FROM item_rows ${sql} GROUP BY ${name}`, params).map((r) => [r.v, r.n]),
  );
  return { values: distinctValues(name), counts };
}

function createMultiSelect(field) {
  const name = field.dataset.multi;
  const label = field.querySelector(".field-label");
  let selected = [];
  let stale = false;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "multi-button";
  const panel = document.createElement("div");
  panel.className = "multi-panel";
  panel.hidden = true;
  panel.tabIndex = -1;
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Ieškoti sąraše";
  search.setAttribute("aria-label", `${label.textContent}: ieškoti sąraše`);
  const list = document.createElement("div");
  list.className = "multi-options";
  const none = document.createElement("p");
  none.className = "note";
  none.setAttribute("role", "status");
  panel.append(search, list, none);
  field.append(button, panel);

  label.id = `${name}-label`;
  button.id = `${name}-button`;
  panel.id = `${name}-panel`;
  button.setAttribute("aria-labelledby", `${label.id} ${button.id}`);
  button.setAttribute("aria-controls", panel.id);
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-labelledby", label.id);

  function showButton() {
    if (selected.length > 1) button.textContent = `Pasirinkta: ${selected.length}`;
    else button.textContent = selected[0] ?? field.dataset.all;
    button.setAttribute("aria-expanded", String(!panel.hidden));
  }

  function showMatches() {
    const needle = fold(search.value.trim());
    let shown = 0;
    for (const row of list.children) {
      row.hidden = !row.dataset.text.includes(needle);
      if (!row.hidden) shown += 1;
    }
    none.textContent = shown ? "" : "Nieko nerasta.";
  }

  function fillOptions() {
    stale = false;
    const { values, counts } = optionCounts(name);
    const rest = values.filter((value) => !selected.includes(value)).sort(byLithuanian);
    list.replaceChildren(...[...selected].sort(byLithuanian).concat(rest).map((value) => {
      const row = document.createElement("label");
      row.className = "multi-option";
      row.dataset.text = fold(value);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = value;
      box.checked = selected.includes(value);
      const text = document.createElement("span");
      text.textContent = value;
      const count = document.createElement("span");
      count.className = "multi-count";
      count.textContent = eur.format(counts.get(value) ?? 0);
      row.append(box, ...(name === "kind" && KIND_ICONS[value] ? [icon(KIND_ICONS[value])] : []), text, count);
      return row;
    }));
    search.hidden = list.children.length <= SEARCHABLE_FROM;
    showMatches();
  }

  function open() {
    if (!db) return;
    search.value = "";
    panel.hidden = false;
    fillOptions();
    showButton();
    panel.classList.remove("align-right");
    if (panel.getBoundingClientRect().right > document.documentElement.clientWidth) panel.classList.add("align-right");
    // On a phone, focus would open the keyboard over the list.
    if (!search.hidden && matchMedia("(pointer: fine)").matches) search.focus();
  }

  function close() {
    panel.hidden = true;
    showButton();
  }

  button.addEventListener("click", () => (panel.hidden ? open() : close()));
  search.addEventListener("input", (event) => {
    event.stopPropagation();
    if (stale) fillOptions();
    else showMatches();
  });
  list.addEventListener("input", (event) => {
    const { value, checked } = event.target;
    selected = checked ? [...selected, value] : selected.filter((v) => v !== value);
    showButton();
  });
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || panel.hidden) return;
    event.preventDefault();
    close();
    button.focus();
  });
  field.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !field.contains(event.relatedTarget)) close();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && !field.contains(event.target)) close();
  });
  showButton();

  return {
    selected: () => selected,
    choose(values) {
      selected = [...values];
      showButton();
      if (panel.hidden) return;
      // Rebuilding an open list would move the rows under the pointer. The next search or opening does it.
      stale = true;
      for (const box of list.querySelectorAll("input")) box.checked = selected.includes(box.value);
    },
  };
}

const CHIP_TEXT = {
  q: (value) => `Paieška: ${value}`,
  paskirtis: (value) => `Paskirtis: ${value}`,
  price_min: (value) => `nuo ${eur.format(value)} Eur`,
  price_max: (value) => `iki ${eur.format(value)} Eur`,
  end_from: (value) => value === DEFAULT_FILTERS.end_from
    ? `Pabaiga: paskutinės ${Filters.WINDOW_DAYS} d.`
    : `Pabaiga nuo ${value}`,
  end_to: (value) => `Pabaiga iki ${value}`,
};

function chip(text, label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", () => {
    const position = [...chipsEl.children].indexOf(button);
    onClick();
    applyFilters();
    // The click replaced every chip, so keyboard focus needs a new place. Not "clear all", where a second Enter would clear the rest.
    const left = chipsEl.querySelectorAll("button:not(.clear)");
    (left[Math.min(position, left.length - 1)] ?? countEl).focus({ preventScroll: true });
  });
  return button;
}

function renderChips(f) {
  const noWindow = skipsWindow(f);
  const shown = Filters.filterEntries(f).filter(([name]) => !(noWindow && name === "end_from"));
  const key = JSON.stringify(shown);
  if (chipsEl.dataset.shown === key) return;
  chipsEl.dataset.shown = key;
  const chips = shown.map(([name, value]) => {
    const text = CHIP_TEXT[name]?.(value) ?? value;
    return chip(`${text} ✕`, `Pašalinti filtrą: ${text}`, () => writeForm(Filters.withoutFilter(readForm(), name, value)));
  });
  if (chips.length > 1) {
    const clear = chip("Išvalyti viską", "Išvalyti visus filtrus", () => writeForm({}));
    clear.className = "clear";
    chips.push(clear);
  }
  chipsEl.replaceChildren(...chips);
  chipsEl.hidden = chips.length === 0;
}
