import {formatDuration, productionSummary} from './production.js';

const format = new Intl.NumberFormat('ru-RU');
const rateFormat = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const normalize = text => text.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ');

export function indexProduction(catalog) {
  const sources = new Map();
  for (const building of catalog.buildings) {
    for (const level of building.levels) {
      for (const recipeId of level.recipes) {
        const recipe = catalog.recipes[recipeId];
        for (const [name, amount] of recipe?.outputs || []) {
          const key = normalize(name);
          if (!sources.has(key)) sources.set(key, []);
          sources.get(key).push({ building, level, recipeId, recipe, amount });
        }
      }
    }
  }
  return sources;
}

// Each recommendation is independent. A suitable machine may serve several
// missing ingredients in sequence, but its capacity is never counted as parallel.
export function productionFor(name, sources, plan, recipeId) {
  const optionsForItem = sources.get(normalize(name)) || [];
  const routes = recipeId ? optionsForItem.filter(route => route.recipeId === recipeId) : optionsForItem;
  const placed = new Map();
  const seen = new Set();
  for (const item of plan.items) {
    if (!item || typeof item.instanceId !== 'string' || seen.has(item.instanceId)) continue;
    seen.add(item.instanceId);
    if (!placed.has(item.buildingId)) placed.set(item.buildingId, []);
    placed.get(item.buildingId).push(item);
  }
  const active = [];
  const available = [];
  const upgrades = [];
  const builds = [];
  for (const route of routes) {
    const { building, level, recipeId } = route;
    const instances = placed.get(building.id) || [];
    for (const item of instances) {
      if (item.level === level.level && level.rv <= plan.rv) {
        const entry = { ...route, item };
        if (item.recipeId === recipeId) active.push(entry);
        else available.push(entry);
      } else if (item.level < level.level) upgrades.push({ ...route, item });
    }
    const earliest = building.limits.findIndex((limit, index) => index + 1 >= level.rv && limit > instances.length);
    if (earliest !== -1) builds.push({ ...route, requiredRV: earliest + 1 });
  }
  if (active.length) return { type: 'active', entries: active };
  if (available.length) {
    available.sort((a,b) => Number(Boolean(a.item.recipeId)) - Number(Boolean(b.item.recipeId)) || b.amount - a.amount);
    const first = available[0];
    const idle = available.filter(entry => !entry.item.recipeId && entry.recipeId === first.recipeId);
    return { type: 'switch', entries: idle.length ? idle : [first] };
  }
  // Prefer existing facilities when equally accessible at the current RV.
  const options = [
    ...upgrades.map(route => ({ ...route, type: 'upgrade', requiredRV: route.level.rv })),
    ...builds.map(route => ({ ...route, type: 'build' })),
  ].sort((a,b) => Math.max(plan.rv,a.requiredRV) - Math.max(plan.rv,b.requiredRV)
      || Number(a.type === 'build') - Number(b.type === 'build')
      || a.level.level - b.level.level || b.amount - a.amount);
  if (!options.length) return { type: routes.length ? 'limit' : 'external', entries: [] };
  return { type: options[0].type, entries: [options[0]] };
}

function element(tag, text, className) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (className) e.className = className;
  return e;
}

export function renderSupply(root, rows, items, sources, plan, {workloadRate, upgradeSeconds, unlockBy} = {}) {
  const label = plan.example ? 'Пример расстановки' : 'Твоя расстановка';
  root.replaceChildren(element('h2','Где производить'), element('p',label + ' · RV ' + plan.rv,'muted'));
  const summary = productionSummary(rows,
    ({id, recipe}) => productionFor(items[id].name, sources, plan, recipe?.recipeId), workloadRate);
  const coins = summary.stages.find(stage => stage.route.type === 'currency');
  const stages = summary.stages.filter(stage => stage !== coins);
  if (!stages.length && !coins) root.append(element('p','Запасов материалов хватает.'));
  if (coins) root.append(element('p','Не хватает монет дома · ' + format.format(coins.missing), 'pg-blocker'));
  if (!stages.length) return;

  const overview = element('div', '', 'pg-production-overview');
  if (summary.blocked.some(stage => stage !== coins)) {
    overview.append(element('p','Нужны постройки или материалы извне.','pg-blocker'));
  }
  if (summary.untimed.length) {
    overview.append(element('p', 'Без оценки времени · ' + format.format(summary.untimed.length) + ' поз.'));
  }
  if (summary.seconds > 0) {
    const complete = !summary.blocked.length && !summary.untimed.length;
    const timeLabel = complete ? 'Последовательный выпуск' : 'Оценённые этапы';
    overview.append(element('p', timeLabel + ' · ' + formatDuration(summary.seconds)));
    if (complete && upgradeSeconds) {
      overview.append(element('p', 'С таймером повышения · ' + formatDuration(summary.seconds + upgradeSeconds)));
    }
    overview.append(element('p','Самый долгий из оценённых этапов · ' + items[summary.slowest.id].name +
      ' · ' + formatDuration(summary.slowest.stageSeconds)));
  }
  root.append(overview);

  const list = element('ul', '', 'pg-supply-list');
  for (const stage of stages) {
    const {id, missing, recipe: selectedFormula, batches, route: rec} = stage;
    const li = element('li');
    li.append(element('strong',items[id].name + ' × ' + format.format(missing)));
    if (selectedFormula && batches) {
      const produced = batches * selectedFormula.yield;
      const excess = produced > missing ? ' · остаток ' + format.format(produced - missing) : '';
      li.append(element('span',format.format(batches) + ' цикл. · выпуск ' + format.format(produced) + excess));
    }
    if (stage.timer !== null) li.append(element('span','Таймер цикла · ' + formatDuration(stage.timer)));
    if (stage.workload !== null) li.append(element('span','Работа за цикл · ' + format.format(stage.workload) + ' ед.'));
    if (stage.stageSeconds !== null) {
      const perHour = 3600 / stage.secondsPerCycle * stage.stations.length * selectedFormula.yield;
      const rate = perHour < 0.01 ? '< 0,01' : rateFormat.format(perHour);
      li.append(element('span','≈ ' + rate + ' шт./ч · этап ' + formatDuration(stage.stageSeconds)));
    }
    if (!rec.entries.length) {
      li.append(element('span',rec.type === 'limit' ? 'Проверь лимит построек в плане.' : 'Получить отдельно. В расстановке и справочнике нет источника.'));
    }
    for (const { item, building, level, recipe, amount, requiredRV } of rec.entries) {
      const row = element('div','','pg-supply-option');
      let action;
      if (rec.type === 'active') action = 'Рецепт уже выбран';
      if (rec.type === 'switch') action = item.recipeId ? 'Можно сменить рецепт' : 'Можно назначить рецепт';
      if (rec.type === 'upgrade') action = 'Улучшить до ур. ' + level.level;
      if (rec.type === 'build') action = 'Поставить постройку ур. ' + level.level;
      const link = item ? element('a') : element('span');
      link.textContent = building.name + (item ? ' · ур. ' + item.level + ' · X ' + item.x + ', Z ' + item.z : '');
      if (item) link.href = '#base?' + new URLSearchParams({facility:item.instanceId});
      row.append(link,element('span', action + (requiredRV > plan.rv ? ' при RV ' + requiredRV : '') +
        ' · ' + recipe.name + ' · ' + format.format(amount) + ' за цикл'));
      if (requiredRV > plan.rv && requiredRV >= unlockBy) {
        row.append(element('small','Недоступно до целевого RV. Нужен другой источник.', 'pg-blocker'));
      }
      li.append(row);
    }
    const values = [];
    if (stage.outputValue !== null) values.push('выпуск ' + format.format(stage.outputValue));
    if (stage.inputValue !== null && Object.keys(selectedFormula.inputs).length) {
      values.push('сырьё ' + format.format(stage.inputValue));
    }
    if (values.length) {
      li.append(element('small','Базовая стоимость продажи, монеты дома · ' + values.join(' · '), 'pg-sale-value'));
    }
    list.append(li);
  }
  root.append(list,element('p','Оценка ведёт рецепты по очереди и делит целые циклы между подходящими постройками. Скорость рабочих циклов задаётся одинаковой для всех построек. Оценка учитывает время циклов. Базовая стоимость выпуска включает побочные продукты.','pg-note'));
}
