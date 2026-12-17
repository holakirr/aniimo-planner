import {layout} from './ocr-layout.js';

let pending;
async function sha256(buffer){
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
  return Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('');
}

async function download(signal){
  // Separate, cacheable files avoid requiring support for HTTP range requests.
  // Old manifests, slow connections and partial deployments use the full pack.
  if(layout.parts && !navigator.connection?.saveData && !['slow-2g','2g'].includes(navigator.connection?.effectiveType)){
    const group=new AbortController();
    const abort=()=>group.abort();
    signal.addEventListener('abort',abort,{once:true});
    const parts=await Promise.all(layout.parts.map(async({size,hash},i)=>{
      const url=new URL('./assets/ocr/fast-'+i+'.bin?v='+hash.slice(0,16),import.meta.url);
      const response=await fetch(url,{signal:group.signal});
      if(!response.ok)throw Error();
      const bytes=await response.arrayBuffer();
      if(bytes.byteLength!==size || await sha256(bytes)!==hash)throw Error();
      return bytes;
    })).catch(()=>{group.abort();return null;});
    signal.removeEventListener('abort',abort);
    if(parts)return new Blob(parts).stream();
  }

  const url=new URL('./assets/ocr/fast.bin?v='+layout.hash.slice(0,16),import.meta.url);
  const response=await fetch(url,{signal});
  if(!response.ok)throw Error();
  return response.body;
}

async function load(signal){
  const stream=(await download(signal)).pipeThrough(new DecompressionStream('gzip'));
  const buffer=await new Response(stream).arrayBuffer();
  if(buffer.byteLength!==layout.total)throw Error();
  if(await sha256(buffer)!==layout.hash)throw Error();
  return {
    wasm:new Uint8Array(buffer,0,layout.wasm),
    eng:new Uint8Array(buffer,layout.wasm,layout.eng),
    rus:new Uint8Array(buffer,layout.wasm+layout.eng)
  };
}

// Share only immutable assets. Each card still gets an isolated OCR engine.
export function models(){
  if(!globalThis.DecompressionStream || !globalThis.crypto?.subtle)return Promise.resolve(null);
  if(!pending){
    // A stalled connection must not block all subsequent imports in this tab.
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),30000);
    pending=load(controller.signal).catch(()=>{pending=null;return null;})
      .finally(()=>clearTimeout(timeout));
  }
  return pending;
}
