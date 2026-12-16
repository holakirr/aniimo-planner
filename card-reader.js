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

export async function readCard(image,signal,forms) {
  const [stats,words]=await Promise.all([scanStats(image),cardText(image,signal).catch(()=>null)]);
  const [heading='',bonus='',info='']=words||[];
  const names=new Set((heading+' '+info).toLowerCase().split(/[^\p{L}]+/u));
  const matches=forms.filter(p=>[p.en,p.name].some(n=>n?.length>=4 && names.has(n.toLowerCase())));
  const talents=/personality|характер|талант|talents/i.test(bonus)
    ? traits.filter(([pattern])=>pattern.test(bonus)).map(([,value])=>value) : [];
  const rarity=info.match(/(?:rarity|редкость)\s*[:·-]?\s*(common|sparkling|prismana|alpha|umbral|обычн[а-я]+|призматическ[а-я]+|альфа|сияющ[а-я]+)/iu);
  return {stats,matches,talents,rarity:rarity?.[1],textRead:Boolean(words)};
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
  choose.onclick=()=>file.click();
  const status=node('p','Выбери анимо в боксе и сними весь экран. Для талантов открой окно характера.');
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
    status.textContent='Читаем на устройстве. При первом запуске загрузятся языковые файлы и модуль распознавания (около 12 МБ).';
    try {
      const {stats,matches,talents,rarity,textRead}=await readCard(image,job.signal,forms);
      if(!panel.isConnected)return;
      const match=matches[0];
      const mismatch=match && match.name!==form.name;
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
