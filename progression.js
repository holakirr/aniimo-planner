import {upgradeSteps, renderUpgradeSteps} from './rv-steps.js';
import {indexProduction, productionFor, renderSupply} from './supply.js';

import {formatDuration, productionTargets} from './production.js';

const STORAGE_KEY = 'aniimo.companion.progression.v1';
const number = new Intl.NumberFormat('ru-RU');
const MAX_QUANTITY = 999999999;

function whole(value, minimum = 0) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= minimum && n <= MAX_QUANTITY;
}

const normalizeName = name => name.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru').replace(/ё/g,'е');

// One item can be made by several recipes (ordinary or accelerated) or as a
// secondary output. Quantities must come from the chosen formula itself.
export function catalogRecipes(items, catalog) {
  const itemIds = new Map(Object.entries(items).map(([id,item]) => [item.name,id]));
  const byProduct = new Map();
  for (const [recipeId, formula] of Object.entries(catalog.recipes)) {
    const inputs = {};
    for (const [name,n] of formula.inputs) {
      const id = itemIds.get(name);
      if (!id) throw new Error('В справочнике отсутствует ингредиент ' + name);
      inputs[id] = n;
    }
    const outputAmounts = Object.fromEntries(formula.outputs.map(([name,n]) => [itemIds.get(name), n]));
    const primary = itemIds.get(formula.outputs[0][0]);
    for (const [name,amount] of formula.outputs) {
      const product = itemIds.get(name);
      if (!product) throw new Error('В справочнике отсутствует продукт ' + name);
      if (!byProduct.has(product)) byProduct.set(product, []);
      byProduct.get(product).push({recipeId, name:formula.name, inputs, yield:amount, primary, outputAmounts, outputs:formula.outputs});
    }
  }
  return byProduct;
}

export function orderRecipe(items, byProduct, product, recipeId) {
  const choices = byProduct.get(product) || [];
  const exact = choices.find(r => r.recipeId === recipeId);
  if (exact) return exact;
  const canonical = choices.find(r => r.recipeId === product);
  if (canonical) return canonical;
  return items[product]?.recipe || choices[0];
}

function storedProgress() {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

export function readState(data, byProduct, raw = storedProgress()) {
  let saved;
  try { saved = JSON.parse(raw); } catch {}
  saved = saved && typeof saved === 'object' ? saved : {};
  const stock = {};
  for (const [id, value] of Object.entries(saved.stock || {})) {
    if (Object.hasOwn(data.items, id) && whole(value) && (value === 0 || Number(value) > 0)) stock[id] = Number(value);
  }
  return {
    mode: saved.mode === 'product' ? 'product' : 'rv',
    target: Object.hasOwn(data.levels, saved.target) ? String(saved.target) : '2',
    product: Object.hasOwn(data.items, saved.product) && (byProduct.has(String(saved.product)) || data.items[saved.product].recipe)
      ? String(saved.product) : '4010176',
    recipeId: typeof saved.recipeId === 'string' ? saved.recipeId : '',
    quantity: whole(saved.quantity, 1) ? Number(saved.quantity) : 1,
    stock,
    completed: Array.isArray(saved.completed) ? saved.completed.filter(key => /^\d{1,2}-\d$/.test(key)) : [],
  };
}

export function planFormulas(items, byProduct, sources, plan) {
  const formulas = {};
  for (const [id,item] of Object.entries(items)) {
    const choices = byProduct.get(id) || [];
    const route = productionFor(item.name, sources, plan);
    const preferred = route.entries[0]?.recipeId;
    // Keep an active production chain. If there are multiple feasible
    // alternatives but none is selected, default to the ordinary item recipe.
    const usePlan = route.type === 'active' || !choices.some(r => r.recipeId === id);
    formulas[id] = orderRecipe(items, byProduct, id, usePlan ? preferred : undefined);
  }
  return formulas;
}

// A consumer contributes its demand before its ingredients are planned.
// A primary harvest contributes wood or sand before we plan extra cycles
// specifically for that by-product. On-hand stock is consumed once per item.
export function calculateMaterials(items, goal, stock, overrides = {}) {
  return materialRows(items, goal, stock, overrides, new Set());
}

function materialRows(items, goal, stock, overrides, external) {
  const edges = new Map();
  const recipeFor = id => external.has(id) ? undefined : overrides[id] || items[id].recipe;
  function collect(id) {
    if (edges.has(id)) return;
    const inputs = new Set(Object.keys(recipeFor(id)?.inputs || {}));
    edges.set(id, inputs);
    for (const child of inputs) collect(child);
  }
  Object.keys(goal).forEach(collect);
  for (const [id, children] of edges) {
    const recipe = recipeFor(id);
    if (recipe?.primary !== id) continue;
    for (const other of Object.keys(recipe.outputAmounts)) {
      if (other !== id && edges.has(other)) children.add(other);
    }
  }
  const parents = new Map([...edges.keys()].map(id => [id, 0]));
  for (const children of edges.values()) {
    for (const child of children) parents.set(child, parents.get(child) + 1);
  }
  const queue = [...parents.keys()].filter(id => !parents.get(id));
  const result = [];
  const demands = { ...goal };
  const harvested = {};
  for (const id of queue) {
    const required = demands[id] || 0;
    const available = stock[id] || 0;
    const shortage = Math.max(0, required - available);
    const credited = Math.min(shortage, harvested[id] || 0);
    const missing = shortage - credited;
    const recipe = recipeFor(id);
    const batches = recipe ? Math.ceil(missing / recipe.yield) : 0;
    for (const [child, amount] of Object.entries(recipe?.inputs || {})) {
      demands[child] = (demands[child] || 0) + batches * amount;
    }
    for (const [other, amount] of Object.entries(recipe?.outputAmounts || {})) {
      if (other !== id) harvested[other] = (harvested[other] || 0) + batches * amount;
    }
    result.push({ id, required, available, missing, credited, recipe, batches });
    for (const child of edges.get(id)) {
      parents.set(child, parents.get(child) - 1);
      if (parents.get(child) === 0) queue.push(child);
    }
  }
  if (result.length !== edges.size) throw new Error('В рецептах обнаружена циклическая зависимость материалов');
  return result;
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
}

export async function renderProgression(root, { productName, recipeId, rv, targetRV } = {}) {
  const response = await fetch(new URL('./progression.json', import.meta.url));
  if (!response.ok) throw new Error('Справочник развития недоступен');
  const [data, catalog, base] = await Promise.all([
    response.json(),
    fetch(new URL('./buildings.json', import.meta.url)).then(r => {
      if (!r.ok) throw new Error('Справочник построек недоступен');
      return r.json();
    }),
    import('./base.js')
  ]);
  const sources = indexProduction(catalog);
  const plan = base.getBasePlan();
  const byProduct = catalogRecipes(data.items, catalog);
  let snapshot = storedProgress();
  const state = readState(data, byProduct, snapshot);
  const planned = planFormulas(data.items, byProduct, sources, plan);
  const products = Object.entries(data.items).filter(([id,item]) => byProduct.has(id) || item.recipe)
    .sort((a,b) => a[1].name.localeCompare(b[1].name, 'ru'));
  let missingProduct = '';
  if (recipeId || typeof productName === 'string' && productName.trim()) {
    const formula = Object.hasOwn(catalog.recipes, recipeId) ? catalog.recipes[recipeId] : null;
    const requested = productName || formula?.outputs[0]?.[0] || '';

    const chosen = products.find(([,item]) => normalizeName(item.name) === normalizeName(requested));
    if (chosen && (!recipeId || byProduct.get(chosen[0])?.some(recipe => recipe.recipeId === recipeId))) {
      state.mode = 'product';
      state.product = chosen[0];
      state.recipeId = recipeId || '';
    } else {
      state.mode = 'rv';
      missingProduct = requested || String(recipeId);
    }
    const next = Number(rv) + 1;
    if (Number.isInteger(next) && Object.hasOwn(data.levels, next)) state.target = String(next);
  }
  let workloadRate = '';
  let fromBase = true;
  if (Number(state.target) <= plan.rv) state.target = String(Object.hasOwn(data.levels,plan.rv+1) ? plan.rv+1 : plan.rv);
  if (!productName && !recipeId && Object.hasOwn(data.levels,targetRV) && Number(targetRV)>plan.rv) {
    state.mode = 'rv';
    state.target = String(targetRV);
  }
  const fmt = n => number.format(n);
  const itemName = id => escapeText(data.items[id].name);
  function save({stockId, condition} = {}) {
    try {
      // Analytics, imports and other tabs share this record. Reapply only
      // the edited balance or checkbox to the latest warehouse and tasks.
      const current = localStorage.getItem(STORAGE_KEY);
      if (current !== snapshot) {
        const latest = readState(data, byProduct, current);
        const conflict = stockId && (latest.stock[stockId] || 0) !==
          (readState(data, byProduct, snapshot).stock[stockId] || 0);
        if (stockId && !conflict) latest.stock[stockId] = state.stock[stockId];
        if (condition) {
          latest.completed = latest.completed.filter(key => key !== condition);
          if (state.completed.includes(condition)) latest.completed.push(condition);
        }
        state.stock = latest.stock;
        state.completed = latest.completed;
        snapshot = current;
        for (const input of root.querySelectorAll('[data-stock]')) {
          if (input.dataset.stock !== stockId || conflict) input.value = state.stock[input.dataset.stock] || 0;
        }
        for (const input of root.querySelectorAll('[data-condition]')) {
          input.checked = state.completed.includes(input.dataset.condition);
        }
        refreshNumbers();
        if (conflict) {
          root.querySelector('[data-stock="' + stockId + '"]').blur();
          const notice = root.querySelector('.pg-save-error');
          notice.textContent = 'Остаток уже изменился в другой вкладке. Проверь новое значение и при необходимости введи количество ещё раз.';
          notice.hidden = false;
          notice.scrollIntoView({block:'nearest'});
          return;
        }
      }
      const next = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, next);
      snapshot = next;
      root.querySelector('.pg-save-error').hidden = true;
    } catch {
      const notice = root.querySelector('.pg-save-error');
      notice.textContent = 'Браузер не смог сохранить изменения. Они доступны до закрытия страницы.';
      notice.hidden = false;
    }
  }
  function startRV() {
    return fromBase && plan.rv < Number(state.target) ? plan.rv : Number(state.target) - 1;
  }
  function rvGoal() {
    return productionTargets(data.levels, Number(state.target), startRV());
  }
  function requirements() {
    return state.mode === 'rv' ? rvGoal().needs : { [state.product]: state.quantity };
  }
  function materialIcon(id) {
    if (!data.items[id].art) return '<span class="pg-fallback" aria-hidden="true">◇</span>';
    return '<img width="42" height="42" alt="" src="' + new URL('./assets/materials/' + id + '.webp', import.meta.url) + '">';
  }
  function selectedFormula() {
    if (state.mode !== 'product') return null;
    return state.recipeId ? orderRecipe(data.items, byProduct, state.product, state.recipeId) : planned[state.product];
  }
  function rows() {
    const goal = requirements();
    const formula = selectedFormula();
    return calculateMaterials(data.items, goal, state.stock, formula ? { ...planned, [state.product]: formula } : planned);

  }
  function recipeText(id, recipe) {
    if (!recipe) return id === '1010' ? 'Валюта' : 'Получить отдельно';
    const parts = Object.entries(recipe.inputs).map(([ingredient, amount]) => itemName(ingredient) + ' × ' + fmt(amount));
    return (parts.length ? parts.join(' + ') : 'Добыча') + ' → ' + (recipe.outputs ? recipe.outputs.map(([name,n]) => escapeText(name) + ' × ' + fmt(n)).join(' + ') : fmt(recipe.yield)) + ' за цикл';
  }
  function refreshNumbers() {
    const result = rows();
    const goal = requirements();
    const ready = result.filter(row => goal[row.id] && row.available >= row.required).length;
    const isRV = state.mode === 'rv';
    if (isRV) {
      const steps = upgradeSteps({
        levels:data.levels, items:data.items, from:startRV(), target:Number(state.target),
        stock:state.stock, completed:state.completed, plan, sources, rate:Number(workloadRate),
        calculate:(needs,stock,external=new Set())=>materialRows(data.items,needs,stock,planned,external),
      });
      renderUpgradeSteps(root.querySelector('.pg-steps'), steps, data.items, plan);
    }
    if (!isRV) root.querySelector('.pg-goal b').textContent = fmt(state.quantity) + ' шт.';
    renderSupply(root.querySelector('.pg-supply'), result, data.items, sources, plan, {
      workloadRate: Number(workloadRate),
      upgradeSeconds: isRV ? rvGoal().seconds : 0,
      unlockBy: isRV ? Number(state.target) : undefined,
    });
    const next=root.querySelector('.pg-next');
    const heading=document.createElement('h2');
    heading.textContent=isRV?'Что осталось до RV '+state.target:'Что нужно для заказа';
    next.replaceChildren(heading);
    const jump=(label,field)=>{
      const button=document.createElement('button');
      button.type='button';
      button.textContent=label;
      button.onclick=()=>{
        field.focus({preventScroll:true});
        field.scrollIntoView({block:'center',inline:'center'});
        if(field.type==='number')field.select();
      };
      next.append(button);
    };
    const pending=root.querySelectorAll('[data-condition]:not(:checked)');
    if(pending.length)jump('Проверить условия · '+pending.length,pending[0]);
    const deficits=result.filter(row=>row.missing && goal[row.id]);
    for(const row of deficits){
      jump(data.items[row.id].name+' · не хватает '+fmt(row.missing)+' →',root.querySelector('[data-stock="'+row.id+'"]'));
    }
    const tip=document.createElement('p');
    tip.textContent=deficits.length?'Выбери материал, чтобы уточнить остаток на складе.':pending.length?'Материалы собраны. Проверь условия повышения.':'По указанным запасам всё готово. Сверь результат в игре.';
    next.insertBefore(tip,heading.nextSibling);
    root.querySelector('.pg-ready').textContent = ready + ' из ' + Object.keys(goal).length;
    for (const row of result) {
      const el = root.querySelector('[data-row="' + row.id + '"]');
      el.querySelector('.pg-need').textContent = fmt(row.required);
      const shortfall = el.querySelector('.pg-short');
      shortfall.textContent = fmt(row.missing);
      if (row.credited) {
        const note = document.createElement('small');
        note.className = 'pg-credit';
        note.textContent = fmt(row.credited) + ' из совместного выпуска';
        shortfall.append(note);
      }
      shortfall.classList.toggle('pg-done', !row.missing);
      el.querySelector('.pg-cycles').textContent = row.recipe ? fmt(row.batches) : '—';
    }
  }
  function draw() {
    const rv = state.mode === 'rv';
    const options = Object.keys(data.levels).map(id => '<option value="' + id + '"' + (id === state.target ? ' selected' : '') + '>RV ' + (fromBase && plan.rv < Number(id) ? plan.rv : Number(id)-1) + ' → ' + id + '</option>');
    const choices = products.map(([id,item]) => '<option value="' + id + '"' + (id === state.product ? ' selected' : '') + '>' + escapeText(item.name) + '</option>');
    const body = rows().map(({id,available,recipe}) =>
      '<tr data-row="' + id + '"><th scope="row"><div class="pg-item">' + materialIcon(id) +
      '<div>' + itemName(id) + '<small>' + recipeText(id, recipe) + '</small></div></div></th>' +
      '<td class="pg-need"></td><td><input data-stock="' + id + '" type="number" min="0" max="' + MAX_QUANTITY + '" step="1" inputmode="numeric" aria-label="Запас — ' +
      itemName(id) + '" value="' + available + '"></td><td class="pg-short"></td><td class="pg-cycles"></td></tr>');
    const formulaOptions = (byProduct.get(state.product) || []).map(recipe => {
      const name = recipe.name + ' · ' + fmt(recipe.yield) + ' за цикл';
      return '<option value="' + recipe.recipeId + '"' + (recipe.recipeId === selectedFormula()?.recipeId ? ' selected' : '') + '>' + escapeText(name) + '</option>';
    });
    const variantPicker = !rv && formulaOptions.length > 1
      ? '<label>Вариант рецепта<select data-formula>' + formulaOptions.join('') + '</select></label>' : '';
    const conditions = rv ? Object.keys(data.levels).filter(id => id > startRV() && id <= Number(state.target))
      .map(id => (startRV() + 1 < Number(state.target) ? '<h4>RV ' + id + '</h4>' : '') +
        data.levels[id].conditions.map((label,i) => {
          const key = id + '-' + i;
          return '<label><input type="checkbox" data-condition="' + key + '"' + (state.completed.includes(key) ? ' checked' : '') + '><span>' + escapeText(label) + '</span></label>';
        }).join('')).join('') : '';
    const pathPicker = rv && plan.rv + 1 < Number(state.target)
      ? '<label><input type="checkbox" data-from-base' + (fromBase ? ' checked' : '') + '> Считать от RV ' + plan.rv + '</label>' : '';
    root.innerHTML = '<div class="pg-wrap">' + (missingProduct ? '<p role="status">Для продукта «' + escapeText(missingProduct) + '» в справочнике нет подтверждённого рецепта. Выбери другой продукт или рассчитай повышение RV.</p>' : '') + '<div class="pg-controls"><div role="group" aria-label="Цель расчёта" class="pg-modes">' +
      ['rv','product'].map((m,i) => '<button type="button" data-mode="' + m + '" aria-pressed="' + (state.mode === m) + '" class="' + (state.mode === m ? 'active' : '') + '">' + ['Повышение RV','Заказ на производство'][i] + '</button>').join('') +
      '</div>' + (rv ? '<label>Цель<select data-target>' + options.join('') + '</select></label>' + pathPicker :
      '<label>Продукт<select data-product>' + choices.join('') + '</select></label>' + variantPicker + '<label>Нужно, шт.<input data-quantity type="number" min="1" max="' + MAX_QUANTITY + '" step="1" value="' + state.quantity + '"></label>') + '</div>' +
      '<p class="pg-save-error" role="status" hidden></p>' +
      (rv ? '<section class="pg-steps panel"></section>' : '') +
      '<div class="pg-layout"><section class="pg-table-panel panel"><h2>Материалы и запасы</h2><p class="muted">Укажи запасы склада. Расход сырья пересчитается по всем ступеням производства. '+(rv ? 'В таблице все материалы объединены в один заказ. План выше учитывает доступность построек и округляет циклы для каждого уровня.' : '')+'</p>' +
      '<details class="pg-rates"><summary>Скорость для прогноза</summary><label class="pg-workrate">Скорость для рабочих циклов, ед./с на постройку <input data-workrate type="number" min="0.001" max="1000000" step="any" inputmode="decimal" value="' + workloadRate + '" placeholder="Не задана"></label></details>' +
      '<div class="pg-scroll" tabindex="0" aria-label="Таблица материалов"><table><thead><tr><th>Материал</th><th>Нужно</th><th>На складе</th><th>Не хватает</th><th>Циклы</th></tr></thead><tbody>' + body.join('') +
      '</tbody></table></div><section class="pg-supply" aria-label="Производство по расстановке"></section></section><aside class="pg-side"><div class="pg-goal panel"><h2>' + (rv ? 'RV ' + startRV() + ' → RV ' + state.target : itemName(state.product)) +
      '</h2><span>Целевые позиции в наличии</span><strong class="pg-ready"></strong>' +
      (rv ? '<span>Длительность повышения</span><b>' + formatDuration(rvGoal().seconds) + '</b>' : '<span>Цель заказа</span><b>' + fmt(state.quantity) + ' шт.</b>') + '</div>' +
      (rv ? '<div class="panel pg-conditions"><h3>Условия уровня</h3>' + conditions + '</div>' : '') +
      '<p class="pg-note">Справочник от 1 ноября 2026 г. дополнен рецептами второго сезона 13 декабря. Расчёт использует базовый выход рецептов. Сезон, бонусы работников и доступность построек проверь в игре.</p></aside></div></div>';
    const go=document.createElement('button');
    go.className='primary prepare-rv';
    go.textContent=rv?'Подготовиться к RV '+state.target:'Проверить материалы';
    go.onclick=()=>{
      const summary=root.querySelector('.pg-steps')||root.querySelector('.pg-table-panel');
      const detail=summary.querySelector('details[data-rv]');
      if(detail)detail.open=true;
      const panel=root.querySelector('.pg-next');
      panel.hidden=false;
      panel.focus({preventScroll:true});
      panel.scrollIntoView({block:'start'});
    };
    const panel=document.createElement('section');
    panel.className='pg-next panel';
    panel.tabIndex=-1;
    panel.hidden=true;
    root.querySelector('.pg-controls').after(panel);
    root.querySelector('.pg-controls').append(go);
    refreshNumbers();
  }
  draw();
  root.addEventListener('click', event => {
    const mode = event.target.closest('button[data-mode]')?.dataset.mode;
    if (mode && mode !== state.mode) { state.mode = mode; draw(); save(); root.querySelector('[data-mode="' + mode + '"]').focus(); }
  });
  root.addEventListener('input', ({target}) => {
    if (target.matches('[data-workrate]')) {
      if (!target.validity.valid) return;
      workloadRate = target.value;
      refreshNumbers();
      return;
    }
    if (target.matches('[data-quantity]')) {
      if (!target.validity.valid || !whole(target.value, 1)) return;
      state.quantity = Number(target.value);
      refreshNumbers();
      save();
      return;
    }
    if (!target.matches('[data-stock]')) return;
    if (!target.validity.valid || !whole(target.value)) return;
    state.stock[target.dataset.stock] = Number(target.value);
    refreshNumbers();
    save({stockId:target.dataset.stock});
  });
  root.addEventListener('change', ({target}) => {
    if (target.matches('[data-stock]')) {
      if (!target.validity.valid || !whole(target.value)) target.value = state.stock[target.dataset.stock] || 0;
      if (!target.value) target.value = '0';
      return;
    }
    if (target.matches('[data-workrate]')) {
      if (!target.validity.valid) target.value = workloadRate;
      return;
    }
    if (target.matches('[data-from-base]')) {
      fromBase = target.checked;
      draw();
      root.querySelector('[data-from-base]').focus();
      return;
    }
    if (target.matches('[data-condition]')) {
      const key = target.dataset.condition;
      state.completed = state.completed.filter(id => id !== key);
      if (target.checked) state.completed.push(key);
      refreshNumbers();
      save({condition:key});
      return;
    }
    if (target.matches('[data-target]')) state.target = target.value;
    else if (target.matches('[data-product]')) {
      state.product = target.value;
      state.recipeId = '';
    } else if (target.matches('[data-formula]')) state.recipeId = target.value;
    else if (target.matches('[data-quantity]')) {
      if (!whole(target.value, 1)) { target.value = state.quantity; return; }
      state.quantity = Number(target.value);
      refreshNumbers();
      save();
      return;
    } else return;
    const field = target.matches('[data-target]') ? '[data-target]' : target.matches('[data-product]') ? '[data-product]' : '[data-formula]';
    draw();save();root.querySelector(field).focus();
  });
}
