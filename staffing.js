import {getCatalogCandidates} from './roster.js';
import {canWorkAtBase, carrying, hasWorkTalent, workRank, workTalent} from './roster-recommendations.js';

let jobData;
export async function getJobs() {
  if (!jobData) {
    jobData = fetch(new URL('./staffing.json', import.meta.url)).then(response => {
      if (!response.ok) throw new Error('Справочник работ недоступен');
      return response.json();
    }).catch(error => { jobData = undefined; throw error; });
  }
  return jobData;
}

function el(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function eligibleWorkers(candidates, skill, minimum, talent) {
  return candidates.filter(pet => canWorkAtBase(pet) && workRank(pet, skill) >= minimum)
    .sort((a, b) => workRank(b, skill) - workRank(a, skill)
      || Number(hasWorkTalent(b, talent)) - Number(hasWorkTalent(a, talent))
      || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id));
}

let recipeBuildings;
function getRecipeBuildings() {
  if (!recipeBuildings) {
    recipeBuildings = fetch(new URL('./buildings.json', import.meta.url)).then(response => {
      if (!response.ok) throw new Error('Справочник построек недоступен');
      return response.json();
    }).then(data => {
      const result = new Map();
      for (const building of data.buildings) {
        for (const level of building.levels) {
          for (const recipe of level.recipes) {
            if (!result.has(recipe)) result.set(recipe, new Set());
            result.get(recipe).add(building.id);
          }
        }
      }
      return result;
    }).catch(() => { recipeBuildings = undefined; return new Map(); });
  }
  return recipeBuildings;
}

const active = new WeakMap();
export async function renderRecipeWorkers(container, recipeId, candidates, assigned=new Set()) {
  const request = {};
  active.set(container, request);
  container.replaceChildren();
  if (!recipeId) return;
  let data;
  try {
    data = await getJobs();
  } catch {
    if (active.get(container) === request) container.textContent = 'Не удалось прочитать справочник рабочих навыков.';
    return;
  }
  const ids = data.recipes[recipeId];
  if (!ids?.length) return;
  if (active.get(container) !== request) return;
  const tasks = [...ids.map(id => data.tasks[id]), ['Доставка на склад', carrying, 1]];
  const available=skill=>skill===carrying?candidates.filter(p=>!assigned.has(p.id)):candidates;
  const needsCatalog = tasks.some(([, skill, minimum]) => !eligibleWorkers(available(skill), skill, minimum).length);
  const [buildings, catalog] = await Promise.all([
    getRecipeBuildings(),
    needsCatalog ? getCatalogCandidates().catch(() => null) : null,
  ]);
  if (active.get(container) !== request) return;
  const buildingIds = buildings.get(recipeId);
  const talent = buildingIds?.size === 1 ? workTalent([...buildingIds][0]) : undefined;
  const details = document.createElement('details');
  details.className = 'staffing';
  details.append(el('summary', 'Работники для рецепта'));
  const list = document.createElement('ul');
  for (const [label, skill, minimum] of tasks) {
    const row = document.createElement('li');
    row.append(el('strong',label), el('small',skill + ' · от ур. ' + minimum));
    const taskTalent = skill === carrying ? undefined : talent;
    const eligible = eligibleWorkers(available(skill), skill, minimum, taskTalent);
    const suggestions = eligible.length ? eligible : eligibleWorkers(catalog ?? [], skill, minimum);
    const names = suggestions.slice(0, 3).map(pet => {
      const label = eligible.length ? pet.name + ' · ' + pet.id.slice(-6) : pet.name + ' · ' + pet.variant;
      const bonus = hasWorkTalent(pet, taskTalent) ? ' · ' + taskTalent + ' +20%' : '';
      return label + ' (' + workRank(pet, skill) + bonus + ')';
    });
    const text = eligible.length ? names.join(', ') : names.length
      ? 'Нет свободных кандидатов. Формы из каталога: ' + names.join(', ')
      : catalog ? 'Нет доступных кандидатов с таким навыком.' : 'Не удалось загрузить формы из каталога.';
    row.append(el('span', text));
    list.append(row);
  }
  details.append(list);
  if (needsCatalog) {
    const link = el('a','Открыть каталог и коллекцию');
    link.href = '#roster';
    details.append(link);
  }
  container.append(details);
}
