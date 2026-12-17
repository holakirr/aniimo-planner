import {videoOption} from './video-option.js';
import {renderRecognition} from './recognition.js';

function node(tag,text='',cls=''){
  const n=document.createElement(tag);
  n.className=cls;
  n.textContent=text;
  return n;
}
function link(text,href){
  const n=node('a',text);
  n.href=href;
  return n;
}

export function quickPlan(root,{plan,read,save}){
  const page=node('div','','quick-plan an-page');
  const intro=node('section','','an-panel');
  const inputs=node('div','','flow-files');
  const review=node('div','','flow-review');
  const footer=node('section','','an-panel');
  const summary=node('p'), warning=node('p','','flow-warning');
  warning.setAttribute('role','status');
  const scan=node('button','Распознать','primary');
  const run=node('button','Сохранить и оптимизировать','primary');
  const back=node('button','Изменить выбор');
  const proceed=()=>{location.hash='#base?optimize=personal';};
  const source=plan.example?'Демонстрационная база':plan.items.length?'Твой черновик':'Пустая карта';
  intro.append(node('h2','1. Выбери снимки или видео'),node('p',source+' · RV '+plan.rv+' · '+plan.items.length+' построек. Для расчёта используем эту расстановку.'));
  if(plan.example || !plan.items.length)intro.append(link('Сначала выбрать свою расстановку','#base'));
  const slots=[['pets','Бокс анимо','До 50 кадров по порядку. Покажи портреты целиком.'],['stock','Склад','До 5 кадров. Оставь видимыми числа под значками.']].map(([mode,title,hint])=>{
    const box=node('div'), label=node('label',title);
    const file=node('input');
    file.type='file';file.multiple=true;file.accept='image/png,image/jpeg,image/webp';
    const img=node('img');
    img.src=mode==='pets'?'./assets/pets/1032300.webp':'./assets/materials/4010174.webp';
    img.alt='';
    const caption=node('span','Выбрать снимки');
    const clear=node('button','Очистить');
    clear.hidden=true;
    clear.onclick=()=>{file.value='';file.onchange();};
    const slot={mode,title,file,boxVideo:false};
    file.onchange=()=>{
      slot.boxVideo=false;
      clear.hidden=!file.files.length;
      caption.textContent=file.files.length?'Выбрано снимков · '+file.files.length:'Выбрать снимки';
      update();
    };
    label.prepend(img);label.append(file,caption);
    box.append(label,node('small',hint),clear);
    const video=videoOption(mode,frames=>{
      if(intro.inert || intro.hidden || !box.isConnected)throw Error('Закрыто');
      file.files=frames;
      file.onchange();
      slot.boxVideo=mode==='pets';
    });
    box.append(video);
    inputs.append(box);
    return slot;
  });
  const actions=node('div','','flow-buttons');
  actions.append(scan,link('Рассчитать по сохранённым данным','#base?optimize=personal'));
  intro.append(inputs,node('p','Можно загрузить что-то одно. До 20 МБ на снимок. Файлы останутся на устройстве.'),actions);
  const controls=node('div','','flow-buttons');
  controls.append(run,back);
  footer.append(summary,node('p','Новые анимо получат метку «Для боя». В обзоре можно разрешить подбор свободных работников. Изменения расстановки сохраняются отдельно.'),controls);
  footer.hidden=true;
  page.append(intro,review,warning,footer);
  root.replaceChildren(page);
  let snapshot,readers=[];
  function update(){
    warning.textContent='';
    scan.disabled=!slots.some(s=>s.file.files.length);
  }
  update();
  function collect(report){
    const data={pets:[],stock:{},buildings:[]};
    for(const {mode,reader} of readers){
      const value=reader.read(report);
      if(!value)return null;
      data[mode]=value[mode];
    }
    return data;
  }
  function totals(){
    warning.textContent='';
    const data=collect(false);
    if(!data){
      summary.textContent=review.querySelector('.box-overlap input:invalid')
        ? 'Выбрано анимо · '+review.querySelectorAll('.box-portraits input:checked').length+'. Сверь повторы и отметь «Я сверил совпадения».'
        : 'Выбери пропущенные формы и количества или убери ненужные строки.';
      return;
    }
    const before=JSON.parse(snapshot[1])?.stock||{};
    const entries=Object.entries(data.stock);
    const changed=entries.filter(([key,n])=>n!==before[key]).length;
    summary.textContent='Добавить анимо · '+data.pets.length+'   /   Обновить запасы · '+changed+' из '+entries.length;
  }
  function reset(){
    readers=[];review.replaceChildren();intro.hidden=false;intro.inert=false;
    footer.hidden=true;update();
  }
  back.onclick=()=>{reset();scan.focus();};
  scan.onclick=async()=>{
    reset();
    intro.inert=true;
    try{
      snapshot=read();
      const existing=new Set((JSON.parse(snapshot[0])||[]).map(p=>p.formId));
      JSON.parse(snapshot[1]);
      review.append(node('h2','2. Проверь спорные совпадения'));
      for(const {mode,title,file,boxVideo} of slots){
        if(!file.files.length)continue;
        const block=node('section','','an-panel'),host=node('div');
        block.append(node('h3',title),host);
        review.append(block);
        const reader=renderRecognition(host,{mode,existing,boxVideo});
        if(!await reader.scan(file.files)){
          if(!page.isConnected)return;
          const error=host.querySelector('.recognition-status').textContent;
          reset();warning.textContent=title+' · '+error;return;
        }
        readers.push({mode,reader});
      }
      intro.hidden=true;footer.hidden=false;
      totals();
      review.scrollIntoView({block:'start'});
    }catch{
      reset();warning.textContent='Не удалось подготовить импорт. Проверь сохранённые данные и выбранные файлы.';
    }
  };
  review.oninput=review.onchange=review.onclick=()=>queueMicrotask(()=>{if(!footer.hidden)totals();});
  run.onclick=async()=>{
    if(run.disabled)return;
    const data=collect(true);
    if(!data){warning.textContent='Проверь выделенные строки и повторы.';return;}
    if(!data.pets.length && !Object.keys(data.stock).length){
      warning.textContent='Ничего не выбрано. Добавь строки или вернись к выбору снимков.';return;
    }
    run.disabled=back.disabled=review.inert=true;
    try{
      await save(data,snapshot);
      if(page.isConnected)proceed();
    }catch(error){
      warning.textContent=error.message;
      run.disabled=back.disabled=review.inert=false;
    }
  };
}
