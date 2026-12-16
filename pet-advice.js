import {protectedView} from './auto-reserve.js';
import {selectAniimo,hasSpecialRarity} from './selection.js';
import {rolePicks} from './battle-team.js';
import {hasWorkTalent, individualTotal, workTalentContexts, isBattleReserve} from './roster-recommendations.js';

const key='aniimo.companion.collection.v1';
let catalogPromise;
function catalog(){
  if(!catalogPromise){
    catalogPromise=fetch(new URL('./pets.json',import.meta.url))
      .then(async response=>{
        if(!response.ok)throw Error('catalog');
        return new Map((await response.json()).map(form=>[form.id,form]));
      }).catch(error=>{catalogPromise=null;throw error;});
  }
  return catalogPromise;
}

function identity(pet){
  return pet.name+(pet.boxOrigin?' · '+pet.boxOrigin+' · №'+pet.id.slice(0,8):' №'+pet.id);
}

export async function petAdvice(plan){
  if(!Array.isArray(plan?.workers))return [];
  let rows;
  try{
    const raw=localStorage.getItem(key);
    const pets=JSON.parse(raw);
    if(!Array.isArray(pets)||!pets.length||pets.length>10000)return [];
    const ids=new Set();
    for(const pet of pets){
      if(typeof pet?.id!=='string'||!pet.id.trim()||ids.has(pet.id)||
        typeof pet.name!=='string'||!pet.name.trim()||typeof pet.formId!=='string')return [];
      encodeURIComponent(pet.id); // Skip corrupt snapshots with unpaired surrogates.
      ids.add(pet.id);
    }
    const forms=await catalog();
    if(localStorage.getItem(key)!==raw)return [];
    // Keep incomplete and protected peers in the comparison. Removing them could create a false leader.
    rows=selectAniimo(protectedView(pets,plan,forms),forms,plan);
  }catch{return [];}

  const busy=new Set([...plan.workers,...Object.values(plan.pins||{})]);
  const candidates=rows.filter(({pet,complete})=>complete && !busy.has(pet.id) &&
    !isBattleReserve(pet) && pet.location==='box' && pet.unavailable===false &&
    pet.baseEligible===true && pet.protectionUnknown===false &&
    Array.isArray(pet.protectedReasons) && !pet.protectedReasons.length);
  const advice=[],shown=new Set();
  function add(mode,row,action,why){
    shown.add(row.pet.id);
    advice.push({title:action+' · '+identity(row.pet),why,
      href:'#roster?advice='+mode+'&id='+encodeURIComponent(row.pet.id)});
  }

  const leader=candidates.find(row=>row.develop && row.runner && row.total>row.runner.total)
    || candidates.find(row=>row.develop && row.count===1);
  if(leader){
    const why=leader.runner
      ? 'Сумма индивидуальных параметров '+leader.total+' против '+leader.runner.total+
        ' у №'+leader.runner.pet.id+' той же формы.'
      : 'Единственный экземпляр этой формы. Сумма индивидуальных параметров '+leader.total+'.';
    add('develop',leader,'Оценить для развития',why+(leader.pet.talents?' Таланты — '+leader.pet.talents+'.':''));
  }
  const evolution=candidates.find(row=>row.evolve && (row.count===1||row.runner) &&
    row.form.kind==='basic' && row.pet.rare===false && row.pet.favorite===false && row.pet.enhanced===false);
  if(evolution){
    add('evolve',evolution,'Проверить эволюцию','В снимке есть переход в форму «'+
      evolution.next[0].split(' · ')[0]+'». Сверь изменения навыков и стоимость.');
  }
  const duplicate=candidates.find(row=>row.review);
  if(duplicate){
    const other=duplicate.better;
    add('review',duplicate,'Сравнить дубли',identity(other.pet)+' · те же таланты и характер. '+
      'Сумма параметров '+other.total+' против '+duplicate.total+', ни один параметр не ниже.');
  }
  const fighter=candidates.find(row=>row.fighter&&!shown.has(row.pet.id)) || candidates.find(row=>row.fighter);
  if(fighter)add('fighter',fighter,'Оценить для отряда',fighter.fighter);
  return advice;
}

function localCard(pet){
  return pet.location===undefined && pet.protectionUnknown===undefined &&
    pet.unavailable===undefined && pet.protectedReasons===undefined && typeof pet.reserved==='boolean';
}

function knownTotal(pet){
  if((!localCard(pet) && pet.individualComplete!==true) || !Array.isArray(pet.individual) ||
    !pet.individual.every(v=>Number.isSafeInteger(v)&&v>=0))return null;
  return individualTotal(pet);
}

function free(pet){
  if(localCard(pet))return !isBattleReserve(pet);
  return pet.location==='box' && pet.unavailable===false && pet.baseEligible===true &&
    Array.isArray(pet.protectedReasons) && !pet.protectedReasons.length && !isBattleReserve(pet);
}

function choice(pet,label,why){
  return {id:pet.id,title:label+' · '+identity(pet),why};
}

// Compare every current copy, including protected or busy peers. A partial group
// cannot establish a winner. Rank the shortlist by the gap within each form.
function development(current,forms,available,notes){
  const groups=new Map();
  for(const pet of current){
    if(!groups.has(pet.formId))groups.set(pet.formId,[]);
    groups.get(pet.formId).push({pet,total:knownTotal(pet)});
  }
  const leaders=[];
  let incomplete=0;
  for(const [id,group] of groups){
    if(group.length<2)continue;
    if(!forms.get(id)?.kind || group.some(row=>row.total===null)){
      incomplete++;
      continue;
    }
    group.sort((a,b)=>b.total-a.total);
    const [{pet,total},second]=group;
    if(total===second.total || !available.has(pet.id))continue;
    const gain=total-second.total;
    const details=['Сумма шести параметров '+total+' против '+second.total+
      ' у №'+second.pet.id+' (+'+gain+'). Всего экземпляров этой формы в снимке '+group.length+'.'];
    if(pet.talents)details.push('Таланты · '+pet.talents);
    if(pet.talentsComplete!==true)details.push('Таланты известны не полностью.');
    if(pet.enhanced)details.push('Параметры уже усилены.');
    leaders.push({gain,item:choice(pet,'Ур. '+pet.level,details.join(' '))});
  }
  if(incomplete)notes.push('Форм с неполными данными для сравнения дублей · '+incomplete+'.');
  return leaders.sort((a,b)=>b.gain-a.gain).slice(0,3).map(row=>row.item);
}

function specialists(pool,forms,plan,staffing,notes){
  const needs=new Map();
  function requireSkill(skill,minimum,buildingId,task){
    const key=[skill,minimum,buildingId].join('/');
    if(!needs.has(key))needs.set(key,{skill,minimum,buildingId,task});
  }
  for(const item of Array.isArray(plan.items)?plan.items:[]){
    for(const id of staffing?.recipes?.[item?.recipeId]||[]){
      const [task,skill,minimum]=staffing.tasks?.[id]||[];
      if(skill && Number.isInteger(minimum))requireSkill(skill,minimum,String(item.buildingId),task);
    }
  }
  if(needs.size){
    requireSkill('Переноска',1,'','Доставка на склад');
    if(plan.example)notes.push('Показаны специалисты для рецептов демонстрационной базы.');
  }else{
    notes.push('Нет данных о работах по рецептам. Показаны специалисты по навыкам коллекции.');
    for(const form of forms.values())if(form.kind)
      for(const skill of Object.keys(form.jobs||{}))requireSkill(skill,1,'','');
  }
  const jobs=[];
  for(const {skill,minimum,buildingId,task} of needs.values()){
    const context=workTalentContexts(skill).find(row=>row[3]===buildingId || !task);
    const [building,talent]=context||[];
    const rows=[];
    for(const pet of pool){
      const rank=pet.work?.[skill];
      if(!Number.isInteger(rank)||rank<minimum||rank>10)continue;
      const bonus=Boolean(talent && (localCard(pet) ? hasWorkTalent(pet,talent) :
        Array.isArray(pet.talentDetails) && pet.talentDetails.some(t=>t?.known===true && t.name===talent)));
      rows.push({pet,rank,bonus});
    }
    if(!rows.length)continue;
    rows.sort((a,b)=>b.rank-a.rank || Number(b.bonus)-Number(a.bonus) || a.pet.id.localeCompare(b.pet.id));
    jobs.push({skill,building,talent,rows,minimum,task});
  }
  // Fill scarce skills first so a versatile worker is never proposed twice.
  jobs.sort((a,b)=>a.rows.length-b.rows.length || b.minimum-a.minimum);
  const used=new Set(),base=[];
  for(const {skill,building,talent,rows,minimum,task} of jobs){
    const [first,other]=rows.filter(row=>!used.has(row.pet.id));
    if(!first)continue;
    const {pet,rank,bonus}=first;
    used.add(pet.id);
    const why=[];
    if(task)why.push(task+' · нужен навык «'+skill+'» от '+minimum+'.');
    if(building)why.push(building+(bonus?' · '+talent+' +20%.':'.'));
    if(localCard(pet))why.push('Ранг по справочнику формы. Проверь доступность в игре.');
    if(other){
      why.push('У №'+other.pet.id+' ранг '+other.rank+
        (rank===other.rank && bonus && !other.bonus?' без подтверждённого бонуса.':'.'));
    }else why.push('Других свободных кандидатов в подборе нет.');
    if(pet.talentsComplete!==true)why.push('Таланты известны не полностью.');
    base.push(choice(pet,skill+' '+rank,why.join(' ')));
    if(base.length===4)break;
  }
  return base;
}

function transition(description,step,branches,level){
  const cost=Object.entries(step.items).map(([id,count])=>(branches.items[id]?.name||id)+' × '+count);
  return [description,'от ур. '+step.level,
    level==null?null:level<step.level?'осталось уровней '+(step.level-level):'уровень подходит',
    ...cost,...step.conditions,step.initial && 'При первой эволюции в эту форму · '+step.initial]
    .filter(Boolean).join(' · ');
}

function localEvolution(pets,forms,branches){
  if(!branches?.paths)return [];
  const seen=new Set(), suggestions=[];
  for(const pet of pets.filter(localCard).sort((a,b)=>(b.level||0)-(a.level||0))){
    if(seen.has(pet.formId) || !forms.has(pet.formId))continue;
    const steps=branches.paths[branches.forms?.[pet.formId]||pet.formId];
    if(!Array.isArray(steps)||!steps.length)continue;
    seen.add(pet.formId);
    const paths=steps.map(step=>{
      const target=forms.get(step.to);
      const description=[target?.name||step.to,target?.form].filter(Boolean).join(' · ');
      return transition(description,step,branches,null);
    });
    suggestions.push(choice(pet,'По справочнику',
      paths.join(' / ')+'. Проверь в игре доступность ветки, требования и запас предметов.'));
  }
  return suggestions;
}

function evolutionAdvice(row,forms,branches){
  const {pet,next}=row;
  const steps=branches?.paths?.[branches.forms?.[pet.formId]||pet.formId]||[];
  const targets=pet.nextForms?.filter(t=>t?.templateId && String(t.templateId)!==pet.formId)||[];
  const paths=next.map((description,i)=>{
    const step=steps.find(s=>s.to===String(targets[i]?.templateId));
    if(!step || !forms.has(step.to))return description+' · проверь условия в игре';
    return transition(description,step,branches,pet.level);
  });
  return choice(pet,'Ур. '+pet.level,paths.join(' / '));
}

export function personalAdvice(pets,forms,plan,staffing,branches){
  const result={battle:[],develop:[],base:[],review:[],evolve:[],notes:[]};
  const {notes}=result;
  const ids=new Set();
  if(!(forms instanceof Map)||!Array.isArray(plan?.workers)||!Array.isArray(pets)||!pets.every(p=>
    typeof p?.id==='string' && p.id && !ids.has(p.id) && ids.add(p.id))){
    notes.push('Проверь идентификаторы анимо и состав базы.');
    return result;
  }
  const current=pets.filter(p=>!p.missingFromSnapshot);
  const busy=new Set([...plan.workers,...Object.values(plan.pins||{})]);
  const available=current.filter(p=>{
    if(busy.has(p.id))return false;
    if(localCard(p))return true;
    if(p.protectionUnknown!==false)return false;
    return free(p) || p.location==='team' ||
      (isBattleReserve(p) && p.location==='box' && p.unavailable===false);
  });
  const combat=available.filter(p=>forms.get(p.formId)?.kind);
  const picks=rolePicks(combat,forms,plan,{preliminary:true});
  const byId=new Map(combat.map(p=>[p.id,p]));
  for(const [id,why] of picks){
    const pet=byId.get(id);
    result.battle.push(choice(pet,pet.battleTeam?'В отряде':isBattleReserve(pet)?'В резерве':'Кандидат',why));
  }
  const eligible=new Set(available.filter(p=>Number.isInteger(p.level)&&p.level>0).map(p=>p.id));
  result.develop=development(current,forms,eligible,notes);
  const keep=new Set(result.develop.map(row=>row.id));
  for(const id of picks.keys()){
    const pet=byId.get(id);
    if(pet.level && knownTotal(pet)!==null)keep.add(id);
  }
  const rows=selectAniimo(current,forms,plan);
  const reviewIds=new Set(rows.filter(r=>r.review).map(r=>r.pet.id));
  result.base=specialists(available.filter(p=>free(p)&&!keep.has(p.id)&&!reviewIds.has(p.id)),forms,plan,staffing,notes);
  const protectedIds=new Set([...keep,...picks.keys(),...result.base.map(row=>row.id)]);
  for(const row of rows){
    const {pet,better}=row;
    if(!free(pet) || pet.protectionUnknown!==false || pet.favorite!==false ||
      pet.rare!==false || hasSpecialRarity(pet) || pet.enhanced!==false || row.form?.kind!=='basic' || busy.has(pet.id))continue;
    if(row.review && !protectedIds.has(pet.id) && !reviewIds.has(better.pet.id)){
      const item=choice(pet,'Проверить перед отпусканием',
        'Оставь '+identity(better.pet)+'. Уровень '+better.pet.level+' против '+pet.level+
        ', сумма параметров '+better.total+' против '+row.total+
        '. Характер и таланты совпадают. Каждый параметр и рабочий навык не ниже.');
      result.review.push({...item,other:better.pet.id});
    }
    if(row.evolve && (row.count===1 || row.runner && row.total>row.runner.total) &&
      !result.base.some(r=>r.id===pet.id)){
      result.evolve.push(evolutionAdvice(row,forms,branches));
    }
  }
  const replacements=new Set(result.review.map(item=>item.other));
  result.evolve=result.evolve.filter(item=>!replacements.has(item.id));
  result.evolve.push(...localEvolution(available.filter(p=>free(p) && !hasSpecialRarity(p) && !p.favorite && !p.enhanced),forms,branches));
  if(available.some(localCard))notes.push('Для локальных карточек проверь назначение в игре. Метка «Для боя» исключает анимо из подбора на базу.');
  if(current.length<pets.length)notes.push('Вне последнего снимка · '+(pets.length-current.length)+'.');
  if(available.length<current.length)notes.push('Заняты или доступность не подтверждена · '+(current.length-available.length)+'.');
  const partial=available.filter(p=>!forms.get(p.formId)?.kind || !p.level || knownTotal(p)===null || p.talentsComplete!==true);
  if(partial.length)notes.push('Неполные боевые данные · '+partial.length+'. Знак «?» означает, что значение неизвестно.');
  return result;
}

export function renderPersonalAdvice(host,pets,forms,plan,staffing,branches){
  const advice=personalAdvice(pets,forms,plan,staffing,branches);
  function node(tag,text){
    const el=document.createElement(tag);
    el.textContent=text;
    return el;
  }
  host.style.overflowWrap='anywhere';
  host.replaceChildren(node('h3','Рекомендации по коллекции'));
  for(const [key,label,method,empty] of [
    ['battle','Для боя','По одному кандидату на роль. Сначала сравниваем уровень, затем подходящие таланты, личный параметр и показатель формы. Это ориентир без учёта противника.','Нет доступных кандидатов с известной ролью.'],
    ['develop','Кого развивать','Сравниваем сумму параметров внутри формы. Выше в списке те, кто сильнее опережает ближайшего дубля. Характер и эффекты талантов в сумму не входят.','Нет доступных дублей с подтверждённым преимуществом по сумме параметров.'],
    ['evolve','Кому проверить эволюцию','Для снимка выбираем единственный экземпляр или лидера по сумме параметров. Для локальных карточек показываем ветки из справочника один раз на форму. Сверь изменения рабочих навыков.','Нет подтверждённых веток для свободных анимо. Проверь занятость и метки «Для боя».'],
    ['review','Кандидаты на отпускание','Сравниваем только обычные формы с полными данными. Для каждого дубля есть свободная замена. Перед отпусканием сверь оба экземпляра в игре.','Нет дублей с подтверждённой свободной заменой. Проверь полноту снимка, назначения и резерв.'],
    ['base','Для базы','Сначала подбираем специалистов для работ, где меньше всего кандидатов. При равном ранге учитываем рабочий талант. Дубли на проверке, боевой резерв, кандидаты на развитие и бойцы с известным уровнем и шестью параметрами исключены. Проверь требования рецепта.','Нет свободных специалистов. Проверь метки «Для боя» и план базы.']
  ]){
    const rows=advice[key];
    const block=document.createElement('details');
    block.append(node('summary',label+' · '+(rows[0]?.title||'нет подбора')),node('p',rows.length?method:empty));
    for(const [index,row] of rows.entries()){
      if(index)block.append(node('strong',row.title));
      const link=node('a','Открыть карточку');
      link.href='#roster?card='+encodeURIComponent(row.id);
      block.append(node('p',row.why),link);
      if(row.other){
        const replacement=node('a','Открыть замену');
        replacement.href='#roster?card='+encodeURIComponent(row.other);
        block.append(' · ',replacement);
      }
    }
    host.append(block);
  }
  if(advice.notes.length)host.append(node('p',advice.notes.join(' ')));
}
