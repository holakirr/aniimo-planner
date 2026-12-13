const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const coords = item => 'X ' + number.format(item.x) + ', Z ' + number.format(item.z);
const moved = (before, after) => before.x !== after.x || before.z !== after.z || before.rotation !== after.rotation;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function footprint(item, buildings) {
  const level = buildings.get(item.buildingId)?.levels.find(level => level.level === item.level);
  if (!level) return [1, 1];
  return item.rotation % 180 ? [level.h, level.w] : [level.w, level.h];
}

function viewport(items, buildings) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const item of items) {
    const [w, h] = footprint(item, buildings);
    left = Math.min(left, item.x - w / 2);
    right = Math.max(right, item.x + w / 2);
    top = Math.min(top, item.z - h / 2);
    bottom = Math.max(bottom, item.z + h / 2);
  }
  const w = Math.min(80, Math.max(20, right - left + 6, (bottom - top + 6) * 4 / 3));
  const h = w * 3 / 4;
  return {
    x: clamp((left + right - w) / 2, -40, 40 - w),
    z: clamp((top + bottom - h) / 2, -30, 30 - h),
    w, h
  };
}

function position(node, item, view) {
  node.style.left = (item.x - view.x) / view.w * 100 + '%';
  node.style.top = (item.z - view.z) / view.h * 100 + '%';
}

function place(node, item, view, buildings) {
  const [w, h] = footprint(item, buildings);
  position(node, item, view);
  node.style.width = w / view.w * 100 + '%';
  node.style.height = h / view.h * 100 + '%';
  node.classList.toggle('cm-top-edge', item.z - view.z < view.h * .13);
  node.classList.toggle('cm-left-edge', item.x - view.x < view.w * .045);
  node.classList.toggle('cm-right-edge', view.x + view.w - item.x < view.w * .045);
}

function route(move, view, buildings, showingBefore) {
  const {before, after, index} = move;
  const dx = after.x - before.x, dz = after.z - before.z;
  const overlay = element('div', 'cm-route');
  overlay.setAttribute('aria-hidden', 'true');
  if (!dx && !dz) return overlay;

  const line = element('span', 'cm-arrow');
  const end = showingBefore ? after : before;
  const length = Math.hypot(dx, dz);
  const ux = dx / length, uz = dz / length;
  function inset(item) {
    const [w, h] = footprint(item, buildings);
    return Math.min(length * .4, Math.min(w / Math.abs(ux), h / Math.abs(uz)) / 2 + .3);
  }
  const start = inset(before), finish = inset(after);
  position(line, {x: before.x + ux * start, z: before.z + uz * start}, view);
  line.style.width = (length - start - finish) / view.w * 100 + '%';
  line.style.transform = 'rotate(' + Math.atan2(dz, dx) + 'rad)';
  const ghost = element('span', 'cm-ghost ' + (showingBefore ? 'cm-after' : 'cm-before'));
  place(ghost, end, view, buildings);
  ghost.append(element('span', 'cm-badge', String(index)));
  overlay.append(line, ghost);
  return overlay;
}

function createMap(items, moves, view, buildings, side, select) {
  const before = side === 'before';
  const label = before ? 'Сейчас' : 'После переносов';
  const figure = element('figure', 'cm-panel cm-panel-' + side);
  const map = element('div', 'cm-map');
  map.setAttribute('aria-hidden', 'true');
  map.style.backgroundSize = 4 / view.w * 100 + '% ' + 4 / view.h * 100 + '%';
  map.style.backgroundPosition = -view.x / view.w * 100 + '% ' + -view.z / view.h * 100 + '%';
  const markers = new Map();
  for (const item of items) {
    const change = moves.get(item.instanceId);
    const building = buildings.get(item.buildingId);
    const marker = element('span', 'cm-object' + (change ? ' cm-changed cm-' + side : ''));
    place(marker, item, view, buildings);
    marker.title = (building?.name ?? item.buildingId) + ' · ' + coords(item);
    if (building?.icon) {
      const icon = element('img');
      icon.src = new URL(building.icon, import.meta.url);
      icon.alt = '';
      icon.draggable = false;
      const [w, h] = footprint(item, buildings);
      icon.style.width = (item.rotation % 180 ? h / w : 1) * 100 + '%';
      icon.style.height = (item.rotation % 180 ? w / h : 1) * 100 + '%';
      icon.style.transform = 'translate(-50%, -50%) rotate(' + item.rotation + 'deg)';
      marker.append(icon);
    }
    if (change) {
      marker.append(element('span', 'cm-badge', String(change.index)));
      marker.dataset.move = String(change.index);
      marker.onclick = () => select(item.instanceId);
      markers.set(item.instanceId, marker);
    }
    map.append(marker);
  }
  const heading = element('figcaption', '', label);
  figure.append(heading, map);
  let overlay;
  return {
    figure,
    paint(move) {
      for (const [id, marker] of markers) marker.classList.toggle('cm-selected', id === move.before.instanceId);
      overlay?.remove();
      overlay = route(move, view, buildings, before);
      map.append(overlay);
    }
  };
}

export function renderCompareMaps(root, beforeItems, afterItems, buildings) {
  const previous = new Map(beforeItems.map(item => [item.instanceId, item]));
  const moves = new Map();
  for (const after of afterItems) {
    const before = previous.get(after.instanceId);
    if (before && moved(before, after)) moves.set(after.instanceId, {before, after, index: moves.size + 1});
  }
  if (!moves.size) return;

  const section = element('section', 'cm-compare');
  const heading = element('h3', 'cm-heading', 'Переносы на карте');
  const description = element('p', 'cm-hint', 'Выбери постройку, чтобы увидеть исходное и новое место.');
  const controls = element('div', 'cm-switch');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Версия карты');
  const boards = element('div', 'cm-boards');
  const list = element('ol', 'cm-moves');
  const buttons = new Map();

  function select(id) {
    const move = moves.get(id);
    if (!move) return;
    for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === id));
    for (const map of maps) map.paint(move);
  }
  function showSide(side) {
    section.dataset.side = side;
    for (const button of controls.children) button.setAttribute('aria-pressed', String(button.dataset.side === side));
  }

  for (const [side, text] of [['before', 'Сейчас'], ['after', 'После переносов']]) {
    const button = element('button', '', text);
    button.type = 'button';
    button.dataset.side = side;
    button.onclick = () => showSide(side);
    controls.append(button);
  }

  const view = viewport([...beforeItems, ...afterItems], buildings);
  const maps = [
    createMap(beforeItems, moves, view, buildings, 'before', select),
    createMap(afterItems, moves, view, buildings, 'after', select)
  ];
  boards.append(...maps.map(map => map.figure));

  for (const [id, {before, after, index}] of moves) {
    const row = element('li');
    const button = element('button', 'cm-move');
    button.type = 'button';
    button.onclick = () => select(id);
    const details = element('span', 'cm-move-details');
    const name = buildings.get(before.buildingId)?.name ?? before.buildingId;
    const source = coords(before), target = coords(after);
    const rotation = before.rotation === after.rotation ? '' : ' · поворот ' + before.rotation + '° → ' + after.rotation + '°';
    const location = source === target ? source : source + ' → ' + target;
    details.append(element('strong', '', name), element('span', 'cm-coords', location + rotation));
    button.append(element('span', 'cm-move-number', String(index)), details);
    row.append(button);
    list.append(row);
    buttons.set(id, button);
  }

  const legend = element('div', 'cm-legend');
  legend.append(element('span', 'cm-key cm-key-before', 'Исходное место'), element('span', 'cm-key cm-key-after', 'Новое место'));
  section.append(heading, description, controls, boards, legend, list);
  root.append(section);
  showSide('before');
  select(moves.keys().next().value);
  return {select};
}
