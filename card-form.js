import {atlasPixels} from './portrait-atlas.js';
import {selectedSlot,portraitSamples,portraitRank} from './portrait-match.js';

// These are form captions, not the appearance modifiers on the line below.
const captions={
  'Базовая форма':['Basic'],
  'Форма призманы':['Prismana'],
  'Форма снежного поля':['Snowfield'],
  'Форма гор':['Mountain'],
  'Форма моря цветов':['Sea of Flowers','Flower Sea','Flowerfield'],
  'Форма ночи':['Nighttime','Night'],
  'Форма горного леса':['Mountain Woods','Mountain Forest','Timberline'],
  'Форма башнедрева':['Towerwood','Tower Tree','Towertree'],
  'Форма высокогорья':['Highland'],
  'Форма грозы':['Thunderstorm'],
  'Форма ливня':['Rainstorm','Heavy Rain','Rainfall'],
  'Форма леса':['Forest'],
  'Форма луга':['Grassland','Meadow'],
  'Форма плато':['Plateau'],
  'Форма пляжа':['Beach'],
  'Форма илистого берега':['Mudflat','Muddy Shore'],
  'Форма бухты':['Bay'],
  'Форма облачного тумана':['Cloudmist','Cloud Mist']
};
const clean=s=>s.toLowerCase().replace(/[^\p{L}]+/gu,' ').trim();
const aliases=new Map();
for(const [ru,en] of Object.entries(captions)){
  for(const name of [ru,...en.map(label=>label+' Form')])aliases.set(clean(name),ru);
}

export function readFormLabel(text){
  const found=new Set();
  for(const line of text.split('\n')){
    const name=aliases.get(clean(line.split(/[-–·:]/u)[0]));
    if(name)found.add(name);
  }
  return found.size===1?[...found][0]:null;
}

const templates=new Map();
async function reference(entry,useAtlas){
  // Only public catalog assets, never a path from imported user data.
  if(!/^\d+$/.test(entry.id) || entry.image!=='assets/pets/'+entry.id+'.webp')return null;
  if(!templates.has(entry.id)){
    const loading=(async()=>{
      const pixels=useAtlas?await atlasPixels(entry,'card'):null;
      if(pixels)return portraitSamples(pixels);
      const img=new Image();
      img.src=new URL(entry.image,import.meta.url).href;
      await img.decode();
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=80;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0,80,80);
      return portraitSamples(ctx.getImageData(0,0,80,80));
    })().catch(()=>{templates.delete(entry.id);return null;});
    templates.set(entry.id,loading);
  }
  const portraits=await templates.get(entry.id);
  return portraits?{entry,portraits}:null;
}

export async function activePortrait(image,options){
  const h=900,w=Math.round(image.width*h/image.height);
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0,w,h);
  const source=ctx.getImageData(0,0,w,h);
  const slot=selectedSlot(source);
  if(!slot)return null;
  const refs=await Promise.all(options.map(entry=>reference(entry,options.length>12)));
  if(refs.some(r=>!r))return null;
  const [best,second]=portraitRank(source,slot,refs);
  if(!second || best.score>28 || second.score-best.score<6)return null;
  return best.entry;
}

// Two adjacent pills are stronger evidence than one. A missing second
// pill may be covered by a tooltip, so never infer a single element.
function pill(data,x){
  const count=new Map();
  for(let y=39;y<=52;y++)for(let dx=-25;dx<=25;dx++){
    const p=4*(y*300+x+dx);
    const r=data[p],g=data[p+1],b=data[p+2];
    const max=Math.max(r,g,b),min=Math.min(r,g,b),range=max-min;
    if(range<35 || max<100)continue;
    let type;
    if(max===r){
      if(g-b<range*.24)type='Огонь';
      else if(range/max<.4)type='Земля';
      else if(g-b>range*.78)type='Молния';
      else type='Свет';
    }else if(max===g)type=b-r>range*.65?'Ветер':'Трава';
    else if(r>g)type='Тьма';
    else type=g-r>range*.8?'Лёд':'Вода';
    count.set(type,(count.get(type)||0)+1);
  }
  const [[type,n]=[],[,m=0]=[]]=[...count].sort((a,b)=>b[1]-a[1]);
  return n>=200 && n>m*2?type:null;
}

export function pairedElements(data){
  const first=pill(data,92),second=pill(data,156);
  return first && second && first!==second?[first,second]:null;
}
