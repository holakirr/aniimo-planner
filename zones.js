import {temperature} from './environment.js';
import {calculatePower,generator,pole,powerCovers,powerWidth} from './power.js';

const kinds={
  '1040003':['Отопление','#bb4911',9],
  '1040004':['Охлаждение','#0064bc',9],
  '1040005':['Свет','#966700',9],
  [generator]:['Электросеть','#6735bc',powerWidth[generator]],
  [pole]:['Электросеть','#6735bc',powerWidth[pole]]
};
const settings={45:1,46:2,54:-1,55:-2};
const light=new Set(['4001075','4020065','4001008','4001035','4001040','4001007','4001010','4001074','4001042']);
const grid='Электросеть';
const label=p=>/^\d+$/.test(p.instanceId)?'№'+p.instanceId:'X '+p.x+' / Z '+p.z;

export function zoneControls(bar,refresh) {
  const active=new Set();
  for(const [name,color] of Object.values(kinds)) {
    if(active.has(name)) continue;
    active.add(name);
    const button=document.createElement('button');
    button.type='button';
    button.style.setProperty('--zone',color);
    button.textContent=name;
    button.setAttribute('aria-pressed','true');
    button.onclick=()=>{
      if(active.has(name)) active.delete(name);
      else active.add(name);
      button.setAttribute('aria-pressed',String(active.has(name)));
      refresh();
    };
    bar.append(button);
  }
  return active;
}

export function drawZones(canvas,legend,plan,view,size,active,select) {
  const sources=plan.items.filter(p=>Object.hasOwn(kinds,p.buildingId));
  const zones=sources.map(p=>{
    const [name,color,width]=kinds[p.buildingId];
    let area;
    if(active.has(name)) {
      area=document.createElement('div');
      area.className='map-zone';
      area.style.setProperty('--zone',color);
      Object.assign(area.style,{left:(p.x-view.x)/view.w*100+'%',top:(p.z-view.z)/view.h*100+'%',
        width:width/view.w*100+'%',height:width/view.h*100+'%'});
      canvas.append(area);
    }
    return {p,name,color,width,area,count:0};
  });
  const power=calculatePower(plan,size);
  const info=new Map(), warnings=[];
  for(const item of plan.items) {
    if(kinds[item.buildingId]) continue;
    const [w,h]=size(item);
    const crop=['1010000','1010001'].includes(item.buildingId);
    const electric=power.byConsumer.get(item);
    const hits=zones.filter(zone=>{
      const {p,width,name}=zone;
      if(name===grid) return electric && power.byNode.has(p) && powerCovers(p,item,size);
      if(!crop) return false;
      const dx=Math.abs(item.x-p.x),dz=Math.abs(item.z-p.z);
      return dx<(width+w)/2 && dz<(width+h)/2;
    });
    for(const hit of hits) hit.count++;
    const visible=hits.filter(hit=>active.has(hit.name));
    const lines=visible.map(hit=>hit.name+' '+label(hit.p));
    const thermal=hits.filter(hit=>hit.name==='Отопление'||hit.name==='Охлаждение');
    const wanted=temperature[item.recipeId];
    const issues=[];
    if(crop && wanted!==undefined && (active.has('Отопление')||active.has('Охлаждение'))) {
      const actual=thermal.length===0?0:thermal.length===1?settings[thermal[0].p.sourceRecipe]:undefined;
      const status='Температура '+(actual??'неизвестна')+', нужно '+wanted;
      if(actual!==wanted) issues.push(status);
      else lines.push(status);
    }
    if(active.has('Свет') && light.has(item.recipeId) && !hits.some(hit=>hit.name==='Свет')) issues.push('Нужна лампа');
    if(active.has(grid) && electric) {
      lines.push('Расход '+electric.cost);
      if(!electric.network) issues.push('Вне зоны сети');
      else {
        const {number,load,capacity}=electric.network;
        lines.push('Сеть '+number+' через '+label(electric.node)+' · нагрузка '+load+' / '+capacity);
        if(load>capacity) issues.push('В сети не хватает '+(load-capacity));
      }
      if(item.snapshotGroup!=null) lines.push(item.snapshotGroup?'В снимке сеть №'+item.snapshotGroup:'В снимке без подключения');
    }
    if(issues.length) warnings.push({item,reason:issues.join(' · ')});
    info.set(item,{text:[...issues,...lines].join(' · '),color:visible[0]?.color,warning:!!issues.length});
  }
  for(const zone of zones) {
    const {p,name,color,count,width}=zone;
    const networks=power.networks.filter(network=>network.nodes.has(p));
    if(active.has(grid) && name===grid && !networks.length) {
      zone.area?.remove();
      const reason='Столб вне зоны генератора';
      info.set(p,{warning:true,text:reason});
      warnings.push({item:p,reason});
      continue;
    }
    if(active.has(name)) {
      const description=networks.length
        ? networks.map(n=>'Сеть '+n.number+' · нагрузка '+n.load+' / '+n.capacity).join(' · ')+' · зона '+width+' × '+width
        : name+' · '+width+' × '+width+' · построек в зоне: '+count;
      info.set(p,{color,text:description});
    }
  }
  legend.replaceChildren();
  if(active.has(grid) && plan.rv>=12) {
    legend.append('Электросети '+power.networks.length+' · нагрузка '+power.demand+
      ' · вне сети '+power.uncovered.length+' (расход '+power.uncoveredLoad+') · дефицит в сетях '+power.shortage+'. ');
    for(const {number,load,capacity} of power.networks) {
      const row=document.createElement('div');
      row.textContent='Сеть '+number+' · '+load+' / '+capacity+
        (load>capacity?' · не хватает '+(load-capacity):' · запас '+(capacity-load));
      legend.append(row);
    }
  }
  if(warnings.length) {
    const list=document.createElement('details');
    const title=document.createElement('summary');
    title.textContent='Красным отмечены места для проверки · '+warnings.length;
    list.append(title);
    for(const {item,reason} of warnings) {
      const jump=document.createElement('button');
      jump.textContent=label(item)+' · '+reason;
      jump.onclick=()=>select(item);
      list.append(jump);
    }
    legend.append(list);
  }
  return info;
}
