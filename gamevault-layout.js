// GameVault 3D builder export v1. Keep coordinates in metres and move
// the whole group only if its bounding box crosses the planner boundary.
export function gameVaultLayout(data, buildings) {
  if(data.v!==1 || !Array.isArray(data.i) || !data.i.length || data.i.length>2000 ||
      !Number.isInteger(data.rv) || data.rv<1 || data.rv>25)
    throw Error('Нужна непустая схема GameVault версии 1 для RV 1–25.');
  let left=-Infinity,right=Infinity,top=-Infinity,bottom=Infinity;
  const items=data.i.map((row,index)=>{
    const error=()=>Error('Объект №'+(index+1)+' из GameVault не поддерживается. Проверь тип постройки, уровень, поворот и рецепт.');
    if(!Array.isArray(row)||row.length<5)throw error();
    const [template,x,z,height,turn,recipe]=row;
    if(height!==0||!Number.isSafeInteger(template)||![x,z].every(v=>Number.isFinite(v)&&Math.abs(v)<=200&&Number.isInteger(v*4))
       ||![0,1,2,3].includes(turn))throw error();
    const buildingId=String(Math.floor(template/10)),level=template%10;
    const shape=buildings.get(buildingId)?.levels.find(l=>l.level===level);
    const recipeId=recipe==null||recipe===0?'':String(recipe);
    if(!shape || (recipeId && (!Number.isSafeInteger(recipe)||!shape.recipes.includes(recipeId))))throw error();
    const [w,h]=turn%2?[shape.h,shape.w]:[shape.w,shape.h];
    left=Math.max(left,-40+w/2-x);right=Math.min(right,40-w/2-x);
    top=Math.max(top,-30+h/2-z);bottom=Math.min(bottom,30-h/2-z);
    return {buildingId,level,x,z,rotation:turn*90,recipeId};
  });
  function shift(min,max){
    const lo=Math.ceil(min*4)/4,hi=Math.floor(max*4)/4;
    if(lo>hi)throw Error('Схема GameVault шире или длиннее доступной карты. Расстояния между постройками сохранены в исходном файле.');
    return Math.max(lo,Math.min(hi,0));
  }
  const dx=shift(left,right),dz=shift(top,bottom);
  for(const item of items){item.x+=dx;item.z+=dz;}
  const note='Проект GameVault. Переносятся постройки и рецепты. Назначения, настройки оборудования и границы участков не импортируются. Закрепления сбросятся.'+
    (dx||dz?' Чтобы схема поместилась, все постройки сдвинутся на ΔX '+dx+' и ΔZ '+dz+' м.':' Координаты сохранены.');
  return {format:'aniimo-companion-layout',version:1,rv:data.rv,items,note};
}
