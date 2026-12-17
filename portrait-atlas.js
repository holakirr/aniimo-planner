import {predict,expand} from './portrait-codec.js';
import {sha256,verifiedAsset} from './model-assets.js';
import {layout,files} from './portrait-layout.js';

const pending=new Map();
async function load(key){
  if(!globalThis.DecompressionStream || !globalThis.crypto?.subtle)return null;
  const {hash,rawLength,rawHash,length}=files[key];
  const url=new URL('./assets/portrait-'+key+'.bin?v='+hash.slice(0,16),import.meta.url);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),180000);
  let bytes;
  try{bytes=await verifiedAsset(url,hash,controller.signal);}
  finally{clearTimeout(timer);}
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer=await new Response(stream).arrayBuffer();
  if(!rawHash)return buffer.byteLength===length?buffer:null;
  const data=new Uint8Array(buffer);
  const raw=key==='box'?predict(data,layout):expand(data,rawLength);
  if(raw.length!==rawLength || await sha256(raw)!==rawHash)return null;
  return raw.buffer;
}

export function preparePortraits(key){
  if(!pending.has(key)){
    const task=load(key).catch(()=>null);
    pending.set(key,task);
    // Keep a failed batch on the image fallback without poisoning later visits.
    task.then(value=>{
      if(!value)setTimeout(()=>pending.delete(key),30000);
    });
  }
  return pending.get(key);
}

// Card and grid canvases use different scaling settings. Never substitute
// one for the other. A missing or stale file falls back to original images.
export async function atlasPixels(entry,mode='box'){
  if(entry.image!=='assets/pets/'+entry.id+'.webp' || !Object.hasOwn(layout,entry.id))return null;
  const key=mode==='card'?'card':'box';
  const buffer=await preparePortraits(key);
  if(!buffer)return null;
  const [offset,w,h,index]=layout[entry.id];
  if(mode==='card')return {width:80,height:80,data:new Uint8ClampedArray(buffer,index*25600,25600)};
  const square=mode==='square';
  const start=square && (w!==80 || h!==80)?offset+w*h*4:offset;
  const width=square?80:w,height=square?80:h;
  return {width,height,data:new Uint8ClampedArray(buffer,start,width*height*4)};
}
