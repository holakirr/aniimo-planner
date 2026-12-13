const warehouseId = '1040000';
const distance = (a,b) => Math.abs(a.x-b.x) + Math.abs(a.z-b.z);
const quarter = value => Math.round(value*4)/4;
const median = values => {
  const sorted = [...values].sort((a,b)=>a-b);
  const mid = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
};

// Evaluate the same production locations before and after each single warehouse move.
export function planStorage(items, buildings, positionIssue) {
  const layout = items.map(item=>({...item}));
  const producers = layout.filter(i=>['Добыча','Мастерские'].includes(buildings.get(i.buildingId)?.category));
  const warehouses = layout.filter(i=>i.buildingId===warehouseId);
  if (!warehouses.length) return {message:'Добавь отделение хранилища на карту.'};
  if (!producers.length) return {message:'Добавь добывающую постройку или мастерскую.'};
  if (layout.length>600 || warehouses.length>22) return {message:'Подбор рассчитан на схемы до 600 построек и 22 складов.'};
  const mean = () => producers.reduce((total,p)=>total+Math.min(...warehouses.map(w=>distance(p,w))),0)/producers.length;
  const before = mean(), moves = [];
  for (const [index,warehouse] of warehouses.entries()) {
    const others = warehouses.filter(w=>w!==warehouse);
    const nearest = producers.map(p=>Math.min(...others.map(w=>distance(p,w))));
    const cluster = producers.filter((p,j)=>distance(p,warehouse)<=nearest[j]);
    const score = candidate => producers.reduce((total,p,j)=>total+Math.min(nearest[j],distance(candidate,p)),0);
    let best = {x:warehouse.x,z:warehouse.z}, bestScore = score(best);
    const checked = new Set();
    function check(x,z) {
      const candidate = {...warehouse,x:quarter(x),z:quarter(z)};
      const key = candidate.x+','+candidate.z;
      if (checked.has(key)) return;
      checked.add(key);
      const value = score(candidate);
      if (value<bestScore && !positionIssue(candidate,layout)) {
        best = {x:candidate.x,z:candidate.z};bestScore=value;
      }
    }
    const step = layout.length>250 ? 8 : 4;
    for (let x=-40+step/2;x<40;x+=step) {
      for (let z=-30+step/2;z<30;z+=step) check(x,z);
    }
    if (cluster.length) check(median(cluster.map(p=>p.x)),median(cluster.map(p=>p.z)));
    // Keep fine searches local to bound the number of collision and distance checks.
    for (const stride of [1,.25]) {
      const anchor = {...best};
      for (let dx=-4;dx<=4;dx++) for (let dz=-4;dz<=4;dz++) check(anchor.x+dx*stride,anchor.z+dz*stride);
    }
    if (best.x!==warehouse.x || best.z!==warehouse.z) {
      moves.push({instanceId:warehouse.instanceId,number:index+1,from:{x:warehouse.x,z:warehouse.z},to:best});
      Object.assign(warehouse,best);
    }
  }
  return {before,after:mean(),moves,producers:producers.length,warehouses:warehouses.length};
}

const format = value => new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value);
export function showStoragePreview(container,result,apply,cancel) {
  container.replaceChildren();
  const heading=document.createElement('h3');
  heading.textContent='Подбор мест для складов';container.append(heading);
  const text=document.createElement('p');
  if (result.message) {
    text.textContent=result.message;
  } else {
    text.textContent='Среднее расстояние до ближайшего склада: '+format(result.before)+
      (result.moves.length?' → '+format(result.after):'')+' кл. По центрам, вдоль осей X и Z. Производств в расчёте: '+result.producers+'.';
  }
  container.append(text);
  if (result.moves?.length) {
    const list=document.createElement('ol');
    for (const move of result.moves) {
      const row=document.createElement('li');
      row.textContent='Склад '+move.number+' · X '+format(move.from.x)+' / Z '+format(move.from.z)+
        ' → X '+format(move.to.x)+' / Z '+format(move.to.z);
      list.append(row);
    }
    container.append(list);
    const button=document.createElement('button');button.type='button';button.className='primary';
    button.textContent='Сохранить переносы в черновике';button.onclick=apply;container.append(button);
  } else if (result.moves) {
    const hint=document.createElement('p');hint.textContent='Среди проверенных мест нет варианта с меньшим средним расстоянием.';container.append(hint);
  }
  const close=document.createElement('button');close.type='button';close.onclick=cancel;close.textContent=result.moves?.length?'Отменить предпросмотр':'Закрыть';container.append(close);
}
