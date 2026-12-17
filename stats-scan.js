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

// Average ink densities of digits 1–9 on the smallest disks. Each row
// stores a 9x9 grid at 4 bits per sample. Interpolate on the same circular
// mask as the generated font templates.
const tinyDigits=[
  '000010000001452000001695100000496100000386100000386100000376100000254100000011000',
  '0013420000026763000024686100001486100001574000015862000049a8410003776400000122100',
  '001231000003564100003588300001587200000487200001478300014688300003564100000220000',
  '0001221000012463000114894101126994111148995111269aa621013579620001136300000111100',
  '001232100003798400014895210114785211113689511112469611014578510014785200001221100',
  '000110000000362000001694000004895200006868500006858610005767500001575200000121000',
  '001121100004665300003688300001377200000275100000483000002672000002541000000110000',
  '001343100013787410025878620015988620015999611026768720026878720014787510001242100',
  '00124210001478851013688974113786874122689a73212369a621121488421012575310001242100',
];
function tinyInk(n,x,y){
  const grid=tinyDigits[n-1];
  const sample=(a,b)=>a>=0&&a<9&&b>=0&&b<9?parseInt(grid[b*9+a],16):0;
  const u=x/2.1+4,v=y/2.1+4;
  const a=Math.floor(u),b=Math.floor(v),f=u-a,g=v-b;
  return (1-g)*((1-f)*sample(a,b)+f*sample(a+1,b))+
    g*((1-f)*sample(a,b+1)+f*sample(a+1,b+1));
}

// Zero-mean, unit-length glyphs for normalized cross-correlation. Generate
// them locally so screenshots and extracted labels never leave the browser.
function templates(level, soft) {
  const key=level?'level':soft;
  if(cache.has(key))return cache.get(key);
  const ctx = surface(120,60);
  // A 360–480p capture has only a few pixels per digit. Match the blur
  // introduced by downsampling instead of accepting weaker correlations.
  if(soft)ctx.filter='blur(2.5px)';
  const list = [];
  for (let n = level ? 1 : 0; n <= (level ? 100 : 10); n++) {
    if(soft==='tiny' && n>=1 && n<10){
      const samples=[];
      for(let y=-9;y<=9;y++)for(let x=-10;x<=10;x++){
        if(x*x+y*y<=100)samples.push(tinyInk(n,x,y));
      }
      const mean=samples.reduce((a,b)=>a+b)/samples.length;
      const norm=Math.hypot(...samples.map(v=>v-mean));
      list.push({n,weights:Float32Array.from(samples,v=>(v-mean)/norm)});
      if(n!==1)continue;
    }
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
  cache.set(key,list);
  return list;
}

function read(gray, cx, cy, level=false, inverse=false, soft=false, onWeak) {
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
    for(const {n,weights} of templates(level,soft)) {
      let dot = 0;
      for(let i=0; i<values.length; i++) dot -= weights[i]*values[i];
      const drift=soft==='tiny' ? .002*(dx*dx+dy*dy) : 0;
      const score = (inverse ? -dot : dot)/norm-drift;
      scores[n] = Math.max(scores[n] || 0,score);
    }
  }
  const [first,second] = Object.keys(scores).sort((a,b)=>scores[b]-scores[a]);
  const tiny=soft==='tiny';
  // A blurred 3 and 5 differ by only a few pixels in the top stroke.
  const ambiguous=tiny && first==='3' && (second==='5' || second==='8');
  const gap=ambiguous ? .022 : tiny ? .006 : soft ? .008 : .015;
  const minimum=soft==='soft' ? .78 : .72;
  const margin=scores[first]-scores[second];
  if(!(scores[first]>minimum && margin>gap))return null;
  if(onWeak && scores[first]<.78 && margin<.06)onWeak(Number(second));
  return Number(first);
}

// Locate the six disks together. A dark disk can have light digits.
function circleOffsets(radius){
  return Int32Array.from({length:16},(_,i)=>{
    const a=i*Math.PI/8;
    return 4*(Math.round(radius*Math.cos(a))+1080*Math.round(radius*Math.sin(a)));
  });
}
const ringOffsets=circleOffsets(10), outerOffsets=circleOffsets(14);
const vertical=3*1080*4;
const ring=[[-8,0],[8,0],[0,-8],[0,8],[-6,-6],[6,-6],[-6,6],[6,6]];
const slotOffsets=slots.map(([x,y])=>4*(x+y*1080));
function locate(data) {
  let best=0, centre;
  for(let x=200;x<=300;x++)for(let y=580;y<=644;y++){
    let score=0,hits=0;
    for(const offset of slotOffsets){
      const p=4*(y*1080+x+540)+1+offset;
      let rim=0,outside=0;
      for(let i=0;i<16;i++){
        rim+=data[p+ringOffsets[i]];
        outside+=data[p+outerOffsets[i]];
      }
      const core=data[p-12]+data[p+12]+data[p-vertical]+data[p+vertical];
      const edge=Math.abs(rim-outside);
      if(edge>16*13)hits++;
      score+=edge+.4*Math.abs(rim-4*core);
    }
    if(hits>=4 && score>best){
      best=score;
      centre=[x,y];
    }
  }
  return centre;
}

export async function scanStats(file,video=false) {
  const bitmap=await createImageBitmap(file);
  try {
    const alternatives=video ? [] : null;
    const original=readPanel(bitmap,alternatives);
    if(!video || bitmap.height<540 || original.level==null ||
       !original.individual?.includes(null))return original;
    // Video encoders often upscale soft glyphs. Require agreement across
    // resamplings and the same level before recovering missing digits.
    const passes=[];
    for(const height of [384,396,416]){
      const ctx=surface(Math.round(bitmap.width*height/bitmap.height),height);
      ctx.drawImage(bitmap,0,0,ctx.canvas.width,height);
      const pass=readPanel(ctx.canvas);
      if(pass.level===original.level && pass.individual)passes.push(pass.individual);
    }
    if(passes.length===3){
      original.individual=original.individual.map((value,i)=>{
        const digit=passes[0][i];
        if(digit==null || !passes.every(pass=>pass[i]===digit))return value;
        if(value==null || value===digit)return digit;
        // A resampling is not an independent observation. Only reconsider
        // a weak disk if its runner-up matches three identical full panels
        // and every other legible original digit agrees.
        const reliable=alternatives[i]===digit &&
          passes.every(pass=>pass.every((n,j)=>n!=null && n===passes[0][j])) &&
          original.individual.filter(n=>n!=null).length>=4 &&
          original.individual.every((n,j)=>j===i || n==null || n===passes[0][j]);
        return reliable ? digit : null;
      });
    }
    return original;
  } finally {bitmap.close();}
}

function readPanel(bitmap,alternatives) {
  const soft=bitmap.height<420?'tiny':bitmap.height<540?'soft':false;
  const ctx=surface(1080,1080);
  if(bitmap.height<360 || bitmap.width<bitmap.height*.5) return {level:null};
  const width=bitmap.height;
  ctx.drawImage(bitmap,bitmap.width-width,0,width,bitmap.height,0,0,1080,1080);
  const data=ctx.getImageData(0,0,1080,1080).data;
  const gray=(x,y)=>data[(y*1080+x+540)*4+1];
  const centre=locate(data);
  if(!centre) return {level:null};
  const [x,y]=centre;
  const individual=slots.map(([dx,dy],i)=>{
    // A dark disk contains the combined value, even when it is below 10.
    const cx=x+dx,cy=y+dy;
    if(ring.filter(([i,j])=>gray(cx+i,cy+j)>109).length<4)return null;
    return read(gray,cx,cy,false,false,soft,alternatives && (n=>{alternatives[i]=n;}));
  });
  // Yellow-on-dark disks include acquired potential. read() only accepts
  // dark-on-light disks. Fill the missing entries from the white-on-dark
  // Innate Potential column if a consistent breakdown is actually visible.
  if(individual.includes(null)) {
    const innate=slots.map((_,i)=>read(gray,x-368,y-189+Math.round(i*54.3),false,true,soft));
    if(innate.filter(n=>n!==null).length>=4 &&
       innate.every((n,i)=>n===null || individual[i]===null || individual[i]===n)) {
      innate.forEach((n,i)=>{ individual[i] ??= n; });
    }
  }
  const level=read(gray,x+145,y-377,true);
  if(level===null && individual.filter(n=>n!==null).length<3) return {level:null};
  return {individual, level};
}
