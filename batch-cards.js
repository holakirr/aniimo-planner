import {videoPicker} from './video-import.js';
import * as portraits from './portrait-atlas.js';
import {models} from './ocr-models.js';
import {chooseInstance} from './card-identity.js';
import {videoOption} from './video-option.js';
import {readCard,addTalents,previewLook} from './card-reader.js';

function element(tag,text='',className='') {
  const node=document.createElement(tag);
  node.className=className;
  node.textContent=text;
  return node;
}

export function batchCards(root,pets,byId,labels,changeCollection,status,onSaved,movie=false) {
  const dialog=element('dialog','','roster-dialog batch-cards');
  const files=element('input');
  files.type='file';
  files.multiple=true;
  files.accept='image/png,image/jpeg,image/webp';
  files.hidden=true;
  const choose=element('button','Выбрать скриншоты');
  choose.onclick=()=>files.click();
  const progress=element('p','Выбери до 50 снимков с характеристиками или обликом и подписью внизу. Снимки останутся на устройстве. Первая загрузка с портретами займёт около 5,9 МБ, в старых браузерах может потребоваться больше. Для перепроверки английских подписей может понадобиться ещё 15,4 МБ.');
  progress.setAttribute('role','status');
  const rows=element('div');
  const summary=element('p');
  summary.setAttribute('role','status');
  const save=element('button','Сохранить отмеченные поля','primary');
  save.disabled=true;
  const cancel=element('button','Отмена');
  cancel.onclick=()=>dialog.close();
  const controls=element('div','','toolbar');
  controls.append(save,cancel);
  const panel=element('section','','card-reader');
  const video=(movie?videoPicker:videoOption)('cards',async frames=>{
    if(scanning || saving || !dialog.open)throw Error('Загрузка недоступна');
    await scanFiles(frames,true);
  },movie);
  if(movie)video.addEventListener('change',event=>{
    if(event.target.files?.length){
      clear();
      progress.textContent='';
      update();
    }
  },true);
  const confirm=element('label'),same=element('input');
  same.type='checkbox';
  confirm.hidden=true;
  confirm.append(same,' На снимках, объединённых для каждой карточки, один и тот же анимо');
  same.onchange=update;
  const accepted=element('details');
  const drafts=new Map();
  panel.append(element('h2',movie?'Видео с карточками':'Скриншоты характеристик'),files,choose,video,progress,rows,accepted,summary,confirm,controls);
  accepted.hidden=true;
  if(movie){
    choose.hidden=true;
    progress.textContent='Открой в записи до 50 карточек. Новые анимо получат временную метку «Для боя». Сохраним только отмеченные поля после проверки.';
  }
  dialog.append(panel);
  root.append(dialog);
  dialog.showModal();
  // Only warm static assets on explicit entry into card import. Do not start
  // workers or allocate engines until an image has actually been selected.
  if(!navigator.connection?.saveData && !['slow-2g','2g'].includes(navigator.connection?.effectiveType)){
    // Give the language bundle the full connection first. Portraits can
    // download during OCR without delaying the start of text recognition.
    models().then(pack=>{
      if(pack && dialog.open && dialog.isConnected)portraits.preparePortraits?.('card');
    });
    for(const path of ['./stats-worker.js?v=2','./assets/ocr/loader.js']){
      fetch(new URL(path,import.meta.url)).then(r=>r.arrayBuffer()).catch(()=>{});
    }
  }
  const job=new AbortController();
  const urls=[];
  const selections=new Map();
  let scanning=false,saving=false;
  function clear(){
    urls.splice(0).forEach(url=>URL.revokeObjectURL(url));
    same.checked=false;
    selections.clear();
    drafts.clear();
    accepted.replaceChildren();
    accepted.hidden=true;
    rows.replaceChildren();
  }
  dialog.oncancel=e=>{if(saving)e.preventDefault();};
  dialog.onclose=()=>{
    job.abort();
    clear();
    dialog.remove();
  };

  function update(){
    const changes=new Map();
    const conflicts=new Set();
    let combining=false;
    for(const {pet,fields} of selections.values()){
      const selected=fields.filter(f=>f.box.checked);
      if(!selected.length && !drafts.has(pet.id))continue;
      if(!changes.has(pet.id))changes.set(pet.id,{pet,selected:[]});
      const group=changes.get(pet.id).selected;
      if(group.length)combining=true;
      for(const field of selected){
        const prev=group.find(item=>item.label===field.label);
        if(!prev)group.push(field);
        else if(prev.value!==field.value)conflicts.add('№'+pet.id+' · '+field.label);
      }
    }
    if(combining && !accepted.hidden)accepted.open=true;
    confirm.hidden=!combining || Boolean(conflicts.size);
    summary.textContent=conflicts.size
      ? 'Значения на снимках различаются. Оставь один вариант для '+[...conflicts].join(', ')+'.'
      : 'Карточек к сохранению · '+changes.size;
    save.disabled=scanning || saving || !changes.size || Boolean(conflicts.size) || (combining && !same.checked);
    return changes;
  }

  function review(row,{stats,matches,talents,rarity,textRead,look,preview}){
    if(preview){
      row.append(element('p','Предпросмотр · '+preview+'. Для сохранения сними метку облика в карточке анимо.'));
      return;
    }
    if(look)row.append(previewLook(look),element('p',look.label+' · выбери анимо для этого портрета.'));
    const ids=new Set(matches.map(f=>f.id));
    const candidates=pets.filter(p=>ids.has(p.formId));
    const names=[...new Set(matches.map(f=>f.name))].join(', ');
    const chosen=chooseInstance(candidates,matches,stats);
    const form=movie && matches.length===1 && !look ? matches[0] : null;
    const repeated=form && [...selections.values()].some(({pet})=>pet.formId===form.id);
    // A name alone can come from a menu or an introductory screen.
    const evidence=stats.level!=null || stats.individual?.some(n=>n!=null) || talents.length || rarity;
    const fresh=form && evidence;
    const newForms=movie && !look ? (matches.length ? matches : [...byId.values()]) : [];
    if(!look)row.append(element('p',!textRead && !names?'Текст не прочитан. Выбери экземпляр вручную.':
      !names?'Имя не распознано. Выбери экземпляр вручную.':
      matches.length>1?names+' · уточни форму и экземпляр.':
      names+' · '+matches[0].form+(chosen?'':
        form && !evidence?' · найдено только имя. Проверь карточку и выбери анимо вручную.':
        fresh && !candidates.length?(repeated?' · форма уже встретилась в записи. Проверь, другой ли это анимо.':' · новый анимо.'):
        !candidates.length?' · в коллекции нет такой формы.':' · проверь экземпляр вручную.')));
    const select=element('select');
    select.style.minWidth='0';
    select.style.width='100%';
    select.setAttribute('aria-label','Экземпляр в коллекции');
    select.add(new Option('Пропустить снимок',''));
    for(const p of [...candidates,...pets.filter(p=>!ids.has(p.formId))]){
      const label=[p.boxOrigin,'№'+p.id,p.name,byId.get(p.formId)?.form,p.level?'Ур. '+p.level:''].filter(Boolean).join(' · ');
      select.add(new Option(label,p.id));
    }
    // Allocate an ID only when the user selects a new instance.
    const options=new Map();
    for(const entry of newForms){
      const option=new Option('Добавить нового · '+entry.name+' · '+entry.form,'new:'+entry.id);
      options.set(option,entry);
      select.add(option);
    }
    if(chosen)select.value=chosen.id;
    else if(fresh && !repeated && !candidates.length)select.selectedIndex=select.options.length-1;
    const values=element('div');
    row.append(select,values);
    select.onchange=()=>{
      same.checked=false;
      drafts.delete(selections.get(row)?.pet.id);
      selections.delete(row);
      values.replaceChildren();
      const entry=options.get(select.selectedOptions[0]);
      const pet=entry ? {id:crypto.randomUUID(),formId:entry.id,name:entry.name,work:entry.jobs,
        level:null,reserved:true,temporaryReserve:true,
        skills:Object.entries(entry.jobs||{}).map(([skill,n])=>skill+' '+n).join(', ')}
        : select.value && pets.find(p=>p.id===select.value);
      if(entry)drafts.set(pet.id,pet);
      const fields=[];
      function offer(label,old,value,apply){
        if(value==null || value==='' || value===old)return;
        if(!pet){values.append(element('p',label+' · '+value));return;}
        const line=element('label');
        const box=element('input');
        box.type='checkbox';
        box.checked=old==null || old==='';
        box.onchange=()=>{same.checked=false;update();};
        line.append(box,document.createTextNode(label+' · '+(box.checked?'':old+' → ')+value));
        fields.push({box,apply,label,value});
        values.append(line);
      }

      if(look && pet && (pet.look?.image!==look.image || pet.look?.label!==look.label)){
        const line=element('label'), box=element('input');
        box.type='checkbox';
        box.onchange=()=>{same.checked=false;update();};
        line.append(box,document.createTextNode('Портрет · '+(pet.look?'заменить на ':'')+look.label));
        fields.push({box,label:'Портрет',value:JSON.stringify(look),apply:p=>p.look=look});
        values.append(line);
      }
      offer('Уровень',pet?.level,stats.level,p=>p.level=stats.level);
      stats.individual?.forEach((value,i)=>offer(labels[i],pet?.individual?.[i],value,p=>{
        p.individual??=Array(labels.length).fill(null);
        p.individual[i]=value;
        p.individualComplete=false;
      }));
      offer('Редкость',pet?.rarityLabel,rarity,p=>p.rarityLabel=rarity);
      const updated=addTalents(pet?.talents||'',talents);
      if(updated.length<=200)offer('Таланты',pet?.talents,updated,p=>{
        p.talents=updated;
        p.talentsComplete=false;
        p.talentDetails=[];
      });
      else values.append(element('p','Таланты не поместились в поле. Добавь их вручную.'));
      if(!values.childElementCount && !(look && !pet))values.append(element('p',entry?'Будет добавлена только форма.':'Новых значений нет.'));
      if(pet)selections.set(row,{pet,fields});
      update();
    };
    select.onchange();
  }

  files.onchange=()=>scanFiles(files.files,false);
  async function scanFiles(source,fromVideo){
    const list=Array.from(source);
    files.value='';
    if(!list.length)return;
    if(list.length>50){
      progress.textContent='Выбери не больше 50 снимков за один раз. Предыдущий выбор сохранён.';
      return;
    }
    clear();
    scanning=choose.disabled=video.inert=true;
    update();
    // Limit peak memory for large captures and low-memory devices. Keep
    // display and conflict resolution in the original file order.
    const parallel=navigator.hardwareConcurrency>=4 && (navigator.deviceMemory??4)>=4
      && list.every(image=>image.size<=4*1024*1024);
    const width=parallel && navigator.hardwareConcurrency>=8 && navigator.deviceMemory>=8
      && list.every(image=>image.size<=512*1024)?4:parallel?2:1;
    const forms=[...byId.values()];
    // Fill a free lane immediately, but present decisions in file order.
    let next=0;
    const queue=list.map(()=>{
      const slot={};
      slot.promise=new Promise(resolve=>{slot.resolve=resolve;});
      return slot;
    });
    async function consume(){
      while(next<list.length && dialog.open && dialog.isConnected){
        const i=next++,image=list[i];
        try{
          const valid=image.size<=20*1024*1024 && files.accept.split(',').includes(image.type);
          const value=valid ? await readCard(image,job.signal,forms,fromVideo) : null;
          queue[i].resolve({value});
        }catch{queue[i].resolve({status:'rejected'});}
      }
    }
    for(let lane=0;lane<width;lane++)consume();
    for(let i=0;i<list.length;i++){
      if(!dialog.open || !dialog.isConnected)return;
      progress.textContent='Читаем снимки. Готово '+i+' из '+list.length;
      const result=await queue[i].promise;
      if(!dialog.open || !dialog.isConnected)return;
      const image=list[i];
      const row=element('section','','card-reader');
      row.append(element('strong',image.name));
      rows.append(row);
      if(result.status==='rejected'){
        row.append(element('p','Не удалось прочитать снимок.'));
        continue;
      }
      if(!result.value){
        row.append(element('p','Подойдут PNG, JPEG или WebP до 20 МБ.'));
        continue;
      }
      try {
        const data=result.value;
        const preview=element('details');
        const img=element('img');
        img.alt=image.name;
        img.style.width='100%';
        img.loading='lazy';
        img.src=URL.createObjectURL(image);
        urls.push(img.src);
        preview.append(element('summary','Сверить со снимком'),img);
        row.append(preview);
        review(row,data);
        if(movie && selections.has(row) && !row.querySelector('input:not(:checked)') && !data.look){
          accepted.append(row);
        }
      }catch{row.append(element('p','Не удалось прочитать снимок.'));}
    }
    if(accepted.childElementCount){
      accepted.prepend(element('summary','Карточки с выбранным экземпляром · '+accepted.childElementCount));
      accepted.hidden=false;
    }
    progress.textContent='Проверено снимков · '+list.length+'. Сверь экземпляры и отметь нужные поля. Замены нужно отметить вручную.';
    scanning=choose.disabled=video.inert=false;
    choose.textContent='Выбрать другие снимки';
    update();
  };

  save.onclick=async()=>{
    const changes=update();
    if(save.disabled)return;
    saving=cancel.disabled=choose.disabled=rows.inert=accepted.inert=video.inert=true;
    update();
    try {
      const saved=await changeCollection(current=>{
        if(!dialog.open || !dialog.isConnected)return null;
        if(movie && JSON.stringify(current)!==JSON.stringify(pets)){
          status.textContent='Коллекция изменилась. Закрой окно и загрузи запись заново.';
          return null;
        }
        for(const [id,{pet,selected}] of changes){
          if(drafts.has(id)){
            if(current.some(p=>p.id===id)){
              status.textContent='Коллекция изменилась. Загрузи запись заново.';
              return null;
            }
            const created={...pet};
            for(const field of selected)field.apply(created);
            current.push(created);
            continue;
          }
          const found=current.filter(p=>p.id===id);
          if(found.length!==1 || JSON.stringify(found[0])!==JSON.stringify(pet)){
            status.textContent='Карточка №'+id+' изменилась. Закрой окно и загрузи снимки заново.';
            return null;
          }
          for(const field of selected)field.apply(found[0]);
        }
        return current;
      });
      if(saved){
        dialog.close();
        onSaved(changes.size);
      }else progress.textContent=status.textContent;
    }catch{progress.textContent='Не удалось сохранить изменения.';}
    finally{
      saving=cancel.disabled=choose.disabled=rows.inert=accepted.inert=video.inert=false;
      update();
    }
  };
}
