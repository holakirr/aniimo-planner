import {videoCollection} from './video-import.js';
import {protectedView} from './auto-reserve.js';
import {getJobs} from './staffing.js';
import {batchCards} from './batch-cards.js';
import {cardReader,previewLook} from './card-reader.js';
import {renderPersonalAdvice} from './pet-advice.js';
import {canWorkAtBase, carrying, hasWorkTalent, isBattleReserve, talentEffects, workRank, workTalentContexts} from './roster-recommendations.js';
import {readCollection,mergeCollection} from './collection-import.js';
const collectionKey = 'aniimo.companion.collection.v1';
const comparisonKey = 'aniimo.companion.comparison.v1';
const individualStats = ["ОЗ", "АТК", "Ф. ЗАЩ", "ВОССТ", "М. ЗАЩ", "СОКР"];
const dataURL = new URL('./pets.json', import.meta.url);

function loadList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function records() {
  const pets=loadList(collectionKey).filter(item => item && typeof item.id === 'string'
    && typeof item.formId === 'string' && typeof item.name === 'string');
  let plan;
  try{plan=JSON.parse(localStorage.getItem('aniimo.companion.base.v1'));}catch{}
  return protectedView(pets,Array.isArray(plan?.workers)?plan:{workers:[]});
}

export function getOwnedAniimo() {
  return records().map(item => ({
    id: item.id, name: item.name, skills: item.skills || '', reserved: isBattleReserve(item),
    talents:item.talents, individual:item.individual, location:item.location, protectionUnknown:item.protectionUnknown,
    unavailable:item.unavailable, formId: item.formId, level: item.level, work: { ...item.work },
  }));
}

export function getBaseCandidates() {
  return getOwnedAniimo().filter(canWorkAtBase);
}

const h = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

function btn(label, onClick, className) {
  const node = h('button', label, className);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function field(label, control) {
  const node = h('label', undefined, 'roster-field');
  node.append(h('span', label), control);
  return node;
}

function dropdown(values, selected, onChange) {
  const node = h('select');
  for (const [value, label] of values) node.add(new Option(label, value));
  node.value = selected;
  node.addEventListener('change', () => onChange(node.value));
  return node;
}

function portrait(form,owned) {
  if(owned?.look?.image?.startsWith?.('data:image/jpeg;base64,'))return previewLook(owned.look);
  if (!form.image) return h('span', form.name[0], 'pet-initial');
  const img = h('img');
  img.src = new URL(form.image, dataURL).href;
  img.alt = '';
  img.loading = 'lazy';
  img.width = 100;
  img.height = 100;
  return img;
}

let catalogPromise;
function catalog() {
  if (!catalogPromise) {
    catalogPromise = fetch(dataURL).then(response => {
      if (!response.ok) throw new Error('catalog');
      return response.json();
    }).catch(error => {
      catalogPromise = null;
      throw error;
    });
  }
  return catalogPromise;
}

export async function getCatalogCandidates() {
  const forms = await catalog();
  return forms.map(form => ({
    id: form.id, name: form.name, variant: form.form, work: form.jobs,
  }));
}

const loadBranches=()=>fetch(new URL('./evolution.json',import.meta.url)).then(r=>r.ok?r.json():null).catch(()=>null);

export async function renderPlanPicks(panel,plan,jobs){
  const [forms,branches]=await Promise.all([catalog(),loadBranches()]);
  renderPersonalAdvice(panel,records(),new Map(forms.map(form=>[form.id,form])),plan,jobs,branches);
}

function ensureRosterStyle(){
  if (!document.querySelector('link[data-roster-style]')) {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('./roster.css', import.meta.url).href;
    stylesheet.dataset.rosterStyle = '';
    document.head.append(stylesheet);
  }
}

export async function renderSuggestedTeam(host,plan,onTeam){
  ensureRosterStyle();
  const [{renderBattleTeam},forms]=await Promise.all([import('./battle-team.js'),catalog()]);
  renderBattleTeam(host,records(),new Map(forms.map(form=>[form.id,form])),plan,undefined,onTeam);
}

export async function renderRoster(root) {
  ensureRosterStyle();
  const mounted = h('section', undefined, 'roster');
  root.replaceChildren(mounted);
  mounted.setAttribute('aria-label', 'Анимо');
  const evolutionData=loadBranches();
  let forms, getBasePlan, jobsData;
  try {
    [forms, {getBasePlan}, jobsData] = await Promise.all([catalog(), import('./base.js'),getJobs().catch(()=>null)]);
  } catch {
    mounted.append(h('p', 'Не удалось загрузить каталог.'), btn('Повторить', () => renderRoster(root)));
    return;
  }
  const branches=await evolutionData;
  if (!mounted.isConnected || !root.contains(mounted)) return;
  const byId = new Map(forms.map(form => [form.id, form]));
  const elements = [...new Set(forms.flatMap(form => form.elements))].sort();
  const jobs = [...new Set(forms.flatMap(form => Object.keys(form.jobs)))].sort();
  const journal=new Set(loadList('aniimo.companion.journal.v1'));
  let tab = location.hash==='#roster?battle=1' ? 'Боевой отряд' : location.hash==='#roster?evolution=1' ? 'Эволюция' : journal.size && location.hash==='#roster?journal=1' ? 'Журнал' : records().length?'Коллекция':'Каталог', query = '', element = '', job = '', reserveFilter = '', visible = 30;
  const params=new URLSearchParams(location.hash.split('?')[1]||'');
  let advice=null;
  if(['develop','evolve','review','fighter'].includes(params.get('advice')) && params.get('id')){
    tab='Отбор';
    advice={mode:params.get('advice'),id:params.get('id')};
  }
  let selectedPetId;
  let compare = loadList(comparisonKey).filter(key => typeof key === 'string').slice(0, 3);

  const tabs = h('div', undefined, 'toolbar roster-tabs');
  const filters = h('div', undefined, 'toolbar roster-filters');
  const results = h('div', undefined, 'roster-results');
  const status = h('div', '', 'roster-status');
  status.setAttribute('role', 'status');
  const notice=h('p','Для старых карточек не хватает данных. Заново импортируй снимок базы перед изменением коллекции, чтобы проверить защиту и сохранить действующие назначения.','panel');
  const suggestions=h('div',undefined,'personal-picks');
  mounted.append(tabs, notice, suggestions, filters, status, results);

  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      status.textContent = 'Браузер не смог сохранить изменение. Проверь доступное место и настройки хранения.';
      return false;
    }
  }

  async function changeCollection(change) {
    // All tabs must perform the read, merge and write under the same origin lock.
    if (!navigator.locks) {
      status.textContent = 'Для сохранения из нескольких вкладок открой сервис по HTTPS или на localhost.';
      return false;
    }
    const saved = await navigator.locks.request(collectionKey, () => {
      const current = records();
      const next = change(current);
      return Boolean(next && save(collectionKey, next));
    });
    if (saved) window.dispatchEvent(new CustomEvent('aniimo:collection-change'));
    return saved;
  }

  const input=h('input');
  input.type='file';input.accept='.json,application/json';input.hidden=true;
  input.setAttribute('aria-label','Снимок коллекции');
  mounted.append(input);
  const files=document.querySelector('#file-actions');
  if(files && root.isConnected)files.append(btn('Загрузить только коллекцию',()=>input.click()));
  input.onchange=async()=>{
    const file=input.files[0];
    if(!file) return;
    try {
      if(file.size>32*1024*1024) throw Error();
      const incoming=readCollection(JSON.parse(await file.text()));
      if(!confirm('Загрузить '+incoming.length+' анимо? Совпадающие карточки обновятся из снимка. Метки «Для боя» сохранятся. Если в снимке нет ранее загруженных анимо, они останутся в коллекции вне подбора и состава базы.')) return;
      if(await changeCollection(current=>mergeCollection(current,incoming))) {
        changeTab('Коллекция');
        status.textContent='Загружено '+incoming.length+' · Для боя '+records().filter(isBattleReserve).length+' · Для базы '+getBaseCandidates().length;
      }
    } catch {status.textContent='Выбери JSON-снимок базы с коллекцией или файл коллекции до 32 МБ. Проверь данные и повторяющиеся ID.';}
    finally {input.value='';}
  };

  function changeTab(next, petId) {
    advice=null;
    selectedPetId=petId;
    tab = next; visible = 30; query = ''; element = ''; job = ''; reserveFilter = '';
    status.textContent = '';
    draw();
  }

  function comparisonButton(key) {
    const selected = compare.includes(key);
    const button = btn(selected ? 'Убрать из сравнения' : 'Сравнить', () => {
      if (!selected && compare.length >= 3) {
        status.textContent = 'В сравнении уже три анимо. Убери одного, чтобы добавить другого.';
        return;
      }
      const next = selected ? compare.filter(x => x !== key) : [...compare, key];
      if (!save(comparisonKey, next)) return;
      compare = next;
      status.textContent = selected ? 'Убрано из сравнения.' : 'Добавлено в сравнение.';
      draw();
    });
    button.setAttribute('aria-pressed', String(selected));
    return button;
  }

  function assignment(id) {
    const plan = getBasePlan();
    if (!plan.workers.includes(id)) return null;
    return Object.keys(plan.pins || {}).filter(key => plan.pins[key] === id).sort();
  }

  function assignmentWarning(pins) {
    if (!pins) return '';
    return pins.length
      ? ' Анимо покинет состав базы и потеряет закрепление за постройкой в этом плане.'
      : ' Анимо покинет состав базы в этом плане.';
  }

  function assignmentUnchanged(id, pins) {
    if (JSON.stringify(assignment(id)) === JSON.stringify(pins)) return true;
    status.textContent = 'Назначение на базе изменилось. Проверь состав базы и повтори действие.';
    return false;
  }

  function edit(form, existing) {
    const dialog = h('dialog', undefined, 'roster-dialog');
    const formEl = h('form');
    const title = h('h2', existing ? 'Карточка анимо' : 'Добавить в коллекцию');
    const name = h('input');
    name.value = existing?.name ?? form.name;
    name.required = true; name.maxLength = 60;
    const level = h('input');
    level.type = 'number'; level.min = '1'; level.step = '1'; level.placeholder = 'Не указан';
    level.value = existing?.level || '';
    const reserve = h('input');
    reserve.type = 'checkbox'; reserve.disabled = Boolean(existing?.location==='team' || existing?.battleTeam || existing?.battleProtected || existing?.battleReserved);
    reserve.checked = Boolean(existing && isBattleReserve(existing));
    const mark = h('label', undefined, 'reserve-check');
    mark.append(reserve, document.createTextNode(existing?.autoProtected?' Для боя · автоподбор':existing?.temporaryReserve?' Для боя · временно':' Для боя'));
    const details = h('details', undefined, 'pet-individual-details');
    const rarity=h('input');
    rarity.maxLength=50;
    rarity.value=existing?.rarityLabel||'';
    const talents = h('input');
    talents.maxLength = 200;
    talents.value = existing?.talents || '';
    const personality = h('input');
    personality.maxLength = 60;
    personality.value = existing?.personality || '';
    details.append(h('summary', 'Таланты и индивидуальные параметры'), field('Редкость',rarity), field('Характер', personality), field('Таланты', talents));
    let look=existing?.look;
    const appearance=h('div');
    function setLook(value){
      look=value;
      appearance.replaceChildren();
      if(look)appearance.append(previewLook(look),h('p',look.label),btn('Вернуть стандартный портрет',()=>setLook(undefined)));
    }
    setLook(look);
    details.append(appearance);
    const individual = individualStats.map((label, index) => {
      const input = h('input');
      input.type = 'number';
      input.min = '0';
      input.step = '1';
      input.placeholder = 'Не указан';
      input.value = existing?.individual?.[index] ?? '';
      details.append(field(label + ' · инд. уровень', input));
      return input;
    });
    const actions = h('div', undefined, 'toolbar');
    const submit = h('button', 'Сохранить');
    submit.type = 'submit';
    actions.append(submit, btn('Отмена', () => dialog.close()));
    const skills = Object.entries(form.jobs).map(([skill,rank]) => skill+' '+rank).join(', ');
    formEl.append(title, h('p', form.name+' · '+form.form), field('Имя в коллекции', name),
      field('Уровень', level), details, mark, h('p', 'Анимо с меткой «Для боя» исключаются из подбора на базу.', 'muted'), actions);
    details.before(cardReader(dialog,form,forms,{level,individual,labels:individualStats,talents,rarity,details,setLook}));
    if (existing) title.after(h('p', [existing.boxOrigin,'№'+existing.id].filter(Boolean).join(' · '), 'muted'));
    function formValues() {
      return {
        name: name.value.trim(), level: level.value === '' ? null : Number(level.value),
        look,reserved: reserve.checked, rarityLabel:rarity.value.trim(), talents: talents.value.trim(), personality: personality.value.trim(),
        individual: individual.map(input => input.value === '' ? null : Number(input.value)),
      };
    }
    const initial = formValues();
    formEl.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      if (!name.value.trim()) {name.setCustomValidity('Введи имя.');name.reportValidity();return;}
      const edited = formValues();
      const reserving = existing && edited.reserved && !initial.reserved;
      const pins = reserving && assignment(existing.id);
      if (pins && !window.confirm('Отметить «' + existing.name + '» (№' + existing.id + ') для боя?' + assignmentWarning(pins))) return;
      submit.disabled = true;
      const saved = await changeCollection(current => {
        if (!existing) {
          return [...current, {id:crypto.randomUUID(), formId:form.id, skills, work:form.jobs, ...edited}];
        }
        const index = current.findIndex(item => item.id === existing.id);
        if (index < 0) {
          status.textContent = 'Запись уже удалена из коллекции.';
          return null;
        }
        const latest = current[index];
        if (latest.formId !== existing.formId) {
          status.textContent = 'Форма анимо изменилась в другой вкладке. Открой карточку заново.';
          return null;
        }
        if (reserving && !assignmentUnchanged(existing.id, pins)) return null;
        const merged = {...latest};
        const fields = ['name', 'level', 'reserved', 'talents', 'personality', 'rarityLabel','look'];
        for (const key of fields) {
          if (initial[key] === edited[key]) continue;
          if (key==='look' ? JSON.stringify(latest.look)!==JSON.stringify(existing.look) : latest[key] !== existing[key] && latest[key] !== edited[key]) {
            status.textContent = 'То же поле изменено в другой вкладке. Открой карточку заново, чтобы сверить значения.';
            return null;
          }
          merged[key] = edited[key];
          if(key==='reserved'){
            merged.temporaryReserve=false;
            merged.manualBase=!edited.reserved;
          }
          if (key==='talents' || key==='personality') merged.talentsComplete=false;
          if (key==='talents') merged.talentDetails=[];
          if (key==='personality') merged.natureId=null;
        }
        const values = [...(latest.individual || [])];
        for (let i = 0; i < individualStats.length; i++) {
          if (initial.individual[i] === edited.individual[i]) continue;
          if (latest.individual?.[i] !== existing.individual?.[i]
              && latest.individual?.[i] !== edited.individual[i]) {
            status.textContent = 'Этот параметр изменён в другой вкладке. Открой карточку заново, чтобы сверить значения.';
            return null;
          }
          values[i] = edited.individual[i];
          merged.individualComplete=false;
        }
        merged.individual = values;
        current[index] = merged;
        return current;
      });
      dialog.close();
      if (saved) status.textContent = 'Карточка сохранена в коллекции.';
      draw();
    };
    name.oninput = () => name.setCustomValidity('');
    dialog.append(formEl); mounted.append(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
  }

  function card(form, owned) {
    const node = h('article', undefined, 'card pet-card');
    const art = h('div', undefined, 'pet-art'); art.append(portrait(form,owned));
    const content = h('div', undefined, 'pet-copy');
    content.append(h('h3', owned?.name || form.name), h('p', [owned ? form.name : form.en, form.form].join(' · '), 'muted'));
    if (owned) content.append(h('p', [owned.level ? 'Ур. '+owned.level : '', isBattleReserve(owned) ? 'Для боя' : owned.unavailable ? 'Недоступен для базы' : 'Для базы'].filter(Boolean).join(' · ')));
    if(owned?.look)content.append(h('p',owned.look.label));
    if(owned?.rarityLabel)content.append(h('p',owned.rarityLabel));
    if (owned) content.append(h('p', [owned.boxOrigin,'№'+owned.id].filter(Boolean).join(' · '), 'muted'));
    if (owned?.missingFromSnapshot) content.append(h('p','Нет в последнем снимке','muted'));
    const work = owned ? owned.work ?? {} : form.jobs;
    const facts = h('div', undefined, 'pet-facts');
    if (form.elements.length) facts.append(h('p', form.elements.join(' · '), 'pet-elements'));
    facts.append(h('p', Object.entries(work).map(([k,v])=>k+' '+v).join(' · ') || 'Нет данных о работах', 'muted'));
    if (owned) {
      const effects = talentEffects(owned);
      if (effects.length) facts.append(h('p', effects.join(' / '), 'muted'));
    }
    const actions = h('div', undefined, 'pet-actions');
    actions.append(btn(owned ? 'Изменить' : 'Добавить', () => edit(form, owned)), comparisonButton(owned ? 'p:'+owned.id : 'f:'+form.id));
    const evolves=branches?.paths[branches.forms[form.id]||form.id]?.length;
    if(evolves && !owned?.missingFromSnapshot)actions.append(btn('Эволюция',()=>{
      changeTab('Эволюция',owned?owned.id:{formId:form.id});
      mounted.scrollIntoView({block:'start'});
    },'pet-evolve'));
    if (owned) actions.append(btn('Удалить', async () => {
      const pins = assignment(owned.id);
      if (!window.confirm('Удалить '+owned.name+' (№'+owned.id+') из локальной коллекции?' + assignmentWarning(pins))) return;
      await changeCollection(current => {
        const latest = current.find(item => item.id === owned.id);
        if (latest && JSON.stringify(latest) !== JSON.stringify(owned)) {
          status.textContent = 'Карточка изменилась в другой вкладке. Проверь её перед удалением.';
          return null;
        }
        if (!assignmentUnchanged(owned.id, pins)) return null;
        return current.filter(item => item.id !== owned.id);
      });
      draw();
    }));
    node.dataset.element=form.elements[0]||'';
    node.append(art, content, facts, actions);
    return node;
  }

  function comparison(target=results, keys=compare) {
    const current = records();
    const entries = keys.map(key => {
      const owned = key.startsWith('p:') ? current.find(x => x.id === key.slice(2)) : null;
      const form = byId.get(owned?.formId ?? (key.startsWith('f:') ? key.slice(2) : ''));
      return form && {key, form, owned};
    }).filter(Boolean);
    if (!entries.length) {
      results.append(h('p','Выбери до трёх анимо кнопкой «Сравнить» в каталоге или коллекции.'),btn('Открыть каталог',()=>changeTab('Каталог'))); return;
    }
    const wrap = h('div', undefined, 'roster-table-wrap');
    const table = h('table', undefined, 'roster-table');
    const headings = table.createTHead().insertRow(); headings.append(h('th','Параметр'));
    for (const {key, form, owned} of entries) {
      const th = h('th'); th.append(portrait(form,owned),h('strong',owned?.name ?? form.name),h('small',form.form));
      if(target===results)th.append(comparisonButton(key));
      headings.append(th);
    }
    const body = table.createTBody();
    function line(label, producer) {
      const tr = body.insertRow(); tr.append(h('th',label));
      for (const entry of entries) tr.append(h('td',String(producer(entry) ?? '—')));
    }
    if (entries.some(x => x.owned)) line('Номер в коллекции', x => x.owned ? '№' + x.owned.id : null);
    line('Стихии',x=>x.form.elements.join(', ')||'—');
    line('Уровень в коллекции',x=>x.owned?.level);
    line('На базу', x => !x.owned ? 'Форма из каталога' : isBattleReserve(x.owned)
      ? 'Боевой резерв' : x.owned.unavailable ? 'Недоступен' : 'Доступен');
    if (entries.some(x => x.owned?.personality)) line('Характер', x=>x.owned?.personality || null);
    if(entries.some(x=>x.owned?.look))line('Облик',x=>x.owned?.look?.label||null);
    if(entries.some(x=>x.owned?.rarityLabel))line('Редкость',x=>x.owned?.rarityLabel||null);
    if (entries.some(x => x.owned?.talents)) line('Таланты', x=>x.owned?.talents || null);
    individualStats.forEach((stat, index) => {
      if (entries.some(x=>x.owned?.individual?.[index] != null)) {
        line(stat+' (инд.)', x=>x.owned?.individual?.[index]);
      }
    });
    const effects = entry => entry.owned ? talentEffects(entry.owned).join(' / ') : '';
    if (entries.some(effects)) line('Бонусы к работе', x => effects(x) || null);
    const worker = x => x.owned ?? {work: x.form.jobs};
    const relevantJobs = new Set([carrying, ...entries.flatMap(x => Object.keys(worker(x).work ?? {}))]);
    const ownedCandidates = entries.filter(x => x.owned && canWorkAtBase(x.owned));
    for (const skill of relevantJobs) {
      const pool = ownedCandidates.some(x => workRank(worker(x), skill))
        ? ownedCandidates : entries.filter(x => !x.owned);
      const best = Math.max(0, ...pool.map(x => workRank(worker(x), skill)));
      function skillLine(label, talent) {
        const bonus = x => hasWorkTalent(worker(x), talent);
        const talentBreaksTie = pool.some(x => workRank(worker(x), skill) === best && bonus(x));
        line(label, x => {
          const rank = workRank(worker(x), skill);
          if (!rank) return null;
          const preferred = rank === best && pool.includes(x) && (!talentBreaksTie || bonus(x));
          return rank + (bonus(x) ? ' · ' + talent + ' +20%' : '')
            + (preferred && entries.length > 1 ? ' · Лучший выбор' : '');
        });
      }
      skillLine(skill);
      for (const [building, talent] of workTalentContexts(skill)) {
        if (entries.some(x => hasWorkTalent(worker(x), talent))) skillLine(building, talent);
      }
    }
    const stats = new Set(entries.flatMap(x=>Object.keys(x.form.stats)));
    for (const stat of stats) line(stat+' (баз.)',x=>x.form.stats[stat]);
    wrap.append(table);
    target.append(h('p', target===results ? 'Для каждой работы отмечен самый высокий навык среди доступных анимо. Если своих кандидатов нет, сравниваются формы из каталога. В строке постройки при равном навыке выигрывает подходящий талант.' : 'Сверь номера, таланты и параметры перед выбором.', 'muted roster-comparison-note'), wrap);
  }

  function list() {
    results.replaceChildren();
    if (tab === 'Сравнение') {comparison();return;}
    if(tab==='Журнал')results.append(h('p','Формы, отмеченные как пойманные в GameVault. Добавляй в коллекцию только тех, кто у тебя остался.','muted'));
    const source = tab !== 'Коллекция' ? forms.filter(f=>tab!=='Журнал'||journal.has(f.id)).map(form=>({form})) : records().map(owned=>({owned,form:byId.get(owned.formId)})).filter(x=>x.form);
    const needle = query.trim().toLocaleLowerCase('ru');
    const filtered = source.filter(({form,owned})=>
      (!needle || [owned?.name,owned?.id,owned && '№'+owned.id,form.name,form.en,form.form,form.id].some(value=>String(value??'').toLocaleLowerCase('ru').includes(needle))) &&
      (!element || form.elements.includes(element)) && (!job || workRank(owned ?? {work: form.jobs}, job)) &&
      (!reserveFilter || (reserveFilter==='reserve' ? isBattleReserve(owned) : canWorkAtBase(owned))));
    if (job) filtered.sort((a,b) => workRank(b.owned ?? {work: b.form.jobs}, job)
      - workRank(a.owned ?? {work: a.form.jobs}, job));
    results.append(h('p',job ? 'Работа «'+job+'» · по убыванию навыка · найдено '+filtered.length : 'Найдено '+filtered.length,'muted roster-count'));
    if (!filtered.length) {
      const noEntries = !source.length && tab==='Коллекция';
      results.append(h('p',noEntries?'Добавь первого анимо из каталога.':'По этим условиям анимо не найдены.'));
      if (noEntries) results.append(btn('Открыть каталог',()=>changeTab('Каталог')));
      return;
    }

    const grid = h('div',undefined,'cards pet-grid');
    for (const {form,owned} of filtered.slice(0,visible)) grid.append(card(form,owned));
    results.append(grid);
    if (filtered.length>visible) results.append(btn('Показать ещё',()=>{visible+=30;list();},'pet-more'));
  }

  function recommendations(pets) {
    const host=h('div');
    results.replaceChildren(host);
    const battle=tab==='Боевой отряд', evolution=tab==='Эволюция';
    if (!pets.length && !evolution) {
      host.className='panel';
      host.append(h('h2',battle?'Собери отряд из своих анимо':'Кого оставить и развивать'),
        h('p','Загрузи снимок коллекции с талантами и индивидуальными параметрами или добавь анимо из каталога.'),
        btn('Загрузить снимок',()=>input.click(),'primary'),btn('Открыть каталог',()=>changeTab('Каталог')));
      return;
    }
    const plan=getBasePlan();
    async function reserve(ids) {
      const chosen=new Set(ids);
      const saved=await changeCollection(current=>{
        if (!host.isConnected || !mounted.contains(host) || !chosen.size || JSON.stringify(current)!==JSON.stringify(pets) ||
            JSON.stringify(getBasePlan())!==JSON.stringify(plan)) {
          status.textContent='Данные изменились. Открой подбор заново.';
          return null;
        }
        const selected=current.filter(p=>chosen.has(p.id));
        if (selected.length!==chosen.size || selected.some(p=>plan.workers.includes(p.id)||p.location==='home')) {
          status.textContent='Проверь состав базы. Резерв не изменён.';
          return null;
        }
        return current.map(p=>chosen.has(p.id)?{...p,reserved:true,temporaryReserve:false,manualBase:false}:p);
      });
      if (saved && mounted.contains(host)) {
        for(const pet of pets) if(chosen.has(pet.id)) pet.reserved=true;
        status.textContent='Метка «Для боя» сохранена в браузере. В игре отряд не изменился.';
      }
      return saved;
    }
    host.textContent='Подбираем анимо…';
    const module=evolution?import('./evolution.js'):battle?import('./battle-team.js'):import('./selection.js');
    module.then(async view=>{
      if(!mounted.contains(host))return;
      if(advice && tab==='Отбор'){
        const {petAdvice}=await import('./pet-advice.js');
        const choices=await petAdvice(plan);
        if(!mounted.contains(host))return;
        const matches=choices.some(({href})=>{
          const params=new URLSearchParams(href.split('?')[1]);
          return params.get('advice')===advice.mode && params.get('id')===advice.id;
        });
        if(!matches || JSON.stringify(records())!==JSON.stringify(pets) ||
            JSON.stringify(getBasePlan())!==JSON.stringify(plan)){
          host.replaceChildren(h('p','Эта рекомендация устарела. Проверь актуальный отбор.'),
            btn('Обновить отбор',()=>changeTab('Отбор')));
          return;
        }
      }
      host.replaceChildren();
      if(evolution)return view.renderEvolution(host,pets,byId,plan,selectedPetId);
      if(battle)view.renderBattleTeam(host,pets,byId,plan,reserve);
      else view.renderSelection(host,pets,byId,plan,id=>{
        changeTab('Эволюция',id);
        tabs.querySelector('[aria-pressed=true]')?.focus();
      },(id,other)=>{
        if(JSON.stringify(records())!==JSON.stringify(pets)){
          draw();
          status.textContent='Коллекция изменилась. Проверь рекомендации ещё раз.';
          return;
        }
        const dialog=h('dialog',undefined,'roster-dialog pair-dialog');
        dialog.setAttribute('aria-label','Сравнение двух анимо');
        dialog.append(btn('Закрыть',()=>dialog.close()),h('h2','Сравнение двух анимо'));
        comparison(dialog,['p:'+id,'p:'+other]);
        dialog.onclose=()=>dialog.remove();
        mounted.append(dialog);
        dialog.showModal();
      },advice);
    }).catch(()=>{
      host.replaceChildren(h('p',evolution?'Не удалось загрузить справочник эволюций.':'Не удалось открыть подбор.'),btn('Повторить',draw));
    });
  }

  function draw() {
    for(const pet of records()) {
      if(!byId.has(pet.formId)) byId.set(pet.formId,{id:pet.formId,name:pet.species||pet.name,
        form:pet.variant||'Из снимка',elements:[],jobs:pet.work||{},stats:{}});
    }
    const existing = new Set(records().map(item=>'p:'+item.id));
    compare = compare.filter(key=>existing.has(key) || (key.startsWith('f:') && byId.has(key.slice(2))));
    tabs.replaceChildren();
    const pets=records();
    notice.hidden=!pets.some(p=>typeof p.unavailable==='boolean' && p.location===undefined);
    const sections=['Коллекция','Каталог',...(journal.size?['Журнал']:[])];
    if(compare.length||tab==='Сравнение')sections.push('Сравнение');
    if(tab==='Эволюция'||!branches)sections.push('Эволюция');
    if(pets.length||tab==='Боевой отряд')sections.push('Боевой отряд');
    if(pets.length||tab==='Отбор')sections.push('Отбор');
    for (const item of sections) {
      const count = item==='Журнал' ? journal.size : item==='Коллекция' ? pets.length : item==='Сравнение' ? compare.length : item==='Каталог' ? forms.length : null;
      const button = btn(item==='Отбор'?'Подобрать лучших':count===null?item:item+' · '+count,()=>changeTab(item),item===tab ? 'active':item==='Отбор'?'primary':'');
      button.setAttribute('aria-pressed',String(item===tab)); tabs.append(button);
    }
    if(!pets.length)tabs.append(btn('Загрузить коллекцию',()=>input.click(),'primary'));
    suggestions.replaceChildren();
    suggestions.hidden=tab!=='Коллекция'||!pets.length;
    if(!suggestions.hidden)renderPersonalAdvice(suggestions,pets,byId,getBasePlan(),jobsData,branches);
    if(tab==='Коллекция'||tab==='Каталог'){
      const upload=h('a','Импорт из бокса');
      upload.href='#sync?box=1';
      const movie=h('a','Импорт из видео');
      movie.href='#sync?video=1';
      tabs.append(movie,upload);
      if(tab==='Коллекция' && pets.length) tabs.append(btn('Скриншоты характеристик',()=>{
        batchCards(mounted,records(),byId,individualStats,changeCollection,status,count=>{
          draw();
          status.textContent='Обновлено карточек · '+count;
        });
      }));
    }
    filters.replaceChildren();
    if (tab==='Отбор'||tab==='Эволюция'||tab==='Боевой отряд') return recommendations(pets);
    if (tab!=='Сравнение') {
      const search = h('input');
      search.type='search'; search.value=query; search.placeholder=tab==='Коллекция'?'Имя, форма или номер':'Имя или форма';
      search.oninput=()=>{query=search.value;visible=30;list();};
      const applies = (set, value) => {set(value);visible=30;list();};
      filters.append(field('Поиск',search),field('Стихия',dropdown([['','Все стихии'],...elements.map(v=>[v,v])],element,
        v=>applies(x=>{element=x;},v))),field('Работа',dropdown([['','Любая работа'],...(tab === 'Коллекция' ? [...new Set(records().flatMap(pet => Object.keys(pet.work ?? {})))].sort() : jobs).map(v=>[v,v])],job,v=>applies(x=>{job=x;},v))));
      if (tab==='Коллекция') filters.append(field('Назначение',dropdown([['','Все анимо'],['reserve','Для боя'],['base','Для базы']],reserveFilter,
        v=>applies(x=>{reserveFilter=x;},v))));
    }
    if(filters.children.length>1){
      const extra=h('details',undefined,'more-filters');
      const count=[element,job,reserveFilter].filter(Boolean).length;
      extra.append(h('summary',count?'Фильтры · '+count:'Фильтры'),...Array.from(filters.children).slice(1));
      filters.append(extra);
      extra.addEventListener('change',()=>{
        const n=[element,job,reserveFilter].filter(Boolean).length;
        extra.firstChild.textContent=n?'Фильтры · '+n:'Фильтры';
      });
    }
    list();
  }
  draw();
  if(params.get('video')==='cards'){
    history.replaceState(history.state,'','#roster');
    // A tolerant display filter must never silently discard unreadable rows on save.
    const saveVideo=change=>changeCollection(current=>{
      try{videoCollection(localStorage.getItem(collectionKey));}
      catch{
        status.textContent='Не удалось прочитать всю коллекцию. Данные не перезаписаны.';
        return null;
      }
      return change(current);
    });
    batchCards(mounted,records(),byId,individualStats,saveVideo,status,count=>{
      tab='Коллекция';
      draw();
      status.textContent='Обновлено карточек · '+count;
    },true);
  }
  const requested=params.get('card');
  if(requested){
    const target=records().find(p=>p.id===requested);
    if(target && byId.has(target.formId))edit(byId.get(target.formId),target);
    else status.textContent='Этой карточки больше нет в коллекции.';
    history.replaceState(history.state,'','#roster');
  }
}
