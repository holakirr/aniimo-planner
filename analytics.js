import {getBasePlan} from './base.js';
import {getJobs} from './staffing.js';
import {getOwnedAniimo} from './roster.js';
import {simulate} from './simulation.js';
import {optimizeProfit} from './profit.js';
import {analyzeCrew} from './analytics-crew.js';
import {catalogRecipes, readState, planFormulas, calculateMaterials} from './progression.js';
import {productionTargets, productionSummary, formatDuration} from './production.js';
import {indexProduction, productionFor} from './supply.js';

const baseKey = 'aniimo.companion.base.v1';
const progressKey = 'aniimo.companion.progression.v1';
const fmt = value => value == null ? '—' : value.toLocaleString('ru-RU',{maximumFractionDigits:2});
function el(tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
function group(cls, ...children) {
  const node = el('div','',cls);
  node.append(...children);
  return node;
}
function field(name, control) {
  const label = el('label',name);
  label.append(control);
  return label;
}
function select(entries) {
  const node = el('select');
  for (const [value,name] of entries) node.add(new Option(name,value));
  return node;
}
function button(name, action, primary = false) {
  const b = el('button',name,primary ? 'primary' : '');
  b.type = 'button';
  b.onclick = action;
  return b;
}
function link(text, href) {
  const a = el('a',text);
  a.href = href;
  return a;
}
function panel(title) {
  const node = el('section','','an-panel');
  node.append(el('h2',title));
  return node;
}
function table(headers, rows) {
  const t = el('table');
  const head = t.createTHead().insertRow();
  for (const h of headers) head.append(el('th',h));
  const body = t.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const v of values) row.insertCell().append(v);
  }
  return group('an-table',t);
}
function list(lines) {
  const ul = el('ul');
  for (const line of lines) ul.append(el('li',line));
  return ul;
}
function kpi(title,value,detail) {
  const node = el('article');
  node.append(el('span',title),el('strong',value),el('small',detail));
  return node;
}
function development(plan, ctx, target, completed, projection, sources, formulas) {
  const section = panel('Развитие с RV '+plan.rv);
  const {progress:{items,levels},stock,workloadRate} = ctx;
  if (!levels[plan.rv+1]) {
    section.append(el('p','Это последний уровень в справочнике.'));
    return section;
  }
  const goal = productionTargets(levels,target,plan.rv);
  const rows = calculateMaterials(items,goal.needs,stock,formulas);
  const future = new Map(calculateMaterials(items,goal.needs,projection,formulas).map(r=>[r.id,r.missing]));
  const summary = productionSummary(rows,r=>productionFor(items[r.id].name,sources,plan,r.recipe?.recipeId),workloadRate);
  const coins = rows.find(r=>r.id==='1010')?.missing || 0;
  section.append(el('p','До RV '+target+' нужно ещё '+fmt(coins)+' монет дома. Повышение уровней займёт '+formatDuration(goal.seconds)+'.'));
  for (let id=plan.rv+1;id<=target;id++) {
    const level = levels[id];
    const needs = Object.entries(level.needs).map(([k,n])=>items[k].name+' × '+fmt(n));
    const details = el('details');
    details.open = id===plan.rv+1;
    details.append(el('summary','RV '+id+' · '+formatDuration(level.seconds)),el('p',needs.join(' · ')),
      list(level.conditions.map((text,i)=>(completed.includes(id+'-'+i)?'Отмечено · ':'Проверить · ')+text)));
    section.append(details);
  }
  const actions = {active:'Произвести',switch:'Сменить рецепт',upgrade:'Улучшить',build:'Построить',limit:'Проверить лимит',external:'Получить отдельно',currency:'Накопить'};
  const stages = new Map(summary.stages.map(s=>[s.id,s]));
  const required = rows.filter(r=>r.missing || future.get(r.id));
  if (required.length) section.append(table(['Ресурс','Не хватает','Через '+ctx.hours+' ч','Что сделать сейчас','Время'],required.map(r=>{
    const stage = stages.get(r.id);
    const route = stage?.route;
    const entry = route?.entries[0];
    let action = route ? actions[route.type] : 'Оставить в запасе';
    if (entry) {
      action += ' · '+entry.building.name+' ур. '+entry.level.level;
      if (entry.requiredRV > plan.rv) action += ' с RV '+entry.requiredRV;
      if (entry.item) action = link(action,'#base?facility='+encodeURIComponent(entry.item.instanceId));
    }
    return [items[r.id].name,fmt(r.missing),fmt(future.get(r.id)||0),action,stage?.stageSeconds ? formatDuration(stage.stageSeconds) : '—'];
  })));
  section.append(el('p','Время известных этапов производства по очереди — '+(summary.seconds ? formatDuration(summary.seconds) : 'нет рассчитанных этапов')+
    '. Без ожидания сырья, работников и стройки. Прочерк означает, что время не рассчитано. Прогноз дефицита предполагает, что база продолжит работать без повышения RV и продаж.'),
    group('an-actions',link('Открыть требования RV','#progression?target='+target)));
  return section;
}
async function data(file) {
  const response = await fetch(new URL(file,import.meta.url));
  if (!response.ok) throw new Error(file);
  return response.json();
}
export async function renderAnalytics(root) {
  const [catalog,progress,jobs] = await Promise.all([data('./buildings.json'),data('./progression.json'),getJobs()]);
  const buildings = new Map(catalog.buildings.map(b=>[b.id,b]));
  const recipes = catalogRecipes(progress.items,catalog);
  const sources = indexProduction(catalog);
  const goods = Object.entries(progress.items).map(([id,p])=>[id,p.name]).sort((a,b)=>a[1].localeCompare(b[1],'ru'));
  const hours = select([[1,'1 час'],[8,'8 часов'],[24,'Сутки'],[168,'Неделя']]);
  hours.value = '24';
  const speed = el('input');
  Object.assign(speed,{type:'number',min:'0',max:'1000000',step:'any',placeholder:'Неизвестна'});
  const product = select(goods);
  const quantity = el('input');
  Object.assign(quantity,{type:'number',min:'0',max:'999999999',step:'1',required:true});
  const message = el('p');
  message.setAttribute('role','status');
  const page = group('an-page');
  root.replaceChildren(page);
  let target;
  function refresh(notice='') {
    const plan = getBasePlan();
    const owned = getOwnedAniimo();
    const {stock,completed} = readState(progress,recipes);
    const ctx = {catalog,progress,jobs,buildings,owned,stock,hours:Number(hours.value),workloadRate:speed.validity.valid ? Number(speed.value) : 0};
    const crew = analyzeCrew(plan,ctx);
    const result = simulate(plan,{...ctx,blocked:crew.blocked});
    const rows = result.rows.filter(r=>r.recipeId);
    const priced = rows.filter(r=>r.margin!=null).length;
    const known = rows.filter(r=>r.capacity!=null && !crew.blocked.has(r.instanceId));
    const capacity = known.reduce((s,r)=>s+r.capacity,0);
    const cycles = known.reduce((s,r)=>s+r.cycles,0);
    const problems = rows.filter(r=>r.reason);
    const ids = new Map(plan.items.map(i=>[i.instanceId,i]));
    const station = item=>link((plan.audit?'№'+item.instanceId+' · ':'')+(buildings.get(item.buildingId)?.name||item.buildingId)+' · '+item.x+', '+item.z,'#base?facility='+encodeURIComponent(item.instanceId));
    const name = id=>catalog.recipes[id]?.name || id || 'Без рецепта';
    const levels = Object.keys(progress.levels).map(Number).filter(n=>n>plan.rv).sort((a,b)=>a-b);
    const rv = select(levels.map(n=>[n,'RV '+n]));
    target = levels.includes(target) ? target : levels[0];
    if (target) rv.value = String(target);
    rv.onchange = ()=>{target=Number(rv.value);refresh();};
    const controls = el('section','','an-controls');
    controls.append(field('Период',hours),field('Скорость, ед./с',speed));
    if (target) controls.append(field('Цель развития',rv));
    const comparison = panel('Сравнение рецептов');
    comparison.hidden = true;
    const keys = [baseKey,progressKey,'aniimo.companion.collection.v1'];
    function signature() {
      try { return JSON.stringify(keys.map(k=>localStorage.getItem(k))); } catch { return null; }
    }
    const before = signature();
    function current() {
      if (before && signature()===before) return true;
      refresh('Данные изменились или хранилище недоступно. Проверь расчёт ещё раз.');
      return false;
    }
    controls.append(button('Оптимизировать прибыль',()=>{
      if (!speed.reportValidity() || !current()) return;
      const proposal = optimizeProfit(plan,ctx);
      const changes = [];
      const items = plan.items.map((item,i)=>{
        const recipeId = proposal.items[i].recipeId;
        if (recipeId===item.recipeId) return item;
        changes.push([station(item),name(item.recipeId),name(recipeId)]);
        const next = {...item,recipeId};
        delete next.powerPlan;
        delete next.climatePlan;
        return next;
      });
      comparison.hidden = false;
      comparison.replaceChildren(el('h2','Сравнение рецептов'),list(proposal.notes));
      if (changes.length) {
        const trial = {...plan,items};
        const after = simulate(trial,{...ctx,blocked:analyzeCrew(trial,ctx).blocked});
        comparison.append(el('p','Маржа за '+ctx.hours+' ч · '+fmt(result.margin)+' → '+fmt(after.margin)+' монет. Проверь остатки для развития и питание построек перед сменой рецептов.'),
          table(['Постройка · X, Z','Сейчас','Предложение'],changes),balances(after.stock,result.stock,'Текущие рецепты','С новыми рецептами'),
          group('an-actions',button('Сохранить рецепты в черновик',()=>{
            if (!speed.reportValidity() || !current()) return;
            try {
              const raw = JSON.parse(localStorage.getItem(baseKey));
              if (raw && (raw.version!==1 || raw.rv!==plan.rv || !Array.isArray(raw.workers) || JSON.stringify(raw.items)!==JSON.stringify(plan.items))) throw new Error();
              localStorage.setItem(baseKey,JSON.stringify({...raw||plan,items,example:false}));
            } catch {message.hidden=false;message.scrollIntoView({block:'nearest'});message.textContent='Не удалось сохранить черновик. Проверь доступ к данным браузера.';return;}
            window.dispatchEvent(new CustomEvent('aniimo-base-change'));
            refresh('Рецепты сохранены в «Плане базы».');
          },true),button('Отмена',()=>{comparison.hidden=true;})));
      }
      comparison.scrollIntoView({block:'nearest'});
    },true));
    const store = el('details');
    store.append(el('summary','Запасы склада ('+Object.keys(stock).length+')'));
    product.onchange = ()=>{quantity.value=stock[product.value]||0;};
    product.onchange();
    const edit = group('an-controls',field('Ресурс',product),field('Количество',quantity),button('Записать остаток',()=>{
      if (!speed.reportValidity() || !quantity.reportValidity() || !current()) return;
      try {
        const saved = JSON.parse(localStorage.getItem(progressKey))||{};
        const next = {...saved.stock,[product.value]:Number(quantity.value)};
        localStorage.setItem(progressKey,JSON.stringify({...saved,stock:next}));
      } catch {message.hidden=false;message.scrollIntoView({block:'nearest'});message.textContent='Не удалось записать остаток.';return;}
      refresh('Остаток сохранён. Прогноз обновлён.');
    }));
    store.open = Boolean(page.querySelector('details[data-stock][open]'));
    store.dataset.stock = '';
    store.append(edit,el('p','Запасы общие с разделом «Развитие RV». Для отсутствующих позиций принят ноль.'));
    function balances(end,start,left,right) {
      const entries = goods.filter(([id])=>(start[id]||0)!==(end[id]||0));
      return entries.length ? table(['Ресурс',left,right],entries.map(([id,n])=>[n,fmt(start[id]||0),fmt(end[id]||0)])) : el('p','Остатки не меняются.');
    }
    const production = panel('Выпуск и простои');
    production.append(el('p','RV '+plan.rv+(plan.example?' · Пример базы':' · Местный черновик')+' · '+rows.length+' построек с рецептом. Без данных из игры. '+(ctx.workloadRate?'Скорость применяется к рецептам без таймера.':'Для рецептов без таймера нужна скорость работы.')),
      balances(result.stock,stock,'На складе','Через '+ctx.hours+' ч'));
    if (rows.length) production.append(table(['Постройка · X, Z','Рецепт','Циклы / максимум','Маржа','Что мешает'],[...problems,...rows.filter(r=>!r.reason)].map(r=>{
      const missing = Object.entries(r.missing).map(([id,n])=>progress.items[id].name+' × '+fmt(n)).join(', ');
      return [station(ids.get(r.instanceId)),name(r.recipeId),fmt(r.cycles)+' / '+fmt(r.capacity),fmt(r.margin),[r.reason,missing].filter(Boolean).join(' ')||'—'];
    })));
    else production.append(link('Выбрать рецепты на карте','#base'));
    const info = el('details');
    info.append(el('summary','Допущения расчёта'),list(result.notes));
    const team = panel('Команда и доставка');
    team.append(list(crew.notes),group('an-actions',link('Состав базы','#base'),link('Мои анимо','#roster')));
    message.textContent = notice;
    message.hidden = !notice;
    const kpis = group('an-kpis',kpi('Загрузка',capacity?fmt(100*cycles/capacity)+' %':'—','Выполнено '+fmt(cycles)+' из '+fmt(capacity)+' возможных циклов с известным временем и доступным составом'),
      kpi('Выпуск',fmt(priced ? result.gross : null),'В монетах по базовым ценам, включая промежуточные продукты'),
      kpi('Маржа',fmt(priced ? result.margin : null),'Выпуск за вычетом сырья. В расчёт вошло '+priced+' из '+rows.length+' рецептов в плане'),
      kpi('Переносчики',plan.workers.length?fmt(crew.carriers):'—',plan.workers.length ? 'Занято на производстве '+crew.assigned+' из '+plan.workers.length : 'Состав не задан. Расчёт без ограничений по работникам.'));
    const overview = panel('Прогноз на '+ctx.hours+' ч');
    overview.append(store,info,group('an-actions',button('К выпуску',()=>production.scrollIntoView()),button('К развитию RV',()=>developmentPanel.scrollIntoView())));
    const developmentPanel = development(plan,ctx,target,completed,result.stock,sources,planFormulas(progress.items,recipes,sources,plan));
    page.replaceChildren(controls,message,comparison,kpis,overview,team,production,developmentPanel);
  }
  hours.onchange = ()=>refresh();
  speed.oninput = ()=>{
    if (!speed.validity.valid) {
      page.querySelectorAll('button').forEach(b=>{b.disabled=true;});
      message.hidden=false;
      message.textContent='Укажи скорость от 0 до 1 000 000 ед./с. Показан предыдущий расчёт.';
      return;
    }
    refresh();
    speed.focus({preventScroll:true});
  };
  refresh();
}
