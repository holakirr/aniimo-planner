import {improveEnvironment} from './environment.js';
import {readCollection} from './collection-import.js';
import {getJobs} from './staffing.js';
import {getOwnedAniimo} from './roster.js';

export function improve(data,catalog,progress,jobs,owned) {
  const {homeLinkMap:links,homeLinkGroupMap:groups,ornamentEnvMap:env,itemMap:stock}=data.planning;
  const goal=progress.levels[data.rv+1];
  if(!goal || !Number.isInteger(data.rv) || !stock || !links || !env || !groups) throw Error('Нужен снимок с данными о сети, запасах и следующем RV.');
  const buildings=new Map(catalog.buildings.map(b=>[b.id,b]));
  const snapshot=readCollection(data);
  const home=new Set(data.collection.pets.filter(p=>p.location==='home' && p.protectionUnknown===false).map(p=>p.id));
  const workers=data.pets.map(p=>p.id);
  const team=workers.map(id=>owned.find(p=>p.id===id && !p.reserved));
  if(!workers.every(id=>home.has(id) && snapshot.some(p=>p.id===id && !p.reserved)) || !team.every(Boolean)||new Set(workers).size!==workers.length) throw Error('Сверь состав с коллекцией и боевым резервом. Черновик сохранён без изменений.');
  const items=[],notes=[],changes=[];
  for(const [id,g] of Object.entries(groups)) notes.push('Сеть №'+id+' · запас '+(g.totalProduce-g.totalCost));
  for(const p of data.objects) {
    if(p.area!==0) continue;
    const buildingId=String(Math.floor(p.templateId/10));
    const b=buildings.get(buildingId);
    if(!b) continue;
    const level=p.templateId%10;
    const row=b.levels.find(l=>l.level===level);
    if(!row || ![p.x,p.z,p.rotation].every(Number.isFinite)) throw Error('Проверь геометрию №'+p.id);
    const raw=String(p.recipeId);
    const recipeId=[raw,raw.slice(0,-1)].find(id=>row.recipes.includes(id))||'';
    const instanceId=String(p.id);
    const climate=env[instanceId];
    const ratio=p.telemetry?.envWorkRatio;
    if(ratio!=null && ratio<1) notes.push('№'+instanceId+' · '+p.recipe+' · температура '+climate?.temperature+', свет '+climate?.light+', коэффициент '+ratio+'. Сохраняем текущий цикл.');
    const rotation=Math.round(p.rotation/90)*90;
    if(Math.abs(p.rotation-rotation)>.1 || ![p.x,p.z].every(n=>Number.isInteger(n*4))) throw Error('Нестандартные координаты или угол №'+instanceId);
    items.push({snapshotGroup:links[instanceId]?.groupId,instanceId,buildingId,level,x:p.x,z:p.z,rotation:(rotation%360+360)%360,recipeId,sourceRecipe:p.recipeId});
  }
  if(!items.length || new Set(items.map(p=>p.instanceId)).size!==items.length) throw Error('Проверь список построек.');
  const balances={...stock};
  function requireItem(id,quantity) {
    const used=Math.min(quantity,balances[id]||0);
    balances[id]=(balances[id]||0)-used;
    const missing=quantity-used;
    const material=progress.items[id];
    if(!missing || !material?.recipe) return;
    const cycles=Math.ceil(missing/material.recipe.yield);
    for(const [input,n] of Object.entries(material.recipe.inputs)) requireItem(input,n*cycles);
    if(items.some(i=>i.recipeId===id)) return;
    // Only start ordinary processing in a vacant workshop. Never replace an active cycle.
    const target=items.find(i=>{
      if(i.sourceRecipe!==0 || !['1020009','1020010'].includes(i.buildingId)) return false;
      if(!buildings.get(i.buildingId).levels.find(l=>l.level===i.level).recipes.includes(id)) return false;
      const source=data.objects.find(p=>String(p.id)===i.instanceId);
      const link=links[i.instanceId],local=env[i.instanceId];
      if(!link||!local||source.telemetry?.disable!==false||source.telemetry.facilityState!==0||source.output?.length) return false;
      if(link.groupId && !(groups[link.groupId]?.totalProduce>=groups[link.groupId]?.totalCost)) return false;
      if(!link.groupId && local.electricCost!==0) return false;
      if(source.telemetry.envWorkRatio!==1 && !(source.telemetry.envWorkRatio>1)) return false;
      return jobs.recipes[id]?.every(task=>{
        const [,skill,min]=jobs.tasks[task];
        return team.some(p=>!p.unavailable && p.work[skill]>=min && snapshot.some(a=>a.id===p.id && !a.unavailable && a.work[skill]>=min));
      });
    });
    if(!target) {notes.push(material.name+' · проверь свободную постройку, сеть и навыки.');return;}
    target.recipeId=id;
    changes.push('№'+target.instanceId+' · свободная постройка → '+material.name);
  }
  for(const [id,n] of Object.entries(goal.needs)) {
    if(id==='1010') continue;
    notes.push(progress.items[id].name+' · на складе '+(stock[id]||0)+' из '+n);
    requireItem(id,n);
  }
  return {version:1,rv:data.rv,items,workers,incumbents:workers.slice(),audit:[...changes,...notes]};
}

export function snapshotButton(catalog,accept,message,positionIssue) {
  const button=document.createElement('button'),file=document.createElement('input');
  file.type='file';file.accept='.json';button.textContent='Улучшить по снимку';
  button.onclick=()=>file.click();
  file.onchange=async()=>{
    if(!file.files.length)return;
    try {
      const [text,progress,jobs]=await Promise.all([file.files[0].text(),fetch('./progression.json').then(r=>r.json()),getJobs()]);
      if(!button.isConnected)return;
      const data=JSON.parse(text);
      const plan=improve(data,catalog,progress,jobs,getOwnedAniimo());
      improveEnvironment(plan,data.planning,catalog,positionIssue);
      for(const item of plan.items) {
        const issue=positionIssue(item,plan.items);
        if(issue) throw Error(issue);
      }
      const summary='RV '+plan.rv+' · '+plan.items.length+' построек · '+plan.workers.length+' анимо. Изменения по сравнению со снимком указаны ниже.';
      if(confirm([summary,...plan.audit,'Заменить локальный черновик?'].join('\n')))accept(plan);
    } catch(e) {message('Не удалось открыть снимок. '+e.message);}
    finally {file.value='';}
  };
  return button;
}
