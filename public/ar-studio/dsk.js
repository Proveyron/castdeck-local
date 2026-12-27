'use strict';
const key=location.hash.slice(1);
async function signal(op,body){
 const r=await fetch('/signal/'+op,{headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,cache:'no-store'});
 if(!r.ok)throw Error('Sinalização '+r.status);return await r.json()
}
const wait=ms=>new Promise(res=>setTimeout(res,ms));let rx,quit=false;
window.addEventListener('pagehide',()=>{quit=true;rx?.close()});
(async()=>{
 if(!/^[0-9a-f]{48}$/.test(key))return;
 while(!quit){
  try{
   const id=crypto.randomUUID();await signal('request',{id});
   let offer;
   for(let n=0;n<36&&!quit;n++){
    const s=await signal('offer');if(s.id===id&&s.sdp){offer=s.sdp;break}await wait(350)
   }
   if(!offer||quit)continue;
   let last=performance.now();
   rx=receiver(document.querySelector('canvas'),()=>last=performance.now());
   const sdp=await rx.accept(offer);await signal('answer',{id,sdp});
   last=performance.now();
   while(!quit&&performance.now()-last<8500&&!['closed','failed'].includes(rx.pc.connectionState))await wait(500)
  }catch(e){console.warn(e.message)}
  finally{rx?.close();rx=null;await wait(900)}
 }
})();
