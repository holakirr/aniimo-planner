import {gameVaultLayout} from './gamevault-layout.js';
import {limits} from './crew.js';
import {openLayoutLibrary, showLayoutConfirmation} from './library.js';

const format = 'aniimo-companion-layout';
const fields = ['buildingId', 'level', 'x', 'z', 'rotation', 'recipeId'];

function serialize(plan) {
  return {
    format, version: 1, rv: plan.rv,
    items: plan.items.map(item => Object.fromEntries(fields.map(key => [key, item[key]])))
  };
}

// The placement table ends at RV 9 for these three types. Existing copies
// occur on later maps. Accept at most the last documented count on import.
export function importLimit(building,rv) {
  const historical = ['1030001','1030002','1050000'].includes(building.id);
  return historical && rv>9 && !building.limits[rv-1] ? building.limits[8] : building.limits[rv-1];
}

function readLayout(data, catalog, positionIssue) {
  if (data?.format !== format || data.version !== 1 || !Number.isInteger(data.rv)
      || data.rv < 1 || data.rv > limits.length || !Array.isArray(data.items) || data.items.length > 2000) {
    throw new Error('Не удалось прочитать схему. Проверь её формат и уровень RV.');
  }
  const counts = new Map();
  const items = [];
  for (const [index, raw] of data.items.entries()) {
    const building = catalog.buildings.find(b => b.id === raw?.buildingId);
    const level = building?.levels.find(l => l.level === raw.level);
    if (!level || level.rv > data.rv || ![0,90,180,270].includes(raw.rotation)
        || ![raw.x, raw.z].every(n => Number.isFinite(n) && Number.isInteger(n * 4))
        || (raw.recipeId !== '' && !level.recipes.includes(raw.recipeId))) {
      throw new Error('Проверь постройку №' + (index + 1) + ' в схеме. Уровень, координаты или рецепт недоступны.');
    }
    const count = (counts.get(building.id) || 0) + 1;
    if (count > importLimit(building,data.rv)) throw new Error('В схеме превышен лимит RV для «' + building.name + '».');
    counts.set(building.id, count);
    const item = Object.fromEntries(fields.map(key => [key, raw[key]]));
    item.instanceId = crypto.randomUUID();
    const issue = positionIssue(item, items);
    if (issue) throw new Error(building.name + '. ' + issue);
    items.push(item);
  }
  return items;
}

export function parseLayout(data, catalog, positionIssue) {
  const layout = data?.f==='aniimo-homeland-layout'
    ? gameVaultLayout(data,new Map(catalog.buildings.map(b=>[b.id,b]))) : data;
  return {rv:layout?.rv, items:readLayout(layout,catalog,positionIssue),
    note:layout===data ? '' : layout.note};
}

export function layoutFileControls(plan, catalog, replace, status, positionIssue) {
  const box = document.createElement('span');
  box.className = 'layout-files';
  const validate = data => ({rv: data?.rv, items: readLayout(data, catalog, positionIssue)});
  const preview = (data, onApplied) => {
    const layout = parseLayout(data, catalog, positionIssue);
    if (!box.isConnected) throw new Error('Черновик изменился. Открой схему заново.');
    showLayoutConfirmation(layout, catalog, (rv, items) => {
      if (!box.isConnected) return false;
      if(replace(rv, items)===false)return false;
      onApplied?.();
      return true;
    });
  };
  const save = document.createElement('button');
  save.type = 'button';
  save.textContent = 'Скачать схему';
  save.onclick = () => {
    const blob = new Blob([JSON.stringify(serialize(plan), null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'aniimo-rv' + plan.rv + '-layout.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = 'Открыть схему';
  const input = document.createElement('input');
  input.hidden = true;
  input.type = 'file';
  input.accept = '.json,application/json';
  open.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error('Файл схемы должен быть меньше 1 МБ.');
      const data = JSON.parse(await file.text());
      if (box.isConnected) preview(data);
    } catch (error) {
      if (box.isConnected) status(error instanceof SyntaxError ? 'Файл повреждён. Выбери сохранённую схему JSON.' : error.message);
    } finally { input.value = ''; }
  };
  const library = document.createElement('button');
  library.type = 'button';
  library.textContent = 'Библиотека схем';
  library.onclick = () => openLayoutLibrary(() => serialize(plan), validate, preview);
  box.append(library, save, open, input);
  return box;
}
