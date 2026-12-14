import {validPins} from './pins.js';
import {calculateMaterials, catalogRecipes, orderRecipe} from './progression.js';
import {homeCoinPrices} from './production-data.js';

// Client recipe IDs with unlock conditions, drawings or seasonal windows.
// The static plan cannot establish these requirements for a new assignment.
const restricted = new Set((
  '4020085 4020086 4020088 4020089 4001084 4001085 4020087 4010266 4010267 4010263 4010265 4010264 4010260 4010261 4010262 4010249 4010258 4010259 4010257 4010268 ' +
  '4001066 4001067 4001068 4001074 4001075 4010006 4010030 4010093 4010102 4010140 ' +
  '4010146 4010147 4010148 4010149 4010150 4010151 4010166 4010212 4010223 4010224 ' +
  '4010225 4010226 4010227 4010228 4010229 4010230 4010231 ' +
  '4020033 4020035 4020043 4020044 4020052 4020054 4020055 4020056 4020057 4020059 ' +
  '4020060 4020061 4020062 4020063 4020064 4020065 4020066 4020067 4020068 4020069 ' +
  '4020070 4020071 4020072 4020073 4020074 4020075 4020076 4020077 4020078 4020081 ' +
  '4020082 4020083 4020084'
).split(' '));
export function canSelectRecipe(recipeId, currentRecipeId) {
  return recipeId === currentRecipeId || !restricted.has(recipeId);
}
const number = new Intl.NumberFormat('ru-RU');
const goals = new Set(['rv', 'product', 'income', 'economy', 'balanced']);

function recipeValue(quantities) {
  let total = 0;
  for (const [id, quantity] of Object.entries(quantities)) {
    if (!Object.hasOwn(homeCoinPrices, id)) return null;
    total += homeCoinPrices[id] * quantity;
  }
  return total;
}

function describeRecipes(formulas) {
  const values = new Map();
  for (const recipes of formulas.values()) {
    for (const recipe of recipes) {
      if (values.has(recipe.recipeId)) continue;
      values.set(recipe.recipeId, {
        primary: recipe.primary,
        inputs: Object.values(recipe.inputs).reduce((sum, amount) => sum + amount, 0),
        inputValue: recipeValue(recipe.inputs),
        outputValue: recipeValue(recipe.outputAmounts),
      });
    }
  }
  return values;
}

function availableRecipes(items, catalog, rv, values) {
  const buildings = new Map(catalog.buildings.map(building => [building.id, building]));
  return items.map(({buildingId, level, recipeId}) => {
    const row = buildings.get(buildingId)?.levels.find(entry => entry.level === level && entry.rv <= rv);
    const valid = [...new Set(row?.recipes || [])].filter(id => values.has(id));
    return {
      valid,
      choices: valid.filter(id => canSelectRecipe(id, recipeId)),
    };
  });
}

export function availableProducts(plan, {catalog, progress}) {
  const formulas = catalogRecipes(progress.items, catalog);
  const known = new Set([...formulas.values()].flatMap(recipes => recipes.map(recipe => recipe.recipeId)));
  const available = new Set(availableRecipes(plan.items, catalog, plan.rv, known)
    .flatMap(entry => entry.valid).filter(id => !restricted.has(id)));
  return [...formulas.keys()]
    .filter(id => formulas.get(id).some(recipe => available.has(recipe.recipeId)))
    .sort((a,b) => progress.items[a].name.localeCompare(progress.items[b].name, 'ru'));
}

function moreUseful(candidate, current) {
  for (let i = 0; i < candidate.length; i++) {
    if (candidate[i] !== current[i]) return candidate[i] > current[i];
  }
  return false;
}

function goalScore(goal, result) {
  const coverage = [-result.directBlocked, -result.blocked];
  if (goal === 'rv' || goal === 'product') return [...coverage, -result.queue, -result.inputUnits];
  if (goal === 'income') return [result.priced, result.margin, result.gross];
  if (goal === 'economy') return [-result.uncosted, -result.knownCost, -result.inputUnits, result.diversity];
  return [...coverage, result.diversity, -result.queue, -result.inputUnits];
}

function pricedCoins(value) {
  return number.format(value) + ' монет';
}

function metric(label, before, after, format = n => number.format(n)) {
  return {label, before: format(before), after: format(after)};
}

export function optimizeRecipes(plan, ctx) {
  const {catalog, progress, stock = {}, product, goal = 'balanced'} = ctx;
  const items = plan.items.map(item => ({...item}));
  if (!goals.has(goal)) return {items, metrics: [], notes: ['Неизвестная цель расчёта.']};
  const rv = plan.rv;
  const targetLevel = progress.levels?.[rv + 1];
  if (goal === 'product' && !Object.hasOwn(progress.items, product)) {
    return {items, metrics: [], notes: ['Выбери продукт из справочника.']};
  }
  if (goal === 'rv' && !targetLevel) {
    return {items, metrics: [], notes: ['В справочнике нет следующего перехода RV.']};
  }

  const formulas = catalogRecipes(progress.items, catalog);
  const values = describeRecipes(formulas);
  const availability = availableRecipes(items, catalog, rv, values);
  const pins=validPins(plan,ctx.owned??ctx.candidates??[],ctx.jobs);
  const requested = goal === 'product' ? {[product]: 1} : ['rv', 'balanced'].includes(goal) ? targetLevel?.needs || {} : {};
  const initialStock = Object.fromEntries(Object.entries(stock).filter(([id, amount]) =>
    Object.hasOwn(progress.items, id) && Number.isSafeInteger(Number(amount)) && Number(amount) > 0)
    .map(([id, amount]) => [id, Number(amount)]));
  // Currency is tracked separately. Workshop assignments cannot create it.
  const {1010: coins = 0, ...materials} = requested;
  const defaults = {};

  function assess(assignments) {
    const counts = new Map();
    const kinds = new Set();
    let inputUnits = 0, knownCost = 0, uncosted = 0, priced = 0, gross = 0, margin = 0;
    for (const id of assignments) {
      if (!id) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
      const entry = values.get(id);
      kinds.add(entry.primary);
      inputUnits += entry.inputs;
      if (entry.inputValue === null) uncosted++;
      knownCost += entry.inputValue ?? 0;
      if (entry.inputValue === null || entry.outputValue === null) continue;
      priced++;
      gross += entry.outputValue;
      margin += entry.outputValue - entry.inputValue;
    }

    let directBlocked = 0, blocked = 0, queue = 0, covered = 0, needed = 0;
    if (Object.keys(materials).length) {
      const selected = {...defaults};
      for (const [id, recipes] of formulas) {
        let bestCapacity = 0;
        for (const recipe of recipes) {
          const capacity = (counts.get(recipe.recipeId) || 0) * recipe.yield;
          if (capacity > bestCapacity) {
            selected[id] = recipe;
            bestCapacity = capacity;
          }
        }
      }
      const rows = calculateMaterials(progress.items, materials, initialStock, selected);
      for (const row of rows) {
        if (!row.missing) continue;
        needed++;
        const stations = counts.get(row.recipe?.recipeId) || 0;
        if (stations) {
          covered++;
          queue += Math.ceil(row.batches / stations);
        } else {
          blocked++;
          if (Object.hasOwn(materials, row.id)) directBlocked++;
        }
      }
    }
    return {directBlocked, blocked, covered, needed, queue, inputUnits, knownCost, uncosted,
      priced, gross, margin, diversity: kinds.size};
  }

  const allowed = new Set(availability.flatMap(entry => entry.choices));
  for (const [id, recipes] of formulas) {
    const preferred = orderRecipe(progress.items, formulas, id);
    defaults[id] = allowed.has(preferred?.recipeId)
      ? preferred : recipes.find(recipe => allowed.has(recipe.recipeId)) || preferred;
  }

  const assignments = items.map((item, index) => availability[index].valid.includes(item.recipeId) ? item.recipeId : '');
  const before = assess(assignments);
  let after = before;
  let score = goalScore(goal, before);
  const goalCoveredByStock = Object.entries(materials).every(([id, amount]) => (initialStock[id] || 0) >= amount);
  // A bounded coordinate search uses the same accounting for the baseline
  // and each proposed assignment. A tie keeps the current layout.
  if (!(['rv', 'product'].includes(goal) && goalCoveredByStock)) {
    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      for (const [index, {choices}] of availability.entries()) {
        if(Object.hasOwn(pins,items[index].instanceId)) continue;
        const current = assignments[index];
        if (goal === 'economy' && !current) continue;
        let best = current;
        for (const id of choices) {
          if (id === current) continue;
          assignments[index] = id;
          const result = assess(assignments);
          const nextScore = goalScore(goal, result);
          if (!moreUseful(nextScore, score)) continue;
          if (ctx.allowRecipes && !ctx.allowRecipes(items.map((item,i) =>
            assignments[i] ? {...item,recipeId:assignments[i]} : item))) continue;
          after = result;
          score = nextScore;
          best = id;
          improved = true;
        }
        assignments[index] = best;
      }
      if (!improved) break;
    }
  }

  let changed = 0;
  for (const [index, id] of assignments.entries()) {
    if (!id || id === items[index].recipeId) continue;
    items[index].recipeId = id;
    changed++;
  }

  const metrics = [metric('Смены рецепта', 0, changed)];
  const notes = [];
  if (Object.keys(materials).length) {
    metrics.push(metric('Этапы с рецептом', before, after, row => row.covered + ' из ' + row.needed));
    metrics.push(metric('Очередь по назначенным этапам', before, after, row =>
      row.covered ? number.format(row.queue) + ' цикл.' : '—'));
    if (goal === 'product') notes.push('Расчёт на 1 шт. · ' + progress.items[product].name + '.');
    else notes.push('Материалы для перехода RV ' + rv + ' → ' + (rv + 1) + '. Запасы и совместный выпуск учтены.');
    if (goalCoveredByStock) notes.push('Запасов на складе хватает на материалы цели.');
    if (after.blocked) notes.push('Этапы без назначенного рецепта · ' + number.format(after.blocked) + '. Для них нужен другой источник или смена рецепта по ходу производства.');
  }
  if (coins > (initialStock[1010] || 0)) {
    notes.push('До повышения не хватает ' + number.format(coins - (initialStock[1010] || 0)) + ' монет дома.');
  }
  if (goal === 'income') {
    metrics.push(metric('Постройки с полной оценкой', before.priced, after.priced));
    metrics.push(metric('Выпуск по базовой цене', before, after, row => row.priced ? pricedCoins(row.gross) : 'Нет цен'));
    metrics.push(metric('Выпуск минус сырьё', before, after, row => row.priced ? pricedCoins(row.margin) : 'Нет цен'));
    notes.push('Приоритет у рецептов, для которых известны обе цены. Суммы рассчитаны за один цикл каждой такой постройки. Текущие цены, длительность циклов и доступность сырья в этой оценке не учтены.');
  }
  if (goal === 'economy' || goal === 'balanced') {
    metrics.push(metric('Расход сырья за цикл базы', before.inputUnits, after.inputUnits, n => number.format(n) + ' ед.'));
    notes.push('Расход складывается за один цикл каждой постройки.');
  }
  if (goal === 'economy') {
    metrics.push(metric('Сырьё по базовой цене', before, after, row =>
      pricedCoins(row.knownCost) + (row.uncosted ? ' + без цен' : '')));
    notes.push('Сравниваются действующие назначения. Для сырья использованы базовые цены продажи.');
  }
  if (goal === 'balanced') metrics.push(metric('Виды основного выпуска', before.diversity, after.diversity));
  notes.push('Подбор учитывает уровень постройки и RV. Рецепты с известными условиями открытия или сезоном сохраняются только там, где уже были выбраны.');
  const tradeoff=[
    after.inputUnits>before.inputUnits && 'Расход сырья за цикл базы вырастет · '+number.format(before.inputUnits)+' → '+number.format(after.inputUnits)+' ед.',
    after.queue>before.queue && 'Очередь по назначенным этапам станет длиннее · '+number.format(before.queue)+' → '+number.format(after.queue)+' цикл.'
  ].filter(Boolean).join(' ');
  return {items, metrics, notes, tradeoff};
}
