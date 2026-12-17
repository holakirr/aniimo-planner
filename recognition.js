import {atlasPixels} from './portrait-atlas.js';
import {boxCrop,boxFrame,markOverlap} from './box-overlap.js';
import {materialSamples,additionalMatches} from './inventory-match.js';
import {highlightedGap,inBox,portraitSamples,regularBox} from './portrait-match.js';
import {faceTemplates,groupPortraits,boxPortraits,inventorySlots,stripReading} from './inventory-grid.js';
import {stockLabel} from './stock-count.js';
const types = {pets:'Анимо', buildings:'Постройки', stock:'Ресурсы'};
const asset = path => new URL(path, import.meta.url).href;
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const maxMatches = 60;
let catalogPromise;
const templates = new Map();

async function json(path) {
  const response = await fetch(asset(path));
  if (!response.ok) throw new Error('Справочник недоступен');
  return response.json();
}

function loadCatalog() {
  if (!catalogPromise) {
    catalogPromise = Promise.all([json('pets.json'), json('buildings.json'), json('progression.json')])
      .then(([pets, catalog, progression]) => [
        ...pets.map(pet => ({type:'pets', id:pet.id, name:pet.name + ' · ' + pet.form, image:pet.image})),
        ...catalog.buildings.map(b => ({type:'buildings', id:b.id, name:b.name, image:b.icon, levels:b.levels.map(l => l.level)})),
        ...Object.entries(progression.items).map(([id, item]) =>
          ({type:'stock', id, name:item.name, image:item.art ? 'assets/materials/' + id + '.webp' : null})),
      ]).catch(error => {catalogPromise = undefined; throw error;});
  }
  return catalogPromise;
}

function canvas(width, height) {
  const node = document.createElement('canvas');
  node.width = width;
  node.height = height;
  return node;
}

function imageData(image, width, height) {
  const context = canvas(width, height).getContext('2d', {willReadFrequently:true});
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

function bounds({data, width, height}) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 180) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  return {left, top, width:right - left + 1, height:bottom - top + 1};
}

async function makeTemplate(entry) {
  let pixels=entry.type==='pets'?await atlasPixels(entry):null;
  let image;
  if(!pixels){
    image=new Image();
    image.src=asset(entry.image);
    await image.decode();
    const scale=80/Math.max(image.naturalWidth,image.naturalHeight);
    pixels=imageData(image,Math.max(1,Math.round(image.naturalWidth*scale)),Math.max(1,Math.round(image.naturalHeight*scale)));
  }
  const {width,height}=pixels;
  const original = describeTemplate(entry,pixels);
  if(original && entry.type==='pets') original.portraits=portraitSamples(pixels);
  const square = Math.abs(Math.log(width / height)) > .065
    ? describeTemplate(entry, image?imageData(image,80,80):await atlasPixels(entry,'square')) : null;
  return [original, square].filter(Boolean);
}

function describeTemplate(entry, source) {
  const box = bounds(source);
  if (box.width < 5 || box.height < 5) return null;
  const points = [];
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 7; col++) {
      const x = Math.round(box.left + (col + .5) * (box.width - 1) / 7);
      const y = Math.round(box.top + (row + .5) * (box.height - 1) / 7);
      const pixels = [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => ((y + dy) * source.width + x + dx) * 4));
      if (x < 1 || y < 1 || x >= source.width - 1 || y >= source.height - 1
        || pixels.some(i => source.data[i + 3] < 225)) continue;
      const rgb = [0, 1, 2].map(channel => Math.round(pixels.reduce((sum, i) => sum + source.data[i + channel], 0) / 9));
      const texture = pixels.reduce((sum, i) => sum + rgb.reduce((diff, color, c) =>
        diff + Math.abs(color - source.data[i + c]), 0), 0);
      points.push({x:(x - box.left) / (box.width - 1), y:(y - box.top) / (box.height - 1), rgb, texture});
    }
  }
  if (points.length < 6) return null;
  // Put stable, spatially separated color checks first to reject most positions quickly.
  const sorted = [points.sort((a, b) => a.texture - b.texture)[0]];
  while (sorted.length < Math.min(points.length, 22)) {
    const priority = point => Math.min(...sorted.map(other => Math.hypot(point.x - other.x, point.y - other.y)
      + point.rgb.reduce((diff, value, i) => diff + Math.abs(value - other.rgb[i]), 0) / 1250))
      - point.texture / 6000;
    const next = points.filter(point => !sorted.includes(point)).reduce((a, b) => priority(a) >= priority(b) ? a : b);
    sorted.push(next);
  }
  const average = [0,1,2].map(channel => sorted.reduce((sum, point) => sum + point.rgb[channel], 0) / sorted.length);
  const variation = sorted.reduce((sum, point) => sum + point.rgb.reduce((diff, channel, index) =>
    diff + Math.abs(channel - average[index]), 0), 0) / (sorted.length * 3);
  const centerX=(source.width/2-box.left)/box.width,centerY=(source.height/2-box.top)/box.height;
  return {entry,centerX,centerY,faces:entry.type==="pets"?faceTemplates(source):null, ratio:box.width / box.height, points:sorted, threshold:Math.min(15, variation * .66)};
}

function template(entry) {
  if (!templates.has(entry.image)) templates.set(entry.image, makeTemplate(entry).catch(() => null));
  return templates.get(entry.image);
}

// The review shows up to four suggestions per row. Reuse the already
// decoded box pixels instead of fetching the original portraits again.
const thumbnails=new Map();
async function thumbnail(entry){
  if(!thumbnails.has(entry.image)){
    thumbnails.set(entry.image,atlasPixels(entry).then(pixels=>{
      if(!pixels)return asset(entry.image);
      const {width,height,data}=pixels;
      const tile=canvas(width,height);
      tile.getContext('2d').putImageData(new ImageData(data,width,height),0,0);
      return tile.toDataURL();
    }).catch(()=>asset(entry.image)));
  }
  return thumbnails.get(entry.image);
}

function distance(data, offset, rgb) {
  return Math.abs(rgb[0] - data[offset]) + Math.abs(rgb[1] - data[offset + 1]) + Math.abs(rgb[2] - data[offset + 2]);
}

function sampleOffsets(reference, width, height, stride) {
  return reference.points.map(({x,y,rgb}) => ({
    offset:(Math.round(y * (height - 1)) * stride + Math.round(x * (width - 1))) * 4, rgb,
  }));
}

function scanScale(source, references, size, matches) {
  const {data, width:stride, height:rows} = source;
  const step = Math.max(2, Math.round(size / 29));
  for (const reference of references) {
    const width = Math.round(size * Math.min(reference.ratio, 1));
    const height = Math.round(size * Math.min(1 / reference.ratio, 1));
    if (width > stride || height > rows || Math.min(width, height) < 9) continue;
    const samples = sampleOffsets(reference, width, height, stride);
    const a = samples[0], b = samples[1], c = samples[2], d = samples[3];
    for (let y = 0; y <= rows - height; y += step) {
      for (let x = 0; x <= stride - width; x += step) {
        const base = (y * stride + x) * 4;
        const first = distance(data, base + a.offset, a.rgb);
        if (first > 95) continue;
        const quick = first + distance(data, base + b.offset, b.rgb) + distance(data, base + c.offset, c.rgb)
          + distance(data, base + d.offset, d.rgb);
        if (quick > 250) continue;
        let error = quick;
        for (let i = 4; i < samples.length; i++) {
          const point = samples[i];
          error += distance(data, base + point.offset, point.rgb);
        }
        const score = error / (samples.length * 3);
        if (score > reference.threshold + 8) continue;
        matches.push({reference, entry:reference.entry, score, x, y, width, height});
      }
    }
  }
}

function refine(source, match) {
  const {reference} = match;
  const {data, width:stride, height:rows} = source;
  const range = Math.max(2, Math.round(Math.max(match.width, match.height) / 22));
  let best = match;
  for (let size = Math.max(match.width, match.height) - range; size <= Math.max(match.width, match.height) + range; size++) {
    const width = Math.round(size * Math.min(reference.ratio, 1));
    const height = Math.round(size * Math.min(1 / reference.ratio, 1));
    const samples = sampleOffsets(reference, width, height, stride);
    for (let y = Math.max(0, match.y - range); y <= Math.min(rows - height, match.y + range); y++) {
      for (let x = Math.max(0, match.x - range); x <= Math.min(stride - width, match.x + range); x++) {
        const base = (y * stride + x) * 4;
        let error = 0;
        for (const point of samples) error += distance(data, base + point.offset, point.rgb);
        const score = error / (samples.length * 3);
        if (score < best.score) best = {...match, x, y, width, height, score};
      }
    }
  }
  return best;
}

function overlaps(a, b) {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const intersection = width * height;
  return intersection / Math.min(a.width * a.height, b.width * b.height) > .58;
}

function slotMatches(source,strip,references) {
  const cx=strip.left+strip.width/2, cy=strip.top-strip.width/2;
  const best=new Map();
  for(const reference of references) {
    if(reference.entry.type!=='stock') continue;
    for(let size=Math.round(strip.width*.48);size<=strip.width;size++) {
      const width=Math.round(size*Math.min(1,reference.ratio));
      const height=Math.round(size*Math.min(1,1/reference.ratio));
      const offsets=sampleOffsets(reference,width,height,source.width);
      for(let x=Math.round(cx-width/2)-2;x<=cx-width/2+2;x++)
        for(let y=Math.round(cy-height/2)-2;y<=cy-height/2+2;y++) {
          if(x<0 || y<0 || x+width>source.width) continue;
          let total=0;
          for(const {offset,rgb} of offsets) {
            total+=distance(source.data,4*(y*source.width+x)+offset,rgb);
            if(total>30*offsets.length*3) break;
          }
          const score=total/(offsets.length*3);
          const entry=reference.entry;
          if(score<(best.get(entry.id)?.score??30)) best.set(entry.id,{entry,score});
        }
    }
  }
  return [...best.values()].sort((a,b)=>a.score-b.score);
}

async function recognize(file, catalog, category, valid, update, framesSeen, map=false, boxVideo=false) {
  const bitmap = await createImageBitmap(file);
  let source;
  try {
    const scale = Math.min(1, (map ? 1600 : 680) / Math.max(bitmap.width, bitmap.height));
    source = imageData(bitmap, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  } finally { bitmap.close(); }

  // The same screenshot can have different file metadata. For box batches
  // also compare every pixel of the frame used by the matcher.
  if(framesSeen) {
    const hash=await crypto.subtle.digest('SHA-256',source.data);
    const key=source.width+'x'+source.height+':'+new Uint8Array(hash).join('.');
    if(framesSeen.has(key))return {duplicate:true};
    framesSeen.add(key);
  }
  const boxes=category==='buildings' ? [] : boxPortraits(source).slice(0,maxMatches);
  const {slots,split}=(!category || category==='stock') ? inventorySlots(source) : {slots:[],split:false};
  if(boxes.length && category==='stock' && !slots.length) return {source,picked:[]};
  const entries = catalog.filter(entry => entry.image && (!category || entry.type === category));
  const references = [];
  for (let start = 0; start < entries.length; start += 24) {
    if (!valid()) return null;
    const batch = await Promise.all(entries.slice(start, start + 24).map(template));
    references.push(...batch.filter(Boolean).flat());
  }
  if(slots.length) {
    const extra=await materialSamples(catalog);
    const original=await createImageBitmap(file);
    try {
      const picked=[],unknown=[];
      for(const strip of slots.slice(0,maxMatches)) {
        if(!valid()) return null;
        const options=slotMatches(source,strip,references);
        const candidates=additionalMatches(source,strip,extra);
        const reading=stripReading(original,source,strip);
        const [icon,runner]=options;
        const [extraIcon,extraRunner]=candidates;
        // Seed bags have identical silhouettes. Their central emblems carry
        // the evidence, so require a distinct lead amongst bag signatures.
        const detailed=extraIcon && extraIcon.score<23 &&
          (extraRunner?.score??35)-extraIcon.score>=1.8 && extraIcon.score+2<(icon?.score??30);
        const best=detailed ? extraIcon : icon;
        // Gold tiles can show a mutated crop with the same silhouette as
        // its ordinary counterpart. Never credit those as regular produce.
        const corner=4*((strip.top-strip.width+4)*source.width+strip.left+4);
        const [r,g,b]=source.data.subarray(corner,corner+3);
        const rare=r>180 && g>110 && r-g>22 && g-b>45;
        const margin=best && Math.max(2,Math.min(6,best.score*.22));
        // A blue tile cannot confirm a premium (crowned) variant.
        const blue=b-r>55 && g-r>20;
        // Bread shares the same loaf art at both qualities. On blue tiles
        // use the ordinary item only when the loaf itself is a strong match.
        const ordinary=blue && best?.entry.id==='4020067' && best.score<12
          ? catalog.find(item=>item.type==='stock' && item.id==='4010053') : null;
        const premiumMismatch=blue && best?.entry.id.startsWith('4020') && !ordinary;
        if(!rare && !premiumMismatch && (detailed || (best && best.score<22 && (runner?.score??30)-best.score>=margin))) {
          picked.push({...best,entry:ordinary||best.entry,x:strip.left,y:strip.top-strip.width,width:strip.width,height:strip.width,reading});
        } else {
          unknown.push({x:strip.left,y:strip.top-strip.width,width:strip.width,height:strip.width,reading,
            entry:{type:'stock'},manual:true});
        }
        await pause();
      }
      // Keep uncertain tiles available for review. A second whole-image
      // search would bypass the checks for rare and premium variants.
      return {source,picked,split,unknown,unmatched:slots.length-picked.length};
    } finally {original.close();}
  }
  if(!category || category==='pets') {
    const regular=await regularBox(source,references,valid,boxes);
    if(!valid()) return null;
    // Storage tabs at the sides can have the same badge as a real portrait.
    const center=regular[0]?.center??source.width/2;
    const central=boxes.filter(b=>Math.abs(b.x+b.width/2-center)<=source.height*.37);
    if(regular.length>=4 && regular.length>=central.length*.75) {
      const groups=new Map();
      for(const box of regular) {
        const entry=box.identity;
        if(!groups.has(entry.id)) groups.set(entry.id,{...box,entry,boxes:[]});
        groups.get(entry.id).boxes.push(box);
      }
      for(const box of boxes) {
        if(inBox(box,source,regular[0].origin,regular[0].shift,center) && !regular.some(b=>overlaps(b,box))) {
          const [unknown]=groupPortraits(source,[box],references,[]);
          groups.set(box,unknown);
        }
      }
      if(boxVideo){
        const gap=highlightedGap(source,regular[0],[...groups.values()].flatMap(m=>m.boxes));
        if(gap){
          gap.needsReview=true;
          groups.set(gap,groupPortraits(source,[gap],references,[])[0]);
        }
      }
      return {source,picked:[...groups.values()]};
    }
    // A close-up of the same page or a character menu may contain plenty
    // of portraits. Only auto-import a grid with verified slot geometry.
    if(boxVideo)return {source,picked:[]};
  }
  const matches = [];
  const limit = Math.min(map ? 150 : 230, Math.round(Math.max(source.width, source.height) * .64));
  for (let size = 14; size <= limit; size = Math.max(size + 1, Math.round(size * 1.065))) {
    if (!valid()) return null;
    update('Ищем иконки разных размеров…');
    await pause();
    scanScale(source, references, size, matches);
    if (matches.length > 20000) {
      matches.sort((a, b) => a.score - b.score);
      matches.length = 10000;
    }
  }
  const shortlist = new Map();
  const quality = match => match.score + 48 / Math.max(match.width, match.height);
  for (const match of matches.sort((a,b) => quality(a) - quality(b))) {
    const batch = shortlist.get(match.entry.type) ?? [];
    if (batch.length >= 400) continue;
    if (!batch.some(other => other.reference === match.reference
      && Math.abs(other.x - match.x) <= 3 && Math.abs(other.y - match.y) <= 3
      && Math.abs(other.width - match.width) <= 4 && Math.abs(other.height - match.height) <= 4)) {
      batch.push(match);
      shortlist.set(match.entry.type, batch);
    }
  }
  const refined = [...shortlist.values()].flat().map(match => refine(source, match))
    .filter(match => match.score <= Math.min(match.entry.type === 'buildings' ? 15 : 12, match.reference.threshold));
  const picked = [];
  for (const match of refined.sort((a,b) => a.score - b.score || b.width * b.height - a.width * a.height)) {
    if (picked.length >= maxMatches) break;
    if (!picked.some(other => overlaps(match, other))) picked.push(match);
  }
  picked.sort((a,b) => a.y - b.y || a.x - b.x);
  if(boxes.length && (!category || category==='pets')) {
    const groups=groupPortraits(source,boxes,references,picked);

    return {source,picked:groups};
  }
  const stock = picked.filter(match => match.entry.type === 'stock');
  if (stock.length && valid()) {
    update('Читаем количество ресурсов…');
    const original = await createImageBitmap(file);
    try {
      for (const [i, match] of stock.entries()) {
        if (i % 6 === 0) await pause();
        if (!valid()) return null;
        match.reading = stockLabel(original, source, match);
      }
    } finally { original.close(); }
  }
  return {source, picked};
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action) {
  const node = el('button', text);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function label(title, input) {
  const node = el('label', '', 'recognition-field');
  node.append(el('span', title), input);
  return node;
}

function numeric(title, min, step = 1) {
  const input = el('input');
  input.type = 'number';
  input.required = true;
  input.step = step;
  if (min !== null) input.min = min;
  return [label(title, input), input];
}

function screenshot(source, match) {
  const crop = canvas(match.width, match.height);
  crop.getContext('2d').putImageData(match.crop || source, match.crop ? 0 : -match.x, match.crop ? 0 : -match.y);
  crop.className = 'recognition-crop';
  crop.setAttribute('aria-label', 'Фрагмент скриншота');
  crop.setAttribute('role', 'img');
  return crop;
}

export function renderRecognition(root, {onResult, mode, existing=new Set(), boxVideo=false}) {
  if (!document.querySelector('link[data-recognition-style]')) {
    const style = el('link');
    style.rel = 'stylesheet';
    style.href = asset('recognition.css');
    style.dataset.recognitionStyle = '';
    document.head.append(style);
  }
  let request = 0;
  let catalog;
  const rows = new Set();
  const section = el('section', '', 'recognition');
  const status = el('p', 'Загружаем справочники…', 'recognition-status');
  status.setAttribute('role', 'status');
  const form = el('form');
  const toolbar = el('div', '', 'recognition-toolbar');
  const file = el('input');
  file.type = 'file';
  file.multiple = true;
  file.accept = 'image/png,image/jpeg,image/webp';
  const category = el('select');
  category.add(new Option('Все категории', ''));
  for (const [type, name] of Object.entries(types)) category.add(new Option(name, type));
  const preview = el('details', '', 'recognition-preview');
  preview.hidden = true;
  const review = el('div', '', 'recognition-rows');
  const skipped=el('details','','stock-skipped');
  skipped.hidden=true;
  const add = button('Добавить строку', () => addRow(null, null, category.value || 'pets'));
  const scan = button('Распознать', run);
  const submit = el('button', 'Передать проверенные данные', 'primary');
  submit.type = 'submit';
  submit.disabled = true;
  scan.disabled = add.disabled = true;
  toolbar.append(label('Скриншоты', file), label('Что искать', category), scan);
  const overlap=el('div','','box-overlap');
  overlap.hidden=true;
  const confirmed=el('input');
  confirmed.type='checkbox';
  const notice=el('span');
  const approval=el('label');
  approval.append(confirmed, ' Я сверил совпадения и выбрал нужные карточки');
  overlap.append(notice,approval);
  form.append(toolbar, status, preview, skipped, overlap, review, add, submit);
  section.append(el('h2', 'Распознавание скриншотов'),
    el('p', 'До пяти снимков во всех категориях, до 50 в режиме «Анимо». Для склада выбери «Ресурсы». Оставь видимыми целые числа под значками. Повторы одного ресурса не суммируются. Снимки остаются в браузере.'),
    el('p', 'Для коллекции выбери «Анимо» и открой бокс с видимыми портретами. Загружай кадры по порядку. Повтор одного файла пропускаем. У карточек нет ID, поэтому проверь совпадения при прокрутке.'), form);
  let detectedPortraits=0;
  const accepted=el('details','','flow-accepted');
  if(mode){
    category.value=mode;
    submit.hidden=true;
    toolbar.remove();
    section.replaceChildren(form);
    review.after(accepted);
    form.onsubmit=e=>e.preventDefault();
  }
  root.replaceChildren(section);

  function addRow(match, source, type, number, group = []) {
    const row = el('div', '', 'recognition-row');
    if (number) row.append(el('strong', 'Снимок ' + number));
    if (match && !match.boxes) row.append(screenshot(source, match));
    if (group.length) {
      const evidence = el('div', '', 'recognition-evidence');
      for (const item of group) {
        const sample = el('div');
        sample.append(el('small', 'Снимок ' + item.number), item.match.reading.label);
        evidence.append(sample);
      }
      row.append(evidence);
    }
    const chooser = el('select');
    for (const [id, name] of Object.entries(types)) chooser.add(new Option(name, id));
    chooser.value = type;
    if(mode)chooser.disabled=true;
    const choice = el('select');
    choice.required = true;
    const fields = el('div', '', 'recognition-fields');
    const entry = () => catalog.find(item => item.type === chooser.value && item.id === choice.value);
    let inputs;
    const selectedPets=[];
    if (match?.boxes) {
      chooser.disabled=true;
      const portraits=el('div','','box-portraits');
      const heading=el('strong');
      const options=el('div','','box-options');
      const selection=()=>{
        const n=selectedPets.filter(input=>input.checked).length;
        heading.textContent='Выбрано '+n+' из '+selectedPets.length+' · одна форма на группу';
        choice.disabled=!n;
        choice.required=Boolean(n);
        for(const input of fields.querySelectorAll('input')) input.disabled=!n;
      };
      for(const [index,box] of match.boxes.entries()) {
        const input=el('input');
        input.type='checkbox';
        input.checked=!box.repeat && !box.needsReview;
        input.setAttribute('aria-label','Включить анимо '+(index+1)+' в группу');
        input.onchange=selection;
        selectedPets.push(input);
        const tile=el('label');
        if(box.previous) {
          tile.className='box-pair';
          tile.append(el('small','Снимок '+box.previous.number),screenshot(null,box.previous));
          input.setAttribute('aria-label','Добавить также карточку со снимка '+box.number+', номер '+(index+1));
        }
        if(box.needsReview && !box.repeat)tile.append(el('small','Рамка перекрывает портрет. Чтобы добавить анимо, отметь его и выбери форму.'));
        if(box.origin) tile.append(el('small',box.origin));
        tile.append(screenshot(source,box),input);
        portraits.append(tile);
      }
      for(const pet of match.suggestions) {
        const pick=button('',()=>{
          if(!selectedPets.some(input=>input.checked)) return;
          choice.value=pet.id;
          choice.dispatchEvent(new Event('input',{bubbles:true}));
          drawFields();
        });
        const image=el('img');
        thumbnail(pet).then(src=>{image.src=src;});
        image.alt='';
        pick.append(image,el('span',pet.name));
        options.append(pick);
      }
      row.append(heading,portraits);
      if(match.boxes.length>1) {
        row.append(button('Разделить на карточки',()=>{
          for(const [i,box] of match.boxes.entries()) if(selectedPets[i].checked) {
            addRow({...match,splitByUser:true,boxes:[{...box,repeat:false}],entry:entry()||{type:'pets'}},source,'pets',number);
          }
          remove.click();
        }));
      }
      row.append(el('small','Похожие анимо. Выбери форму здесь или в списке.'),options);
      selection();
    }
    function drawFields() {
      const values = entry();
      fields.replaceChildren();
      row.classList.remove('recognition-uncertain');
      inputs = {};
      if (!values) return;
      if (chooser.value === 'buildings') {
        const level = el('select');
        level.required = true;
        level.add(new Option('Выбери уровень', ''));
        for (const value of values.levels) level.add(new Option(String(value), String(value)));
        inputs.level = level;
        fields.append(label('Уровень', level));
        const rotation = el('select');
        rotation.required = true;
        rotation.add(new Option('Выбери поворот', ''));
        for (const angle of [0, 90, 180, 270]) rotation.add(new Option(angle + '°', String(angle)));
        inputs.rotation = rotation;
        fields.append(label('Поворот', rotation));
        for (const axis of ['x','z']) {
          const [field, input] = numeric(axis.toUpperCase(), null, .25);
          inputs[axis] = input;
          fields.append(field);
        }
      } else {
        const pet = chooser.value === 'pets';
        const [field, input] = numeric(pet ? 'Уровень' : 'Количество', pet ? 1 : 0);
        if (pet) {
          input.required=false;
          input.placeholder='Не указан';
          if(selectedPets.length>1) return;
        } else {
          input.max = 999999999;
          if (group.length && (match.manual || values.id === match.entry.id)) {
            const counts = new Set(group.map(item => item.match.reading.count));
            const [value] = counts;
            if (counts.size === 1 && value !== null) {
              input.value = String(value);
              field.append(el('small', group.length > 1 ? 'Совпало на всех фрагментах' : 'Проверь число'));
            } else {
              row.classList.add('recognition-uncertain');
              field.append(el('small', counts.size > 1 ? 'Сверь фрагменты и укажи остаток' : 'Введи остаток со снимка'));
              for (const count of counts) if (count !== null) {
                fields.append(button('Взять ' + count, () => {
                  input.value = String(count);
                  input.dispatchEvent(new Event('input',{bubbles:true}));
                }));
              }
            }
          }
        }
        inputs[pet ? 'level' : 'quantity'] = input;
        fields.append(field);
      }
    }
    function choices(id) {
      choice.replaceChildren(new Option('Выбери совпадение', ''));
      for (const item of catalog.filter(item => item.type === chooser.value)) {
        choice.add(new Option(item.name, item.id));
      }
      choice.value = id ?? '';
      drawFields();
    }
    chooser.onchange = () => choices();
    choice.onchange = drawFields;
    choices(match?.entry.id);
    if(mode==='pets' && match){
      if(!match.splitByUser && existing.has(choice.value)){
        row.prepend(el('strong','Такая форма уже есть. Отметь только новых анимо.'));
        for(const input of selectedPets)input.checked=false;
        if(selectedPets.length)selectedPets[0].onchange();
        else choices();
      }
      if(!match.boxes || existing.has(match.entry.id) ||
        match.boxes.some(b=>b.previous || b.needsReview || !(b.margin>9)))row.dataset.check='true';
    }
    const record = {manual:!match, entry, origins:()=>selectedPets.length
      ? match.boxes.filter((_,i)=>selectedPets[i].checked).map(box=>box.origin)
      : [null], count:()=>selectedPets.length ? selectedPets.filter(i=>i.checked).length : 1, values:() => Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, key==='level' && input.value==='' ? null : Number(input.value)]))};
    const remove = button('Убрать', () => {
      rows.delete(record);
      row.remove();
      if(!overlap.hidden && !review.querySelector('.box-pair')) {
        overlap.hidden=true;
        confirmed.required=false;
      }
      if(match?.manual) match.trigger.disabled=false;
      submit.disabled = !rows.size;
    });
    if(!mode && !match?.boxes) row.append(label('Категория', chooser));
    row.append(label(match?.boxes?'Форма анимо':'Совпадение', choice), fields, remove);
    review.append(row);
    rows.add(record);
    submit.disabled = false;
    return choice;
  }

  async function run() {
    const selected = Array.from(file.files);
    if (!selected.length) {
      status.textContent = 'Выбери PNG, JPEG или WebP.';
      return;
    }
    const limit=category.value==='pets' ? 50 : 5;
    if (selected.length > limit || selected.some(image => image.size > 20 * 1024 * 1024)) {
      status.textContent = 'Можно выбрать до '+limit+' изображений по 20 МБ каждое.';
      return;
    }
    if (!mode && rows.size && !window.confirm('Заменить текущие строки распознавания?')) return;
    const id = ++request;
    const valid = () => id === request && section.isConnected;
    skipped.inert = review.inert = true;
    scan.disabled = add.disabled = submit.disabled = file.disabled = category.disabled = true;
    const update = text => { if (valid()) status.textContent = text; };
    let current = 1;
    update('Загружаем иконки из справочника…');
    try {
      const images = [], seen = new Set(), previews = document.createDocumentFragment();
      const frames=[];
      const framesSeen=category.value==='pets' && selected.length>1 ? new Set() : null;
      let count = 0, repeated = 0, possible = 0;
      for (const [index, image] of selected.entries()) {
        const number = index + 1;
        current = number;
        const progress = text => update('Снимок ' + number + ' из ' + selected.length + '. ' + text);
        if (selected.length > 1) {
          const key = new Uint8Array(await crypto.subtle.digest('SHA-256', await image.arrayBuffer())).join('.');
          if (!valid()) return;
          if (seen.has(key)) { repeated++; continue; }
          seen.add(key);
        }
        const result = await recognize(image, catalog, category.value, valid, progress, framesSeen, false, boxVideo);
        if (!result || !valid()) return;
        if(result.duplicate){repeated++;continue;}
        const full = canvas(result.source.width, result.source.height);
        full.getContext('2d').putImageData(result.source, 0, 0);
        const found=result.picked.reduce((n,m)=>n+(m.boxes?.length??1),0);
        const title = 'Снимок ' + number + ' · найдено ' + found;
        full.setAttribute('role', 'img');
        full.setAttribute('aria-label', title);
        if(selected.length>5) {
          const small=canvas(Math.ceil(full.width/2),Math.ceil(full.height/2));
          small.getContext('2d').drawImage(full,0,0,small.width,small.height);
          small.setAttribute('role','img');
          small.setAttribute('aria-label',title);
          previews.append(el('p',title),small);
          full.width=0;
        } else previews.append(el('p', title), full);
        // Number detected portraits before grouping. Do not retain any image data in storage.
        const boxes=result.picked.flatMap(m=>m.boxes||[]);
        boxes.sort((a,b)=>a.y-b.y || a.x-b.x);
        for(let i=0;i<boxes.length;){
          let end=i+1;
          while(end<boxes.length && boxes[end].y-boxes[i].y<boxes[i].height*.4) end++;
          boxes.slice(i,end).sort((a,b)=>a.x-b.x).forEach((box,k)=>{
            box.origin='Снимок '+number+' · портрет '+(i+k+1);
          });
          i=end;
        }
        if(boxes.length && selected.length>1) {
          const frame=boxFrame(result.source,result.picked,number);
          possible+=markOverlap(frames,frame);
          frames.push(frame);
        }
        if(category.value==='pets' && selected.length>1) {
          for(const match of result.picked) if(!match.boxes) match.crop=boxCrop(result.source,match);
          result.source=null;
        }
        images.push({...result, number});
        count += found;
      }
      if(boxVideo && !count){
        update('Не нашёл сетку бокса. Покажи страницу целиком без увеличения и задержись на ней на секунду.');
        return false;
      }
      const unknown=images.flatMap(image=>(image.unknown||[]).map(match=>({match,number:image.number,source:image.source})));
      if(count || unknown.length || !rows.size) {
        skipped.hidden=!unknown.length;
        skipped.open=false;
        skipped.replaceChildren(el('summary','Указать предмет вручную ('+unknown.length+')'));
        const grid=el('div','','stock-fragments');
        for(const item of unknown) {
          const {source,match,number}=item;
          const choose=button('',()=>{
            const choice=addRow(match,source,'stock',null,[item]);
            choose.disabled=true;
            choice.focus();
          });
          match.trigger=choose;
          const copy=match.reading.label.cloneNode(false);
          copy.getContext('2d').drawImage(match.reading.label,0,0);
          choose.append(screenshot(source,match),copy,el('span','Снимок '+number+' · выбрать'));
          grid.append(choose);
        }
        skipped.append(grid);
        preview.replaceChildren(el('summary', 'Посмотреть снимки (' + images.length + ')'), previews);
        preview.hidden = false;
        preview.open = !count;
      }
      if (!count && !unknown.length) {
        update('Совпадений нет. Попробуй более крупные значки или добавь строки вручную.' +
          (rows.size ? ' Прежние строки сохранены.' : ''));
        return;
      }
      overlap.hidden=!possible;
      confirmed.required=Boolean(possible);
      confirmed.checked=false;
      const repeats=images.flatMap(image=>image.picked).reduce((n,m)=>n+(m.boxes?.filter(b=>b.repeat).length||0),0);
      notice.textContent='При распознавании пропущено повторов · '+repeats+'. Спорных совпадений · '+(possible-repeats)+'. В каждой паре сверху показана предыдущая карточка. Оставь флажок, если нижнюю нужно добавить отдельно.';
      review.replaceChildren();
      rows.clear();
      const groups = new Map();
      const forms=new Map();
      for (const {source, picked, number} of images) {
        for (const match of picked) {
          if(match.boxes && frames.length>1 && match.entry.id) {
            if(!forms.has(match.entry.id)) forms.set(match.entry.id,{...match,boxes:[]});
            forms.get(match.entry.id).boxes.push(...match.boxes);
            continue;
          }
          if (!match.reading) {
            addRow(match, source, match.entry.type, selected.length > 1 ? number : null);
            continue;
          }
          if (!groups.has(match.entry.id)) groups.set(match.entry.id, []);
          groups.get(match.entry.id).push({match, source, number});
        }
      }
      for(const match of forms.values()) addRow(match,null,'pets');
      for (const group of groups.values()) {
        addRow(group[0].match, group[0].source, 'stock', null, group);
      }
      const uncertain = [...review.querySelectorAll('.recognition-uncertain')];
      review.prepend(...review.querySelectorAll('.recognition-row:has(.box-pair)'));
      review.prepend(...uncertain);
      if(mode){
        const sure=el('div','','recognition-rows');
        for(const row of [...review.children]){
          if(!row.dataset.check && !row.querySelector('.box-pair,:invalid') &&
             !row.classList.contains('recognition-uncertain'))sure.append(row);
        }
        accepted.hidden=!sure.children.length;
        accepted.replaceChildren(el('summary','Остальные совпадения'),sure);
        skipped.open=!skipped.hidden;
      }
      const splitImages=images.filter(i=>i.split).map(i=>i.number);
      const unmatched=images.reduce((n,image)=>n+(image.unmatched||0),0);
      const portraits=images.flatMap(image=>image.picked).reduce((n,m)=>n+(m.boxes?.length||0),0);
      const empty = images.filter(image => !image.picked.length).map(image => image.number);
      if(boxVideo){
        detectedPortraits=portraits;
        const obscured=images.flatMap(image=>image.picked).reduce((n,m)=>n+m.boxes.filter(b=>b.needsReview && !b.repeat).length,0);
        const checked=section.querySelectorAll('.box-portraits input:checked').length;
        update('Всего портретов '+portraits+' с учётом повторов. Автоматически выбрано '+checked+'.'+
          (empty.length ? ' Пропущено кадров без распознанной сетки бокса: '+empty.length+' (№ '+empty.join(', ')+').' : '')+
          (repeated ? ' Пропущено одинаковых кадров: '+repeated+'.' : '')+
          (obscured ? ' Портретов под рамкой: '+obscured+'. Отметь нужные вручную.' : '')+
          (possible ? ' Сверь пары и подтверди выбор флажком.' : ' Проверь формы и убери повторы.'));
        return true;
      }
      update((portraits ? (possible
        ? 'На кадрах '+portraits+' портретов. Автоматически отмечено для импорта — '+section.querySelectorAll('.box-portraits input:checked').length+'. Проверь совпадения перед сохранением.'
        : 'Всего портретов '+portraits+'. Проверь группы и убери повторы. Боевая сила под портретом не определяет уровень.') :
        'Найдено совпадений: ' + count + '. Сверь значки и числа перед передачей.') +
        (groups.size ? ' Ресурсов — ' + groups.size + '. Требуют ввода — ' + uncertain.length + '.' : '') +
        (splitImages.length ? ' Склад справа, рюкзак слева пропущен. Снимки — '+splitImages.join(', ')+'.' : '') +
        (unmatched ? ' Проверь пропущенные ячейки на снимках — ' + unmatched + '.' : '') +
        (repeated ? ' Пропущено одинаковых снимков ' + repeated + '.' : '') +
        (empty.length ? ' Без совпадений — ' + empty.join(', ') + '.' : '') +
        (images.some(image => image.picked.reduce((n,m)=>n+(m.boxes?.length??1),0) >= maxMatches) ? ' Достигнут лимит в 60 значков на снимок. Выбери одну категорию или обрежь снимок.' : ''));
      return true;
    } catch {
      update('Не удалось прочитать снимок ' + current + '. Замени его и повтори распознавание.' + (rows.size ? ' Прежние строки сохранены.' : ''));
    } finally {
      if (valid()) {
        skipped.inert = review.inert = false;
        scan.disabled = add.disabled = file.disabled = category.disabled = false;
        submit.disabled = !rows.size;
      }
    }
  }

  function collect() {
    const result = {pets:[], buildings:[], stock:{}};
    for (const row of rows) {
      if(!row.count()) continue;
      const {id, type} = row.entry();
      const values = row.values();
      if (!Object.values(values).every(number => Math.abs(number) <= Number.MAX_SAFE_INTEGER / 4)) {
        status.textContent = 'Проверь слишком большое число в одной из строк.';
        return;
      }
      if (type === 'pets') for(const origin of row.origins()) result.pets.push({formId:id, level:values.level??null,origin});
      if (type === 'buildings') result.buildings.push({buildingId:id, ...values});
      if (type === 'stock') {
        if (Object.hasOwn(result.stock, id)) {
          status.textContent = 'Оставь одну строку для каждого ресурса и введи общее количество.';
          return;
        }
        result.stock[id] = values.quantity;
      }
    }
    if(!mode && !result.pets.length && !result.buildings.length && !Object.keys(result.stock).length) {
      status.textContent='Выбери хотя бы одну карточку.';
      return;
    }
    return result;
  }

  if(!mode)form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || !rows.size) return;
    const result=collect();
    if(!result)return;
    scan.disabled = add.disabled = submit.disabled = true;
    try {
      const applied = await onResult(result);
      if (root.contains(section)) status.textContent = applied === false ? 'Данные не приняты. Проверь строки.' : 'Проверенные данные переданы.';
    } catch {
      if (root.contains(section)) status.textContent = 'Не удалось передать данные. Проверь строки и повтори.';
    } finally {
      scan.disabled = add.disabled = false;
      submit.disabled = !rows.size;
    }
  };

  const ready=loadCatalog().then(entries => {
    if (!root.contains(section)) return;
    catalog = entries;
    scan.disabled = add.disabled = false;
    status.textContent = 'Можно искать во всех категориях или выбрать одну.';
  }).catch(() => {
    if (root.contains(section)) status.textContent = 'Не удалось загрузить справочники. Открой раздел заново.';
  });
  if(mode)return {
    async scan(files){
      await ready;
      if(!catalog || !section.isConnected)return false;
      file.files=files;
      return run();
    },
    selection(){
      return {
        detected:detectedPortraits,
        manual:[...rows].filter(row=>row.manual).length,
        selected:[...rows].reduce((n,row)=>n+row.count(),0),
        confirm:confirmed.required && !confirmed.checked,
        missing:form.querySelectorAll('.recognition-row select:invalid').length
      };
    },
    read(report=false){
      if(!form.checkValidity()){
        if(report){
          if(accepted.querySelector(':invalid'))accepted.open=true;
          form.reportValidity();
        }
        return null;
      }
      return collect();
    }
  };
}

export async function scanBuildingMap(image, valid, update) {
  return recognize(image, await loadCatalog(), 'buildings', valid, update, null, true);
}
