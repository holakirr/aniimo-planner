const field='1010000', forest='1010001', mine='1010002', well='1010008', store='1040000';
const bench='1020009', furnace='1020010';
// Standard forest formulas without environmental requirements in homeland_formula_data.
const temperateForest=new Set(['4001018','4001017','4001038']);
const grid = n => Math.round(n*4)/4;
const distance = (a,b) => Math.abs(a.x-b.x)+Math.abs(a.z-b.z);

function productionList(rv,catalog) {
  const result=[];
  for(const id of [field,forest,mine,well,bench,furnace,store,...(rv>=23?['1010007']:[])]) {
    const b=catalog.buildings.find(b=>b.id===id);
    const levels=b.levels.filter(l=>l.rv<=rv);
    if(!levels.length) continue;
    const top=levels.at(-1);
    const processing=id===bench || id===furnace;
    const recipes=top.recipes.filter(r=>!r.startsWith('402') && (id!==forest || temperateForest.has(r)));
    const limit=b.limits[rv-1];
    let best=recipes[0] || '';
    if(id===forest || id===mine) {
      const material=id===forest?'Деревянный брусок':'Минеральный песок';
      const yieldFor=r=>catalog.recipes[r].outputs.find(([name])=>name===material)?.[1] || 0;
      best=recipes.reduce((a,b)=>yieldFor(b)>yieldFor(a)?b:a,best);
    }
    for(let i=0;i<limit;i++) {
      const recipeId=processing?recipes[i%recipes.length]:best;
      const level=(id===field && rv>=21 || id===forest && rv>=23)?top:levels.find(l=>!recipeId||l.recipes.includes(recipeId));
      result.push({buildingId:id,level:level.level,recipeId,w:level.w,h:level.h,rotation:0});
    }
  }
  return result;
}

function pack(parts,columns,reverse) {
  const warehouses=parts.filter(p=>p.buildingId===store);
  const production=parts.filter(p=>p.buildingId!==store).sort((a,b)=>
    (reverse?1:-1)*(a.w*a.h-b.w*b.h));
  const rows=Math.ceil((warehouses.length||1)/columns);
  const placed=[];
  const anchors=(warehouses.length?warehouses:[{w:0,h:0}]).map((part,i)=>{
    const row=Math.floor(i/columns);
    const rowSize=Math.min(columns,(warehouses.length||1)-row*columns);
    const anchor={...part,x:15*((i%columns)-(rowSize-1)/2),z:15*(row-(rows-1)/2)};
    if(warehouses.length) placed.push(anchor);
    return anchor;
  });
  for (const [i,part] of production.entries()) {
    const anchor=anchors[i%anchors.length];
    let best,score=Infinity;
    // Candidate edges leave half a cell between neighbouring footprints.
    const nearby=placed.filter(p=>distance(anchor,p)<25);
    const xs=new Set([anchor.x]), zs=new Set([anchor.z]);
    for(const p of nearby) {
      for(const sign of [-1,1]) {
        xs.add(grid(p.x+sign*((p.w+part.w)/2+.5)));
        zs.add(grid(p.z+sign*((p.h+part.h)/2+.5)));
      }
    }
    for(const x of xs) for(const z of zs) {
      if(Math.abs(x)+part.w/2>40 || Math.abs(z)+part.h/2>30) continue;
      const d=distance({x,z},anchor);
      if(d>=score || placed.some(p=>Math.abs(p.x-x)<(p.w+part.w)/2+.5 && Math.abs(p.z-z)<(p.h+part.h)/2+.5)) continue;
      best={...part,x,z};score=d;
    }
    if(!best) return null;
    placed.push(best);
  }
  const mean=warehouses.length?placed.filter(p=>p.buildingId!==store).reduce((s,p)=>s+Math.min(...anchors.map(a=>distance(p,a))),0)/production.length:null;
  return {placed,mean};
}

export function makeTemplate(rv,catalog) {
  const parts=productionList(rv,catalog);
  const stores=parts.filter(p=>p.buildingId===store).length;
  const columns=Math.max(1,Math.ceil(Math.sqrt(stores)));
  let best;
  for(const n of new Set([columns,Math.min(columns+1,stores||1)])) for(const reverse of [false,true]) {
    const layout=pack(parts,n,reverse);
    if(layout && (!best || layout.mean<best.mean)) best=layout;
  }
  if(!best) throw new Error('Не удалось разместить все постройки в основной области.');
  return best;
}

export function drawLayoutPreview(map, items, buildings) {
  map.replaceChildren();
  for (const item of items) {
    const building = buildings.get(item.buildingId);
    const level = building.levels.find(level => level.level === item.level);
    const turned = item.rotation % 180 !== 0;
    const width = (turned ? level.h : level.w) / 80 * 100;
    const height = (turned ? level.w : level.h) / 60 * 100;
    const marker = document.createElement('span');
    marker.title = building.name + ' · X ' + item.x + ' / Z ' + item.z;
    Object.assign(marker.style, {
      position: 'absolute', transform: 'translate(-50%, -50%)',
      left: (50 + item.x / 80 * 100) + '%', top: (50 + item.z / 60 * 100) + '%',
      width: width + '%', height: height + '%', background: '#b7cca4', borderRadius: '2px'
    });
    if (building.icon) {
      const icon = document.createElement('img');
      icon.src = building.icon;
      icon.alt = '';
      Object.assign(icon.style, {
        left: '50%', top: '50%',
        width: (turned ? level.w / level.h : 1) * 100 + '%',
        height: (turned ? level.h / level.w : 1) * 100 + '%',
        transform: 'translate(-50%, -50%) rotate(' + item.rotation + 'deg)'
      });
      marker.append(icon);
    }
    map.append(marker);
  }
}

export function templatePicker(currentRv,catalog,apply) {
  const box=document.createElement('dialog');
  box.className='rv-layout-picker';
  box.innerHTML='<form method="dialog"><strong>Расстановки по уровням</strong><button aria-label="Закрыть">Закрыть</button></form><label>Уровень базы <select aria-label="Уровень шаблона"></select></label><div class="rv-layout-preview"></div><div class="rv-layout-details" aria-live="polite"></div><button class="primary" type="button" disabled>Заменить расстановку в черновике</button>';
  document.body.append(box);
  const selector=box.querySelector('select'), map=box.querySelector('.rv-layout-preview');
  const body=box.querySelector('.rv-layout-details'), accept=box.querySelector('.primary');
  for(let i=1;i<=catalog.buildings.find(b=>b.id===field).limits.length;i++) selector.add(new Option('RV '+i,i,i===currentRv,i===currentRv));
  const lookup=new Map(catalog.buildings.map(b=>[b.id,b]));
  const error=document.createElement('p');
  error.setAttribute('role','alert');
  box.append(error);
  let selection,progression;
  function show() {
    error.textContent='';
    const rv=Number(selector.value);
    const {placed,mean}=makeTemplate(rv,catalog);
    selection=placed;
    const goal=progression.levels[rv+1];
    body.replaceChildren();
    drawLayoutPreview(map, placed, lookup);
    function line(tag,content) {const node=document.createElement(tag);node.textContent=content;body.append(node);}
    line('h3',goal?'Подготовка к RV '+(rv+1):'RV '+rv+' · Запас древесины и руды');
    line('p',[...new Set(placed.map(p=>p.buildingId))].map(id=>lookup.get(id).name+' × '+placed.filter(p=>p.buildingId===id).length).join(' · '));
    if(mean!==null) line('p','Среднее расстояние от производства до склада по осям карты — '+mean.toLocaleString('ru-RU',{maximumFractionDigits:2})+' клетки.');
    if(goal) {
      line('p','Для повышения нужны '+Object.entries(goal.needs).map(([id,n])=>progression.items[id].name+' × '+n.toLocaleString('ru-RU')).join(', ')+'.');
      line('p',goal.conditions.join(' '));
    }
    if(rv>=23) line('p','В план включены лесные массивы 7-го уровня и две цветочные ветряные мельницы. Лимиты состава взяты из сезонных справочников.');
    if(rv===1) line('p','Лесной массив откроется на RV 2. Для первого повышения понадобятся 3 деревянных бруска из запасов или другого источника.');
    line('p','На полях посеяна пшеница. Культуру можно сменить в черновике. Лес рассчитан на обычную температуру и работу без солнечных ламп. Среди подходящих рецептов леса и шахт выбраны варианты с наибольшим выходом брусков и песка за цикл. Скорость работников, электросеть и комфорт проверь для своей базы.');
    line('small','В черновике изменятся постройки и рецепты. Состав анимо сохранится, закрепления за постройками сбросятся.');
    accept.disabled=false;
  }
  selector.onchange=show;
  accept.onclick=()=>{
    const issue=apply(Number(selector.value),selection.map(({w,h,...item})=>({...item,instanceId:crypto.randomUUID()})));
    if(issue){error.textContent=issue;error.scrollIntoView({block:'nearest'});return;}
    box.close();
  };
  const close=()=>box.close();
  window.addEventListener('hashchange',close,{once:true});
  box.onclose=()=>{window.removeEventListener('hashchange',close);box.remove();};
  box.showModal();
  selector.disabled=true;
  fetch(new URL('./progression.json',import.meta.url)).then(r=>{if(!r.ok) throw Error();return r.json();}).then(data=>{
    if(!box.open) return;
    progression=data;show();selector.disabled=false;
  }).catch(()=>{body.textContent='Не удалось открыть справочник расстановок. Закрой окно и попробуй ещё раз.';});
}
