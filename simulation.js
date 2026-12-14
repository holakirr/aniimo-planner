import {cycleTimers, cycleWorkloads, homeCoinPrices} from './production-data.js';

const EVENT_BUDGET = 5000;
const TIME_SLICES = 256;
const CAPACITY_LIMIT = 1_000_000_000;
const EPSILON = 1e-7;

function readStock(source) {
  const stock = Object.create(null);
  for (const [id, count] of Object.entries(source || {})) {
    if (Number.isSafeInteger(count) && count >= 0) stock[id] = count;
  }
  return stock;
}

function quantities(pairs, ids, items) {
  const totals = new Map();
  for (const [name, count] of pairs) {
    const id = ids.get(name) ?? (Object.hasOwn(items, name) ? String(name) : undefined);
    if (id === undefined || !Number.isSafeInteger(count) || count <= 0) return null;
    totals.set(id, (totals.get(id) || 0) + count);
  }
  return [...totals];
}

function baseValue(entries) {
  let total = 0;
  for (const [id, count] of entries) {
    if (!Object.hasOwn(homeCoinPrices, id)) return null;
    total += homeCoinPrices[id] * count;
  }
  return total;
}

function compileRecipe(id, catalog, items, ids) {
  const recipe = catalog.recipes[id];
  if (!recipe?.outputs?.length || !Array.isArray(recipe.inputs)) return null;
  const inputs = quantities(recipe.inputs, ids, items);
  const outputs = quantities(recipe.outputs, ids, items);
  if (!inputs || !outputs) return null;
  const inputValue = baseValue(inputs);
  const outputValue = baseValue(outputs);
  const priced = inputValue !== null && outputValue !== null;
  return {inputs, outputs, gross: priced ? outputValue : null, margin: priced ? outputValue - inputValue : null};
}

function possibleCycles(duration, seconds) {
  const cycles = seconds / duration;
  const tolerance = Math.min(0.00001, Number.EPSILON * 8 * cycles);
  return Math.floor(cycles + tolerance);
}

function debit(stock, entries, cycles) {
  for (const [id, amount] of entries) stock[id] -= amount * cycles;
}

function credit(stock, entries, cycles) {
  for (const [id, amount] of entries) stock[id] = (stock[id] || 0) + amount * cycles;
}

function affordable(stock, entries, limit) {
  for (const [id, amount] of entries) limit = Math.min(limit, Math.floor((stock[id] || 0) / amount));
  return limit;
}

function runIndependent(jobs, stock) {
  const inputUsers = new Map();
  const produced = new Set();
  for (const {recipe} of jobs) {
    for (const [id] of recipe.inputs) inputUsers.set(id, (inputUsers.get(id) || 0) + 1);
    for (const [id] of recipe.outputs) produced.add(id);
  }
  return jobs.filter(({row, recipe}) => {
    const shared = recipe.inputs.some(([id]) => produced.has(id) || inputUsers.get(id) > 1)
      || recipe.outputs.some(([id]) => inputUsers.has(id));
    if (shared) return true;
    const cycles = affordable(stock, recipe.inputs, row.capacity);
    if (cycles) {
      debit(stock, recipe.inputs, cycles);
      credit(stock, recipe.outputs, cycles);
      row.cycles = cycles;
    }
    return false;
  });
}

function runEvents(jobs, stock, seconds) {
  let now = 0;
  while (true) {
    let next = Infinity;
    // At a shared timestamp all completions go into storage before any starts.
    for (const job of jobs) {
      if (job.end <= now + EPSILON) {
        credit(stock, job.recipe.outputs, 1);
        job.row.cycles++;
        job.end = Infinity;
      }
    }
    for (const job of jobs) {
      if (job.end === Infinity && job.row.cycles < job.row.capacity && now + job.duration <= seconds + EPSILON &&
          affordable(stock, job.recipe.inputs, 1)) {
        debit(stock, job.recipe.inputs, 1);
        job.end = now + job.duration;
      }
      next = Math.min(next, job.end);
    }
    if (!Number.isFinite(next)) return;
    now = next;
  }
}

function runSlices(jobs, stock, seconds) {
  let previous = 0;
  for (let slice = 1; slice <= TIME_SLICES; slice++) {
    const boundary = seconds * slice / TIME_SLICES;
    const finished = [];
    for (const job of jobs) {
      const capacity = Math.min(job.row.capacity, possibleCycles(job.duration, boundary));
      const priorCapacity = possibleCycles(job.duration, previous);
      const cycles = affordable(stock, job.recipe.inputs, Math.max(0, capacity - priorCapacity));
      if (!cycles) continue;
      debit(stock, job.recipe.inputs, cycles);
      job.row.cycles += cycles;
      finished.push([job, cycles]);
    }
    for (const [job, cycles] of finished) credit(stock, job.recipe.outputs, cycles);
    previous = boundary;
  }
}

export function simulate(plan, ctx) {
  const {catalog, progress, blocked = new Set(), workloadRate, hours} = ctx;
  const stock = readStock(ctx.stock);
  const notes = [];
  const seconds = Number.isFinite(hours) && hours > 0 ? Math.min(hours, 168) * 3600 : 0;
  if (hours > 168) notes.push('Горизонт расчёта ограничен 168 часами.');
  const rate = Number.isFinite(workloadRate) && workloadRate > 0 ? workloadRate : 0;
  const ids = new Map(Object.entries(progress.items).map(([id, item]) => [item.name, id]));
  const buildings = new Map((catalog.buildings || []).map(building => [building.id, building]));
  const recipes = new Map();
  const jobs = [];
  let capped = false;

  const rows = plan.items.map(item => {
    const {instanceId, recipeId} = item;
    const row = {instanceId, recipeId: recipeId || '', cycles: 0, capacity: 0, missing: {}, reason: '', margin: null};
    if (!recipeId) {
      row.reason = 'Рецепт не выбран.';
      return row;
    }
    if (item.buildingId && buildings.size) {
      const level = buildings.get(item.buildingId)?.levels.find(level => level.level === item.level);
      if (!level?.recipes.includes(recipeId) || level.rv > plan.rv) {
        row.reason = 'Рецепт недоступен на уровне постройки или RV.';
        return row;
      }
    }
    if (!recipes.has(recipeId)) recipes.set(recipeId, compileRecipe(recipeId, catalog, progress.items, ids));
    const recipe = recipes.get(recipeId);
    if (!recipe) {
      row.capacity = null;
      row.reason = 'Нет данных о сырье или выпуске рецепта.';
      return row;
    }
    row.recipe = recipe;
    if (blocked.has(instanceId)) {
      row.reason = 'Нет назначенных работников.';
      return row;
    }
    const timer = cycleTimers[recipeId];
    const workload = cycleWorkloads[recipeId];
    const duration = timer ?? (rate && workload ? workload / rate : null);
    if (!Number.isFinite(duration) || duration <= 0) {
      row.capacity = null;
      row.reason = workload ? 'Задай скорость работы для расчёта времени.' : 'Нет данных о длительности цикла.';
      return row;
    }
    const capacity = possibleCycles(duration, seconds);
    capped ||= capacity > CAPACITY_LIMIT;
    row.capacity = Math.min(capacity, CAPACITY_LIMIT);
    row.margin = recipe.margin === null ? null : 0;
    if (!row.capacity) row.reason = 'За выбранный период цикл не завершится.';
    else jobs.push({row, recipe, duration, end: Infinity});
    return row;
  });

  const shared = runIndependent(jobs, stock);
  const potential = shared.reduce((sum, {row}) => sum + row.capacity, 0);
  if (potential <= EVENT_BUDGET) runEvents(shared, stock, seconds);
  else {
    runSlices(shared, stock, seconds);
    notes.push('Большой сценарий рассчитан по 256 интервалам. Выпуск становится доступен со следующего интервала, поэтому ожидание сырья и число циклов приблизительны.');
  }
  if (capped) notes.push('В расчёте учтено до 1 млрд циклов на постройку.');

  let gross = 0, margin = 0, unpriced = 0;
  const remainder = {...stock};
  for (const {row, recipe} of jobs) {
    if (recipe.margin === null) unpriced += row.cycles;
    else {
      row.margin = recipe.margin * row.cycles;
      gross += recipe.gross * row.cycles;
      margin += row.margin;
    }

    const remaining = row.capacity - row.cycles;
    if (!remaining) continue;
    for (const [id, amount] of recipe.inputs) {
      const needed = amount * remaining;
      const available = Math.min(remainder[id] || 0, needed);
      remainder[id] = (remainder[id] || 0) - available;
      if (available < needed) row.missing[id] = needed - available;
    }
    row.reason = Object.keys(row.missing).length ? 'Не хватило сырья.' : 'Сырьё поступило слишком поздно для всех циклов.';
  }
  notes.push('Постройки берут сырьё с общего склада в порядке плана при одновременном старте. Дефицит оставшихся циклов рассчитан с учётом распределения конечных запасов в том же порядке.');
  notes.push('Оценка в монетах использует базовые цены сырья и выпуска. В выпуск входят промежуточные продукты. Время доставки и текущие рыночные цены не учтены.');
  if (unpriced) notes.push('Часть завершённых циклов не вошла в денежную оценку из-за отсутствующих цен.');
  return {gross, margin, stock: {...stock}, rows, notes};
}
