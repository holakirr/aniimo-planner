const prefix = 'ANIIMO1.';
export const maxCodeLength = 100_000;
const maxItems = 2000;

export function encodeLayoutCode({rv, items}) {
  const tuples = items.map(({buildingId, level, x, z, rotation, recipeId}) =>
    [Number(buildingId), level, x * 4, z * 4, rotation / 90, Number(recipeId)]);
  return prefix + btoa(JSON.stringify([rv, tuples])).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeLayoutCode(value) {
  const code = value.trim();
  if (/^[A-Za-z0-9]{8}$/.test(code)) {
    throw new Error('Похоже на код из игры. Введи его в Aniimo. Здесь можно открыть только схему планировщика с префиксом ANIIMO1.');
  }
  if (code.length > maxCodeLength || !code.startsWith(prefix)) {
    throw new Error('Вставь код схемы, который начинается с ANIIMO1.');
  }

  try {
    const payload = code.slice(prefix.length);
    if (!/^[\w-]+$/.test(payload)) throw new Error();
    const decoded = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')));
    if (!Array.isArray(decoded) || decoded.length !== 2) throw new Error();
    const [rv, tuples] = decoded;
    if (!Array.isArray(tuples) || tuples.length > maxItems) throw new Error();
    const items = tuples.map(tuple => {
      if (!Array.isArray(tuple) || tuple.length !== 6 || !tuple.every(Number.isSafeInteger)) throw new Error();
      const [buildingId, level, x, z, rotation, recipeId] = tuple;
      return {buildingId: String(buildingId), level, x: x / 4, z: z / 4,
        rotation: rotation * 90, recipeId: recipeId === 0 ? '' : String(recipeId)};
    });
    return {format: 'aniimo-companion-layout', version: 1, rv, items};
  } catch {
    throw new Error('Код схемы повреждён. Скопируй его целиком.');
  }
}
