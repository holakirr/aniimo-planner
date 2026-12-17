// PNG Paeth predictor on RGBA channels. Encode backwards to keep neighbours intact.
export function predict(bytes,layout,encode=false){
  function tile(offset,width,height){
    const row=width*4, end=offset+row*height;
    if(end>bytes.length)throw Error('Invalid portrait extent');
    for(let i=encode?end-1:offset;encode?i>=offset:i<end;i+=encode?-1:1){
      const left=(i-offset)%row>=4,above=i-offset>=row;
      const a=left?bytes[i-4]:0,b=above?bytes[i-row]:0,c=left&&above?bytes[i-row-4]:0;
      const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);
      const value=da<=db && da<=dc?a:db<=dc?b:c;
      bytes[i]+=encode?-value:value;
    }
  }
  for(const [offset,w,h] of Object.values(layout)){
    tile(offset,w,h);
    if(w!==80 || h!==80)tile(offset+w*h*4,80,80);
  }
  return bytes;
}

// One presence bit per RGBA pixel. The remaining pixels follow in raster order.
export function sparse(bytes){
  const mask=Math.ceil(bytes.length/32);
  const out=new Uint8Array(mask+bytes.length);
  let next=mask;
  for(let i=0;i<bytes.length;i+=4){
    if(!(bytes[i]|bytes[i+1]|bytes[i+2]|bytes[i+3]))continue;
    out[i>>5]|=1<<((i>>2)%8);
    out.set(bytes.subarray(i,i+4),next);
    next+=4;
  }
  return out.subarray(0,next);
}

export function expand(bytes,length){
  const out=new Uint8Array(length);
  let next=Math.ceil(length/32);
  for(let i=0;i<length;i+=4){
    if(!(bytes[i>>5] & (1<<((i>>2)%8))))continue;
    out.set(bytes.subarray(next,next+4),i);
    next+=4;
  }
  if(next!==bytes.length)throw Error('Invalid portrait stream');
  return out;
}
