import {selectAniimo} from './selection.js';
import {isBattleReserve} from './roster-recommendations.js';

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
  return pet.name+' №'+pet.id;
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
    rows=selectAniimo(pets,forms,plan);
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
