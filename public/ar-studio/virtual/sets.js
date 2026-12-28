// Rectified architectural plates. Coordinates below are in the original 1672 × 941 lens reference.
const W=1672,H=941,PI=Math.PI,limit=(x,a,b)=>Math.max(a,Math.min(b,x));
export const sets=[
 {id:'sport',label:'Arena VIP',line:'ESPORTES',name:'ARENA',suffix:'360',color:'#c3fc34',accent:'#06caff',base:'#073470',source:'arena',quad:[[934,241],[1582,232],[1581,561],[934,556]],desk:[586,553,552,582],logo:[438,737,-.02],host:439},
 {id:'central',label:'São Paulo',line:'NOTÍCIAS',name:'JORNAL',suffix:'CENTRAL',color:'#ff435a',accent:'#538afb',base:'#052576',source:'globe',quad:[[881,230],[1571,214],[1571,552],[881,548]],desk:[587,550,544,581],logo:[466,725,-.038],host:454},
 {id:'rio',label:'Rio de Janeiro',line:'VARIEDADES',name:'BOM DIA',suffix:'RIO',color:'#ffce50',accent:'#5fe3ee',base:'#036e9e',source:'globe',quad:[[917,230],[1604,205],[1603,574],[917,567]],desk:[592,572,567,591],logo:[486,712,-.013],host:473},
 {id:'loft',label:'Loft',line:'ENTREVISTA',name:'PAPO',suffix:'ABERTO',color:'#ffb477',accent:'#fe884b',base:'#60223c',source:'talk',quad:[[827,195],[1493,190],[1494,549],[827,547]],desk:[595,570,569,587],logo:[480,739,-.027],host:437},
 {id:'podcast',ext:'jpg',noDesk:true,label:'Podcast',line:'PODCAST',name:'PAPO',suffix:'DIRETO',color:'#7c5cff',accent:'#00d1ff',base:'#111827',source:'talk',quad:[[886,236],[1561,132],[1561,678],[886,629]],desk:[941,941,941,941],logo:[480,760,0],host:455},
 {id:'sofa',ext:'jpg',noDesk:true,label:'Talk Show',line:'ENTREVISTA',name:'NOITE',suffix:'SHOW',color:'#f59e0b',accent:'#38bdf8',base:'#1c1917',source:'talk',quad:[[937,275],[1525,213],[1525,622],[937,594]],desk:[941,941,941,941],logo:[480,760,0],host:455},
 {id:'minimal',ext:'jpg',noDesk:true,label:'Clean',line:'AO VIVO',name:'ESTÚDIO',suffix:'CLEAN',color:'#00d1ff',accent:'#7c5cff',base:'#0f172a',source:'globe',quad:[[788,245],[1568,143],[1568,676],[788,645]],desk:[941,941,941,941],logo:[480,760,0],host:450},
 {id:'lounge',ext:'jpg',noDesk:true,label:'Lounge',line:'ESPORTES',name:'DEBATE',suffix:'FC',color:'#17be80',accent:'#00d1ff',base:'#072b3a',source:'arena',quad:[[861,232],[1559,108],[1559,688],[861,609]],desk:[941,941,941,941],logo:[480,760,0],host:455}
];
export async function loadSets(){
 await Promise.all(sets.map(async s=>{const im=new Image();im.src='/ar-studio/virtual/'+s.id+'-set.'+(s.ext||'png');await im.decode();s.im=im}))
}
// Dolly is constrained by photographic coverage. Actual focal scale is used for 3D subject and window.
export function shot(theme,i){
 const s=sets[theme-4],cx=s.host/W;
 const [z,x,y]=[[1.098,.529,.457],[1,.5,.5],[1.87,cx,.342],[2.02,(s.quad[0][0]+s.quad[1][0])/2/W,.41]][i];
 return [0,1.35,4.55,(x-.5)*3.53,1.35+(.5-y)*1.985,0,24.6/z,theme]
}
export function lensPlate(values){
 const [orbit,,distance,pan,tilt,,,theme]=values,s=sets[theme-4];
 const zoom=limit(24.6/values[6],1,3.8),z=Math.max(zoom,1);
 const border=.5/z,cx=limit(.5+pan/3.53+orbit*.065,border,1-border),cy=limit(.5-(tilt-1.35)/1.985,border,1-border);
 const scale=1280*z/W,sy=720*z/H,tx=640-1280*z*cx,ty=360-720*z*cy;
 const plate=(x,y)=>[tx+x*scale,ty+y*sy];
 const P=(x,y,depth)=>{
  const d=distance/(distance-depth);
  return plate(s.host+((x+.775)*d-orbit*.135)*W/3.53,H*(.5-(y-1.35)*d/1.985))
 };
 Object.assign(P,{plate,tx,ty,scale,sy,set:s});return P
}
export function coverPlate(c,P,front=false){
 c.save();c.transform(P.scale,0,0,P.sy,P.tx,P.ty);
 if(front){
  const [a,b,d,e]=P.set.desk;
  c.beginPath();c.moveTo(0,a);c.bezierCurveTo(83,b,825,d,953,e);c.lineTo(W,e+20);c.lineTo(W,H);c.lineTo(0,H);c.closePath();c.clip()
 }
 c.drawImage(P.set.im,0,0,W,H);c.restore()
}
export function decorate(c,P,tex,cfg){
 coverPlate(c,P,true);
 const s=P.set,[x,y,angle]=s.logo;
 c.save();c.transform(P.scale,0,0,P.sy,P.tx,P.ty);c.translate(x,y);c.rotate(angle);
 if(tex.userBrand){c.globalAlpha=.98;c.drawImage(tex.logo,-210,-39,420,78)}
 else{
  const text=(cfg.brand||'CAST').toUpperCase();
  c.fillStyle=s.id==='rio'?'#1e3947':'#f2f6ff';c.font='bold 56px Inter';c.textBaseline='middle';c.letterSpacing='5px';
  c.shadowColor='#0005';c.shadowBlur=4;c.shadowOffsetY=3;
  const tw=Math.min(360,c.measureText(text).width);c.fillText(text,32-tw/2,1,360);
  c.translate(-tw/2-43,-23);c.transform(1,0,-.38,1,0,0);
  c.fillStyle=cfg.color;c.fillRect(0,0,13,42);c.fillRect(19,0,12,42);c.fillRect(37,0,12,16)
 }
 c.restore()
}
// Screen mapping uses projective interpolation. Redraw just the display on video frames.
export function screenPlate(c,P,im,small=false){
 const q=P.set.quad.map(([x,y])=>P.plate(x,y));
 if(q[1][0]<0||q[0][0]>1281||q[3][1]<0||q[1][1]>721)return;
 const [a,b,d,e]=q,n=small?6:34;
 const ratio=(a[0]-e[0])-(b[0]-d[0]),du=(a[1]-e[1])-(b[1]-d[1]);
 const r=b[0]-d[0],t=b[1]-d[1],v=e[0]-d[0],w=e[1]-d[1],det=r*w-t*v;
 const g=(ratio*w-du*v)/det,h=(r*du-t*ratio)/det;
 const point=(u,y)=>[0,1].map(i=>(a[i]+(b[i]*(1+g)-a[i])*u+(e[i]*(1+h)-a[i])*y)/(1+g*u+h*y));
 c.save();c.beginPath();q.forEach(p=>c.lineTo(...p));c.closePath();c.clip();
 let prev=point(0,0);
 for(let i=0;i<n;i++){
  const x=(i+1)/n,B=point(x,0),D=point(x,1);
  c.save();c.transform(B[0]-prev[0]+.8,B[1]-prev[1],D[0]-B[0],D[1]-B[1]+2,prev[0]-.15,prev[1]-1);
  c.drawImage(im,im.width*i/n,0,im.width/n,im.height,0,0,1,1);c.restore();prev=B
 }
 const gl=c.createLinearGradient(a[0],a[1],d[0],d[1]);
 gl.addColorStop(0,'#cfeaff26');gl.addColorStop(.46,'#b0d7ff04');gl.addColorStop(.47,'#01061905');gl.addColorStop(1,'#01031014');
 c.fillStyle=gl;c.fillRect(a[0]-6,b[1]-8,b[0]-a[0]+12,d[1]-b[1]+16);
 c.restore()
}
export function slate(c,cfg,s,imgs){
 const col=cfg.color;
 c.save();
 const g=c.createLinearGradient(60,0,1050,670);
 g.addColorStop(0,'#040e21');g.addColorStop(.6,s.base);g.addColorStop(1,'#040613');
 c.fillStyle=g;c.fillRect(0,0,1080,620);
 if(s.id==='sport'||s.id==='rio'){
  const source=s.id==='sport'?imgs.arena:s.im;
  c.save();c.globalAlpha=.74;
  if(s.id==='sport')c.drawImage(source,0,0,1080,620);
  else c.drawImage(source,100,161,640,405,0,0,1080,620);
  c.restore();
  const shade=c.createLinearGradient(0,0,1080,440);
  shade.addColorStop(0,'#010e25e8');shade.addColorStop(.46,s.base+'97');shade.addColorStop(.92,'#03111e12');
  c.fillStyle=shade;c.fillRect(0,0,1080,620);
 }
 c.save();c.translate(919,299);c.rotate(s.id==='sport'?-.56:-.3);
 if(s.id==='loft'){
  for(let i=-20;i<19;i++){
   const h=Math.abs(Math.sin(i*.42)+Math.cos(i*.62)*.35)*173+32;
   c.fillStyle=col;c.globalAlpha=.25+.51*Math.cos(i/15)**2;
   c.beginPath();c.roundRect(i*15-62,-h,7,h*2,3);c.fill()
  }
 }else{
  for(let i=0;i<21;i++){
   c.strokeStyle=(i%6===0?col:s.accent)+(i%6===0?'c9':'68');
   c.lineWidth=i===6?14:i%6===0?4:1.5;
   const r=i*8+192;c.beginPath();c.ellipse(0,0,s.id==='central'?Math.max(2,Math.abs(Math.sin(i*PI/21))*308):r,s.id==='central'?308:r,0,0,PI*2);c.stroke()
  }
  if(s.id==='central')for(let i=0;i<14;i++){c.strokeStyle='#d0efff70';c.lineWidth=1;c.beginPath();c.ellipse(0,0,308,i*22,0,0,PI*2);c.stroke()}
 }
 c.restore();
 c.shadowColor='#01061790';c.shadowBlur=12;c.fillStyle=col;c.fillRect(72,84,40,9);
 c.font='bold 24px Inter';c.fillStyle='white';c.letterSpacing='5px';c.fillText(String(cfg.line||s.line||'').toUpperCase(),133,99,580);
 c.save();c.translate(71,0);c.transform(1,0,s.id==='sport'?-.092:0,1,40,0);c.letterSpacing='-2px';
 for(const [str,y,color] of [[cfg.title||s.name,319,'#f4fbff'],[cfg.subtitle||s.suffix,514,col]]){
  c.font='226px Esporte';c.fillStyle=color;c.fillText(str.toUpperCase(),0,y,790)
 }
 c.restore();c.fillStyle=col;c.fillRect(75,563,169,5);c.fillStyle='#ffffff63';c.fillRect(244,563,758,3);c.restore()
}
