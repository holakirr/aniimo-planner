// Only immutable recognition assets belong here. Never cache user files.
export async function sha256(bytes){
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('');
}

async function download(url,hash,signal){
  const controller=new AbortController();
  const abort=()=>controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort',abort,{once:true});
  let timer;
  const reset=()=>{
    clearTimeout(timer);
    timer=setTimeout(abort,6000);
  };
  try{
    reset();
    const response=await fetch(url,{signal:controller.signal});
    if(!response.ok)throw Error('Asset unavailable');
    const reader=response.body.getReader(), chunks=[];
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      chunks.push(value);
      reset();
    }
    const bytes=await new Blob(chunks).arrayBuffer();
    if(await sha256(bytes)!==hash)throw Error('Asset integrity');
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

export async function verifiedAsset(url,hash,signal){
  signal?.throwIfAborted();
  const {cache,bytes:hit}=await lookup(url,hash,signal);
  signal?.throwIfAborted();
  if(hit)return hit;
  let bytes;
  try{bytes=await download(url,hash,signal);}
  catch{
    signal?.throwIfAborted();
    const retry=new URL(url);
    retry.searchParams.set('retry','1');
    bytes=await download(retry,hash,signal);
  }
  if(cache)cache.put(url,new Response(bytes)).catch(()=>{});
  return bytes;
}
