import {autoReserve,formCatalog,releaseTemporary} from './auto-reserve.js';
import {getBasePlan} from './base.js';
import {canWorkAtBase,workRank,carrying} from './roster-recommendations.js';
import {getJobs,eligibleWorkers} from './staffing.js';
import {limits} from './crew.js';
import {analyzeCrew} from './analytics-crew.js';
import {readState,catalogRecipes} from './progression.js';

const key=name=>'aniimo.companion.'+name+'.v1';
const fmt=n=>n.toLocaleString('ru-RU');
function el(tag,text='',cls=''){
  const node=document.createElement(tag);
  node.textContent=text;
  node.className=cls;
  return node;
}
function link(hash,text){
  const a=el('a',text);
  a.href='#'+hash;
  return a;
}
function section(title){
  const box=el('section','','panel');
  box.append(el('h2',title));
  return box;
}

function baseStatus(plan,crew,buildings){
  const box=section(plan.example?'Добавь свою базу':'База · RV '+plan.rv);
  if(plan.example){
    box.append(el('p','Сейчас на карте пример. Загрузи скриншоты или расставь постройки вручную.'),
      link('base','Открыть редактор базы'));
    return box;
  }
  const active=plan.items.filter(i=>i.recipeId);
  box.append(el('p','Работники '+plan.workers.length+' / '+limits[plan.rv-1]+' · Постройки '+plan.items.length));
  if(!active.length) box.append(el('p','Выбери рецепт на карте, чтобы проверить состав для производства.'),link('base','Настроить производство'));
  else if(!plan.workers.length) box.append(el('p','В плане нет работников для выбранных рецептов.'));
  else {
    for(const item of active.filter(i=>crew.blocked.has(i.instanceId)).slice(0,3)){
      const skills=crew.pendingSkills.get(item.instanceId).map(([skill,min])=>skill+' от '+min);
      box.append(link('base?facility='+encodeURIComponent(item.instanceId),
        (buildings.get(item.buildingId)?.name||'Постройка')+' · '+skills.join(', ')));
    }
    const unknown=active.length-crew.pendingSkills.size;
    if(unknown) box.append(el('p','Нет данных о навыках для рецептов · '+unknown));
    if(crew.pendingSkills.size){
      box.append(el('p','Без полного состава при одновременной работе · '+crew.blocked.size+
        (crew.carriers?' · Свободные переносчики '+crew.carriers:'. Выдели переносчика.')));
    }
    box.append(link('analytics','Проверить выпуск и запасы'));
  }
  if(active.length) box.append(link('base?optimize=personal','Подобрать работников'));
  return box;
}

function nextGoal(plan,data,state){
  const target=plan.rv+1, level=data.levels[target];
  const box=section(plan.example?'Склад':level?'До RV '+target:'Развитие базы');
  if(plan.example || !level){
    box.append(el('p','Позиции с указанным остатком · '+Object.keys(state.stock).length),
      link('progression','Открыть склад и цели'));
    return box;
  }
  const missing=Object.entries(level.needs).filter(([id,n])=>(state.stock[id]||0)<n);
  if(missing.length){
    box.append(el('p','Нужно ещё по данным склада. Пустые остатки считаются нулевыми.'));
    for(const [id,n] of missing){
      const row=el('div','','dash-need'), name=data.items[id].name;
      row.append(data.items[id].recipe?link('progression?product='+encodeURIComponent(name),name):el('span',name),
        el('b',fmt(n-(state.stock[id]||0))));
      box.append(row);
    }
  }else box.append(el('p','Материалов на складе хватает.'));
  const tasks=level.conditions.filter((_,i)=>!state.completed.includes(target+'-'+i));
  if(tasks.length){
    const list=el('ul');
    for(const task of tasks)list.append(el('li',task));
    box.append(list);
  }
  box.append(link('progression?target='+target,'Рассчитать производство для RV '+target));
  return box;
}

function temporaryChoice(root,pets,plan,snapshot){
  const available=releaseTemporary(pets,plan).filter((p,i)=>p!==pets[i]);
  if(!available.length)return null;
  const details=el('details'), list=el('div','','dash-choice');
  const selected=new Set(), submit=el('button','Разрешить подбор для базы'), all=el('button','Выбрать всех');
  submit.disabled=true;
  details.append(el('summary','Временная защита · '+available.length),
    el('p','Отметь новых анимо со скриншотов, которых можно предлагать для работы. Отряд, лидеры ролей и ручные метки сохранятся.'),all,list,submit);
  function update(){
    submit.disabled=!selected.size;
    submit.textContent='Разрешить подбор для базы · '+selected.size;
    all.textContent=selected.size===available.length?'Снять выбор':'Выбрать всех';
  }
  for(const p of available){
    const row=el('label'), check=el('input');
    check.type='checkbox';
    check.onchange=()=>{
      if(check.checked)selected.add(p.id);
      else selected.delete(p.id);
      update();
    };
    row.append(check,' '+p.name+' · ур. '+(p.level??'?')+' · №'+p.id);
    list.append(row);
  }
  all.onclick=()=>{
    const checked=selected.size!==available.length;
    for(const input of list.querySelectorAll('input'))input.checked=checked;
    selected.clear();
    if(checked)for(const p of available)selected.add(p.id);
    update();
  };
  const error=el('p');
  error.setAttribute('role','alert');
  details.append(error);
  submit.onclick=async()=>{
    if(!navigator.locks){
      error.textContent='Для сохранения открой сервис по HTTPS или на localhost.';
      return;
    }
    const ids=new Set(selected);
    submit.disabled=true;
    try{
      const saved=await navigator.locks.request(key('collection'),()=>{
        if(!root.isConnected || !details.isConnected)return false;
        if(snapshot.collection!==localStorage.getItem(key('collection')) || snapshot.base!==localStorage.getItem(key('base'))){
          error.textContent='Данные изменились. Обнови страницу и проверь выбор.';
          return false;
        }
        localStorage.setItem(key('collection'),JSON.stringify(releaseTemporary(pets,plan,ids)));
        return true;
      });
      if(!saved)return;
    }catch{
      error.textContent='Не удалось сохранить выбор в браузере.';
      update();
      return;
    }
    try{
      await renderDashboard(root,'Теперь доступны для подбора на базу · '+ids.size);
    }catch{
      error.textContent='Выбор сохранён. Обнови страницу, чтобы пересчитать рекомендации.';
    }
  };
  return details;
}

function petLink(p){
  const label=[p.name,p.boxOrigin,'№'+p.id].filter(Boolean).join(' · ');
  return formCatalog.has(p.formId)?link('roster?card='+encodeURIComponent(p.id),label):el('b',label);
}

function priorities(box,pets,plan,picks,crew,buildings){
  const busy=new Set([...plan.workers,...(plan.incumbents||[]),...Object.values(plan.pins||{})]);
  const free=pets.filter(p=>!busy.has(p.id) && !p.missingFromSnapshot && !p.protectionUnknown &&
    formCatalog.has(p.formId) && (!p.location || ['box','team'].includes(p.location)));
  const fighters=free.filter(p=>picks.has(p.id) && (!p.unavailable || p.location==='team') &&
    Number.isInteger(p.level) && p.level>0).sort((a,b)=>a.level-b.level);
  const team=fighters.filter(p=>p.battleTeam || p.location==='team');
  const group=team.length>1 && team[0].level<team.at(-1).level?team:fighters;
  const first=group[0], top=group.at(-1);
  if(first && first.level<top.level){
    const row=el('p');
    row.append(el('b','Подтянуть уровень · '),petLink(first),
      ' · ур. '+first.level+'. В '+(group===team?'отряде':'боевом резерве')+' есть анимо '+top.level+'-го уровня.');
    if(first.individualComplete!==true || first.talentsComplete!==true)row.append(' Сначала проверь таланты и параметры.');
    box.append(row);
  }else if(first){
    const row=el('p');
    row.append(el('b','Оценить для развития · '),petLink(first),
      ' · ур. '+first.level+'. '+(team.includes(first)?'Уже в отряде.':'Лидер роли по известным данным.')+' Проверь таланты и параметры.');
    box.append(row);
  }

  if(plan.workers.length>=limits[plan.rv-1])return;
  const candidates=free.filter(p=>typeof p.name==='string' && typeof p.id==='string' && !picks.has(p.id) && canWorkAtBase(p) && !p.temporaryReserve &&
    !p.protectedReasons?.length && p.baseEligible!==false);
  if(!candidates.length)return;
  const needs=new Map();
  if(!plan.example){
    for(const [id,skills] of crew.pendingSkills){
      if(plan.workers.length && !crew.blocked.has(id))continue;
      const item=plan.items.find(i=>i.instanceId===id);
      for(const [skill,min] of skills){
        if(!needs.has(skill) || needs.get(skill)[0]>min)needs.set(skill,[min,buildings.get(item.buildingId)?.name]);
      }
    }
  }
  if(!needs.has(carrying) && (!crew.carriers || plan.example))needs.set(carrying,[1,'Доставка ресурсов']);
  if(plan.example || !plan.items.some(i=>i.recipeId)){
    for(const p of candidates)for(const skill of Object.keys(p.work||{})){
      if(!needs.has(skill))needs.set(skill,[1,'']);
    }
  }
  for(const [skill,[min,station]] of needs){
    const [worker]=eligibleWorkers(candidates,skill,min);
    if(!worker)continue;
    const row=el('p');
    row.append(el('b','На базу · '),petLink(worker),
      ' · '+[station,skill+' '+workRank(worker,skill)].filter(Boolean).join(' · '));
    box.append(row);
    break;
  }
}

function fighters(root,pets,plan,snapshot,crew,buildings){
  const box=section('Бой и работа на базе');
  box.classList.add('dash-reserve');
  if(!formCatalog.size){
    box.append(el('p','Не удалось загрузить справочник анимо. Защита сохранена. Обнови страницу, чтобы повторить подбор.'));
    return box;
  }
  const picks=autoReserve(pets,plan);
  priorities(box,pets,plan,picks,crew,buildings);
  if(picks.size){
    box.append(el('h3','Боевой резерв'),el('p','Подбор работников пропускает отряд и лидеров каждой роли. Сначала сравниваем уровень, затем таланты и параметры. Действующие работники остаются на базе.'));
    const grid=el('div','','dash-picks');
    const byId=new Map(pets.map(p=>[p.id,p]));
    for(const [id,reason] of picks){
      const p=byId.get(id), form=formCatalog.get(p.formId), row=el('div');
      if(form?.image){
        const img=el('img');
        img.alt='';
        img.src=new URL(form.image,import.meta.url).href;
        row.append(img);
      }
      row.append(petLink(p),el('p',reason));
      grid.append(row);
    }
    box.append(grid,
      link('roster?battle=1','Подобрать отряд под противника'));
  }else box.append(el('p',pets.length?'Нет свободных анимо с известной боевой ролью.':'Загрузи бокс, чтобы сравнить бойцов по ролям.'));
  const choice=temporaryChoice(root,pets,plan,snapshot);
  if(choice)box.append(choice);
  box.append(link('roster','Открыть коллекцию'));
  return box;
}

async function load(file){
  const response=await fetch(new URL(file,import.meta.url));
  if(!response.ok)throw Error(file);
  return response.json();
}

export async function renderDashboard(root,notice=''){
  const [data,catalog,jobs]=await Promise.all([load('./progression.json'),load('./buildings.json'),getJobs()]);
  const snapshot={collection:localStorage.getItem(key('collection')),base:localStorage.getItem(key('base'))};
  const pets=JSON.parse(snapshot.collection||'[]'), plan=getBasePlan();
  const state=readState(data,catalogRecipes(data.items,catalog));
  const page=el('div','','dashboard'), bar=el('div','','dash-actions');
  bar.append(el('b','В коллекции · '+pets.length),link('plan','Загрузить бокс и склад'),link('scan','Распознать карту'));
  if(notice)bar.prepend(el('span',notice));
  const buildings=new Map(catalog.buildings.map(b=>[b.id,b]));
  const crew=analyzeCrew(plan,{owned:pets,jobs,buildings});
  page.append(bar,baseStatus(plan,crew,buildings),
    nextGoal(plan,data,state),fighters(root,pets,plan,snapshot,crew,buildings));
  root.replaceChildren(page);
}
