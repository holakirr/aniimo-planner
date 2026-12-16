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

// Read only highlighted cells in Switch Form. A second highlight can be
// the Basic / Prismana tab. Its text must never select a rarity.
async function appearanceFrames(bitmap) {
  // Widths and offsets below are in a 219-high reference panel, from the right edge.
  const scale=bitmap.height/219;
  const canvas=document.createElement('canvas');
  canvas.width=150;canvas.height=219;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,bitmap.width-150*scale,0,150*scale,bitmap.height,0,0,150,219);
  const pixels=ctx.getImageData(0,0,150,219).data;
  const at=(x,y)=>(y*150+150-x)*4;
  let dark=0;
  for(let y=24;y<58;y+=3)for(let x=69;x<137;x+=3){
    if(pixels[at(x,y)+1]<115)dark++;
  }
  const tag=dark>165 ? await frame(bitmap,[bitmap.width-143*scale,20*scale,83*scale,39*scale],6,true) : null;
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
  if(!cells.length || cells.length>2)return [tag];
  const title=await frame(bitmap,[bitmap.width-110*scale,27*scale,90*scale,15*scale],7);
  const patches=[];
  for(const rect of cells)patches.push(await frame(bitmap,rect,6),await frame(bitmap,rect,6,true));
  return [tag,title,...patches];
}

export async function cardText(file,signal) {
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
  let timer,stop;
  try {
    return await new Promise((resolve,reject)=>{
      stop=()=>reject(Error());
      signal.addEventListener('abort',stop,{once:true});
      timer=setTimeout(stop,45000);
      worker.onerror=stop;
      worker.onmessage=e=>Array.isArray(e.data)?resolve(e.data):stop();
      worker.postMessage(frames,frames.filter(Boolean).map(f=>f.bytes));
    });
  } finally {
    worker.terminate();
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  }
}
