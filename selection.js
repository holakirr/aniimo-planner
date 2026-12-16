import {rolePicks} from './battle-team.js';
import {individualTotal, isBattleReserve, talentEffects} from './roster-recommendations.js';

const stats = ['ОЗ', 'АТК', 'Ф. защита', 'Восстановление', 'М. защита', 'СОКР'];
const modes = [
  ['best', 'Лучшие по формам'], ['fighter', 'По боевым ролям'], ['develop', 'Развитие'], ['evolve', 'Эволюция'],
  ['review', 'Проверить дубли'], ['keep', 'Сохранить'],
];

function signature(p) {
  if (p.talentsComplete !== true || !Number.isInteger(p.natureId) || !p.personality || p.personality === 'Неизвестен'
      || !Array.isArray(p.talentDetails) || !p.talentDetails.length
      || !p.talentDetails.every(t => t?.known === true && Number.isInteger(t.id)
        && Array.isArray(t.values) && t.values.length && t.values.every(Number.isFinite))) return null;
  return JSON.stringify([p.natureId, p.talentDetails.map(t => [t.id, t.values]).sort()]);
}

export function hasSpecialRarity(p) {
  const label=String(p.rarityLabel??'').trim();
  return Boolean(p.rare || (label && !/^(?:common|обычн(?:ая|ый|ое))$/iu.test(label)));
}

function protections(p, form, workers, complete) {
  const reasons = new Set(Array.isArray(p.protectedReasons) ? p.protectedReasons : []);
  if (p.battleTeam || p.location === 'team') reasons.add('Боевой отряд');
  else if (isBattleReserve(p)) reasons.add('Для боя');
  if (workers.has(p.id)) reasons.add('В плане базы');
  if (p.location === 'home') reasons.add('На базе');
  if (p.location === 'camp') reasons.add('В лагере');
  if (p.location === 'explore') reasons.add('В экспедиции');
  if (p.favorite) reasons.add('В избранном');
  if (hasSpecialRarity(p)) reasons.add(p.rare?'Редкая форма':'Проверь редкость');
  if (!form?.kind) reasons.add('Формы нет в справочнике');
  else if (form.kind !== 'basic') reasons.add('Особая форма');
  if (p.enhanced) reasons.add('Усиленные параметры');
  if (!complete) reasons.add('Неполные данные для сравнения');
  if (p.protectionUnknown !== false || !Array.isArray(p.protectedReasons)
      || [p.favorite, p.rare, p.enhanced, p.reserved].some(v => typeof v !== 'boolean'))
    reasons.add('Защита не подтверждена');
  if (!reasons.size && (p.unavailable !== false || p.location !== 'box' || p.baseEligible !== true))
    reasons.add('Доступность не подтверждена');
  return [...reasons];
}

function nextSteps(p, catalog) {
  if (!Array.isArray(p.nextForms)) return [];
  return p.nextForms.flatMap(target => {
    const id = String(target?.templateId ?? '');
    if (!id || id === p.formId) return [];
    const next = catalog.get(id);
    const changes = [];
    if (next?.jobs && p.work) {
      for (const skill of new Set([...Object.keys(p.work), ...Object.keys(next.jobs)])) {
        const before = p.work[skill] ?? 0, after = next.jobs[skill] ?? 0;
        if (before !== after) changes.push(skill + ' ' + before + ' → ' + after);
      }
    }
    return [[next?.name || target.name || id, next?.form, ...changes].filter(Boolean).join(' · ')];
  });
}

function dominates(a, b) {
  return a.key === b.key && a.pet.level >= b.pet.level && a.total > b.total
    && a.pet.individual.every((value, i) => value >= b.pet.individual[i])
    && Object.entries(b.pet.work).every(([skill, level]) => a.pet.work[skill] >= level);
}

export function selectAniimo(pets, catalog, plan, stat = -1) {
  const workers = new Set([...(plan?.workers || []), ...Object.values(plan?.pins || {})]);
  const groups = new Map(), seen = new Set();
  const unique = pets.every(p => p.id && !seen.has(p.id) && seen.add(p.id));
  for (const pet of pets) {
    if (pet.missingFromSnapshot) continue;
    const form = catalog.get(pet.formId);
    const total = Array.isArray(pet.individual) && pet.individual.every(v => Number.isSafeInteger(v) && v >= 0)
      ? individualTotal(pet) : null;
    const key = signature(pet);
    const complete = form?.kind && key && total !== null && pet.individualComplete === true
      && Number.isInteger(pet.level) && pet.level > 0 && pet.work && Object.keys(pet.work).length
      && Object.values(pet.work).every(v => Number.isInteger(v) && v >= 0);
    const reasons = protections(pet, form, workers, complete);
    if (!unique || !Array.isArray(plan?.workers)) reasons.push('Состав базы не проверен');
    if (!groups.has(pet.formId)) groups.set(pet.formId, []);
    groups.get(pet.formId).push({pet, form, total, key, complete, reasons,
      value: total === null ? -1 : stat < 0 ? total : pet.individual[stat]});
  }
  const rows = [];
  for (const group of groups.values()) {
    group.sort((a,b) => b.value - a.value || b.total - a.total || (b.pet.level || 0) - (a.pet.level || 0));
    const leaders = new Set(group.filter(r => r.value === group[0].value && r.total === group[0].total
      && r.pet.level === group[0].pet.level));
    const completeGroup = group.every(r => r.complete);
    const available = group.filter(r => !r.reasons.length);
    for (const row of group) {
      row.count = group.length;
      row.best = leaders.has(row) && row.total !== null;
      row.develop = Boolean(row.best && row.complete);
      if (row.best && !completeGroup && row.complete) row.reasons.push('Часть записей неполная');
      if(row.develop && completeGroup && group.length>1){
        const other=group[0]===row?group[1]:group[0];
        row.runner={pet:other.pet,value:other.value,total:other.total};
      }
      row.next = nextSteps(row.pet, catalog);
      row.evolve = row.develop && row.next.length > 0 && !row.reasons.length;
      if (group.length === 1) row.reasons.push('Единственный экземпляр');
      else if (row.best) row.reasons.push('Лидер по выбранному критерию');
      else if (!completeGroup) row.reasons.push('У части дублей не хватает данных');
      if (!row.reasons.length) {
        row.better = available.find(other => dominates(other, row));
        if (!row.better) row.reasons.push('Нет подходящей замены с такими же талантами и характером');
      }
      row.review = Boolean(row.better);
      row.keep = !row.review;
      rows.push(row);
    }
  }
  const picks=unique?rolePicks(rows.filter(r=>r.complete && !r.review && r.pet.protectionUnknown===false).map(r=>r.pet),catalog,plan):new Map();
  for(const row of rows)row.fighter=picks.get(row.pet.id);
  return rows.sort((a,b) => b.value - a.value || b.total - a.total || a.pet.name.localeCompare(b.pet.name, 'ru'));
}

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function identity(p) {
  return p.name + ' · ур. ' + (p.level ?? '?');
}

function card(row, stat, showEvolution, comparePair) {
  const {pet, form, reasons, better, total} = row;
  const item = element('article', null, 'selection-card');
  const top = element('header');
  if (form?.image) {
    const image = element('img');
    image.src = new URL(form.image, import.meta.url).href;
    image.alt = '';
    image.loading = 'lazy';
    top.append(image);
  }
  const title = element('div');
  title.append(element('h3', form?.name || pet.species || pet.name),
    element('small', (form?.form || pet.variant || 'Форма неизвестна') + ' · в коллекции ' + row.count));
  top.append(title);
  item.append(top, element('strong', identity(pet)));
  if(row.fighter)item.append(element('p',row.fighter,'selection-score'));
  if(row.develop && row.runner){
    const runner=row.runner;
    const gain=row.value-runner.value;
    item.append(element('p','Сравнение с №'+runner.pet.id+' · '+(stat<0?'сумма':stats[stat])+
      ' '+row.value+' против '+runner.value+(gain?' (+'+gain+')':row.total!==runner.total?
      ' · выше сумма параметров':pet.level!==runner.pet.level?' · выше уровень':' · равные показатели по критерию')));
  }
  if (total !== null) {
    item.append(element('p', (stat < 0 ? '' : stats[stat] + ' ' + row.value + ' · ') +
      'Сумма индивидуальных уровней ' + total, 'selection-score'));
  }
  if (better) {
    const gains = stats.flatMap((name, i) => better.pet.individual[i] > pet.individual[i]
      ? [name + ' ' + pet.individual[i] + ' → ' + better.pet.individual[i]] : []);
    item.append(element('p', 'Сохранить ' + identity(better.pet)),
      element('p', 'У дубля №' + pet.id + ' сумма ' + total + '. У замены №' + better.pet.id + ' — ' + better.total + '.', 'muted'),
      element('p', 'Характер и таланты совпадают. У замены выше ' + gains.join(', ') + '. Остальные параметры не ниже.'));
  } else item.append(element('p', reasons.join(' · '), 'muted'));
  if (row.develop) {
    const effects = talentEffects(pet);
    item.append(element('p', row.count === 1 ? 'Развитие без сравнения с дублями.' :
      'Кандидат на развитие по ' + (stat < 0 ? 'сумме параметров.' : 'параметру «' + stats[stat] + '».')));
    if (effects.length) item.append(element('p', effects.join(' · ')));
  }
  if (row.evolve) for (const step of row.next) item.append(element('p', 'Эволюция → ' + step, 'selection-step'));
  if (row.evolve && showEvolution) {
    const calculate = element('button','Рассчитать эволюцию');
    calculate.type = 'button';
    calculate.onclick = () => showEvolution(pet.id);
    item.append(calculate);
  }
  const other=better?.pet||row.runner?.pet;
  if(other && comparePair && other.id!==pet.id){
    const button=element('button','Сравнить с №'+other.id);
    button.type='button';
    button.onclick=()=>comparePair(pet.id,other.id);
    item.append(button);
  }
  const detail = element('details');
  detail.append(element('summary', 'Параметры и таланты'),
    element('p', 'Номер в коллекции · ' + pet.id),
    element('p', stats.map((name,i) => name + ' ' + (pet.individual?.[i] ?? '?')).join(' · ')),
    element('p', 'Характер · ' + (pet.personality || 'неизвестен')),
    element('p', 'Таланты · ' + (pet.talents || 'нет сведений')),
    element('p', 'Работа · ' + (pet.skills || 'нет сведений')));
  item.append(detail);
  return item;
}

export function renderSelection(host, pets, catalog, plan, showEvolution, comparePair, advice) {
  host.classList.add('aniimo-selection');
  const tools = element('div', null, 'selection-tools');
  const query = element('input');
  query.type = 'search';
  query.placeholder = 'Вид, имя, талант или номер';
  query.setAttribute('aria-label', 'Поиск по коллекции');
  const sort = element('select');
  sort.setAttribute('aria-label', 'Критерий отбора');
  sort.add(new Option('Сумма параметров', '-1'));
  stats.forEach((name, i) => sort.add(new Option(name, String(i))));
  const tabs = element('div', null, 'selection-tools');
  const note = element('p', '', 'muted');
  const list = element('div', null, 'selection-grid');
  const more = element('button', 'Показать ещё');
  more.type = 'button';
  tools.append(query, sort);
  host.replaceChildren(tools, tabs, note, list, more);
  let rows, mode = advice?.mode||'best', limit = 18;
  let exact=advice?.id;
  function clearFocus(){
    if(exact){exact=null;query.value='';}
  }
  if(exact)query.value='№'+exact;
  const buttons = modes.map(([key]) => {
    const button = element('button');
    button.type = 'button';
    button.onclick = () => { clearFocus(); mode = key; draw(); };
    tabs.append(button);
    return button;
  });
  function draw(count = 18) {
    limit = count;
    const term = query.value.trim().toLowerCase().replace(/^№/, '');
    const found = rows.filter(({pet, form}) => exact ? pet.id===exact : [pet.name, pet.id, pet.talents, form?.name, form?.en, form?.form]
      .join(' ').toLowerCase().includes(term));
    modes.forEach(([key, label], i) => {
      buttons[i].textContent = label + ' · ' + found.filter(row => row[key]).length;
      buttons[i].classList.toggle('active', mode === key);
      buttons[i].setAttribute('aria-pressed', String(mode === key));
    });
    const filtered = found.filter(row => row[mode]);
    note.textContent = {
      best: 'Сравниваем внутри каждой формы по выбранному параметру, затем по сумме и уровню. При равенстве показываем всех лидеров. Записи без шести параметров смотри в разделе «Сохранить».',
      fighter: 'По одному кандидату на роль среди анимо с полными данными. Пропускаем работников базы и дубли из списка на проверку. Сначала учитываем уровень, затем таланты, индивидуальный параметр и характеристику формы. При равенстве предпочитаем резерв. Метки не меняются.',
      develop: 'Лидеры с полными параметрами. Перед развитием сверь таланты и характер с задачей анимо.',
      evolve: 'Следующие формы указаны в снимке. Сверь условия и стоимость в игре. Эволюция может изменить рабочие навыки.',
      review: 'Перед отпусканием сверь оба номера, назначения и защиту в игре. Здесь видны только дубли из снимка. Ничего не отпускается.',
      keep: 'Этих анимо исключили из проверки на отпускание. Если данных не хватает, обнови коллекцию.',
    }[mode];
    if (!term && mode!=='keep' && !rows.some(r=>r.complete)) {
      note.textContent='Для подробного отбора загрузи снимок с характером, талантами и шестью индивидуальными параметрами. Сейчас можно сравнить заполненные параметры.';
    }
    list.replaceChildren(...filtered.slice(0, limit).map(row => card(row, Number(sort.value), showEvolution, comparePair)));
    if (!filtered.length) list.append(element('p', exact ? 'Рекомендация больше не подходит. Выбери категорию заново.' : term ? 'По запросу ничего не найдено.' : 'Подходящих анимо нет.'));
    more.hidden = limit >= filtered.length;
  }
  more.onclick = () => draw(limit + 18);
  query.oninput = () => {exact=null;draw();};
  sort.onchange = () => { rows = selectAniimo(pets, catalog, plan, Number(sort.value)); draw(); };
  sort.onchange();
}
