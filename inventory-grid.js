import {components,readCount} from './stock-count.js';

// Inventory slots have a square icon above a separate light quantity strip.
// Look for repeated strips so a lone menu button cannot define the grid.
export function inventorySlots({data,width,height}) {
  const white=Uint8Array.from({length:width*height},(_,i)=>
    Number(Math.min(data[i*4],data[i*4+1],data[i*4+2])>=225));
  const strips=components(white,width,height).filter(b=>b.height>=6 && b.width>=20 &&
    b.width/b.height>3 && b.width/b.height<4.6 && b.top>=b.width);
  const slots=strips.filter(b=>strips.some(other=>other!==b &&
    Math.abs(other.width-b.width)<=2 && Math.abs(other.height-b.height)<=2 &&
    Math.abs(other.top-b.top)<=2 && Math.abs(Math.abs(other.left-b.left)/b.width-1.17)<.13));
  // The transfer window shows the backpack on the left and the home on the right.
  // A normal gutter in a single grid can also sit at the centre of a crop.
  // Require a wider, uninterrupted gap and matching rows across the panels.
  const split=slots.some(b=>b.left>=width/2 && b.left-width/2<1.6*b.width &&
    slots.some(a=>a.right<width/2 && Math.abs(a.top-b.top)<=2 && Math.abs(a.width-b.width)<=2) &&
    !slots.some(a=>Math.abs(a.width-b.width)<=2 && a.left<width/2+.24*b.width && a.right>width/2-.24*b.width));
  const start=split?width/2:0;
  const right=slots.filter(b=>b.left>=start);
  // Pale menu borders can join a strip to the background. Recover only cells
  // with an observed column, row and a light label above a coloured tile.
  const anchors=right.slice(0,60);
  const rows=strips.filter(b=>b.left>=start);
  for(const b of anchors) {
    const above=anchors.find(a=>Math.abs(a.left-b.left)<3 &&
      Math.abs((b.top-a.top)/b.width-1.47)<.09);
    if(!above) continue;
    const top=b.top+(b.top-above.top);
    if(top+b.height<height && !rows.some(r=>Math.abs(r.top-top)<4)) rows.push({...b,top});
  }
  for(const col of anchors) for(const row of rows) {
    if(Math.abs(col.width-row.width)>3 ||
      right.some(b=>Math.abs(b.left-col.left)<4 && Math.abs(b.top-row.top)<4)) continue;
    const top=row.top,left=col.left;
    let light=0,colour=0;
    for(let x=left+3;x<left+col.width-3;x++) {
      light+=white[(top+1)*width+x] || white[(top+2)*width+x] || white[(top+3)*width+x];
      const i=((top-4)*width+x)*4;
      if(Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])>30) colour++;
    }
    if(light>(col.width-6)*.65 && colour>(col.width-6)*.4)
      right.push({...row,left,width:col.width,right:col.right});
  }
  return {slots:right.sort((a,b)=>a.top-b.top||a.left-b.left),split};
}

export function stripReading(bitmap,source,strip) {
  const label=document.createElement('canvas');
  const sx=bitmap.width/source.width,sy=bitmap.height/source.height;
  label.width=Math.min(360,Math.round(strip.width*sx));
  label.height=Math.round(label.width*strip.height/strip.width);
  label.className='recognition-label';
  label.setAttribute('role','img');
  label.setAttribute('aria-label','Количество на складе');
  const ctx=label.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(bitmap,strip.left*sx,strip.top*sy,strip.width*sx,strip.height*sy,0,0,label.width,label.height);
  return {label,count:readCount(ctx.getImageData(0,0,label.width,label.height),true)};
}

// In the box the dark badge is combat power, never the Aniimo's level.
// Its height and position locate the portrait even when artwork is cropped.
export function boxPortraits({data,width,height}) {
  const badges=[];
  for(const limit of [110,95,120,135]) {
    const mask=Uint8Array.from({length:width*height},(_,i)=>
      Number(Math.max(data[i*4],data[i*4+1],data[i*4+2])<limit));
    for(const b of components(mask,width,height)) {
      if(b.height<8 || b.height>width*.055 || b.width<1.6*b.height || b.width>2.65*b.height) continue;
      let white=0,dark=0;
      for(let y=b.top;y<=b.bottom;y++) for(let x=b.left;x<=b.right;x++) {
        const i=y*width+x;
        dark+=mask[i];
        if(Math.min(data[i*4],data[i*4+1],data[i*4+2])>184) white++;
      }
      const area=b.width*b.height;
      if(white<area*.022 || dark<area*.35) continue;
      const size=Math.round(b.height*3.65);
      const x=Math.round(b.left+b.width*.5-b.height*.4-size*.5);
      const y=b.bottom+1-Math.round(size*1.16);
      if(x<0 || y<0 || x+size>width || badges.some(a=>Math.abs(a.bottom-b.bottom)<b.height && Math.abs(a.right-b.right)<b.height)) continue;
      badges.push({...b,crop:{x,y,width:size,height:b.bottom+1-y}});
    }
  }
  const grid=badges.filter(b=>badges.some(a=>a!==b && Math.abs(a.height-b.height)<3 && (
    (Math.abs(a.bottom-b.bottom)<3 && Math.abs(Math.abs(a.right-b.right)/b.height-4.35)<.85) ||
    (Math.abs(a.right-b.right)<4 && [4.8,9.6].some(step=>Math.abs(Math.abs(a.bottom-b.bottom)/b.height-step)<step*.16))
  )));
  // A selected cell has an inverted badge. Recover gaps along established rows.
  for(const a of [...grid]) {
    const row=grid.filter(b=>Math.abs(a.bottom-b.bottom)<3).sort((a,b)=>a.right-b.right);
    if(row.length<2) continue;
    const steps=row.slice(1).map((b,i)=>b.right-row[i].right).filter(n=>Math.abs(n/a.height-4.35)<.85);
    if(!steps.length) continue;
    const step=Math.round(steps.reduce((n,x)=>n+x,0)/steps.length);
    for(const dx of [-step,step]) {
      const right=a.right+dx;
      if(right<step || right+step*.3>=width || row.some(b=>Math.abs(right-b.right)<step*.6)) continue;
      let white=0,dark=0;
      for(let y=a.bottom-a.height+2;y<a.bottom;y++) for(let x=right-a.width+3;x<right-1;x++) {
        const i=(y*width+x)*4;
        if(Math.min(data[i],data[i+1],data[i+2])>184) white++;
        if(Math.max(data[i],data[i+1],data[i+2])<125) dark++;
      }
      const area=(a.height-3)*(a.width-4);
      if(Math.min(white,dark)>area*.04 && Math.max(white,dark)>area*.48)
        grid.push({...a,right,crop:{...a.crop,x:a.crop.x+dx}});
    }
  }
  return grid.map(b=>b.crop).filter(b=>b.x>=0 && b.x+b.width<=width).sort((a,b)=>Math.abs(a.y+a.height-b.y-b.height)<3?a.x-b.x:a.y+a.height-b.y-b.height);
}

// Compare the middle of the portrait, excluding slot numbers, badges and stars.
function face(data,stride,x,y,size) {
  const values=[];
  for(let j=0;j<6;j++) for(let i=0;i<6;i++) {
    const pos=(Math.floor(y+size*(.16+j*.1))*stride+Math.floor(x+size*(.25+i*.1)))*4;
    for(let k=0;k<3;k++) values.push(data[pos+3]<160 ? -1 : data[pos+k]);
  }
  return values;
}

function difference(a,b) {
  let total=0,n=0;
  for(let i=0;i<a.length;i++) if(a[i]>=0 && b[i]>=0) {
    total+=Math.abs(a[i]-b[i]); n++;
  }
  return n<75 ? Infinity : total/n;
}

export function faceTemplates({data,width,height}) {
  const samples=[];
  for(const zoom of [.45,.6,.75,1]) {
    const size=Math.min(width,height)*zoom;
    for(let y=0;y+size*.7<height;y+=height*.1)
      for(let x=0;x+size<=width+1;x+=width*.12)
        samples.push(face(data,width,x,y,size));
  }
  return samples;
}

export function groupPortraits(source,boxes,references,matches) {
  const groups=[];
  for(const box of boxes) {
    const sample=face(source.data,source.width,box.x,box.y,box.width);
    const group=groups.find(g=>difference(g.sample,sample)<23);
    if(group) {group.boxes.push(box);continue;}
    const ranks=new Map();
    for(const ref of references) if(ref.faces) {
      let best=ranks.get(ref.entry)??Infinity;
      for(const template of ref.faces) best=Math.min(best,difference(template,sample));
      ranks.set(ref.entry,best);
    }
    const suggestions=[...ranks].sort((a,b)=>a[1]-b[1]).slice(0,4).map(([entry])=>entry);
    const exact=matches.find(m=>m.entry.type==='pets' && Math.abs(m.x+m.width/2-box.x-box.width/2)<box.width*.4 &&
      Math.abs(m.y+m.height/2-box.y-box.width/2)<box.width*.4);
    groups.push({...box,entry:exact?.entry??{type:'pets'},sample,boxes:[box],suggestions});
  }
  return groups;
}
