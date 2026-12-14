// Inputs are optional observations shared by both views during this page visit.
export const rates = {workloadRate: 0, carrierRate: 0};

export function rateInput(key) {
  const input = document.createElement('input');
  Object.assign(input, {type:'number', min:'0', max:'1000000', step:'any',
    value:rates[key] || '', placeholder:'Неизвестно'});
  return input;
}

export const hourly = value => value == null ? '—' :
  value.toLocaleString('ru-RU', {maximumFractionDigits:3});

export function hourlyReport(plan, ctx, crew, result) {
  const flows = new Map();
  const hours = Math.min(168, ctx.hours);
  const stations = new Map(plan.items.map(item => [item.instanceId,item]));
  const name = id => ctx.progress.items[id]?.name || id;
  function flow(id) {
    if (!flows.has(id)) flows.set(id, {id,name:name(id),output:0,used:0,missing:0,
      producers:[],consumers:[],unknown:false,unknownUse:false});
    return flows.get(id);
  }

  const rows = result.rows.filter(row => row.recipeId);
  for (const row of rows) {
    if (!row.recipe) continue;
    for (const [id,count] of row.recipe.outputs) {
      const f = flow(id);
      f.producers.push(row);
      f.output += count * row.cycles;
      if (row.capacity == null) f.unknown = true;
    }
    for (const [id,count] of row.recipe.inputs) {
      const f = flow(id);
      f.consumers.push(row);
      f.used += count * row.cycles;
      f.missing += row.missing[id] || 0;
      if (row.capacity == null) f.unknownUse = true;
    }
  }

  // Unknown supply can affect downstream jobs. Unknown demand can affect
  // competing consumers of a shared ingredient, including their other inputs.
  const uncertain = new Set(rows.filter(r => r.capacity == null && r.recipe));
  for (const row of uncertain) {
    for (const [id] of row.recipe.outputs) flow(id).unknown = true;
    for (const [id] of row.recipe.inputs) flow(id).unknownUse = true;
    for (const [id] of [...row.recipe.inputs,...row.recipe.outputs]) {
      for (const next of flow(id).consumers) if (next.capacity) uncertain.add(next);
    }
  }

  function station(row) {
    const item = stations.get(row.instanceId);
    return (ctx.buildings.get(item.buildingId)?.name || item.buildingId)
      + (/^\d+$/.test(row.instanceId) ? ' №'+row.instanceId : '')
      + ' (' + item.x + ', ' + item.z + ')';
  }

  function reason(row) {
    if (crew.blocked.has(row.instanceId)) {
      const skills = crew.pendingSkills.get(row.instanceId).map(([skill,rank]) => skill+' от '+rank);
      return 'Освободи анимо для работы здесь. Нужные навыки — ' + skills.join(', ') + '.';
    }
    if (row.capacity == null || !row.recipe) return row.reason;
    if (!row.capacity) return 'Увеличь период прогноза.';
    return 'Подготовь запас к началу смены или запусти поставщика раньше.';
  }

  // Walk each blocked supply link once. A shared producer or a circular
  // recipe must not multiply the deficit of the same production line.
  const issues = [];
  const seen = new Set();
  function trace(row) {
    if (seen.has(row) || !row.reason) return;
    seen.add(row);
    const missing = Object.keys(row.missing);
    const label = station(row)+' · '+ctx.catalog.recipes[row.recipeId]?.name;
    if (!missing.length) {
      issues.push(label+' · '+reason(row));
      return;
    }
    for (const id of missing) {
      const {producers,unknown,unknownUse} = flow(id);
      const shortage = name(id)+' × '+hourly(row.missing[id]);
      const stalled = producers.filter(p => p.reason);
      if (unknown || unknownUse) {
        issues.push(label+' · для расчёта дефицита «'+name(id)+'» уточни время связанных рецептов.');
        for (const p of stalled) trace(p);
        continue;
      }
      const advice = !producers.length ? 'Добавь производство или пополни склад.' :
        stalled.length ? 'Проверь поставщика · '+stalled.map(station).join(', ')+'.' :
        'Увеличь выпуск у поставщика или добавь запас · '+producers.map(station).join(', ')+'.';
      issues.push(label+' · дефицит для полной загрузки · '+shortage+'. '+advice);
      for (const p of stalled) trace(p);
    }
  }
  const target = flows.get(ctx.product);
  if (target) target.producers.forEach(trace);
  for (const row of rows) trace(row);

  const products = [...flows.values()];
  let output = 0;
  for (const f of products) {
    output += f.output;
    f.perHour = f.unknown ? null : f.output / hours;
    f.consumed = f.unknownUse ? null : f.used / hours;
    f.net = f.unknown || f.unknownUse ? null : (f.output - f.used) / hours;
  }
  const incomplete = rows.filter(r => r.capacity == null).length;
  const delivery = incomplete ? null : output / hours;
  const estimate = Math.ceil(output / (hours * ctx.carrierRate));
  const carriers = delivery === 0 ? 0 :
    delivery != null && ctx.carrierRate > 0 && Number.isSafeInteger(estimate) ? estimate : null;
  return {flows,issues,incomplete,delivery,carriers};
}

export function deliveryAdvice(report, crew, staffed) {
  if (report.delivery == null) return 'Для расчёта нагрузки на переносчиков уточни время всех рецептов.';
  if (!report.delivery) return 'В этом прогнозе нечего доставлять на склад.';
  const load = 'Расчётная нагрузка на доставку — '+hourly(report.delivery)+' ед./ч, включая промежуточные продукты. ';
  if (report.carriers == null) return load+'Укажи, сколько единиц переносит один анимо за час.';
  const missing = report.carriers - crew.carriers;
  return load+'Нужно переносчиков при этой скорости · '+report.carriers+'.'
    + (staffed && missing > 0 ? ' Освободи ещё '+missing+' с навыком «Переноска».' : '');
}

export function compareOutput(before, after, ctx) {
  const keys = new Set([ctx.product, ...after.flows.keys(), ...before.flows.keys()]);
  const rows = [];
  for (const id of keys) {
    if (!id) continue;
    const a = before.flows.get(id), b = after.flows.get(id);
    if (!a?.producers.length && !b?.producers.length && id !== ctx.product) continue;
    const start = a ? a.perHour : 0, end = b ? b.perHour : 0;
    const delta = start == null || end == null ? null : end - start;
    const name = ctx.progress.items[id].name;
    rows.push({id, name, start, end, delta});
  }
  return rows.sort((a,b) => Number(b.id === ctx.product)-Number(a.id === ctx.product)
    || Math.abs(b.delta)-Math.abs(a.delta) || a.name.localeCompare(b.name, 'ru'));
}
