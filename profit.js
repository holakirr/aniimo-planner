import {validPins} from './pins.js';
import {analyzeCrew} from './analytics-crew.js';
import {canSelectRecipe} from './optimize-recipes.js';
import {cycleTimers, cycleWorkloads, homeCoinPrices} from './production-data.js';
import {simulate} from './simulation.js';

const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const epsilon = 1e-8;

function price(quantities, identifiers) {
  let total = 0;
  for (const [name, amount] of quantities) {
    const id = identifiers.get(name);
    if (!Object.hasOwn(homeCoinPrices, id)) return null;
    total += amount * homeCoinPrices[id];
  }
  return total;
}

function estimates(plan, {catalog, progress, stock, hours, workloadRate}) {
  const identifiers = new Map(Object.entries(progress.items).map(([id, item]) => [item.name, id]));
  const produced = new Set(plan.items.flatMap(item =>
    (catalog.recipes[item.recipeId]?.outputs || []).map(([name]) => name)));
  const result = new Map();
  for (const [id, recipe] of Object.entries(catalog.recipes)) {
    const seconds = cycleTimers[id] ?? (workloadRate > 0 ? cycleWorkloads[id] / workloadRate : NaN);
    if (!(seconds > 0) || !Number.isFinite(seconds) || !recipe.outputs.length) continue;
    const input = price(recipe.inputs, identifiers);
    const output = price(recipe.outputs, identifiers);
    if (input === null || output === null) continue;
    let cycles = Math.floor(hours * 3600 / seconds);
    const requirements = new Map();
    for (const [name, amount] of recipe.inputs) {
      if (!produced.has(name)) requirements.set(name, (requirements.get(name) || 0) + amount);
    }
    for (const [name, amount] of requirements) {
      cycles = Math.min(cycles, Math.floor((stock?.[identifiers.get(name)] || 0) / amount));
    }
    if (cycles > 0) result.set(id, cycles * (output - input));
  }
  return result;
}

function indexRows(result) {
  return new Map(result.rows.map(row => [row.instanceId, row]));
}

function measured(row, recipeId) {
  return row?.recipeId === recipeId && Number.isFinite(row.margin) &&
    Number.isFinite(row.cycles) && Number.isFinite(row.capacity);
}

function comparable(baseline, candidate, original, items, hasJobData) {
  if (!Number.isFinite(candidate.margin) || baseline.precision !== candidate.precision) return false;
  for (const [index, item] of items.entries()) {
    if (!item.recipeId) continue;
    const previous = original[index];
    const old = baseline.rows.get(item.instanceId);
    const next = candidate.rows.get(item.instanceId);
    const previouslyBlocked = baseline.blocked.has(item.instanceId);
    if (previous.recipeId && (!measured(old, previous.recipeId) || !hasJobData(previous.recipeId)) &&
      (!previouslyBlocked || item.recipeId === previous.recipeId)) {
      if (item.recipeId !== previous.recipeId || Boolean(old) !== Boolean(next)) return false;
      if (old && (old.recipeId !== next.recipeId || !Object.is(old.cycles, next.cycles) ||
        !Object.is(old.capacity, next.capacity) || !Object.is(old.margin, next.margin) ||
        old.reason !== next.reason)) return false;
      continue;
    }
    if (!measured(next, item.recipeId) || !hasJobData(item.recipeId)) return false;
    if (item.recipeId !== previous.recipeId && next.cycles <= 0) return false;
  }
  return true;
}

export function optimizeProfit(plan, ctx) {
  const original = plan.items.map(item => ({...item}));
  const unchanged = note => ({items: original, notes: [note]});
  if (!original.length) return unchanged('Добавь производственные постройки, чтобы сравнить рецепты.');

  const pins = validPins(plan, ctx.owned ?? [], ctx.jobs);
  const hasJobData = recipeId => {
    if (!plan.workers.length) return true;
    const tasks = ctx.jobs?.recipes?.[recipeId];
    return Boolean(tasks?.length && tasks.every(id => ctx.jobs.tasks?.[id]));
  };
  function evaluate(items) {
    const trial = {...plan, items};
    const crew = analyzeCrew(trial, ctx);
    const blocked = new Set([...(ctx.blocked ?? []), ...crew.blocked]);
    const result = simulate(trial, {...ctx, blocked});
    // A one-sided switch to interval approximation can manufacture a spurious gain.
    const precision = (result.notes || []).filter(note => /256 интервалам|1 млрд циклов/.test(note)).join(' ');
    return {margin: result.margin, rows: indexRows(result), blocked, precision};
  }

  const baseline = evaluate(original);
  if (!Number.isFinite(baseline.margin)) {
    return unchanged('Текущий план не даёт сопоставимой оценки стоимости за этот период.');
  }

  let items = original, best = baseline;
  let remaining = ctx.hours >= 168 ? 12 : 24;
  const changed = new Set(), evaluated = new Set();
  const buildings = ctx.buildings ?? new Map(ctx.catalog.buildings.map(building => [building.id, building]));
  // Each round compares alternatives against the same whole-plan simulation.
  for (let round = 0; round < 3 && remaining > 0; round++) {
    const ranks = estimates({...plan, items}, ctx);
    const choices = items.flatMap((item, index) => {
      if (changed.has(index) || Object.hasOwn(pins, item.instanceId) || ctx.blocked?.has(item.instanceId)) return [];
      if (item.recipeId && !best.blocked.has(item.instanceId) &&
        (!measured(best.rows.get(item.instanceId), item.recipeId) || !hasJobData(item.recipeId))) return [];
      const level = buildings.get(item.buildingId)?.levels.find(level => level.level === item.level && level.rv <= plan.rv);
      const current = best.rows.get(item.instanceId)?.margin ?? 0;
      const options = [...new Set(level?.recipes || [])]
        .filter(recipeId => recipeId !== item.recipeId && ranks.has(recipeId) && canSelectRecipe(recipeId, item.recipeId) &&
          hasJobData(recipeId) && !evaluated.has(index + ':' + recipeId))
        .map(recipeId => ({index, recipeId, rank: ranks.get(recipeId) - current}))
        .sort((a, b) => b.rank - a.rank);
      return options.length ? [options] : [];
    });
    const roundBudget = round === 2 ? remaining : Math.ceil(remaining / (3 - round));
    let winner;
    let tested = 0;
    for (let depth = 0; tested < roundBudget; depth++) {
      const layer = choices.flatMap(options => options[depth] ? [options[depth]] : [])
        .sort((a, b) => b.rank - a.rank);
      if (!layer.length) break;
      for (const {index, recipeId} of layer.slice(0, roundBudget - tested)) {
        const trial = items.slice();
        trial[index] = {...trial[index], recipeId};
        const assessment = evaluate(trial);
        evaluated.add(index + ':' + recipeId);
        tested++;
        remaining--;
        if (!(assessment.margin > (winner?.assessment.margin ?? best.margin) + epsilon) ||
          !comparable(baseline, assessment, original, trial, hasJobData)) continue;
        winner = {trial, assessment, index};
      }
    }
    if (!winner) {
      // Spend the unused search budget on a broader first pass before giving up.
      if (round < 2 && tested === roundBudget) continue;
      break;
    }
    items = winner.trial;
    best = winner.assessment;
    changed.add(winner.index);
    evaluated.clear();
  }

  if (!changed.size) {
    return unchanged('Среди проверенных рецептов нет варианта с большей расчётной стоимостью за выбранный период.');
  }
  const final = evaluate(items);
  if (!(final.margin > baseline.margin + epsilon) || !comparable(baseline, final, original, items, hasJobData)) {
    return unchanged('Итоговый расчёт не подтвердил прирост стоимости за выбранный период.');
  }
  return {items, notes: ['Расчётная прибавка за '+ctx.hours+' ч. составляет '+
    number.format(final.margin - baseline.margin)+' монет с учётом стоимости сырья.']};
}
