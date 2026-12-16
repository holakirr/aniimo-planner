function frame(bitmap,rect,mode,invert=false) {
  const [x,y,w,h]=rect;
  const canvas=document.createElement('canvas');
  const scale=Math.min(4,2400/w,2100/h);
  canvas.width=Math.round(w*scale);
  canvas.height=Math.round(h*scale);
  const ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,x,y,w,h,0,0,canvas.width,canvas.height);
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

export async function cardText(file,signal,review) {
  const bitmap=await createImageBitmap(file);
  let frames;
  try {
    const {width:w,height:h}=bitmap;
    frames=[];
    if(w/h>1.4 && w/h<2.5) {
      frames.push(await frame(bitmap,[w-h*.445,h*.166,h*.255,h*.072],7));
      frames.push(await frame(bitmap,[w/2+h*.055,h*.14,h*.36,h*.405],6,true));
      frames.push(await frame(bitmap,[w-h*.46,h*.13,h*.40,h*.27],11));
      // The appearance viewer puts its selected variant below the model.
      frames.push(await frame(bitmap,[w/2-h*.285,h*.94,h*.57,h*.048],7,true));
      frames.push({...await frame(bitmap,[w/2-h*.285,h*.018,h*.57,h*.18],11),requiresCaption:true});
      frames.push(...await appearanceFrames(bitmap));
    } else frames.push(null,await frame(bitmap,[0,0,w,h],6,true),await frame(bitmap,[0,0,w,h],11));
  } finally {bitmap.close();}
  if(signal.aborted) throw Error();
  const worker=new Worker(new URL('./stats-worker.js',import.meta.url));
  let timer,stop,first;
  try {
    return await new Promise((resolve,reject)=>{
      stop=()=>reject(Error());
      signal.addEventListener('abort',stop,{once:true});
      timer=setTimeout(stop,45000);
      const fallback=()=>first?resolve({first,second:[]}):stop();
      worker.onerror=fallback;
      worker.onmessage=({data})=>{
        if(!Array.isArray(data))return fallback();
        if(!review)return resolve(data);
        if(first)return resolve({first,second:data});
        first=data;
        const retry=review(first);
        if(!retry.length)return fallback();
        clearTimeout(timer);
        timer=setTimeout(fallback,12000);
        worker.postMessage({retry});
      };
      worker.postMessage(frames,frames.filter(Boolean).map(f=>f.bytes));
    });
  } finally {
    worker.terminate();
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  }
}
