export function boxCrop(source,box) {
  const {x,y,width:w,height:h}=box;
  const crop=new ImageData(w,h);
  for(let i=0;i<h;i++) {
    const offset=4*((i+y)*source.width+x);
    crop.data.set(source.data.subarray(offset,offset+4*w),4*i*w);
  }
  return crop;
}

// Coordinates are relative to screen height so that letterboxing and
// changes in resolution don't move a column. Never match within one frame.
export function boxFrame(source, picked, number) {
  const {width,height}=source;
  const frame=[];
  for(const match of picked) for(const box of match.boxes || []) {
    const {x,y,width:w,height:h}=box;
    box.crop=boxCrop(source,box);
    box.number=number;
    frame.push({box,x:(x+w/2-width/2)/height,y:(y+h)/height,id:match.entry.id});
  }
  return frame;
}

function difference(a,b,badge,dy=0) {
  let total=0,n=0;
  // Compare the digits separately. The element icon to their left
  // is often identical even for creatures of different power.
  for(let y=badge?30:6;y<(badge?39:28);y++) for(let x=badge?16:6;x<(badge?28:26);x++) {
    const offset=c=>4*(Math.floor((y+.5)*c.height/40)*c.width+Math.floor((x+.5)*c.width/32));
    const i=offset(a),j=offset(b)+4*b.width*dy;
    if(j<0 || j+2>=b.data.length)return Infinity;
    for(let k=0;k<3;k++) total+=Math.abs(a.data[i+k]-b.data[j+k]);
    n+=3;
  }
  return total/n;
}

// Only follow matches already accepted by the matcher. A possible repeat
// left checked for review still represents a separate animal.
function firstAppearance(box) {
  while(box.repeat && box.previous) box=box.previous;
  return box;
}

export function markOverlap(previous,frame) {
  const candidates=[];
  for(const old of previous) {
    const shifts=[];
    for(const a of old) for(const b of frame) {
      if(Math.abs(a.x-b.x)>.024 || (a.id && b.id && a.id!==b.id)) continue;
      const dy=b.y-a.y;
      // Decoding a compressed frame can move the detected row by a pixel.
      // Keep the portrait and its digits aligned by the same amount.
      let badge=Infinity;
      for(const delta of [0,-1,1]) {
        if(difference(a.box.crop,b.box.crop,false,delta)>22)continue;
        badge=Math.min(badge,difference(a.box.crop,b.box.crop,true,delta));
        if(badge<7)break;
      }
      if(badge>29) continue;
      let group=shifts.find(g=>Math.abs(g.dy-dy)<.018);
      if(!group) shifts.push(group={dy,pairs:[]});
      if(!group.pairs.some(p=>p.a===a || p.b===b)) group.pairs.push({a,b,badge});
    }
    for(const {pairs} of shifts) {
      if(pairs.length>=2 || pairs[0].badge<4) candidates.push(pairs);
    }
  }
  candidates.sort((a,b)=>b.length-a.length);
  for(const pairs of candidates) {
    const exact=pairs.filter(p=>p.badge<7);
    const strong=exact.length>=3 && exact.some(p=>difference(p.a.box.crop,exact[0].a.box.crop,false)>36);
    for(const {a,b,badge} of pairs) {
      if(b.box.previous) continue;
      b.box.previous=a.box;
      // Even a long run of the same form may represent distinct pets.
      b.box.repeat=strong && badge<7 && !candidates.some(other=>other!==pairs && other.length>=pairs.length &&
        other.some(p=>p.b===b && (p.badge>=7 ||
          firstAppearance(p.a.box)!==firstAppearance(a.box))));
    }
  }
  return frame.filter(p=>p.box.previous).length;
}
