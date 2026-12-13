import {getBasePlan} from './base.js';
import {limits} from './crew.js';
import {getOwnedAniimo} from './roster.js';

const storageKey = 'aniimo.companion.optimizer-steps.v1';
const sections = {move:'Перестройка', recipe:'Рецепты', crew:'Состав'};
let activeDialog;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action) {
  const node = element('button', text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function samePosition(a, b) {
  return a.x === b.x && a.z === b.z && a.rotation === b.rotation;
}

function rectangle(item, level) {
  const [w,h] = item.rotation % 180 === 0 ? [level.w,level.h] : [level.h,level.w];
  return {left:item.x-w/2, right:item.x+w/2, top:item.z-h/2, bottom:item.z+h/2};
}

function intersects(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function withinMap(rect) {
  return rect.left >= -40 && rect.right <= 40 && rect.top >= -30 && rect.bottom <= 30;
}

function gridPosition(item) {
  return Number.isInteger(item.x * 4) && Number.isInteger(item.z * 4) && [0,90,180,270].includes(item.rotation);
}

function coordinates(item) {
  return 'X ' + item.x + ' · Z ' + item.z + ' · ' + item.rotation + '°';
}

function selectFields(plan) {
  if (!plan || !Number.isInteger(plan.rv) || plan.rv < 1 || plan.rv > limits.length ||
      !Array.isArray(plan.items) || !Array.isArray(plan.workers)) throw new Error('В плане отсутствуют постройки, RV или состав.');
  const items = plan.items.map(item => {
    if (!item || typeof item.instanceId !== 'string' || !item.instanceId || typeof item.buildingId !== 'string' ||
        !Number.isInteger(item.level) || !Number.isFinite(item.x) || !Number.isFinite(item.z) ||
        ![0,90,180,270].includes(item.rotation) ||
        (item.recipeId != null && typeof item.recipeId !== 'string')) throw new Error('Проверь данные построек в плане.');
    const {instanceId,buildingId,level,x,z,rotation,recipeId} = item;
    return {instanceId,buildingId,level,x,z,rotation,recipeId:recipeId || ''};
  });
  const workers = [...plan.workers];
  if (new Set(items.map(item => item.instanceId)).size !== items.length) throw new Error('В плане повторяются ID построек.');
  if (workers.some(id => typeof id !== 'string' || !id) || new Set(workers).size !== workers.length ||
      workers.length > limits[plan.rv-1]) throw new Error('Проверь состав и лимит работников на этом RV.');
  return {rv:plan.rv, items, workers};
}

function temporaryPosition(item, level, obstacles) {
  for (const rotation of [item.rotation, (item.rotation + 90) % 360]) {
    const rect = rectangle({x:0,z:0,rotation}, level);
    const dx = rect.right, dz = rect.bottom;
    const minX = Math.ceil((-40 + dx)*4)/4, maxX = Math.floor((40 - dx)*4)/4;
    const minZ = Math.ceil((-30 + dz)*4)/4, maxZ = Math.floor((30 - dz)*4)/4;
    const xs = new Set([minX, maxX, item.x]), zs = new Set([minZ, maxZ, item.z]);
    for (const box of obstacles) {
      xs.add(Math.floor((box.left-dx)*4)/4);
      xs.add(Math.ceil((box.right+dx)*4)/4);
      zs.add(Math.floor((box.top-dz)*4)/4);
      zs.add(Math.ceil((box.bottom+dz)*4)/4);
    }
    const nearest = (values, start, low, high) =>
      [...values].filter(n => n >= low && n <= high && Number.isInteger(n*4))
        .sort((a,b) => Math.abs(a-start)-Math.abs(b-start));
    const cols = nearest(xs,item.x,minX,maxX), rows = nearest(zs,item.z,minZ,maxZ);
    for (const x of cols) {
      for (const z of rows) {
        const candidate = {...item,x,z,rotation};
        const footprint = rectangle(candidate,level);
        if (!obstacles.some(box => intersects(box,footprint))) return candidate;
      }
    }
  }
  return null;
}

function buildMoves(pairs, steps) {
  const pending = new Map(pairs.filter(({old,next}) => !samePosition(old,next))
    .map(pair => [pair.old.instanceId,pair]));
  if (!pending.size) return;
  const current = new Map(pairs.map(({old,level}) => [old.instanceId, rectangle(old,level)]));
  const targets = new Map(pairs.map(({next,level}) => [next.instanceId, rectangle(next,level)]));
  for (const [id,{next,title}] of pending) {
    const source = current.get(id);
    if (!withinMap(source) || [...current].some(([other,rect]) => other !== id && intersects(source,rect))) {
      throw new Error('В исходном плане место занято или выходит за границы у «' + title + '».');
    }
    const target = targets.get(id);
    if (!gridPosition(next) || !withinMap(target)) {
      throw new Error('Целевая позиция недоступна для «' + title + '».');
    }
    if ([...targets].some(([other,rect]) => other !== id && intersects(target,rect))) {
      throw new Error('Пересечение в целевом плане у «' + title + '».');
    }
  }

  const parked = new Set();
  while (pending.size) {
    const ready = [...pending].find(([id]) =>
      ![...current].some(([other,rect]) => other !== id && intersects(targets.get(id),rect)));
    if (ready) {
      const [id,{old,next,title}] = ready;
      steps.push({kind:'move', id, title,
        action:samePosition({...old,rotation:next.rotation},next) ? 'Повернуть' : 'Переместить',
        from:coordinates(old), to:coordinates(next)});
      current.set(id,targets.get(id));
      pending.delete(id);
      continue;
    }

    const obstacles = [...current.values(),...targets.values()];
    let found = false;
    for (const [id,pair] of pending) {
      if (parked.has(id) || ![...pending.keys()].some(other => other !== id &&
          intersects(current.get(id),targets.get(other)))) continue;
      const place = temporaryPosition(pair.old,pair.level,obstacles);
      if (!place) continue;
      steps.push({kind:'move', id, title:pair.title, action:'Временно переместить',
        from:coordinates(pair.old), to:coordinates(place)});
      current.set(id,rectangle(place,pair.level));
      pending.set(id,{...pair,old:place});
      parked.add(id);
      found = true;
      break;
    }
    if (!found) throw new Error('Целевые места заняты, а свободное временное место не найдено. Измени расстановку и собери инструкцию заново.');
  }
}

function buildSteps(before, after, catalog) {
  if (before.rv !== after.rv || before.items.length !== after.items.length) {
    throw new Error('Для этой инструкции нужны планы одного RV с теми же постройками.');
  }
  const buildings = new Map(catalog.buildings.map(building => [building.id,building]));
  const previous = new Map(before.items.map(item => [item.instanceId,item]));
  const pairs = after.items.map(next => {
    const old = previous.get(next.instanceId);
    if (!old || old.buildingId !== next.buildingId || old.level !== next.level) {
      throw new Error('В планах различаются постройки или их уровни.');
    }
    const building = buildings.get(next.buildingId);
    const level = building?.levels.find(entry => entry.level === next.level && entry.rv <= after.rv);
    if (!level) throw new Error('В справочнике нет подходящего уровня постройки №' + next.instanceId + '.');
    const title = building.name + ' · №' + next.instanceId.slice(-6);
    return {old,next,level,title};
  });
  const steps = [];
  buildMoves(pairs,steps);

  const recipeName = id => id ? catalog.recipes[id]?.name || 'Рецепт №' + id : 'Без рецепта';
  for (const {old,next,level,title} of pairs) {
    if (old.recipeId === next.recipeId) continue;
    if (next.recipeId && (!level.recipes.includes(next.recipeId) || !Object.hasOwn(catalog.recipes,next.recipeId))) {
      throw new Error('Новый рецепт недоступен для «' + title + '».');
    }
    steps.push({kind:'recipe',id:next.instanceId,title,action:'Сменить рецепт', location:coordinates(next),
      from:recipeName(old.recipeId),to:recipeName(next.recipeId), oldRecipe:old.recipeId,newRecipe:next.recipeId});
  }

  const teamBefore = new Set(before.workers), teamAfter = new Set(after.workers);
  for (const id of teamBefore) if (!teamAfter.has(id)) steps.push({kind:'crew',id,action:'Убрать из состава'});
  for (const id of teamAfter) if (!teamBefore.has(id)) steps.push({kind:'crew',id,action:'Добавить в состав'});
  return steps;
}

function stepKeys(steps) {
  return steps.map(({kind,id,action,from,to,oldRecipe,newRecipe}) =>
    JSON.stringify([kind,id,action,kind === 'move' ? from : oldRecipe,kind === 'move' ? to : newRecipe]));
}

function readSaved(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (data.version === 1 && typeof data.id === 'string' && Array.isArray(data.keys) &&
        Number.isSafeInteger(data.done) && data.done >= 0 && data.done <= data.keys.length) {
      return {...data,before:selectFields(data.before),after:selectFields(data.after)};
    }
  } catch {}
  throw new Error('Сохранённую инструкцию прочитать не удалось.');
}

function ensureStyle() {
  if (document.querySelector('link[data-steps-style]')) return;
  const style = element('link');
  style.rel = 'stylesheet';
  style.href = new URL('./steps.css', import.meta.url);
  style.dataset.stepsStyle = '';
  document.head.append(style);
}

function drawStep(step,index,done,workers) {
  const checked = index < done;
  const current = index === done;
  const item = element('li', '', 'steps-item');
  item.dataset.state = checked ? 'done' : current ? 'current' : 'pending';
  const label = element('label', '', 'steps-check');
  const input = element('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.disabled = !current;
  input.dataset.stepIndex = index;
  const worker = workers.get(step.id);
  const title = step.kind !== 'crew' ? step.title : (worker ? worker + ' · №' : 'Анимо №') + step.id.slice(-6);
  const description = element('span', '', 'steps-description');
  description.append(element('strong',step.action + ' · ' + title));
  if (step.location) description.append(element('span',step.location));
  if (step.from) description.append(element('span',step.from + ' → ' + step.to));
  label.append(input,description);
  item.append(label);
  if (current) item.setAttribute('aria-current','step');
  return item;
}

export async function openSteps(before, after) {
  const create = before !== undefined || after !== undefined;
  if (activeDialog?.open) {
    if (!create) {
      activeDialog.querySelector('button').focus();
      return activeDialog;
    }
    activeDialog.close();
  }
  ensureStyle();
  const dialog = element('dialog', '', 'steps-dialog');
  activeDialog = dialog;
  const title = element('h2','Пошаговая инструкция');
  title.id = 'steps-title';
  dialog.setAttribute('aria-labelledby',title.id);
  const close = button('Закрыть',() => dialog.close());
  const header = element('header', '', 'steps-header');
  const body = element('div', '', 'steps-body');
  const status = element('p','Загружаем справочник…','steps-status');
  status.setAttribute('role','status');
  header.append(title,close);
  body.append(status);
  dialog.append(header,body);
  const onStorage = event => {
    if (event.key === storageKey || event.key === null || ['aniimo.companion.base.v1','aniimo.companion.collection.v1'].includes(event.key)) checkSaved?.();
  };
  let checkSaved;
  const onNavigate = () => dialog.close();
  dialog.addEventListener('close',() => {
    window.removeEventListener('storage',onStorage);
    window.removeEventListener('hashchange',onNavigate);
    if (activeDialog === dialog) activeDialog = undefined;
    dialog.remove();
  },{once:true});
  document.body.append(dialog);
  dialog.showModal();
  window.addEventListener('hashchange',onNavigate,{once:true});

  try {
    let raw = null, storageAvailable = true;
    try { raw = localStorage.getItem(storageKey); }
    catch { storageAvailable = false; }
    if (!create && !storageAvailable) throw new Error('Браузер заблокировал доступ к сохранённой инструкции.');
    const saved = create ? null : readSaved(raw);
    if (!create && !saved) throw new Error('Сохранённой инструкции пока нет.');
    const snapshotBefore = create ? selectFields(before) : saved.before;
    const snapshotAfter = create ? selectFields(after) : saved.after;
    const catalog = await fetch(new URL('./buildings.json',import.meta.url)).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).catch(() => { throw new Error('Справочник построек недоступен. Закрой окно и попробуй снова.'); });
    if (!dialog.open) return dialog;
    const matchesDraft = () => JSON.stringify(selectFields(getBasePlan())) === JSON.stringify(snapshotAfter);
    if (!matchesDraft()) throw new Error('План или состав изменился. Рассчитай новую инструкцию через «Оптимизировать базу».');
    const steps = buildSteps(snapshotBefore,snapshotAfter,catalog);
    if (!steps.length) throw new Error('В планах нет изменений для инструкции.');
    const keys = stepKeys(steps);
    if (saved && JSON.stringify(saved.keys) !== JSON.stringify(keys)) {
      throw new Error('Порядок сохранённых шагов изменился. Сохрани новую инструкцию из оптимизатора.');
    }
    let data = saved || {version:1,id:crypto.randomUUID(),before:snapshotBefore,after:snapshotAfter,keys,done:0};
    const workers = new Map(getOwnedAniimo().map(worker => [worker.id,worker.name]));
    const bar = element('progress');
    bar.max = steps.length;
    bar.setAttribute('aria-label','Выполненные шаги');
    const progress = element('div', '', 'steps-progress');
    progress.append(status,bar);
    const list = element('div', '', 'steps-list');
    const undo = button('Отменить последнюю отметку',() => update(data.done-1));
    const description = element('p','Отмечай шаг после выполнения. Следующий откроется по порядку.','steps-intro');
    const warning = element('p','','steps-warning');
    warning.setAttribute('role','alert');
    body.replaceChildren(progress,description,warning,list,undo);
    let stale = false, saveFailed = !storageAvailable;

    checkSaved = () => {
      if (!storageAvailable || stale) return !stale;
      try { stale = localStorage.getItem(storageKey) !== raw || !matchesDraft(); }
      catch { storageAvailable = false; saveFailed = true; }
      if (stale) draw();
      return !stale;
    };

    function store(next) {
      if (!checkSaved()) return false;
      if (storageAvailable) {
        try {
          const value = JSON.stringify(next);
          localStorage.setItem(storageKey,value);
          raw = value;
          saveFailed = false;
        } catch { saveFailed = true; }
      }
      return true;
    }

    function draw() {
      bar.value = data.done;
      const allDone = data.done === steps.length;
      status.textContent = (allDone ? 'Инструкция выполнена · ' : 'Выполнено ') + data.done + ' из ' + steps.length;
      warning.textContent = stale ? 'План или инструкция изменились. Закрой окно и проверь текущий план.' :
        saveFailed ? 'Не удалось сохранить отметки. Перезагрузка может сбросить прогресс.' : '';
      warning.hidden = !warning.textContent;
      undo.disabled = !data.done || stale;
      list.replaceChildren();
      for (const [kind,label] of Object.entries(sections)) {
        const group = steps.map((step,index) => ({step,index})).filter(({step}) => step.kind === kind);
        if (!group.length) continue;
        const section = element('section', '', 'steps-group');
        const ordered = element('ol');
        ordered.start = group[0].index + 1;
        for (const {step,index} of group) {
          const item = drawStep(step,index,data.done,workers);
          const input = item.querySelector('input');
          if (stale) input.disabled = true;
          input.addEventListener('change',() => {
            if (input.checked && index === data.done) update(data.done+1);
            else input.checked = index < data.done;
          });
          ordered.append(item);
        }
        section.append(element('h3',label),ordered);
        list.append(section);
      }
    }

    function update(done) {
      if (done < 0 || done > steps.length || Math.abs(done-data.done) !== 1) return;
      const next = {...data,done};
      if (!store(next)) return;
      data = next;
      draw();
      (list.querySelector('input:not(:disabled)') || close).focus();
    }

    if (create) store(data);
    else checkSaved();
    draw();
    window.addEventListener('storage',onStorage);
  } catch (error) {
    if (dialog.open) status.textContent = error instanceof Error ? error.message : 'Не удалось собрать инструкцию.';
  }
  return dialog;
}
