import {supplierGuard,compareSupply} from './optimize-supply.js';
import {renderCompareMaps} from './compare-map.js';
import {getJobs} from './staffing.js';
import {renderSuggestedTeam,renderPlanPicks,getOwnedAniimo,getCatalogCandidates,getBaseCandidates} from './roster.js';
import {hasWorkTalent} from './roster-recommendations.js';
import {limits} from './crew.js';
import {rates,rateInput,hourlyReport,hourly,deliveryAdvice,compareOutput} from './analytics-flow.js';
import {analyzeCrew} from './analytics-crew.js';
import {simulate} from './simulation.js';
import {calculatePower} from './power.js';

const goals = [
  ['balanced','Баланс производства и доставки'],
  ['rv','Подготовка к следующему RV'],
  ['product','Выпуск выбранного продукта'],
  ['income','Доход от продажи'],
  ['economy','Экономия ресурсов']
];
const node=(tag,text,cls)=>{
  const e=document.createElement(tag);
  if(text!==undefined)e.textContent=text;
  if(cls)e.className=cls;
  return e;
};
const button=(text,action,cls)=>{
  const e=node('button',text,cls);
  e.type='button';e.onclick=action;return e;
};
function section(root,title,lines,open=false){
  if(!lines.length)return;
  const details=node('details'), list=node('ul');
  details.open=open;
  for(const line of lines)list.append(node('li',line));
  details.append(node('summary',title+' · '+lines.length),list);
  root.append(details);
}
const coords=p=>'X '+p.x+' / Z '+p.z;
function compare(plan,next,ctx,crewMatcher){
  const previous=new Map(plan.items.map(p=>[p.instanceId,p]));
  const moves=[],recipes=[];
  const recipe=id=>ctx.catalog.recipes[id]?.name||'без рецепта';
  const seen=new Set();
  for(const p of next.items){
    const old=previous.get(p.instanceId);
    if(!old||seen.has(p.instanceId)||p.level!==old.level||p.buildingId!==old.buildingId)throw Error('Состав построек изменился.');
    seen.add(p.instanceId);
    const b=ctx.buildings.get(p.buildingId);
    const name=b.name+(/^\d+$/.test(p.instanceId)?' №'+p.instanceId:'');
    if(old.x!==p.x||old.z!==p.z||old.rotation!==p.rotation){
      if(![p.x,p.z].every(n=>Number.isInteger(n*4))||![0,90,180,270].includes(p.rotation)||ctx.positionIssue(p,next.items))
        throw Error('Проверь место для «'+name+'».');
      moves.push(name+' · '+coords(old)+' → '+coords(p)+(old.rotation!==p.rotation?' · '+p.rotation+'°':''));
      delete p.climatePlan;
    }
    if(old.recipeId!==p.recipeId){
      if(p.recipeId&&!b.levels.find(l=>l.level===p.level).recipes.includes(p.recipeId))throw Error('Недоступный рецепт для «'+name+'».');
      recipes.push(name+' · '+coords(p)+' · '+recipe(old.recipeId)+' → '+recipe(p.recipeId));
      delete p.powerPlan;delete p.climatePlan;
    }
  }
  if(seen.size!==plan.items.length)throw Error('Часть построек отсутствует.');
  const person=id=>{
    const pet=ctx.owned.find(p=>p.id===id);
    return pet?pet.name+(pet.level?' · ур. '+pet.level:'')+' · '+id.slice(-6):id.slice(-6);
  };
  const joined=next.workers.filter(id=>!plan.workers.includes(id));
  const left=plan.workers.filter(id=>!next.workers.includes(id));
  const selected=new Set(next.workers);
  const roles=new Map();
  if(joined.length){
    const pool=new Map(ctx.candidates.filter(p=>selected.has(p.id)).map(p=>[p.id,p]));
    for(const {pet,role} of crewMatcher(next,ctx,pool).match(next,[...pool.values()])){
      if(!pet)continue;
      const bonus=hasWorkTalent(pet,role.talent)?' · '+role.talent:'';
      roles.set(pet.id,role.label+' · '+role.skill+' '+pet.work[role.skill]+bonus);
    }
  }
  const team=[...joined.map(id=>'Добавить · '+person(id)+' · '+(roles.get(id)||'подмена')),
    ...left.map(id=>'Убрать из состава · '+person(id))];
  const metrics=[];
  if(plan.rv>=12){
    const power=[plan,next].map(p=>calculatePower(p,ctx.size));
    if(power.some(x=>x.demand)){
      metrics.push({label:'Вне сети',before:power[0].uncovered.length,after:power[1].uncovered.length},
        {label:'Дефицит мощности',before:power[0].shortage,after:power[1].shortage});
    }
  }
  return {moves,recipes,team,metrics};
}

function project(scope,ctx){
    const crew=analyzeCrew(scope,ctx);
    const result=simulate(scope,{...ctx,blocked:crew.blocked});
    const report=hourlyReport(scope,ctx,crew,result);
    return {...report,crew,staffed:scope.workers.length>0,notes:result.notes};
}
function forecast(before,next,ctx){
  const after=project(next,ctx);
  const output=compareOutput(before,after,ctx);
  if(before.staffed!==after.staffed) {
    for(const row of output) row.delta=null;
  }
  const metrics=[];
  function metric(label,get){
    metrics.push({label,before:hourly(get(before)),after:hourly(get(after))});
  }
  if(before.staffed||after.staffed){
    metric('Заняты на производстве',r=>r.staffed?r.crew.assigned:null);
    metric('Постройки без команды',r=>r.staffed?r.crew.blocked.size:null);
    metric('Свободные переносчики',r=>r.staffed?r.crew.carriers:null);
  }
  if(ctx.carrierRate)metric('Нужно переносчиков',r=>r.carriers);
  if(before.incomplete||after.incomplete)metric('Рецепты без расчёта времени',r=>r.incomplete);
  return {before,after,output,metrics};
}

function showForecast(root,{before,after,output}){
  if(!output.length)return;
  const panel=node('section',undefined,'opt-flow');
  panel.append(node('h3','Выпуск в час'),node('p','Среднее за сутки при одинаковых начальных запасах. Электроснабжение, время доставки и бонусы не учтены.'));
  if(!before.staffed||!after.staffed){
    panel.append(node('p',!before.staffed&&!after.staffed?'Состав пуст. Показан выпуск без ограничения по работникам.':
      (!before.staffed?'До изменений':'После изменений')+' состав пуст. Этот вариант рассчитан без ограничения по работникам. Разницу с реальным составом не считаем.','opt-warning'));
  }
  if(before.incomplete||after.incomplete){
    panel.append(node('p','Прочерк означает, что не хватает данных для рецепта или связанной цепочки. Укажи скорость работы для рецептов без таймера.','opt-warning'));
  }
  const table=node('table');
  const head=table.createTHead().insertRow();
  for(const name of ['Продукт','До','После','Разница'])head.append(node('th',name));
  const body=table.createTBody();
  for(const {name,start,end,delta} of output){
    const row=body.insertRow();
    row.append(node('th',name));
    for(const value of [start,end])row.insertCell().textContent=hourly(value);
    const diff=row.insertCell();
    diff.textContent=(delta>0?'+':'')+hourly(delta);
    if(delta)diff.className=delta>0?'opt-gain':'opt-loss';
  }
  panel.append(table);
  if(body.rows.length>5){
    const more=button('Показать все продукты ('+body.rows.length+')',()=>toggle(more.getAttribute('aria-expanded')!=='true'));
    function toggle(open){
      for(const row of Array.from(body.rows).slice(5))row.hidden=!open;
      more.setAttribute('aria-expanded',String(open));
      more.textContent=open?'Свернуть таблицу':'Показать все продукты ('+body.rows.length+')';
    }
    toggle(false);
    panel.append(more);
  }
  panel.append(node('p',deliveryAdvice(after,after.crew,after.staffed)));
  section(panel,'Узкие места после изменений',after.issues,after.issues.length<=3);
  section(panel,'Узкие места до изменений',before.issues);
  section(panel,'Навыки после изменений · число построек',[...after.crew.needs].map(([key,n])=>key+' · '+n));
  section(panel,'Как рассчитан выпуск',[...new Set([...before.notes,...after.notes,...after.crew.notes])]);
  root.append(panel);
}

export async function optimize(plan,ctx){
  const [{optimizeRecipes},{optimizeLayout,siteGuard,climateMetric},{optimizeCrew,crewMatcher}]=await Promise.all([
    import('./optimize-recipes.js'),import('./optimize-layout.js'),import('./optimize-crew.js')
  ]);
  ctx={...ctx,originalPlan:plan,hours:24,owned:ctx.owned??ctx.candidates};
  const layout=optimizeLayout(plan,ctx);
  const checkSite=siteGuard(plan,ctx), checkSuppliers=supplierGuard(plan.items,ctx.catalog);
  const rejected=new Set();
  const allowRecipes=items=>{
    const reason=checkSuppliers(items)||checkSite(items);
    if(reason)rejected.add(reason);
    return !reason;
  };
  if(!allowRecipes(layout.items))throw Error('Не удалось сохранить подключения и условия для культур.');
  const placed={...structuredClone(plan),items:layout.items};
  const recipes=optimizeRecipes(placed,{...ctx,allowRecipes});
  const baseline=project(plan,ctx);
  const reserveCarriers=baseline.carriers??baseline.crew.carriers;
  let tested=0;
  function choose(items){
    const scope={...placed,items};
    const options=new Map();
    function evaluate(workers){
      const key=JSON.stringify(workers);
      if(!options.has(key)){
        const next={...scope,workers};
        const projection=forecast(baseline,next,ctx);
        const {reasons,score}=compareSupply(projection,ctx);
        for(const reason of reasons)rejected.add(reason);
        options.set(key,{next,projection,reasons,score});
        tested++;
      }
      return options.get(key);
    }
    const compareCrew=ids=>evaluate(ids).score;
    const crew=optimizeCrew(scope,{...ctx,compareCrew,reserveCarriers});
    return {...evaluate(ctx.demo?plan.workers.slice():crew.workers),crew};
  }
  let choice=choose(recipes.items);
  if(choice.reasons.length){
    choice=choose(layout.items);
    recipes.metrics=[];
    recipes.notes=['Сохранены прежние рецепты. Смена ухудшала снабжение, доступность работников или выпуск по цели.'];
  }
  if(choice.reasons.length||!allowRecipes(choice.next.items))throw Error('Не удалось сохранить условия производства.');
  const {next,projection,crew}=choice;
  const decisions=['Проверено сочетаний рецептов и состава · '+tested+'.'];
  if(rejected.size){
    const reasons=[...rejected].sort((a,b)=>Number(a.startsWith('потеря поставщика'))-Number(b.startsWith('потеря поставщика')));
    decisions.push('Причины отказа от других вариантов — '+reasons.slice(0,5).join(', ')+(reasons.length>5?' и ещё '+(reasons.length-5):'')+'.');
  }
  if(next.items===recipes.items&&recipes.tradeoff)decisions.push(recipes.tradeoff);
  const losses=projection.output.filter(row=>row.delta<0);
  if(losses.length)decisions.push('Снизится выпуск в час · '+losses.slice(0,4).map(r=>r.name+' '+hourly(r.delta)).join(', ')+(losses.length>4?' и ещё '+(losses.length-4):'')+'.');
  if(projection.after.crew.carriers<baseline.crew.carriers)decisions.push('На доставке останется меньше анимо · '+baseline.crew.carriers+' → '+projection.after.crew.carriers+'.');
  if(projection.after.carriers==null)decisions.push('Хватит ли переносчиков, неизвестно. Для оценки нужны длительность циклов и скорость переноски.');
  if(projection.after.incomplete||baseline.incomplete)decisions.push('Для рецептов без времени проверены связи поставщиков. Выпуск и дефицит в связанных цепочках неизвестны.');
  layout.metrics=layout.metrics.filter(m=>m.label!=='Условия для культур');
  const climate=climateMetric(plan,next,ctx);
  if(climate.unknown)decisions.push('У '+climate.unknown+' посадок нельзя определить температуру. Проверь режимы и пересечение зон обогрева и охлаждения.');
  layout.metrics.push(climate);
  if(next.workers.length>limits[plan.rv-1]||new Set(next.workers).size!==next.workers.length||
    next.workers.some(id=>!ctx.candidates.some(p=>p.id===id)&&!plan.workers.includes(id)))throw Error('Проверь доступность анимо.');
  const diff=compare(plan,next,ctx,crewMatcher);
  layout.metrics=layout.metrics.filter(m=>!['Переносы','Электроподключение','Дефицит мощности'].includes(m.label));
  recipes.metrics=recipes.metrics.filter(m=>m.label!=='Смены рецепта');
  crew.metrics=ctx.demo?[]:crew.metrics.filter(m=>m.label!=='На переноске');
  const parts=[recipes,layout,crew];
  if(diff.team.length)crew.notes.push('Указаны подходящие работы. Место работы в игре не закрепляется.');
  return {next,...diff,projection,decisions,metrics:[...projection.metrics,...parts.flatMap(p=>p.metrics),...diff.metrics],notes:parts.flatMap(p=>p.notes)};
}

export function openOptimizer(plan,context,commit){
  const dialog=node('dialog',undefined,'opt-dialog');
  dialog.setAttribute('aria-labelledby','opt-title');
  const form=node('form',undefined,'opt-form'),header=node('header',undefined,'opt-header');
  const title=node('h2',context.report?'Твой план · RV '+plan.rv:'Оптимизировать базу');title.id='opt-title';
  const close=()=>dialog.close();
  header.append(title,button('Закрыть',close));
  const fields=node('div',undefined,'opt-fields'),results=node('div',undefined,'opt-results');
  const actions=node('footer',undefined,'opt-actions');
  const goal=node('select'),product=node('select');
  const goalLabel=node('label','Цель'),productLabel=node('label','Продукт');
  for(const [key,name] of goals)goal.add(new Option(name,key));
  if(context.specialize){
    goal.add(new Option('Сократить путь до складов','storage'));
    const grid=new Option(plan.rv<12?'Электросеть с RV 12':'Подключить постройки к сети','grid');
    grid.disabled=plan.rv<12;
    goal.add(grid);
  }
  goal.querySelector('[value=rv]').disabled=plan.rv>=limits.length;
  if(context.initialGoal)goal.value=context.initialGoal;
  goalLabel.append(goal);productLabel.append(product);productLabel.hidden=true;
  const speed=rateInput('workloadRate'),delivery=rateInput('carrierRate');
  const speedLabel=node('label','Работа, ед./с'),deliveryLabel=node('label','Один переносчик, ед./ч');
  speedLabel.append(speed);deliveryLabel.append(delivery);
  const parameters=node('details',undefined,'opt-rates'),inputs=node('div');
  inputs.append(speedLabel,deliveryLabel);
  parameters.append(node('summary','Скорости для прогноза'),inputs);
  fields.append(goalLabel,productLabel,parameters);
  const run=button('Рассчитать',calculate,'primary'),save=button('Сохранить в черновик',apply,'primary');
  save.hidden=true;run.disabled=true;
  actions.append(button('Отмена',close),run,save);
  results.setAttribute('aria-live','polite');
  if(context.report){
    dialog.classList.add('personal-report');
    actions.firstChild.remove();
    run.textContent='Пересчитать';
  }
  form.append(header,fields,results,actions);
  form.onsubmit=e=>e.preventDefault();
  dialog.append(form);document.body.append(dialog);
  window.addEventListener('hashchange',close,{once:true});
  dialog.onclose=()=>{window.removeEventListener('hashchange',close);dialog.remove();};
  dialog.showModal();
  let proposal,ctx,stamp,ready=false,loadError='';
  const progressKey='aniimo.companion.progression.v1';
  const petsKey='aniimo.companion.collection.v1';
  const version=()=>JSON.stringify([localStorage.getItem(petsKey),localStorage.getItem(progressKey)]);
  function reset(){
    proposal=null;save.hidden=true;run.hidden=false;
    productLabel.hidden=goal.value!=='product';
    parameters.hidden=['grid','storage'].includes(goal.value);
    run.disabled=!plan.items.length || (!parameters.hidden && !ready);
    if(run.disabled){
      results.textContent=loadError||'Загружаем справочники…';
      return;
    }
    if(parameters.hidden){
      results.replaceChildren(node('p',goal.value==='grid'?'Проверим нагрузку сети и покажем, где добавить столбы.':'Покажем, куда передвинуть склады, чтобы сократить расстояние до производств.'));
      return;
    }
    results.replaceChildren(node('p','RV '+plan.rv+' · '+plan.items.length+' построек. Расчёт использует текущую карту и запасы из раздела «Развитие RV». Покупок не будет.'));
    if(ctx?.demo)results.append(node('p','Коллекция пуста. Покажем подходящие формы из каталога, состав останется прежним.'));
  }
  goal.onchange=product.onchange=speed.oninput=delivery.oninput=reset;
  function fail(text){results.replaceChildren(node('p',text));save.hidden=true;run.hidden=false;}
  async function prepare(){
    if(!plan.items.length && !context.report){loadError='Добавь постройки или выбери шаблон RV.';reset();return;}
    results.textContent='Загружаем справочники…';
    try{
      const owned=getOwnedAniimo(),demo=!owned.length;
      stamp=version();
      const [progress,jobs,candidates]=await Promise.all([
        fetch(new URL('./progression.json',import.meta.url)).then(r=>{if(!r.ok)throw Error();return r.json();}),getJobs(),demo?getCatalogCandidates():getBaseCandidates()
      ]);
      let stock={};
      try{stock=JSON.parse(localStorage.getItem(progressKey))?.stock||{};}catch{}
      ctx={...context,progress,jobs,candidates,owned,demo,stock};
      const {availableProducts}=await import('./optimize-recipes.js');
      const products=availableProducts(plan,ctx).map(id=>[id,progress.items[id]])
        .sort((a,b)=>a[1].name.localeCompare(b[1].name,'ru'));
      for(const [id,p] of products)product.add(new Option(p.name,id));
      goal.querySelector('[value=product]').disabled=!products.length;
      ready=true;reset();
      if(context.initialGoal && goal.value===context.initialGoal && dialog.open)await calculate();
    }catch{loadError='Не удалось загрузить данные для этой цели. Проверь соединение и открой расчёт заново.';reset();}
  }
  async function report(next,message){
    const layout=node('details');
    layout.append(node('summary','Расстановка, рецепты и работники'),...Array.from(results.childNodes));
    const production=node('details'),steps=node('div');
    production.append(node('summary',ctx.progress.levels[plan.rv+1]?'Производство для RV '+(plan.rv+1):'Развитие RV'),steps);
    const overview=node('div',undefined,'flow-overview');
    const fighters=node('details'),team=node('div');
    fighters.append(node('summary','Боевой отряд'),team);
    if(!ctx.demo){
      const teamHint=node('p','Меняй противника, чтобы пересобрать отряд. Уровни и таланты можно уточнить по скриншотам карточек в «Анимо».');
      fighters.append(teamHint);
    }
    const picks=node('details'),panel=node('div',undefined,'personal-picks');
    picks.append(node('summary','Кого развивать и назначить на базу'),panel);
    results.append(node('h3',plan.example?'Пример расстановки · RV '+plan.rv:'База · RV '+plan.rv),node('p',message),overview,production,fighters,layout,picks);
    if(ctx.demo){
      const link=node('a','Добавить анимо из бокса');link.href='#plan';
      team.append(link);picks.remove();
    }else{
      try{
        const summary=node('p');
        overview.append(summary);
        await renderSuggestedTeam(team,next,names=>{
          summary.textContent=names.length?'В отряд · '+names.join(', '):'Для отряда нет доступных кандидатов.';
        });
      }catch{team.textContent='Не удалось подобрать отряд. Проверь коллекцию.';}
      try{await renderPlanPicks(panel,next,ctx.jobs);}catch{panel.textContent='Проверь данные в разделе «Анимо».';}
    }
    try{
      const {renderRVProduction}=await import('./rv-production.js');
      const step=await renderRVProduction(steps,{plan:next,data:ctx.progress,catalog:ctx.catalog});
      if(step){
        const needs=Object.entries(step.level.needs).flatMap(([id,n])=>{
          const missing=n-(step.before[id]||0);
          return missing>0?[ctx.progress.items[id].name+' × '+missing.toLocaleString('ru-RU')]:[];
        });
        overview.prepend(node('p',needs.length?'До RV '+step.rv+' не хватает · '+needs.join(', '):'Запасы для следующего RV собраны. Проверь условия повышения.'));
      }
    }catch{steps.textContent='Проверь данные в разделе «Развитие».';}
    if(stamp!==version())throw Error('Коллекция или склад изменились. Открой план заново.');
  }
  async function calculate(){
    if(goal.disabled||!dialog.open)return;
    if(['grid','storage'].includes(goal.value)){
      close();context.specialize(goal.value);return;
    }
    if(!speed.validity.valid||!delivery.validity.valid){
      parameters.open=true;
      form.reportValidity();return;
    }
    rates.workloadRate=Number(speed.value);rates.carrierRate=Number(delivery.value);
    parameters.open=false;
    run.disabled=goal.disabled=product.disabled=speed.disabled=delivery.disabled=true;
    results.textContent='Сравниваем варианты…';
    try{
      if(context.report && !plan.items.length){
        results.textContent='Выбери шаблон RV или добавь постройки на карту.';
        await report(plan,'Карта пустая. В расчёте указаны необходимые постройки.');
        run.hidden=true;return;
      }
      proposal=await optimize(plan,{...ctx,...rates,goal:goal.value,product:goal.value==='product'?product.value:''});
      const {metrics,notes,moves,recipes,team}=proposal;
      const changed=moves.length+recipes.length+team.length;
      results.replaceChildren(node('h3',changed?'Что изменится':'Не нашли полезных изменений'));
      const cards=node('div',undefined,'opt-metrics');
      const changedMetrics=metrics.filter(m=>String(m.before)!==String(m.after));
      for(const {label,before,after} of changedMetrics){
        const card=node('div');card.append(node('span',label),node('strong',before+' → '+after));cards.append(card);
      }
      if(cards.children.length)results.append(cards);
      section(results,'Выбор варианта и компромиссы',proposal.decisions,true);
      showForecast(results,proposal.projection);
      if(moves.length)renderCompareMaps(results,plan.items,proposal.next.items,context.buildings);
      const same=metrics.filter(m=>String(m.before)===String(m.after)&&m.before!=='0 из 0');
      section(results,'Без изменений',same.map(m=>m.label+' · '+m.before));
      if(ctx.demo)results.append(node('p','Пример из каталога. Для подбора своего состава добавь анимо в коллекцию.'));
      results.append(node('p','Переносы · '+moves.length+'   /   Рецепты · '+recipes.length+'   /   В состав +'+team.filter(t=>t.startsWith('Добавить')).length+'   /   Из состава −'+team.filter(t=>t.startsWith('Убрать')).length));
      section(results,'Рецепты',recipes,recipes.length<4);
      section(results,'Состав',team,team.length<5);
      section(results,'Обоснование',notes,true);
      results.append(node('p','Это оценка по справочникам. Реальные простои и сезонные бонусы могут изменить результат. Меняется только локальный черновик.'));
      if(context.report){
        await report(proposal.next,changed?'Предложено изменений · '+changed+'. Производство и отряд рассчитаны для этого варианта. Сохранение обновит только черновик базы.':'Расстановка сохранена без изменений. Расчёт по текущему плану.');
      }else if(goal.value==='rv'){
        const production=node('section');
        results.append(production);
        try{
          const {renderRVProduction}=await import('./rv-production.js');
          await renderRVProduction(production,{plan:proposal.next,data:ctx.progress,catalog:ctx.catalog});
        }catch{
          production.textContent='Не удалось рассчитать выпуск для следующего RV. Проверь запасы в разделе «Развитие».';
        }
        if(!ctx.demo){
          const picks=node('details'),panel=node('div',undefined,'personal-picks');
          picks.append(node('summary','Анимо с учётом предложенного состава'),panel);
          results.append(picks);
          try{
            await renderPlanPicks(panel,proposal.next,ctx.jobs);
          }catch{panel.textContent='Для подбора проверь данные в разделе «Анимо».';}
        }
      }
      if(stamp!==version()){
        fail('Коллекция или запасы изменились. Открой расчёт заново.');
        proposal=null;return;
      }
      results.scrollTop=0;save.hidden=!changed;run.hidden=true;
    }catch(error){fail('Не удалось рассчитать план. '+error.message);}
    finally{run.disabled=goal.disabled=product.disabled=speed.disabled=delivery.disabled=false;}
  }
  function apply(){
    if(!proposal)return;
    try{
      if(stamp!==version()||!commit(proposal.next)){
        fail('Данные изменились или браузер не смог сохранить план. Закрой окно и повтори расчёт.');run.disabled=true;return;
      }
      const next = proposal.next;
      close();
      import('./steps.js').then(m=>m.openSteps(plan,next)).catch(()=>alert('План сохранён. Не удалось открыть инструкцию.'));
    }catch{fail('Не удалось сохранить черновик. Проверь хранилище браузера.');}
  }
  prepare();
}
