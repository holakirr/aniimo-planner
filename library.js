import {decodeLayoutCode, encodeLayoutCode, maxCodeLength} from './library-code.js';
import {drawLayoutPreview} from './rv-layout.js';

const storagePrefix = 'aniimo.companion.layout-library.v1.';
const maxNameLength = 80;
const maxEntries = 100;

function element(tag, label) {
  const node = document.createElement(tag);
  if (label !== undefined) node.textContent = label;
  return node;
}

function button(label, action) {
  const node = element('button', label);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function field(label, input) {
  const node = element('label');
  node.className = 'layout-library-field';
  node.append(element('span', label), input);
  return node;
}

function actions(...buttons) {
  const group = element('div');
  group.className = 'layout-library-actions';
  group.append(...buttons);
  return group;
}

function dialog(title) {
  const css = new URL('./library.css', import.meta.url).href;
  if (!document.querySelector('link[data-layout-library]')) {
    const link = element('link');
    link.rel = 'stylesheet';
    link.href = css;
    link.dataset.layoutLibrary = '';
    document.head.append(link);
  }
  const box = element('dialog');
  box.className = 'rv-layout-picker layout-library';
  box.setAttribute('aria-label', title);
  const header = element('header');
  header.append(element('h2', title), button('Закрыть', () => box.close()));
  box.append(header);
  box.addEventListener('close', () => box.remove(), {once: true});
  return box;
}

function showDialog(box) {
  document.body.append(box);
  box.showModal();
}

export function showLayoutConfirmation(layout, catalog, apply) {
  const box = dialog('Предпросмотр схемы');
  const buildings = new Map(catalog.buildings.map(building => [building.id, building]));
  const map = element('div');
  map.className = 'rv-layout-preview';
  map.setAttribute('aria-hidden', 'true');
  drawLayoutPreview(map, layout.items, buildings);

  const groups = new Map();
  for (const item of layout.items) {
    const building = buildings.get(item.buildingId);
    const recipe = catalog.recipes[item.recipeId]?.name;
    const label = building.name + ' · ур. ' + item.level + (recipe ? ' · ' + recipe : '');
    groups.set(label, (groups.get(label) || 0) + 1);
  }
  const details = element('details');
  const list = element('ul');
  for (const [label, count] of groups) list.append(element('li', label + ' × ' + count));
  details.append(element('summary', 'Список построек и рецептов'), list);
  const accept = button('Заменить расстановку', () => {
    if (apply(layout.rv, layout.items)) box.close();
    else {
      accept.disabled = true;
      status.textContent = 'Черновик изменился. Открой предпросмотр заново.';
    }
  });
  accept.className = 'primary';
  const status = element('p');
  status.setAttribute('role', 'status');
  box.append(element('p', 'RV ' + layout.rv + ' · Построек: ' + layout.items.length), map);
  box.append(element('p',layout.note || 'Состав анимо сохранится, закрепления за постройками сбросятся.'));
  if (groups.size) box.append(details);
  box.append(element('p', 'При применении схемы текущая расстановка будет заменена.'),
    actions(accept, button('Отмена', () => box.close())), status);
  showDialog(box);
}

function entries() {
  const result = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(storagePrefix)) continue;
    try {
      const entry = JSON.parse(localStorage.getItem(key));
      if (typeof entry?.name === 'string') result.push({key, name: entry.name, layout: entry.layout});
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export function openLayoutLibrary(snapshot, validate, preview) {
  const box = dialog('Библиотека схем');
  const status = element('p');
  status.setAttribute('role', 'status');
  const name = element('input');
  name.maxLength = maxNameLength;
  const selector = element('select');
  const code = element('textarea');
  code.rows = 3;
  code.maxLength = maxCodeLength;
  code.spellcheck = false;
  code.autocapitalize = 'off';

  function perform(action) {
    return () => {
      status.textContent = '';
      try { action(); }
      catch (error) {
        status.textContent = error instanceof DOMException
          ? 'Браузер не смог открыть или сохранить схемы. Проверь доступ к локальному хранилищу.'
          : error.message;
      }
    };
  }
  function refresh(key = selector.value) {
    const saved = entries();
    selector.replaceChildren(...saved.map(entry => new Option(entry.name, entry.key)));
    if (saved.some(entry => entry.key === key)) selector.value = key;
    if (!saved.length) selector.add(new Option('Сохранённых схем пока нет', ''));
    selector.disabled = open.disabled = rename.disabled = remove.disabled = shareSaved.disabled = !saved.length;
  }
  function selected() {
    const entry = entries().find(entry => entry.key === selector.value);
    if (!entry) {
      refresh();
      throw new Error('Этой схемы больше нет в библиотеке.');
    }
    return entry;
  }
  function readName() {
    const value = name.value.trim();
    if (!value) {
      name.focus();
      throw new Error('Введи название схемы.');
    }
    return value;
  }
  function writeCode(layout) {
    validate(layout);
    code.value = encodeLayoutCode(layout);
    code.focus();
    code.select();
    status.textContent = 'Код выделен. Скопируй его и отправь получателю.';
  }

  const save = button('Сохранить текущую схему', perform(() => {
    const title = readName();
    const layout = snapshot();
    validate(layout);
    if (entries().length >= maxEntries) throw new Error('В библиотеке уже 100 схем.');
    const key = storagePrefix + crypto.randomUUID();
    localStorage.setItem(key, JSON.stringify({name: title, layout}));
    name.value = '';
    refresh(key);
    status.textContent = 'Схема сохранена в этом браузере.';
  }));
  const closeLibrary = () => box.close();
  const open = button('Предпросмотр', perform(() => preview(selected().layout, closeLibrary)));
  const rename = button('Переименовать', perform(() => {
    const entry = selected();
    const title = readName();
    localStorage.setItem(entry.key, JSON.stringify({name: title, layout: entry.layout}));
    name.value = '';
    refresh(entry.key);
    status.textContent = 'Название сохранено.';
  }));
  const remove = button('Удалить', perform(() => {
    const entry = selected();
    if (!confirm('Удалить схему «' + entry.name + '» из библиотеки?')) return;
    localStorage.removeItem(entry.key);
    refresh();
    status.textContent = 'Схема удалена из библиотеки.';
  }));
  const shareSaved = button('Код выбранной схемы', perform(() => writeCode(selected().layout)));
  const shareCurrent = button('Код текущей схемы', perform(() => writeCode(snapshot())));
  const readCode = button('Предпросмотр кода', perform(() => preview(decodeLayoutCode(code.value), closeLibrary)));
  const copy = button('Скопировать код', async () => {
    if (!code.value) {
      code.focus();
      return;
    }
    try {
      await navigator.clipboard.writeText(code.value);
      status.textContent = 'Код скопирован.';
    } catch {
      code.focus();
      code.select();
      status.textContent = 'Код выделен. Скопируй его вручную.';
    }
  });

  const local = element('section');
  local.append(field('Сохранённые схемы', selector), actions(open, shareSaved, remove),
    field('Название схемы', name), actions(save, rename));
  const sharing = element('section');
  sharing.append(field('Код для обмена', code), actions(shareCurrent, copy, readCode));
  selector.disabled = open.disabled = rename.disabled = remove.disabled = shareSaved.disabled = true;
  box.append(local, sharing, status);
  showDialog(box);
  perform(refresh)();
  const onStorage = event => {
    if (event.key === null || event.key.startsWith(storagePrefix)) perform(refresh)();
  };
  window.addEventListener('storage', onStorage);
  box.addEventListener('close', () => window.removeEventListener('storage', onStorage), {once: true});
}
