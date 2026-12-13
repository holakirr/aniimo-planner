import {drawLayoutPreview} from './rv-layout.js';
import {getJobs} from './staffing.js';
import {getOwnedAniimo,getCatalogCandidates,getBaseCandidates} from './roster.js';
import {hasWorkTalent} from './roster-recommendations.js';
import {limits,recommend} from './crew.js';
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
function showMaps(results,plan,next,buildings){
  const pair=node('div',undefined,'opt-maps');
  const source=new Map(plan.items.map(p=>[p.instanceId,p]));
  const changed=new Set(next.items.filter(p=>{
    const old=source.get(p.instanceId);
    return p.x!==old.x||p.z!==old.z||p.rotation!==old.rotation;
  }).map(p=>p.instanceId));
  for(const [label,items] of [['Сейчас',plan.items],['После переносов',next.items]]){
    const figure=node('figure'),map=node('div',undefined,'rv-layout-preview');
    drawLayoutPreview(map,items,buildings);
    items.forEach((p,i)=>{if(changed.has(p.instanceId))map.children[i].classList.add('opt-moved');});
    figure.append(node('figcaption',label),map);pair.append(figure);
  }
  results.append(pair);
}
const coords=p=>'X '+p.x+' / Z '+p.z;
function compare(plan,next,ctx){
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
    for(const {pet,role} of recommend(next,ctx.jobs,ctx.buildings,ctx.candidates.filter(p=>selected.has(p.id)))){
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

export async function optimize(plan,ctx){
  const [{optimizeRecipes},{optimizeLayout},{optimizeCrew}]=await Promise.all([
    import('./optimize-recipes.js'),import('./optimize-layout.js'),import('./optimize-crew.js')
  ]);
  ctx={...ctx,originalPlan:plan};
  const next=structuredClone(plan);
  const recipes=optimizeRecipes(next,ctx);
  next.items=recipes.items;
  const layout=optimizeLayout(next,ctx);
  next.items=layout.items;
  const crew=optimizeCrew(next,ctx);
  next.workers=ctx.demo?plan.workers.slice():crew.workers;
  if(next.workers.length>limits[plan.rv-1]||new Set(next.workers).size!==next.workers.length||
    next.workers.some(id=>!ctx.candidates.some(p=>p.id===id)&&!plan.workers.includes(id)))throw Error('Проверь доступность анимо.');
  const diff=compare(plan,next,ctx);
  layout.metrics=layout.metrics.filter(m=>!['Переносы','Электроподключение','Дефицит мощности'].includes(m.label));
  recipes.metrics=recipes.metrics.filter(m=>m.label!=='Смены рецепта');
  if(ctx.demo)crew.metrics=[];
  const parts=[recipes,layout,crew];
  if(diff.team.length)crew.notes.push('Указаны подходящие работы. Место работы в игре не закрепляется.');
  return {next,...diff,metrics:[...parts.flatMap(p=>p.metrics),...diff.metrics],notes:parts.flatMap(p=>p.notes)};
}

export function openOptimizer(plan,context,commit){
  const dialog=node('dialog',undefined,'opt-dialog');
  dialog.setAttribute('aria-labelledby','opt-title');
  const form=node('form',undefined,'opt-form'),header=node('header',undefined,'opt-header');
  const title=node('h2','Оптимизировать базу');title.id='opt-title';
  const close=()=>dialog.close();
  header.append(title,button('Закрыть',close));
  const fields=node('div',undefined,'opt-fields'),results=node('div',undefined,'opt-results');
  const actions=node('footer',undefined,'opt-actions');
  const goal=node('select'),product=node('select');
  const goalLabel=node('label','Цель'),productLabel=node('label','Продукт');
  for(const [key,name] of goals)goal.add(new Option(name,key));
  goal.querySelector('[value=rv]').disabled=plan.rv>=22;
  goalLabel.append(goal);productLabel.append(product);productLabel.hidden=true;
  fields.append(goalLabel,productLabel);
  const run=button('Рассчитать',calculate,'primary'),save=button('Сохранить в черновик',apply,'primary');
  save.hidden=true;run.disabled=true;
  actions.append(button('Отмена',close),run,save);
  results.setAttribute('aria-live','polite');
  form.append(header,fields,results,actions);
  form.onsubmit=e=>e.preventDefault();
  dialog.append(form);document.body.append(dialog);
  window.addEventListener('hashchange',close,{once:true});
  dialog.onclose=()=>{window.removeEventListener('hashchange',close);dialog.remove();};
  dialog.showModal();
  let proposal,ctx,stamp;
  const progressKey='aniimo.companion.progression.v1';
  const version=()=>JSON.stringify([getOwnedAniimo(),localStorage.getItem(progressKey)]);
  function reset(){
    proposal=null;save.hidden=true;run.hidden=false;
    productLabel.hidden=goal.value!=='product';
    results.replaceChildren(node('p','RV '+plan.rv+' · '+plan.items.length+' построек. Расчёт использует текущую карту и запасы из раздела «Развитие RV». Покупок не будет.'));
    if(ctx?.demo)results.append(node('p','Коллекция пуста. Покажем подходящие формы из каталога, состав останется прежним.'));
  }
  goal.onchange=product.onchange=reset;
  function fail(text){results.replaceChildren(node('p',text));save.hidden=true;run.hidden=false;}
  async function prepare(){
    if(!plan.items.length){fail('Добавь постройки или выбери расстановку по RV.');return;}
    results.textContent='Загружаем справочники…';
    try{
      const owned=getOwnedAniimo(),demo=!owned.length;
      stamp=version();
      const [progress,jobs,candidates]=await Promise.all([
        fetch(new URL('./progression.json',import.meta.url)).then(r=>r.json()),getJobs(),demo?getCatalogCandidates():getBaseCandidates()
      ]);
      let stock={};
      try{stock=JSON.parse(localStorage.getItem(progressKey))?.stock||{};}catch{}
      ctx={...context,progress,jobs,candidates,owned,demo,stock};
      const {availableProducts}=await import('./optimize-recipes.js');
      const products=availableProducts(plan,ctx).map(id=>[id,progress.items[id]])
        .sort((a,b)=>a[1].name.localeCompare(b[1].name,'ru'));
      for(const [id,p] of products)product.add(new Option(p.name,id));
      goal.querySelector('[value=product]').disabled=!products.length;
      run.disabled=false;reset();
    }catch{fail('Не удалось прочитать справочники или хранилище браузера. Проверь доступ и открой расчёт заново.');}
  }
  async function calculate(){
    if(goal.disabled)return;
    run.disabled=goal.disabled=product.disabled=true;
    results.textContent='Сравниваем варианты…';
    try{
      proposal=await optimize(plan,{...ctx,goal:goal.value,product:goal.value==='product'?product.value:''});
      const {metrics,notes,moves,recipes,team}=proposal;
      const changed=moves.length+recipes.length+team.length;
      results.replaceChildren(node('h3',changed?'Что изменится':'Не нашли полезных изменений'));
      const cards=node('div',undefined,'opt-metrics');
      const changedMetrics=metrics.filter(m=>String(m.before)!==String(m.after));
      for(const {label,before,after} of changedMetrics){
        const card=node('div');card.append(node('span',label),node('strong',before+' → '+after));cards.append(card);
      }
      if(cards.children.length)results.append(cards);
      const same=metrics.filter(m=>String(m.before)===String(m.after)&&m.before!=='0 из 0');
      section(results,'Без изменений',same.map(m=>m.label+' · '+m.before));
      if(ctx.demo)results.append(node('p','Пример из каталога. Для подбора своего состава добавь анимо в коллекцию.'));
      if(moves.length)showMaps(results,plan,proposal.next,context.buildings);
      results.append(node('p','Переносы · '+moves.length+'   /   Рецепты · '+recipes.length+'   /   В состав +'+team.filter(t=>t.startsWith('Добавить')).length+'   /   Из состава −'+team.filter(t=>t.startsWith('Убрать')).length));
      section(results,'Расстановка',moves,moves.length<4);
      section(results,'Рецепты',recipes,recipes.length<4);
      section(results,'Состав',team,team.length<5);
      section(results,'Обоснование',notes,true);
      results.append(node('p','Это оценка по справочникам. Реальные простои и сезонные бонусы могут изменить результат. Меняется только локальный черновик.'));
      results.scrollTop=0;save.hidden=!changed;run.hidden=true;
    }catch(error){fail('Не удалось рассчитать план. '+error.message);}
    finally{run.disabled=goal.disabled=product.disabled=false;}
  }
  function apply(){
    if(!proposal)return;
    try{
      if(stamp!==version()||!commit(proposal.next)){
        fail('Данные изменились или браузер не смог сохранить план. Закрой окно и повтори расчёт.');run.disabled=true;return;
      }
      close();
    }catch{fail('Не удалось сохранить черновик. Проверь хранилище браузера.');}
  }
  prepare();
}
