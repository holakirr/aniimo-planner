import {getJobs} from './staffing.js';
import {getBaseCandidates, getCatalogCandidates, getOwnedAniimo} from './roster.js';
import {canWorkAtBase, carrying, hasWorkTalent, individualTotal, workRank, workTalent} from './roster-recommendations.js';

// RV 1–22 from home_car_upgrade_data, then Season 2 capacity (aniimoguide.com/homeland/rv-levels).
export const limits = [0,8,11,14,17,20,22,24,26,28,30,32,34,36,38,40,42,43,44,45,46,47,48,49,50];
const carryingDemand = 0.4;

function rolesFor(plan, jobs, buildings) {
  const roles = new Map();
  function add(buildingId, label, skill, minimum, demand, talent) {
    const key = [buildingId,skill,minimum].join('/');
    if (!roles.has(key)) roles.set(key,{label,skill,minimum,talent,demand:0,count:0});
    roles.get(key).demand += demand;
  }
  for (const item of plan.items) {
    const tasks = jobs.recipes[item.recipeId];
    const building = buildings.get(item.buildingId);
    if (!tasks?.length || !building) continue;
    for (const id of tasks) {
      const [,skill,minimum] = jobs.tasks[id];
      add(item.buildingId,building.name,skill,minimum,1/tasks.length,workTalent(item.buildingId));
    }
    add('', 'Доставка на склад', carrying, 1, carryingDemand);
  }
  return [...roles.values()];
}

function slotsFor(options, capacity) {
  const slots = [];
  // Cover different operations before allocating additional workers by demand.
  while (options.length && slots.length < capacity) {
    const priority = role => (role.count ? 0 : 10000) + role.demand/(1+role.count);
    const next = options.reduce((a,b)=>priority(a)>=priority(b)?a:b);
    slots.push({...next, first: next.count === 0});
    next.count++;
  }
  return slots;
}

// Rectangular Hungarian assignment. Each worker can fill only one slot.
// Empty columns allow scarce specialists to stay on the most useful job.
function match(cost) {
  const n=cost.length, m=cost[0].length;
  const u=new Float64Array(n+1), v=new Float64Array(m+1);
  const owner=new Int32Array(m+1), previous=new Int32Array(m+1);
  for(let row=1;row<=n;row++) {
    owner[0]=row;
    const min=new Float64Array(m+1).fill(Infinity);
    const used=new Uint8Array(m+1);
    let j=0;
    do {
      used[j]=1;
      const i=owner[j];
      let delta=Infinity, next=0;
      for(let k=1;k<=m;k++) {
        if(used[k]) continue;
        const value=cost[i-1][k-1]-u[i]-v[k];
        if(value<min[k]) {min[k]=value;previous[k]=j;}
        if(min[k]<delta) {delta=min[k];next=k;}
      }
      for(let k=0;k<=m;k++) {
        if(used[k]) {u[owner[k]]+=delta;v[k]-=delta;}
        else min[k]-=delta;
      }
      j=next;
    } while(owner[j]);
    while(j) {
      const from=previous[j];
      owner[j]=owner[from];
      j=from;
    }
  }
  const result=Array(n).fill(-1);
  for(let j=1;j<=m;j++) if(owner[j]) result[owner[j]-1]=j-1;
  return result;
}

export function recommend(plan, jobs, buildings, candidates, capacity=limits[plan.rv-1]) {
  const roles = slotsFor(rolesFor(plan, jobs, buildings), capacity);
  if (!roles.length) return [];
  const pool = new Map(candidates.filter(canWorkAtBase).map(pet => [pet.id, pet]));
  const pets = Array.from(pool.values(), pet => ({...pet, total: individualTotal(pet)}));
  const costs = roles.map((role, index) => {
    const row = pets.map(pet => {
      const rank = workRank(pet, role.skill);
      if (rank < role.minimum) return 1;
      const bonus = hasWorkTalent(pet, role.talent) ? 200 : 0;
      const tie = pet.total === null ? 0 : -Math.atan(pet.total) / 10;
      // Cover distinct jobs first, then fill slots, then prefer rank and talent.
      const coverage = role.first ? 100000000 : 0;
      return -(coverage + 1000000 + rank * 1000 + bonus + tie + 1 / (index + 1));
    });
    return row.concat(Array(roles.length).fill(0));
  });
  return match(costs).map((col, i) => ({role: roles[i], pet: pets[col]}));
}

function collectionLink() {
  const link = document.createElement('a');
  link.href = '#roster';
  link.textContent = 'Открыть каталог и коллекцию';
  return link;
}

export async function drawCrew(box,plan,buildings,commit) {
  const capacity=limits[plan.rv-1];
  if(!capacity) {box.textContent='Назначения открываются на RV 2.';return;}
  const preview = !getOwnedAniimo().length;
  let jobs, candidates;
  try {
    [jobs, candidates] = await Promise.all([getJobs(), preview ? getCatalogCandidates() : getBaseCandidates()]);
  } catch {
    box.textContent = 'Не удалось загрузить данные для подбора состава.';
    return;
  }
  if(!box.isConnected) return;
  let rows;
  if(Object.keys(plan.pins||{}).length) {
    const {crewMatcher}=await import('./optimize-crew.js');
    if(!box.isConnected)return;
    const pool=new Map(candidates.map(p=>[p.id,p]));
    const matcher=crewMatcher(plan,{jobs,buildings,owned:getOwnedAniimo()},pool);
    const chosen=new Set();
    rows=matcher.match(plan,candidates).filter(({pet})=>{
      if(!pet)return true;
      if(chosen.has(pet.id)||chosen.size>=capacity)return false;
      chosen.add(pet.id);return true;
    });
  } else rows=recommend(plan,jobs,buildings,candidates);
  if (!rows.length) {
    box.textContent = 'Выбери рецепт у постройки. По его этапам появятся рекомендации для производства и переноски.';
    if (preview) box.append(' ', collectionLink());
    return;
  }
  const ids=rows.filter(r=>r.pet).map(r=>r.pet.id);
  const details=document.createElement('details');
  const title=document.createElement('summary');
  const carriers = rows.filter(row => row.pet && row.role.skill === carrying).length;
  title.textContent = (preview ? 'Пример состава из каталога' : 'Рекомендованный состав')
    + ' · ' + ids.length + ' из ' + capacity + ' · На переноске ' + carriers;
  details.open = true;
  details.append(title);
  const info=document.createElement('p');
  info.textContent = 'Подбор старается закрыть разные работы, включая доставку на склад. При равном навыке преимущество даёт талант для этой постройки.';
  details.append(info);
  if (preview || !candidates.length) {
    const guide = document.createElement('p');
    guide.append(preview
      ? 'Пример показывает по одному анимо каждой формы с базовыми навыками. Добавь своих анимо вручную, чтобы получить состав для черновика. '
      : 'В коллекции пока нет анимо, доступных для базы. Проверь боевой резерв и доступность в карточках. ',
      collectionLink());
    details.append(guide);
  }
  const missing=new Map();
  for(const {role,pet} of rows) {
    const job=role.label+' · '+role.skill+' от '+role.minimum;
    if(!pet) {missing.set(job,(missing.get(job)||0)+1);continue;}
    const row=document.createElement('div');
    row.className='crew-row';
    const name=document.createElement('strong');
    name.textContent=pet.name + (preview ? ' · ' + pet.variant : (pet.level ? ' · ур. ' + pet.level : '') + ' · ' + pet.id.slice(-6));
    const reason=document.createElement('span');
    reason.textContent=role.label+' · '+role.skill+' '+pet.work[role.skill]+' (нужно '+role.minimum+')'+
      (hasWorkTalent(pet,role.talent)?' · '+role.talent+' +20%':'')+(pet.total==null?'':' · Сумма параметров '+pet.total);
    row.append(name,reason);details.append(row);
  }
  for(const [job,count] of missing) {
    const note=document.createElement('p');
    note.textContent='Не хватает '+count+' · '+job;
    details.append(note);
  }
  const omittedRoles = rolesFor(plan, jobs, buildings).length - rows.filter(row => row.role.first).length;
  if (omittedRoles > 0) {
    const note = document.createElement('p');
    note.textContent = 'В лимит базы не вошли требуемые виды работ: ' + omittedRoles + '.';
    details.append(note);
  }
  if(ids.length && !preview) {
    const save=document.createElement('button');
    save.className='primary';
    save.textContent='Сохранить состав в черновике';
    save.onclick=()=>{
      if(plan.workers.some(id=>!ids.includes(id)) && !confirm('Заменить текущий состав черновика? В новом составе '+ids.length+' анимо.')) return;
      if(box.isConnected) commit(ids);
    };
    details.append(save);
  }
  box.append(details);
}
