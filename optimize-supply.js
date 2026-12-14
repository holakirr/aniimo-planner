// A switch must not remove the last local source of an ingredient still
// consumed on the map. This test also works for recipes with no known timer.
export function supplierGuard(items, catalog) {
  function links(stations) {
    const made = new Set(), used = new Set();
    for (const item of stations) {
      const recipe = catalog.recipes[item.recipeId];
      if (!recipe) continue;
      for (const [name] of recipe.outputs) made.add(name);
      for (const [name] of recipe.inputs) used.add(name);
    }
    return {made, used};
  }
  const original = links(items);
  return stations => {
    const next = links(stations);
    for (const name of next.used) {
      if (original.made.has(name) && !next.made.has(name)) return 'потеря поставщика «'+name+'»';
    }
    return '';
  };
}

export function compareSupply({before,after,output},ctx) {
  const reasons = [];
  // An empty roster models unlimited labor. It is not a measured baseline.
  const comparable = before.staffed === after.staffed;
  if (before.staffed && after.crew.blocked.size > before.crew.blocked.size)
    reasons.push('больше построек без работников');
  const shortfall = r => Math.max(0,r.carriers-r.crew.carriers);
  if (before.staffed && before.crew.carriers && !after.crew.carriers)
    reasons.push('не останется переносчиков');
  else if (before.staffed && before.carriers != null && after.carriers != null && shortfall(after)>shortfall(before))
    reasons.push('растёт нехватка переносчиков');
  const active = (flow,crew) => flow?.producers.some(p=>!crew.blocked.has(p.instanceId));
  for (const [id,next] of after.flows) {
    if (!next.consumers.length) continue;
    const flow = before.flows.get(id);
    if (before.staffed && active(flow,before.crew) && !active(next,after.crew)) {
      reasons.push('нет работника для поставки «'+next.name+'»');
      break;
    }
    // A faster consumer can starve the rest even with unchanged production.
    // Unknown durations are surfaced separately, never counted as zero supply.
    if (comparable && next.net!=null && (!flow || flow.net!=null) && next.missing>(flow?.missing??0)) {
      reasons.push('растёт дефицит «'+next.name+'»');
      break;
    }
  }
  const target = ctx.goal==='product' ? output.find(row=>row.id===ctx.product) : null;
  if (comparable && target?.delta<0) reasons.push('падает выпуск выбранного продукта');
  const working = [...after.flows.values()].filter(f=>f.output>0 && !f.unknown).length;
  const score = [Number(!reasons.length),Number(after.staffed),target?.end??0,
    after.carriers==null ? Math.min(after.crew.carriers,before.crew.carriers) : -shortfall(after),
    -after.crew.blocked.size,working];
  return {reasons,score};
}
