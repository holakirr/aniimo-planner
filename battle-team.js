import {elements,matchup} from './matchups.js';
import {isBattleReserve} from './roster-recommendations.js';

// ../aniimo-manager/catalog/game-data.json → pet_data, grouped by functionId. All 253 matched forms have distinct petPrototypeId.
const roles = new Map();
const formsByRole = {
  SUP: [
    1014100,1014200,1014300,1014301,1014302,1017300,1017301,1018100,1018101,
    1018103,1018400,1018401,1018403,1026100,1026101,1026102,1026105,1026200,
    1026201,1026202,1026204,1026205,1026300,1032400,1032402,1035100,1035200,
    1043100,1043300,1044100,1044300,1045400,1045401,1047400,1059400,1059403,
    1060100,1060300,1065100,1065300,6999300,6999301,
  ],
  DPS: [
    1001100,1001200,1001201,1001202,1002500,1002503,1002600,1002601,1002602,
    1002603,1003100,1003101,1003103,1003200,1003201,1003202,1003203,1003300,
    1003305,1005100,1005101,1005104,1005200,1005201,1005204,1005300,1005301,
    1005302,1005303,1005304,1013100,1013102,1013200,1013202,1013300,1013301,
    1013302,1018500,1018501,1018502,1018503,1019100,1019200,1019400,1019401,
    1019402,1021100,1021101,1021102,1021103,1021104,1021105,1021106,1021200,
    1021201,1021202,1021203,1021204,1021205,1021206,1022300,1029100,1029300,
    1029301,1032100,1032103,1032300,1032301,1032302,1032303,1036100,1036300,
    1037100,1037300,1039100,1039300,1039301,1045100,1045101,1045300,1045301,
    1045302,1050100,1050300,1050301,1057400,1057403,1062100,1062300,1062304,
  ],
  BREAK: [
    1002100,1002101,1002102,1002200,1002201,1002300,1002301,1002400,1002401,
    1002700,1002701,1002702,1005500,1005503,1016100,1016101,1016102,1016103,
    1016200,1016201,1016202,1016203,1016300,1017100,1017101,1017200,1017201,
    1017400,1017401,1017402,1018700,1018701,1018703,1020100,1020101,1020700,
    1020701,1022100,1022102,1022200,1022201,1022202,1028100,1028200,1028300,
    1028301,1028400,1028500,1040100,1040300,1040302,1044400,1044403,1047100,
    1047101,1047102,1047103,1047500,1047501,1047502,1047503,1051100,1051200,
    1054100,1054300,1054302,1056100,1061100,1061300,1069100,1069300,1069301,
    1071300,
  ],
  HEAL: [
    1004100,1004101,1004102,1004200,1004201,1004202,1004300,1004301,1004302,
    1004303,1023100,1023101,1023102,1023103,1023200,1023201,1023202,1023203,
    1058100,1058300,1058301,
  ],
  ENERGY: [
    1004500,1012200,1020300,1020301,1020302,1023300,1033100,1033101,1033102,
    1033103,1033300,1033301,1033302,1033303,1038100,1038300,1048100,1048300,
    1057100,1057300,1059100,1059300,1061400,1061403,1063100,1063300,1063303,
  ],
};
for (const [role, ids] of Object.entries(formsByRole)) {
  for (const id of ids) roles.set(String(id), role);
}

const names = {DPS:'Урон', BREAK:'Пробитие', HEAL:'Лечение', SUP:'Поддержка', ENERGY:'Энергия'};
const tasks = {
  'Разные роли':['DPS','BREAK','HEAL','flex'],
  'Два анимо для урона':['DPS','DPS','BREAK','flex'],
  'Два анимо для пробития':['DPS','BREAK','BREAK','HEAL'],
};
const attributes = ['ОЗ','АТК','Ф. ЗАЩ','ВОССТ','М. ЗАЩ','СОКР'];
const priority = {
  DPS:[1,'Атака',['Энергичность','Практичность','Проворство']],
  BREAK:[5,'Пробитие',['Энергичность']],
  HEAL:[3,'ОЗ',['Инстинктивность']],
  SUP:[0,'ОЗ',['Рассудительность','Игривость']],
  ENERGY:[0,'ОЗ',['Рассудительность','Игривость']],
};

function node(tag, text, cls) {
  const el=document.createElement(tag);
  if (text != null) el.textContent=text;
  if (cls) el.className=cls;
  return el;
}

function selector(label, options) {
  const field=node('label',null,'roster-field');
  const select=node('select');
  for (const [key,text] of options) select.add(new Option(text,key));
  field.append(node('span',label), select);
  return {field,select};
}

function candidate(pet, form, role) {
  const [index,metric,preferred]=priority[role];
  const value=pet.individual?.[index];
  const individual=Number.isInteger(value) && value>=0 ? value : null;
  const talents=String(pet.talents||'').split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean);
  const matches=preferred.filter(name=>talents.some(t=>t.toLowerCase()===name.toLowerCase()));
  const level=Number.isInteger(pet.level) && pet.level>0 ? pet.level : null;
  const base=form.stats?.[metric] ?? null;
  const reserved=isBattleReserve(pet);
  const key=[level??-1,matches.length,individual??-1,base??-1,Number(reserved)];
  return {role,pet,form,level,matches,index,metric,base,individual,reserved,key};
}

function compare(a,b) {
  for (const [i,v] of a.key.entries()) if (v!==b.key[i]) return b.key[i]-v;
  return a.pet.id.localeCompare(b.pet.id);
}

function card(row) {
  const {pet,form,role,level,matches,index,metric,base,individual,reserved}=row;
  const el=node('div',null,'battle-card');
  const heading=node('div',null,'battle-heading');
  if (form.image) {
    const img=node('img');
    img.src=new URL(form.image,import.meta.url).href;
    img.alt='';
    heading.append(img);
  }
  const title=node('div');
  title.append(node('strong',pet.name),node('p',[form.name!==pet.name && form.name,form.form,
    form.elements?.join(' / ')].filter(Boolean).join(' · '),'muted'));
  heading.append(title);
  el.append(node('b',names[role]+' · '+(pet.battleTeam?'В отряде':reserved?'В резерве':'Без метки'),'pet-elements'),heading,
    node('p','Ур. '+(level??'нет данных')+' · '+attributes[index]+' (инд.) '+(individual??'нет данных')),
    node('p',metric+' формы · '+(base??'нет данных'),'muted'),
    node('p',matches.length?'По роли подходят '+matches.join(', '):pet.talents?'Нет совпадений по роли':'Таланты неизвестны'));
  for(const detail of row.details||[])el.append(node('p',detail));
  const details=node('details');
  details.append(node('summary','Таланты и параметры'));
  for (const name of String(pet.talents||'').split(/[,;\n]+/).map(t=>t.trim()).filter(Boolean)) {
    const talent=Array.isArray(pet.talentDetails) && pet.talentDetails.find(t=>t?.name===name && t.known);
    details.append(node('p',name+(talent?.description?' · '+talent.description:'')));
  }
  if (pet.talentsComplete===false) details.append(node('p','Список талантов неполный.'));
  details.append(node('p','ID · '+pet.id));
  details.append(node('p',attributes.map((a,i)=>a+' '+(pet.individual?.[i]??'?')).join(' · ')));
  if (pet.individualComplete===false) details.append(node('p','Параметры известны не полностью.'));
  el.append(details);
  return el;
}

function rankFighters(pets,catalog,plan) {
  const busy=new Set([...(plan?.workers||[]), ...Object.values(plan?.pins||{})]);
  const rows=[], seen=new Set();
  let home=0, unavailable=0, unknown=0;
  for (const pet of pets) {
    if (!pet.id || seen.has(pet.id)) continue;
    seen.add(pet.id);
    if (busy.has(pet.id) || pet.location==='home') { home++; continue; }
    if (pet.missingFromSnapshot || pet.protectionUnknown || (pet.location && !['box','team'].includes(pet.location))
      || (pet.unavailable && pet.location!=='team')) { unavailable++; continue; }
    const form=catalog.get(pet.formId), role=roles.get(pet.formId);
    if (!form || !role) { unknown++; continue; }
    rows.push(candidate(pet,form,role));
  }
  rows.sort(compare);
  return {rows,home,unavailable,unknown};
}

export function rolePicks(pets,catalog,plan,{preliminary=false}={}) {
  const {rows}=rankFighters(pets,catalog,plan);
  const picks=new Map();
  for(const [role,label] of Object.entries(names)){
    const [leader,next]=rows.filter(row=>row.role===role &&
      (preliminary || row.individual!==null && row.level!==null));
    if(!leader)continue;
    const reasons=[label,'ур. '+(leader.level??'?'),attributes[leader.index]+' '+(leader.individual??'?')];
    if(preliminary){
      reasons.push(leader.metric+' формы '+(leader.base??'?'));
      if(leader.level===null || leader.individual===null || leader.pet.talentsComplete!==true ||
        leader.pet.individualComplete!==true)reasons.push('Предварительно. Проверь уровень, таланты и параметры.');
    }
    if(leader.matches.length)reasons.push('Таланты · '+leader.matches.join(', '));
    if(next){
      const metrics=['уровень','совпадения талантов','индивидуальный параметр','характеристика формы','боевой резерв'];
      const idx=leader.key.findIndex((v,i)=>v!==next.key[i]);
      reasons.push(idx<0?'Равенство по известным данным с №'+next.pet.id:
        preliminary && (next.key[idx]===-1 || idx===1 && next.pet.talentsComplete!==true)
          ?'У №'+next.pet.id+' неполные данные для сравнения':
        'Преимущество перед №'+next.pet.id+' · '+metrics[idx]+' ('+(leader.key[idx]===-1?'?':leader.key[idx])+' против '+(next.key[idx]===-1?'?':next.key[idx])+')');
    }else reasons.push('Единственный подходящий кандидат');
    picks.set(leader.pet.id,reasons.join(' · '));
  }
  return picks;
}

export function renderBattleTeam(host,pets,catalog,plan,reserve,onTeam) {
  const {rows,home,unavailable,unknown}=rankFighters(pets,catalog,plan);
  const task=selector('Задача',Object.keys(tasks).map(t=>[t,t]));
  const source=selector('Кого рассматривать',[['all','Все доступные'],['reserve','Только для боя']]);
  const bar=node('div',null,'roster-filters');
  const opponent=selector('Противник',[
    ['','Не выбран'],...elements.map(e=>[e,e]),
    ...[...catalog.values()].filter(f=>f.elements?.length).sort((a,b)=>a.name.localeCompare(b.name,'ru'))
      .map(f=>[f.id,[f.name,f.form,f.elements.join(' / ')].filter(Boolean).join(' · ')])
  ]);
  opponent.field.classList.add('battle-opponent');
  opponent.select.setAttribute('aria-label','Противник');
  bar.append(task.field,opponent.field,source.field);
  const method=node('details');
  method.append(node('summary','Как выбирается четвёрка'),
    node('p','В четвёрке не повторяем формы. Без противника сначала сравниваем уровень, затем число подходящих талантов, индивидуальный параметр и базовую характеристику формы. При равенстве предпочитаем боевой резерв. При сравнении уровня и характеристик известные значения имеют приоритет.'),
    node('p','Против выбранной цели сначала берём анимо с известным уровнем. Для урона и пробития важнее преимущество в атаке, для остальных ролей важнее защита. Затем сравниваем уровень. При равном уровне ищем того, кто выдержит удар по уязвимой стихии товарища.'),
    node('p','Берём сильнейшую стихию каждой стороны по таблице. Слабость и сопротивление взаимно компенсируются. Проверь стихию конкретного навыка в игре. Итоговый урон зависит и от других факторов.'));
  const reference=node('a','Таблица стихий Aniimo Wiki');
  reference.href='https://aniimowiki.dev/elements/';
  reference.target='_blank';
  reference.rel='noopener noreferrer';
  method.append(reference);
  for (const [role,[index,metric,talents]] of Object.entries(priority)) {
    method.append(node('p',[names[role],talents.join(', '),attributes[index]+' (инд.)',metric+' формы'].join(' · ')));
  }
  const result=node('div',null,'battle-result');
  host.replaceChildren(bar,method,result);
  host.classList.add('battle-team');
  const skipped=[];
  if (home) skipped.push('на базе или в плане базы — '+home);
  if (unavailable) skipped.push('заняты, защищены или статус неизвестен — '+unavailable);
  if (unknown) skipped.push('неизвестна форма или роль — '+unknown);
  if (skipped.length) host.append(node('p','Вне подбора · '+skipped.join(' · '),'muted'));
  const omitted=new Set();
  function draw() {
    const pool=rows.filter(r=>!omitted.has(r.pet.id) && (source.select.value==='all'||r.reserved));
    const grid=node('div',null,'battle-grid'), used=new Set(), ids=[];
    const undo=node('button','Вернуть исключённых ('+omitted.size+')');
    undo.type='button';
    undo.onclick=reset;
    const target=opponent.select.value;
    const enemy=elements.includes(target)?[target]:catalog.get(target)?.elements||[];
    const team=[];
    for (const slot of tasks[task.select.value]) {
      const row=pool.filter(r=>!used.has(r.pet.formId) && (slot==='flex'?['SUP','ENERGY'].includes(r.role):slot===r.role))
        .map(r=>matchup(r,enemy,team)).sort(compare)[0];
      if (!row) {
        const empty=node('div',null,'battle-card');
        empty.append(node('b',names[slot]||'Поддержка или энергия'),node('p','Нет подходящего анимо.','muted'));
        grid.append(empty);
        continue;
      }
      team.push(row);
      used.add(row.pet.formId);
      if (!row.reserved) ids.push(row.pet.id);
      const el=card(row);
      const skip=node('button','Исключить из подбора');
      skip.type='button';
      skip.onclick=()=>{ omitted.add(row.pet.id); draw(); result.querySelector('.roster-filters button')?.focus(); };
      el.append(skip);
      grid.append(el);
    }
    const actions=node('div',null,'roster-filters');
    if (omitted.size) actions.append(undo);
    const status=node('p',null,'muted');
    status.setAttribute('role','status');
    if (!reserve && used.size) {
      status.textContent='Предварительный отряд. Для сохранения резерва открой «Анимо» → «Боевой отряд».';
    } else if (ids.length) {
      const save=node('button','Добавить в боевой резерв ('+ids.length+')','primary');
      save.type='button';
      status.textContent='Выбранные анимо без метки получат «Для боя» и не попадут в подбор на базу. Игровой отряд и прежние метки сохранятся.';
      save.onclick=async()=>{
        const controls=host.querySelectorAll('select,button');
        controls.forEach(c=>c.disabled=true);
        try {
          if (await reserve(ids)) {
            for (const row of rows) if (ids.includes(row.pet.id)) { row.reserved=true; row.key[4]=1; }
            controls.forEach(c=>c.disabled=false);
            draw();
            return;
          }
        } catch { /* Keep the proposed team available for retry. */ }
        status.textContent='Не удалось сохранить резерв. Проверь коллекцию и повтори подбор.';
        controls.forEach(c=>c.disabled=false);
      };
      actions.append(save);
    } else if (used.size) status.textContent='Все выбранные анимо уже отмечены для боя.';
    if (!pool.length) status.textContent='Нет доступных кандидатов. Проверь фильтр и назначения на базу.';
    result.replaceChildren(grid,actions,status);
    onTeam?.(team.map(row=>row.pet.name));
  }
  function reset() { omitted.clear(); draw(); }
  task.select.onchange=opponent.select.onchange=source.select.onchange=reset;
  draw();
}
