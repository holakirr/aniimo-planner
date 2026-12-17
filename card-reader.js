import {models} from './ocr-models.js';
import {readFormLabel} from './card-form.js';
import {identifyCard} from './card-identity.js';
import {scanStats} from './stats-scan.js';
import {cardText} from './stats-text.js';

const traits=[
  [/instinctive|инстинктивность/iu,'Инстинктивность'],
  [/nimble|проворство/iu,'Проворство'],
  [/judicious|рассудительность/iu,'Рассудительность'],
  [/tenacious|упорство/iu,'Упорство'],
  [/energetic|энергичность/iu,'Энергичность'],
  [/practical|практичность/iu,'Практичность'],
  [/faithful|верность/iu,'Верность'],
  [/playful|игривость/iu,'Игривость']
];
function node(tag,text) {
  const part=document.createElement(tag);
  part.textContent=text;
  return part;
}

// Menu tabs list variants which may not be selected. Require a caption too.
async function appearance(file,caption,menu) {
  const title=caption.trim().replace(/\s+/gu,' ');
  const explicit=readFormLabel(title);
  const captionMatch=title.match(/^(Prismana Form|Basic Form|Форма призманы|Базовая форма|[\p{L}]{2,7} form)(?:\s*[-–·:]\s*(.+))?$/iu);
  if(!captionMatch && !explicit)return null;
  const [,prefix,suffix]=captionMatch||title.match(/^([^-–·:]+?)(?:\s*[-–·:]\s*(.+))?$/u)||[];
  const basic=/^(Basic Form|Базовая форма)$/iu.test(prefix);
  const clipped=/\bPrismana\b/iu.test(menu) && /mana form$/iu.test(prefix);
  const prism=/^(Prismana Form|Форма призманы)$/iu.test(prefix) || clipped;
  if(!explicit && !prism && !basic && !/\bPrismana\b/iu.test(menu))return null;
  if(suffix && !/^(?:(?:Dazzling|Shadow) )?(?:Sparkling|Umbral|Сияющ[а-я]+|Мрачн[а-я]+)$/iu.test(suffix))return null;
  const form=prism?'Prismana':explicit||'Облик со снимка';
  const bitmap=await createImageBitmap(file);
  try {
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=144;
    const size=bitmap.height*.51;
    canvas.getContext('2d').drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,144,144);
    return {label:[form,suffix].filter(Boolean).join(' · '),image:canvas.toDataURL('image/jpeg',.86)};
  } finally {bitmap.close();}
}

export function previewLook(look){
  const img=node('img','');
  img.src=look.image;
  img.width=img.height=80;
  img.alt='Портрет со снимка';
  img.style.borderRadius='12px';
  return img;
}

function sparkling(text) {
  const line=text.trim().replace(/\s+/gu,' ').replace(/^[^\p{L}]+/u,'')
    .replace(/^[Ss]parkling[^\p{L}]+[TТ][yу][pр][eе] /u,'Sparkling Type ');
  const special=line.match(/^(Shadow|Dazzling) Sparkling$/iu);
  if(special)return special[1].toLowerCase()==='shadow'?'Shadow Sparkling':'Dazzling Sparkling';
  const type=line.match(/^Sparkling Type ([ivxl]+)$/iu);
  if(!type)return null;
  const numeral=type[1].replace(/l/gu,'I').toUpperCase();
  return /^(I{1,3}|IV|VI{0,3}|IX|X)$/.test(numeral)?'Sparkling Type '+numeral:null;
}

function readTraits(text) {
  const clean=text.replace(/(?:^|\n)\s*[$S5]\s+Practica[1I|]?\s*(?=\n|$)/giu,'\nPractical\n');
  return traits.filter(([pattern])=>pattern.test(clean)).map(([,value])=>value);
}

// Slots 5–7 hold the tooltip and two versions of the label row.
// Slot 8 is the Switch Form heading, followed by highlighted cells.
const isPreview=words=>/\bSwitch Form\b/iu.test(words[8]||'');
function tagRows(words) {
  const lines=(words[5]||'').split('\n').map(line=>line.trim()).filter(Boolean);
  // A sliver of the tooltip border can appear as a single extra character.
  if(lines[0]?.length===1)lines.shift();
  return /^Appearance Tag$/iu.test(lines[0]) ? lines.slice(1,3) : null;
}
const labels=rows=>new Set(rows.map(sparkling).filter(Boolean));
function tagLabels(words) {
  const found=labels(words.slice(6,8).map(row=>row.replace(/(Type )\|\s*$/u,'$1I')));
  // Wider panels can clip the separate row. Never use the body paragraph.
  const fromPanel=sparkling(tagRows(words)?.[1]||'');
  if(!found.size && fromPanel)found.add(fromPanel);
  return found;
}

// Trait pairs in the displayed order, first pink then blue.
const axes=[
  ['Инстинктивность','Энергичность'],
  ['Проворство','Практичность'],
  ['Верность','Упорство'],
  ['Игривость','Рассудительность']
];
function bandTraits(bands,read) {
  if(!bands || bands.length!==axes.length)return null;
  const decoded=axes.map(([pink,blue],i)=>bands[i]?blue:pink);
  return read.every(name=>decoded.includes(name))?decoded:null;
}

function reviewFields(words,bands) {
  if(isPreview(words)){
    const cells=words.slice(9);
    return labels(cells).size ? [] : cells.map((_,i)=>9+i);
  }
  if(tagRows(words)){
    const other=words.slice(6,8).every(row=>/^(Umbral|Alpha Body Type)$/iu.test(row.trim()));
    return other || tagLabels(words).size ? [] : [6,7];
  }
  const bonus=words[1]||'';
  if(bands && bandTraits(bands,readTraits(bonus)))return [];
  return /\b(?:personality|talents)\b/i.test(bonus) && readTraits(bonus).length<4 ? [1] : [];
}

export async function readCard(image,signal,forms,video=false) {
  const [stats,result]=await Promise.all([scanStats(image,video),cardText(image,signal,reviewFields).catch(()=>null)]);
  const {first:words=[],second=[],bands}=result||{};
  const [heading='',bonus='',info='',caption='',menu='']=words;
  if(isPreview(words)){
    const variants=labels([...words.slice(9),...second.slice(9)]);
    const note=variants.size===1?[...variants][0]:'Тип не определён';
    return {stats:{},matches:[],talents:[],preview:note,textRead:true};
  }
  const tags=tagRows(words)?new Set([...tagLabels(words),...tagLabels(second)]):new Set();
  const selected=tags.size===1?[...tags][0]:null;
  const look=await appearance(image,caption,menu);
  if(look)return {stats:{},matches:[],talents:[],look,textRead:true};
  const matches=await identifyCard(image,forms,heading,info);
  // Even with a garbled heading, a readable trait can contradict the colors.
  // Compare both passes before filtering which OCR results we may display.
  const primary=readTraits(bonus);
  const retry=second[1]?readTraits(second[1]):[];
  const decoded=!tagRows(words) && bandTraits(bands,[...primary,...retry]);
  let talents=/personality|характер|талант|talents/i.test(bonus) ? primary : [];
  if(retry.length){
    const merged=[...new Set([...talents,...retry])];
    if(merged.length<=4)talents=merged;
  }
  const rarity=info.match(/(?:rarity|редкость)\s*[:·-]?\s*(common|sparkling|prismana|alpha|umbral|обычн[а-я]+|призматическ[а-я]+|альфа|сияющ[а-я]+)/iu);
  return {stats,matches,talents:decoded||talents,rarity:selected||rarity?.[1],textRead:Boolean(result)};
}

export function addTalents(existing,labels) {
  const additions=labels.filter(name=>!existing.toLowerCase().includes(name.toLowerCase()));
  return [existing,...additions].filter(Boolean).join(', ');
}

export function cardReader(dialog,form,forms,fields) {
  const panel=node('section','');
  panel.className='card-reader';
  const file=node('input','');
  file.type='file';
  file.accept='image/png,image/jpeg,image/webp';
  file.hidden=true;
  const choose=node('button','Прочитать скриншот карточки');
  choose.type='button';
  choose.onclick=()=>{file.click();if(!navigator.connection?.saveData)models();};
  const status=node('p','Сними весь экран. Для талантов открой характер, для параметров — врождённый потенциал, для окраса — метку облика, для портрета — просмотр с подписью внизу.');
  status.setAttribute('role','status');
  const review=node('div','');
  panel.append(file,choose,status,review);
  let current;
  dialog.addEventListener('close',()=>current?.abort());
  file.onchange=async()=>{
    const image=file.files[0];
    file.value='';
    if(!image)return;
    review.replaceChildren();
    if(image.size>20*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(image.type)){
      status.textContent='Выбери PNG, JPEG или WebP до 20 МБ.';
      return;
    }
    const job=new AbortController();
    current=job;
    choose.disabled=true;
    status.textContent='Распознаём на устройстве. Модели и движок займут около 4,8 МБ, в старых браузерах до 12 МБ. Для перепроверки английских подписей может понадобиться ещё 15,4 МБ.';
    try {
      const {stats,matches,talents,rarity,textRead,look,preview}=await readCard(image,job.signal,forms);
      if(!panel.isConnected)return;
      if(preview){
        status.textContent='Предпросмотр · '+preview+'. Для сохранения сними метку облика в карточке анимо.';
        return;
      }
      if(look){
        const use=node('button','Использовать этот облик');
        use.type='button';
        use.onclick=()=>{
          fields.setLook(look);
          fields.details.open=true;
          review.replaceChildren();
          status.textContent='Проверь портрет и нажми «Сохранить».';
        };
        status.textContent='Проверь, что на снимке именно этот анимо.';
        review.append(previewLook(look),node('p',look.label),use);
        return;
      }
      const match=matches[0];
      const mismatch=match && !matches.some(f=>f.id===form.id);
      const values=[];
      function offer(input,label,v) {
        if(v==null || v==='' || String(v)===input.value)return;
        const line=node('label',''), check=node('input','');
        check.type='checkbox';
        check.checked=!input.value && !mismatch;
        line.append(check,document.createTextNode(label+' · '+(input.value?input.value+' → ':'')+v));
        review.append(line);
        values.push({check,input,v});
      }
      offer(fields.level,'Уровень',stats.level);
      stats.individual?.forEach((value,i)=>offer(fields.individual[i],fields.labels[i],value));
      const updated=addTalents(fields.talents.value,talents);
      if(updated.length<=fields.talents.maxLength)offer(fields.talents,'Таланты',updated);
      offer(fields.rarity,'Редкость',rarity);
      const warning=textRead?'':' Текст не прочитан. Проверь подключение для загрузки языковых файлов.';
      if(!values.length){
        status.textContent='Новых значений не найдено. Проверь выбранную карточку или заполни поля вручную.'+warning;
        return;
      }
      status.textContent=(mismatch?'На снимке может быть другой анимо — '+match.name+'. ':match?'На снимке '+match.name+'. ':'Имя не определено. ')+
        'Сверь экземпляр и отметь нужные поля. Неизвестные значения останутся без изменений.'+warning;
      const fill=node('button','Заполнить отмеченные поля');
      fill.type='button';
      fill.onclick=()=>{
        const selected=values.filter(x=>x.check.checked);
        if(!selected.length){status.textContent='Отметь хотя бы одно поле.';return;}
        for(const {input,v} of selected)input.value=String(v);
        fields.details.open=true;
        review.replaceChildren();
        status.textContent='Проверь поля и нажми «Сохранить».';
      };
      review.append(fill);
    } catch { status.textContent='Не удалось прочитать изображение. Попробуй другой снимок.'; }
    finally { job.abort();choose.disabled=false; }
  };
  return panel;
}
