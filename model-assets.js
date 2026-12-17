// Only immutable recognition assets belong here. Never cache user files.
export async function sha256(bytes){
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('');
}

export async function download(url,hash,signal,initial=6000,onFirstByte){
  const controller=new AbortController();
  const abort=()=>controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort',abort,{once:true});
  let timer;
  const reset=ms=>{
    clearTimeout(timer);
    timer=setTimeout(abort,ms);
  };
  try{
    reset(initial);
    const response=await fetch(url,{signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
    if(!response.ok)throw Error('Asset unavailable');
    const reader=response.body.getReader(), chunks=[];
    let size=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>16*1024*1024){abort();throw Error('Asset too large');}
      chunks.push(value);
      if(value.byteLength){
        onFirstByte?.();
        onFirstByte=null;
        reset(20000);
      }
    }
    const bytes=await new Blob(chunks).arrayBuffer();
    if(hash && await sha256(bytes)!==hash)throw Error('Asset integrity');
    return bytes;
  }finally{
    signal?.removeEventListener('abort',abort);
    clearTimeout(timer);
  }
}

// A blocked storage backend must not hold up the network path.
async function lookup(url,hash,signal){
  let timer,wake;
  const skip=new Promise(resolve=>{
    wake=()=>resolve({});
    timer=setTimeout(wake,250);
    signal?.addEventListener('abort',wake,{once:true});
  });
  async function read(){
    const cache=await caches.open('aniimo-recognition-v1');
    const stored=await cache.match(url);
    if(stored){
      const bytes=await stored.arrayBuffer();
      if(await sha256(bytes)===hash)return {cache,bytes};
    }
    return {cache};
  }
  try{return await Promise.race([skip,read().catch(()=>({}))]);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',wake);}
}

// Pin only the six public binaries. No inputs, URL parameters or cookies
// from the current page are passed to the CDN.
const cdn='https://cdn.jsdelivr.net/gh/holakirr/aniimo-planner@9dae0369463480d2113d64660c6a80628c5c147f/assets/';
function mirror(url){
  if(location.origin!=='https://aniimo.holakirr.com' || url.origin!==location.origin)return null;
  const path=url.pathname.match(/^\/assets\/(ocr\/fast-[0-3]|portrait-(?:card|box))\.bin$/);
  return path?new URL(path[1]+'.bin',cdn):null;
}

// Use the existing connection first. If no data arrives, let the mirror
// compete without throwing away an in-flight response. Metered connections
// only switch on failure. The first SHA-verified result wins.
async function retrieve(url,remote,hash,signal){
  if(!remote)return download(url,hash,signal);
  const controller=new AbortController();
  let start,timer;
  const gate=new Promise(resolve=>{start=resolve;});
  const stop=()=>{clearTimeout(timer);controller.abort();start();};
  signal?.throwIfAborted();
  signal?.addEventListener('abort',stop,{once:true});
  if(!navigator.connection?.saveData && !['slow-2g','2g'].includes(navigator.connection?.effectiveType)){
    timer=setTimeout(start,1000);
  }
  try{
    const primary=download(url,hash,controller.signal,10000,()=>clearTimeout(timer));
    primary.catch(start);
    const secondary=gate.then(()=>download(remote,hash,controller.signal,10000));
    return await Promise.any([primary,secondary]);
  }finally{
    signal?.removeEventListener('abort',stop);
    stop();
  }
}

export async function verifiedAsset(url,hash,signal){
  signal?.throwIfAborted();
  const {cache,bytes:hit}=await lookup(url,hash,signal);
  signal?.throwIfAborted();
  if(hit)return hit;
  let bytes;
  try{bytes=await retrieve(url,mirror(url),hash,signal);}
  catch{
    signal?.throwIfAborted();
    const retry=new URL(url);
    retry.searchParams.set('retry','1');
    bytes=await download(retry,hash,signal,20000);
  }
  if(cache)cache.put(url,new Response(bytes)).catch(()=>{});
  return bytes;
}
