import {getBasePlan,positionIssue} from './base.js';
import {scanBuildingMap} from './recognition.js';

const snap=value=>Math.round(value*4)/4;
function node(tag,text='') {
  const element=document.createElement(tag);
  element.textContent=text;
  return element;
}
function button(text,run) {
  const element=node('button',text);
  element.type='button';
  element.onclick=run;
  return element;
}
function field(row,title,input) {
  const label=node('label',title);
  label.append(input);
  row.append(label);
  return input;
}

export function renderBaseScan(root,{buildings},onResult) {
  const panel=node('section'),file=node('input'),status=node('p'),canvas=node('canvas');
  const controls=node('div'),list=node('div'),approval=node('label'),check=node('input');
  panel.className='base-scan';
  const context=canvas.getContext('2d');
  file.type='file';
  file.accept='image/png,image/jpeg,image/webp';
  status.role='status';
  check.type='checkbox';
  approval.append(check,' Я сверил постройки, уровни, координаты и повороты');
  const names=[...buildings.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  const choices=node('select');
  for(const building of names)choices.add(new Option(building.name,building.id));
  const reset=button('Указать углы заново',()=>start());
  const full=button('Карта занимает весь кадр',()=>scan(0,0,canvas.width,canvas.height));
  const add=button('Добавить по координатам',()=>append(0,0));
  const preview=button('Проверить изменения',()=>{
    const result=validate();
    if(preview.disabled)return;
    try {onResult({pets:[],stock:{},buildings:result});}
    catch(error){status.textContent=error.message;}
  });
  controls.append(reset,full);
  field(controls,'Пропущенная постройка',choices);
  controls.append(add);
  panel.append(node('h3','Расстановка по снимку карты'),
    node('p','Выбери снимок всей карты сверху, без наклона и поворота. По значкам определим постройки и примерные координаты. Уровень и поворот укажи вручную. Сохранённые постройки останутся на месте.'));
  field(panel,'Снимок карты',file);
  panel.append(status,canvas,controls,list,approval,preview);
  root.replaceChildren(panel);

  let version=0,image,corner,area,rows=[];
  function invalidate() {
    check.checked=false;
    preview.disabled=true;
    root.dispatchEvent(new Event('base-scan-change',{bubbles:true}));
  }
  function start() {
    version++;
    invalidate();
    area=corner=null;
    rows=[];
    list.replaceChildren();
    controls.hidden=canvas.hidden=!image;
    approval.hidden=preview.hidden=choices.parentNode.hidden=add.hidden=true;
    full.disabled=false;
    status.textContent=image?'Нажми на левый верхний угол карты (X −40, Z −30).':'';
    if(image)draw();
  }
  start();
  file.onchange=async()=>{
    const selected=file.files[0];
    image=null;
    start();
    if(!selected)return;
    const token=version;
    try {
      if(selected.size>25*1024*1024)throw Error();
      const bitmap=await createImageBitmap(selected);
      try {
        if(token!==version)return;
        const scale=Math.min(1,2400/Math.max(bitmap.width,bitmap.height));
        const source=document.createElement('canvas');
        canvas.width=source.width=Math.round(bitmap.width*scale);
        canvas.height=source.height=Math.round(bitmap.height*scale);
        source.getContext('2d').drawImage(bitmap,0,0,source.width,source.height);
        image=source;
        start();
      } finally {bitmap.close();}
    } catch {
      if(token===version)status.textContent='Не удалось открыть снимок. Выбери PNG, JPEG или WebP до 25 МБ.';
    }
  };
  canvas.onclick=event=>{
    const rect=canvas.getBoundingClientRect();
    const x=Math.round((event.clientX-rect.left)*canvas.width/rect.width);
    const y=Math.round((event.clientY-rect.top)*canvas.height/rect.height);
    if(area) {
      if(!add.hidden && x>=area.x && y>=area.y && x<=area.x+area.w && y<=area.y+area.h)
        append(snap((x-area.x)*80/area.w-40),snap((y-area.y)*60/area.h-30));
    } else if(!corner) {
      corner={x,y};
      draw();
      status.textContent='Теперь нажми на правый нижний угол карты (X 40, Z 30).';
    } else scan(corner.x,corner.y,x-corner.x,y-corner.y);
  };
  async function scan(x,y,w,h) {
    if(w<80 || h<60) {
      status.textContent='Область слишком мала. Укажи правый нижний угол или выбери углы заново.';
      return;
    }
    const token=++version;
    full.disabled=true;
    area={x,y,w,h};
    draw();
    const valid=()=>token===version && panel.isConnected;
    try {
      const crop=await createImageBitmap(image,x,y,w,h);
      try {
        const result=await scanBuildingMap(crop,valid,message=>{if(valid())status.textContent=message;});
        if(!valid())return;
        for(const match of result.picked) {
          const px=(match.x+match.width*match.reference.centerX)/result.source.width;
          const py=(match.y+match.height*match.reference.centerY)/result.source.height;
          append(snap(px*80-40),snap(py*60-30),match.entry.id);
        }
        status.textContent='Найдено значков — '+rows.length+'. Чтобы добавить пропущенную постройку, выбери её в списке и нажми на центр постройки на снимке.';
      } finally {crop.close();}
    } catch {
      if(!valid())return;
      status.textContent='Поиск значков не удался. Выбери постройку и нажми на её центр на снимке.';
    }
    if(!valid())return;
    approval.hidden=preview.hidden=choices.parentNode.hidden=add.hidden=false;
    validate();
  }
  function append(x,z,id=choices.value) {
    const row=node('div'),number=node('strong'),kind=choices.cloneNode(true),level=node('select'),turn=node('select'),note=node('small');
    kind.value=id;
    row.append(number);
    field(row,'Постройка',kind);
    field(row,'Уровень',level);
    function levels() {
      level.replaceChildren();
      for(const entry of buildings.get(kind.value).levels)level.add(new Option(entry.level,entry.level));
    }
    levels();
    kind.oninput=levels;
    for(const angle of [0,90,180,270])turn.add(new Option(angle+'°',angle));
    field(row,'Поворот',turn);
    function coordinate(label,value) {
      const input=field(row,label,node('input'));
      input.type='number';
      input.step='0.25';
      input.value=value;
      return input;
    }
    const item={row,kind,number,level,turn,note,x:coordinate('X',x),z:coordinate('Z',z)};
    row.append(button('Убрать',()=>{
      rows.splice(rows.indexOf(item),1);
      row.remove();
      changed();
    }),note);
    rows.push(item);
    list.append(row);
    row.oninput=changed;
    changed();
  }
  function changed(){invalidate();validate();}
  check.onchange=()=>{if(!check.checked)invalidate();validate();};
  function validate() {
    const plan=getBasePlan(),items=plan.example?[]:[...plan.items],result=[];
    let errors=false;
    rows.forEach((entry,index)=>{
      const buildingId=entry.kind.value,building=buildings.get(buildingId);
      const level=Number(entry.level.value),rotation=Number(entry.turn.value);
      const x=entry.x.valueAsNumber,z=entry.z.valueAsNumber;
      const spec=building.levels.find(l=>l.level===level);
      const [w,h]=rotation%180?[spec.h,spec.w]:[spec.w,spec.h];
      const item={buildingId,level,x,z,rotation,instanceId:Symbol()};
      const issue=![x,z].every(v=>Number.isFinite(v)&&Number.isInteger(4*v))?'Введи координаты с шагом 0,25.':
        spec.rv>plan.rv?'Нужен RV '+spec.rv+'.':
        items.filter(i=>i.buildingId===buildingId).length>=building.limits[plan.rv-1]?'Достигнут лимит на RV '+plan.rv+'.':
        positionIssue(item,items,buildings);
      entry.number.textContent=String(index+1);
      entry.note.textContent=w+' × '+h+' · '+(issue||'Можно добавить');
      entry.row.classList.toggle('has-error',!!issue);
      entry.box={x,z,w,h,issue};
      if(issue)errors=true;
      else {
        items.push(item);
        result.push({buildingId,level,x,z,rotation});
      }
    });
    preview.disabled=errors || !rows.length || !check.checked;
    draw();
    return result;
  }
  function draw() {
    context.clearRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0);
    context.strokeStyle='#00f9ec';
    context.lineWidth=Math.max(2,canvas.width/600);
    if(!area) {
      if(corner)context.strokeRect(corner.x-5,corner.y-5,10,10);
      return;
    }
    const sx=area.w/80,sy=area.h/60;
    context.strokeRect(area.x,area.y,area.w,area.h);
    context.font='bold '+Math.max(14,canvas.width/48)+'px sans-serif';
    context.textAlign='center';
    context.textBaseline='middle';
    rows.forEach(({box:{x,z,w,h,issue}},i)=>{
      if(!Number.isFinite(x+z))return;
      const px=area.x+(40+x)*sx,py=area.y+(30+z)*sy;
      context.strokeStyle=issue?'#ff5445':'#00f9ec';
      context.strokeRect(px-w*sx/2,py-h*sy/2,w*sx,h*sy);
      context.strokeStyle='#111';
      context.fillStyle='white';
      context.strokeText(i+1,px,py);
      context.fillText(i+1,px,py);
    });
  }
}
