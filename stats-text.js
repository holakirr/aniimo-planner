import {models} from './ocr-models.js';
function frame(bitmap,rect,mode,invert=false,nameOnly=false) {
  const [x,y,w,h]=rect;
  const canvas=document.createElement('canvas');
  const scale=Math.min(4,2400/w,2100/h);
  canvas.width=Math.round(w*scale);
  canvas.height=Math.round(h*scale);
  const ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,x,y,w,h,0,0,canvas.width,canvas.height);
  if(nameOnly){
    // Remove the coloured gender symbol that often joins the last letter.
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const d=pixels.data;
    for(let i=0;i<d.length;i+=4){
      const high=Math.max(d[i],d[i+1],d[i+2]),low=Math.min(d[i],d[i+1],d[i+2]);
      d[i]=d[i+1]=d[i+2]=high-low>55?255:(high-76)*3;
    }
    ctx.putImageData(pixels,0,0);
  }
  if(invert){
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const d=pixels.data;
    for(let i=0;i<d.length;i+=4) d[i]=d[i+1]=d[i+2]=Math.min(255,Math.max(0,(215-Math.min(d[i],d[i+1],d[i+2]))*4));
    ctx.putImageData(pixels,0,0);
  }
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
    if(!blob) return reject(Error());
    blob.arrayBuffer().then(bytes=>resolve({bytes,mode}),reject);
  }));
}

// Look for the dark tooltip by its top and side edges. Reading its heading
// separately from the description keeps a mention of a style out of the card.
function tagPanel(pixels,width) {
  const panel=(x,y)=>{
    if(y<0 || x<0 || x>=width)return false;
    const i=4*(y*width+x),r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    return r>=44 && r<=81 && Math.abs(r-g)<=9 && b-r>=10 && b-r<=28;
  };
  let best=null,score=0;
  for(const w of [80,96,108])for(let x=1;x<width-w;x++)for(let y=1;y<=80;y++){
    if(!panel(x+5,y+3)||!panel(x+22,y+3)||!panel(x+w-9,y+3)||!panel(x+w-10,y+16))continue;
    let points=0;
    for(let d=5;d<w-4;d+=3)points+=Number(panel(x+d,y+2))-Number(panel(x+d,y-2));
    for(let d=5;d<39;d+=2){
      points+=Number(panel(x+2,y+d))-Number(panel(x-2,y+d));
      points+=Number(panel(x+w-3,y+d))-Number(panel(x+w+1,y+d));
    }
    const ratio=points/(34+Math.ceil((w-9)/3));
    if(ratio<=0.48)continue;
    // A taller tooltip may contain dividers below its real top.
    if(!best || y<best.y-4 || (Math.abs(y-best.y)<=4 && ratio>score)){
      best={x,y,w};
      score=ratio;
    }
  }
  return best;
}

// Read only highlighted cells in Switch Form. A second highlight can be
// the Basic / Prismana tab. Its text must never select a rarity.
async function appearanceFrames(bitmap) {
  // Widths and offsets below are in a 219-high reference panel, from the right edge.
  const scale=bitmap.height/219;
  const canvas=document.createElement('canvas');
  const width=190;
  canvas.width=width;canvas.height=219;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,bitmap.width-width*scale,0,width*scale,bitmap.height,0,0,width,219);
  const pixels=ctx.getImageData(0,0,width,219).data;
  const at=(x,y)=>(y*width+width-x)*4;
  const box=tagPanel(pixels,width);
  const tag=box ? await frame(bitmap,[bitmap.width-(width-box.x)*scale,box.y*scale,
    box.w*scale,box.w*.46*scale],6,true) : null;
  const lines=[tag];
  for(const invert of [true,false]){
    lines.push(box ? await frame(bitmap,[bitmap.width-(width-box.x-box.w*.108)*scale,
      (box.y+box.w*.315)*scale,box.w*.8*scale,box.w*.13*scale],7,invert) : null);
  }
  const cells=[];
  for(const edge of [66,21]){
    let start=null;
    for(let y=46;y<=187;y++){
      const i=at(edge,y),r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      if(r>175 && r<220 && b-r>27 && g-r>10 && b>224){
        start??=y;
        continue;
      }
      if(start!==null && y-start>=9 && y-start<=16){
        cells.push([bitmap.width-(edge+27)*scale,(Math.round((start+y-1)/2)-6.9)*scale,30*scale,14*scale]);
      }
      start=null;
    }
  }
  if(!cells.length || cells.length>2)return lines;
  const title=await frame(bitmap,[bitmap.width-110*scale,27*scale,90*scale,15*scale],7);
  const patches=[];
  for(const rect of cells)patches.push(await frame(bitmap,rect,6),await frame(bitmap,rect,6,true));
  return [...lines,title,...patches];
}

// The four Personality axes have a fixed order. Only decode complete,
// aligned blue/pink badges with white lettering on a dark tooltip.
function personalityBands(bitmap) {
  const ratio=bitmap.width/bitmap.height;
  const wide=ratio>=1.29 && ratio<2.5;
  if(!wide && (ratio<.5 || ratio>1.25))return null;
  const unit=wide ? bitmap.height*.41 : bitmap.width;
  const canvas=document.createElement('canvas');
  const w=canvas.width=240,h=canvas.height=wide?254:Math.round(240/ratio);
  const ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,wide?bitmap.width/2:0,wide?bitmap.height*.11:0,unit,unit*h/w,0,0,w,h);
  const d=ctx.getImageData(0,0,w,h).data;
  const bands=[];
  for(let y=0;y<h;y++){
    let left=-1,right=-1,blue=0,pink=0,light=0;
    for(let x=wide?40:6;x<(wide?139:118);x++){
      const i=(y*w+x)*4,r=d[i],g=d[i+1],b=d[i+2];
      if(r>158 && g>158 && b>165)light++;
      if(b>146 && b-r>38 && g-r>21 && b-g>10)blue++;
      else if(r>148 && r-g>31 && b-g>9 && r-b>9)pink++;
      else continue;
      // Ignore detached colored icons to the left of the panel.
      if(left<0 || x-right>16)left=x;
      right=x;
    }
    const count=Math.max(blue,pink);
    if(count<20 || Math.min(blue,pink)>8 || left>66 || right-left<30)continue;
    const prev=bands.at(-1),isBlue=blue>pink;
    if(prev && prev.isBlue===isBlue && y-prev.end<=5){
      prev.end=y;
      prev.light+=light;
      prev.left=Math.min(prev.left,left);
    }else bands.push({start:y,end:y,isBlue,left,light});
  }
  const rows=bands.filter(b=>b.end-b.start>=5 && b.end-b.start<23 && b.light>=5);
  if(rows.length!==4 || rows[0].start<24 || rows[0].start>75)return null;
  // There must also be a heading and a stat line under each badge.
  function lettering(top,bottom) {
    let bright=0,dark=0;
    for(let y=top;y<Math.min(h,bottom);y++)for(let x=rows[0].left;x<195;x++){
      const i=(y*w+x)*4;
      if(d[i]>151 && d[i+1]>151 && d[i+2]>151)bright++;
      if(d[i+2]<141 && d[i+1]<127 && d[i]<127)dark++;
    }
    return bright>14 && dark>bright;
  }
  if(!lettering(0,rows[0].start-3))return null;
  for(let j=0;j<4;j++){
    const row=rows[j],gap=j?row.start-rows[j-1].start:0;
    if(Math.abs(row.left-rows[0].left)>10 || (j && (gap<29 || gap>96)))return null;
    if(!lettering(row.end+2,row.end+19))return null;
    const background=(Math.round((row.start+row.end)/2)*w+157)*4;
    if(Math.max(d[background],d[background+1],d[background+2])>145)return null;
  }
  return rows.map(row=>row.isBlue);
}

export async function cardText(file,signal,review) {
  const bitmap=await createImageBitmap(file);
  const ready=models();
  let frames,bands,extraTitle=false;
  try {
    const {width:w,height:h}=bitmap;
    bands=review?personalityBands(bitmap):null;
    frames=[];
    if(w/h>=1.29 && w/h<2.5) {
      frames.push(await frame(bitmap,[w-h*.445,h*.166,h*.255,h*.072],7));
      frames.push(await frame(bitmap,[w/2+h*.055,h*.14,h*.36,h*.405],6,true));
      frames.push(await frame(bitmap,[w-h*.46,h*.13,h*.40,h*.27],11));
      // The appearance viewer puts its selected variant below the model.
      frames.push(await frame(bitmap,[w/2-h*.285,h*.94,h*.57,h*.048],7,true));
      frames.push({...await frame(bitmap,[w/2-h*.285,h*.018,h*.57,h*.18],11),requiresCaption:true});
      frames.push(...await appearanceFrames(bitmap));
      if(review && h>=360){
        frames.push(await frame(bitmap,[w-h*.416,h*.175,h*.25,h*.052],7,false,true));
        extraTitle=true;
      }
    } else frames.push(null,await frame(bitmap,[0,0,w,h],6,true),await frame(bitmap,[0,0,w,h],11));
  } finally {bitmap.close();}
  if(signal.aborted) throw Error();
  const worker=new Worker(new URL('./stats-worker.js?v=2',import.meta.url));
  let timer,stop,first;
  try {
    return await new Promise((resolve,reject)=>{
      stop=()=>reject(Error());
      signal.addEventListener('abort',stop,{once:true});

      const fallback=()=>first?resolve({first,bands,second:[]}):stop();
      worker.onerror=fallback;
      worker.onmessage=({data})=>{
        if(!Array.isArray(data))return fallback();
        if(!review)return resolve(data);
        if(extraTitle){
          const title=data.pop();
          if(title)data[0]+='\n'+title;
        }
        if(first)return resolve({first,bands,second:data});
        first=data;
        const retry=review(first,bands);
        if(!retry.length)return fallback();
        clearTimeout(timer);
        timer=setTimeout(fallback,12000);
        worker.postMessage({retry});
      };
      ready.then(pack=>{
        if(signal.aborted)return;
        // Downloads have their own inactivity budget. Start timing the
        // engine only once it can actually process this card.
        timer=setTimeout(stop,45000);
        worker.postMessage({frames,pack},frames.filter(Boolean).map(f=>f.bytes));
      }).catch(stop);
    });
  } finally {
    worker.terminate();
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  }
}
