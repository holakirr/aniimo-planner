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
