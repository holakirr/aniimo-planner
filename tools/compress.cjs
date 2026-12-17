// Build only. Install zopfli==0.4.3 in the selected Python environment.
const {execFileSync}=require('node:child_process');
module.exports=(input,iterations)=>execFileSync(process.env.PYTHON || 'python3',[
  '-c','import sys,zopfli.gzip;sys.stdout.buffer.write(zopfli.gzip.compress(sys.stdin.buffer.read(),numiterations=int(sys.argv[1])))',String(iterations)
],{input,maxBuffer:16000000});
