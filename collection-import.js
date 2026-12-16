export function readCollection(data) {
  const pets=(data?.collection ?? data)?.pets;
  if (!Array.isArray(pets) || !pets.length || pets.length>10000) throw Error();
  const seen=new Set();
  return pets.map(p=>{
    if(typeof p.id!=='string'||!p.id||seen.has(p.id)||!/^\d+$/.test(p.templateId)||
       typeof p.name!=='string'||!p.name.trim()||!Array.isArray(p.abilities)||
       !Number.isInteger(p.level)||p.level<1) throw Error();
    seen.add(p.id);
    const work=Object.fromEntries(p.abilities.map(a=>{
      if(typeof a.name!=='string'||!Number.isInteger(a.level)||a.level<0||a.level>10) throw Error();
      return [a.name,a.level];
    }));
    const individual=Array(6).fill(null);
    for(const v of p.individualProperties||[]) {
      if(Number.isInteger(v.index)&&v.index>=1&&v.index<=6&&Number.isSafeInteger(v.indLv)&&v.indLv>=0) individual[v.index-1]=v.indLv;
    }
    const talentDetails=(p.talents||[]).map(t=>({
      id:Number.isSafeInteger(t.id)?t.id:null, name:String(t.name||''),
      description:typeof t.description==='string'?t.description:'',
      values:Array.isArray(t.values)&&t.values.every(Number.isFinite)?t.values:[],
      known:t.known===true,
    }));
    const nextForms=Array.isArray(p.nextForms)?p.nextForms
      .filter(f=>/^\d+$/.test(f?.templateId)&&typeof f.name==='string'&&f.name.trim())
      .map(f=>({templateId:String(f.templateId),name:f.name})):undefined;
    const battleTeam=p.battleTeam===true || p.location==='team';
    return {
      id:p.id,formId:String(p.templateId),name:p.name,level:p.level,work,individual,
      species:String(p.speciesName||p.name),variant:String(p.form||''),
      skills:Object.entries(work).map(([k,v])=>k+' '+v).join(', '),
      talents:talentDetails.map(t=>t.name).join(', '),talentDetails,nextForms,
      talentsComplete:p.talentsComplete===true && talentDetails.length>0 &&
        talentDetails.every(t=>t.known && t.id>0 && t.name && t.values.length),
      individualComplete:p.individualComplete===true && p.individualProperties?.length===6 && individual.every(Number.isInteger),
      enhanced:p.individualProperties?.some(v=>v.enhancedCount>0) ? true :
        p.individualProperties?.length===6 && p.individualProperties.every(v=>v.enhancedCount===0) ? false : null,
      natureId:Number.isSafeInteger(p.nature?.id)?p.nature.id:null,
      location:typeof p.location==='string'?p.location:'unknown',
      favorite:typeof p.favorite==='boolean'?p.favorite:null,rare:typeof p.rare==='boolean'?p.rare:null,
      protectionUnknown:p.protectionUnknown!==false,baseEligible:p.baseEligible===true,
      protectedReasons:Array.isArray(p.protectedReasons)?p.protectedReasons.map(String):null,
      personality:String(p.nature?.name||''),battleTeam,
      reserved:Boolean(battleTeam||p.battleProtected||p.battleReserved||p.reserved),
      unavailable:p.protectionUnknown!==false || !Array.isArray(p.protectedReasons) ||
        p.protectedReasons.length>0 || !(p.location==='home'||(p.location==='box'&&p.baseEligible===true))
    };
  });
}

export function mergeCollection(current,incoming,{snapshot=true}={}) {
  const update=snapshot && incoming.length>0;
  // Only JSON imports carry availability. Keep manual and screenshot entries separate.
  const result=new Map(current.map(p=>[p.id,update && typeof p.unavailable==='boolean'
    ? {...p,missingFromSnapshot:true,unavailable:true,protectionUnknown:true} : p]));
  for(const pet of incoming) {
    const old=result.get(pet.id);
    const reserved=Boolean(old?.reserved||old?.battleTeam||old?.battleProtected||old?.battleReserved||
      pet.reserved||pet.battleTeam||pet.location==='team'||pet.battleProtected||pet.battleReserved);
    const merged={...pet,reserved};
    if(old?.look && old.formId===pet.formId && !pet.look)merged.look=old.look;
    if(old?.manualBase===true && !reserved)merged.manualBase=true;
    result.set(pet.id,merged);
  }
  return [...result.values()];
}
