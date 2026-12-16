import {formatDuration, productionSummary} from './production.js';
import {productionFor} from './supply.js';

// Keep a private ledger. Every step assumes the preceding upgrade succeeded,
// including purchases of its missing external resources.
export function upgradeSteps({levels, items, from, target, stock, completed, plan, sources, rate, calculate}) {
  const balance = {...stock};
  const steps = [];
  for (let rv = from + 1; rv <= target; rv++) {
    const level = levels[rv];
    const before = {...balance};
    const layout = {...plan, rv:rv - 1};
    let rows = calculate(level.needs, balance);
    const routes = new Map();
    const external = new Set();
    for (const {id,recipe} of rows) {
      if (id === '1010') continue;
      const route = productionFor(items[id].name, sources, layout, recipe?.recipeId);
      routes.set(id,route);
      // A building unlocked by this very upgrade cannot supply its ingredients.
      if (!route.entries.length || route.entries[0].requiredRV >= rv) external.add(id);
    }
    if (external.size) rows = calculate(level.needs, balance, external);
    const summary = productionSummary(rows, ({id}) => routes.get(id), rate);
    // Pay all demands (including inputs) once. Record every output of a batch,
    // even those that are not needed until a later upgrade.
    for (const {id,required,recipe,batches} of rows) {
      balance[id] = (balance[id] || 0) - required;
      if (!batches) continue;
      for (const [product,amount] of Object.entries(recipe.outputAmounts || {[id]:recipe.yield})) {
        balance[product] = (balance[product] || 0) + batches * amount;
      }
    }
    for (const {id} of rows) balance[id] = Math.max(0,balance[id]);
    const conditions = level.conditions.filter((_,i) => !completed.includes(rv+'-'+i));
    steps.push({rv,level,before,conditions,summary});
  }
  return steps;
}

const fmt = n => n.toLocaleString('ru-RU');
function node(tag,text,cls) {
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  if (cls) el.className=cls;
  return el;
}

function productionStep(stage, items, rv) {
  const {id,recipe,batches,missing,route,stageSeconds}=stage;
  const entry=route.entries[0];
  const li=node('li');
  const name=items[id].name;
  if (route.type==='currency') {
    li.className='pg-blocker';
    li.textContent='Накопи ещё монет дома · '+fmt(missing);
    return li;
  }
  if (!recipe || !entry || entry.requiredRV>=rv) {
    li.className='pg-blocker';
    const reason=entry?.requiredRV>=rv ? ' · постройка доступна с RV '+entry.requiredRV :
      route.type==='limit' ? ' · проверь лимит построек' : '';
    li.textContent='Получи отдельно · '+name+' × '+fmt(missing)+reason;
    return li;
  }
  const action={build:'Нужна постройка',upgrade:'Нужно улучшение',switch:'Назначь рецепт',active:'Запусти'}[route.type];
  const inputs=Object.entries(recipe.inputs).map(([key,n])=>items[key].name+' × '+fmt(n*batches));
  const station=entry.building.name+' ур. '+entry.level.level;
  li.append(node('b',name+' × '+fmt(batches*recipe.yield)+' · '+fmt(batches)+' цикл.'),
    node('span',action+' · '+station+' · '+entry.recipe.name+
      (stageSeconds===null?' · время неизвестно':' · '+formatDuration(stageSeconds))));
  if (stage.available || stage.credited || batches*recipe.yield !== missing) {
    li.append(node('span','На складе '+fmt(stage.available)+
      (stage.credited?' · побочный выпуск '+fmt(stage.credited):'')+' · не хватает '+fmt(missing)));
  }
  const copies = Math.min(stage.stations.length,batches);
  function location(item){
    return /^\d+$/.test(item.instanceId) ? '№'+item.instanceId : 'X '+item.x+' / Z '+item.z;
  }
  if (copies) {
    const each = Math.floor(batches/copies);
    const extra = batches%copies;
    for(const [i,{item}] of stage.stations.slice(0,copies).entries()){
      li.append(node('span',location(item)+' · циклов '+fmt(each+Number(i<extra))));
    }
  } else if (entry.item) {
    li.append(node('span',location(entry.item)));
  }
  if (inputs.length) li.append(node('span','Сырьё · '+inputs.join(', ')));
  return li;
}

export function renderUpgradeSteps(host, steps, items, plan) {
  const expanded=new Set([...host.querySelectorAll('details[open]')].map(el=>el.dataset.rv));
  const initial=!host.childElementCount;
  const seconds=steps.reduce((n,s)=>n+s.level.seconds+s.summary.seconds,0);
  const partial=steps.some(s=>s.summary.blocked.length || s.summary.untimed.length || s.conditions.length);
  host.replaceChildren(node('h2','План повышения'),
    node('p',(plan.example?'Пример базы':'База')+' · RV '+plan.rv+' · '+(partial?'Есть невыполненные условия или нехватка данных':'Все этапы рассчитаны'),'pg-step-total'));
  const timing=node('details');
  timing.className='pg-timing';
  timing.open=expanded.has(undefined);
  timing.append(node('summary','Как рассчитано время'),
    node('p','Сумма известных таймеров при последовательном выпуске и повышении — '+formatDuration(seconds)+
      '. Это не срок готовности базы. Не учтены параллельные цепочки, стройка, переноска и задания. Для всех уровней берём исходную расстановку. Остатки переходят на следующий уровень.','pg-note'));
  host.append(timing);
  if (steps.length && steps[0].rv-1 !== plan.rv) {
    host.append(node('p','Показан отдельный переход. Расчёт начинается с RV '+(steps[0].rv-1)+' и использует постройки из плана базы RV '+plan.rv+'.','pg-blocker'));
  }
  for (const {rv,level,before,conditions,summary} of steps) {
    const detail=node('details');
    detail.dataset.rv=String(rv);
    detail.open=initial ? rv===steps[0].rv : expanded.has(String(rv));
    const status=[];
    if (conditions.length) status.push('условий осталось '+conditions.length);
    if (summary.stages.length) status.push('не хватает позиций '+summary.stages.length);
    detail.append(node('summary','RV '+(rv-1)+' → '+rv+' · '+(status.join(' · ')||'материалы и условия готовы')));
    const materials=node('ul',null,'pg-step-needs');
    for (const [id,n] of Object.entries(level.needs)) {
      const have=before[id]||0;
      materials.append(node('li',items[id].name+' · на складе '+fmt(have)+' из '+fmt(n)+' · '+
        (have>=n?'есть в запасе':'добрать '+fmt(n-have)),have>=n?'pg-done':''));
    }
    detail.append(materials);
    const list=node('ol');
    if (conditions.length) {
      const tasks=node('li','Выполни условия повышения');
      for (const text of conditions) tasks.append(node('span',text));
      list.append(tasks);
    }
    // calculateMaterials visits consumers before their inputs.
    for (const stage of [...summary.stages].reverse()) list.append(productionStep(stage,items,rv));
    list.append(node('li','Когда условия выполнены и материалы собраны, повысь RV до '+rv+
      ' · '+formatDuration(level.seconds)));
    detail.append(list);
    if (summary.untimed.length || summary.blocked.length) {
      detail.append(node('p','Без оценки времени · '+(summary.untimed.length+summary.blocked.length)+' поз.','pg-blocker'));
    }
    host.append(detail);
  }
}
