function node(tag,text,cls){
  const element=document.createElement(tag);
  element.textContent=text;
  if(cls)element.className=cls;
  return element;
}

export function connections(items,recipes){
  const sources=new Map(), consumers=new Map();
  for(const item of items){
    const recipe=recipes[item.recipeId];
    if(!recipe)continue;
    for(const [index,parts] of [[sources,recipe.outputs],[consumers,recipe.inputs]]){
      for(const [name] of parts){
        if(!index.has(name))index.set(name,new Set());
        index.get(name).add(item);
      }
    }
  }
  return items.map(item=>{
    const recipe=recipes[item.recipeId];
    const links=(parts,index)=>parts.map(([name,amount])=>({
      name,amount,peers:[...(index.get(name)||[])].filter(other=>other!==item)
    }));
    const inputs=links(recipe?.inputs||[],sources);
    return {item,recipe,inputs,outputs:links(recipe?.outputs||[],consumers),
      missing:inputs.filter(input=>!input.peers.length).map(input=>input.name)};
  });
}

export function drawChain(canvas,info,rows,selected,buildings,view,jump){
  const current=rows.find(row=>row.item===selected);
  const gaps=rows.filter(row=>row.missing.length);
  const links=new Map();
  info.replaceChildren();
  const heading=node('strong',current?.recipe?.name||'Выбери постройку с рецептом');
  info.append(heading);
  const target=(item,label)=>{
    const b=node('button',label);
    b.type='button';
    b.onclick=()=>jump(item);
    return b;
  };
  if(gaps.length){
    const next=gaps[(gaps.indexOf(current)+1)%gaps.length];
    info.append(target(next.item,'Без источника сырья · '+gaps.length+' →'));
  }
  for(const [parts,incoming] of [[current?.inputs,true],[current?.outputs,false]]){
    for(const {name,amount,peers} of parts||[]){
      const line=node('div',(incoming?'Нужно ':'Выпуск ')+amount+' × '+name,'bp-flow-row');
      if(!peers.length)line.append(node('span',incoming?'Нет источника в плане':'Нет потребителя в плане',incoming?'bp-gap':'muted'));
      for(const peer of peers){
        const label=buildings.get(peer.buildingId).name+' ('+peer.x+', '+peer.z+')';
        const button=target(peer,(incoming?'← ':'→ ')+label); button.dataset.direction=incoming?'source':'consumer'; line.append(button);
        links.set(peer,incoming?'source':'consumer');
      }
      info.append(line);
    }
  }
  info.append(node('small','Количество за цикл. Линии показывают связи по рецептам. Запасы, скорость и фактическая доставка не учтены.'));
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox',[view.x,view.z,view.w,view.h].join(' '));
  svg.setAttribute('aria-hidden','true');
  svg.classList.add('bp-lines');
  for(const [peer,role] of links){
    const line=document.createElementNS(svg.namespaceURI,'line');
    for(const [key,value] of Object.entries({x1:selected.x,y1:selected.z,x2:peer.x,y2:peer.z})){
      line.setAttribute(key,value);
    }
    line.classList.add(role);
    svg.append(line);
  }
  canvas.prepend(svg);
  return links;
}
