// Fast sequential sampling for short, constant-rate AVC recordings.
// Leave other containers, timing edits, rotated and large videos to <video>.
function avcTrack(buffer, video) {
  const view=new DataView(buffer);
  let budget=20000;
  const u=i=>view.getUint32(i);
  const tag=i=>String.fromCharCode(...new Uint8Array(buffer,i,4));
  const require=ok=>{if(!ok)throw Error('Unsupported MP4');};
  function boxes(start,end,tracks=false){
    const out=new Map();
    for(let i=start;i<end;){
      const size=u(i);
      require(--budget>0 && size>=8 && i+size<=end);
      const name=tag(i+4);
      if(tracks && name==='trak'){
        const media=boxes(...boxes(i+8,i+size).get('mdia'));
        if(tag(media.get('hdlr')[0]+8)!=='vide'){i+=size;continue;}
        require(!out.has(name));
      }
      if(out.size<128)out.set(name,[i+8,i+size]);
      i+=size;
    }
    return out;
  }
  const child=(parent,key)=>boxes(...parent.get(key));
  const file=boxes(0,buffer.byteLength);
  const track=child(boxes(...file.get('moov'),true),'trak');
  const media=child(track,'mdia');
  const table=child(child(media,'minf'),'stbl');
  function row(key,stride,max=9000){
    const [start,end]=table.get(key);
    const count=u(start+4);
    require(count>0 && count<=max && end===start+8+stride*count);
    return start+8;
  }
  const [desc,end]=table.get('stsd');
  require(u(desc+4)===1 && tag(desc+12)==='avc1');
  const [a,b]=boxes(desc+8+86,end).get('avcC');
  require(b-a>=7 && b-a<=65536 && view.getUint8(a)===1);
  const codec='avc1.'+[1,2,3].map(i=>view.getUint8(a+i).toString(16).padStart(2,'0')).join('');
  const [md]=media.get('mdhd');
  const [tk]=track.get('tkhd');
  require(view.getUint8(md)===0 && view.getUint8(tk)===0 && u(tk+40)===65536 && u(tk+56)===65536);
  const ts=row('stts',8,1), count=u(ts), tick=u(ts+4);
  const fps=u(md+12)/tick;
  require(count<=9000 && fps>=1 && fps<=120 && Math.abs(count/fps-video.duration)<.003);
  const [sz,z]=table.get('stsz');
  require(!u(sz+4) && u(sz+8)===count && sz+12+4*count===z);
  // One video track, one sample description, and no splices.
  const sc=row('stsc',12), chunks=row('stco',4);
  const [lo,hi]=file.get('mdat');
  const offsets=[];
  let run=0,last=lo;
  require(u(sc)===1);
  for(let i=1;i<=u(chunks-4);i++){
    if(run+1<u(sc-4) && u(sc+12*(run+1))===i)run++;
    const n=u(sc+12*run+4);
    let pos=u(chunks+4*(i-1));
    require(u(sc+12*run+8)===1 && pos>=last && n && n<=count-offsets.length);
    for(let j=0;j<n;j++){
      const size=u(sz+12+4*offsets.length);
      require(size && pos+size<=hi);
      offsets.push(pos);
      pos+=size;
    }
    last=pos;
  }
  require(offsets.length===count && run+1===u(sc-4));
  const ss=table.has('stss')?row('stss',4):null;
  const keys=ss?new Set(Array.from({length:u(ss-4)},(_,i)=>u(ss+4*i))):null;
  let delay=0;
  if(table.has('ctts')){
    const ct=row('ctts',8);
    delay=u(ct+4);
    const seen=new Set();
    for(let i=0,n=0;i<u(ct-4);i++){
      const len=u(ct+8*i), shift=(u(ct+8*i+4)-delay)/tick;
      require(Number.isInteger(shift) && len<=count-n);
      for(let j=0;j<len;j++,n++)seen.add(n+shift);
    }
    require(seen.size===count && [...seen].every(i=>i>=0 && i<count));
  }
  if(track.has('edts')){
    const [edit,stop]=child(track,'edts').get('elst');
    require(stop-edit===20 && u(edit+4)===1 && u(edit+12)===delay && u(edit+16)===65536);
  }else require(delay===0);

  const samples=Array.from({length:count},(_,i)=>{
    const size=u(sz+12+4*i);
    const data=new Uint8Array(buffer,offsets[i],size);
    return {type:!keys || keys.has(i+1)?'key':'delta',timestamp:Math.round(1e6*i/fps),data};
  });
  return {config:{codec,description:buffer.slice(a,b)},samples,fps};
}

export async function sequential(file,video,times,signal,visit){
  if(!globalThis.VideoDecoder || file.size>64*1024*1024 || video.duration>120 ||
     video.videoWidth*video.videoHeight>2560*1440)return false;
  const {config,samples,fps}=avcTrack(await file.arrayBuffer(),video);
  signal.throwIfAborted();
  let index=0,number=0,error;
  const decoder=new VideoDecoder({
    error:e=>{error=e;},
    output:frame=>{
      try{
        if(signal.aborted || error)return;
        if(frame.displayWidth!==video.videoWidth || frame.displayHeight!==video.videoHeight)throw Error('Size mismatch');
        while(index<times.length && Math.floor(times[index]*fps+1e-6)===number)visit(frame,index++);
        number++;
      }catch(e){error=e;}finally{frame.close();}
    }
  });
  const close=()=>{if(decoder.state!=='closed')decoder.close();};
  const stalled=setTimeout(close,6000);
  signal.addEventListener('abort',close,{once:true});
  try{
    decoder.configure(config);
    for(const sample of samples){
      if(error)throw error;
      while(decoder.decodeQueueSize>12){
        signal.throwIfAborted();
        if(error)throw error;
        await new Promise(resolve=>setTimeout(resolve,4));
      }
      decoder.decode(new EncodedVideoChunk(sample));
    }
    await decoder.flush();
    return !error && number===samples.length && index===times.length;
  }finally{clearTimeout(stalled);signal.removeEventListener('abort',close);close();}
}
