import {cycleTimers, cycleWorkloads, homeCoinPrices} from './production-data.js';

export function formatDuration(seconds) {
  let left = Math.ceil(seconds);
  const parts = [];
  for (const [size, label] of [[86400, 'дн.'], [3600, 'ч'], [60, 'мин'], [1, 'с']]) {
    const count = Math.floor(left / size);
    if (count) parts.push(count + ' ' + label);
    left %= size;
  }
  return parts.join(' ') || '0 с';
}

export function productionTargets(levels, target, from) {
  if (from >= target) return { needs: {}, seconds: 0 };
  const needs = {};
  let seconds = 0;
  for (let id = from + 1; id <= target; id++) {
    const level = levels[id];
    seconds += level.seconds;
    for (const [item, amount] of Object.entries(level.needs)) needs[item] = (needs[item] || 0) + amount;
  }
  return { needs, seconds };
}

function baseValue(quantities) {
  let value = 0;
  for (const [id, quantity] of Object.entries(quantities)) {
    if (!Object.hasOwn(homeCoinPrices, id)) return null;
    value += quantity * homeCoinPrices[id];
  }
  return value;
}

export function productionSummary(rows, routeFor, workloadRate) {
  const stages = [];
  for (const row of rows) {
    if (!row.missing) continue;
    const {id, recipe, batches} = row;
    const route = id === '1010' ? {type: 'currency', entries: []} : routeFor(row);
    const stations = ['active', 'switch'].includes(route.type) ? route.entries : [];
    const recipeId = recipe?.recipeId;
    const timer = cycleTimers[recipeId] ?? null;
    const workload = cycleWorkloads[recipeId] ?? null;
    const secondsPerCycle = timer ?? (workload && workloadRate > 0 ? workload / workloadRate : null);
    const stageSeconds = batches && stations.length && secondsPerCycle !== null
      ? Math.ceil(batches / stations.length) * secondsPerCycle : null;
    const output = recipe?.outputAmounts ? baseValue(recipe.outputAmounts) : null;
    const input = recipe ? baseValue(recipe.inputs) : null;
    stages.push({...row, route, stations, timer, workload, secondsPerCycle, stageSeconds,
      outputValue: output === null ? null : output * batches,
      inputValue: input === null ? null : input * batches});
  }
  // Whole recipe stages run sequentially. Copies of one station recipe can
  // split its batches, and a shared station only serves one stage at a time.
  const scheduled = stages.filter(stage => stage.stageSeconds !== null)
    .sort((a,b) => b.stageSeconds - a.stageSeconds);
  return {
    stages,
    seconds: scheduled.reduce((sum, stage) => sum + stage.stageSeconds, 0),
    slowest: scheduled[0],
    blocked: stages.filter(stage => !stage.stations.length),
    untimed: stages.filter(stage => stage.stations.length && stage.stageSeconds === null),
  };
}
