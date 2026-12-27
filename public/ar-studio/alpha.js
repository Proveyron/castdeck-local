'use strict';
// Flue AR v1. Top 540 rows: 960px RGB premultiplied over black + 960px greyscale alpha.
// Last 20 rows: white sync cell and 24 timestamp bits. No camera pixels go into this transport.
const AW=960,AH=540,PW=AW*2,PH=560,STEPS=2**24;
function surface(w,h){return Object.assign(document.createElement('canvas'),{width:w,height:h})}
function pack(target,gfx,time){
 const p=target;
 p.globalCompositeOperation='source-over';p.clearRect(0,0,PW,PH);
 p.drawImage(gfx,AW,0,AW,AH);
 p.globalCompositeOperation='source-in';p.fillStyle='white';p.fillRect(0,0,PW,PH);
 p.globalCompositeOperation='source-over';p.drawImage(gfx,0,0,AW,AH);
 p.globalCompositeOperation='destination-over';p.fillStyle='#000';p.fillRect(0,0,PW,PH);
 p.globalCompositeOperation='source-over';p.fillStyle='white';p.fillRect(0,AH,24,20);
 for(let i=0;i<24;i++)if((time>>>i)&1)p.fillRect((i+1)*24,AH,24,20)
}
function ageProbe(){
 const c=surface(25,1).getContext('2d',{willReadFrequently:true});
 return function(v){
  const x=v.videoWidth/PW,y=v.videoHeight/PH;
  c.drawImage(v,0,AH*y,600*x,20*y,0,0,25,1);
  const a=c.getImageData(0,0,25,1).data;if(a[0]<150)return null;
  let ts=0;for(let i=0;i<24;i++)if(a[4*(i+1)]>120)ts+=2**i;
  const elapsed=(Math.floor(performance.now())-ts+STEPS)%STEPS;
  return elapsed>8000?null:elapsed
 }
}
function unpackCPU(data,w,h){
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  let i=(y*w*2+x)*4,m=data[i+w*4+1],j=(y*w+x)*4;
  m=m<5?0:m>250?255:m;
  for(let k=0;k<3;k++)data[j+k]=m?Math.min(255,Math.round(data[i+k]*255/m)):0;
  data[j+3]=m
 }
}
function makeDecoder(){
 let a=surface(AW,AH),gl=a.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,preserveDrawingBuffer:true});
 if(gl){
  try{
   const prog=gl.createProgram();
   function attach(type,src){
    const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));gl.attachShader(prog,sh)
   }
   attach(gl.VERTEX_SHADER,'attribute vec2 p;varying vec2 uv;void main(){gl_Position=vec4(p,0.,1.);uv=vec2((p.x+1.)*.25,(1.-p.y)*.5*540./560.);}');
   attach(gl.FRAGMENT_SHADER,'precision highp float; varying vec2 uv; uniform sampler2D v;void main(){vec3 f=texture2D(v,uv).rgb;float a=texture2D(v,uv+vec2(.5,0.)).g;a=a<.018?0.:(a>.982?1.:a);gl_FragColor=vec4(min(f,vec3(a)),a);}');
   gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error('shader');
   gl.useProgram(prog);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
   const loc=gl.getAttribLocation(prog,'p');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
   gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
   for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
   for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
   return {canvas:a,type:'WebGL',draw(v){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,v);gl.drawArrays(gl.TRIANGLES,0,3)},destroy(){gl.getExtension('WEBGL_lose_context')?.loseContext()}}
  }catch(e){console.warn('Usando decodificação na CPU',e)}
 }
 a=surface(AW,AH);const c=a.getContext('2d'),tmp=surface(PW,AH).getContext('2d',{willReadFrequently:true});
 return {canvas:a,type:'CPU',draw(v){tmp.drawImage(v,0,0,PW,PH);let data=tmp.getImageData(0,0,PW,AH).data;unpackCPU(data,AW,AH);c.putImageData(new ImageData(data.subarray(0,AW*AH*4),AW,AH),0,0)},destroy(){}}
}
const peer=()=>new RTCPeerConnection({iceServers:[]});
async function localSDP(pc,sdp){
 await pc.setLocalDescription(sdp);
 if(pc.iceGatheringState!=='complete')await new Promise(resolve=>{
  const done=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',fn);resolve()};
  const fn=()=>{if(pc.iceGatheringState==='complete')done()};
  const timer=setTimeout(done,3500);pc.addEventListener('icegatheringstatechange',fn);fn()
 });
 if(!pc.localDescription)throw Error('SDP indisponível');
 return pc.localDescription.toJSON()
}
function sender(gfx){
 const pc=peer(),canvas=surface(PW,PH),ctx=canvas.getContext('2d');
 const manual=typeof globalThis.CanvasCaptureMediaStreamTrack?.prototype?.requestFrame==='function';
 const stream=canvas.captureStream(manual?0:30),track=stream.getVideoTracks()[0];let active=true,last=-100;
 track.contentHint='detail';
 const tx=pc.addTransceiver(track,{direction:'sendonly',streams:[stream],sendEncodings:[{maxBitrate:8000000,maxFramerate:30}]});
 const codecs=globalThis.RTCRtpSender?.getCapabilities?.('video')?.codecs||[];
 if(codecs.some(a=>a.mimeType==='video/VP8')&&tx.setCodecPreferences){
   try{tx.setCodecPreferences([...codecs.filter(a=>a.mimeType==='video/VP8'),...codecs.filter(a=>a.mimeType!=='video/VP8')])}catch{}
 }
 function tick(){
  const now=performance.now();if(active&&now-last>28){last=now;pack(ctx,gfx,Math.floor(now));if(manual)track.requestFrame()}
 }
 tick();
 return {pc,tick,async offer(){return await localSDP(pc,await pc.createOffer())},async answer(sdp){await pc.setRemoteDescription(sdp)},close(){active=false;track.stop();pc.close()}}
}
function receiver(canvas,onframe=()=>{}){
 const pc=peer(),v=document.createElement('video'),dec=makeDecoder(),ctx=canvas.getContext('2d');
 v.autoplay=true;v.muted=true;v.playsInline=true;let live=true,lastFrame=0,lastTime=-1,cleared=false,mode='alpha',back=null;
 const draw=()=>{
  if(!live)return;
  if(v.readyState>=2&&v.videoWidth&&v.currentTime!==lastTime){
   lastTime=v.currentTime;
   if(Math.abs(v.videoWidth/v.videoHeight-PW/PH)<.05){
    lastFrame=performance.now();cleared=false;
    ctx.clearRect(0,0,AW,AH);
    if(mode==='wire'){
     ctx.fillStyle='#000';ctx.fillRect(0,0,AW,AH);ctx.drawImage(v,0,130,AW,280)
    }else{
     dec.draw(v);
     if(mode==='over'&&back)ctx.drawImage(back,0,0,AW,AH);
     ctx.drawImage(dec.canvas,0,0)
    }
    onframe(v,dec.type)
   }
  }
  if(v.requestVideoFrameCallback)v.requestVideoFrameCallback(draw);else requestAnimationFrame(draw)
 };
 const watchdog=setInterval(()=>{if(performance.now()-lastFrame>550&&!cleared){ctx.clearRect(0,0,AW,AH);cleared=true}},150);
 pc.ontrack=e=>{
  const rx=e.receiver;
  try{if('jitterBufferTarget' in rx)rx.jitterBufferTarget=0}catch{}
  v.srcObject=e.streams[0]||new MediaStream([e.track]);v.play().catch(()=>{});draw()
 };
 return {pc,mode(m,bg){mode=m;back=bg},async accept(sdp){await pc.setRemoteDescription(sdp);return await localSDP(pc,await pc.createAnswer())},close(){live=false;clearInterval(watchdog);v.srcObject=null;pc.close();dec.destroy();ctx.clearRect(0,0,AW,AH)}}
}
if(typeof module!=='undefined')module.exports={unpackCPU,pack,AW,AH,PW,PH};
// Independent, clearly labelled codec test for machines where RTC has no usable ICE candidate.
function localBench(gfx,out,show){
 const packed=surface(PW,PH),src=packed.getContext('2d',{willReadFrequently:true});
 const dest=out.getContext('2d'),d=makeDecoder(),tmp=surface(PW,PH),t=tmp.getContext('2d',{willReadFrequently:true});
 let mode='alpha',back=null,last=-100,enc,dec,active=true,codec=false,start=performance.now(),seq=0,got=false;
 function display(input,kind){
  if(!active)return;
  dest.clearRect(0,0,AW,AH);
  if(mode==='wire'){dest.fillStyle='black';dest.fillRect(0,0,AW,AH);dest.drawImage(input,0,130,AW,280)}
  else{d.draw(input);if(mode==='over'&&back)dest.drawImage(back,0,0,AW,AH);dest.drawImage(d.canvas,0,0)}
  show(kind+' · '+d.type+' · sem medição de rede')
 }
 const off=()=>{codec=false};
 try{
  dec=new VideoDecoder({output(frame){try{if(!active||!codec)return;t.drawImage(frame,0,0);display(tmp,'VP8 local');got=true}finally{frame.close()}},error:off});
  dec.configure({codec:'vp8',codedWidth:PW,codedHeight:PH,optimizeForLatency:true});
  enc=new VideoEncoder({output(chunk){if(active&&codec&&dec.state==='configured')dec.decode(chunk)},error:off});
  enc.configure({codec:'vp8',width:PW,height:PH,latencyMode:'realtime',bitrate:8000000,framerate:30});codec=true
 }catch{off()}
 return {
  mode(m,b){mode=m;back=b},
  tick(){
   const now=performance.now();if(!active||now-last<30)return;last=now;
   pack(src,gfx,Math.floor(now));
   if(!got&&now-start>3500)off();
   if(codec&&enc.encodeQueueSize<2&&dec.decodeQueueSize<3){
    const f=new VideoFrame(packed,{timestamp:Math.floor(now*1000)});
    try{enc.encode(f,{keyFrame:seq++%60===0})}catch{off()}finally{f.close()}
   }
   if(!codec)display(packed,'Prévia local sem codec')
  },
  close(){active=false;if(enc&&enc.state!=='closed')enc.close();if(dec&&dec.state!=='closed')dec.close();d.destroy()}
 }
}
