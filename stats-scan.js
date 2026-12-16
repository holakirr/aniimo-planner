// Box / Combat panel. Positions in a 1080px high frame, relative to the
// centre of the stat hexagon. The larger numbers outside it are base stats.
const slots = [[0,-90],[77,-43],[77,43],[0,91],[-77,43],[-77,-43]];
const cache = new Map();

function surface(w,h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d', {willReadFrequently:true});
}

// Zero-mean, unit-length glyphs for normalized cross-correlation. Generate
// them locally so screenshots and extracted labels never leave the browser.
function templates(level) {
  if (cache.has(level)) return cache.get(level);
  const ctx = surface(120,60);
  const list = [];
  for (let n = level ? 1 : 0; n <= (level ? 100 : 20); n++) {
    for (const font of ['Arial','system-ui','Trebuchet MS']) {
      ctx.clearRect(0,0,120,60);
      ctx.font = 'bold 42px ' + font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(n),60,45);
      const data = ctx.getImageData(0,0,120,60).data;
      const samples = [];
      const scale = level ? 1.55 : 2.22;
      const width = level ? 26 : 10, height = level ? 13 : 9;
      let total = 0, squares = 0;
      for(let y=-height; y<=height; y++) {
        for(let x=-width; x<=width; x++) {
          if (!level && x*x+y*y>100) continue;
          const weight = data[(Math.round(30+y*scale)*120+Math.round(60+x*scale))*4+3]/255;
          samples.push(weight);
          total += weight;
          squares += weight*weight;
        }
      }
      const norm = Math.sqrt(squares-total*total/samples.length);
      list.push({n, weights:Float32Array.from(samples, v => (v-total/samples.length)/norm)});
    }
  }
  cache.set(level,list);
  return list;
}

function read(gray, cx, cy, level=false, inverse=false) {
  const scores = [];
  const width = level ? 26 : 10, height = level ? 13 : 9;
  for(let dy=-2; dy<=2; dy++) for(let dx=-2; dx<=2; dx++) {
    const values = [];
    let sum=0, squares=0;
    for(let y=-height; y<=height; y++) {
      for(let x=-width; x<=width; x++) {
        if (!level && x*x+y*y>100) continue;
        const v=gray(cx+dx+x,cy+dy+y);
        values.push(v);
        sum+=v;
        squares+=v*v;
      }
    }
    const norm = Math.sqrt(squares-sum*sum/values.length);
    if (norm < 12*Math.sqrt(values.length)) continue;
    for(const {n,weights} of templates(level)) {
      let dot = 0;
      for(let i=0; i<values.length; i++) dot -= weights[i]*values[i];
      const score = (inverse ? -dot : dot)/norm;
      scores[n] = Math.max(scores[n] || 0,score);
    }
  }
  const [first,second] = Object.keys(scores).sort((a,b)=>scores[b]-scores[a]);
  return scores[first]>.72 && scores[first]-scores[second]>.015 ? Number(first) : null;
}

// Locate the six disks together. A dark disk can have light digits.
function locate(gray) {
  let best=0, centre;
  for(let x=200;x<=300;x++) for(let y=607;y<=623;y++) {
    let score=0, hits=0;
    for(const [dx,dy] of slots) {
      let diff=0;
      for(let i=0;i<16;i++) {
        const a=i*Math.PI/8;
        const sample=r=>gray(x+dx+Math.round(r*Math.cos(a)),y+dy+Math.round(r*Math.sin(a)));
        diff+=sample(10)-sample(14);
      }
      score+=Math.abs(diff);
      if(Math.abs(diff)>16*25) hits++;
    }
    if(hits>=4 && score>best) {
      best=score;
      centre=[x,y];
    }
  }
  return centre;
}

export async function scanStats(file) {
  const bitmap=await createImageBitmap(file);
  const ctx=surface(1080,1080);
  try {
    if(bitmap.height<540 || bitmap.width<bitmap.height*.5) return {level:null};
    const width=bitmap.height;
    ctx.drawImage(bitmap,bitmap.width-width,0,width,bitmap.height,0,0,1080,1080);
  } finally { bitmap.close(); }
  const data=ctx.getImageData(0,0,1080,1080).data;
  const gray=(x,y)=>data[(y*1080+x+540)*4+1];
  const centre=locate(gray);
  if(!centre) return {level:null};
  const [x,y]=centre;
  const individual=slots.map(([dx,dy])=>read(gray,x+dx,y+dy));
  // Yellow-on-dark disks include acquired potential. read() only accepts
  // dark-on-light disks. Fill the missing entries from the white-on-dark
  // Innate Potential column if a consistent breakdown is actually visible.
  if(individual.includes(null)) {
    const innate=slots.map((_,i)=>read(gray,x-368,y-189+Math.round(i*54.3),false,true));
    if(innate.filter(n=>n!==null).length>=4 &&
       innate.every((n,i)=>n===null || individual[i]===null || individual[i]===n)) {
      innate.forEach((n,i)=>{ individual[i] ??= n; });
    }
  }
  const level=read(gray,x+145,y-377,true);
  if(level===null && individual.filter(n=>n!==null).length<3) return {level:null};
  return {individual, level};
}
