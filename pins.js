import {canWorkAtBase, canStayAtBase, workRank} from './roster-recommendations.js';

function pinRules(plan, owned, jobs) {
  const members = new Set(plan.workers);
  const incumbents = new Set(Array.isArray(plan.incumbents) ? plan.incumbents : []);
  const workers = new Map(owned.filter(worker =>
    worker && typeof worker.id === 'string' && worker.id && members.has(worker.id) && canStayAtBase(worker,incumbents)
  ).map(worker => [worker.id,worker]));
  const stagesByRecipe = new Map();
  const facilities = new Map();
  for (const item of plan.items || []) {
    if (!item || typeof item.instanceId !== 'string' || !item.instanceId || !item.recipeId ||
        facilities.has(item.instanceId)) continue;
    if (!stagesByRecipe.has(item.recipeId)) {
      const taskIds = jobs?.recipes?.[item.recipeId];
      const stages = Array.isArray(taskIds) ? taskIds.map(id => jobs?.tasks?.[id]).filter(stage =>
        Array.isArray(stage) && typeof stage[1] === 'string' && stage[1] &&
        Number.isFinite(stage[2]) && stage[2] >= 1
      ) : [];
      stagesByRecipe.set(item.recipeId, stages);
    }
    facilities.set(item.instanceId,{item,stages:stagesByRecipe.get(item.recipeId)});
  }
  return {workers,facilities};
}

function matchingSkills(worker, stages) {
  const ranks = new Map();
  for (const [,skill,minimum] of stages) {
    const rank = workRank(worker,skill);
    if (rank >= minimum) ranks.set(skill,rank);
  }
  return ranks;
}

function cleanPins(source, {workers,facilities}) {
  const kept = new Map();
  if (!source || typeof source !== 'object' || Array.isArray(source)) return kept;
  const assigned = new Set();
  for (const [id,{stages}] of facilities) {
    if (!Object.hasOwn(source,id)) continue;
    const workerId = source[id];
    const worker = workers.get(workerId);
    if (!worker || assigned.has(workerId)) continue;
    if (!matchingSkills(worker,stages).size) continue;
    kept.set(id,workerId);
    assigned.add(workerId);
  }
  return kept;
}

export function validPins(plan, owned, jobs) {
  return Object.fromEntries(cleanPins(plan.pins,pinRules(plan,owned,jobs)));
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function loadStyle() {
  if (document.querySelector('link[data-pins-style]')) return;
  const style = element('link');
  style.rel = 'stylesheet';
  style.href = new URL('./pins.css',import.meta.url);
  style.dataset.pinsStyle = '';
  document.head.append(style);
}

export function drawPins(root, plan, owned, buildings, jobs, commit) {
  loadStyle();
  const rules = pinRules(plan,owned,jobs);
  let pins = cleanPins(plan.pins,rules);
  const panel = element('details','','pins-panel');
  panel.open = rules.facilities.size <= 12 || pins.size > 0;
  const summary = element('summary');
  const content = element('div','','pins-content');
  const intro = element('p','Одно закрепление на постройку и на анимо. Выбери анимо из текущего состава с навыком хотя бы для одного этапа рецепта. Закрепления действуют в черновике.','pins-intro');
  const status = element('p','','pins-status');
  status.setAttribute('role','status');
  const list = element('ul','','pins-list');
  content.append(intro,status,list);
  panel.append(summary,content);
  root.replaceChildren(panel);

  const eligible = new Map();
  for (const [id,{stages}] of rules.facilities) {
    const candidates = [];
    for (const worker of rules.workers.values()) {
      const skills = matchingSkills(worker,stages);
      if (skills.size) candidates.push({worker,skills});
    }
    const name = worker => worker.name || worker.id;
    candidates.sort((a,b) => name(a.worker).localeCompare(name(b.worker),'ru') || a.worker.id.localeCompare(b.worker.id));
    eligible.set(id,candidates);
  }

  const storedCount = plan.pins && typeof plan.pins === 'object' ? Object.keys(plan.pins).length : 0;
  if (storedCount > pins.size) status.textContent = 'Часть сохранённых закреплений больше не подходит для текущих рецептов или состава.';
  else if (!rules.facilities.size) status.textContent = 'Выбери рецепт хотя бы на одной постройке.';
  else if (!rules.workers.size) status.textContent = 'В текущем составе нет доступных анимо. Резерв и недоступные анимо исключены.';

  function render(focusId) {
    summary.textContent = 'Закрепление анимо · ' + pins.size;
    list.hidden = !rules.facilities.size;
    const taken = new Set(pins.values());
    const rows = [];
    let focus;
    for (const [id,{item,stages}] of rules.facilities) {
      const li = element('li','','pins-row');
      const assigned = pins.get(id) || '';
      const location = Number.isFinite(item.x) && Number.isFinite(item.z) ? ' · X ' + item.x + ', Z ' + item.z : '';
      const name = (buildings.get(item.buildingId)?.name || 'Постройка') + ' · №' + id.slice(-6);
      const label = element('label','','pins-field');
      label.append(element('strong',name + location));
      const select = element('select');
      select.append(new Option('Без закрепления',''));
      const candidates = eligible.get(id);
      let shown = 0;
      for (const {worker,skills} of candidates) {
        if (worker.id !== assigned && (!canWorkAtBase(worker) || taken.has(worker.id))) continue;
        const ranks = [...skills].map(([skill,rank]) => skill + ' ' + rank).join(', ');
        select.append(new Option((worker.name || 'Анимо') + ' · №' + worker.id.slice(-6) + ' · ' + ranks,worker.id));
        shown++;
      }
      select.value = assigned;
      select.disabled = !shown;
      label.append(select);
      li.append(label);
      if (!shown) {
        const reason = !stages.length ? 'В справочнике нет навыков для этого рецепта.' :
          candidates.length ? 'Подходящие анимо уже закреплены за другими постройками.' :
          'В текущем составе нет анимо с нужными навыками.';
        li.append(element('small',reason));
      }
      select.addEventListener('change',() => {
        if (panel.parentNode !== root || !panel.contains(select)) return;
        const workerId = select.value;
        if (workerId === assigned) return;
        const next = new Map(pins);
        if (!workerId) next.delete(id);
        else if (!taken.has(workerId) && candidates.some(({worker}) => worker.id === workerId && canWorkAtBase(worker))) next.set(id,workerId);
        else {
          select.value = assigned;
          return;
        }
        let accepted;
        try { accepted = commit(Object.fromEntries(next)) !== false; }
        catch { accepted = false; }
        if (panel.parentNode !== root) return;
        if (!accepted) {
          status.textContent = 'Не удалось сохранить закрепление. Проверь, что черновик не изменился.';
          select.value = assigned;
          return;
        }
        pins = next;
        status.textContent = workerId ? 'Закрепление сохранено.' : 'Закрепление снято.';
        render(id);
      });
      if (id === focusId) focus = select;
      rows.push(li);
    }
    list.replaceChildren(...rows);
    if (focus?.disabled) summary.focus({preventScroll:true});
    else focus?.focus({preventScroll:true});
  }
  render();
}
