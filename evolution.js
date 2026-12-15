import {isBattleReserve} from './roster-recommendations.js';

const h = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};

export function evolutionPaths(data, id, seen = new Set()) {
  const key = data.forms[id] || id;
  if (seen.has(key) || !Object.hasOwn(data.paths, key)) return [];
  const visited = new Set(seen).add(key);
  return data.paths[key].flatMap(step => {
    const next = evolutionPaths(data, step.to, visited);
    return [[step], ...next.map(path => [step, ...path])];
  });
}

// Every substitution in this version of pet_evolve_item_sub_data is one for one.
export function evolutionCost(path, items, stock = {}) {
  const totals = {}, missing = {}, replacements = {};
  for (const step of path) {
    for (const [id, count] of Object.entries(step.items)) totals[id] = (totals[id] || 0) + count;
  }
  for (const [id, count] of Object.entries(totals)) {
    const deficit = Math.max(0, count - (stock[id] ?? 0));
    if (!deficit) continue;
    const alternate = items[id].alternate;
    if (alternate) replacements[alternate] = (replacements[alternate] || 0) + deficit;
    else missing[id] = deficit;
  }
  for (const [id, count] of Object.entries(replacements)) {
    const deficit = Math.max(0, count + (totals[id] || 0) - (stock[id] ?? 0));
    if (deficit) missing[id] = deficit;
  }
  return {totals, replacements, missing};
}

function comparison(before, after) {
  const box = h('div', null, 'evo-box');
  box.append(h('h3', 'Изменения формы'));
  const portraits = h('div', null, 'evo-portraits');
  for (const form of [before, after]) {
    const figure = h('figure');
    if (form?.image) {
      const img = h('img');
      img.alt = '';
      img.src = new URL(form.image, import.meta.url).href;
      figure.append(img);
    }
    figure.append(h('strong', form?.name || 'Неизвестная форма'), h('small', form?.form),
      h('small', form?.elements?.join(' · ')));
    portraits.append(figure);
  }
  box.append(portraits);
  for (const [field, label] of [['jobs', 'Работа'], ['stats', 'Базовые параметры']]) {
    const a = before?.[field], b = after?.[field];
    if (!a || !b) {
      box.append(h('p', label + ' · нет данных для сравнения.'));
      continue;
    }
    const table = h('table');
    const header = table.createTHead().insertRow();
    for (const title of [label, 'До', 'После', 'Разница']) header.append(h('th', title));
    const body = table.createTBody();
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const row = body.insertRow();
      const absent = field === 'jobs' ? 0 : null;
      const from = a[name] ?? absent, to = b[name] ?? absent;
      const delta = from === null || to === null ? null : to - from;
      row.append(h('th', name), h('td', from ?? '?'), h('td', to ?? '?'),
        h('td', delta === null ? '?' : delta > 0 ? '+' + delta : delta, delta > 0 ? 'gain' : delta < 0 ? 'loss' : ''));
    }
    box.append(table);
  }
  box.append(h('small', 'Сравнение по каталогу без индивидуальных бонусов и усилений.'));
  return box;
}

function materials(path, items, stock) {
  const box = h('div', null, 'evo-box');
  box.append(h('h3', 'Материалы на весь путь'));
  const {totals} = evolutionCost(path, items);
  const needed = new Set(Object.keys(totals));
  if (!needed.size) {
    box.append(h('p', 'По справочнику предметы не требуются.'));
    return box;
  }
  for (const id of needed) if (items[id].alternate) needed.add(items[id].alternate);
  box.append(h('p', 'Укажи запасы для расчёта. Пустое поле считается нулём.'));
  const result = h('p');
  result.setAttribute('aria-live', 'polite');
  const controls = [];
  function update() {
    if (controls.some(input => !input.validity.valid)) {
      result.textContent = 'Укажи целое число от 0 до 2 147 483 647.';
      return;
    }
    const {missing, replacements} = evolutionCost(path, items, stock);
    const describe = counts => Object.entries(counts).map(([id, n]) => items[id].name + ' × ' + n).join(', ');
    result.textContent = (Object.keys(replacements).length ? 'Для замены 1 к 1 нужен ' + describe(replacements) + '. ' : '')
      + (Object.keys(missing).length ? 'Не хватает · ' + describe(missing) : 'По введённым запасам материалов хватает.');
  }
  for (const id of needed) {
    const input = h('input');
    input.type = 'number';
    input.min = '0';
    input.max = '2147483647';
    input.placeholder = '0';
    input.value = stock[id] ?? '';
    input.oninput = () => { stock[id] = input.validity.valid ? Number(input.value) : 0; update(); };
    controls.push(input);
    const label = h('label', items[id].name + (totals[id] ? ' × ' + totals[id] : ' · замена'));
    label.append(input);
    box.append(label);
  }
  box.append(result);
  update();
  return box;
}

function build(host, pets, catalog, plan, data, selectedPetId) {
  const stock = {};
  const name = id => {
    const form = catalog.get(id);
    return form ? [form.name, form.kind === 'basic' ? '' : form.form].filter(Boolean).join(' · ') : 'Форма №' + id;
  };
  const owned = pets.filter(p => !p.missingFromSnapshot);
  const forms = [...catalog.values()].filter(f => evolutionPaths(data, f.id).length)
    .map(f => ({formId:f.id, name:f.name}));
  const tools = h('div', null, 'evo-tools');
  function control(label, tag = 'select') {
    const field = h('label', label), input = h(tag);
    field.append(input);
    tools.append(field);
    return input;
  }
  const source = control('Источник');
  source.add(new Option('Коллекция · ' + owned.length, 'owned'));
  source.add(new Option('Каталог с ветками · ' + forms.length, 'catalog'));
  if (!owned.length || selectedPetId?.formId) source.value = 'catalog';
  const query = control('Поиск', 'input');
  query.type = 'search';
  query.placeholder = 'Имя, вид или номер';
  const choice = control('Анимо');
  const route = control('Путь эволюции');
  const body = h('div', null, 'evo-body');
  host.replaceChildren(tools, body, h('small',
    'Расчёт по справочнику клиента. Открытие ветки, выполнение заданий и итоговую стоимость сверь в игре. Запасы вводятся вручную. Игра и коллекция не меняются.'));
  let found, paths;
  function show() {
    const pet = found[choice.selectedIndex], path = paths[route.selectedIndex];
    body.replaceChildren();
    if (!pet) {
      body.append(h('p', query.value ? 'Ничего не найдено.' : 'Нет записей. Выбери другой источник.'));
      return;
    }
    if (!path) {
      body.append(h('p', 'В справочнике нет подтверждённых переходов для этой формы.'));
      return;
    }
    const left = h('div', null, 'evo-column');
    const steps = h('div', null, 'evo-box');
    const level = Number.isSafeInteger(pet.level) && pet.level > 0 ? pet.level : null;
    const goal = Math.max(...path.map(s => s.level));
    steps.append(h('h3', 'Условия эволюции'), h('strong', 'Требуемый уровень · ' + goal +
      (level === null ? '' : level >= goal ? ' · достигнут' : ' · осталось повысить на ' + (goal - level))));
    if (pet.id && (isBattleReserve(pet) || ['home','team','camp','explore'].includes(pet.location)
        || plan?.workers?.includes(pet.id) || Object.values(plan?.pins || {}).includes(pet.id)))
      steps.append(h('p', 'Анимо занят или в резерве. Проверь назначение перед эволюцией.', 'loss'));
    if (Array.isArray(pet.nextForms) && !pet.nextForms.some(f => f.templateId === path[0].to))
      steps.append(h('p', 'В снимке этот переход не указан. Здесь показан путь из справочника.', 'loss'));
    let current = pet.formId;
    for (const step of path) {
      const line = h('section');
      line.append(h('strong', name(current) + ' → ' + name(step.to)), h('p', 'Уровень от ' + step.level));
      if (step.initial) line.append(h('p', 'При первой эволюции в эту форму · ' + step.initial));
      for (const condition of step.conditions) line.append(h('p', condition));
      for (const [id, count] of Object.entries(step.items)) line.append(h('p', data.items[id].name + ' × ' + count));
      steps.append(line);
      current = step.to;
    }
    left.append(steps, materials(path, data.items, stock));
    body.append(left, comparison(catalog.get(pet.formId), catalog.get(current)));
  }
  function change() {
    const pet = found[choice.selectedIndex];
    paths = pet ? evolutionPaths(data, pet.formId) : [];
    route.replaceChildren(...paths.map(path => new Option(path.map(step => name(step.to)).join(' → '))));
    route.disabled = !paths.length;
    show();
  }
  function filter() {
    const term = query.value.trim().toLowerCase().replace(/^№/, '');
    found = (source.value === 'owned' ? owned : forms).filter(p =>
      [p.name, p.id, p.formId, name(p.formId), catalog.get(p.formId)?.en].join(' ').toLowerCase().includes(term));
    found.sort((a,b) => Number(Boolean(evolutionPaths(data,b.formId).length)) - Number(Boolean(evolutionPaths(data,a.formId).length))
      || a.name.localeCompare(b.name, 'ru') || (b.level || 0) - (a.level || 0));
    choice.replaceChildren(...found.map(p => new Option((p.name !== catalog.get(p.formId)?.name ? p.name + ' · ' : '') +
      name(p.formId) + (p.id ? ' · ур. ' + (p.level ?? '?') + ' · №' + p.id : '') +
      (evolutionPaths(data,p.formId).length ? '' : ' · нет веток'))));
    choice.disabled = !found.length;
    change();
  }
  query.oninput = filter;
  source.onchange = () => { query.value = ''; filter(); };
  choice.onchange = change;
  route.onchange = show;
  filter();
  if (selectedPetId) {
    const index = found.findIndex(p => selectedPetId?.formId ? p.formId===selectedPetId.formId : p.id === selectedPetId);
    if (index >= 0) {
      choice.selectedIndex = index;
      change();
    }
  }
}

export async function renderEvolution(host, pets, catalog, plan, selectedPetId) {
  host.classList.add('evo');
  host.textContent = 'Загружаем справочник…';
  try {
    const response = await fetch(new URL('./evolution.json', import.meta.url));
    if (!response.ok) throw Error();
    build(host, pets, catalog, plan, await response.json(), selectedPetId);
  } catch {
    const retry = h('button', 'Повторить');
    retry.type = 'button';
    retry.onclick = () => renderEvolution(host, pets, catalog, plan, selectedPetId);
    host.replaceChildren(h('p', 'Не удалось открыть справочник эволюции.'), retry);
  }
}
