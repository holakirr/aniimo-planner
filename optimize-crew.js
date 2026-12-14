import {limits, recommend} from './crew.js';
import {validPins} from './pins.js';
import {homeCoinPrices} from './production-data.js';
import {canWorkAtBase, canStayAtBase, carrying, hasWorkTalent, workRank, workTalent} from './roster-recommendations.js';

const list = rows => rows.flatMap(row => row.pet ? [row.pet.id] : []);

function goalItems(plan, ctx) {
  const {catalog, goal, product, progress} = ctx;
  const items = plan.items.filter(item => ctx.jobs.recipes[item.recipeId]?.length);
  const formula = item => catalog?.recipes?.[item.recipeId];
  const materials = progress?.items ?? {};
  const name = id => materials[id]?.name;
  if (goal === 'balanced') return {items: [], note: 'Равномерный подбор по работам плана.'};
  if (goal === 'income') {
    const prices = new Map(Object.entries(materials).map(([id, value]) => [value.name, homeCoinPrices[id]]));
    const value = ingredients => ingredients.reduce((sum, [material, amount]) => sum + prices.get(material) * amount, 0);
    const profitable = items.map(item => {
      const recipe = formula(item);
      return {item, margin: recipe ? value(recipe.outputs) - value(recipe.inputs) : NaN};
    }).filter(row => row.margin > 0).sort((a, b) => b.margin - a.margin);
    return {items: profitable.map(row => row.item), note: 'Приоритет у рецептов с положительной разницей стоимости выпуска и сырья за цикл по справочным ценам.'};
  }

  let needed;
  let note;
  if (goal === 'product') {
    needed = new Set([name(product) ?? catalog?.recipes?.[product]?.outputs[0]?.[0]].filter(Boolean));
    note = 'Приоритет у выбранного продукта и его сырья по активным рецептам.';
  } else if (goal === 'rv') {
    const next = Number(plan.rv) + 1;
    needed = new Set(Object.keys(progress?.levels?.[next]?.needs ?? {}).map(name).filter(Boolean));
    note = 'Приоритет у материалов для RV ' + next + ' и их сырья по активным рецептам.';
  } else if (goal === 'economy') {
    needed = new Set(items.flatMap(item => (formula(item)?.inputs ?? []).map(([material]) => material)));
    note = 'Приоритет у материалов, которые другие активные рецепты расходуют на базе.';
  } else {
    return {items: [], note: 'Равномерный подбор по работам плана.'};
  }

  const relevant = new Set();
  let changed;
  do {
    changed = false;
    for (const item of items) {
      const recipe = formula(item);
      if (relevant.has(item) || !recipe?.outputs.some(([material]) => needed.has(material))) continue;
      relevant.add(item);
      for (const [material] of recipe.inputs) needed.add(material);
      changed = true;
    }
  } while (changed);
  return {items: [...relevant], note};
}

export function crewMatcher(plan, ctx, pool) {
  const owned = ctx.owned ?? [...pool.values()];
  const pins = validPins(plan, owned, ctx.jobs);
  const pinWorkers = new Map(owned.map(pet => [pet.id, pet]));
  const pinned = new Set(Object.values(pins));

  function match(scope, pets) {
    if (!pinned.size) return recommend(scope, ctx.jobs, ctx.buildings, pets);
    const forced = [];
    const recipes = Object.create(ctx.jobs.recipes);
    const items = [];
    for (const item of scope.items) {
      const pet = pinWorkers.get(pins[item.instanceId]);
      const building = ctx.buildings.get(item.buildingId);
      if (!pet || !building) {
        items.push(item);
        continue;
      }
      const remaining = [];
      const covered = new Map();
      for (const task of ctx.jobs.recipes[item.recipeId] ?? []) {
        const stage = ctx.jobs.tasks[task];
        if (!stage) continue;
        const [, skill, minimum] = stage;
        if (workRank(pet, skill) < minimum) remaining.push(task);
        else covered.set(skill, Math.max(minimum, covered.get(skill) ?? 0));
      }
      for (const [skill, minimum] of covered) {
        forced.push({pet, role: {label:building.name, skill, minimum, talent:workTalent(item.buildingId), first:true}});
      }
      if (remaining.length) {
        const recipeId = Symbol(item.instanceId);
        recipes[recipeId] = remaining;
        items.push({...item, recipeId});
      }
    }
    const free = pets.filter(pet => !pinned.has(pet.id));
    const suggested = recommend({...scope, items}, {...ctx.jobs, recipes}, ctx.buildings, free, Math.max(0,limits[scope.rv-1]-pinned.size));
    if (forced.length && !suggested.length) {
      const carrierSlots = Math.max(0, (limits[scope.rv - 1] ?? 0) - pinned.size);
      const carriers = free.filter(pet => workRank(pet, carrying) > 0)
        .sort((a, b) => workRank(b, carrying) - workRank(a, carrying));
      const role = {label:'Доставка на склад', skill:carrying, minimum:1};
      suggested.push(...carriers.slice(0, carrierSlots).map((pet, index) => ({pet, role:{...role, first:index === 0}})));
    }
    return [...forced, ...suggested];
  }
  return {match, pinned};
}

function measure(rows) {
  const covered = new Set();
  const workers = new Set();
  let carriers = 0, carryingSkill = 0, bonuses = 0, skill = 0;
  for (const {role, pet} of rows) {
    if (!pet) continue;
    workers.add(pet.id);
    if (role.skill === carrying) {
      carriers++;
      carryingSkill += workRank(pet, carrying);
      continue;
    }
    const bonus = hasWorkTalent(pet, role.talent);
    covered.add(JSON.stringify([role.label, role.skill, role.minimum]));
    bonuses += Number(bonus);
    skill += 10 * workRank(pet, role.skill) + Number(bonus);
  }
  return {roles: covered.size, workers: workers.size, carriers, carryingSkill, bonuses, skill};
}

export function optimizeCrew(plan, ctx) {
  const original = ctx.originalPlan ?? plan;
  const currentIds = [...plan.workers];
  const limit = limits[plan.rv - 1] ?? 0;
  const pool = new Map(ctx.candidates.filter(canWorkAtBase).map(pet => [pet.id, pet]));
  // Some snapshot workers may stay in their slots but cannot be reassigned.
  const residents = new Set(Array.isArray(plan.incumbents) ? plan.incumbents : []);
  const fixed = new Set(currentIds.filter(id=>!pool.has(id) && residents.has(id) &&
    ctx.owned?.some(p=>p.id===id && canStayAtBase(p,residents))));
  const {match, pinned} = crewMatcher(plan, ctx, pool);
  const capacity = Math.max(0, limit - new Set([...fixed,...pinned]).size);
  const current = [...new Set(currentIds)].filter(id => pool.has(id) && !pinned.has(id));
  const incumbent = new Set(current);
  const candidates = Array.from(pool.values()).sort((a, b) => Number(incumbent.has(b.id)) - Number(incumbent.has(a.id)));
  const {items, note} = goalItems(plan, ctx);
  const focus = {...plan, items};
  const global = match(plan, candidates);
  const targeted = items.length ? match(focus, candidates) : [];
  const keep = ids => [...new Set(ids)].filter(id => !pinned.has(id)).slice(0, capacity);

  function roster(ids) {
    const selected = new Set(ids);
    return [...new Set(currentIds.filter(id => fixed.has(id) || pinned.has(id) || selected.has(id))), ...ids.filter(id => !incumbent.has(id))];
  }
  function evaluate(ids) {
    const pets = ids.map(id => pool.get(id));
    const all = measure(match(plan, pets));
    const goal = items.length ? measure(match(focus, pets)) : null;
    const comparison = ctx.compareCrew && !ctx.demo ? ctx.compareCrew(roster(ids)) : [];
    const score = [...comparison, Number(all.carriers > 0), goal?.roles ?? 0, all.roles, all.workers,
      goal?.skill ?? 0, all.skill, all.carriers, all.carryingSkill, ids.filter(id => incumbent.has(id)).length];
    return {ids, all, goal, score};
  }

  const options = [evaluate(keep(current)), evaluate(keep([...list(global), ...current]))];
  if (ctx.compareCrew && !ctx.demo) {
    const carriers = candidates.filter(pet=>!pinned.has(pet.id) && workRank(pet,carrying)>0)
      .sort((a,b)=>workRank(b,carrying)-workRank(a,carrying));
    const reserve = carriers.slice(0, Math.max(1,ctx.reserveCarriers||0)).map(pet=>pet.id);
    options.push(evaluate(keep([...reserve,...list(global),...current])));
    if (reserve.length) options.push(evaluate(keep([...reserve,...current,...list(global)])));
  }
  if (targeted.length) {
    const first = targeted.filter(row => row.role.first);
    options.push(evaluate(keep([...list(first), ...list(global), ...list(targeted), ...current])));
    options.push(evaluate(keep([...list(targeted), ...list(global), ...current])));
  }
  const best = options.reduce((winner, candidate) => {
    const diff = candidate.score.findIndex((value, index) => value !== winner.score[index]);
    return diff >= 0 && candidate.score[diff] > winner.score[diff] ? candidate : winner;
  });

  // Preserve the existing order for retained IDs. A tie keeps the old crew.
  const workers = roster(best.ids);
  const originalPets = [...new Set(original.workers)].filter(id => pool.has(id)).map(id => pool.get(id));
  const originalFocus = original === plan ? focus : {...original, items: goalItems(original, ctx).items};
  const originalMatch = original === plan ? match : crewMatcher(original, ctx, pool).match;
  const before = measure(originalMatch(original, originalPets));
  const beforeGoal = originalFocus.items.length ? measure(originalMatch(originalFocus, originalPets)) : null;
  const metrics = [
    {label:'Состав', before:String(original.workers.length), after:String(ctx.demo ? currentIds.length : workers.length)},
    {label:'Работы с исполнителем', before:String(before.roles), after:String(best.all.roles)},
    {label:'На переноске', before:String(before.carriers), after:String(best.all.carriers)},
    {label:'Рабочие таланты', before:String(before.bonuses), after:String(best.all.bonuses)},
  ];
  if (beforeGoal || best.goal) {
    metrics.push({label:'Работы по цели', before:String(beforeGoal?.roles ?? 0), after:String(best.goal?.roles ?? 0)});
  }
  const notes = [note];
  if (pinned.size) notes.push('Сохранены закрепления анимо на постройках: ' + pinned.size + '.');
  if(fixed.size)notes.push('Сохраняем занятые места без переназначения · '+fixed.size+'. Эти анимо не участвуют в расчёте работ.');
  if (!limit) notes.push('Назначения на базу открываются на RV 2.');
  else if (!global.length) notes.push('Выбери рецепты у построек, чтобы подобрать работников по навыкам.');
  else if (!best.all.workers) notes.push('Среди доступных анимо нет подходящих исполнителей.');
  else if (!best.all.carriers) notes.push('Для доставки на склад нужен свободный анимо с переноской от 1.');
  if (global.length && ctx.goal !== 'balanced' && !items.length) {
    notes.push('Для этой цели среди активных рецептов нет подходящих. Подбор охватывает весь план.');
  }
  if (beforeGoal || best.goal) notes.push('Работы по цели оценены отдельно для каждого состава.');
  if (ctx.demo) {
    const assigned = match(plan, best.ids.map(id => pool.get(id))).filter(row => row.pet);
    const examples = [...assigned.filter(row => row.role.first), ...assigned.filter(row => !row.role.first)];
    const names = examples.slice(0, 6).map(({pet, role}) =>
      pet.name + (pet.variant ? ' · ' + pet.variant : '') + ' (' + role.skill.toLowerCase() + ')');
    const extra = assigned.length > names.length ? ' и ещё ' + (assigned.length - names.length) : '';
    if (names.length) notes.push('Пример из каталога (' + assigned.length + ' анимо) — ' + names.join(', ') + extra + '.');
    notes.push('В примере показатели относятся к каталогу. Состав черновика сохранён без изменений.');
  }
  return {workers: ctx.demo ? currentIds : workers, metrics, notes};
}
