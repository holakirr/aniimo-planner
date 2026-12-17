// Start explicit video deep links before the stylesheet and route waterfalls.
// Native module imports share the same in-flight promises with app.js.
(()=>{
  const [route,query]=location.hash.slice(1).split('?');
  const mode=new URLSearchParams(query).get('video');
  const cards=route==='roster' && mode==='cards';
  if(!cards && !(route==='sync' && mode==='1'))return;
  if(navigator.connection?.saveData || ['slow-2g','2g'].includes(navigator.connection?.effectiveType))return;
  const hint=(href,as)=>{
    const link=document.createElement('link');
    link.href=href;
    if(as){
      link.rel='preload';
      link.as=as;
      link.crossOrigin='anonymous';
    }else link.rel='modulepreload';
    document.head.append(link);
  };
  for(const name of ['model-assets','portrait-layout',...(cards?['ocr-layout']:[])]){
    hint('./'+name+'.js');
  }
  if(cards)import('./ocr-models.js').then(m=>m.models()).catch(()=>{});
  import('./portrait-atlas.js').then(m=>m.preparePortraits(cards?'card':'box')).catch(()=>{});
  for(const name of ['roster','base','video-import','card-reader','batch-cards',...(cards?[]:['sync','recognition'])]){
    hint('./'+name+'.js');
  }
  for(const name of ['pets','staffing','evolution',...(cards?[]:['buildings','progression'])]){
    hint('./'+name+'.json','fetch');
  }
})();
