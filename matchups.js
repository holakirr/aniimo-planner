// Проверено по https://aniimowiki.dev/elements/ и https://aniimo.playertome.com/type-chart/
const chart = {
  Огонь: [['Лёд','Трава'], ['Вода','Огонь','Земля','Свет']],
  Вода: [['Огонь','Земля'], ['Лёд','Вода','Трава','Свет']],
  Молния: [['Вода','Ветер'], ['Лёд','Молния','Земля']],
  Трава: [['Вода','Земля'], ['Огонь','Трава','Свет']],
  Земля: [['Лёд','Огонь'], ['Вода','Трава','Земля','Тьма']],
  Лёд: [['Вода','Молния'], ['Лёд','Огонь','Земля']],
  Ветер: [['Трава','Тьма'], ['Молния','Ветер']],
  Тьма: [['Молния','Трава','Свет'], ['Вода','Ветер']],
  Свет: [['Ветер','Тьма'], ['Молния','Свет']],
};

export const elements=Object.keys(chart);

// Compare powers of the same multiplier. A weakness and a resistance cancel.
export function effect(attack, defenders) {
  const [strong,weak]=chart[attack];
  return defenders.reduce((sum,d)=>sum+Number(strong.includes(d))-Number(weak.includes(d)),0);
}

function strongest(attacks, defenders) {
  return attacks.map(element=>({element,value:effect(element,defenders)}))
    .sort((a,b)=>b.value-a.value)[0];
}

export function matchup(row, enemy, team) {
  const own=row.form.elements?.filter(e=>elements.includes(e))||[];
  const attacks=enemy.length?enemy:elements;
  const cover=[];
  if(own.length)for(const attack of attacks){
    if(effect(attack,own)>=0)continue;
    const exposed=team.find(ally=>effect(attack,ally.form.elements||[])>0);
    if(exposed && !team.some(ally=>effect(attack,ally.form.elements||[])<0)){
      cover.push(attack+' вместо '+exposed.pet.name);
    }
  }
  const outgoing=enemy.length && own.length?strongest(own,enemy):null;
  const incoming=enemy.length && own.length?strongest(enemy,own):null;
  const offense=outgoing?.value??-3, defense=incoming?-incoming.value:-3;
  const scores=['DPS','BREAK'].includes(row.role)?[offense,defense]:[defense,offense];
  const [level,...rest]=row.key;
  const key=[Number(level>0),...scores,level,cover.length,...rest];
  const describe=attack=>attack.element+' ('+(attack.value>0?'преимущество':attack.value<0?'сопротивление':'нейтрально')+')';
  const details=[];
  if(outgoing)details.push('Атака · '+describe(outgoing),'Ответ противника · '+describe(incoming));
  else if(enemy.length)details.push('Стихия формы неизвестна.');
  if(cover.length)details.push('Может принять удар · '+cover.join(', '));
  return {...row,key,details};
}
