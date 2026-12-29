'use strict';
// Serializable scene graph shared by creator, preview and program. All coordinates are in 1280 x 720.
(function(root){
const WIDTH=1280, HEIGHT=720, MAX=60;
const sportsCatalog=typeof catalog!=='undefined'?catalog:typeof require==='function'?require('./sports.js').catalog:{};
const uid=()=>globalThis.crypto?.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,ch=>{
 const r=Math.floor(Math.random()*16);return (ch==='x'?r:(r&3)|8).toString(16)
});
const bound=(x,min,max)=>Math.min(max,Math.max(min,x));
const types={text:'Texto',shape:'Forma',photo:'Atleta',logo:'Logo 3D',image:'Imagem'};
const sources={own:'Personalizada',accent:'Cor do evento',home:'Lado A',away:'Lado B',active:'Equipe em destaque'};
const shapes={box:'Retângulo',cut:'Cantos cortados',slant:'Faixa oblíqua',ellipse:'Elipse',shield:'Escudo',flag:'Bandeira'};
const fonts={sports:'Barlow Condensed',bold:'Inter Bold',plain:'Inter',mono:'Monoespaçada',serif:'Serifada'};
const effects={still:'Sem animação',fade:'Aparecer',up:'Subir',left:'Da esquerda',right:'Da direita',pop:'Ampliar',wipe:'Revelar'};
const logos={event:'Evento',a:'Lado A',b:'Lado B',sponsor:'Patrocínio',picked:'Marca selecionada',focus:'Equipe em destaque'};
const athletesBySide={focus:'Atleta em destaque',a:'Atleta A',b:'Atleta B',winner:'Vencedor'};
const groups={
 'Evento':{evento:'Nome do evento',fase:'Fase ou categoria',esporte:'Modalidade',patrocinio:'Patrocinador',resultado:'Texto do resultado',vencedor:'Vencedor individual'},
 'Partida':{relogio:'Cronômetro',etapa:'Período com nome',periodo:'Nº do período',total:'Total de períodos',placar:'Placar completo',pontosA:'Pontos A',pontosB:'Pontos B',setsA:'Sets A',setsB:'Sets B',gamesA:'Games A',gamesB:'Games B',saque:'Saque'},
 'Equipe e confronto':{equipeA:'Equipe A',equipeB:'Equipe B',siglaA:'Sigla A',siglaB:'Sigla B',atletaA:'Atleta A',atletaB:'Atleta B',paisA:'País A',paisB:'País B',cartelA:'Cartel A',cartelB:'Cartel B',ladoA:'Nome no placar A',ladoB:'Nome no placar B'},
 'Atleta em destaque':{atleta:'Nome do atleta',equipe:'Equipe',funcao:'Posição ou academia',numero:'Nº da camisa',pais:'País',cartel:'Cartel',idade:'Idade',altura:'Altura',peso:'Peso',alcance:'Alcance',detalhe:'Detalhe conforme o esporte'},
 'Estatísticas':{nome1:'Título 1',dado1:'Valor 1',nome2:'Título 2',dado2:'Valor 2',nome3:'Título 3',dado3:'Valor 3'}
};
const defaults={x:480,y:300,w:320,h:120,rotate:0,opacity:100,hidden:false,locked:false,effect:'fade',delay:0,duration:380};
const styles={
 text:{text:'Novo texto',font:'sports',size:76,color:'#ffffff',ink:'own',align:'center',caps:true,shadow:false},
 shape:{shape:'cut',color:'#111725',ink:'own',gradient:false,color2:'#34485c',radius:18,stroke:0,border:'#ffffff'},
 photo:{who:'focus',shape:'cut',radius:20,stroke:0,border:'#ffffff'},
 logo:{mark:'event',yaw:-15,depth:36,moving:true},
 image:{image:'',fit:'contain',shape:'box',radius:0,stroke:0,border:'#ffffff'}
};
const ranges={x:[-1280,2560],y:[-720,1440],w:[2,2560],h:[2,1440],rotate:[-180,180],opacity:[0,100],delay:[0,5000],duration:[50,4000],size:[6,400],radius:[0,600],stroke:[0,50],yaw:[-70,70],depth:[0,95]};
const opts={shape:shapes,ink:sources,font:fonts,align:{left:'Esquerda',center:'Centro',right:'Direita'},who:athletesBySide,mark:logos,effect:effects,fit:{cover:'Preencher',contain:'Conter',stretch:'Esticar'}};
function layer(type,label,x,y,w,h,extra={}){
 return {type,label,...defaults,...styles[type],x,y,w,h,...extra}
}
const template=(name,layers)=>({id:uid(),version:1,name,layers});
const copy=scene=>({...scene,layers:scene.layers.map(l=>({...l}))});
function validate(input){
 const demand=(v,msg='Template inválido. Confira o arquivo e a versão.')=>{if(!v)throw Error(msg)};
 demand(input&&input.version===1&&Array.isArray(input.layers)&&input.layers.length<=MAX);
 demand(typeof input.id==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.id));
 demand(typeof input.name==='string'&&input.name.trim()&&input.name.length<=64,'Dê um nome ao template com até 64 caracteres.');
 let bytes=0;
 const layers=Array.from(input.layers,l=>{
  demand(l&&typeof l.type==='string'&&Object.hasOwn(types,l.type)&&typeof l.label==='string'&&l.label.length<=64);
  const out={type:l.type,label:l.label.trim()||types[l.type]};
  for(const [k,d] of Object.entries({...defaults,...styles[l.type]})){
   const v=Object.hasOwn(l,k)?l[k]:d;demand(typeof v===typeof d);
   if(ranges[k]){const [min,max]=ranges[k];demand(Number.isFinite(v)&&v>=min&&v<=max)}
   if(opts[k])demand(Object.hasOwn(opts[k],v));
   if(k==='image'){
    bytes+=v.length;demand(v.length<6000000&&bytes<=24000000&&/^data:image\/(?:png|webp|jpeg);base64,[a-zA-Z0-9+/]+={0,2}$/.test(v),'Imagem inválida ou template com mais de 24 MB em imagens.');
   }
   if(k==='text')demand(v.length<=320);
   if(['color','color2','border'].includes(k))demand(/^#[a-fA-F0-9]{6}$/.test(v));
   out[k]=v
  }
  return out
 });
 return {version:1,id:input.id,name:input.name.trim(),layers}
}
function warm(scene){
 return Promise.all([...new Set(scene.layers.filter(l=>l.type==='image').map(l=>l.image))].map(async src=>{
  const image=cached(src);await image.decode();
  if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>16000000)throw Error('A imagem não pode ser aberta.')
 }))
}
// Full-width backgrounds need more resolution than roster portraits and logos.
async function readArtwork(file){
 if(!file||file.size>16000000||!/^image\/(jpeg|webp|png)$/i.test(file.type))throw Error('Escolha uma imagem PNG, WebP ou JPG de até 16 MB.');
 const src=URL.createObjectURL(file),image=new Image();
 try{
  image.src=src;await image.decode();
  const w=image.naturalWidth,h=image.naturalHeight,scale=Math.min(1,1920/Math.max(w,h));
  const canvas=makeCanvas(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
  const ctx=canvas.getContext('2d');ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const png=file.type==='image/png'&&canvas.width*canvas.height<1000000;
  let data=png?canvas.toDataURL('image/png'):canvas.toDataURL('image/webp',.96);
  if(data.length>=6000000)data=canvas.toDataURL('image/webp',.87);
  if(data.length>=6000000)throw Error('Reduza o tamanho da imagem e tente de novo.');
  await cached(data).decode();return data
 }catch(e){
  throw Error(e.name==='EncodingError'?'Não foi possível ler a imagem. Escolha outro arquivo.':e.message)
 }finally{URL.revokeObjectURL(src)}
}
function production(p){
 const [a,b]=p.sides, A=a.list[a.active],B=b.list[b.active],focus=p.side?B:A,s=p.sides[p.side],winner=p.winner?B:A;
 const d=sportsCatalog[p.sport]||{},fight=d.type==='fight',rank=d.type==='rank',single=fight||d.n===1;
 const score=t=>d.type==='tennis'&&!p.tie?['0','15','30','40','AD'][t.score]??t.score:t.score;
 const f=focus;
 return {
  colors:{accent:p.color,home:a.color,away:b.color,active:s.color},people:{a:A,b:B,focus,winner:rank?a.list[0]:winner},
  values:{evento:p.event,fase:p.subtitle,esporte:d.label||p.sport,patrocinio:p.sponsor,resultado:p.result,vencedor:rank?a.list[0].name:winner.name,
   relogio:[Math.floor(p.clock/60),p.clock%60].map(v=>String(v).padStart(2,'0')).join(':'),etapa:(d.period||'Tempo')+' '+p.period,periodo:p.period,total:p.periods,placar:score(a)+' × '+score(b),pontosA:score(a),pontosB:score(b),setsA:a.sets,setsB:b.sets,gamesA:a.games,gamesB:b.games,saque:single?(p.serve?B:A).name:p.sides[p.serve].name,
   equipeA:a.name,equipeB:b.name,siglaA:a.short,siglaB:b.short,atletaA:A.name,atletaB:B.name,paisA:A.country,paisB:B.country,cartelA:A.record,cartelB:B.record,ladoA:single?A.name:a.short,ladoB:single?B.name:b.short,
   atleta:f.name,equipe:s.name,funcao:f.role,numero:f.n,pais:f.country,cartel:f.record,idade:f.age,altura:f.height,peso:f.weight,alcance:f.reach,detalhe:[f.country,f.role,fight?f.record:s.name].filter(Boolean).join('    /    '),
   nome1:d.stats?.[0],nome2:d.stats?.[1],nome3:d.stats?.[2],dado1:f.stats[0],dado2:f.stats[1],dado3:f.stats[2]}
 }
}
function resolveText(input,data){
 return input.replace(/\{\{\s*([A-Za-z0-9]+)\s*\}\}/g,(match,key)=>Object.hasOwn(data,key)?String(data[key]??''):match)
}
function trace(c,l){
 const {w,h}=l,r=Math.min(l.radius,w*.45,h*.45);c.beginPath();
 if(l.shape==='ellipse')c.ellipse(w/2,h/2,w/2,h/2,0,0,Math.PI*2);
 else if(l.shape==='box'){if(r&&c.roundRect)c.roundRect(0,0,w,h,r);else c.rect(0,0,w,h)}
 else{
  const points=l.shape==='slant'?[[r,0],[w,0],[w-r,h],[0,h]]:l.shape==='shield'?[[0,0],[w,0],[w,h*.69],[w/2,h],[0,h*.69]]:l.shape==='flag'?[[0,0],[w,0],[w-r,h/2],[w,h],[0,h]]:[[r,0],[w,0],[w,h-r],[w-r,h],[0,h],[0,r]];
  for(const q of points)c.lineTo(...q)
 }
 c.closePath()
}
function paint(c,l,t,data,p){
 const {w,h}=l,ink=data.colors[l.ink]||l.color;
 if(l.type==='text'){
  let line=resolveText(l.text,data.values);if(l.caps)line=line.toUpperCase();
  const family=({sports:'Esporte',bold:'Inter',plain:'Inter',mono:'Consolas, monospace',serif:'Georgia, serif'})[l.font];
  const lines=line.split(/\r?\n/);
  const fs=Math.max(1,Math.min(l.size,h/lines.length*(l.font==='sports'?1.16:.94)));
  const lineH=Math.min(h/lines.length,fs*(l.font==='sports'?.93:1.15));
  c.font=(['plain','sports'].includes(l.font)?'':'bold ')+fs+'px '+family;c.fillStyle=ink;c.textAlign=l.align;c.textBaseline='middle';
  if(l.shadow){c.shadowColor='#000000cc';c.shadowBlur=8;c.shadowOffsetY=3}
  const x=l.align==='center'?w*.5:l.align==='right'?w:0;
  const y=h*.5-(lines.length-1)*lineH*.5+(l.font==='sports'?-.03:.01)*fs;
  if(lines.length>1){c.beginPath();c.rect(0,0,w,h);c.clip()}
  lines.forEach((str,i)=>c.fillText(str,x,y+i*lineH,w))
 }else if(l.type==='logo'){
  const index={event:0,a:1,b:2,sponsor:3,picked:p.logo,focus:p.side+1}[l.mark];
  if(typeof relief==='function'&&typeof emblems!=='undefined'&&emblems[index]){
   c.scale(w/Math.min(w,h),h/Math.min(w,h));
   const v=Math.min(w,h);relief(c,index,v*.5,v*.5,v,bound(l.yaw+(l.moving?Math.sin(t*1.42)*21:0),-78,78),l.depth)
  }
 }else{
  trace(c,l);
  if(l.type==='shape'){
   if(l.gradient){const g=c.createLinearGradient(0,0,w,h);g.addColorStop(0,ink);g.addColorStop(1,l.color2);c.fillStyle=g}
   else c.fillStyle=ink;
   c.fill()
  }else{
   c.save();c.clip();
   if(l.type==='photo'&&typeof drawPhoto==='function')drawPhoto(c,data.people[l.who],0,0,w,h);
   if(l.type==='image'){
    const im=cached(l.image);
    if(im?.naturalWidth){
     let s=l.fit==='cover'?Math.max(w/im.naturalWidth,h/im.naturalHeight):Math.min(w/im.naturalWidth,h/im.naturalHeight);
     const u=l.fit==='stretch'?w:s*im.naturalWidth,v=l.fit==='stretch'?h:s*im.naturalHeight;
     c.drawImage(im,(w-u)/2,(h-v)/2,u,v)
    }
   }
   c.restore()
  }
  if(l.stroke){trace(c,l);c.lineWidth=l.stroke;c.strokeStyle=l.border;c.stroke()}
 }
}
function render(c,scene,t=0,entry=12,p=project){
 if(!scene?.layers?.length)return;
 const data=production(p);
 for(const l of scene.layers){
  if(l.hidden||l.opacity<=0)continue;
  const f=bound((entry*1000-l.delay)/l.duration,0,1),v=(1-f)**3;
  if(f<=0&&(l.effect!=='still'||entry*1000<l.delay))continue;
  c.save();
  try{
   c.globalAlpha*=(l.opacity/100)*(['still','wipe'].includes(l.effect)?1:Math.min(1,f*2));
   const dx=l.effect==='left'?-140*v:l.effect==='right'?140*v:0;
   c.translate(l.x+l.w/2+dx,l.y+l.h/2+(l.effect==='up'?90*v:0));c.rotate(l.rotate*Math.PI/180);
   if(l.effect==='pop')c.scale(1-.55*v,1-.55*v);
   c.translate(-l.w/2,-l.h/2);
   if(l.effect==='wipe'&&f<1){c.beginPath();c.rect(0,0,l.w*(1-v),l.h);c.clip()}
   paint(c,l,t,data,p)
  }finally{c.restore()}
 }
}


// Each call returns independent documents. The same fields resolve against the active sport.
function presets(){
 const dark='#0a1020',slate='#263449',light='#d6e0ee';
 const panel=(name,x,y,w,h,style={})=>layer('shape',name,x,y,w,h,{effect:'wipe',color:dark,...style});
 const txt=(name,text,x,y,w,h,size,style={})=>layer('text',name,x,y,w,h,{text,size,effect:'up',delay:160,...style});
 const small={font:'bold',align:'left',color:light}, left={align:'left'};
 const tag={...small,color:dark,align:'center'};
 const gradient={gradient:true,color2:slate};
 return [
  template('GC de atleta',[
   panel('Placa',126,514,708,126,{...gradient,radius:23}),
   panel('Cor da equipe',65,466,168,184,{ink:'active',radius:21,effect:'left'}),
   layer('photo','Retrato',71,472,156,172,{radius:18,effect:'left',delay:50}),
   panel('Tarja do evento',250,480,354,35,{ink:'accent',shape:'slant',radius:13,delay:200}),
   txt('Evento','{{evento}}',270,480,313,35,17,{...tag,delay:280,effect:'fade'}),
   txt('Detalhes','{{detalhe}}',264,593,478,35,18,{...small,delay:310}),
   layer('logo','Marca do evento',739,534,80,80,{effect:'pop',delay:300}),
   txt('Atleta','{{atleta}}',262,521,457,69,74,left)
  ]),
  template('Apresentador',[
   panel('Placa',66,526,565,112,{...gradient,radius:13}),
   panel('Detalhe',66,526,8,112,{color:'#00d1ff',radius:2,delay:90}),
   txt('Função','APRESENTADOR',101,592,497,31,18,{...small,delay:320,color:'#00d1ff'}),
   txt('Nome','Rafael Oliveira',100,534,503,56,41,{...left,font:'bold',caps:false})
  ]),
  template('Placar compacto',[
   panel('Placa',64,44,526,68,{...gradient,radius:13}),
   panel('Cor A',78,44,173,5,{shape:'box',radius:0,ink:'home'}),
   panel('Cor B',401,44,173,5,{shape:'box',radius:0,ink:'away'}),
   panel('Fundo do placar',247,43,158,70,{ink:'accent',shape:'slant',radius:14,delay:80}),
   panel('Base do relógio',199,111,254,36,{color:dark,radius:8,delay:120}),
   txt('Etapa','{{etapa}}',214,111,104,36,15,{...small,align:'center',delay:260}),
   txt('Relógio','{{relogio}}',327,111,107,36,22,{font:'mono',ink:'accent',delay:260}),
   txt('Lado A','{{ladoA}}',80,51,156,56,39),
   txt('Lado B','{{ladoB}}',417,51,156,56,39),
   txt('Resultado','{{placar}}',265,45,123,66,45,{color:dark,effect:'pop',delay:190})
  ]),
  template('Confronto',[
   panel('Painel',133,188,1014,363,{...gradient,radius:35,opacity:96}),
   panel('Topo',400,154,480,48,{ink:'accent',shape:'slant',delay:100}),
   txt('Evento','{{evento}}',430,154,420,48,21,tag),
   ...['a','b'].flatMap((who,i)=>{
    const s=who.toUpperCase(),x=i?872:158,ink=i?'away':'home';
    return [
     panel('Cor '+s,x-6,217,262,310,{ink,radius:22,effect:i?'right':'left'}),
     layer('photo','Foto '+s,x,223,250,298,{who,effect:i?'right':'left',delay:100}),
     txt('Atleta '+s,'{{atleta'+s+'}}',447,i?412:249,386,67,66,{delay:300}),
     txt('País '+s,'{{pais'+s+'}}',460,i?478:219,360,31,18,{ink,font:'bold',delay:350})
    ]
   }),
   txt('Duelo','×',600,316,80,89,87,{ink:'accent',effect:'pop',delay:400}),
   txt('Categoria','{{fase}}',370,560,540,51,32,{shadow:true,delay:430})
  ]),
  template('Ficha técnica',[
   panel('Painel',70,118,615,484,{...gradient,radius:32}),
   panel('Detalhe',93,118,567,8,{shape:'box',radius:0,ink:'accent'}),
   layer('photo','Retrato',104,161,195,241,{effect:'left',delay:130}),
   txt('Evento','{{evento}}',331,167,309,38,19,{...small,ink:'accent'}),
   txt('Nome','{{atleta}}',329,221,322,86,71,left),
   txt('Função','{{funcao}}',331,312,311,44,26,small),
   txt('País','{{pais}}',331,360,311,37,20,{...small,ink:'active'}),
   ...[0,1,2].flatMap(i=>[
    panel('Índice '+(i+1),105+186*i,443,174,124,{shape:'box',radius:8,opacity:75,delay:100+75*i}),
    txt('Indicador '+(i+1),'{{nome'+(i+1)+'}}',115+186*i,453,154,35,16,{font:'bold',color:light,delay:230+75*i}),
    txt('Valor '+(i+1),'{{dado'+(i+1)+'}}',115+186*i,488,154,68,56,{ink:'accent',delay:275+75*i})
   ])
  ]),
  template('Assinatura 3D',[
   panel('Placa',836,541,356,98,{...gradient,shape:'slant',radius:23,opacity:93}),
   panel('Friso',819,541,32,98,{ink:'accent',shape:'slant',radius:14}),
   txt('Apoio','Oferecimento',877,553,170,27,15,{...small,ink:'accent'}),
   txt('Parceiro','{{patrocinio}}',876,578,175,54,51,left),
   layer('logo','Marca do parceiro',1054,517,143,143,{mark:'sponsor',effect:'pop',delay:160})
  ]),
  template('Em branco',[])
 ]
}
const starter=()=>presets()[0];

// Geometry in document pixels. Rotated resize keeps the opposite corner stationary.
function localPoint(l,x,y){
 const a=-l.rotate*Math.PI/180,dx=x-l.x-l.w/2,dy=y-l.y-l.h/2;
 return [dx*Math.cos(a)-dy*Math.sin(a)+l.w/2,dx*Math.sin(a)+dy*Math.cos(a)+l.h/2]
}
const corners=[[0,0],[1,0],[1,1],[0,1]];
function pick(layers,sel,x,y,slop){
 const current=layers[sel];
 if(current&&!current.locked&&!current.hidden){
  const [u,v]=localPoint(current,x,y);
  const handle=corners.findIndex(([i,j])=>Math.abs(i*current.w-u)<=slop&&Math.abs(j*current.h-v)<=slop);
  if(handle>=0)return {index:sel,handle}
 }
 for(let i=layers.length-1;i>=0;i--){
  const l=layers[i];if(l.hidden||l.locked)continue;
  const [u,v]=localPoint(l,x,y);
  if(u>=0&&v>=0&&u<=l.w&&v<=l.h)return {index:i,handle:-1}
 }
 return {index:-1,handle:-1}
}
const limit=(k,v)=>bound(Math.round(v),...ranges[k]);
function transform(l,handle,dx,dy,snap,keepRatio){
 if(handle<0){
  function shift(k,start,size,max){
   for(const [edge,pos] of [[.5,.5],[0,.05],[1,.95],[0,0],[1,1]]){
    const next=pos*max-size*edge;if(Math.abs(start-next)<snap)return limit(k,next)
   }
   return limit(k,start)
  }
  return {x:shift('x',l.x+dx,l.w,WIDTH),y:shift('y',l.y+dy,l.h,HEIGHT),w:l.w,h:l.h}
 }
 const [i,j]=corners[handle],a=l.rotate*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
 let w=limit('w',l.w+(i?1:-1)*(dx*c+dy*s)),h=limit('h',l.h+(j?1:-1)*(dy*c-dx*s));
 if(keepRatio){
  const scale=bound(Math.abs(w/l.w-1)>=Math.abs(h/l.h-1)?w/l.w:h/l.h,Math.max(2/l.w,2/l.h),Math.min(2560/l.w,1440/l.h));
  w=limit('w',l.w*scale);h=limit('h',l.h*scale)
 }
 const dw=(w-l.w)/2,dh=(h-l.h)/2,u=(i?1:-1)*dw,v=(j?1:-1)*dh;
 return {x:limit('x',l.x-dw+u*c-v*s),y:limit('y',l.y-dh+u*s+v*c),w,h}
}
const svgPaths={
 text:'M4 7V4h16v3 M12 4v16 M8 20h8',shape:'M3 9l6-6h12v12l-6 6H3Z',
 logo:'M12 2 22 7 12 12 2 7ZM2 7v10l10 5 10-5V7M12 12v10',
 image:'M3 3h18v18H3ZM3 18l6-7 5 6 3-4 4 5M16 8h.3',
 photo:'M8 8a4 4 0 1 1 8 0 4 4 0 1 1-8 0M4 21v-2a8 6 0 1 1 16 0v2Z',
 undo:'M9 5 3 11 9 17 M3 11h11c5 0 7 3 7 8',
 redo:'M15 5 21 11 15 17 M21 11H10c-5 0-7 3-7 8',
 up:'M5 12l7-7 7 7M12 5v15',down:'M5 12l7 7 7-7M12 19V4',
 duplicate:'M8 8h13v13H8ZM3 15V3h12',remove:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
 locked:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3',unlocked:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0',
 shown:'M2 12Q12-3 22 12Q12 27 2 12ZM9 12a3 3 0 1 1 6 0 3 3 0 1 1-6 0',
 hidden:'M3 3l18 18M3 10l-1 2q5 8 13 7M9 5q8-1 13 7l-2 3',
 guides:'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5M12 8v8M8 12h8',
 snap:'M4 4v10a8 8 0 0 0 16 0V4h-5v10a3 3 0 0 1-6 0V4ZM4 8h5M15 8h5',
 save:'M4 12l5 5L20 6',close:'M6 6l12 12M18 6 6 18',play:'M6 4v16l14-8Z',pause:'M8 5v14 M16 5v14',
 cx:'M12 2v20M4 6h16v4H4ZM7 14h10v4H7Z',cy:'M2 12h20M6 4v16h4V4ZM14 7v10h4V7Z',
 layers:'M2 7l10-5 10 5-10 5Z M2 12l10 5 10-5 M2 17l10 5 10-5',
 edit:'M4 16 17 3l4 4L8 20l-5 1ZM14 6l4 4'
};
const svg=key=>'<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="'+svgPaths[key]+'"/></svg>';
const esc=v=>String(v).replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[k]);
const btn=(key,caption,body='',extra='')=>'<button type="button" data-cmd="'+key+'" title="'+esc(caption)+'" aria-label="'+esc(caption)+'" '+extra+'>'+svg(key)+body+'</button>';
function choices(list,value){
 return Object.entries(list).map(([k,v])=>'<option value="'+k+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('')
}
const fieldMenu=Object.entries(groups).map(([k,list])=>'<optgroup label="'+k+'">'+choices(list)+'</optgroup>').join('');
function properties(l){
 if(!l)return '<div class="fd-empty">'+svg('edit')+'Selecione uma camada ou adicione um elemento à cena.</div>';
 const input=(k,title,wide=false)=>{
  const val=l[k],attr='data-k="'+k+'"',cls=wide?'fd-span':'';
  if(typeof val==='boolean')return '<label class="fd-check '+cls+'"><input type="checkbox" '+attr+(val?' checked':'')+'>'+title+'</label>';
  let html;
  if(opts[k])html='<select '+attr+'>'+choices(opts[k],val)+'</select>';
  else if(ranges[k])html='<input type="number" '+attr+' min="'+ranges[k][0]+'" max="'+ranges[k][1]+'" step="1" value="'+val+'">';
  else if(k==='label')html='<input type="text" maxlength="64" '+attr+' value="'+esc(val)+'">';
  else html='<input type="color" '+attr+' value="'+val+'">';
  return '<label class="'+cls+'">'+title+html+'</label>'
 };
 let content='';
 if(l.type==='text'){
  content='<label class="fd-span">Conteúdo<textarea data-k="text" rows="2" maxlength="320">'+esc(l.text)+'</textarea></label>'+
   '<select class="fd-span fd-bind" aria-label="Inserir dado do jogo" data-bind><option value="">＋ Inserir dado do jogo</option>'+fieldMenu+'</select>'+
   input('font','Fonte',true)+input('size','Tamanho')+input('align','Alinhamento')+input('caps','Maiúsculas')+input('shadow','Sombra')
 }
 if(l.type==='logo')content=input('mark','Marca',true)+input('yaw','Ângulo (°)')+input('depth','Espessura')+input('moving','Giro animado',true);
 if(l.type==='photo')content=input('who','Foto do elenco',true);
 if(l.type==='image')content='<button class="fd-span" data-cmd="replace">'+svg('image')+'Trocar imagem</button>'+input('fit','Encaixe',true);
 if(l.shape)content+=input('shape','Recorte')+input('radius','Canto (px)');
 if(l.ink)content+=input('ink','Cor',l.ink!=='own')+(l.ink==='own'?input('color','Amostra'):'');
 if(l.type==='shape')content+=input('gradient','Degradê',!l.gradient)+(l.gradient?input('color2','Fim'):'');
 if(l.shape)content+=input('stroke','Borda (px)')+input('border','Cor da borda');
 return '<fieldset '+(l.locked?'disabled':'')+'><div class="fd-fields">'+input('label','Nome da camada',true)+content+'</div>'+
  '<div class="fd-fields"><div class="fd-head fd-span">Transformação<span></span>'+btn('cx','Centralizar na horizontal')+btn('cy','Centralizar na vertical')+'</div>'+
  input('x','X')+input('y','Y')+input('w','Largura')+input('h','Altura')+input('rotate','Rotação (°)')+input('opacity','Opacidade (%)')+'</div>'+
  '<div class="fd-fields"><div class="fd-head fd-span">Animação</div>'+input('effect','Entrada',true)+input('delay','Atraso (ms)',l.effect==='still')+
  (l.effect!=='still'?input('duration','Duração (ms)'):'')+'</div></fieldset>'
}

function open(input){
 const existing=document.getElementById('flueDesigner');
 if(existing?.open)return;
 if(existing)existing.remove();
 let scene=validate(input||starter()),sel=scene.layers.length-1;
 const d=document.createElement('dialog');
 d.id='flueDesigner';d.setAttribute('aria-label','Criador de templates');
 const bases=presets();
 d.innerHTML=`
 <div class="fd-root">
  <div class="fd-top">
   <div class="fd-title">${svg('layers')}<b>Criador de templates</b></div>
   <input type="text" id="fdName" aria-label="Nome do template" maxlength="64" value="${esc(scene.name)}">
   <div class="fd-history">${btn('undo','Desfazer (Ctrl+Z)')}${btn('redo','Refazer (Ctrl+Shift+Z)')}</div>
   <span></span>
   ${btn('save','Salvar template','Salvar<span> template</span>','class="primary"')}${btn('close','Fechar editor (Esc)')}
  </div>
  <div class="fd-work">
   <div class="fd-panel fd-layers">
    <div class="fd-base"><select id="fdBase" aria-label="Escolher base"><option value="">Usar outra base…</option>${bases.map((b,i)=>'<option value="'+i+'">'+esc(b.name)+'</option>').join('')}</select></div>
    <div class="fd-head">Camadas <span></span><small id="fdCount"></small></div>
    <div id="fdList" role="group" aria-label="Camadas de cima para baixo"></div>
    <div class="fd-order">${btn('up','Mover para frente')}${btn('down','Mover para trás')}${btn('duplicate','Duplicar camada (Ctrl+D)')}${btn('remove','Excluir camada (Delete)')}</div>
   </div>
   <div class="fd-middle">
    <div class="fd-tools" role="group" aria-label="Adicionar camada">
     ${['text','shape','photo','logo','image'].map(k=>btn(k,'Adicionar '+types[k].toLowerCase(),'<span>'+types[k]+'</span>')).join('')}
     <input type="file" id="fdFile" hidden accept="image/png,image/webp,image/jpeg">
    </div>
    <div class="fd-view">
     <div class="fd-viewbar"><b>PRÉVIA</b><small>1280 × 720</small><span></span>
      <select id="fdBg" aria-label="Fundo da prévia"><option value="video">Vídeo</option><option value="alpha">Alpha</option><option value="black">Preto</option><option value="white">Branco</option></select>
      ${btn('guides','Área segura de 5%','','aria-pressed="true"')}
      ${btn('snap','Encaixar no centro e nas margens','','aria-pressed="true"')}
     </div>
     <div class="fd-frame"><canvas width="1280" height="720" id="fdCanvas" tabindex="0" aria-label="Arraste as camadas para mover e os cantos para redimensionar. Use Shift para preservar a proporção."></canvas></div>
     <div class="fd-time">${btn('play','Reproduzir entrada','<span>Entrada</span>')}<input type="range" min="0" step="1" id="fdTime" aria-label="Posição na animação"><output id="fdSeconds" for="fdTime"></output></div>
    </div>
    <div class="fd-help">Arraste os cantos para redimensionar. Segure Shift para manter a proporção.</div>
   </div>
   <div class="fd-panel fd-props">
    <div class="fd-head">Propriedades<span></span><small id="fdType"></small></div>
    <div id="fdInspector"></div>
   </div>
  </div>
 </div>
 <div class="fd-alert" role="status" hidden></div>
 <div class="fd-confirm" hidden><div role="alertdialog" aria-label="Descartar alterações"><strong>Descartar as alterações?</strong><p>As edições que ainda não foram salvas serão perdidas.</p><div><button data-cmd="stay">Continuar editando</button><button data-cmd="discard">Descartar</button></div></div></div>`;
 document.body.append(d);
 const q=s=>d.querySelector(s),cmd=key=>q('[data-cmd="'+key+'"]'),active=()=>scene.layers[sel];
 const canvas=q('#fdCanvas'),ctx=canvas.getContext('2d'),list=q('#fdList'),ins=q('#fdInspector'),title=q('#fdName');
 const timeline=q('#fdTime'),seconds=q('#fdSeconds'),rootPane=q('.fd-root'),confirm=q('.fd-confirm'),alert=q('.fd-alert');
 const past=[],future=[];
 let dirty=false,group='',drag=null,raf,warning,busy=false,started=0,elapsed=0,duration=0,playing=false,scrub=false;
 let lastPaint=-Infinity,replaceFile=false;
 const showError=msg=>{clearTimeout(warning);alert.textContent=msg;alert.hidden=false;warning=setTimeout(()=>alert.hidden=true,5400)};
 function toggleBusy(value,msg){
  busy=value;rootPane.inert=value;if(value)showError(msg);
  else{clearTimeout(warning);alert.hidden=true}
 }
 function controls(){
  const l=active(),fixed=!l||l.locked;
  cmd('undo').disabled=!past.length;cmd('redo').disabled=!future.length;
  cmd('down').disabled=fixed||sel===0;cmd('up').disabled=fixed||sel===scene.layers.length-1;
  cmd('remove').disabled=fixed;cmd('duplicate').disabled=!l||scene.layers.length>=MAX;
  q('#fdCount').textContent=scene.layers.length+' / '+MAX;
  q('#fdType').textContent=l?(l.locked?'Bloqueada':types[l.type]):'';
  for(const k in types)cmd(k).disabled=scene.layers.length>=MAX
 }
 const snapshot=()=>({scene:copy(scene),sel,dirty});
 function remember(id=''){
  if(!id||group!==id){
   past.push(snapshot());if(past.length>60)past.shift();
   future.length=0;group=id;dirty=true
  }
  controls()
 }
 function restore(from,to){
  if(!from.length)return;
  to.push(snapshot());
  ({scene,sel,dirty}=from.pop());title.value=scene.name;refresh()
 }
 function layerList(){
  list.innerHTML=scene.layers.map((l,i)=>`
   <div class="fd-row ${l.hidden?'fd-off':''}" data-index="${i}">
    <button data-cmd="select" aria-pressed="${i===sel}" title="${esc(l.label)}">${svg(l.type)}<span>${esc(l.label)||types[l.type]}</span></button>
    ${btn(l.locked?'locked':'unlocked',(l.locked?'Desbloquear ':'Bloquear ')+l.label)}
    ${btn(l.hidden?'hidden':'shown',(l.hidden?'Mostrar ':'Ocultar ')+l.label)}
   </div>`).reverse().join('')||'<div class="fd-empty">Use a barra de ferramentas para adicionar a primeira camada.</div>'
 }
 function transport(){
  timeline.value=elapsed;timeline.style.setProperty('--p',elapsed/duration*100+'%');
  seconds.textContent=(elapsed/1000).toFixed(2).replace('.',',')+' s'
 }
 function playback(run,position){
  playing=run;started=performance.now()-position;elapsed=position;scrub=position<duration;
  cmd('play').innerHTML=svg(run?'pause':'play')+'<span>Entrada</span>';
  cmd('play').title=run?'Pausar entrada':'Reproduzir entrada';cmd('play').setAttribute('aria-label',cmd('play').title);
  transport()
 }
 function resetTime(){
  duration=Math.max(1000,...scene.layers.map(l=>l.hidden?0:l.delay+(l.effect==='still'?1:l.duration)));
  timeline.max=duration;playback(false,duration)
 }
 function refresh(reset=true){
  const lostFocus=list.contains(document.activeElement)||ins.contains(document.activeElement);
  group='';controls();layerList();ins.innerHTML=properties(active());if(reset)ins.scrollTop=0;
  list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
  resetTime();
  if(lostFocus)canvas.focus({preventScroll:true})
 }
 function select(i){
  if(sel===i){if(scrub)resetTime();return}
  sel=i;refresh()
 }
 function add(l){
  if(scene.layers.length>=MAX){showError('O limite é de 60 camadas por template.');return}
  remember();scene.layers.push(l);sel=scene.layers.length-1;refresh()
 }
 function updateFields(){
  for(const k of ['x','y','w','h']){
   const el=ins.querySelector('[data-k="'+k+'"]');if(el)el.value=active()[k]
  }
 }
 function action(key){
  const l=active();
  if(key==='undo')return restore(past,future);
  if(key==='redo')return restore(future,past);
  if(key==='text')return add(layer(key,'Texto',410,305,460,110));
  if(key==='shape')return add(layer(key,'Forma',445,285,390,150,{ink:'accent'}));
  if(key==='photo')return add(layer(key,'Atleta',520,210,240,300));
  if(key==='logo')return add(layer(key,'Logo 3D',510,230,260,260));
  if(key==='image'||key==='replace'){replaceFile=key==='replace';q('#fdFile').click();return}
  if(key==='guides'||key==='snap'){
   const b=cmd(key);b.setAttribute('aria-pressed',b.getAttribute('aria-pressed')!=='true');return
  }
  if(key==='play')return playback(!playing,elapsed>=duration?0:elapsed);
  if(key==='save')return save();
  if(key==='close')return requestClose();
  if(!l)return;
  if(key==='duplicate'){
   if(l.image&&scene.layers.reduce((sum,t)=>sum+(t.image?.length||0),l.image.length)>24000000){
    showError('Duplicar a imagem excederia o limite de 24 MB por template.');return
   }
   return add({...l,label:(l.label.slice(0,55)+' · cópia'),locked:false,hidden:false,x:limit('x',l.x+22),y:limit('y',l.y+22)})
  }
  if(['hidden','shown'].includes(key)){remember();l.hidden=!l.hidden;refresh(false);return}
  if(['locked','unlocked'].includes(key)){remember();l.locked=!l.locked;refresh(false);return}
  if(l.locked)return;
  if(key==='remove'){
   remember();scene.layers.splice(sel,1);sel=Math.min(sel,scene.layers.length-1)
  }else if(key==='up'||key==='down'){
   const i=sel+(key==='up'?1:-1);if(!scene.layers[i])return;
   remember();scene.layers[sel]=scene.layers[i];scene.layers[i]=l;sel=i
  }else if(key==='cx'||key==='cy'){
   remember();if(key==='cx')l.x=Math.round((WIDTH-l.w)/2);else l.y=Math.round((HEIGHT-l.h)/2)
  }else return;
  refresh(false)
 }
 function requestClose(){
  if(busy)return;
  if(!dirty){d.close();return}
  if(!confirm.hidden){confirm.hidden=true;rootPane.inert=false;cmd('close').focus();return}
  rootPane.inert=true;confirm.hidden=false;cmd('stay').focus()
 }
 async function save(){
  if(busy)return;
  if(!scene.layers.length){showError('Adicione pelo menos uma camada antes de salvar.');return}
  toggleBusy(true,'Salvando template…');
  try{
   const validated=validate(scene);
   await warm(validated);
   await root.saveUserTemplate(validated);
   d.close()
  }catch(e){toggleBusy(false);showError(e.message||'Não foi possível salvar o template.')}
 }
 d.oncancel=e=>{e.preventDefault();requestClose()};
 d.onclose=()=>{clearTimeout(warning);cancelAnimationFrame(raf);d.remove()};
 d.onclick=e=>{
  const b=e.target.closest('[data-cmd]');if(!b||busy||b.disabled)return;
  const key=b.dataset.cmd;
  if(!confirm.hidden){
   if(key==='stay')requestClose();
   if(key==='discard')d.close();
   return
  }
  const row=b.closest('[data-index]');if(row)select(Number(row.dataset.index));
  if(key!=='select')action(key)
 };
 q('#fdBase').onchange=e=>{
  const n=e.target.value;e.target.value='';if(n==='')return;
  const base=bases[+n];remember();
  if(!input&&(!scene.name.trim()||bases.some(b=>b.name===scene.name)))title.value=scene.name=base.name;
  scene.layers=copy(base).layers;sel=scene.layers.length-1;refresh()
 };
 timeline.oninput=()=>playback(false,+timeline.value);
 q('#fdFile').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  toggleBusy(true,'Processando imagem…');
  try{
   const image=await readArtwork(file),img=cached(image);
   const total=scene.layers.reduce((sum,l,i)=>sum+(replaceFile&&i===sel?0:l.image?.length||0),image.length);
   if(total>24000000)throw Error('O limite é de 24 MB em imagens incorporadas por template.');
   if(replaceFile){
    remember();active().image=image;refresh(false)
   }else{
    const k=Math.min(580/img.width,360/img.height,1);
    const w=limit('w',img.width*k),h=limit('h',img.height*k);
    add(layer('image',file.name.slice(0,64),Math.round((WIDTH-w)/2),Math.round((HEIGHT-h)/2),w,h,{image}))
   }
   toggleBusy(false)
  }catch(err){toggleBusy(false);showError(err.message||'Não foi possível carregar a imagem.')}
 };
 title.oninput=()=>{remember('title');scene.name=title.value};
 d.addEventListener('focusout',()=>{group=''});
 ins.oninput=e=>{
  const el=e.target,k=el.dataset.k,l=active();if(!l||l.locked||!k)return;
  if(ranges[k]&&!Number.isFinite(el.valueAsNumber))return;
  const value=ranges[k]?limit(k,+el.value):el.type==='checkbox'?el.checked:el.value;
  if(l[k]===value)return;
  remember('input:'+k);l[k]=value;if(k==='label')layerList();
  if(scrub||['delay','duration','effect'].includes(k))resetTime()
 };
 ins.onchange=e=>{
  const el=e.target,k=el.dataset.k,l=active();if(!l||l.locked)return;
  if(el.hasAttribute('data-bind')&&el.value){
   const area=ins.querySelector('textarea');
   const token='{{'+el.value+'}}';el.value='';
   if(area.value===styles.text.text)area.select();
   if(area.value.length+token.length-(area.selectionEnd-area.selectionStart)>320){showError('O texto aceita até 320 caracteres.');return}
   remember();area.setRangeText(token,area.selectionStart,area.selectionEnd,'end');l.text=area.value;area.focus();if(scrub)resetTime();return
  }
  if(k&&ranges[k])el.value=l[k];
  if(k==='label'&&!el.value.trim()){l.label=el.value=types[l.type];layerList()}
  if(['ink','gradient','effect'].includes(k)){
   const y=ins.scrollTop;ins.innerHTML=properties(l);ins.scrollTop=y;
   ins.querySelector('[data-k="'+k+'"]')?.focus({preventScroll:true})
  }
  group=''
 };
 function editorKey(e){
  if(!d.open||(!d.contains(e.target)&&e.target!==document.body))return;
  e.stopPropagation();if(!confirm.hidden||busy||drag)return;
  const key=e.key.toLowerCase(),mod=e.metaKey||e.ctrlKey;
  if(mod&&key==='s'){e.preventDefault();action('save');return}
  if(e.target.matches('input,textarea,select'))return;
  if(mod&&['d','y','z'].includes(key)){
   e.preventDefault();action(key==='d'?'duplicate':key==='y'||e.shiftKey?'redo':'undo');return
  }
  if(e.code==='Space'&&e.target===canvas){e.preventDefault();action('play');return}
  if(key==='delete'||key==='backspace'){e.preventDefault();action('remove');return}
  const delta={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]}[key],l=active();
  if(delta&&l&&!l.locked&&!l.hidden){
   e.preventDefault();remember('nudge');const step=e.shiftKey?10:1;
   l.x=limit('x',l.x+delta[0]*step);l.y=limit('y',l.y+delta[1]*step);updateFields();if(scrub)resetTime()
  }
 };
 document.addEventListener('keydown',editorKey);
 d.addEventListener('close',()=>document.removeEventListener('keydown',editorKey),{once:true});
 d.onkeyup=()=>{if(group==='nudge')group=''};
 ins.addEventListener('focusout',e=>{
  const el=e.target,key=el.dataset.k;
  if(ranges[key]&&active()&&el.value==='')el.value=active()[key]
 });
 function coords(e){
  const r=canvas.getBoundingClientRect(),ratio=WIDTH/r.width;
  return {x:(e.clientX-r.left)*ratio,y:(e.clientY-r.top)*ratio,ratio}
 }
 canvas.onpointerdown=e=>{
  if(drag||e.button!==0||busy)return;
  canvas.focus({preventScroll:true});
  const pt=coords(e),{index,handle}=pick(scene.layers,sel,pt.x,pt.y,8*pt.ratio);
  select(index);if(index<0)return;
  canvas.setPointerCapture(e.pointerId);
  drag={...pt,handle,original:{...active()},pointer:e.pointerId}
 };
 canvas.onpointermove=e=>{
  const {x,y,ratio}=coords(e);
  if(!drag){
   const {index,handle}=pick(scene.layers,sel,x,y,8*ratio);
   canvas.style.cursor=index<0?'default':handle<0?'move':handle%2?'nesw-resize':'nwse-resize';return
  }
  if(e.pointerId!==drag.pointer)return;
  const dx=x-drag.x,dy=y-drag.y;if(!drag.changed&&Math.hypot(dx,dy)<ratio)return;
  if(!drag.changed){remember();drag.changed=true}
  const snap=cmd('snap').getAttribute('aria-pressed')==='true'&&!e.altKey?5*ratio:0;
  Object.assign(active(),transform(drag.original,drag.handle,dx,dy,snap,e.shiftKey));updateFields()
 };
 canvas.onlostpointercapture=canvas.onpointerup=canvas.onpointercancel=e=>{if(e.pointerId===drag?.pointer)drag=null};
 function preview(now){
  if(!d.open)return;
  raf=requestAnimationFrame(preview);if(!drag&&now-lastPaint<30)return;
  lastPaint=now;
  if(playing){
   elapsed=bound(now-started,0,duration);
   if(elapsed===duration)playback(false,duration);else transport()
  }
  ctx.clearRect(0,0,WIDTH,HEIGHT);
  const backdrop=q('#fdBg').value;
  if(backdrop==='video'){
   const source=root.getDesignerBackdrop?.()??(typeof bg!=='undefined'?bg:null);
   if(source&&source.width&&source.height)ctx.drawImage(source,0,0,WIDTH,HEIGHT)
  }
  else if(backdrop==='white'||backdrop==='black'){ctx.fillStyle=backdrop;ctx.fillRect(0,0,WIDTH,HEIGHT)}
  render(ctx,scene,now/1000,elapsed/1000,project);
  if(scrub)return;
  const px=WIDTH/Math.max(1,canvas.clientWidth);
  ctx.save();ctx.lineWidth=px;
  if(cmd('guides').getAttribute('aria-pressed')==='true'){
   ctx.setLineDash([6*px,5*px]);ctx.strokeStyle='#ffffff77';ctx.strokeRect(64,36,1152,648);
   if(drag){
    ctx.beginPath();ctx.moveTo(640,0);ctx.lineTo(640,720);ctx.moveTo(0,360);ctx.lineTo(1280,360);ctx.stroke()
   }
   ctx.setLineDash([])
  }
  const l=active();
  if(l&&!l.hidden){
   ctx.translate(l.x+l.w/2,l.y+l.h/2);ctx.rotate(l.rotate*Math.PI/180);ctx.translate(-l.w/2,-l.h/2);
   ctx.strokeStyle=l.locked?'#aec0dc':'#00d1ff';ctx.fillStyle='#0b111b';ctx.shadowColor='#000b';ctx.shadowBlur=2*px;
   ctx.strokeRect(0,0,l.w,l.h);
   if(!l.locked)for(const [i,j] of corners){
    const dims=[i*l.w-4*px,j*l.h-4*px,8*px,8*px];ctx.fillRect(...dims);ctx.strokeRect(...dims)
   }
  }
  ctx.restore()
 }
 d.showModal();refresh();canvas.focus({preventScroll:true});raf=requestAnimationFrame(preview);
 return d
}
const api={starter,presets,open,validate,warm,render};
if(typeof module!=='undefined'&&module.exports)module.exports={...api,production,resolveText,localPoint,pick,transform};
else root.Designer=api
})(typeof window!=='undefined'?window:globalThis);
