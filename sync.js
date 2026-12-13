import {importLimit} from './layout-file.js';
import {isBattleReserve,canWorkAtBase} from './roster-recommendations.js';
import {readCollection,mergeCollection} from './collection-import.js';
import {getBasePlan,positionIssue} from './base.js';
import {limits} from './crew.js';
import {renderRecognition} from './recognition.js';

const keys = ['collection','progression','base'].map(s=>'aniimo.companion.'+s+'.v1');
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
function snapshot(data,ctx,notes) {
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
    if (raw && raw!=='0' && !recipeId) notes.push('№'+instanceId+' · рецепт не найден в справочнике. Поле останется пустым.');
    const item={instanceId,buildingId,level,x,z,rotation:(angle%360+360)%360,recipeId};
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
  const pets=data.pets.map(({formId,level})=>{
    const f=ctx.forms.get(formId);
    check(f && Number.isInteger(level) && level>0);
    return {id:crypto.randomUUID(),formId,level,name:f.name,work:f.jobs,reserved:true,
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
function prepare(data,screen,ctx,raw) {
  const [collection,progress,base]=raw.map(v=>v===null?null:JSON.parse(v));
  const current=getBasePlan(),notes=[];
  check((!raw[0]||Array.isArray(collection))&&(!raw[1]||progress&&typeof progress==='object'&&!Array.isArray(progress))
    &&(!raw[2]||base?.version===1&&Array.isArray(base.items)&&Array.isArray(base.workers)&&base.rv===current.rv),'Не удалось прочитать текущие данные браузера.');
  const update=screen?fromScreen(data,ctx,current,notes):snapshot(data,ctx,notes);
  const next=raw.slice();
  const summary=[];
  const merged=mergeCollection(collection||[],update.pets);
  if (update.pets.length) {
    const added=merged.length-(collection?.length||0);
    summary.push('Коллекция · добавить '+added+', сверить по ID '+(update.pets.length-added)+'. Существующий резерв сохраняется.');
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
  const plan=update.plan || (update.pets.length && base ? current : null);
  if (plan) {
    const incumbents=new Set(plan.incumbents||[]);
    const workers=plan.workers.filter(id=>{
      const pet=people.get(id);
      return pet && !isBattleReserve(pet) && (incumbents.has(id)||canWorkAtBase(pet));
    });
    const describe=id=>(people.get(id)?.name||'Анимо')+' · №'+id.slice(-6);
    if (workers.length<plan.workers.length) notes.push('Исключено по защите или недоступности · '+(plan.workers.length-workers.length));
    const previous=base?.workers||[];
    for (const id of previous) if (!workers.includes(id)) notes.push('Убрать из состава · '+describe(id));
    for (const id of workers) if (!previous.includes(id)) notes.push('Добавить в состав · '+describe(id));
    if (!update.plan && previous.length===workers.length) return {next,notes,summary};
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
    if (!screen && update.plan && base) summary.push('Текущая расстановка и правки рецептов будут заменены. Если они нужны, сначала скачай схему в «Плане базы».');
    next[2]=JSON.stringify({...plan,workers,incumbents:plan.incumbents?.filter(id=>workers.includes(id))});
  }
  check(summary.length,'Нужен снимок с постройками, коллекцией или запасами из сервиса Aniimo.');
  return {next,notes,summary};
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
export async function renderSync(root) {
  const [catalog,forms,progress]=await Promise.all(['buildings','pets','progression'].map(async name=>{
    const r=await fetch('./'+name+'.json');
    if(!r.ok) throw Error();
    return r.json();
  }));
  const ctx={recipes:catalog.recipes,materials:progress.items,buildings:new Map(catalog.buildings.map(b=>[b.id,b])),forms:new Map(forms.map(p=>[p.id,p]))};
  const page=el('div','','an-page'),upload=panel('Сохранённый снимок'),screen=el('section'),preview=panel('Сверка');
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
    preview.hidden=false;
    preview.replaceChildren(...nodes);
    preview.scrollIntoView({block:'nearest'});
  }
  function report(e) {
    show(el('p',e instanceof Error && e.constructor===Error ? e.message : 'Не удалось прочитать файл. Проверь формат и доступ к хранилищу.'));
  }
  function present(data,isScreen) {
    const raw=read();
    const {summary,notes,next}=prepare(data,isScreen,ctx,raw);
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
          show(el('h2','Данные сохранены'),el('p','Обновлена только копия в браузере.'));
          for (const [route,label] of [['base','План базы'],['roster','Анимо'],['analytics','Аналитика']]) {
            const a=el('a',label);a.href='#'+route;preview.append(a,' ');
          }
          window.dispatchEvent(new CustomEvent('aniimo:collection-change'));
          window.dispatchEvent(new CustomEvent('aniimo-base-change'));
        };
        if (navigator.locks) await navigator.locks.request(keys[0],commit);
        else commit();
      } catch(e) {report(e);}
    },true);
    actions.append(save,action('Отмена',()=>{preview.hidden=true;preview.replaceChildren();}));
    const stamp=!isScreen && typeof data.receivedAt==='string'?new Date(data.receivedAt):null;
    show(el('h2',stamp && Number.isFinite(stamp.getTime())?'Снимок от '+stamp.toLocaleString('ru-RU'):'Сверка изменений'),
      ...summary.map(line=>el('p',line)),details,actions);
  }
  file.onchange=async()=>{
    const f=file.files[0];file.value='';
    if(!f)return;
    const token=++revision;
    preview.replaceChildren();preview.hidden=true;
    try {
      check(f.size<=32*1024*1024,'Размер снимка превышает 32 МБ.');
      const data=JSON.parse(await f.text());
      if(token===revision) present(data,false);
    } catch(e) {if(token===revision)report(e);}
  };
  upload.append(el('p','Можно обновить карту, коллекцию и остатки из JSON прежнего сервиса Aniimo. Прямого подключения к аккаунту нет.'),file,action('Выбрать снимок',()=>file.click()));
  page.append(screen,upload,preview);
  root.replaceChildren(page);
  renderRecognition(screen,{onResult:result=>{
    revision++;
    try {present(result,true);return true;}
    catch(e){report(e);return false;}
  }});
}
