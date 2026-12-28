'use strict';
const black='#0b101a',steel='#9aaabc',white='#fff',gold='#ffd676';
function fit(c,im,x,y,w,h){
 if(!im?.width)return;
 const f=Math.min(w/im.width,h/im.height);c.drawImage(im,x+(w-im.width*f)*.5,y+(h-im.height*f)*.5,im.width*f,im.height*f)
}
function fill(c,x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h)}
function cap(x){return String(x??'').toUpperCase()}
function txt(c,s,x,y,size=24,color=white,max=1080,align='center'){text2(c,cap(s),x,y,size,color,align,max,'Inter')}
function big(c,s,x,y,size=68,color=white,max=1000,align='center'){text2(c,cap(s),x,y,size,color,align,max)}
function panel(c,x,y,w,h,color=black,d=15){
 poly(c,[[x+d,y],[x+w,y],[x+w,y+h-d],[x+w-d,y+h],[x,y+h],[x,y+d]],color,'#ffffff26',1.2)
}
function teamName(k,short=false){
 const d=def();return (isFight()||d.n===1)?(short?athlete(k).name.split(' ').at(-1):athlete(k).name):(short?team(k).short:team(k).name)
}
function phase(){
 const p=project;
 let tag=cap(def().period)+' '+p.period+(p.periods>1?' / '+p.periods:'');
 if(def().type==='baseball')tag+='   '+(p.serve?'BAIXA':'ALTA');
 return tag
}
const nameOfMark=i=>[project.event,team(0).name,team(1).name,project.sponsor][i];
// Extrude the silhouette on a regular grid. Opposite faces share a texture, silhouette edges define the side walls.
let emblems=[];
function emblem(i){
 const N=224,art=makeCanvas(N,N),c=art.getContext('2d',{willReadFrequently:true}),im=cached(project.marks[i]);
 let col=i===1||i===2?team(i-1).color:accent;
 if(im?.naturalWidth)fit(c,im,3,3,N-6,N-6);
 else{
  const tag=i===1||i===2?team(i-1).short:i===3?project.sponsor:project.event.trim().split(/\s+/).map(s=>/^\d+$/.test(s)?s:s[0]).join('').slice(0,5);
  if(i===1||i===2){
   poly(c,[[12,28],[112,7],[212,28],[199,143],[179,175],[112,216],[45,175],[25,143]],col);
   poly(c,[[27,39],[112,21],[197,39],[185,139],[165,166],[112,198],[59,166],[39,139]],black);
   poly(c,[[112,22],[196,40],[185,139],[164,166],[112,197]],'#35455a');
   big(c,tag,111,103,81,white,145);fill(c,82,153,60,6,col)
  }else{
   poly(c,[[7,57],[203,57],[217,76],[197,160],[15,160],[3,145]],col);
   big(c,tag||'AR',111,103,100,black,180);fill(c,40,170,143,8,col)
  }
 }
 const pix=c.getImageData(0,0,N,N).data;
 const on=(x,y)=>x>=0&&y>=0&&x<N&&y<N&&pix[4*(y*N+x)+3]>95;
 let edges=[[],[],[],[]];
 for(let u=0;u<=N;u++){
  let mark=[-1,-1,-1,-1];
  for(let v=0;v<=N;v++){
   let left=on(u-1,v),right=on(u,v),top=on(v,u-1),bottom=on(v,u);
   let active=[left&&!right,!left&&right,top&&!bottom,!top&&bottom];
   for(let j=0;j<4;j++){
    if(active[j]&&mark[j]<0)mark[j]=v;
    if(!active[j]&&mark[j]>=0){
     const m=mark[j];edges[j].push(j<2?[u,m,u,v]:[m,u,v,u]);mark[j]=-1
    }
   }
  }
 }
 const rear=makeCanvas(N,N),b=rear.getContext('2d');b.drawImage(art,0,0);b.globalCompositeOperation='source-in';fill(b,0,0,N,N,'#222e42');
 let minX=N,minY=N,maxX=0,maxY=0;
 for(let row=0;row<N;row++)for(let col=0;col<N;col++)if(on(col,row)){
  minX=Math.min(minX,col);maxX=Math.max(maxX,col+1);minY=Math.min(minY,row);maxY=Math.max(maxY,row+1)
 }
 const scale=440/N,crop={x:scale*((minX+maxX-N)/2),y:scale*((minY+maxY-N)/2),w:scale*Math.max(4,maxX-minX),h:scale*Math.max(4,maxY-minY)};
 return {art,rear,edges,col,N,crop}
}
function relief(c,i,x,y,size,degrees,depth){
 const {art,rear,edges,N,col}=emblems[i],angle=degrees*PI/180,beta=-.105,sx=cos(angle),sy=sin(angle)*sin(beta),cy=cos(beta);
 const dz=depth*N/440,dx=-dz*sin(angle),dy=dz*cos(angle)*-sin(beta);
 c.save();c.translate(x,y);c.scale(size/N,size/N);
 const projectPoint=(u,v)=>[(u-N/2)*sx,(v-N/2)*cy+(u-N/2)*sy];
 const [l,top]=projectPoint(0,0);
 c.save();c.transform(sx,sy,0,cy,l+dx,top+dy);c.drawImage(rear,0,0);c.restore();
 if(depth>0){
  for(const j of [dx>0?0:1,dy>0?2:3]){
   c.beginPath();
   for(const [u,v,a,b] of edges[j]){
    const [x1,y1]=projectPoint(u,v),[x2,y2]=projectPoint(a,b);
    c.moveTo(x1,y1);c.lineTo(x2,y2);c.lineTo(x2+dx,y2+dy);c.lineTo(x1+dx,y1+dy);c.closePath()
   }
   c.fillStyle=j<2?grad(c,-110,220,[[0,'#28374b'],[.22,steel],[.45,'#354052'],[.75,col],[1,'#34405a']]):'#535f76';c.fill();
   c.lineWidth=.7;c.strokeStyle='#8294ad85';c.stroke()
  }
 }
 c.transform(sx,sy,0,cy,l,top);c.drawImage(art,0,0);c.restore()
}
function header(c,title,sub,compact=false){
 let w=compact?490:780,x=(1280-w)/2;
 panel(c,x,44,w,75,'#09111bf2');fill(c,x+18,44,w-36,3,accent);
 if(sub){big(c,title,640,68,39,white,w-45);txt(c,sub,640,98,15,accent,w-60)}
 else big(c,title,640,78,43,white,w-42)
}
function band(c,line,label){
 panel(c,317,572,646,92,'#08101aee');fill(c,340,661,600,4,accent);big(c,line,640,600,44,white,570);txt(c,label,640,641,17,accent,574)
}
function photoPanel(c,a,k,x,y,w,h,small=false){
 let shape=[[x+24,y],[x+w,y],[x+w,y+h-25],[x+w-25,y+h],[x,y+h],[x,y+24]],col=team(k).color;
 c.save();poly(c,shape,'#0b1421');c.clip();drawPhoto(c,a,x,y,w,h);
 fill(c,x,y,w,h,grad(c,y,h,[[0,'#0207100a'],[.51,'#02071000'],[.83,'#060a12eb'],[1,'#080d18']]));
 fill(c,x,y,w,6,col);fill(c,x,y+h-9,w,9,col);
 big(c,a.name,x+w/2,y+h-87,small?48:64,white,w-35);
 txt(c,[a.country,isFight()?a.record:a.role].filter(Boolean).join('    /    '),x+w/2,y+h-40,18,col,w-30);
 c.restore();poly(c,shape,null,'#ffffff55',1.7)
}
function record(c,k,x){
 const a=athlete(k);big(c,a.name,x,490,52,white,320);txt(c,a.country,x,535,21,team(k).color,245)
}
function analysisPanel(c,isStats){
 const p=project,A=athlete(0),B=athlete(1),fight=isFight();
 header(c,fight?'Frente a frente':p.event,p.subtitle);
 photoPanel(c,A,0,53,152,306,409,true);photoPanel(c,B,1,921,152,306,409,true);
 const rows=fight||!isStats?[['Idade',A.age,B.age],['Altura · cm',A.height,B.height],['Peso · kg',A.weight,B.weight],...(fight?[['Alcance · cm',A.reach,B.reach],['Cartel',A.record,B.record]]:[['País',A.country,B.country],['Posição',A.role,B.role]])]:
 def().stats.map((v,j)=>[v,A.stats[j],B.stats[j]]);
 panel(c,376,168,528,382,'#080e19ed');
 let step=340/rows.length;
 rows.forEach(([label,a,b],j)=>{let cy=188+step*(j+.5);
  if(j)fill(c,403,cy-step/2,472,1,'#ffffff33');
  big(c,a||'—',459,cy,46,white,117);txt(c,label,640,cy,18,accent,206);big(c,b||'—',821,cy,46,white,117)
 });
 txt(c,fight?p.event:[teamName(0),teamName(1)].join('    ×    '),640,606,20,white,980)
}
function listPanel(c,type){
 const p=project,k=p.side,s=team(k),fight=type==='card',rank=type==='rank',rows=fight?Math.max(team(0).list.length,team(1).list.length):s.list.length;
 const count=fight?5:rank?8:Math.min(def().n,15),begin=fight||rank?Math.floor(s.active/count)*count:0;
 header(c,fight?'Card de lutas':rank?p.event:s.name,fight?p.event:rank?phase():def().label+'   /   '+(def().id==='futebol'?p.formation:'Titulares'));
 let end=Math.min(rows,begin+count);
 if(fight){
  for(let ix=begin;ix<end;ix++){
   const a=team(0).list[ix],b=team(1).list[ix],y=143+(ix-begin)*97;
   panel(c,144,y,992,84,'#080e19ee');fill(c,144,y+13,5,71,team(0).color);fill(c,1131,y,5,71,team(1).color);
   if(a)drawPhoto(c,a,154,y+3,71,78);if(b)drawPhoto(c,b,1054,y+3,71,78);
   big(c,a?.name||'A definir',405,y+39,42,white,326);big(c,b?.name||'A definir',875,y+39,42,white,326);
   big(c,'VS',640,y+39,41,accent)
  }
 }else if(rank){
  panel(c,133,135,1014,510,'#080e19ef');
  ['Pos.','Atleta',...def().stats].forEach((v,j)=>txt(c,v,[196,411,680,858,1040][j],165,17,accent,155));
  for(let i=begin;i<end;i++){
   const a=s.list[i],y=213+(i-begin)*55;
   if(i===s.active)fill(c,145,y-24,982,49,accent+'2b');
   big(c,i+1,196,y-1,33,accent);drawPhoto(c,a,247,y-22,40,44);big(c,a.name,307,y-1,31,white,270,'left');
   a.stats.forEach((v,j)=>txt(c,v,[680,858,1040][j],y,19,white,162))
  }
 }else{
  const n=end,formation=def().id==='futebol'?[1,...p.formation.split('-').map(Number)]:n===15?[5,5,5]:n===11?[5,3,3]:n===9?[3,3,3]:n===8?[4,4]:n===10?[5,5]:n>11?[5,5,n-10]:n===7?[1,3,3]:n===6?[3,3]:n===5?[1,2,2]:n===3?[3]:[n];
  poly(c,[[213,143],[1067,143],[1212,655],[68,655]],'#07192deb','#a6bedaaa',2);
  poly(c,[[153,352],[1126,352]],null,'#ffffff40',2);
  c.beginPath();c.ellipse(640,352,104,45,0,0,Math.PI*2);c.strokeStyle='#ffffff44';c.stroke();
  let idx=0;const dense=formation.length>=5;
  formation.forEach((num,line)=>{
   const y=595-line*(398/Math.max(1,formation.length-1)),Y=formation.length===1?370:y;
   let width=Math.min(1070-(595-Y)*.41,num*222);
   for(let j=0;j<num&&idx<end;j++){
    const a=s.list[idx++],x=640+((j+.5)/num-.5)*width,ww=Math.min(210,width/num-9);
    c.save();if(dense){c.translate(x,Y);c.scale(.85,.85);c.translate(-x,-Y)}c.beginPath();c.arc(x,Y-21,37,0,2*PI);c.clip();fill(c,x-37,Y-58,74,74,black);drawPhoto(c,a,x-37,Y-58,74,82);c.strokeStyle=s.color;c.lineWidth=4;c.stroke();c.restore();
    panel(c,x-ww/2,Y+11,ww,39,black,6);
    big(c,a.n+'  '+a.name,x,Y+29,26,white,ww-10)
   }
  })
 }
}
function points(k){
 const p=project,a=team(k).score;
 if(def().type==='tennis'&&!p.tie)return ['0','15','30','40','AD'][a]??a;
 return a
}
function secondary(k){
 const p=project,s=team(k);
 switch(def().type){
 case 'sets':return s.sets+' SETS'+(k===p.serve?'   • SAQUE':'');
 case 'tennis':return s.sets+' SETS   '+s.games+' GAMES'+(k===p.serve?'  •':'');
 case 'baseball':return k===p.serve?'REBATE':'DEFENDE';
 case 'fight':return athlete(k).record;
 default:return s.short
 }
}
function boardTemplate(c,live){
 const p=project,d=def(),isBall=d.type==='baseball',fight=isFight(),rank=isRank();
 let extra=isBall?('B '+p.balls+'    S '+p.strikes+'    O '+p.outs+'     '+p.bases.map((b,i)=>b?String(i+1):'–').join('  ')):d.type==='gridiron'?(p.down+'ª DESCIDA   /   '+p.yards+' JARDAS'):p.subtitle;
 if(live){
  if(rank){
   panel(c,52,51,370,258,'#090e1bf5');fill(c,52,51,370,4,accent);
   big(c,phase(),74,81,29,accent,180,'left');big(c,clockText(p.clock),343,81,34,white,116);
   team(0).list.slice(0,4).forEach((a,j)=>{const y=132+46*j;big(c,j+1,80,y,28,accent);txt(c,a.name,106,y,17,white,157,'left');txt(c,a.stats[0],399,y,16,white,121,'right')});return
  }
  const y=fight?526:49,x=fight?267:50,w=fight?746:606;
  panel(c,x,y,w,120,'#090e19f5',10);
  for(let k=0;k<2;k++){
   const a=x+(k?w*.5:0),b=w*.5;
   fill(c,a,y,b,5,team(k).color);
   big(c,teamName(k,true),a+23,y+38,35,white,b-109,'left');big(c,points(k),a+b-44,y+38,42,white,70);
   txt(c,secondary(k),a+23,y+67,14,team(k).color,b-34,'left')
  }
  fill(c,x+1,y+84,w-2,35,'#1d2736');big(c,phase(),x+16,y+99,24,accent,144,'left');
  txt(c,extra,x+w/2+12,y+101,15,white,w-310);big(c,clockText(p.clock),x+w-16,y+99,26,white,117,'right')
 }else{
  header(c,p.event,extra);panel(c,77,200,1126,309,'#08101bed',24);
  [0,1].forEach(k=>{
   fill(c,98+k*555,200,529,5,team(k).color);
   let x=k?979:301;
   big(c,teamName(k),x,353,60,white,358);txt(c,secondary(k),x,416,21,team(k).color,365)
  });
  panel(c,476,264,328,164,accent,12);big(c,points(0)+'  ×  '+points(1),640,338,94,black,296);
  band(c,phase(),clockText(p.clock))
 }
}
function paintTemplate(c,kind){
 const p=project,k=p.side,a=selected(),d=def(),fight=isFight();
 switch(kind){
 case 'faceoff':{
  // Opposite color lanes, two independently editable fighter panels and a central title.
  for(let i of [0,1]){
   const x=i?751:89,col=team(i).color;
   c.save();c.shadowColor=col+'88';c.shadowBlur=35;
   poly(c,[[x+22,120],[x+444,120],[x+444,563],[x+421,586],[x,586],[x,142]],'#070e19');c.restore();
   photoPanel(c,athlete(i),i,x,120,440,467);
   for(let j=0;j<3;j++){const u=x+(i?357:19)+j*20;poly(c,[[u,143],[u+12,143],[u+5,162],[u-7,162]],col)}
  }
  panel(c,387,45,506,67,black,14);big(c,p.event,640,74,43,accent,472);
  poly(c,[[640,211],[724,270],[708,399],[640,444],[572,399],[556,270]],'#111927eb',accent,2);
  big(c,'VS',637,316,102,white,130);txt(c,d.label,640,382,18,accent,106);
  panel(c,290,590,700,67,black);txt(c,p.subtitle,640,622,23,accent,648);
  break
 }
 case 'tape':case 'tapeStats':analysisPanel(c,kind==='tapeStats');break;
 case 'card':case 'rank':case 'lineup':listPanel(c,kind);break;
 case 'round':
  header(c,p.event,p.subtitle);panel(c,369,173,542,351,'#060c16f2',28);
  txt(c,d.period,640,227,34,accent);big(c,p.period,640,347,190,white,409);txt(c,'DE  '+p.periods,640,474,24,steel);band(c,clockText(p.clock),d.label);break;
 case 'lower':{
  panel(c,140,505,864,127,'#080e1af5',18);fill(c,166,506,817,5,team(k).color);
  const incident=isSoccer(p.sport)?p.incident:0,col=incident===3?'#ff4a53':incident===2?'#ffdf46':accent;
  const next=team(k).list[p.subIn];
  if(incident){
   const title=incidents[incident];panel(c,243,452,330,53,col,10);big(c,title,263,476,35,black,290,'left')
  }
  drawPhoto(c,a,74,456,150,180);big(c,(fight?'':incident===4?'SAI    '+a.n+'   ':a.n+'   ')+a.name,253,548,52,white,612,'left');
  const lower=incident===4&&next&&next!==a?'ENTRA    '+next.n+'   '+next.name:[fight?a.record:a.role,a.country,fight?a.role:team(k).name].filter(Boolean).join('   /   ');
  txt(c,lower,253,600,18,accent,624,'left');break
 }
 case 'profile':case 'single':{
  photoPanel(c,a,k,128,122,377,480);
  panel(c,514,196,655,332,'#07101df5',22);fill(c,540,196,608,4,accent);
  txt(c,kind==='profile'?'Cartel profissional':p.event,555,241,22,accent,565,'left');
  big(c,a.name,551,315,77,white,566,'left');fill(c,553,375,572,1,'#ffffff66');
  let labels=kind==='profile'?['Vitórias','Derrotas','Empates']:d.stats,nums=kind==='profile'?a.record.split(/[-/–]/):a.stats;
  labels.forEach((v,j)=>{big(c,nums[j]||'—',646+193*j,423,50,white,173);txt(c,v,646+193*j,483,16,accent,176)});
  break
 }
 case 'result':{
  const win=isRank()?0:p.winner,W=isRank()?team(0).list[0]:athlete(win);
  if(fight||isRank()||d.n===1){
   photoPanel(c,W,win,135,110,377,482);
   panel(c,519,200,638,340,'#0a0e15f7',21);fill(c,540,200,602,5,gold);txt(c,'Vencedor',831,260,32,gold);
   big(c,W.name,832,354,85,white,558);txt(c,isRank()?W.stats[0]:p.result,832,452,24,accent,549);
  }else{
   header(c,p.event,p.result);panel(c,90,183,1100,351,'#080e18ef');
   let sets=['sets','tennis'].includes(d.type);
   big(c,team(0).name,310,372,56,white,365);big(c,team(1).name,970,372,56,white,365);
   big(c,team(0)[sets?'sets':'score']+' × '+team(1)[sets?'sets':'score'],640,363,102,accent,245);txt(c,sets?'SETS':d.label,640,465,18,steel,400)
  }break
 }
 case 'versus':header(c,p.event,p.subtitle);big(c,'VS',640,344,103,white,110);
  for(let i=0;i<2;i++){
   const x=i?936:344;panel(c,x-216,478,432,101,'#070e19ed');fill(c,x-193,478,386,4,team(i).color);big(c,teamName(i),x,524,53,white,387)
  }break;
 case 'board':case 'live':boardTemplate(c,kind==='live');break;
 case 'pitchCrest':case 'logo':break
 }
}
// Projeção em perspectiva deitada no gramado: escudo(s) 3D com sombra suave, anel de giz e placar opcional.
function drawPitchCrest(c,t,entry,mini,v){
 const p=project,mode=p.pitchMode||'both',showGoals=p.pitchGoals!==false;
 const u=clamp(entry/.55,0,1),ease=1-(1-u)**3;
 const tilt=clamp((mini?.47:.45)+((v?.tilt||0)*0.0085),0.2,0.95),cy=mini?410:438;
 const drawOne=(k,cx,sc,tiltX)=>{
  const s=team(k),emb=emblems[k+1];if(!emb)return;
  const col=s.color||accent,sz=250*sc*(.88+.12*ease);
  c.save();
  c.translate(cx,cy+(1-ease)*36);
  // Sombra difusa assentada na grama
  c.save();c.scale(1.18,tilt*.92);
  const sh=c.createRadialGradient(0,18,sz*.1,0,18,sz*.78);
  sh.addColorStop(0,'rgba(0,0,0,.68)');sh.addColorStop(.55,'rgba(0,0,0,.32)');sh.addColorStop(1,'rgba(0,0,0,0)');
  c.fillStyle=sh;c.beginPath();c.arc(0,18,sz*.78,0,PI*2);c.fill();
  c.restore();
  // Anel tático em perspectiva no piso
  c.save();c.scale(1.06,tilt*.88);
  c.beginPath();c.arc(0,0,sz*.64,0,PI*2);
  c.fillStyle='rgba(6,12,24,.34)';c.fill();
  c.lineWidth=4;c.strokeStyle=col+'bb';c.stroke();
  c.beginPath();c.arc(0,0,sz*.72,t*.6+k*PI,t*.6+k*PI+PI*1.15);
  c.lineWidth=2.5;c.strokeStyle='#ffffffaa';c.stroke();
  c.restore();
  // Escudo deitado em perspectiva sobre o gramado
  c.save();
  c.transform(1,tiltX*.12,tiltX*-.32,tilt,0,0);
  // Extrusão curta dando espessura real ao escudo
  for(let layer=6;layer>=1;layer--){
   c.save();c.translate(0,layer*3.2);c.globalAlpha=.26;c.drawImage(emb.rear,-sz/2,-sz/2,sz,sz);c.restore();
  }
  c.drawImage(emb.art,-sz/2,-sz/2,sz,sz);
  // Reflexo especular animado
  if(p.motion&&!mini){
   const gx=((t*0.35+k*0.4)%1.8-.4)*sz;
   c.save();c.beginPath();c.rect(-sz/2,-sz/2,sz,sz);c.clip();
   const sp=c.createLinearGradient(gx-48,-sz/2,gx+48,sz/2);
   sp.addColorStop(0,'rgba(255,255,255,0)');sp.addColorStop(.5,'rgba(255,255,255,.26)');sp.addColorStop(1,'rgba(255,255,255,0)');
   c.fillStyle=sp;c.fillRect(-sz/2,-sz/2,sz,sz);c.restore();
  }
  c.restore();
  // Faixa de nome (e número de gols opcional) projetada à frente do escudo
  const badgeY=sz*tilt*.68+22;
  c.save();
  c.transform(1,0,tiltX*-.18,.78,0,badgeY);
  const label=showGoals?String(s.name).toUpperCase():String(s.name).toUpperCase();
  const bw=Math.max(170,Math.min(300,label.length*16+54));
  poly(c,[[-bw/2+10,-22],[bw/2,-22],[bw/2-10,22],[-bw/2,22]],'rgba(7,12,22,.88)',col,2.5);
  big(c,label,0,1,28,white,bw-28);
  c.restore();
  if(showGoals){
   const gx=mode==='both'?(k===0?sz*.56:-sz*.56):sz*.62;
   c.save();
   c.translate(gx,-14);
   c.transform(1,tiltX*.08,tiltX*-.22,.66,0,0);
   c.shadowColor='rgba(0,0,0,.85)';c.shadowBlur=18;c.shadowOffsetY=6;
   big(c,String(points(k)),0,0,mode==='both'?142:176,white,180);
   c.shadowBlur=0;c.shadowOffsetY=0;
   c.lineWidth=4;c.strokeStyle=col;c.font='142px Esporte';
   if(mode!=='both')c.font='176px Esporte';
   c.textAlign='center';c.textBaseline='middle';
   c.strokeText(String(points(k)),0,0);
   c.restore();
  }
  c.restore();
 };
 if(mode==='home')drawOne(0,640,1.24,0);
 else if(mode==='away')drawOne(1,640,1.24,0);
 else{
  drawOne(0,395,.96,-.22);
  drawOne(1,885,.96,.22);
  // Linha central de giz / VS em perspectiva
  c.save();
  c.translate(640,cy);
  c.transform(1,0,0,tilt*.92,0,0);
  c.fillStyle='rgba(255,255,255,.32)';c.fillRect(-2,-145,4,290);
  c.beginPath();c.arc(0,0,showGoals?34:40,0,PI*2);
  c.fillStyle='rgba(8,14,26,.88)';c.fill();c.lineWidth=3;c.strokeStyle=accent;c.stroke();
  big(c,showGoals?'×':'VS',0,2,showGoals?46:34,white,70);
  c.restore();
 }
}
let stack,artKind,artCache;
function cardPlayers(kind){
 const s=team(project.side),total=s.list.length;
 if(kind==='leaders')return [1,0,2].filter(i=>i<total).map(i=>({...s.list[i],n:String(i+1),role:s.list[i].stats[0]}));
 const i=Math.floor(s.active/5)*5;
 return s.list.slice(i,i+5)
}
// Renderizador declarativo para templates JSON criados por IAs ou operadores (TEMPLATE-SCHEMA.json).
function resolveToken(val){
 if(val==='$accent')return accent;
 if(val==='$team0')return team(0).color||accent;
 if(val==='$team1')return team(1).color||accent;
 if(val==='$white')return white;
 if(val==='$black')return black;
 return val||accent
}
function bindText(str){
 const p=project,pl=selected()||{};
 const map={
  'event':p.event,'subtitle':p.subtitle,'sponsor':p.sponsor,'result':p.result,
  'clock':clockText(p.clock),'period':p.period,'periods':p.periods,
  'team0.name':team(0).name,'team0.short':team(0).short,'team0.score':points(0),
  'team1.name':team(1).name,'team1.short':team(1).short,'team1.score':points(1),
  'player.name':pl.name||'','player.n':pl.n||'','player.role':pl.role||'','player.country':pl.country||'',
  'player.stats.0':pl.stats?.[0]||'','player.stats.1':pl.stats?.[1]||'','player.stats.2':pl.stats?.[2]||''
 };
 return String(str??'').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g,(_,k)=>map[k]??'')
}
function drawCustomTemplate(c,tpl){
 if(!tpl||!Array.isArray(tpl.layers))return;
 for(const ly of tpl.layers){
  if(!ly||typeof ly!=='object')continue;
  c.save();
  if(Number.isFinite(+ly.alpha))c.globalAlpha=clamp(+ly.alpha,0,1);
  if(ly.tilt){c.translate(ly.x,ly.y);c.transform(1,0,0,Math.max(.2,Math.cos(+ly.tilt*PI/180)),0,0);c.translate(-ly.x,-ly.y)}
  const f=ly.fill?resolveToken(ly.fill):null,st=ly.stroke?resolveToken(ly.stroke):null;
  if(ly.type==='rect'){
   if(f){c.fillStyle=f;c.fillRect(ly.x,ly.y,ly.w||100,ly.h||10)}
   if(st){c.strokeStyle=st;c.lineWidth=+ly.lineWidth||2;c.strokeRect(ly.x,ly.y,ly.w||100,ly.h||10)}
  }else if(ly.type==='panel'){
   panel(c,ly.x,ly.y,ly.w||300,ly.h||90,f||black,Number.isFinite(+ly.cut)?+ly.cut:14);
   if(st){poly(c,[[ly.x+(ly.cut??14),ly.y],[ly.x+(ly.w||300),ly.y],[ly.x+(ly.w||300),ly.y+(ly.h||90)-(ly.cut??14)],[ly.x+(ly.w||300)-(ly.cut??14),ly.y+(ly.h||90)],[ly.x,ly.y+(ly.h||90)],[ly.x,ly.y+(ly.cut??14)]],null,st,+ly.lineWidth||2)}
  }else if(ly.type==='text'){
   const msg=bindText(ly.text),fs=+ly.fontSize||36,face=ly.font==='Inter'?'Inter':'Esporte',al=ly.align||'center',mw=+ly.maxWidth||1000;
   if(ly.shadow){c.shadowColor='rgba(0,0,0,.75)';c.shadowBlur=12;c.shadowOffsetY=4}
   text2(c,ly.uppercase===false?msg:cap(msg),ly.x,ly.y,fs,f||white,al,mw,face)
  }else if(ly.type==='crest'){
   const emb=emblems[(+ly.side===1?1:0)+1];
   if(emb){const sz=+ly.size||120;if(ly.shadow){c.shadowColor='rgba(0,0,0,.65)';c.shadowBlur=14;c.shadowOffsetY=5}fit(c,emb.art,ly.x-sz/2,ly.y-sz/2,sz,sz)}
  }else if(ly.type==='photo'){
   const a=athlete(ly.side===1?1:ly.side===0?0:project.side);
   if(a){drawPhoto(c,a,ly.x,ly.y,ly.w||140,ly.h||170)}
  }
  c.restore()
 }
}
function cacheFor(kind){
 let plane=makeCanvas(),c=plane.getContext('2d'),list=[];
 if(['gallery','leaders'].includes(kind)){
  players=cardPlayers(kind);list=players.map((a,i)=>cardTexture(i))
 }else if(String(kind).startsWith('custom:')){
  const id=String(kind).slice(7);
  const tpl=(project.customTemplates||[]).find(x=>x&&x.id===id);
  drawCustomTemplate(c,tpl)
 }else paintTemplate(c,kind);
 return {plane,list}
}
function rebuild(){
 artKind=vers()[which][0];artCache=cacheFor(artKind);cards=artCache.list
}
function drawScene(c,kind,cache,t,v,entry=2,fade=1,turn=0,mini=false){
 const gallery=['gallery','leaders'].includes(kind),p=project;
 if(gallery){
  const prev=cards;cards=cache.list;renderGallery(c,kind,t,v,entry,fade,turn);cards=prev
 }else c.clearRect(0,0,c.canvas.width,c.canvas.height);
 if(fade<=0)return;
 const u=clamp(entry/.48,0,1),ease=1-(1-u)**3;
 c.save();c.scale(c.canvas.width/1280,c.canvas.height/720);c.globalAlpha=fade*clamp(u*2,0,1);
 const yaw=v.yaw*PI/180+turn;
 const tiltRad=kind==='pitchCrest'?0:((v.tilt||0)*PI/180);
 c.translate(640+v.x,360+v.y+(1-ease)*68);
 const sf=v.size/100*(.88+.12*ease);
 c.transform(sf*cos(yaw),sin(yaw)*.1*sf,sin(tiltRad)*.22*sf,sf*Math.max(.35,cos(tiltRad)),0,0);
 c.translate(-640,-360);
 if(!gallery)c.drawImage(cache.plane,0,0);
 const angle=p.angle+(p.motion?sin(t*1.06)*23:0)+(1-ease)*-40,depth=p.depth;
 const mark=(i,x,y,s,extra=0)=>relief(c,i,x,y,s,clamp(angle+extra,-78,78),depth);
 if(kind==='logo'&&!mini&&typeof grassMode==='function'&&grassMode()){
  const size=440*p.logoSize/100;
  c.drawImage(emblems[p.logo].art,640-size/2,360-size/2,size,size)
 }else if(kind==='pitchCrest'){
  drawPitchCrest(c,t,entry,mini,v)
 }else if(kind==='logo'){
  c.save();c.translate(640,596);c.scale(1,.12);
  const g=c.createRadialGradient(0,0,0,0,0,287);g.addColorStop(0,'#000000b0');g.addColorStop(1,'#00000000');fill(c,-300,-300,600,600,g);c.restore();
  mark(p.logo,640,344+(p.motion?sin(t*1.9)*6:0),440*p.logoSize/100)
 }
 if(kind==='versus'){mark(1,344,302,282,11);mark(2,936,302,282,-9)}
 if(kind==='faceoff'&&p.marks[0])mark(0,640,505,121);
 if(kind==='lower')mark(p.side+1,927,566,90);
 if(kind==='board'||(kind==='result'&&def().n>1&&!isRank())){
  mark(1,301,kind==='board'?258:268,95);mark(2,979,kind==='board'?258:268,95)
 }
 if(p.bug&&kind!=='logo')mark(p.logo,1174,78,111);
 c.restore()
}
function render3D(c,s,t,view,entry,fade,turn){if(artCache)drawScene(c,artKind,artCache,t,view,entry,fade,turn)}
function thumbs(){
 let items=vers();
 all('.tile canvas').forEach((el,j)=>{
  const kind=items[j][0],ctx=el.getContext('2d'),a=makeCanvas(352,198),tmp=cacheFor(kind);
  drawScene(a.getContext('2d'),kind,tmp,0,zero,2,1,0,true);
  ctx.drawImage(background(),0,0,el.width,el.height);fill(ctx,0,0,el.width,el.height,'#03071645');
  ctx.drawImage(a,0,0,el.width,el.height)
 })
}
function repaint(logos=false){
 if(logos||!emblems.length)emblems=[0,1,2,3].map(emblem);
 rebuild();thumbs()
}

