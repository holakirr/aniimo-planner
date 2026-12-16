import {catalogRecipes, calculateMaterials, planFormulas, readState} from './progression.js';
import {indexProduction} from './supply.js';
import {upgradeSteps, renderUpgradeSteps} from './rv-steps.js';

export function nextRVProduction(plan, data, catalog, saved) {
  const {levels, items} = data;
  const target = plan.rv + 1;
  if (!levels[target]) return null;
  const sources = indexProduction(catalog);
  const recipes = catalogRecipes(items, catalog);
  const {stock, completed} = readState(data, recipes, saved);
  const formulas = planFormulas(items, recipes, sources, plan);
  return upgradeSteps({
    levels, items, from:plan.rv, target, stock, completed, plan, sources,
    calculate:(needs, balance, external) => calculateMaterials(items, needs, balance, formulas, external),
  })[0];
}

async function load(file) {
  const response = await fetch(new URL(file, import.meta.url));
  if (!response.ok) throw new Error('Не удалось загрузить справочник для расчёта RV');
  return response.json();
}

export async function renderRVProduction(host, {plan, data, catalog} = {}) {
  [plan, data, catalog] = await Promise.all([
    plan ?? import('./base.js').then(base => base.getBasePlan()),
    data ?? load('./progression.json'),
    catalog ?? load('./buildings.json'),
  ]);
  const step = nextRVProduction(plan, data, catalog);
  host.classList.add('pg-steps');
  if (!step) {
    host.textContent = 'Для уровня после RV '+plan.rv+' в справочнике пока нет требований.';
    return;
  }
  host.replaceChildren();
  renderUpgradeSteps(host, [step], data.items, plan);
  const note = document.createElement('p');
  note.className = 'pg-note';
  note.textContent = (plan.example ? 'Расчёт по примеру базы. ' : '') +
    (Object.keys(step.before).length ? 'Для ресурсов без записи на складе принят нулевой остаток. ' :
      'Склад не заполнен. Расчёт с нулевыми запасами. ');
  const link = document.createElement('a');
  link.href = '#progression?target='+step.rv;
  link.textContent = 'Уточнить запасы и отметить выполненные условия';
  note.append(link);
  host.querySelector('.pg-step-total').after(note);
  return step;
}
