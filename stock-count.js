// Local OCR for a single integer below a matched inventory icon.
// Keep the original label visible even when the classifier abstains.
import {readStrip} from './strip-digits.js';

let templates;
export function components(mask, w, h) {
  const seen = new Uint8Array(mask.length), boxes = [];
  for (let i=0; i<mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    const queue=[i];
    seen[i]=1;
    let left=w, top=h, right=0, bottom=0;
    for (let j=0; j<queue.length; j++) {
      const n=queue[j], x=n%w, y=Math.floor(n/w);
      left=Math.min(left,x); right=Math.max(right,x);
      top=Math.min(top,y); bottom=Math.max(bottom,y);
      for (let row=Math.max(y-1,0); row<=Math.min(y+1,h-1); row++)
        for (let col=Math.max(x-1,0); col<=Math.min(x+1,w-1); col++) {
          const k=row*w+col;
          if (mask[k] && !seen[k]) {seen[k]=1; queue.push(k);}
        }
    }
    if (queue.length>=2) boxes.push({left,top,right,bottom,height:bottom-top+1,width:right-left+1});
  }
  return boxes;
}

function glyph(mask,w,box) {
  const pixels=new Uint8Array(12*18);
  for(let y=0;y<18;y++) for(let x=0;x<12;x++)
    pixels[y*12+x]=mask[(box.top+Math.floor((y+.5)*box.height/18))*w+box.left+Math.floor((x+.5)*box.width/12)];
  return {pixels,ratio:box.width/box.height};
}

function alphabet() {
  const c=document.createElement('canvas');
  c.width=c.height=64;
  const ctx=c.getContext('2d',{willReadFrequently:true}), examples=[];
  for(const font of ['Arial','system-ui','Verdana']) for(const weight of [400,700])
    for(const size of [15,22,36]) for(let digit=0;digit<10;digit++) {
      ctx.clearRect(0,0,64,64);
      ctx.font=weight+' '+size+'px '+font;
      ctx.fillText(String(digit),5,48);
      const data=ctx.getImageData(0,0,64,64).data;
      const mask=Uint8Array.from({length:4096},(_,i)=>Number(data[i*4+3]>120));
      const boxes=components(mask,64,64);
      if(boxes.length===1) examples.push({...glyph(mask,64,boxes[0]),digit});
    }
  return examples;
}

function classify(sample) {
  templates ??= alphabet();
  const scores=Array(10).fill(Infinity);
  for(const ref of templates) {
    let mismatch=0;
    for(let i=0;i<sample.pixels.length;i++) mismatch+=sample.pixels[i]^ref.pixels[i];
    scores[ref.digit]=Math.min(scores[ref.digit],mismatch/216+.24*Math.abs(sample.ratio-ref.ratio));
  }
  const score=Math.min(...scores), digit=scores.indexOf(score);
  scores[digit]=Infinity;
  return {digit,score,margin:Math.min(...scores)-score};
}

// A closed lower or upper loop disambiguates narrow 6/9 glyphs from 5/3.
function classifyStrip(mask,w,box) {
  const sample=glyph(mask,w,box);
  const digit=classify(sample);
  const holes=components(sample.pixels.map(bit=>1-bit),12,18)
    .filter(b=>b.left>0 && b.top>0 && b.right<11 && b.bottom<17 && b.width>=2 && b.height>=2);
  if(digit.digit===8 && holes.length===2 && holes[0].bottom<holes[1].top && digit.score<.23) return digit;
  if([0,6,9].includes(digit.digit)) {
    if(holes.length!==1) return null;
    const center=(holes[0].top+holes[0].bottom)/2;
    if((digit.digit===6 && center<10) || (digit.digit===9 && center>7) ||
        (digit.digit===0 && Math.abs(center-8.5)>2)) return null;
    return digit.score<=.275 && digit.margin>.009 ? digit : null;
  }
  return digit.score<=(digit.digit===1 ? .23 : .21) && digit.margin>.055 ? digit : null;
}

export function readCount({data,width:w,height:h}, lightStrip=false) {
  const gray=new Uint8Array(w*h), candidates=new Map();
  for(let i=0;i<gray.length;i++) gray[i]=(data[i*4]*3+data[i*4+1]*6+data[i*4+2])/10;
  for(const limit of lightStrip ? [130,145,160,175,190] : [150,185,215,115,95,60]) {
    const mask=gray.map(n=>Number(!lightStrip && limit>128?n>limit:n<limit));
    const boxes=components(mask,w,h).sort((a,b)=>a.left-b.left);
    const possible=boxes.filter(b=>b.height>=9 && b.height<h*.68 && b.width<=b.height && b.width>=b.height*.18);
    if(possible.length>25) continue;
    const checked=new Set();
    for(const anchor of possible) {
      if(checked.has(anchor)) continue;
      const row=boxes.filter(b=>Math.abs(b.bottom-anchor.bottom)<=anchor.height*.22 &&
        Math.abs(b.height-anchor.height)<=anchor.height*.2);
      row.forEach(b=>checked.add(b));
      const first=row[0], last=row.at(-1);
      if(row.length>9 || first.left<2 || last.right>=w-2 ||
        row.some((b,i)=>b.top<1 || b.bottom>=h-1 || b.width>b.height ||
          (i && (b.left<=row[i-1].right || b.left-row[i-1].right>b.height*.65)))) continue;
      // Reject punctuation, suffixes, truncated digits and joined characters.
      if(boxes.some(b=>!row.includes(b) && b.right>=first.left-anchor.height*.65 &&
        b.left<=last.right+anchor.height*.65 && b.bottom>=anchor.top && b.top<=anchor.bottom)) continue;
      if(lightStrip && (Math.abs(first.left+last.right+1-w)>w*.13 ||
        row.some(b=>b.height<h*.32 || b.width>b.height*.9))) continue;
      const digits=row.map(b=>lightStrip?classifyStrip(mask,w,b):classify(glyph(mask,w,b)));
      if(digits.some(d=>!d || (!lightStrip && (d.score>.165 || d.margin<.024))) || (digits.length>1 && !digits[0].digit)) continue;
      const value=digits.map(d=>d.digit).join('');
      candidates.set(value,(candidates.get(value)||0)+1);
    }
  }
  // On compressed screenshots the digit height can be just five pixels.
  // Never override conflicting readings or apply strip geometry to a loose icon.
  if(lightStrip && !candidates.size) return readStrip(gray,w,h);
  if(candidates.size!==1) return null;
  const [[value,votes]]=candidates;
  if(votes>=2) return Number(value);
  return lightStrip && readStrip(gray,w,h)===Number(value) ? Number(value) : null;
}

export function stockLabel(bitmap,source,match) {
  const sx=bitmap.width/source.width, sy=bitmap.height/source.height;
  const size=Math.max(match.width,match.height), width=Math.min(480,Math.round(size*sx*1.9));
  const label=document.createElement('canvas');
  label.width=width;
  label.height=Math.round(width*.60/1.9);
  const ctx=label.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(bitmap,(match.x+match.width/2-size*.95)*sx,(match.y+match.height-size*.23)*sy,
    size*1.9*sx,size*.60*sy,0,0,label.width,label.height);
  label.className='recognition-label';
  label.setAttribute('role','img');
  label.setAttribute('aria-label','Количество на снимке');
  // A leading digit may sit entirely outside the icon's column.
  // Show the wider strip and only accept a consistent reading in both crops.
  const inset=Math.round(width*.34/1.9);
  const count=readCount(ctx.getImageData(inset,0,width-2*inset,label.height));
  const wide=count===null ? null : readCount(ctx.getImageData(0,0,width,label.height));
  return {label,count:count===wide ? count : null};
}
