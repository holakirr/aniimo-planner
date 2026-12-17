import {videoPicker,videoCollection} from './video-import.js';
import {protectedView} from './auto-reserve.js';
import {renderPersonalAdvice} from './pet-advice.js';
import {readJournal} from './journal.js';
import {validPins} from './pins.js';
import {showLayoutConfirmation} from './library.js';
import {decodeLayoutCode, maxCodeLength} from './library-code.js';
import {importLimit,parseLayout} from './layout-file.js';
import {canStayAtBase} from './roster-recommendations.js';
import {readCollection,mergeCollection} from './collection-import.js';
import {getBasePlan,positionIssue} from './base.js';
import {limits} from './crew.js';
import {renderRecognition} from './recognition.js';

const keys = ['collection','progression','base','journal'].map(s=>'aniimo.companion.'+s+'.v1');
const read = ()=>keys.map(k=>localStorage.getItem(k));
const validCount = n=>Number.isSafeInteger(n) && n>=0 && n<=999999999;
function check(ok,msg='Не удалось прочитать данные. Проверь формат файла.') {
  if (!ok) throw new Error(msg);
}
function el(tag,text='',cls='') {
  const node=document.createElement(tag);
  node.className=cls;
  node.textContent=text;
  return node;
}
function action(text,run,primary=false) {
  const b=el('button',text,primary?'primary':'');
  b.type='button';
  b.onclick=run;
  return b;
}
function panel(title) {
  const block=el('section','','an-panel');
  block.append(el('h2',title));
  return block;
}
function stockFrom(source,items) {
  const stock={};
  for (const [id,n] of Object.entries(source)) {
    if (!Object.hasOwn(items,id)) continue;
    check(validCount(n),'Некорректный остаток для «'+items[id].name+'».');
    stock[id]=n;
  }
  return stock;
}
function snapshot(data,ctx,notes,keepDraft) {
  const {buildings,materials}=ctx;
  const hasMap=Array.isArray(data?.objects);
  const pets=data?.collection || (!hasMap && data?.pets) ? readCollection(data) : [];
  const stock=stockFrom(data?.planning?.itemMap||{},materials);
  const coins=data?.planning?.commonMoneyNums?.['1010'];
  if (coins!=null) {
    check(validCount(coins),'Проверь количество монет дома.');
    stock['1010']=coins;
  }
  if (!hasMap) return {pets,stock};
  if (keepDraft && (pets.length || Object.keys(stock).length)) return {pets,stock,skippedMap:true};
  check(data.objects.length<=20000 && Number.isInteger(data.rv) && data.rv>=1 && data.rv<=limits.length,'Поддерживаются снимки базы RV 1–25.');
  const items=[], ids=new Set(),counts=new Map();
  let unknown=0,other=0;
  for (const obj of data.objects) {
    check(obj && Number.isInteger(obj.area));
    if (obj.area!==0) {other++;continue;}
    const buildingId=String(Math.floor(obj.templateId/10));
    const b=buildings.get(buildingId);
    if (!b) {unknown++;continue;}
    const level=obj.templateId%10, row=b.levels.find(l=>l.level===level);
    const instanceId=String(obj.id);
    check(/^\d{1,32}$/.test(instanceId) && !ids.has(instanceId) && row,'Некорректный номер или уровень постройки.');
    ids.add(instanceId);
    const {x,z}=obj;
    const angle=Math.round(obj.rotation/90)*90;
    check(Number.isFinite(obj.rotation) && Math.abs(angle-obj.rotation)<.11 &&
      [x,z].every(v=>Number.isFinite(v)&&Math.abs(v)<=40&&Number.isInteger(v*4)),'Проверь координаты и поворот №'+instanceId);
    const raw=String(obj.recipeId||'');
    const recipeId=[raw,raw.slice(0,-1)].find(id=>row.recipes.includes(id))||'';
    const item={instanceId,buildingId,level,x,z,rotation:(angle%360+360)%360,recipeId};
    const climateMode=(buildingId==='1040003' && ['45','46'].includes(raw)) ||
      (buildingId==='1040004' && ['54','55'].includes(raw));
    if (climateMode) item.sourceRecipe=Number(raw);
    else if (raw && raw!=='0' && !recipeId) notes.push('№'+instanceId+' · рецепт не найден в справочнике. Поле останется пустым.');
    const group=data.planning?.homeLinkMap?.[instanceId]?.groupId;
    if (Number.isSafeInteger(group) && group>=0) item.snapshotGroup=group;
    const count=(counts.get(buildingId)||0)+1;
    const limit=importLimit(b,data.rv);
    check(row.rv<=data.rv && count<=limit,'Проверь уровень и лимит «'+b.name+'» на RV '+data.rv+'.');
    if(count===1 && limit!==b.limits[data.rv-1]) notes.push(b.name+' · для существующих построек использован последний известный лимит RV 9 ('+limit+').');
    counts.set(buildingId,count);
    const issue=positionIssue(item,items,buildings);
    check(!issue,'№'+instanceId+' · '+issue);
    items.push(item);
  }
  check(items.length,'На основной карте нет известных построек.');
  if (unknown || other) notes.push('Пропущено объектов вне основной карты — '+other+', вне справочника — '+unknown+'.');
  const workers=Array.isArray(data.pets) ? data.pets.map(p=>p.id) : [];
  const knownHome=new Set((data.collection?.pets||[]).filter(p=>p.location==='home' && p.protectionUnknown===false).map(p=>p.id));
  check(new Set(workers).size===workers.length && workers.length<=limits[data.rv-1],'Проверь состав и лимит мест базы.');
  const crew=workers.filter(id=>knownHome.has(id));
  if (workers.length!==crew.length) notes.push('Места без подтверждённых данных о защите останутся свободными.');
  return {pets,stock,plan:{version:1,rv:data.rv,items,workers:crew,incumbents:crew,audit:['Импорт основной карты без оптимизации']}};
}
function fromScreen(data,ctx,plan,notes) {
  const pets=data.pets.map(({formId,level,origin})=>{
    const f=ctx.forms.get(formId);
    check(f && (level===null || (Number.isInteger(level) && level>0)));
    return {id:crypto.randomUUID(),formId,level,name:f.name,work:f.jobs,reserved:true,temporaryReserve:true,boxOrigin:origin||undefined,
      skills:Object.entries(f.jobs).map(([skill,n])=>skill+' '+n).join(', ')};
  });
  if (pets.length) notes.push('Новые карточки помечены «Для боя», пока ты не проверишь резерв в разделе «Анимо». Повторное добавление создаст копии.');
  const result={pets,stock:stockFrom(data.stock,ctx.materials)};
  if (!data.buildings.length) return result;
  const items=plan.example?[]:[...plan.items];
  for (const {buildingId,level,x,z,rotation=0} of data.buildings) {
    const b=ctx.buildings.get(buildingId);
    check(b && b.levels.some(l=>l.level===level && l.rv<=plan.rv),'Уровень постройки недоступен. Проверь RV в «Плане базы».');
    check([x,z].every(v=>Number.isFinite(v)&&Number.isInteger(v*4)) && [0,90,180,270].includes(rotation));
    check(items.filter(i=>i.buildingId===buildingId).length<b.limits[plan.rv-1],'Исчерпан лимит «'+b.name+'» на RV '+plan.rv+'.');
    const item={instanceId:crypto.randomUUID(),buildingId,level,x,z,rotation,recipeId:''};
    const issue=positionIssue(item,items,ctx.buildings);
    check(!issue,b.name+' · '+issue);
    items.push(item);
  }
  result.plan={...plan,example:false,items};
  return result;
}
function prepare(data,screen,ctx,raw,replace) {
  const [collection,progress,base]=raw.slice(0,3).map(v=>v===null?null:JSON.parse(v));
  const current=getBasePlan(),notes=[];
  check((!raw[0]||Array.isArray(collection))&&(!raw[1]||progress&&typeof progress==='object'&&!Array.isArray(progress))
    &&(!raw[2]||base?.version===1&&Array.isArray(base.items)&&Array.isArray(base.workers)&&base.rv===current.rv),'Не удалось прочитать текущие данные браузера.');
  const existing=!screen && base && !base.example && Array.isArray(data?.objects);
  const update=screen?fromScreen(data,ctx,current,notes):snapshot(data,ctx,notes,existing && !replace);
  const optional=existing && Boolean(update.pets.length || Object.keys(update.stock).length);
  const next=raw.slice();
  const summary=[];
  if(update.skippedMap) summary.push('Расстановка и рецепты останутся в черновике.'+(update.pets.length?' Состав и закрепления проверим по коллекции.':''));
  const merged=mergeCollection(collection||[],update.pets,{snapshot:!screen});
  if (update.pets.length) {
    const added=merged.length-(collection?.length||0);
    summary.push('Коллекция · добавить '+added+', сверить по ID '+(update.pets.length-added)+'. Существующий резерв сохраняется.');
    if(screen) {
      const counts=new Map();
      for(const p of update.pets) counts.set(p.formId,(counts.get(p.formId)||0)+1);
      const previous=new Map();
      for(const p of collection||[]) previous.set(p.formId,(previous.get(p.formId)||0)+1);
      for(const [id,n] of counts) {
        const form=ctx.forms.get(id);
        summary.push(form.name+' · '+form.form+' — добавить '+n+'. Уже в коллекции — '+(previous.get(id)||0)+'.');
      }
      const unknown=update.pets.filter(p=>p.level===null).length;
      if(unknown) summary.push('Без уровня — '+unknown+'. Уровень можно указать позже в «Анимо».');
    }
    const absent=merged.filter(p=>p.missingFromSnapshot).length;
    if(absent && !screen) summary.push('В новом снимке нет части анимо ('+absent+'). Карточки останутся в коллекции вне подбора и состава базы.');
    next[0]=JSON.stringify(merged);
  }
  const balances=Object.entries(update.stock);
  if (balances.length) {
    summary.push('Запасы · позиций для обновления — '+balances.length+'. Остальные остатки сохранятся.');
    for (const [id,n] of balances) {
      const was=progress?.stock?.[id]||0;
      if (n!==was) notes.push(ctx.materials[id].name+' · '+was+' → '+n);
    }
    next[1]=JSON.stringify({...progress,stock:{...progress?.stock,...update.stock}});
  }
  const people=new Map(merged.map(p=>[p.id,p]));
  const plan=update.plan || (!screen && update.pets.length && base ? {...current,workers:base.workers} : null);
  if (plan) {
    const incumbents=new Set(plan.incumbents||[]);
    if (!screen && update.pets.length) {
      for (const pet of (data.collection ?? data).pets) {
        if (pet.location!=='home' || pet.protectionUnknown!==false) incumbents.delete(pet.id);
      }
    }
    const workers=plan.workers.filter(id=>{
      const pet=people.get(id);
      return pet && canStayAtBase(pet,incumbents);
    });
    const describe=id=>(people.get(id)?.name||'Анимо')+' · №'+String(id).slice(-6);
    if (workers.length<plan.workers.length) notes.push('Исключено по защите или недоступности · '+(plan.workers.length-workers.length));
    const previous=base?.workers||[];
    for (const id of previous) if (!workers.includes(id)) notes.push('Убрать из состава · '+describe(id));
    for (const id of workers) if (!previous.includes(id)) notes.push('Добавить в состав · '+describe(id));
    const pins=plan.pins && validPins({...plan,workers},merged,ctx.jobs);
    const removed=Object.keys(plan.pins||{}).filter(key=>!Object.hasOwn(pins,key));
    for(const key of removed) notes.push('Снять закрепление с постройки №'+key+' · '+describe(plan.pins[key]));
    if (!update.plan && !removed.length && incumbents.size===(plan.incumbents?.length||0) && previous.length===workers.length) return {next,notes,summary,optional};
    const old=new Map((base?.items||[]).map(i=>[i.instanceId,i]));
    const describeItem=i=>{
      const b=ctx.buildings.get(i.buildingId)?.name||i.buildingId;
      const recipe=i.recipeId ? ctx.recipes[i.recipeId]?.name||i.recipeId : 'без рецепта';
      return b+' ур. '+i.level+' · '+i.x+', '+i.z+' · '+i.rotation+'° · '+recipe;
    };
    for (const i of plan.items) {
      const prev=old.get(i.instanceId);
      old.delete(i.instanceId);
      if (prev && prev.x===i.x && prev.z===i.z && prev.rotation===i.rotation && prev.recipeId===i.recipeId && prev.level===i.level && prev.buildingId===i.buildingId) continue;
      notes.push('№'+i.instanceId+' · '+(prev?describeItem(prev)+' → ':'Добавить · ')+describeItem(i));
    }
    for (const i of old.values()) notes.push('Убрать №'+i.instanceId+' · '+describeItem(i));
    summary.push((!update.plan?'Обновить состав':screen&&!current.example?'Дополнить черновик':'Заменить черновик')+' · RV '+plan.rv+', построек — '+plan.items.length+', анимо на базе '+workers.length+'.');
    if (!screen && update.plan && base) summary.push('Снимок заменит расстановку, рецепты и состав. Закрепления работников сбросятся. Чтобы сохранить копию расстановки, скачай схему в «Плане базы».');
    next[2]=JSON.stringify({...plan,workers,pins,incumbents:plan.incumbents?.filter(id=>incumbents.has(id) && workers.includes(id))});
  }
  check(summary.length,'Нужен снимок с постройками, коллекцией или запасами из сервиса Aniimo.');
  return {next,notes,summary,optional};
}
function persist(raw,next) {
  check(read().every((v,i)=>v===raw[i]),'Данные изменились в другой вкладке. Повтори сверку.');
  const written=[];
  try {
    next.forEach((v,i)=>{
      if (v===raw[i]) return;
      localStorage.setItem(keys[i],v);
      written.push(i);
    });
  } catch {
    for(const i of written.reverse()) {
      if(raw[i]===null)localStorage.removeItem(keys[i]);
      else localStorage.setItem(keys[i],raw[i]);
    }
    throw Error('Браузер не смог сохранить данные. Проверь свободное место.');
  }
}
export async function renderSync(root,quick=false) {
  const evolution=fetch('./evolution.json').then(r=>r.ok?r.json():null).catch(()=>null);
  const [catalog,forms,progress,jobs]=await Promise.all(['buildings','pets','progression','staffing'].map(async name=>{
    const r=await fetch('./'+name+'.json');
    if(!r.ok) throw Error();
    return r.json();
  }));
  const branches=await evolution;
  const ctx={jobs,recipes:catalog.recipes,materials:progress.items,buildings:new Map(catalog.buildings.map(b=>[b.id,b])),forms:new Map(forms.map(p=>[p.id,p]))};
  if(quick===true){
    const {quickPlan}=await import('./quick-plan.js');
    return quickPlan(root,{plan:getBasePlan(),read,save:async(data,raw)=>{
      const commit=()=>{
        check(root.isConnected,'Импорт закрыт.');
        const {next}=prepare(data,true,ctx,raw,false);
        persist(raw,next);
        window.dispatchEvent(new CustomEvent('aniimo:collection-change'));
        window.dispatchEvent(new CustomEvent('aniimo-base-change'));
      };
      if(navigator.locks)await navigator.locks.request(keys[0],commit);
      else commit();
    }});
  }
  const page=el('div','','an-page'),upload=panel('Файл JSON'),screen=el('section','','an-panel'),preview=panel('Сверка');
  preview.hidden=true;
  const file=el('input');
  file.type='file';file.accept='.json,application/json';file.hidden=true;
  let revision=0;
  function invalidate() {
    revision++;
    preview.hidden=true;
    preview.replaceChildren();
  }
  screen.addEventListener('input',invalidate);
  screen.addEventListener('click',e=>{
    if (e.target.closest('button[type="button"]')) invalidate();
  });
  function show(...nodes) {
    if (!preview.isConnected) return;
    preview.hidden=false;
    preview.replaceChildren(...nodes);
    preview.scrollIntoView({block:'start'});
  }
  function report(e) {
    show(el('p',e instanceof Error && e.constructor===Error ? e.message : 'Не удалось прочитать файл. Проверь формат и доступ к хранилищу.'));
  }
  function journal(data,raw) {
    if(!Array.isArray(data.profiles)||!data.profiles.length||data.profiles.length>100)throw Error('Проверь список журналов GameVault.');
    const select=el('select'),result=el('div');
    select.setAttribute('aria-label','Журнал GameVault');
    data.profiles.forEach((v,i)=>select.append(new Option(String(v?.name||'Журнал '+(i+1)).slice(0,100),i)));
    function refresh(){
      try {
        const {found,unknown}=readJournal(data,select.selectedIndex,ctx.forms);
        const previous=JSON.parse(raw[3]||'[]');
        const removed=previous.filter(id=>!found.includes(id));
        const added=found.filter(id=>!previous.includes(id));
        const details=el('details');
        details.append(el('summary','Изменения в журнале'));
        for(const [label,ids] of [['Добавить',added],['Убрать',removed],['Нет в каталоге',unknown]]) {
          if(ids.length)details.append(el('p',label+' · '+ids.map(id=>{
            const f=ctx.forms.get(id);return f?f.name+' ('+f.form+')':id;
          }).join(', ')));
        }
        const save=action('Сохранить журнал',async()=>{
          save.disabled=true;
          const commit=()=>{
            if(!save.isConnected)return;
            const next=raw.slice();next[3]=JSON.stringify(found);persist(raw,next);
            const link=el('a','Открыть журнал');link.href='#roster?journal=1';
            show(el('h2','Журнал сохранён'),link);
          };
          try {
            if(navigator.locks)await navigator.locks.request(keys[0],commit);
            else commit();
          } catch(e){report(e);}
        },true);
        result.replaceChildren(el('p','Поймано форм — '+found.length+'. Добавится — '+added.length+', исчезнет из журнала — '+removed.length+'. Пропущено неизвестных — '+unknown.length+'.'),details,save);
      }catch(e){result.replaceChildren(el('p',e.message));}
    }
    select.onchange=refresh;
    show(el('h2','Журнал GameVault'),select,el('p','Заменятся только отметки о поимке. Коллекция, боевой резерв и база сохранятся.'),result,action('Отмена',invalidate));
    refresh();
  }
  function present(data,isScreen,raw=read(),replace=false) {
    if(!isScreen && (data?.f==='aniimo-homeland-layout' || data?.format==='aniimo-companion-layout')){
      const layout=parseLayout(data,catalog,(item,items)=>positionIssue(item,items,ctx.buildings));
      const current=getBasePlan();
      const saved=JSON.parse(raw[2]||'null');
      check(!raw[2] || (saved?.version===1 && Array.isArray(saved.items) &&
        Array.isArray(saved.workers) && saved.rv===current.rv && !current.example),
        'Не удалось прочитать текущий черновик. Проверь его в плане базы.');
      const workers=current.workers;
      check(workers.length<=limits[layout.rv-1],'Для RV '+layout.rv+' сначала освободи мест в составе базы — '+(workers.length-limits[layout.rv-1])+'.');
      layout.note=[layout.note||'Закрепления работников сбросятся.',
        'В составе останется анимо — '+workers.length+'. Коллекция и запасы сохранятся.'].join(' ');
      const token=revision;
      return showLayoutConfirmation(layout,catalog,(rv,items)=>{
        if(token!==revision || !root.isConnected)return false;
        try {
          const next=raw.slice();
          next[2]=JSON.stringify({version:1,rv,items,workers,pins:{},incumbents:
            (current.incumbents||[]).filter(id=>workers.includes(id))});
          persist(raw,next);
          window.dispatchEvent(new CustomEvent('aniimo-base-change'));
          location.hash='base';
        } catch(e) {report(e);}
        return true;
      });
    }
    if(!isScreen && data?.format==='aniimo-journal')return journal(data,raw);
    const {summary,notes,next,optional}=prepare(data,isScreen,ctx,raw,replace);
    const options=[];
    const plan=getBasePlan();
    const target=plan.rv+1;
    const stockImport=isScreen && Object.keys(data.stock).length>0;
    const level=stockImport && !plan.example && progress.levels[target];
    if(level) {
      const balances=JSON.parse(next[1]).stock;
      const shortages=el('ul');
      for(const [id,needed] of Object.entries(level.needs)) {
        const have=balances[id];
        const missing=needed-(validCount(have)?have:0);
        if(missing>0) shortages.append(el('li',progress.items[id].name+' · '+
          (validCount(have)?'не хватает '+missing.toLocaleString('ru-RU'):'нужно '+needed.toLocaleString('ru-RU')+', запас неизвестен')));
      }
      options.push(el('h3','До RV '+target+' после сохранения'),shortages.childElementCount
        ? shortages : el('p','Все материалы собраны. Проверь остальные условия в разделе «Развитие».'));
    }
    const mapOnly=!isScreen && raw[2] && Array.isArray(data?.objects) && !optional;
    if(optional || mapOnly) {
      const label=el('label'),toggle=el('input');
      toggle.type='checkbox';
      toggle.checked=replace;
      label.append(toggle,' Заменить черновик базы картой из снимка');
      options.push(label);
      toggle.onchange=()=>{
        if(mapOnly) {save.disabled=!toggle.checked;return;}
        try {
          check(read().every((v,i)=>v===raw[i]),'Данные изменились в другой вкладке. Повтори сверку.');
          present(data,false,raw,toggle.checked);
        } catch(e) {
          if(!read().every((v,i)=>v===raw[i]))return report(e);
          present(data,false,raw,false);
          preview.prepend(el('p','Карта не загружена. '+e.message));
        }
      };
    }
    const details=el('details'),list=el('ul');
    for (const line of notes) list.append(el('li',line));
    details.append(el('summary','Подробности изменений ('+notes.length+')'),list);
    const actions=el('div','','an-actions');
    const save=action('Сохранить в браузере',async()=>{
      save.disabled=true;
      try {
        const commit=()=>{
          if(!save.isConnected)return;
          persist(raw,next);
          if(location.hash==='#sync?video=1')screen.remove();
          show(el('h2','Данные сохранены'),el('p','Обновлена только копия в браузере.'));
          if(next[0] && next[0]!==raw[0]){
            const suggestions=el('div','','personal-picks');
            preview.append(suggestions);
            try {
              const current=getBasePlan();
              renderPersonalAdvice(suggestions,protectedView(JSON.parse(next[0]),current,ctx.forms),ctx.forms,current,ctx.jobs,branches);
            }
            catch {suggestions.textContent='Открой коллекцию, чтобы пересчитать рекомендации.';}
            const cards=el('a','Дополнить коллекцию из видео с характеристиками');
            cards.href='#roster?video=cards';
            preview.append(cards,el('br'));
          }
          const currentPlan=getBasePlan();
          if((stockImport || next[0]!==raw[0]) && currentPlan.items.length && progress.levels[currentPlan.rv+1]){
            const optimize=el('a',(currentPlan.example?'На примере · ':'')+'Оптимизировать базу для RV '+(currentPlan.rv+1));
            optimize.href='#base?optimize=rv';
            preview.append(optimize,el('br'));
          }
          if(stockImport) {
            const link=el('a',level?'Рассчитать производство для RV '+target:'Указать цель развития');
            link.href=level?'#progression?target='+target:'#progression';
            preview.append(link,el('br'));
          }
          for (const [route,label] of [['base','План базы'],['roster','Анимо'],['analytics','Аналитика']]) {
            const a=el('a',label);a.href='#'+route;preview.append(a,' ');
          }
          if(quick==='scan'){
            const open=el('a','Открыть обновлённый план базы');
            open.href='#base';
            preview.append(open);
          }
          window.dispatchEvent(new CustomEvent('aniimo:collection-change'));
          window.dispatchEvent(new CustomEvent('aniimo-base-change'));
        };
        if (navigator.locks) await navigator.locks.request(keys[0],commit);
        else commit();
      } catch(e) {report(e);}
    },true);
    if(mapOnly) save.disabled=true;
    actions.append(save,action('Отмена',()=>{preview.hidden=true;preview.replaceChildren();}));
    const stamp=!isScreen && typeof data.receivedAt==='string'?new Date(data.receivedAt):null;
    show(el('h2',stamp && Number.isFinite(stamp.getTime())?'Снимок от '+stamp.toLocaleString('ru-RU'):'Сверка изменений'),
      ...options,...summary.map(line=>el('p',line)),details,actions);
  }
  if(location.hash==='#sync?video=1'){
    const intro=panel('Импорт из видео');
    const cards=el('a','Загрузить запись карточек с характеристиками');
    cards.href='#roster?video=cards';
    const host=el('div'),count=el('p'),controls=el('div','','an-actions');
    count.setAttribute('role','status');
    let reader,snapshot;
    const review=action('Сверить изменения',event=>{
      event.stopPropagation();
      const result=reader.read(true);
      if(!result?.pets.length)return;
      try{present(result,true,snapshot);}catch(e){report(e);}
    },true);
    const reset=()=>{
      invalidate();
      host.replaceChildren();
      reader=null;
      screen.hidden=true;
      intro.hidden=false;
    };
    const update=()=>{
      if(!reader)return;
      const {selected,detected,manual,confirm,missing}=reader.selection();
      const total=(selected-manual)+' из '+detected+(manual ? '. Добавлено вручную: '+manual : '');
      count.textContent='Выбрано для импорта '+total+'.'+
        (!selected ? ' Отметь только новых анимо.' : '')+
        (missing ? ' Выбери форму в группах без совпадения ('+missing+').' : '')+
        (confirm && selected ? ' Подтверди проверку пар вверху списка.' : '')+
        (selected && !missing && !confirm && !reader.read() ? ' Проверь поля карточек.' : '');
      review.disabled=selected===0;
    };
    const stop=action('Отменить распознавание',()=>{
      picker.clearVideo();
      reset();
    });
    const picker=videoPicker('pets',async frames=>{
      invalidate();
      let existing;
      try{
        snapshot=read();
        existing=new Set(videoCollection(snapshot[0]).map(p=>p.formId));
      }catch{
        report(Error('Не удалось прочитать всю коллекцию. Данные не перезаписаны.'));
        return;
      }
      intro.hidden=true;
      screen.hidden=false;
      controls.hidden=true;
      stop.hidden=false;
      count.textContent='';
      reader=renderRecognition(host,{mode:'pets',existing,boxVideo:true});
      const current=reader;
      if(!await current.scan(frames)){
        if(current!==reader || !page.isConnected)return;
        const message=host.querySelector('.recognition-status')?.textContent;
        reset();
        report(Error(message||'Не удалось прочитать запись.'));
        throw Error();
      }
      if(current!==reader || !page.isConnected)return;
      stop.hidden=true;
      controls.hidden=false;
      update();
    },true);
    intro.append(el('p','Запиши прокрутку бокса, чтобы добавить анимо по портретам. После распознавания проверь совпадения. Уровень и индивидуальные параметры видны только на карточках.'),
      picker,el('h3','Открывал карточки по очереди?'),cards);
    controls.append(review,action('Выбрать другое видео',reset));
    screen.hidden=true;
    screen.append(el('h2','Проверка коллекции'),stop,host,count,controls);
    screen.addEventListener('change',update);
    screen.addEventListener('input',update);
    screen.addEventListener('click',()=>queueMicrotask(update));
    page.append(intro,screen,preview);
    root.replaceChildren(page);
    return;
  }
  if(quick==='scan'){
    const {renderBaseScan}=await import('./base-scan.js');
    const host=el('section','','an-panel');
    page.append(host,preview);
    root.replaceChildren(page);
    host.addEventListener('base-scan-change',invalidate);
    renderBaseScan(host,ctx,data=>present(data,true));
    return;
  }
  file.onchange=async()=>{
    const f=file.files[0];file.value='';
    if(!f)return;
    const token=++revision;
    preview.replaceChildren();preview.hidden=true;
    try {
      check(f.size<=32*1024*1024,'Размер снимка превышает 32 МБ.');
      const data=JSON.parse(await f.text());
      if(data?.format==='aniimo-companion-layout'||data?.f==='aniimo-homeland-layout')
        check(f.size<=1024*1024,'Размер схемы превышает 1 МБ.');
      if(token===revision) present(data,false);
    } catch(e) {if(token===revision)report(e);}
  };
  upload.append(el('p','Выбери схему из «Плана базы», сохранённый снимок Aniimo, журнал или проект из 3D-редактора GameVault.'),
    file,action('Выбрать файл JSON',()=>file.click(),true));
  const help=el('details'),guide=el('a','Открыть журнал GameVault');
  guide.href='https://aniimo.gamevault.in/en/progress/';guide.target='_blank';guide.rel='noopener noreferrer';
  help.append(el('summary','Где взять файл?'),el('p','В «Плане базы» выбери «Файлы → Скачать схему». В GameVault выбери My Journal → Export backup или Layouts → Export JSON.'),guide);
  upload.append(help);
  const codes=panel('Код схемы'),code=el('textarea');
  code.rows=2;code.maxLength=maxCodeLength;code.placeholder='ANIIMO1.…';
  code.setAttribute('aria-label','Код схемы ANIIMO1');
  code.oninput=invalidate;
  codes.append(el('p','Вставь код из библиотеки схем. Игровые коды открываются только в Aniimo.'),code,
    action('Проверить схему',()=>{
      invalidate();
      try {present(decodeLayoutCode(code.value),false);}
      catch(e){report(e);}
    }));
  const imports=el('div','','sync-imports');
  imports.append(upload,codes);
  const quickLink=el('a','Собрать план по скриншотам бокса и склада →');
  quickLink.href='#plan';
  page.append(quickLink,imports,preview,screen);
  root.replaceChildren(page);
  renderRecognition(screen,{onResult:result=>{
    revision++;
    try {present(result,true);return true;}
    catch(e){report(e);return false;}
  }});
  if(location.hash==='#sync?box=1'){
    const category=screen.querySelector('.recognition select');
    category.value='pets';
    screen.scrollIntoView({block:'start'});
  }
}
