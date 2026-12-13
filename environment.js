// homeland_facility_data, homeland_formula_data and envDiffWorkRatioInfo
const modes = {
  "10200091": {
    "cost": 15,
    "rv": 12,
    "electric": {
      "4010169": 40101691
    }
  },
  "10200092": {
    "cost": 30,
    "rv": 12,
    "electric": {
      "4010169": 40101691,
      "4010170": 40101701
    }
  },
  "10200093": {
    "cost": 45,
    "rv": 12,
    "electric": {
      "4010171": 40101711,
      "4010169": 40101691,
      "4010170": 40101701
    }
  },
  "10200094": {
    "cost": 60,
    "rv": 12,
    "electric": {
      "4010171": 40101711,
      "4010172": 40101721,
      "4010169": 40101691,
      "4010170": 40101701
    }
  },
  "10200101": {
    "cost": 15,
    "rv": 12,
    "electric": {
      "4010174": 40101741
    }
  },
  "10200102": {
    "cost": 30,
    "rv": 12,
    "electric": {
      "4010174": 40101741,
      "4010175": 40101751
    }
  },
  "10200103": {
    "cost": 45,
    "rv": 12,
    "electric": {
      "4010176": 40101761,
      "4010174": 40101741,
      "4010175": 40101751
    }
  },
  "10200104": {
    "cost": 60,
    "rv": 12,
    "electric": {
      "4010176": 40101761,
      "4010177": 40101771,
      "4010174": 40101741,
      "4010175": 40101751
    }
  }
};
export const temperature = {
  "4020044": 2,
  "4020056": -2,
  "4020057": -1,
  "4020081": 2,
  "4001012": 2,
  "4001029": 2,
  "4001030": -2,
  "4001031": 2,
  "4001033": -1,
  "4001034": 1,
  "4001039": 2,
  "4001001": 2,
  "4001041": 1,
  "4001047": -1,
  "4001013": 2,
  "4001014": -1,
  "4001015": -2,
  "4001016": -1,
  "4001079": -2,
  "4001078": 1,
  "4001049": 1,
  "4001005": -1
};

function connect(plan,planning) {
  const {homeLinkGroupMap:groups,homeLinkMap:links}=planning;
  const free=new Map(Object.entries(groups).map(([id,g])=>[id,g.totalProduce-g.totalCost]));
  for(const item of plan.items) {
    const spec=modes[item.buildingId+item.level];
    const formula=spec?.electric[item.recipeId];
    if(!formula || plan.rv<spec.rv || item.sourceRecipe!==0 || links[item.instanceId]?.groupId!==0) continue;
    const options=[];
    for(const node of plan.items) {
      const radius={'1040002':5.5,'1040001':3.5}[node.buildingId];
      const group=String(links[node.instanceId]?.groupId);
      if(!radius || !(free.get(group)>=spec.cost)) continue;
      const dx=Math.abs(node.x-item.x), dz=Math.abs(node.z-item.z);
      if(dx<=radius && dz<=radius) options.push({node:node.instanceId,group,distance:Math.hypot(dx,dz)});
    }
    const best=options.sort((a,b)=>a.distance-b.distance)[0];
    if(!best) continue;
    const after=free.get(best.group)-spec.cost;
    free.set(best.group,after);
    item.powerPlan={...best,recipeId:item.recipeId,formula,cost:spec.cost,after};
    plan.audit.push('№'+item.instanceId+' · электрический режим через №'+best.node+
      ', расход '+spec.cost+', остаток сети №'+best.group+' после подключения '+after+'.');
  }
}

function climate(plan,planning,catalog,issue) {
  const env=planning.ornamentEnvMap;
  const devices=plan.items.filter(i=>['1040003','1040004'].includes(i.buildingId));
  const targets=plan.items.filter(i=>temperature[i.recipeId]!==undefined && env[i.instanceId]);
  const size=new Map(plan.items.map(i=>{
    const row=catalog.buildings.find(b=>b.id===i.buildingId).levels.find(l=>l.level===i.level);
    return [i.instanceId,i.rotation%180?[row.h,row.w]:[row.w,row.h]];
  }));
  function covers(device,item) {
    const [w,h]=size.get(item.instanceId);
    return Math.abs(device.x-item.x)<4.5+w/2 && Math.abs(device.z-item.z)<4.5+h/2;
  }
  // Infer only isolated, consistent heater/cooler settings observed in the snapshot.
  const strength=new Map();
  for(const device of devices) {
    const samples=Object.values(env).filter(e=>e.refEnvFacilityInfo?.[device.instanceId] &&
      Object.keys(e.refEnvFacilityInfo).length===1);
    const values=new Set(samples.map(e=>e.temperature));
    if(values.size===1 && samples[0].temperature) strength.set(device.instanceId,samples[0].temperature);
  }
  const ratio=(actual,wanted)=>[1,.8,.5,.2][Math.min(3,Math.abs(actual-wanted))];
  const distance=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.z-b.z);
  for(const item of targets) {
    const current=env[item.instanceId], wanted=temperature[item.recipeId];
    const before=ratio(current.temperature,wanted);
    if(before>=1 || !Number.isFinite(before) || item.buildingId!=='1010001') continue;
    const observed=devices.filter(d=>covers(d,item));
    if(observed.length!==1 || strength.get(observed[0].instanceId)!==current.temperature ||
       !current.refEnvFacilityInfo[observed[0].instanceId]) continue;
    let best;
    function consider(object,x,z) {
      const trial={...object,x,z};
      const target=object===item?trial:item;
      // Avoid placements exactly on a climate boundary.
      const [w,h]=size.get(target.instanceId);
      if(devices.some(d=>{
        const source=d===object?trial:d;
        return Math.max(Math.abs(source.x-target.x)-w/2,Math.abs(source.z-target.z)-h/2)===4.5;
      })) return;
      const active=devices.filter(d=>covers(d===object?trial:d,target));
      if(active.length>1 || active.some(d=>!strength.has(d.instanceId))) return;
      const value=active.length?strength.get(active[0].instanceId):0;
      const after=ratio(value,wanted), shift=distance(trial,object);
      if(after<=before || !shift || (best && (after<best.after || (after===best.after && shift>=best.shift))))return;
      if(issue(trial,plan.items)) return;
      if(object!==item && plan.items.some(p=>p!==object && p!==item && env[p.instanceId] &&
        covers(object,p)!==covers(trial,p))) return;
      best={object,x,z,after,shift,value};
    }
    // Search the floor grid around the crop and all climate sources.
    for(const center of [item,...devices]) {
      for(let dx=-28;dx<=28;dx++) for(let dz=-28;dz<=28;dz++) {
        const x=center.x+dx/4,z=center.z+dz/4;
        consider(item,x,z);
        if(center===item) for(const device of devices) consider(device,x,z);
      }
    }
    // A light-dependent orchard can vacate a heated footprint for a temperature-dependent crop.
    if(best?.after!==1 && !current.light) {
      const pair=relocateOrchard(item,wanted,devices,strength,covers,plan.items,env,issue);
      if(pair) {
        const {orchard,place,lamp,heater}=pair;
        const destination={x:orchard.x,z:orchard.z};
        orchard.lightPlan={from:[orchard.x,orchard.z],lamp:lamp.instanceId,light:1};
        plan.audit.push('1. №'+orchard.instanceId+' · после цикла X/Z '+orchard.x+' / '+orchard.z+
          ' → '+place.x+' / '+place.z+' под лампу №'+lamp.instanceId+' (свет 0 → 1).');
        Object.assign(orchard,place);
        plan.audit.push('2. №'+item.instanceId+' · после цикла на освободившееся место у печи №'+heater.instanceId+'.');
        best={object:item,...destination,after:1,value:wanted};
      }
    }
    if(!best) continue;
    const {object,x,z,after,value}=best;
    const note='№'+object.instanceId+' · после цикла X/Z '+object.x+' / '+object.z+' → '+x+' / '+z+
      '. Для №'+item.instanceId+' температура '+current.temperature+' → '+value+', расчётный коэффициент '+before+' → '+after+'.';
    object.climatePlan={from:[object.x,object.z],target:item.instanceId,before,after,value};
    Object.assign(object,{x,z});
    plan.audit.push(note);
    break;
  }
}

export function improveEnvironment(plan,planning,catalog,issue) {
  connect(plan,planning);
  climate(plan,planning,catalog,issue);
}

// Temperature-independent orange blossom and walnut require light 1 (homeland_formula_data).
function relocateOrchard(target,wanted,devices,strength,covers,items,env,issue) {
  const lamps=items.filter(p=>p.buildingId==='1040005' && Object.values(env).some(e=>
    e.light===1 && e.refEnvFacilityInfo?.[p.instanceId]));
  const stores=items.filter(p=>p.buildingId==='1040000');
  let best;
  for(const orchard of items) {
    if(orchard.buildingId!==target.buildingId || !['4001035','4001040'].includes(orchard.recipeId) ||
       env[orchard.instanceId]?.light!==0 || env[orchard.instanceId].temperature!==wanted) continue;
    const sources=devices.filter(d=>covers(d,orchard));
    const heater=sources[0];
    if(sources.length!==1 || strength.get(heater.instanceId)!==wanted ||
       !env[orchard.instanceId].refEnvFacilityInfo?.[heater.instanceId]) continue;
    const destination={...target,x:orchard.x,z:orchard.z};
    if(issue(destination,items.filter(p=>p!==orchard))) continue;
    for(const lamp of lamps) {
      for(let dx=-18;dx<=18;dx++) for(let dz=-18;dz<=18;dz++) {
        const place={x:lamp.x+dx/4,z:lamp.z+dz/4};
        const trial={...orchard,...place};
        if(devices.some(d=>covers(d,trial)) || lamps.some(l=>l!==lamp && covers(l,trial))) continue;
        const score=stores.length?Math.min(...stores.map(s=>Math.abs(s.x-place.x)+Math.abs(s.z-place.z))):Math.hypot(dx,dz);
        if(best && score>=best.score) continue;
        if(issue(trial,items) || issue(trial,[destination])) continue;
        best={orchard,place,lamp,heater,score};
      }
    }
  }
  return best;
}
