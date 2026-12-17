import {sha256,verifiedAsset,download as fetchAsset} from './model-assets.js';
import {layout} from './ocr-layout.js';

let pending;
async function download(signal){
  // Separate, cacheable files avoid requiring support for HTTP range requests.
  // Old manifests, slow connections and partial deployments use the full pack.
  if(layout.parts && !navigator.connection?.saveData && !['slow-2g','2g'].includes(navigator.connection?.effectiveType)){
    const group=new AbortController();
    const abort=()=>group.abort();
    signal.addEventListener('abort',abort,{once:true});
    const parts=await Promise.all(layout.parts.map(async({size,hash},i)=>{
      const url=new URL('./assets/ocr/fast-'+i+'.bin?v='+hash.slice(0,16),import.meta.url);
      const bytes=await verifiedAsset(url,hash,group.signal);
      if(bytes.byteLength!==size)throw Error();
      return bytes;
    })).catch(()=>{group.abort();return null;});
    signal.removeEventListener('abort',abort);
    if(parts)return new Blob(parts).stream();
  }

  const url=new URL('./assets/ocr/fast.bin?v='+layout.hash.slice(0,16),import.meta.url);
  // Check the whole pack after decompression against layout.hash.
  return new Blob([await fetchAsset(url,null,signal,20000)]).stream();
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
    const timeout=setTimeout(()=>controller.abort(),180000);
    pending=load(controller.signal).catch(()=>{pending=null;return null;})
      .finally(()=>clearTimeout(timeout));
  }
  return pending;
}
