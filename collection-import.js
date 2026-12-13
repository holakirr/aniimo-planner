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
      if(Number.isInteger(v.index)&&v.index>=1&&v.index<=6&&Number.isInteger(v.indLv)) individual[v.index-1]=v.indLv;
    }
    const battleTeam=p.battleTeam===true || p.location==='team';
    return {
      id:p.id,formId:String(p.templateId),name:p.name,level:p.level,work,individual,
      species:String(p.speciesName||p.name),variant:String(p.form||''),
      skills:Object.entries(work).map(([k,v])=>k+' '+v).join(', '),
      talents:(p.talents||[]).map(t=>String(t.name)).join(', '),
      personality:String(p.nature?.name||''),battleTeam,
      reserved:Boolean(battleTeam||p.battleProtected||p.battleReserved||p.reserved),
      unavailable:p.protectionUnknown!==false || !Array.isArray(p.protectedReasons) ||
        p.protectedReasons.length>0 || !(p.location==='home'||(p.location==='box'&&p.baseEligible===true))
    };
  });
}

export function mergeCollection(current,incoming) {
  const result=new Map(current.map(p=>[p.id,p]));
  for(const pet of incoming) {
    const old=result.get(pet.id);
    result.set(pet.id,{...pet,reserved:Boolean(old?.reserved||old?.battleTeam||old?.battleProtected||old?.battleReserved||pet.reserved)});
  }
  return [...result.values()];
}
