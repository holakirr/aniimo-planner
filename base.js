import {connections,drawChain} from './chain.js';
import {openOptimizer} from './optimizer.js';
import {zoneControls,drawZones} from './zones.js';
import {proposePower,pole,generator} from './power.js';
import {snapshotButton} from './improve.js';
import {drawCrew,limits as crewLimits} from './crew.js';
import {canStayAtBase} from './roster-recommendations.js';
import {getOwnedAniimo,getBaseCandidates} from './roster.js';
import {drawPins,validPins} from './pins.js';
import {getJobs,renderRecipeWorkers} from './staffing.js';
import {layoutFileControls,importLimit} from './layout-file.js';
import {templatePicker} from './rv-layout.js';
import {planStorage,showStoragePreview} from './logistics.js';

const key = 'aniimo.companion.base.v1';
let catalogPromise;
function loadCatalog() {
  if (!catalogPromise) {
    catalogPromise=fetch(new URL('./buildings.json', import.meta.url)).then(response=>{
      if(!response.ok)throw new Error('Building catalog unavailable');
      return response.json();
    }).catch(error=>{catalogPromise=undefined;throw error;});
  }
  return catalogPromise;
}
const example = [
  ['1010000', -5, -2, '4001000'], ['1010000', -2, -2, '4001000'],
  ['1010001', -6, 3], ['1040000', 0, 3], ['1020010', 5, 0, '4010174'],
  ['1020009', -1, -6], ['1010008', -6, -6], ['1010002', 4, 6, '4001053']
];
function initial() {
  return {version:1, rv:6, example:true, workers:[], items:example.map(([buildingId,x,z,recipeId],i) =>
    ({instanceId:'starter-'+i, buildingId, x,z,level:1,rotation:0,recipeId:recipeId||''}))};
}
function allowedWorkers(ids,incumbents=[]) {
  const current = new Set(Array.isArray(incumbents) ? incumbents : []);
  const available = new Set(getOwnedAniimo().filter(p=>canStayAtBase(p,current)).map(p=>p.id));
  return [...new Set(ids)].filter(id=>available.has(id));
}
export function getBasePlan() {
  try {
    const saved=JSON.parse(localStorage.getItem(key));
    if (saved?.version===1 && Array.isArray(saved.items) && Array.isArray(saved.workers) &&
        Number.isInteger(saved.rv) && saved.rv>=1 && saved.rv<=crewLimits.length) {
      return {...saved,workers:allowedWorkers(saved.workers,saved.incumbents)};
    }
  } catch {}
  return initial();
}
export function getPlannedRecipes() {
  return getBasePlan().items.filter(item=>item.recipeId).map(({buildingId,instanceId,level,recipeId}) =>
    ({buildingId,instanceId,level,recipeId}));
}

let refreshVisiblePlan;
function pruneWorkers() {
  let stored;
  try {stored=JSON.parse(localStorage.getItem(key));} catch {return;}
  if (!Array.isArray(stored?.workers)) return;
  const valid=allowedWorkers(stored.workers,stored.incumbents);
  if(valid.length!==stored.workers.length) {
    try {localStorage.setItem(key,JSON.stringify({...stored,workers:valid,pins:Object.fromEntries(Object.entries(stored.pins||{}).filter(([,id])=>valid.includes(id)))}));} catch {}
  }
}
function refreshCollection() {
  pruneWorkers();
  refreshVisiblePlan?.();
}
window.addEventListener('aniimo:collection-change',refreshCollection);
window.addEventListener('storage',e=>{
  if(e.key===null||e.key==='aniimo.companion.collection.v1')refreshCollection();
  else if(e.key===key)refreshVisiblePlan?.();
});

const el=(tag,cls,text)=>{
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text!==undefined)e.textContent=text;
  return e;
};
function button(text,run,cls='') {
  const b=el('button',cls,text);b.type='button';b.addEventListener('click',run);return b;
}
function select(label, entries, value, change) {
  const wrap=el('label','bp-field'), input=el('select');
  wrap.append(el('span','',label),input);
  for(const [id,title,disabled] of entries) {
    const opt=new Option(title,id);opt.disabled=Boolean(disabled);input.add(opt);
  }
  input.setAttribute('aria-label',label);
  input.value=value;input.addEventListener('change',()=>change(input.value));
  return wrap;
}
function image(building) {
  if (!building.icon) return el('span','bp-fallback',building.name.slice(0,2));
  const img=el('img');img.src=new URL(building.icon,import.meta.url);img.alt='';img.draggable=false;
  return img;
}
function dimensions(item, buildings) {
  const row=buildings.get(item.buildingId)?.levels.find(l=>l.level===item.level);
  if (!row) return null;
  return item.rotation%180===0 ? [row.w,row.h] : [row.h,row.w];
}
export function positionIssue(item, all, buildings) {
  const [w,h]=dimensions(item, buildings);
  if (Math.abs(item.x)+w/2>40 || Math.abs(item.z)+h/2>30) return 'Постройка выходит за границы карты.';
  for (const other of all) {
    if (other.instanceId===item.instanceId) continue;
    const [ow,oh]=dimensions(other,buildings);
    if(Math.abs(item.x-other.x)<(ow+w)/2 && Math.abs(item.z-other.z)<(oh+h)/2) {
      return 'Пересечение с постройкой «'+buildings.get(other.buildingId).name+'».';
    }
  }
  return '';
}
function qty(list) {return list.map(([name,n])=>name+' × '+n).join(', ');}
const snap=n=>Math.round(n*4)/4;
export async function renderBase(root,{facilityId,optimizeRV,personal}={}) {
  const [catalog,jobs]=await Promise.all([loadCatalog(),getJobs()]), buildings=new Map(catalog.buildings.map(b=>[b.id,b])), recipes=catalog.recipes;
  let plan=getBasePlan(), selected, filter='', query='', full=Boolean(plan.audit && !facilityId), center={x:0,z:0};
  const validItems=items=>items.filter(item=>dimensions(item,buildings) && Number.isFinite(item.x) && Number.isFinite(item.z));
  plan.items=validItems(plan.items);
  plan.pins=validPins(plan,getOwnedAniimo(),jobs);
  const readDraft=()=>{try{return localStorage.getItem(key);}catch{return undefined;}};
  let storedPlan=readDraft();
  selected=plan.items.find(item=>item.instanceId===facilityId)?.instanceId || plan.items.find(item=>item.buildingId==='1020010')?.instanceId || plan.items[0]?.instanceId;
  const canvas=el('div','bp-map'), region=el('div','bp-region'), layout=el('div','bp-layout'), panel=el('aside','bp-inspector panel');
  canvas.setAttribute('role','group');canvas.setAttribute('aria-label','Карта основной области');
  const bar=el('div','bp-bar'), summary=el('span','bp-summary'), note=el('div','bp-notice');
  note.setAttribute('role','status');
  const controls=el('div','bp-toolbar'), deck=el('div','bp-catalog panel'), cards=el('div','bp-palette');
  const staff=el('section','bp-staff panel');
  root.replaceChildren(bar,layout,staff);
  if(getOwnedAniimo().some(p=>p.unavailable && p.location===undefined)){
    root.prepend(el('p','panel','В старой коллекции нет сведений о занятости. Перед изменением плана повторно импортируй снимок базы, иначе неподтверждённые работники и их закрепления могут исчезнуть из черновика.'));
  }
  layout.append(region,panel,deck);const layers=el('div','map-layers'),legend=el('div','zone-legend');
  const active=zoneControls(layers,draw);
  let coverage,showChain=false;
  const flow=el('section','bp-flow');
  flow.hidden=true;
  const toggle=button('Цепочки',()=>{
    showChain=!showChain;
    toggle.setAttribute('aria-pressed',String(showChain));
    drawMap();
  });
  toggle.title='Цепочки производства';
  toggle.setAttribute('aria-pressed','false');
  const layerGroup=el('details','layer-picker');
  layerGroup.append(el('summary','','Слои'),layers);
  region.append(controls,canvas,flow,legend,note);
  const logistics=el('section','bp-logistics');
  region.append(logistics);
  const powerPanel=el('section','bp-power');
  powerPanel.setAttribute('aria-label','Предпросмотр электросети');
  region.insertBefore(powerPanel,canvas);
  const powerStyles=new URL('./power.css',import.meta.url).href;
  if(!document.querySelector('link[data-aniimo-power]')) {
    const sheet=el('link');sheet.rel='stylesheet';sheet.href=powerStyles;sheet.dataset.aniimoPower='';
    document.head.append(sheet);
  }
  let preview=null,powerPreview=null;
  function clearPowerPreview() {
    powerPreview=null;
    powerPanel.replaceChildren();
    canvas.querySelectorAll('.bp-power-ghost').forEach(node=>node.remove());
  }
  function message(msg) {note.textContent=msg;}
  const past=[],future=[];
  const undo=button('',()=>restore(past,future));
  const redo=button('',()=>restore(future,past));
  for(const [control,label] of [[undo,'Отменить правку'],[redo,'Повторить правку']]){
    control.title=label;control.setAttribute('aria-label',label);
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 24 24');
    icon.setAttribute('aria-hidden','true');
    const path=document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('d','M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2');
    if(control===redo)path.setAttribute('transform','translate(24 0) scale(-1 1)');
    icon.append(path);
    control.replaceChildren(icon);
  }
  const shortcuts=el('div','bp-shortcuts');
  const jump=(target)=>{
    target.tabIndex=-1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  };
  shortcuts.append(undo,redo,button('Постройки',()=>jump(deck)),button('Работники',()=>jump(staff)));
  canvas.after(shortcuts);
  function historyState(){undo.disabled=!past.length;redo.disabled=!future.length;}
  historyState();
  function restore(from,to){
    if(!from.length)return;
    const entry=from.at(-1),previous={plan,selected,empty:storedPlan===null};
    if(!save(entry.plan,entry))return;
    from.pop();to.push(previous);historyState();
    selected=entry.selected;
    if(selectedItem())focusOn(selectedItem());
    draw();
    message(from===past?'Правка отменена.':'Правка восстановлена.');
  }
  function save(next,restoring=null) {
    if(!root.isConnected)return false;
    const latest=readDraft();
    if(latest===undefined){message('Не удалось проверить сохранённый черновик.');return false;}
    if(latest!==storedPlan){
      refreshVisiblePlan();
      message('Черновик изменился в другой вкладке. Проверь карту и повтори действие.');
      return false;
    }
    const saved={...next,example:Boolean(restoring && next.example),workers:allowedWorkers(next.workers,next.incumbents)};
    saved.pins=validPins(saved,getOwnedAniimo(),jobs);
    try {
      const serialized=JSON.stringify(saved);
      if(restoring?.empty)localStorage.removeItem(key);
      else localStorage.setItem(key,serialized);
      if(!restoring){
        past.push({plan,selected,empty:storedPlan===null});
        if(past.length>25)past.shift();
        future.length=0;
        historyState();
      }
      storedPlan=restoring?.empty?null:serialized;
    } catch {message('Браузер не смог сохранить черновик. Проверь доступное место.');return;}
    plan=saved;
    preview=null;logistics.replaceChildren();canvas.querySelectorAll('.bp-storage-target').forEach(node=>node.remove());
    if(powerPreview) {
      clearPowerPreview();
      drawMap();
    }
    window.dispatchEvent(new CustomEvent('aniimo-base-change'));
    return true;
  }
  function selectedItem() {return plan.items.find(i=>i.instanceId===selected);}
  function count(b) {return plan.items.filter(i=>i.buildingId===b.id).length;}
  function limit(b) {return b.limits[plan.rv-1];}
  function countLabel(b) {
    return importLimit(b,plan.rv)!==limit(b) ? 'На базе: '+count(b)+' · лимит не указан' : 'На базе '+count(b)+' из '+limit(b);
  }
  function selectItem(id) {selected=id;draw();}
  function update(item, values) {
    const next={...item,...values};
    if(plan.pins?.[item.instanceId] && next.recipeId!==item.recipeId) {
      message('Сначала сними закрепление в разделе «Анимо на базе».');return false;
    }
    const issue=positionIssue(next,plan.items,buildings);
    if(issue) {message(issue);return false;}
    message('');
    if(!save({...plan,items:plan.items.map(i=>i===item?next:i)}))return false;
    draw();return true;
  }
  function manualPosition(item) {
    const form=el('form','bp-position');
    const inputs=[['X',item.x],['Z',item.z]].map(([label,n])=>{
      const wrap=el('label','bp-field'),i=el('input');i.type='number';i.step=.25;i.required=true;i.value=n;
      wrap.append(el('span','',label),i);form.append(wrap);return i;
    });
    const commit=el('button','','Переместить');commit.type='submit';form.append(commit);
    form.onsubmit=e=>{e.preventDefault();const [x,z]=inputs.map(i=>i.valueAsNumber);
      if(Number.isFinite(x)&&Number.isFinite(z)&&update(item,{x,z})) focusOn({x,z});};
    return form;
  }
  function focusOn(item) {
    if(!full) center={x:Math.min(24,Math.max(-24,item.x)),z:Math.min(18,Math.max(-18,item.z))};
    drawMap();
  }
  function add(buildingId,coords) {
    const b=buildings.get(buildingId);if(!b) return;
    if(b.levels[0].rv>plan.rv || count(b)>=limit(b)) {message('Достигнут лимит для RV '+plan.rv+'.');return;}
    const r=b.levels[0],item={instanceId:crypto.randomUUID(),buildingId:b.id,level:r.level,recipeId:r.recipes[0]||'',rotation:0,x:0,z:0};
    if(coords) {
      Object.assign(item,coords);const issue=positionIssue(item,plan.items,buildings);
      if(issue){message(issue);return;}
    } else {
      let found=false;
      for(let radius=0;radius<=80&&!found;radius++) {
        for(let dz=-radius;dz<=radius&&!found;dz++) for(let dx=-radius;dx<=radius&&!found;dx++) {
          if(Math.max(Math.abs(dx),Math.abs(dz))!==radius) continue;
          item.x=snap(center.x+dx);item.z=snap(center.z+dz);
          if(!positionIssue(item,plan.items,buildings)) found=true;
        }
      }
      if(!found){message('Свободное место на карте не найдено.');return;}
    }
    message('');
    if(!save({...plan,items:[...plan.items,item]}))return;
    selected=item.instanceId;focusOn(item);draw();
    if(matchMedia('(max-width:1049px)').matches)canvas.scrollIntoView({block:'center'});
  }
  function view() {
    return full?{x:-40,z:-30,w:80,h:60}:{x:center.x-16,z:center.z-12,w:32,h:24};
  }
  function point(e) {
    const v=view(),r=canvas.getBoundingClientRect();
    return {x:snap(v.x+(e.clientX-r.left)/r.width*v.w),z:snap(v.z+(e.clientY-r.top)/r.height*v.h)};
  }
  function mapName(item) {
    const name=buildings.get(item.buildingId).name;
    return /^\d+$/.test(item.instanceId)?name+' №'+item.instanceId:name;
  }
  function findOnMap() {
    const dialog=el('dialog','bp-find'), input=el('input'), list=el('div','bp-matches');
    dialog.setAttribute('aria-label','Постройки на карте');
    const heading=el('header');
    heading.append(el('strong','','Найти на карте'),button('Закрыть',()=>dialog.close()));
    input.type='search';
    input.placeholder='Название, номер или рецепт';
    input.setAttribute('aria-label',input.placeholder);
    input.autofocus=true;
    const count=el('small','muted');
    count.setAttribute('role','status');
    const normalize=text=>text.toLowerCase().replaceAll('ё','е').replace(/[№#]/g,'').trim();
    function show(){
      const query=normalize(input.value);
      const words=query.split(/\s+/);
      const matches=[];
      for(const item of plan.items){
        const name=mapName(item), recipe=recipes[item.recipeId]?.name||'';
        const text=normalize(name+' '+recipe+(name.includes('хранилища')?' склад':''));
        if(!words.every(word=>text.includes(word)))continue;
        const row=button('',()=>{
          if(!plan.items.includes(item)){show();return;}
          dialog.close();
          selected=item.instanceId;full=false;focusOn(item);
          drawHeader();drawPanel();
          canvas.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
          canvas.scrollIntoView({block:'center'});
        });
        const copy=el('span');
        copy.append(el('strong','',name),el('small','','Ур. '+item.level+' · X '+item.x+' / Z '+item.z+(recipe?' · '+recipe:'')));
        row.append(image(buildings.get(item.buildingId)),copy);
        if(item.instanceId===selected)row.setAttribute('aria-current','true');
        if(query===item.instanceId)matches.unshift(row);else matches.push(row);
      }
      count.textContent=matches.length?'Найдено '+matches.length+' из '+plan.items.length:'Ничего не найдено. Проверь название или номер.';
      list.replaceChildren(...matches);
      list.scrollTop=0;
    }
    input.oninput=show;
    dialog.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.target===input && e.key==='Enter'){e.preventDefault();list.firstElementChild?.click();}
      if(!['ArrowDown','ArrowUp'].includes(e.key))return;
      if(e.target!==input && e.target.parentNode!==list)return;
      e.preventDefault();
      if(e.target===input)list.firstElementChild?.focus();
      else if(e.key==='ArrowDown')e.target.nextElementSibling?.focus();
      else (e.target.previousElementSibling||input).focus();
    };
    dialog.onclose=()=>dialog.remove();
    dialog.append(heading,input,count,list);
    root.append(dialog);
    show();dialog.showModal();
  }
  function position(marker,item) {
    const v=view(),[w,h]=dimensions(item,buildings);
    marker.style.left=(item.x-v.x)/v.w*100+'%';marker.style.top=(item.z-v.z)/v.h*100+'%';
    marker.style.width=w/v.w*100+'%';marker.style.height=h/v.h*100+'%';
  }
  function drawMap() {
    canvas.replaceChildren();
    const v=view();
    const proposed=powerPreview?.upgrades.map(({item})=>item) || [];
    const proposedById=new Map(proposed.map(item=>[item.instanceId,item]));
    const mapPlan=powerPreview?{...plan,items:[...plan.items.map(item=>proposedById.get(item.instanceId)||item),...powerPreview.added]}:plan;
    const mapCoverage=drawZones(canvas,legend,mapPlan,v,item=>dimensions(item,buildings),active,item=>{
      if(!plan.items.includes(item)) {
        const original=plan.items.find(row=>row.instanceId===item.instanceId);
        if(!original)return;
        item=original;
      }
      selected=item.instanceId;full=false;focusOn(item);draw();
      canvas.scrollIntoView({block:'nearest'});
    });
    coverage=new Map(plan.items.map(item=>[item,mapCoverage.get(proposedById.get(item.instanceId)||item)]));
    flow.hidden=!showChain;
    const rows=showChain?connections(plan.items,recipes):[];
    const missing=new Map(rows.map(row=>[row.item,row.missing]));
    const links=showChain?drawChain(canvas,flow,rows,selectedItem(),buildings,v,item=>{
      selected=item.instanceId;
      focusOn(item);
      drawHeader();drawPanel();
      canvas.scrollIntoView({block:'nearest'});
    }):null;
    canvas.style.setProperty('--bp-cell',100/v.w+'%');
    canvas.style.setProperty('--bp-row',100/v.h+'%');
    canvas.style.backgroundPosition=(((-v.x)%1)/v.w*100)+'% '+(((-v.z)%1)/v.h*100)+'%';
    for (const item of plan.items) {
      const b=buildings.get(item.buildingId),marker=el('button','bp-marker');
      marker.type='button';marker.title=mapName(item)+' · X '+item.x+' / Z '+item.z;
      if(links?.has(item))marker.classList.add('flow-'+links.get(item));
      if(missing.get(item)?.length){
        marker.title+=' · Нет источника в плане — '+missing.get(item).join(', ');
        marker.append(el('span','bp-flow-alert','!'));
      }
      const zone=coverage.get(item);
      if(zone?.text) marker.title+=' · '+zone.text;
      if(zone?.color) marker.style.setProperty('--coverage',zone.color);
      if(zone?.warning) marker.classList.add('zone-warning');
      marker.setAttribute('aria-label',marker.title);marker.setAttribute('aria-pressed',String(item.instanceId===selected));
      marker.dataset.instance=item.instanceId;
      const orientation=el('span','bp-orientation','▴');
      orientation.setAttribute('aria-hidden','true');
      orientation.style.transform='rotate('+item.rotation+'deg)';
      const label=el('span','bp-map-label',mapName(item));
      const relX=(item.x-v.x)/v.w;
      if(relX<.3)label.classList.add('at-left');
      if(relX>.7)label.classList.add('at-right');
      if((item.z-v.z)/v.h>.72)label.classList.add('above');
      marker.append(image(b),orientation,label);position(marker,item);
      marker.addEventListener('click',()=>selectItem(item.instanceId));
      marker.onpointerdown=e=>{
        if(e.button!==0) return;
        const start=point(e),origin={x:item.x,z:item.z};
        let moved=false;marker.setPointerCapture(e.pointerId);
        marker.onpointermove=ev=>{
          const p=point(ev),trial={...item,x:snap(origin.x+p.x-start.x),z:snap(origin.z+p.z-start.z)};
          if(trial.x!==origin.x||trial.z!==origin.z) moved=true;
          position(marker,trial);marker.classList.toggle('bp-invalid',Boolean(positionIssue(trial,plan.items,buildings)));
        };
        marker.onpointercancel=()=>{marker.onpointermove=null;drawMap();};
        marker.onpointerup=ev=>{
          marker.onpointermove=null;marker.onpointerup=null;
          selected=item.instanceId;
          if(!moved){draw();return;}
          const p=point(ev);
          if(!update(item,{x:snap(origin.x+p.x-start.x),z:snap(origin.z+p.z-start.z)})) draw();
        };
      };
      canvas.append(marker);
    }
    for(const item of [...(powerPreview?.added || []),...proposed]) {
      const b=buildings.get(item.buildingId),ghost=el('span','bp-power-ghost');
      ghost.title=b.name+' · ур. '+item.level+' · X '+item.x+' / Z '+item.z;
      ghost.setAttribute('aria-hidden','true');
      ghost.append(image(b));position(ghost,item);canvas.append(ghost);
    }
    for(const move of preview?.moves || []) {
      const item=plan.items.find(i=>i.instanceId===move.instanceId);
      if(!item)continue;
      const ghost=el('span','bp-storage-target',String(move.number));
      ghost.title='Предлагаемое место склада '+move.number;
      position(ghost,{...item,...move.to});canvas.append(ghost);
    }
  }
  function previewStorage() {
    clearPowerPreview();
    preview=planStorage(plan.items,buildings,(item,items)=>positionIssue(item,items,buildings));
    if(preview.moves?.length)full=true;
    message('');
    showStoragePreview(logistics,preview,()=>{
      if(!preview?.moves?.length)return;
      const moved=preview.moves.length;
      const targets=new Map(preview.moves.map(move=>[move.instanceId,move.to]));
      const items=plan.items.map(item=>targets.has(item.instanceId)?{...item,...targets.get(item.instanceId)}:item);
      if(!save({...plan,items}))return;
      message('Складов перенесено в черновике: '+moved+'.');draw();
    },()=>{preview=null;logistics.replaceChildren();drawMap();});
    drawHeader();drawMap();
  }
  function previewPower(allowModule=true) {
    if(storedPlan!==readDraft()) {
      refreshVisiblePlan();
      message('Черновик обновился. Запусти расчёт ещё раз.');
      return;
    }
    preview=null;logistics.replaceChildren();
    const candidates=new Map(buildings);
    if(!allowModule) {
      const source=buildings.get(generator);
      candidates.set(generator,{...source,levels:source.levels.filter(l=>l.level<6)});
    }
    const proposal=proposePower(plan,candidates,item=>dimensions(item,buildings),(item,items)=>positionIssue(item,items,buildings));
    powerPreview=proposal;
    if(proposal.added.length || proposal.upgrades.length) full=true;
    const {before,result,added,upgrades}=proposal;
    const status=(r)=>'Вне сети '+r.uncovered.length+' (расход '+r.uncoveredLoad+') · дефицит в сетях '+r.shortage;
    const summary=el('p','','До: '+status(before)+'. После: '+status(result)+'.');
    summary.setAttribute('role','status');
    const actions=el('div','bp-tools');
    powerPanel.replaceChildren(el('strong','','Предпросмотр электросети'),summary,
      el('p','','Расчёт для электрического режима выбранных рецептов при номинальной мощности генераторов. Пунктиром показаны предлагаемые постройки.'));
    if([...added,...upgrades.map(u=>u.item)].some(i=>i.buildingId===generator && i.level===6)) {
      powerPanel.append(el('p','','Для генератора 6-го уровня нужен модуль питания 6-го уровня.'));
      actions.append(button('Рассчитать без модуля 6-го уровня',()=>previewPower(false)));
    } else if(!allowModule) {
      powerPanel.append(el('p','','Новые генераторы и улучшения ограничены 5-м уровнем.'));
      actions.append(button('Разрешить 6-й уровень',()=>previewPower()));
    }
    const changes=el('ul');
    for(const item of added) changes.append(el('li','',
      (item.buildingId===pole?'Столб':'Генератор, ур. '+item.level)+' · X '+item.x+' / Z '+item.z));
    for(const {from,item} of upgrades) changes.append(el('li','',
      'Генератор · X '+item.x+' / Z '+item.z+' · ур. '+from+' → '+item.level));
    if(changes.children.length) {
      powerPanel.append(changes);
      actions.append(button('Сохранить в черновик',()=>{
        if(powerPreview!==proposal)return;
        if(storedPlan!==readDraft()) {
          refreshVisiblePlan();message('Черновик обновился. Запусти расчёт ещё раз.');return;
        }
        const byId=new Map(upgrades.map(({item})=>[item.instanceId,item]));
        const items=[...plan.items.map(item=>byId.get(item.instanceId)||item),
          ...added.map(item=>({...item,instanceId:crypto.randomUUID()}))];
        if(!save({...plan,items}))return;
        draw();message('Электросеть сохранена в локальном черновике.');
      }));
    } else {
      powerPanel.append(el('p','',!result.demand?'Выбери рецепт с электрическим режимом.':
        result.uncovered.length||result.shortage?'Подобрать дополнительные постройки в пределах карты и лимитов RV не удалось.':
        'Для учтённых рецептов хватает покрытия и мощности.'));
    }
    actions.append(button('Закрыть предпросмотр',()=>{clearPowerPreview();draw();}));
    if (plan.rv>=22) powerPanel.append(el('p','muted','В расчёт входят только рецепты с подтверждённым электрическим режимом.'));
    powerPanel.append(actions);
    message('');draw();
  }
  canvas.onclick=e=>{
    if(e.target!==canvas||!full) return;
    const target=point(e);full=false;focusOn(target);draw();
  };
  let dragBuilding='';
  canvas.ondragover=e=>{if(dragBuilding)e.preventDefault();};
  canvas.ondrop=e=>{e.preventDefault();if(dragBuilding)add(dragBuilding,point(e));dragBuilding='';};
  function fitsCrew(rv) {
    const excess=plan.workers.length-crewLimits[rv-1];
    if(excess<=0)return true;
    const warning='Для RV '+rv+' сначала убери из состава ещё '+excess+' анимо. Текущий план сохранён без изменений.';
    message(warning);
    window.alert(warning);
    return false;
  }
  function drawHeader(){
    bar.replaceChildren();
    const files=document.querySelector('#file-actions');
    const rv=select('Уровень RV',Array.from({length:crewLimits.length},(_,i)=>[i+1,'RV '+(i+1)]),plan.rv,value=>{
      const newRv=Number(value);
      const invalid=plan.items.find(i=>buildings.get(i.buildingId).levels.find(l=>l.level===i.level).rv>newRv ||
        count(buildings.get(i.buildingId))>importLimit(buildings.get(i.buildingId),newRv));
      if(invalid){message('Для RV '+newRv+' сначала убери или понизь «'+buildings.get(invalid.buildingId).name+'».');drawHeader();return;}
      if(!fitsCrew(newRv)){drawHeader();return;}
      message('');if(!save({...plan,rv:newRv})){drawHeader();return;}draw();
    });
    summary.textContent=plan.example?'Пример':'Построек · '+plan.items.length;
    const clear=button('Пустой план',()=>{
      if((plan.items.length || plan.workers.length) && !confirm('Очистить карту и состав этого черновика?'))return;
      message('');
      if(!save({version:1,rv:plan.rv,items:[],workers:[],pins:{}}))return;
      selected=null;center={x:0,z:0};draw();
    },'bp-clear');
    function replaceLayout(rv,items,initial=storedPlan){
      if(!root.isConnected||initial!==storedPlan||initial!==readDraft()){
        message('Черновик изменился. Проверь карту и открой расстановку заново.');
        return false;
      }
      if(!fitsCrew(rv))return false;
      const next={...plan,rv,items,pins:{}};
      delete next.audit;
      next.incumbents=Array.isArray(plan.incumbents)?plan.incumbents.filter(id=>plan.workers.includes(id)):[];
      if(!save(next))return false;
      selected=items[0]?.instanceId;full=true;center={x:0,z:0};
      message('Схема открыта.');draw();return true;
    }
    const templates=button('Шаблоны RV',()=>{
      const initial=storedPlan;
      templatePicker(plan.rv,catalog,(rv,items)=>replaceLayout(rv,items,initial)?'':note.textContent);
    });
    function startOptimizer(initialGoal,report=false){
      const initial=storedPlan;
      if(initial!==readDraft()){refreshVisiblePlan();message('План обновился. Открой оптимизацию заново.');return;}
      openOptimizer(structuredClone(plan),{catalog,buildings,initialGoal,report,
        specialize:goal=>{
          if(!root.isConnected||storedPlan!==initial||readDraft()!==initial){
            message('План изменился. Открой оптимизацию заново.');return;
          }
          if(goal==='grid')previewPower();else previewStorage();
          (goal==='grid'?powerPanel:logistics).scrollIntoView({block:'nearest'});
        },size:item=>dimensions(item,buildings),
        positionIssue:(item,items)=>positionIssue(item,items,buildings)},next=>{
        if(!root.isConnected||initial!==readDraft()||initial!==storedPlan||
          allowedWorkers(next.workers,next.incumbents).length!==next.workers.length)return false;
        if(!save(next))return false;
        full=true;draw();message('Оптимизированный план сохранён в этом браузере.');
        return true;
      });
    }
    const optimizeButton=button('Оптимизировать базу',()=>startOptimizer(),'primary');
    if(root.isConnected){
      const heading=document.querySelector('.guide-heading');
      const trigger=heading?.querySelector('.advice-trigger')||button('Что улучшить',()=>{},'advice-trigger');
      trigger.onclick=async()=>{
        trigger.disabled=true;
        try{
          const {showAdvice}=await import('./advice.js');
          if(!root.isConnected)return;
          await showAdvice(root,plan,{catalog,buildings,jobs,owned:getOwnedAniimo(),expected:storedPlan,
            size:item=>dimensions(item,buildings),
            optimize:goal=>{
              if(goal==='grid'){
                previewPower();
                powerPanel.scrollIntoView({block:'nearest'});
              }else startOptimizer(goal);
            },
            focus:item=>{
              selected=item.instanceId;full=false;showChain=true;
              toggle.setAttribute('aria-pressed','true');
              focusOn(item);draw();canvas.scrollIntoView({block:'center'});
            }});
        }catch{message('Не удалось открыть рекомендации. Обнови страницу.');}
        finally{trigger.disabled=false;}
      };
      if(heading&&!trigger.isConnected)heading.append(trigger);
    }
    const steps=button('Шаги',()=>import('./steps.js').then(m=>m.openSteps()));
    const analytics=el('a','bp-report','Аналитика');
    analytics.href='#analytics';
    const level=el('div','bp-level');
    level.append(rv,summary);
    bar.append(level,templates,steps,analytics,optimizeButton);
    if(personal && root.isConnected){
      personal=false;
      startOptimizer(plan.rv<crewLimits.length?'rv':'balanced',true);
    }
    if(optimizeRV && root.isConnected){
      optimizeRV=false;
      startOptimizer(plan.rv<crewLimits.length && plan.items.length?'rv':undefined);
    }
    if(root.isConnected && files)files.replaceChildren(snapshotButton(catalog,next=>{
      if(next.workers.length>crewLimits[next.rv-1]) {
        message('Состав в снимке превышает лимит RV. Черновик остался без изменений.');
        return;
      }
      if(!save(next))return;
      selected=plan.audit[0]?.match(/^№(\d+)/)?.[1] || plan.items[0]?.instanceId;
      full=true;draw();message('Черновик сохранён по снимку.');
    },message,(item,items)=>positionIssue(item,items,buildings)),clear);
    if(root.isConnected && files)files.prepend(layoutFileControls(plan,catalog,replaceLayout,message,(item,items)=>positionIssue(item,items,buildings)));
    controls.replaceChildren(el('strong','','Карта базы'));
    const tools=el('div','bp-map-controls');
    tools.append(button(full?'Приблизить':'Вся карта',()=>{
      full=!full;const i=selectedItem();if(!full&&i)focusOn(i);draw();
    }));
    const find=button('',findOnMap,'bp-map-find');
    find.title='Найти на карте';
    find.setAttribute('aria-label',find.title);
    find.disabled=!plan.items.length;
    tools.prepend(find);
    tools.append(layerGroup);
    if(selectedItem()?.recipeId || showChain)tools.append(toggle);
    controls.append(tools);
  }
  function drawPanel(){
    panel.replaceChildren();
    const item=selectedItem();
    const zone=coverage.get(item);
    if(zone?.text) panel.append(el('p',zone.warning?'zone-alert':'zone-info',zone.text));
    if(item?.powerPlan && item.recipeId && item.powerPlan.recipeId===item.recipeId) {
      const power=item.powerPlan;
      panel.append(el('p','bp-cycle','Расчёт при загрузке снимка · подключение через №'+power.node+' · расход '+power.cost+' · запас после подключения '+power.after));
    }
    if(item?.climatePlan) panel.append(el('p','bp-cycle','При загрузке снимка предложен перенос после завершения цикла. Расчётный коэффициент '+item.climatePlan.after));
    if(!item){panel.append(el('h2','','Место для постройки'),el('p','muted','Добавь постройку из каталога ниже.'));return;}
    const b=buildings.get(item.buildingId), l=b.levels.find(l=>l.level===item.level);
    const top=el('div','bp-inspector-title');top.append(image(b),el('h2','',mapName(item)));panel.append(top);
    panel.append(el('p','muted',l.w+' × '+l.h+' · '+countLabel(b)));
    panel.append(select('Уровень постройки',b.levels.map(l=>[l.level,l.level+' ур. · RV '+l.rv,l.rv>plan.rv]),item.level,value=>{
      const lev=b.levels.find(l=>l.level===Number(value));if(!lev||lev.rv>plan.rv)return;
      if(!update(item,{level:lev.level,recipeId:lev.recipes.includes(item.recipeId)?item.recipeId:lev.recipes[0]||''}))drawPanel();
    }));
    if(b.id===generator && l.level===6) panel.append(el('p','muted','Мощность 1 800 Вт. Нужен модуль питания 6-го уровня.'));
    if(l.recipes.length) {
      panel.append(select('Рецепт',[['','Без рецепта'],...l.recipes.map(id=>[id,recipes[id]?.name||id])],item.recipeId,id=>{
        if(plan.pins?.[item.instanceId]) {message('Сначала сними закрепление в разделе «Анимо на базе».');drawPanel();return;}
        const items=plan.items.map(i=>i===item?{...i,recipeId:id}:i);
        message('');if(!save({...plan,items})){drawPanel();return;}draw();
      }));
      const recipe=recipes[item.recipeId];
      if(recipe){
        if(recipe.unlock)panel.append(el('p','muted',recipe.unlock));
        if(recipe.inputs.length)panel.append(el('p','bp-cycle','На цикл: '+qty(recipe.inputs)));
        if(recipe.outputs.length){
          panel.append(el('p','bp-cycle','Выпуск: '+qty(recipe.outputs)));
          panel.append(button('Рассчитать выпуск',()=>window.dispatchEvent(new CustomEvent('aniimo-plan-product',{detail:{name:recipe.outputs[0][0],recipeId:item.recipeId,rv:plan.rv}}))));
        }
        const workers=el('div');panel.append(workers);const assigned=new Set(Object.values(plan.pins||{}));
        renderRecipeWorkers(workers,item.recipeId,getBaseCandidates().filter(p=>!assigned.has(p.id)||plan.pins[item.instanceId]===p.id),assigned);
      }
    }
    panel.append(manualPosition(item));
    const actions=el('div','bp-tools');actions.append(button('Поворот '+item.rotation+'°',()=>update(item,{rotation:(item.rotation+90)%360})),
      button('Убрать',()=>{if(plan.pins?.[selected]){message('Сначала сними закрепление в разделе «Анимо на базе».');return;}message('');if(!save({...plan,items:plan.items.filter(i=>i.instanceId!==selected)}))return;selected=plan.items[0]?.instanceId;draw();},'bp-remove'));
    panel.append(actions);
  }
  function palette(){
    cards.replaceChildren();let visible=0;
    for(const b of buildings.values()){
      if(filter&&b.category!==filter||!b.name.toLocaleLowerCase('ru').includes(query.toLocaleLowerCase('ru')))continue;
      visible++;
      const available=plan.rv>=b.levels[0].rv&&count(b)<limit(b);
      const card=button('',()=>add(b.id),'bp-catalog-item');
      card.setAttribute('aria-label','Добавить '+b.name);card.disabled=!available;
      card.append(image(b));const copy=el('span');copy.append(el('strong','',b.name),el('small','',b.levels[0].rv>plan.rv?'С RV '+b.levels[0].rv:countLabel(b)));
      card.append(copy);card.draggable=available;card.ondragstart=e=>{dragBuilding=b.id;e.dataTransfer.setData('text/plain',b.id);e.dataTransfer.effectAllowed='copy';};
      card.ondragend=()=>{dragBuilding='';};cards.append(card);
    }
    if(!visible)cards.append(el('p','muted','Постройки не найдены.'));
  }
  const filters=el('div','bp-catalog-head');filters.append(el('h2','','Постройки'));
  const search=el('input');search.type='search';search.placeholder='Поиск постройки';search.setAttribute('aria-label','Поиск постройки');search.oninput=()=>{query=search.value;palette();};
  filters.append(search,select('Тип',[['','Все типы'],...Array.from(new Set(catalog.buildings.map(b=>b.category))).map(c=>[c,c])],'',v=>{filter=v;palette();}));
  deck.append(filters,el('p','muted','Нажми на постройку или перетащи её на свободное место.'),cards);
  function drawStaff(){
    const candidates=getBaseCandidates();plan.workers=allowedWorkers(plan.workers,plan.incumbents);
    staff.replaceChildren(el('h2','','Анимо на базе'));
    const crew=el('div','crew');
    const pinsBox=el('div');
    staff.append(pinsBox,crew);
    const original=readDraft();
    if(original===undefined) {
      crew.textContent='Хранилище браузера недоступно. Можно изучить карту, но изменения не сохранятся.';
      return;
    }
    drawPins(pinsBox,plan,getOwnedAniimo(),buildings,jobs,pins=>{
      if(!pinsBox.isConnected || readDraft()!==storedPlan)return false;
      const next={...plan,pins};
      if(Object.keys(validPins(next,getOwnedAniimo(),jobs)).length!==Object.keys(pins).length)return false;
      if(!save(next))return false;
      drawPanel();drawStaff();
      const panel=staff.querySelector('.pins-panel');
      panel.open=true;
      panel.querySelector('summary').focus({preventScroll:true});
      return true;
    });
    if(plan.rv>=23) staff.append(el('p','muted','Сезон 2 · лимит состава по сезонным справочникам — '+crewLimits[plan.rv-1]+'. В карточке повышения может быть указано 47.'));
    if(plan.audit) crew.textContent='Сравнение при загрузке снимка · '+plan.audit.join(' · ');
    else drawCrew(crew,plan,buildings,ids=>{
      if(ids.length>crewLimits[plan.rv-1] || original!==readDraft() || allowedWorkers(ids).length!==ids.length) {
        refreshVisiblePlan();
        staff.prepend(el('p','','Данные изменились. Проверь обновлённый подбор.'));
        return;
      }
      if(!save({...plan,workers:ids})) {
        staff.prepend(el('p','','Не удалось сохранить состав.'));
        return;
      }
      drawStaff();
      staff.prepend(el('p','','Состав сохранён в черновике · '+ids.length));
    });
    for(const id of plan.workers) {
      const pet=getOwnedAniimo().find(p=>p.id===id);if(!pet)continue;
      const row=el('div','bp-worker');row.append(el('span','',pet.name+' · '+pet.id.slice(-6)+(pet.skills?' · '+pet.skills:'')),button('Убрать',()=>{if(Object.values(plan.pins||{}).includes(id)){staff.prepend(el('p','','Сначала сними закрепление этого анимо.'));return;}if(save({...plan,workers:plan.workers.filter(v=>v!==id)}))draw();}));staff.append(row);
    }
    const available=candidates.filter(p=>!plan.workers.includes(p.id));
    if(plan.workers.length>=crewLimits[plan.rv-1]) {
      if(plan.workers.length)staff.append(el('p','muted','Состав заполнен · '+plan.workers.length+' из '+crewLimits[plan.rv-1]));
      return;
    }
    if(available.length)staff.append(select('Добавить в состав',[['','Выбери анимо'],...available.map(p=>[p.id,p.name+' · '+(p.skills||'Навыки не указаны')])],'',id=>{
      if(!id||plan.workers.length>=crewLimits[plan.rv-1]||plan.workers.includes(id)||!getBaseCandidates().some(p=>p.id===id))return;
      if(save({...plan,workers:[...plan.workers,id]}))draw();
    }));
    else {
      const hint=el('p','muted',plan.workers.length?'Все доступные анимо добавлены. ':'Добавь анимо в свою коллекцию. ');
      const link=el('a','','Открыть коллекцию');link.href='#roster';hint.append(link);staff.append(hint);
    }
  }
  function draw(){drawHeader();drawMap();drawPanel();palette();drawStaff();}
  refreshVisiblePlan=()=>{
    if(!root.isConnected){refreshVisiblePlan=undefined;return;}
    past.length=future.length=0;historyState();
    preview=null;logistics.replaceChildren();clearPowerPreview();plan=getBasePlan();
    storedPlan=readDraft();plan.items=validItems(plan.items);plan.pins=validPins(plan,getOwnedAniimo(),jobs);
    if(!selectedItem())selected=plan.items[0]?.instanceId;
    draw();
  };
  if(facilityId && selectedItem())focusOn(selectedItem());
  draw();
}
