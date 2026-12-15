import {connections} from './chain.js';
import {analyzeCrew} from './analytics-crew.js';
import {calculatePower} from './power.js';
import {petAdvice} from './pet-advice.js';

const key='aniimo.companion.';
const fmt=n=>n.toLocaleString('ru-RU');
function node(tag,text,cls){
  const element=document.createElement(tag);
  if(text)element.textContent=text;
  if(cls)element.className=cls;
  return element;
}

function read(){
  return ['base','collection','progression'].map(part=>localStorage.getItem(key+part+'.v1'));
}

function upgrade(data,level,raw){
  const progress=JSON.parse(raw??'{}');
  const stock=progress.stock??{};
  const completed=new Set(progress.completed||[]);
  const gaps=[];
  for(const [id,count] of Object.entries(level.needs)){
    const have=stock[id]??0;
    if(!Number.isSafeInteger(have)||have<0)throw Error();
    if(have<count)gaps.push({name:data.items[id].name,missing:count-have});
  }
  return {gaps,completed};
}

export async function showAdvice(root,plan,context){
  const {catalog,buildings,owned,jobs,size,focus,optimize,expected}=context;
  const dialog=node('dialog',null,'advice');
  const head=node('header');
  const close=node('button','Закрыть');
  const title=node('h2','Что улучшить');
  title.id='advice-heading';
  dialog.setAttribute('aria-labelledby',title.id);
  head.append(title,close);
  const body=node('div','Считаем по черновику…','advice-body');
  body.setAttribute('aria-live','polite');
  dialog.append(head,body);
  root.append(dialog);
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  function stale(){
    body.replaceChildren(node('p','Данные изменились. Закрой окно и открой рекомендации заново.'));
  }
  try{
    const stamp=read();
    if(stamp[0]!==expected)return stale();
    const unchanged=()=>dialog.open && root.isConnected && read().every((value,i)=>value===stamp[i]);
    const [data,pets]=await Promise.all([
      fetch(new URL('./progression.json',import.meta.url)).then(r=>r.ok?r.json():null).catch(()=>null),
      petAdvice(plan)
    ]);
    if(!unchanged())return stale();
    const target=plan.rv+1;
    const level=data?.levels?.[target];
    const label=plan.example?'Пример базы':'Черновик';
    body.replaceChildren(node('p',label+' · RV '+plan.rv+' · Построек '+plan.items.length+' · В составе '+plan.workers.length,'advice-meta'));
    function action(text,to){
      const control=node(typeof to==='string'?'a':'button',text);
      if(typeof to==='string')control.href=to;
      control.onclick=event=>{
        try{
          if(!unchanged()){event.preventDefault();stale();return;}
        }catch{event.preventDefault();stale();return;}
        dialog.close();
        if(typeof to==='function')to();
      };
      return control;
    }
    function row(name,reason,cta,to){
      const line=node('section');
      const info=node('div');
      info.append(node('h3',name),node('p',reason));
      line.append(info,action(cta,to));
      body.append(line);
      return info;
    }
    if(plan.example)row('Загрузи свою базу','Сейчас расчёт сделан на примере. Для своего плана выбери снимок или схему.','Импорт','#sync');
    if(level){
      try{
        const {gaps,completed}=upgrade(data,level,stamp[2]);
        const tasks=level.conditions.filter((_,i)=>!completed.has(target+'-'+i));
        const info=row('Подготовка к RV '+target,
          gaps.length?'Осталось собрать по данным склада':'Материалы собраны.',
          'К запасам','#progression?target='+target);
        for(const gap of gaps){
          const line=node('div',null,'advice-gap');
          line.append(node('span',gap.name),node('strong',fmt(gap.missing)));
          info.append(line);
        }
        info.append(node('p',tasks[0]||'Все условия отмечены.'));
      }catch{body.append(node('p','Не удалось сверить запасы. Проверь их в разделе «Развитие».'));}
    }else if(!data)body.append(node('p','Справочник развития сейчас недоступен.'));
    const station=item=>buildings.get(item.buildingId).name+(/^\d+$/.test(item.instanceId)?' №'+item.instanceId:' ('+item.x+', '+item.z+')');
    const gaps=connections(plan.items,catalog.recipes).filter(r=>r.missing.length);
    if(gaps.length){
      const {item,missing,recipe}=gaps[0];
      row('Проверь снабжение · '+station(item),'Для «'+recipe.name+'» в плане нет источника сырья — '+missing.join(', ')+'. Проверь запасы или выбери другой рецепт.','На карту',()=>focus(item));
    }
    const grid=calculatePower(plan,size);
    if(plan.rv>=12 && (grid.uncovered.length||grid.shortage)){
      const first=grid.uncovered[0]?.item;
      row('Проверь электросеть',[
        first?'Вне сети — '+grid.uncovered.length+', в том числе '+station(first)+'.':'',
        grid.shortage?'Дефицит мощности — '+grid.shortage+'.':''
      ].filter(Boolean).join(' '),'Подобрать сеть',()=>optimize('grid'));
    }
    if(plan.items.length){
      const crew=analyzeCrew(plan,{jobs,owned,buildings});
      const blocked=plan.items.find(i=>crew.blocked.has(i.instanceId));
      const issue=blocked?'Если запустить все производства одновременно, без полного состава останется «'+station(blocked)+'»'+(crew.blocked.size>1?' и ещё '+(crew.blocked.size-1):'')+'.':
        plan.workers.length?'Сравни расстановку, рецепты и занятость до и после изменений.':
        owned.length?'В черновике нет работников. Подберём доступных анимо вне боевого резерва.':'Без коллекции подскажем подходящие формы. Состав останется прежним.';
      row(level?'Подобрать производство для RV '+target:'Проверить производство',issue,'Рассчитать план',()=>optimize(level?'rv':'balanced'));
    }else body.append(node('p','Добавь постройки или выбери шаблон RV, чтобы рассчитать производство.'));
    body.append(node('h3','Анимо','advice-group'));
    for(const pet of pets)row(pet.title,pet.why,'Посмотреть',pet.href);
    if(!pets.length)row(owned.length?'Нет уверенных рекомендаций':'Добавь анимо',
      owned.length?'Проверь таланты, индивидуальные параметры и занятость. Работников и боевой резерв мы не предлагаем.':'Для персонального отбора загрузи коллекцию или добавь анимо из каталога.',
      'К коллекции','#roster');
    body.append(node('small','Расчёт по сохранённым данным. Игра не подключена. Перед сохранением ты увидишь все изменения черновика.'));
  }catch{body.textContent='Не удалось проверить план. Проверь доступ к данным браузера и открой рекомендации заново.';}
}
