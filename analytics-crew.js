import {validPins} from './pins.js';
import {canStayAtBase, carrying, workRank} from './roster-recommendations.js';

function requirements(recipeId, jobs) {
  const stages = jobs.recipes[recipeId]?.map(id => jobs.tasks[id]);
  if (!stages?.length || stages.some(stage => !stage)) return null;
  const skills = new Map();
  for (const [, skill, minimum] of stages) {
    skills.set(skill, Math.max(minimum, skills.get(skill) ?? 0));
  }
  return [...skills];
}

function allocate(stations, workers, pinnedIds, demand, reservedCarrier) {
  const used = new Set(reservedCarrier ? [reservedCarrier] : []);
  const production = new Set();
  const blocked = new Set();
  for (const {item, stages, pinned} of stations) {
    const pending = new Set(stages);
    const team = new Set();
    while (pending.size) {
      // Start with the hardest stage to fill. A worker can take several
      // sequential stages at this station but cannot work at another one.
      const options = stage => stage.eligible.filter(worker => !used.has(worker) && !team.has(worker));
      const [choices] = [...pending].map(options).sort((a, b) => a.length - b.length);
      if (!choices.length) break;
      const coverage = worker => [...pending].filter(stage => stage.eligible.includes(worker));
      const best = choices.reduce((first, worker) => {
        const difference = coverage(worker).length - coverage(first).length
          || Number(workRank(first, carrying) > 0) - Number(workRank(worker, carrying) > 0)
          || demand.get(first) - demand.get(worker);
        return difference > 0 ? worker : first;
      });
      team.add(best);
      for (const stage of coverage(best)) pending.delete(stage);
    }
    if (pending.size) {
      blocked.add(item.instanceId);
      continue;
    }
    if (pinned) production.add(pinned);
    for (const worker of team) {
      used.add(worker);
      production.add(worker);
    }
  }
  const carriers = workers.filter(worker => !pinnedIds.has(worker.id) && !production.has(worker) && workRank(worker, carrying) > 0).length;
  return {blocked, assigned: production.size, carriers};
}

export function analyzeCrew(plan, ctx) {
  const blocked = new Set();
  const notes = [];
  const needs = new Map(), pendingSkills = new Map();
  for (const item of plan.items) {
    if (!item.recipeId || ctx.blocked?.has(item.instanceId)) continue;
    const required = requirements(item.recipeId, ctx.jobs);
    if (!required) continue;
    pendingSkills.set(item.instanceId, required);
    for (const [skill, rank] of required) {
      const key = skill + ' от ' + rank;
      needs.set(key, (needs.get(key) || 0) + 1);
    }
  }
  if (!plan.workers.length) {
    notes.push('Состав базы пуст. Производство рассчитано без ограничения по работникам и переноске.');
    return {blocked, notes, needs, pendingSkills, carriers: 0, assigned: 0};
  }

  const selectedIds = new Set(plan.workers);
  const incumbents = new Set(Array.isArray(plan.incumbents) ? plan.incumbents : []);
  const workers = [...new Map(ctx.owned.filter(pet => selectedIds.has(pet.id) && canStayAtBase(pet, incumbents))
    .map(pet => [pet.id, pet])).values()];
  if (workers.length < selectedIds.size) {
    notes.push('Исключено из состава: ' + (selectedIds.size - workers.length)
      + '. Учитываются доступные анимо из коллекции вне боевого резерва.');
  }

  const pins = validPins(plan, workers, ctx.jobs);
  const pinnedIds = new Set(Object.values(pins));
  const byId = new Map(workers.map(pet => [pet.id, pet]));
  const free = workers.filter(pet => !pinnedIds.has(pet.id));
  const stations = [];
  let unknown = 0;
  let missingSkill = 0;
  for (const item of plan.items) {
    if (!item.recipeId || ctx.blocked?.has(item.instanceId)) continue;
    const required = pendingSkills.get(item.instanceId);
    if (!required) {
      unknown++;
      continue;
    }
    const pinned = byId.get(pins[item.instanceId]);
    const remaining = required.filter(([skill, minimum]) => !pinned || workRank(pinned, skill) < minimum);
    const stages = remaining.map(([skill, minimum]) => ({
      eligible: free.filter(worker => workRank(worker, skill) >= minimum),
    }));
    const missing = stages.flatMap((stage, index) => stage.eligible.length ? [] : [remaining[index]]);
    pendingSkills.set(item.instanceId, missing.length ? missing : remaining);
    if (missing.length) {
      blocked.add(item.instanceId);
      missingSkill++;
      if (missingSkill <= 3) {
        const building = ctx.buildings.get(item.buildingId)?.name ?? item.buildingId;
        const skills = missing.map(([skill, minimum]) => skill + ' от ' + minimum).join(', ');
        notes.push(building + ' — в составе нужны навыки: ' + skills + '.');
      }
      continue;
    }
    stations.push({item, stages, pinned, scarcity: Math.min(...stages.map(stage => stage.eligible.length))});
  }
  if (unknown) notes.push('Для ' + unknown + ' построек с выбранным рецептом нет данных о навыках. Ограничение составом для них не рассчитано.');
  if (missingSkill > 3) notes.push('Ещё построек без нужного навыка: ' + (missingSkill - 3) + '.');

  // Try scarce recipes first and also the shortest teams first. Keeping a
  // carrier aside is useful only if it does not reduce production coverage.
  const scarce = [...stations].sort((a, b) => a.scarcity - b.scarcity || a.stages.length - b.stages.length);
  const simple = [...stations].sort((a, b) => a.stages.length - b.stages.length || a.scarcity - b.scarcity);
  const demand = new Map(workers.map(worker => [worker, 0]));
  for (const {stages} of stations) {
    for (const {eligible} of stages) {
      for (const worker of eligible) demand.set(worker, demand.get(worker) + 1);
    }
  }
  const reserve = free.filter(worker => workRank(worker, carrying) > 0)
    .sort((a, b) => demand.get(a) - demand.get(b) || workRank(b, carrying) - workRank(a, carrying))[0];
  const options = [allocate(scarce, workers, pinnedIds, demand), allocate(simple, workers, pinnedIds, demand)];
  if (reserve) options.push(allocate(scarce, workers, pinnedIds, demand, reserve), allocate(simple, workers, pinnedIds, demand, reserve));
  const best = options.reduce((a, b) => {
    const difference = a.blocked.size - b.blocked.size || Number(b.carriers > 0) - Number(a.carriers > 0)
      || b.carriers - a.carriers || a.assigned - b.assigned;
    return difference > 0 ? b : a;
  });
  for (const id of best.blocked) blocked.add(id);
  if (best.blocked.size) {
    notes.push('Построек без полного состава при одновременной работе: ' + best.blocked.size
      + '. Подходящие анимо заняты на других постройках.');
  }
  if (pinnedIds.size) notes.push('Закреплённые анимо работают только на своих постройках: ' + pinnedIds.size + '.');
  if (stations.length && !best.carriers) {
    notes.push('Свободных переносчиков нет. Выдели анимо с навыком «Переноска» от 1.');
  }
  if (stations.length) {
    notes.push('Расчёт предполагает одновременную работу построек. На одной постройке анимо может выполнять несколько этапов по очереди.');
  }
  return {blocked, notes, needs, pendingSkills, carriers: best.carriers, assigned: best.assigned};
}
