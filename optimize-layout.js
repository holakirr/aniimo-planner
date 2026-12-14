import {temperature} from './environment.js';
import {planStorage} from './logistics.js';
import {calculatePower,generator,pole,powerCovers,powerWidth} from './power.js';

const warehouse='1040000', lamp='1040005';
const thermal=new Set(['1040003','1040004']);
const crops=new Set(['1010000','1010001']);
const lightRecipes=new Set(['4001075','4020065','4001008','4001035','4001040','4001007','4001010','4001074','4001042']);
const settings={45:1,46:2,54:-1,55:-2};
const distance=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.z-b.z);
const snap=n=>Math.round(n*4)/4;
const format=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const goals={
  rv:{logistics:1,climate:2,power:4,limit:5,description:'Для RV больший вес получили электросеть и доставка материалов для повышения.'},
  product:{logistics:3,climate:2,power:2,limit:5,description:'Для выпуска больший вес получили маршруты производства выбранного продукта.'},
  income:{logistics:1,climate:4,power:3,limit:5,description:'Для дохода больший вес получили условия работы построек с выбранными рецептами.'},
  economy:{logistics:2,climate:2,power:2,limit:2,description:'Экономный вариант предлагает до двух переносов.'},
  balanced:{logistics:2,climate:2,power:2,limit:5,description:'Логистика, климат и электричество учтены с равным весом.'}
};

function climateState(items,size) {
  const sources=items.filter(item=>item.buildingId===lamp||thermal.has(item.buildingId));
  const rows=new Map();
  let ready=0,total=0,unknown=0;
  for(const item of items) {
    if(!crops.has(item.buildingId)) continue;
    const [w,h]=size(item);
    const nearby=sources.filter(source=>Math.abs(source.x-item.x)<(9+w)/2&&Math.abs(source.z-item.z)<(9+h)/2);
    const heaters=nearby.filter(source=>thermal.has(source.buildingId));
    const actual=heaters.length===0?0:heaters.length===1?settings[heaters[0].sourceRecipe]:undefined;
    const wanted=temperature[item.recipeId], needsLight=lightRecipes.has(item.recipeId);
    const lit=nearby.some(source=>source.buildingId===lamp);
    if(wanted!==undefined&&actual===undefined)unknown++;
    const error=wanted===undefined?0:actual===undefined?4:Math.abs(actual-wanted);
    ready+=Number(wanted!==undefined&&error===0)+Number(needsLight&&lit);
    total+=Number(wanted!==undefined)+Number(needsLight);
    rows.set(item.instanceId,{lit,needsLight,heaters,error,actual});
  }
  return {rows,ready,total,unknown};
}

function preservesClimate(before,after) {
  for(const [id,row] of before.rows) {
    const next=after.rows.get(id);
    if((next.needsLight&&!next.lit&&(!row.needsLight||row.lit))||(row.lit&&!next.lit)||next.error>row.error||(row.heaters.length&&!next.heaters.length)) return false;
    if(next.actual===undefined && (
      next.heaters.length!==row.heaters.length ||
      next.heaters.some(heater=>!row.heaters.some(old=>old.instanceId===heater.instanceId))
    )) return false;
  }
  return true;
}

function preservesPower(before,after,size) {
  const networks=new Map(after.networks.map(network=>[network.source.instanceId,network]));
  const consumers=new Map([...after.byConsumer].map(([item,row])=>[item.instanceId,{item,row}]));
  for(const [item,row] of after.byConsumer) {
    if(!row.network&&!before.uncovered.some(old=>old.item.instanceId===item.instanceId)) return false;
  }
  if(after.uncoveredLoad>before.uncoveredLoad) return false;
  for(const old of before.networks) {
    const next=networks.get(old.source.instanceId);
    if(Math.max(0,next.load-next.capacity)>Math.max(0,old.load-old.capacity)) return false;
    const nodes=new Set([...next.nodes].map(node=>node.instanceId));
    if([...old.nodes].some(node=>!nodes.has(node.instanceId))) return false;
  }
  for(const [item,old] of before.byConsumer) {
    if(!old.network) continue;
    const next=consumers.get(item.instanceId);
    if(!next) continue; // The new recipe runs without electricity.
    if(!next.row.network) return false;
    const network=networks.get(old.network.source.instanceId);
    if(![...network.nodes].some(node=>powerCovers(node,next.item,size))) return false;
    if(old.network.load<=old.network.capacity&&next.row.network.load>next.row.network.capacity) return false;
  }
  return true;
}

export function siteGuard(plan,ctx) {
  const power=calculatePower(plan,ctx.size);
  const climate=climateState(plan.items,ctx.size);
  return items=>{
    const next=climateState(items,ctx.size);
    if(!preservesClimate(climate,next)) return 'ухудшение температуры или освещения';
    if(!preservesPower(power,calculatePower({...plan,items},ctx.size),ctx.size)) return 'потеря питания или перегрузка генератора';
    return '';
  };
}

export function climateMetric(plan,next,ctx) {
  const before=climateState(plan.items,ctx.size), after=climateState(next.items,ctx.size);
  const value=state=>state.ready+' из '+state.total;
  return {label:'Условия для культур',before:value(before),after:value(after),unknown:after.unknown};
}

function supplyDistance(items,weights) {
  const stores=items.filter(item=>item.buildingId===warehouse);
  if(!stores.length||!weights.size) return null;
  let weighted=0,total=0;
  for(const item of items) {
    const weight=weights.get(item.instanceId);
    if(!weight) continue;
    weighted+=weight*Math.min(...stores.map(store=>distance(store,item)));
    total+=weight;
  }
  return weighted/total;
}

function routeWeights(plan,ctx,goal) {
  const {items}=plan, {buildings,catalog,progress}=ctx;
  let targets=[];
  if(goal==='product' && progress?.items?.[ctx.product]) targets=[progress.items[ctx.product].name];
  if(goal==='rv') targets=Object.keys(progress?.levels?.[plan.rv+1]?.needs||{})
    .map(id=>progress.items?.[id]?.name).filter(Boolean);
  const needed=new Set(targets);
  // Follow the current recipes only, including intermediates actually produced on this map.
  const inputsByOutput=new Map();
  for(const item of items) {
    const recipe=catalog?.recipes?.[item.recipeId];
    for(const [name] of recipe?.outputs||[]) {
      const inputs=inputsByOutput.get(name)||new Set();
      for(const [input] of recipe.inputs) inputs.add(input);
      inputsByOutput.set(name,inputs);
    }
  }
  for(const name of needed) for(const input of inputsByOutput.get(name)||[]) needed.add(input);
  return new Map(items.flatMap(item=>{
    const category=buildings.get(item.buildingId)?.category;
    if(!['Добыча','Мастерские'].includes(category)) return [];
    let weight=1;
    const outputs=catalog?.recipes?.[item.recipeId]?.outputs||[];
    if(needed.size) {
      if(outputs.some(([name])=>targets.includes(name))) weight=5;
      else if(outputs.some(([name])=>needed.has(name))) weight=3;
    } else {
      if(goal==='rv' && ['1020009','1020010'].includes(item.buildingId)) weight=4;
      if(goal==='product' && item.recipeId && category==='Мастерские') weight=4;
    }
    if(goal==='income' && item.recipeId) weight=3;
    return [[item.instanceId,weight]];
  }));
}

function candidatePoints(item,anchors,size) {
  const [w,h]=size(item), gap=.25;
  const points=new Map();
  const add=(x,z)=>{
    const point={...item,x:snap(x),z:snap(z)};
    if(point.x!==item.x || point.z!==item.z) points.set(point.x+','+point.z,point);
  };
  for(const anchor of anchors.sort((a,b)=>distance(item,a)-distance(item,b)).slice(0,5)) {
    const [aw,ah]=size(anchor), dx=(w+aw)/2+gap, dz=(h+ah)/2+gap;
    for(const offset of [0,1.5,-1.5]) {
      add(anchor.x-dx,anchor.z+offset);add(anchor.x+dx,anchor.z+offset);
      add(anchor.x+offset,anchor.z-dz);add(anchor.x+offset,anchor.z+dz);
    }
    const signX=Math.sign(item.x-anchor.x), signZ=Math.sign(item.z-anchor.z);
    const width=powerWidth[item.buildingId]??powerWidth[anchor.buildingId]??9;
    const target=item.buildingId in powerWidth || item.buildingId===lamp || thermal.has(item.buildingId);
    const bounds=target?[aw,ah]:[w,h];
    const x=anchor.x+signX*Math.min(Math.abs(item.x-anchor.x),(width+bounds[0])/2-gap);
    const z=anchor.z+signZ*Math.min(Math.abs(item.z-anchor.z),(width+bounds[1])/2-gap);
    add(x,z);add(x,anchor.z);add(anchor.x,z);
  }
  return [...points.values()];
}

export function optimizeLayout(plan,ctx) {
  const {buildings,size,positionIssue}=ctx;
  const goal=Object.hasOwn(goals,ctx.goal)?ctx.goal:'balanced';
  const preset=goals[goal];
  const items=plan.items.map(item=>({...item}));
  if(items.some(item=>!size(item)||!Number.isFinite(item.x)||!Number.isFinite(item.z)) ||
     new Set(items.map(item=>item.instanceId)).size!==items.length ||
     items.some(item=>positionIssue(item,items))) {
    return {items,metrics:[],notes:['Сначала исправь пересечения, координаты или повторяющиеся ID построек.']};
  }
  const weights=routeWeights(plan,ctx,goal);
  const evaluate=(layout,previous,flags={climate:true,power:true})=>({
    distance:supplyDistance(layout,weights),
    climate:flags.climate?climateState(layout,size):previous.climate,
    power:flags.power?calculatePower({...plan,items:layout},size):previous.power
  });
  const before=evaluate(items);
  let current=before;
  const moved=new Set();
  const score=s=>-preset.logistics*(s.distance??0)/4+preset.climate*s.climate.ready
    -preset.power*(s.power.uncoveredLoad+s.power.shortage)/30;
  const storage=planStorage(items,buildings,positionIssue);
  const storagePoints=new Map((storage.moves||[]).map(move=>[move.instanceId,move.to]));

  for(let turn=0;turn<preset.limit;turn++) {
    const fields=items.filter(item=>crops.has(item.buildingId));
    const climateSources=items.filter(item=>item.buildingId===lamp||thermal.has(item.buildingId));
    const nodes=items.filter(item=>item.buildingId===generator||item.buildingId===pole);
    const powered=[...current.power.byNode.keys()];
    const uncovered=current.power.uncovered.map(({item})=>item);
    const producers=items.filter(item=>weights.has(item.instanceId));
    const stores=items.filter(item=>item.buildingId===warehouse);
    let best;
    const baseline=score(current);
    for(const [index,item] of items.entries()) {
      if(moved.has(item.instanceId)) continue;
      const id=item.buildingId;
      const row=current.climate.rows.get(item.instanceId);
      const consumer=current.power.byConsumer.get(item);
      const isDevice=id===lamp||thermal.has(id), isNode=Object.hasOwn(powerWidth,id);
      const flags={climate:Boolean(row||isDevice),power:Boolean(consumer||isNode)};
      const anchors=[];
      if(id===warehouse) anchors.push(...producers);
      if(row && (row.error||(!row.lit&&lightRecipes.has(item.recipeId)))) anchors.push(...climateSources);
      if(isDevice) anchors.push(...fields.filter(field=>{
        const state=current.climate.rows.get(field.instanceId);
        return id===lamp?!state.lit&&lightRecipes.has(field.recipeId):state.error>0;
      }));
      if(consumer && (!consumer.network||consumer.network.load>consumer.network.capacity)) anchors.push(...powered);
      if(isNode && uncovered.length) anchors.push(...uncovered,...powered);
      if(weights.has(item.instanceId) && item.recipeId) anchors.push(...stores);
      const candidates=candidatePoints(item,anchors.filter(anchor=>anchor!==item),size);
      if(storagePoints.has(item.instanceId)) candidates.unshift({...item,...storagePoints.get(item.instanceId)});
      for(const candidate of candidates) {
        if(consumer?.network && ![...consumer.network.nodes].some(node=>powerCovers(node,candidate,size))) continue;
        const shift=distance(item,candidate);
        if(!shift||positionIssue(candidate,items)) continue;
        const layout=items.slice();
        layout[index]=candidate;
        const state=evaluate(layout,current,flags);
        const gain=score(state)-baseline;
        if(gain<.025 || (best&&(gain<best.gain-1e-8||Math.abs(gain-best.gain)<=1e-8&&shift>=best.shift))) continue;
        if(flags.climate&&!preservesClimate(current.climate,state.climate)) continue;
        if(flags.power&&!preservesPower(current.power,state.power,size)) continue;
        best={index,candidate,state,gain,shift};
      }
    }
    if(!best) break;
    items[best.index]=best.candidate;
    current=best.state;
    moved.add(best.candidate.instanceId);
  }
  const climate=s=>s.ready+' из '+s.total;
  const originalClimate=ctx.originalPlan?climateState(ctx.originalPlan.items,size):before.climate;
  const route=s=>s.distance===null?'—':format.format(s.distance)+' кл.';
  const metric=(label,render)=>({label,before:render(before),after:render(current)});
  const metrics=[
    metric('Складской путь',route),
    {label:'Условия для культур',before:climate(originalClimate),after:climate(current.climate)},
    {label:'Переносы',before:'0',after:String(moved.size)}
  ];
  const notes=[goal==='product' && !ctx.product
    ? 'Для выпуска больший вес получили маршруты мастерских с выбранными рецептами.'
    : preset.description];
  if(weights.size&&items.some(item=>item.buildingId===warehouse)) notes.push('Складской путь рассчитан по центрам построек до ближайшего склада.');
  if(moved.size) notes.push('Переносы сохраняют климатическое покрытие и прежние подключения. Покупки для переноса не нужны.');
  else notes.push('Среди проверенных мест нет улучшения с сохранением покрытий.');
  if(goal==='income') notes.push('Переносы оцениваются по условиям производства и пути до склада.');
  return {items,metrics,notes};
}
