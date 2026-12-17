import {activePortrait,pairedElements,readFormLabel} from './card-form.js';
// The form badge follows the elemental pills. Learn the shape from the
// green channel on an 11x11 grid, then check saturation separately.
const badges = [
  ['basic','2221111122222148a95212216c9dab92214d60513d7218d27ba29b229b6a1798c328c6a1799b224d87b96d72227ea79da2222259ca622222222222222'],
  ['rainbow','1111221111111268874221129d88ba52217d824699412ad466538623c8473747622b82775574227c85435532238a95443222236654322222222222222'],
  ['forest','1111111111111148a95111116deec971113ddc41097117ee80008b119c651006c218a126004b214725a22561216deedd92222149ba622222211221222']
].map(([kind,grid])=>[kind,normalize(Array.from(grid,c=>parseInt(c,16)))]);

function normalize(values) {
  const mean=values.reduce((a,b)=>a+b)/values.length;
  const centered=values.map(v=>v-mean);
  const norm=Math.hypot(...centered)||1;
  return centered.map(v=>v/norm);
}

function badgeAt(data,x,y) {
  const ink=[];
  let blue=0,gold=0;
  for(let j=-15;j<=15;j+=3)for(let i=-15;i<=15;i+=3){
    const p=((y+j)*300+x+i)*4;
    const r=data[p],g=data[p+1],b=data[p+2];
    ink.push(255-g);
    if(b-g>39 && b-r>32)blue++;
    if(r-b>60 && g-b>35)gold++;
  }
  if(Math.max(...ink)-Math.min(...ink)<50)return null;
  const sample=normalize(ink);
  const scores=badges.map(([kind,ref])=>[kind,ref.reduce((s,v,i)=>s+v*sample[i],0)]);
  const [[kind,score],[,next]]=scores.sort((a,b)=>b[1]-a[1]);
  const prism=scores.find(([k])=>k==='rainbow')[1];
  if(blue>=20 && prism>.80)return ['rainbow',prism];
  // A gold weather disk must follow the yellow lightning pill.
  if(gold>=23 && x>=213 && score>.5){
    let yellow=0;
    for(let i=131;i<=180;i++){
      const p=4*(y*300+i);
      if(data[p]-data[p+2]>65 && data[p+1]-data[p+2]>60)yellow++;
    }
    if(yellow>16)return ['thunderstorm',score];
  }
  if(blue>10 || gold>10 || kind==='rainbow' || score<.81 || score-next<.025)return null;
  return [kind,score];
}

function badgeKind(data){
  const hits=[];
  for(const center of [152,217,190,126]){
    for(let x=center-10;x<=center+10;x+=2)for(let y=39;y<=55;y+=2){
      const hit=badgeAt(data,x,y);
      if(hit)hits.push(hit);
    }
  }
  const best=hits.sort((a,b)=>b[1]-a[1])[0];
  if(!best || hits.some(hit=>hit[0]!==best[0] && best[1]-hit[1]<.04))return null;
  return best[0];
}

function distance(a,b){
  const row=Array.from({length:b.length+1},(_,i)=>i);
  for(const char of a){
    let prev=row[0]++;
    for(let j=1;j<=b.length;j++){
      const old=row[j];
      row[j]=Math.min(row[j]+1,row[j-1]+1,prev+Number(char!==b[j-1]));
      prev=old;
    }
  }
  return row[b.length];
}

function species(forms,heading,info,allowApproximate){
  const normalizeName=text=>text.toLowerCase().replace(/[^\p{L}]+/gu,' ').trim();
  const tokens=text=>normalizeName(text).split(' ').filter(s=>s.length>=3);
  const names=new Map();
  for(const form of forms){
    for(const n of [form.name,form.en,form.en==='Irisal'?'Irisalis':null]){
      if(n)names.set(normalizeName(n),form.en||form.name);
    }
  }
  const title=tokens(heading);
  const exact=new Set([...title,...tokens(info)].map(t=>names.get(t)).filter(Boolean));
  // Keep the words of a compound name together within one OCR line.
  const lines=[heading,info].flatMap(text=>text.split('\n')).map(line=>' '+normalizeName(line)+' ');
  for(const [key,name] of names){
    if(key.includes(' ') && lines.some(line=>line.includes(' '+key+' ')))exact.add(name);
  }
  if(exact.size || !allowApproximate)return exact;
  // A pencil or gender icon may merge with the last letter. Outside
  // the title only accept a complete name plus one trailing glyph.
  const keys=[...names.keys()].filter(key=>key.length>=6 && !key.includes(' '));
  const joined=tokens(info).filter(t=>t.length>=7 && names.has(t.slice(0,-1)));
  for(const token of joined)exact.add(names.get(token.slice(0,-1)));
  if(exact.size)return exact;
  let best=Infinity;
  for(const word of title)for(const key of keys){
    if(Math.abs(key.length-word.length)>2)continue;
    const d=distance(word,key);
    if(d>best || d>(key.length>=8 && key[0]===word[0]?2:1))continue;
    if(d<best)exact.clear();
    best=d;
    exact.add(names.get(key));
  }
  return exact;
}

export async function identifyCard(file,forms,heading,info){
  if(!forms.length)return [];
  const image=await createImageBitmap(file);
  try{
    const {width:w,height:h}=image;
    let kind,pair;
    if(w/h>=1.29 && w/h<=2.5 && h>=350){
      const canvas=document.createElement('canvas');
      canvas.width=300;canvas.height=100;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,w-h/2,h*220/1080,h*300/1080,h*100/1080,0,0,300,100);
      const {data}=ctx.getImageData(0,0,300,100);
      kind=badgeKind(data);
      pair=pairedElements(data);
    }
    const names=species(forms,heading,info,Boolean(kind));
    const options=forms.filter(f=>names.has(f.en||f.name));
    if(names.size>1)return options;
    const label=readFormLabel(heading+'\n'+info);
    const compatible=f=>(!label || f.form===label)
      && (!kind || f.kind===(kind==='forest'?'region':kind))
      && (!pair || pair.every(el=>f.elements?.includes(el)));
    if(!options.length){
      if(!kind && !pair)return [];
      const match=await activePortrait(image,forms);
      return match && compatible(match)?[match]:[];
    }
    if(label){
      const labeled=options.filter(compatible);
      if(!labeled.length || options.length===1 || w/h<1.29 || w/h>2.5 || h<350)return labeled;
      const portrait=await activePortrait(image,options);
      return portrait && !labeled.includes(portrait)?[]:labeled;
    }
    const paired=pair?options.filter(f=>pair.every(el=>f.elements?.includes(el))):[];
    if(kind && kind!=='forest'){
      const marked=options.filter(f=>f.kind===kind);
      if(paired.length && !marked.some(f=>paired.includes(f)))return [];
      return marked;
    }
    if(options.length===1)return kind==='forest' && options[0].kind!=='region'?[]:options;
    const portrait=w/h>=1.29 && w/h<=2.5 && h>=350?await activePortrait(image,options):null;
    if(portrait){
      if(paired.length && !paired.includes(portrait))return options;
      if(kind==='forest' && portrait.kind!=='region')return options;
      return [portrait];
    }
    if(paired.length===1 && (!kind || paired[0].kind==='region'))return paired;
    return options;
  }finally{image.close();}
}

// Only use stable innate values to distinguish duplicate forms. A missing
// value cannot rule out another animal, and levels change during play.
export function chooseInstance(candidates,matches,stats){
  if(matches.length!==1)return null;
  const compatible=candidates.filter(p=>!stats.individual?.some((v,i)=>
    v!=null && p.individual?.[i]!=null && p.individual[i]!==v));
  if(compatible.length!==1)return null;
  const [pet]=compatible;
  if(candidates.length>1 && (stats.individual||[]).filter((v,i)=>
    v!=null && pet.individual?.[i]===v).length<3)return null;
  return pet;
}
