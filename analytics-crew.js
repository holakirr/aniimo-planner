import {canWorkAtBase, carrying, workRank} from './roster-recommendations.js';

function requirements(recipeId, jobs) {
  const stages = jobs.recipes[recipeId]?.map(id => jobs.tasks[id]);
  if (!stages?.length || stages.some(stage => !stage)) return null;
  const skills = new Map();
  for (const [, skill, minimum] of stages) {
    skills.set(skill, Math.max(minimum, skills.get(skill) ?? 0));
  }
  return [...skills];
}

function allocate(stations, workers, demand, reservedCarrier) {
  const used = new Set(reservedCarrier ? [reservedCarrier] : []);
  const production = new Set();
  const blocked = new Set();
  for (const {item, stages} of stations) {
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
    for (const worker of team) {
      used.add(worker);
      production.add(worker);
    }
  }
  const carriers = workers.filter(worker => !production.has(worker) && workRank(worker, carrying) > 0).length;
  return {blocked, assigned: production.size, carriers};
}

export function analyzeCrew(plan, ctx) {
  const blocked = new Set();
  const notes = [];
  if (!plan.workers.length) {
    notes.push('Состав базы пуст. Производство рассчитано без ограничения по работникам и переноске.');
    return {blocked, notes, carriers: 0, assigned: 0};
  }

  const selectedIds = new Set(plan.workers);
  const workers = [...new Map(ctx.owned.filter(pet => selectedIds.has(pet.id) && canWorkAtBase(pet))
    .map(pet => [pet.id, pet])).values()];
  if (workers.length < selectedIds.size) {
    notes.push('Исключено из состава: ' + (selectedIds.size - workers.length)
      + '. Учитываются доступные анимо из коллекции вне боевого резерва.');
  }

  const stations = [];
  let unknown = 0;
  let missingSkill = 0;
  for (const item of plan.items) {
    if (!item.recipeId || ctx.blocked?.has(item.instanceId)) continue;
    const required = requirements(item.recipeId, ctx.jobs);
    if (!required) {
      unknown++;
      continue;
    }
    const stages = required.map(([skill, minimum]) => ({
      eligible: workers.filter(worker => workRank(worker, skill) >= minimum),
    }));
    const missing = stages.flatMap((stage, index) => stage.eligible.length ? [] : [required[index]]);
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
    stations.push({item, stages, scarcity: Math.min(...stages.map(stage => stage.eligible.length))});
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
  const reserve = workers.filter(worker => workRank(worker, carrying) > 0)
    .sort((a, b) => demand.get(a) - demand.get(b) || workRank(b, carrying) - workRank(a, carrying))[0];
  const options = [allocate(scarce, workers, demand), allocate(simple, workers, demand)];
  if (reserve) options.push(allocate(scarce, workers, demand, reserve), allocate(simple, workers, demand, reserve));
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
  if (stations.length && !best.carriers) {
    notes.push('Свободных переносчиков нет. Доставка может стать узким местом. Её скорость в модели не рассчитана.');
  }
  if (stations.length) {
    notes.push('Расчёт предполагает одновременную работу построек. На одной постройке анимо может выполнять несколько этапов по очереди.');
  }
  return {blocked, notes, carriers: best.carriers, assigned: best.assigned};
}
