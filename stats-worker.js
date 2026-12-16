// One dedicated worker per card. No screenshot or OCR result leaves the device.
importScripts('./assets/ocr/tesseract-core-lstm.wasm.js');
self.onmessage=async({data})=>{
  try {
    const core=await TesseractCore();
    await Promise.all(['eng','rus'].map(async lang=>{
      const response=await fetch('./assets/ocr/'+lang+'.traineddata');
      if(!response.ok) throw Error();
      core.FS.writeFile('/'+lang+'.traineddata',new Uint8Array(await response.arrayBuffer()));
    }));
    const api=new core.TessBaseAPI();
    if(api.Init(null,'eng+rus',1,null)!==0) throw Error();
    const lines=[];
    for(const frame of data) {
      if(frame?.requiresCaption && !/form|форма/iu.test(lines.at(-1))){
        lines.push('');
        continue;
      }
      if(!frame){lines.push('');continue;}
      core.FS.writeFile('/input',new Uint8Array(frame.bytes));
      if(api.SetImageFile(1,0)===1) throw Error();
      api.SetVariable('tessedit_pageseg_mode',String(frame.mode));
      lines.push(api.GetUTF8Text());
      api.Clear();
    }
    api.End();
    self.postMessage(lines);
  } catch { self.postMessage(null); }
};
