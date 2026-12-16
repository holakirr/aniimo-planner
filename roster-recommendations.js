export const carrying = 'Переноска';

const buildingTalents = {
  '1010002': ['Шахта', 'Игривость', 'Земля'],
  '1010008': ['Колодец', 'Верность', 'Вода'],
  '1020009': ['Столярный верстак', 'Энергичность', 'Ремесло'],
  '1020010': ['Печь с дымоходом', 'Практичность', 'Огонь'],
};

export function workTalent(buildingId) {
  return buildingTalents[buildingId]?.[1];
}

export function hasWorkTalent(pet, talent) {
  return Boolean(talent && String(pet.talents ?? '').toLowerCase()
    .split(/[^а-яё]+/u).includes(talent.toLowerCase()));
}

export function workTalentContexts(skill) {
  return Object.entries(buildingTalents).filter(([, [, , work]]) => skill === work)
    .map(([id, context]) => [...context, id]);
}

export function talentEffects(pet) {
  return Object.values(buildingTalents)
    .filter(([, talent]) => hasWorkTalent(pet, talent))
    .map(([building, talent]) => talent + ' · ' + building + ' +20%');
}

export function isBattleReserve(pet) {
  return Boolean(pet.autoProtected || pet.location==='team' || pet.reserved || pet.battleTeam || pet.battleProtected || pet.battleReserved);
}

export function canWorkAtBase(pet) {
  return !isBattleReserve(pet) && !pet.unavailable;
}

// A confirmed resident can keep an existing assignment even when locked for new jobs.
export function canStayAtBase(pet, incumbents) {
  return canWorkAtBase(pet) || (!isBattleReserve(pet) && incumbents.has(pet.id) &&
    pet.location==='home' && pet.protectionUnknown===false);
}

export function workRank(pet, skill) {
  const rank = Number(pet.work?.[skill]);
  return Number.isFinite(rank) && rank >= 1 ? rank : 0;
}

export function individualTotal(pet) {
  const stats = pet.individual;
  return Array.isArray(stats) && stats.length === 6 && [...stats].every(Number.isFinite)
    ? stats.reduce((sum, value) => sum + value, 0) : null;
}
