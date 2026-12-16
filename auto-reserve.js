import {rolePicks} from './battle-team.js';

export const formCatalog=new Map();
export const catalogReady=typeof window==='undefined' ? Promise.resolve(false) :
  fetch(new URL('./pets.json',import.meta.url)).then(async response=>{
    if(!response.ok)return false;
    const forms=await response.json();
    if(!Array.isArray(forms) || !forms.length || !forms.every(f=>f?.id && f.stats))return false;
    for(const form of forms)formCatalog.set(form.id,form);
    return true;
  }).catch(()=>false);
await catalogReady;

function assigned(plan){
  return new Set([...(plan?.workers||[]),...(plan?.incumbents||[]),...Object.values(plan?.pins||{})]);
}

export function autoReserve(pets,plan,catalog=formCatalog){
  const busy=assigned(plan);
  const candidates=pets.filter(p=>!busy.has(p.id) && !p.manualBase);
  const picks=catalog.size ? rolePicks(candidates,catalog,plan,{preliminary:true}) :
    new Map(candidates.map(p=>[p.id,'Справочник недоступен. Подбор приостановлен.']));
  for(const p of pets){
    if(p.location==='team' || p.battleTeam){
      picks.set(p.id,['В боевом отряде',picks.get(p.id)].filter(Boolean).join(' · '));
    }
  }
  return picks;
}

export function releaseTemporary(pets,plan,selected,catalog=formCatalog){
  if(!catalog.size)return pets;
  const busy=assigned(plan), protectedIds=autoReserve(pets,plan,catalog);
  return pets.map(p=>{
    if(!catalog.has(p.formId) || p.temporaryReserve!==true || p.reserved!==true || p.battleProtected || p.battleReserved ||
      p.location || p.unavailable || p.missingFromSnapshot || p.protectionUnknown || p.protectedReasons?.length ||
      busy.has(p.id) || protectedIds.has(p.id) || (selected && !selected.has(p.id))) return p;
    return {...p,reserved:false,temporaryReserve:false};
  });
}

// Never write derived protection back as a permanent user choice.
export function protectedView(pets,plan,catalog=formCatalog){
  const picks=autoReserve(pets,plan,catalog);
  return pets.map(p=>picks.has(p.id)
    ? Object.defineProperty({...p},'autoProtected',{value:true})
    : p);
}
