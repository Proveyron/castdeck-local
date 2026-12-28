'use strict';
// Model shared between the control surface, scene templates and tests. Values are editable demo data.
const catalog={};
const formations=['4-3-3','4-4-2','4-2-3-1','3-5-2','3-4-3','5-3-2','4-1-4-1'];
const incidents=['GC de atleta','Gol','Cartão amarelo','Cartão vermelho','Substituição','Defesa','Craque do jogo'];
const isSoccer=id=>['futebol','futsal','fut7','areia'].includes(id);
function sport(id,label,group,type,n,period,seconds,stats,roles,steps='1',hue='#7c5cff'){
 catalog[id]={id,label,group,type,n,period,seconds,stats:stats.split('|'),roles:roles.split('|'),steps:steps.split(' ').map(Number),hue}
}
const field='Campo e quadra',net='Rede e raquete',combat='Lutas',speed='Pista e individuais',soc='Gols|Assistências|Passes',socRole='Goleiro|Lateral|Zagueiro|Zagueiro|Lateral|Volante|Meia|Meia|Ponta|Atacante|Ponta';
sport('futebol','Futebol',field,'team',11,'Tempo',0,soc,socRole);
sport('futsal','Futsal',field,'team',5,'Tempo',1200,'Gols|Assistências|Finalizações','Goleiro|Fixo|Ala|Ala|Pivô');
sport('fut7','Futebol 7',field,'team',7,'Tempo',0,soc,'Goleiro|Zagueiro|Lateral|Lateral|Meia|Atacante|Ponta');
sport('areia','Futebol de areia',field,'team',5,'Período',720,'Gols|Chutes|Defesas','Goleiro|Fixo|Ala|Ala|Pivô');
sport('basquete','Basquete',field,'team',5,'Quarto',600,'Pontos|Rebotes|Assistências','Armador|Ala-armador|Ala|Ala-pivô|Pivô','1 2 3','#ff9953');
sport('3x3','Basquete 3x3',field,'team',3,'Período',600,'Pontos|Rebotes|Bolas de 2','Armador|Ala|Pivô','1 2','#ff9953');
sport('handebol','Handebol',field,'team',7,'Tempo',0,'Gols|Arremessos|Defesas','Goleiro|Ponta|Armador|Central|Armador|Ponta|Pivô','1','#58ded9');
sport('rugby','Rugby XV',field,'team',15,'Tempo',0,'Tries|Conversões|Tackles','Pilar|Talonador|Pilar|Segunda linha|Segunda linha|Asa|Asa|Oitavo|Scrum-half|Abertura|Ponta|Centro|Centro|Ponta|Fullback','2 3 5','#f4cf61');
sport('nfl','Futebol americano',field,'gridiron',11,'Quarto',900,'Jardas|TD|Recepções','QB|RB|WR|WR|TE|LT|LG|C|RG|RT|WR','1 2 3 6','#f4cf61');
sport('beisebol','Beisebol',field,'baseball',9,'Entrada',0,'AVG|HR|RBI','Pitcher|Catcher|1B|2B|3B|Shortstop|LF|CF|RF','1','#82bfff');
sport('soft','Softbol',field,'baseball',9,'Entrada',0,'AVG|HR|RBI','Pitcher|Catcher|1B|2B|3B|Shortstop|LF|CF|RF','1','#82bfff');
sport('volei','Vôlei',net,'sets',6,'Set',0,'Pontos|Bloqueios|Aces','Levantador|Ponteiro|Central|Oposto|Ponteiro|Central','1','#fae26a');
sport('volei-praia','Vôlei de praia',net,'sets',2,'Set',0,'Pontos|Bloqueios|Aces','Bloqueio|Defesa','1','#ffbd59');
sport('futevolei','Futevôlei',net,'sets',2,'Set',0,'Pontos|Ataques|Defesas','Ataque|Defesa','1','#5be9eb');
sport('tenis','Tênis',net,'tennis',1,'Set',0,'Aces|Winners|1º serviço','Individual','1','#c3ff54');
sport('padel','Padel',net,'tennis',2,'Set',0,'Winners|Erros|Smashes','Esquerda|Direita','1','#56dce9');
sport('beach','Beach tennis',net,'tennis',2,'Set',0,'Aces|Winners|Smashes','Esquerda|Direita','1','#ffb15c');
sport('mesa','Tênis de mesa',net,'sets',1,'Set',0,'Pontos|Ataques|Saques','Individual','1','#9aabff');
for(const [id,label,seconds] of [['mma','MMA',300],['boxe','Boxe',180],['muay','Muay thai',180],['kick','Kickboxing',180],['bjj','Jiu-jítsu',360],['judo','Judô',240],['wrestling','Luta olímpica',180]]){
 sport(id,label,combat,'fight',1,id==='judo'||id==='bjj'?'Luta':'Round',seconds,id==='bjj'?'Quedas|Passagens|Finalizações':id==='judo'?'Ippon|Waza-ari|Shido':id==='wrestling'?'Quedas|Pontos|Reversões':id==='mma'?'Golpes|Quedas|Finalizações':'Golpes|Jabs|Knockdowns','Lutador','1 2','#ffcd69')
}
sport('auto','Automobilismo',speed,'rank',12,'Volta',0,'Tempo|Diferença|Boxes','Piloto','1','#79dbff');
sport('moto','Motociclismo',speed,'rank',12,'Volta',0,'Tempo|Diferença|Equipe','Piloto','1','#ff775b');
sport('corrida','Corrida de rua',speed,'rank',10,'Km',0,'Tempo|Ritmo|Parcial','Corredor','1','#92ff90');
sport('bike','Ciclismo',speed,'rank',12,'Etapa',0,'Tempo|Diferença|Equipe','Ciclista','1','#f7d741');
sport('surf','Surfe',speed,'rank',4,'Bateria',1200,'Total|Onda 1|Onda 2','Surfista','1','#41e5ff');
sport('esports','Esports','Arena digital','team',5,'Mapa',0,'Abates|Mortes|Assistências','Capitão|Suporte|Entrada|Controle|Flex','1','#c59cff');
const names=['Ribeiro','Dantas','Bento','Moraes','Caio','Lima','Garcia','Costa','Vieira','Pérez','Nunes','Andrade','Silva','Santos','Rojas','Reis','Aguilar','Medina','Díaz','Torres','Gomes','Herrera','Castro','Martins','Barros','Sánchez','Moura','Braga','Soto','Vargas','Oliveira','Lopes'];
const pics=[2,1,4,3,0,6,8,9,11,5,7,10,12]; // 0–4 squad, 5–12 multisport, 13–14 fighters
function newPlayer(def,k,i){
 const fight=def.type==='fight',rank=def.type==='rank',ten=def.type==='tennis',ball=def.type==='baseball';
 const ix=(i+k*15)%names.length, female=def.id==='volei-praia'||def.id==='beach';
 let pic=ix<pics.length?pics[ix]:-1;
 if(fight)pic=i===0?13+k:i===1?[10,5][k]:-1;
 else if(rank)pic=[11,9,7,1,12,6,8,5][i]??-1;
 else if(female)pic=[5,7,10,12][i+2*k]??-1;
 else if(ten||def.type==='sets')pic=[7,5,10,12,6,9,2,3,1,0,4,8][i+k*def.n]??-1;
 else if(ball&&i===0)pic=k?11:8;
 else if(['basquete','3x3'].includes(def.id))pic=[6,9,1,2,3,4,0,11,8,5][i+k*def.n]??-1;
 let values=rank?(def.id==='surf'?[String(15-i),String(8-i),'7.0']:['1:3'+(1+i%7)+'.'+(140+i*23),i?'+'+(i*1.43).toFixed(2):'LÍDER',def.id==='auto'?'1':'Azul']):
  fight?['54','3','1']:ball?['.305','12','47']:ten?['7','22','72%']:['basquete','3x3','volei'].includes(def.id)?['18','6','4']:['2','1','87%'];
 if(def.id==='corrida')values=['3'+(i+1)+':20','3:4'+i,'18:20'];
 if(def.id==='judo')values=['0','1','0'];if(def.id==='bjj')values=['2','1','0'];
 if(!fight&&!rank&&!ten&&!ball&&!['futebol','fut7','basquete','3x3','volei'].includes(def.id))values=['4','2','1'];
 if(def.id==='esports')values=['18','7','9'];
 return {n:String(i+1).padStart(2,'0'),name:fight?(i?['Nina Lopes','Laura Rios','Ana Lima','Bia Reis','Dani Cruz','Lia Melo'][(2*i-2+k)%6]:['Davi Costa','Alex Vega'][k]):names[ix],
  role:fight?(k?'Academia Norte':'Equipe Rio'):def.roles[i%def.roles.length],country:k?'MEX':'BRA',age:k?'28':'30',height:k?'181':'178',weight:k?'70,1':'70,3',reach:k?'186':'183',record:k?'15-3-0':'17-2-0',stats:values,pic,image:''}
}
function scenesFor(d,customList=[]){
 const shared=[['single','Destaque'],['lower','GC de atleta'],['result','Resultado'],['logo','Logo 3D']];
 let base;
 if(d.type==='fight')base=[['faceoff','Encarada'],['tape','Comparativo'],['card','Card de lutas'],['round',d.period],['live','Placar ao vivo'],['profile','Cartel'],['lower','GC de atleta'],['result','Resultado'],['logo','Logo 3D'],['single','Estatísticas']];
 else if(d.type==='rank')base=[['rank',d.id==='surf'?'Bateria':'Classificação'],['leaders','Pódio'],['gallery','Competidores'],['live','Tempo ao vivo'],...shared];
 else{
  const team=d.n>=3;
  const arr=[['versus','Confronto'],['gallery',team?'Escalação':d.n===2?'Dupla':'Atleta'],[team?'lineup':'tape',team?'Formação':'Frente a frente'],['board','Placar'],['live','Placar ao vivo'],...shared,['tapeStats','Duelo de dados']];
  base=isSoccer(d.id)?[arr[0],['pitchCrest','Escudo gramado'],...arr.slice(1)]:arr;
 }
 const extras=(Array.isArray(customList)?customList:[])
  .filter(t=>t&&t.id&&t.label&&(!Array.isArray(t.sports)||!t.sports.length||t.sports.includes(d.id)))
  .map(t=>['custom:'+t.id,String(t.label).slice(0,40)]);
 return extras.length?[...base,...extras]:base
}
function cardTermFor(d){
 if(!d)return {singular:'Jogo',plural:'Jogos'};
 if(d.type==='fight')return {singular:'Luta',plural:'Lutas'};
 if(d.id==='surf')return {singular:'Bateria',plural:'Baterias'};
 if(d.type==='rank'){
  if(d.id==='auto'||d.id==='moto')return {singular:'Corrida',plural:'Corridas'};
  return {singular:'Etapa',plural:'Etapas'};
 }
 if(d.id==='esports')return {singular:'Série',plural:'Séries'};
 return {singular:'Jogo',plural:'Jogos'};
}
function defaultCardLabel(p){
 const d=catalog[p.sport];
 if(d&&d.type==='rank')return (p.subtitle||p.sides?.[0]?.list?.[0]?.name||d.label).slice(0,120);
 const s0=p.sides?.[0],s1=p.sides?.[1];
 return ((s0?.short||s0?.name||'A')+' × '+(s1?.short||s1?.name||'B')).slice(0,120);
}
function snapshotCard(p){
 const clone=v=>typeof structuredClone==='function'?structuredClone(v):JSON.parse(JSON.stringify(v));
 return {
  label:typeof p._cardLabel==='string'&&p._cardLabel?p._cardLabel.slice(0,120):defaultCardLabel(p),
  subtitle:p.subtitle??'',
  sides:clone(p.sides),
  period:p.period,
  periods:p.periods,
  clock:p.clock,
  countDown:!!p.countDown,
  roundTime:p.roundTime,
  serve:p.serve,
  tie:!!p.tie,
  balls:p.balls,
  strikes:p.strikes,
  outs:p.outs,
  bases:Array.isArray(p.bases)?p.bases.slice(0,3).map(Boolean):[false,false,false],
  down:p.down,
  yards:p.yards,
  winner:p.winner,
  result:p.result??'',
  side:p.side,
  formation:p.formation,
  incident:p.incident,
  subIn:p.subIn
 };
}
function applyCard(p,card){
 if(!card||typeof card!=='object')return p;
 const clone=v=>typeof structuredClone==='function'?structuredClone(v):JSON.parse(JSON.stringify(v));
 if(typeof card.subtitle==='string')p.subtitle=card.subtitle;
 if(Array.isArray(card.sides)&&card.sides.length===2)p.sides=clone(card.sides);
 for(const k of ['period','periods','clock','roundTime','serve','balls','strikes','outs','down','yards','winner','side','incident','subIn']){
  if(Number.isInteger(card[k]))p[k]=card[k];
 }
 if(typeof card.countDown==='boolean')p.countDown=card.countDown;
 if(typeof card.tie==='boolean')p.tie=card.tie;
 if(Array.isArray(card.bases)&&card.bases.length===3)p.bases=card.bases.map(Boolean);
 if(typeof card.result==='string')p.result=card.result;
 if(typeof card.formation==='string'&&formations.includes(card.formation))p.formation=card.formation;
 return p;
}
function preset(id){
 const d=catalog[id],fight=d.type==='fight',rank=d.type==='rank',ball=d.type==='baseball',sets=['sets','tennis'].includes(d.type);
 const p={schema:2,sport:id,event:fight?'ARENA FIGHT  27':rank?'CIRCUITO LATINO':'COPA DAS AMÉRICAS',subtitle:fight?'Peso leve   /   70 kg':rank?'Etapa Rio':'Grande final',sponsor:'FLUE',color:d.hue,
  sides:[0,1].map(k=>({name:fight?['Brasil','México'][k]:isSoccer(id)?['Rio FC','Sul AC'][k]:['Rio','Sul'][k],short:fight?['BRA','MEX'][k]:['RIO','SUL'][k],color:(fight?['#ff3949','#359aff']:['#27d9c5','#977bff'])[k],score:fight||rank?0:sets?0:k?1:2,sets:0,games:0,active:0,list:Array.from({length:fight?3:rank&&k?1:d.n},(_,i)=>newPlayer(d,k,i))})),
  period:1,periods:fight?(id==='boxe'?12:id==='bjj'||id==='judo'?1:3):ball?(id==='soft'?7:9):sets?(id==='volei'?5:3):rank?(id==='surf'?1:30):d.period==='Quarto'?4:id==='3x3'?1:['areia','esports'].includes(id)?3:2,
  clock:d.seconds,countDown:!!d.seconds,serve:0,tie:false,balls:0,strikes:0,outs:0,bases:[false,false,false],down:1,yards:10,
  winner:0,result:fight?(id==='bjj'?'Finalização':id==='judo'?'Ippon':'Decisão unânime'):'Fim de jogo',side:0,
  formation:'4-3-3',incident:0,subIn:0,roundTime:d.seconds,pitchGoals:true,pitchMode:'both',marks:['','','',''],logo:0,depth:34,angle:-19,motion:true,logoSize:100,bug:false,scene:0,placement:{size:100,x:0,y:0,yaw:0,tilt:0},templateSettings:{},customTemplates:[]};
 p.cards=[snapshotCard(p)];
 p.cardIdx=0;
 return p;
}
function validProject(p){
 if(!p||p.schema!==2||!Object.hasOwn(catalog,p.sport))throw Error('Escolha um projeto Flue AR Esportes v2.');
 // Supply defaults for projects saved before the additional controls existed.
 if(!Object.hasOwn(p,'formation'))p.formation='4-3-3';
 if(!Object.hasOwn(p,'incident'))p.incident=0;
 if(!Object.hasOwn(p,'subIn'))p.subIn=0;
 if(!Object.hasOwn(p,'roundTime'))p.roundTime=catalog[p.sport].seconds;
 if(typeof p.pitchGoals!=='boolean')p.pitchGoals=true;
 if(!['both','home','away'].includes(p.pitchMode))p.pitchMode='both';
 if(!Array.isArray(p.customTemplates))p.customTemplates=[];
 if(p.placement&&!Object.hasOwn(p.placement,'tilt'))p.placement.tilt=0;
 const goodText=x=>typeof x==='string'&&x.length<=120,goodImg=x=>x===''||typeof x==='string'&&x.length<6000000&&/^data:image\/(png|webp|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(x);
 const okInt=(x,max=9999,min=0)=>Number.isInteger(x)&&x>=min&&x<=max;
 const hex=x=>typeof x==='string'&&/^#[a-f0-9]{6}$/i.test(x);
 function verify(t){if(!t)throw Error('Projeto inválido ou incompleto. Os dados atuais foram mantidos.')}
 verify([p.event,p.subtitle,p.result,p.sponsor].every(goodText)&&hex(p.color)&&Array.isArray(p.marks)&&p.marks.length===4&&p.marks.every(goodImg));
 verify([p.countDown,p.tie,p.motion,p.bug].every(x=>typeof x==='boolean')&&Array.isArray(p.bases)&&p.bases.length===3&&p.bases.every(x=>typeof x==='boolean'));
 verify([p.serve,p.side,p.winner].every(x=>okInt(x,1))&&okInt(p.period,9999,1)&&okInt(p.periods,9999,1)&&p.period<=p.periods&&okInt(p.clock,359999)&&okInt(p.logo,3)&&okInt(p.scene,scenesFor(catalog[p.sport],p.customTemplates).length-1));
 verify(okInt(p.depth,80)&&okInt(p.angle,65,-65)&&okInt(p.logoSize,130,45)&&[p.balls,p.strikes,p.outs,p.down,p.yards].every(x=>okInt(x)));
 verify(formations.includes(p.formation)&&okInt(p.incident,incidents.length-1)&&okInt(p.subIn,59)&&okInt(p.roundTime,359999));
 verify(p.placement&&okInt(p.placement.size,160,35)&&okInt(p.placement.x,600,-600)&&okInt(p.placement.y,340,-340)&&okInt(p.placement.yaw,45,-45)&&okInt(p.placement.tilt??0,45,-45));
 verify(Array.isArray(p.sides)&&p.sides.length===2);
 for(let s of p.sides){
  verify([s.name,s.short].every(goodText)&&hex(s.color)&&Array.isArray(s.list)&&s.list.length>0&&s.list.length<=60&&okInt(s.active,s.list.length-1)&&[s.score,s.sets,s.games].every(x=>okInt(x)));
  for(let a of s.list)verify([a.n,a.name,a.role,a.country,a.age,a.height,a.weight,a.reach,a.record].every(goodText)&&okInt(a.pic,14,-1)&&goodImg(a.image)&&Array.isArray(a.stats)&&a.stats.length===3&&a.stats.every(goodText))
 }
 if(!Object.hasOwn(p,'templateSettings')||!p.templateSettings||typeof p.templateSettings!=='object'||Array.isArray(p.templateSettings))p.templateSettings={};
 if(!Array.isArray(p.cards)||!p.cards.length){
  p.cards=[snapshotCard(p)];p.cardIdx=0;
 }else{
  verify(p.cards.length<=100);
  for(const c of p.cards){
   verify(c&&typeof c==='object');
   if(!goodText(c.label))c.label=defaultCardLabel({sport:p.sport,subtitle:goodText(c.subtitle)?c.subtitle:p.subtitle,sides:Array.isArray(c.sides)&&c.sides.length===2?c.sides:p.sides});
   if(!goodText(c.subtitle))c.subtitle='';
   if(!goodText(c.result))c.result=p.result;
   if(typeof c.formation!=='string'||!formations.includes(c.formation))c.formation=p.formation;
   if(!okInt(c.period,9999,1))c.period=1;
   if(!okInt(c.periods,9999,1))c.periods=p.periods;
   if(c.period>c.periods)c.period=c.periods;
   if(!okInt(c.clock,359999))c.clock=0;
   if(!okInt(c.roundTime,359999))c.roundTime=catalog[p.sport].seconds;
   if(typeof c.countDown!=='boolean')c.countDown=!!catalog[p.sport].seconds;
   if(typeof c.tie!=='boolean')c.tie=false;
   if(!Array.isArray(c.bases)||c.bases.length!==3||!c.bases.every(x=>typeof x==='boolean'))c.bases=[false,false,false];
   if(!okInt(c.serve,1))c.serve=0;
   if(!okInt(c.side,1))c.side=0;
   if(!okInt(c.winner,1))c.winner=0;
   if(!okInt(c.incident,incidents.length-1))c.incident=0;
   if(!okInt(c.subIn,59))c.subIn=0;
   for(const k of ['balls','strikes','outs','down','yards'])if(!okInt(c[k]))c[k]=k==='down'?1:k==='yards'?10:0;
   verify(Array.isArray(c.sides)&&c.sides.length===2);
   for(const s of c.sides){
    verify([s.name,s.short].every(goodText)&&hex(s.color)&&Array.isArray(s.list)&&s.list.length>0&&s.list.length<=60&&okInt(s.active,s.list.length-1)&&[s.score,s.sets,s.games].every(x=>okInt(x)));
    for(const a of s.list)verify([a.n,a.name,a.role,a.country,a.age,a.height,a.weight,a.reach,a.record].every(goodText)&&okInt(a.pic,14,-1)&&goodImg(a.image)&&Array.isArray(a.stats)&&a.stats.length===3&&a.stats.every(goodText));
   }
  }
  if(!okInt(p.cardIdx,p.cards.length-1))p.cardIdx=0;
 }
 return p
}
function clockText(secs){
 let parts=[Math.floor(secs/60),secs%60];return parts.map(x=>String(x).padStart(2,'0')).join(':')
}
function parseCSV(text){
 const input=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'),head=input.split('\n')[0];
 const sep=head.includes(';')?';':head.includes('\t')?'\t':',';
 let rows=[],r=[],q=false,val='';
 for(let i=0;i<=input.length;i++){
  let ch=input[i]??'\n';
  if(ch==='"'){if(q&&input[i+1]==='"'){val+='"';i++}else q=!q}
  else if((ch===sep||ch==='\n')&&!q){r.push(val.trim());val='';if(ch==='\n'){if(r.some(Boolean))rows.push(r);r=[]}}
  else val+=ch
 }
 if(q)throw Error('Verifique as aspas no CSV.');
 return rows
}
function slug(x){return String(x).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'')}
function importRoster(text,d,k){
 const rows=parseCSV(text),headers=(rows.shift()||[]).map(slug);
 if(!headers.some(v=>['nome','name','nombre'].includes(v))||!rows.length||rows.length>60)throw Error('Use de 1 a 60 linhas com o cabeçalho nome. Baixe o modelo CSV.');
 return rows.map((row,i)=>{
  const pick=(...keys)=>String(row[headers.findIndex(v=>keys.includes(v))]||'').slice(0,48);
  const a=newPlayer(d,k,i);a.pic=-1;
  a.name=pick('nome','name','nombre');if(!a.name)throw Error('Nome ausente na linha '+(i+2));
  a.n=pick('numero','camisa','number','n')||String(i+1);a.role=pick('posicao','position','posicion','funcao','equipe','academia')||(d.type==='fight'?'':a.role);
  a.country=pick('pais','country');a.age=pick('idade','edad');a.height=pick('altura','alturaemcm');a.weight=pick('peso','pesoemkg');a.reach=pick('envergadura','alcance');a.record=pick('cartel','record');
  a.stats=d.stats.map((v,j)=>pick('dado'+(j+1),'stat'+(j+1),slug(v))||'—');return a
 })
}
if(typeof module!=='undefined')module.exports={catalog,preset,validProject,parseCSV,importRoster,scenesFor,clockText,cardTermFor,snapshotCard,applyCard};

