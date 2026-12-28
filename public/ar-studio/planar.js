'use strict';
// Homographies map pixel coordinates of the reference frame to those of the current frame.
const Motion=(()=>{
 const I=()=>[1,0,0,0,1,0,0,0,1];
 const map=(m,x,y)=>{const w=m[6]*x+m[7]*y+m[8];return [(m[0]*x+m[1]*y+m[2])/w,(m[3]*x+m[4]*y+m[5])/w]};
 function mul(a,b){
  const c=I();for(let r=0;r<9;r+=3)for(let j=0;j<3;j++)c[r+j]=a[r]*b[j]+a[r+1]*b[j+3]+a[r+2]*b[j+6];
  return c.map(v=>v/c[8])
 }
 function inv(m){
  const [a,b,c,d,e,f,g,h,i]=m;
  const q=[e*i-f*h,c*h-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*h-e*g,b*g-a*h,a*e-b*d];
  return q.map(t=>t/q[8])
 }
 const scale=s=>[s,0,0,0,s,0,0,0,1];
 const resized=(m,s)=>mul(scale(s),mul(m,scale(1/s)));
 function solve(A){
  const n=A.length;
  for(let j=0;j<n;j++){
   let k=j;for(let i=j+1;i<n;i++)if(Math.abs(A[i][j])>Math.abs(A[k][j]))k=i;
   if(Math.abs(A[k][j])<1e-9)return null;
   [A[k],A[j]]=[A[j],A[k]];
   const f=A[j][j];for(let t=j;t<=n;t++)A[j][t]/=f;
   for(let i=0;i<n;i++)if(i!==j){
    const g=A[i][j];for(let t=j;t<=n;t++)A[i][t]-=g*A[j][t]
   }
  }
  return A.map(row=>row[n])
 }
 function homography(pairs){
  if(pairs.length<4)return null;
  const A=Array.from({length:8},()=>new Float64Array(9));
  const add=(r)=>{for(let i=0;i<8;i++)if(r[i])for(let j=0;j<9;j++)A[i][j]+=r[i]*r[j]};
  for(let [x,y,u,v] of pairs){
   x/=256;y/=256;u/=256;v/=256;
   add([x,y,1,0,0,0,-x*u,-y*u,u]);add([0,0,0,x,y,1,-x*v,-y*v,v])
  }
  const s=solve(A);return s?resized(s.concat(1),256):null
 }
 function similarity(pairs){
  let x=0,y=0,u=0,v=0,N=pairs.length;
  for(const p of pairs){x+=p[0];y+=p[1];u+=p[2];v+=p[3]}
  x/=N;y/=N;u/=N;v/=N;
  let c=0,s=0,q=0;for(const p of pairs){
   let a=p[0]-x,b=p[1]-y,f=p[2]-u,g=p[3]-v;c+=a*f+b*g;s+=a*g-b*f;q+=a*a+b*b
  }
  if(q<1e-5)return null;c/=q;s/=q;return [c,-s,u-c*x+s*y,s,c,v-s*x-c*y,0,0,1]
 }
 function fit(pairs,w,h,perspective,coarse=false){
  const len=pairs.length;if(len<6)return null;
  let rnd=117,rand=()=>((rnd=Math.imul(rnd,1664525)+1013904223>>>0)/4294967296*len)|0;
  function score(m,tol){
   if(!m||!m.every(Number.isFinite))return null;
   let pts=[],sum=0,cost=0;
   for(let p of pairs){
    const [u,v]=map(m,p[0],p[1]),d=(u-p[2])**2+(v-p[3])**2;
    if(d<tol*tol){pts.push(p);sum+=d;cost+=1-d/(tol*tol)}
   }
   return {m,pts,cost,rms:Math.sqrt(sum/(pts.length||1))}
  }
  function estimate(useH,tries){
   let best=null,model=useH?homography:similarity;
   for(let t=0;t<tries;t++){
    const p=useH?[pairs[rand()],pairs[rand()],pairs[rand()],pairs[rand()]]:[pairs[rand()],pairs[rand()]];
    const r=score(model(p),coarse?6:1.8);
    if(r&&(!best||r.cost>best.cost))best=r;
    if(best?.cost>.972*len)break
   }
   for(const radius of coarse?[5.2,4.7]:[1.65,1.25,1.25]){
    if(!best||best.pts.length<6)return null;
    best=score(model(best.pts),radius)
   }
   return best
  }
  let best=estimate(false,42);
  if(perspective&&len>=12&&(!best||best.rms>.28||best.pts.length<.9*len)){
   const alt=estimate(true,60);
   if(alt&&alt.pts.length>=11&&(!best||alt.cost>best.cost*1.05+1)){
    const a=alt.pts;
    const spread=[0,1].map(j=>Math.max(...a.map(p=>p[j]))-Math.min(...a.map(p=>p[j])));
    if(spread[0]>w*.28&&spread[1]>h*.23&&Math.abs(alt.m[6]*w)+Math.abs(alt.m[7]*h)<.43)best=alt
   }
  }
  if(!best||best.pts.length<Math.max(6,(coarse ? .20 : .40)*len))return null;
  const [a,b,c,d,e]=best.m,det=a*e-b*d;
  if(det<.25||det>4.5)return null;
  return best
 }
 function pyramid(gray,w,h){
  const levels=[{a:gray,w,h}];
  for(let l=1;l<=2;l++){
   const p=levels[l-1],W=p.w;w>>=1;h>>=1;
   const a=new Uint8Array(w*h);
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(2*y)*W+2*x;a[y*w+x]=(p.a[i]+p.a[i+1]+p.a[i+W]+p.a[i+W+1]+2)>>2
   }
   levels.push({a,w,h})
  }return levels
 }
 function corners(level,box){
  const {a,w,h}=level,[x0,y0,x1,y1]=box;
  if(!(x1-x0>12&&y1-y0>12))return [];
  const bins=Array.from({length:60},()=>[]);
  const startX=Math.max(9,Math.ceil(x0)),startY=Math.max(9,Math.ceil(y0));
  for(let y=startY;y<Math.min(h-9,y1);y+=2)for(let x=startX;x<Math.min(w-9,x1);x+=2){
   let xx=0,yy=0,xy=0;
   for(let r=-2;r<=2;r++)for(let j=-2;j<=2;j++){
    const i=(y+r)*w+x+j,dx=a[i+1]-a[i-1],dy=a[i+w]-a[i-w];xx+=dx*dx;yy+=dy*dy;xy+=dx*dy
   }
   const q=xx+yy-Math.sqrt((xx-yy)**2+4*xy*xy);
   if(q<1850)continue;
   const col=Math.min(9,Math.floor(10*(x-x0)/(x1-x0))),row=Math.min(5,Math.floor(6*(y-y0)/(y1-y0)));
   const bin=bins[row*10+col];if(bin.length>=5&&bin[4].q>=q)continue;
   bin.push({x,y,q});bin.sort((i,j)=>j.q-i.q);if(bin.length>5)bin.pop()
  }
  const pts=[];
  for(let k=0;k<5;k++)for(const b of bins){
   if(!b[k])continue;const p=b[k];
   if(pts.length<84&&!pts.some(v=>(v.x-p.x)**2+(v.y-p.y)**2<81))pts.push(p)
  }return pts
 }
 const N=81;
 // A coarse patch search is a *seed*, never a pose on its own. Search only
 // the best spatially separated templates, then refine across all levels.
 // Choose landmarks inside the observed region, even for a small operator ROI.
 // The last accepted image provides the appearance at the current zoom and roll.
 // For recent frames keep only level 2. A rejected frame never replaces it.
 function landmarks(level,pts){
  const {a,w,h}=level,bins=new Array(32);
  let left=w,top=h,right=0,bottom=0;
  const samples=[];
  for(const pt of pts){
   const x=Math.round((pt[2]-1.5)/4),y=Math.round((pt[3]-1.5)/4);
   if(x<4||x>w-5||y<4||y>h-5)continue;
   left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
   samples.push([x,y])
  }
  for(const [x,y] of samples){
   const f=new Float32Array(25);let i=0,sum=0,ss=0;
   for(let j=-4;j<=4;j+=2)for(let k=-4;k<=4;k+=2)sum+=f[i++]=a[(y+j)*w+x+k];
   for(let k=0;k<25;k++){f[k]-=sum/25;ss+=f[k]*f[k]}
   if(ss<25*72)continue;
   const col=Math.floor(8*(x-left)/(right-left+1)),row=Math.floor(4*(y-top)/(bottom-top+1));
   const b=row*8+col;
   if(!bins[b]||ss>bins[b].ss)bins[b]={x,y,f,ss}
  }
  return bins.filter(Boolean)
 }
 // All templates use the same sampled stencil. Cache its inverse variance
 // once per target pixel, and reuse it across both searches after a cut.
 function patchWeights({a,w,h}){
  const weights=new Float32Array(w*h);
  for(let y=4;y<h-4;y++)for(let x=4;x<w-4;x++){
   let sum=0,sq=0;
   for(let j=(y-4)*w+x-4,r=0;r<5;r++,j+=2*w){
    for(let k=0;k<9;k+=2){const v=a[j+k];sum+=v;sq+=v*v}
   }
   const variance=sq-sum*sum/25;
   if(variance>=25*36)weights[y*w+x]=1/variance
  }
  return weights
 }
 function relocate(source,pyr,w,h,wide){
  const guides=source.guides??=landmarks(source.level,source.pts);
  if(guides.length<6)return null;
  const {a,w:W,h:H}=pyr[2],pairs=[],rx=wide?38:26,ry=wide?23:16;
  const weights=pyr[2].weights??=patchWeights(pyr[2]);
  for(const {x,y,f,ss} of guides){
   const x0=Math.max(4,x-rx),x1=Math.min(W-5,x+rx),y0=Math.max(4,y-ry),y1=Math.min(H-5,y+ry);
   let best=.77*.77,second=0,bx=-1,by=-1;
   for(let v=y0;v<=y1;v++)for(let u=x0;u<=x1;u++){
    const weight=weights[v*W+u];if(!weight)continue;
    let dot=0,k=0,j=(v-4)*W+u-4;
    for(let r=0;r<5;r++,j+=2*W){
     dot+=f[k]*a[j]+f[k+1]*a[j+2]+f[k+2]*a[j+4]+f[k+3]*a[j+6]+f[k+4]*a[j+8];k+=5
    }
    if(dot<=0)continue;
    const score=dot*dot*weight/ss;
    if(score>best){
     if(Math.abs(u-bx)>1||Math.abs(v-by)>1)second=best;
     best=score;bx=u;by=v
    }else if((Math.abs(u-bx)>1||Math.abs(v-by)>1)&&score>second)second=score
   }
   // Discard ambiguous matches on repetitive signage or pitch markings.
   if(bx>=0&&best-second>.012)pairs.push([x*4+1.5,y*4+1.5,bx*4+1.5,by*4+1.5,Math.sqrt(best)])
  }
  const rough=fit(pairs,w,h,false,true);
  return rough&&rough.pts.length>=6?rough.m:null
 }
 function descriptor(level,x,y){
  const {a,w,h}=level;
  x=Math.round(x);y=Math.round(y);if(x<6||y<6||x>w-7||y>h-7)return null;
  let v=new Float32Array(N),dx=new Float32Array(N),dy=new Float32Array(N),j=0,s=0,b=0,c=0;
  for(let r=-4;r<=4;r++)for(let col=-4;col<=4;col++){
   let i=(y+r)*w+x+col;s+=v[j]=a[i];b+=dx[j]=(a[i+1]-a[i-1])*.5;c+=dy[j]=(a[i+w]-a[i-w])*.5;j++
  }
  let xx=0,xy=0,yy=0,ss=0;
  for(let k=0;k<N;k++){
   v[k]-=s/N;dx[k]-=b/N;dy[k]-=c/N;ss+=v[k]*v[k];
   xx+=dx[k]*dx[k];xy+=dx[k]*dy[k];yy+=dy[k]*dy[k]
  }
  const det=xx*yy-xy*xy;
  if(ss<550||det<40*(xx+yy))return null;
  return {v,dx,dy,xx:xx/det,xy:xy/det,yy:yy/det,ss,x,y}
 }
 function keyframe(pyr,box,inside=()=>true){
  const pts=corners(pyr[0],box).filter(inside).map(p=>({...p,l:pyr.map((a,i)=>descriptor(a,p.x/(1<<i),p.y/(1<<i)))})).filter(p=>p.l[0]);
  return {pts,box}
 }
 // Inverse-compositional Lucas-Kanade with a local Jacobian, brightness compensation and NCC rejection.
 function flow(key,pyr,m){
  const pairs=[];
  for(const pt of key.pts){
   let [px,py]=map(m,pt.x,pt.y),z=m[6]*pt.x+m[7]*pt.y+1;
   const aa=(m[0]-px*m[6])/z,bb=(m[1]-px*m[7])/z,cc=(m[3]-py*m[6])/z,dd=(m[4]-py*m[7])/z;
   let du=0,dv=0,quality=0;
   for(let l=2;l>=0;l--){
    const d=pt.l[l];if(!d)continue;
    const {w,h,a}=pyr[l],s=1<<l;
    // The 2x2 box filter centers level l at (2^l-1)/2 full-resolution pixels.
    const offset=(s-1)*.5;
    let [x,y]=map(m,d.x*s+offset,d.y*s+offset);x=(x+du-offset)/s;y=(y+dv-offset)/s;
    const startX=x,startY=y,margin=Math.ceil(4*Math.max(Math.abs(aa)+Math.abs(bb),Math.abs(cc)+Math.abs(dd)))+1;
    let valid=true;
    for(let iter=0;iter<8;iter++){
     if(x<margin||x>=w-margin||y<margin||y>=h-margin){valid=false;break}
     let sum=0,sq=0,dot=0,gx=0,gy=0,k=0;
     for(let r=-4;r<=4;r++){
      let X=x+r*bb-4*aa,Y=y+r*dd-4*cc;
      for(let j=-4;j<=4;j++,X+=aa,Y+=cc,k++){
       const ix=X|0,iy=Y|0,fx=X-ix,fy=Y-iy,i=iy*w+ix;
       const val=(a[i]*(1-fx)+a[i+1]*fx)*(1-fy)+(a[i+w]*(1-fx)+a[i+w+1]*fx)*fy;
       sum+=val;sq+=val*val;dot+=val*d.v[k];gx+=d.dx[k]*(d.v[k]-val);gy+=d.dy[k]*(d.v[k]-val)
      }
     }
     const variance=sq-sum*sum/N;if(variance<160){valid=false;break}
     const ncc=dot/Math.sqrt(d.ss*variance);
     if(!l)quality=ncc;
     let u=d.yy*gx-d.xy*gy,v=d.xx*gy-d.xy*gx;
     if(ncc>.99985||u*u+v*v<.00065)break;
     const mag=Math.max(1,Math.hypot(u,v)/1.8);u/=mag;v/=mag;
     x+=aa*u+bb*v;y+=cc*u+dd*v;
     if(Math.abs(x-startX)>8||Math.abs(y-startY)>8){valid=false;break}
    }
    if(valid){du+=(x-startX)*s;dv+=(y-startY)*s}
    else if(!l)quality=0
   }
   if(quality>.78)pairs.push([pt.x,pt.y,px+du,py+dv,quality])
  }
  return pairs
 }
 function boxCorners([l,t,r,b]){return [[l,t],[r,t],[r,b],[l,b]]}
 // Reject new corners on a foreground object by comparing the projected
 // neighborhood to the original image. Run only when replacing a keyframe.
 function agrees(anchor,frame,back,x,y){
  const {a,w,h}=anchor;
  let u=0,v=0,uu=0,uv=0,vv=0;
  for(let r=-3;r<=3;r++)for(let j=-3;j<=3;j++){
   const [X,Y]=map(back,x+j,y+r);
   if(X<0||X>=w-1||Y<0||Y>=h-1)return false;
   const xi=X|0,yi=Y|0,i=yi*w+xi,fx=X-xi,fy=Y-yi;
   const src=(a[i]*(1-fx)+a[i+1]*fx)*(1-fy)+(a[i+w]*(1-fx)+a[i+w+1]*fx)*fy;
   const dst=frame[(y+r)*w+x+j];
   u+=src;v+=dst;uu+=src*src;uv+=src*dst;vv+=dst*dst
  }
  const s=uu-u*u/49,t=vv-v*v/49;
  return s>400&&t>400&&uv-u*v/49>.80*Math.sqrt(s*t)
 }
 function refresh(p,anchor,box,result){
  const {w,h}=p[0];
  const back=inv(result.m),corners=boxCorners(box).map(q=>map(result.m,...q));
  const xs=corners.map(q=>q[0]),ys=corners.map(q=>q[1]);
  const bounds=[Math.max(0,Math.min(...xs)),Math.max(0,Math.min(...ys)),Math.min(w,Math.max(...xs)),Math.min(h,Math.max(...ys))];
  const fresh=keyframe(p,bounds,pt=>{
   const [x,y]=map(back,pt.x,pt.y);
   return x>=box[0]&&y>=box[1]&&x<=box[2]&&y<=box[3]&&agrees(anchor,p[0].a,back,pt.x,pt.y)
  });
  return fresh.pts.length>=24?fresh:null
 }
 class Plane{
  constructor(w=448,h=252){this.w=w;this.h=h;this.pose=I();this.display=I();this.lost=0;this.frame=0;this.smooth=.32;this.perspective=true}
  lock(gray,box=[0,0,this.w,this.h]){
   const p=pyramid(gray,this.w,this.h);this.key=keyframe(p,box);
   this.anchor=this.key;this.box=box;this.base=I();this.pose=I();this.display=I();this.lost=this.frame=0;this.velocity=null;this.recent=this.home=null;
   if(this.key.pts.length<9){this.key=null;return null}
   const pts=this.key.pts.map(p=>[p.x,p.y,p.x,p.y,1]);
   this.recent=this.home={level:p[2],pts,original:{a:new Uint8Array(gray),w:this.w,h:this.h}};
   return {m:I(),pts,total:pts.length,confidence:1,rms:0,zoom:1,angle:0,recovered:false,method:'lock'}
  }
  update(gray){
   if(!this.key)return null;
   this.frame++;
   // Skip both searches during a flat fade to black or signal dropout.
   let i=1;
   while(i<gray.length&&Math.abs(gray[i]-gray[0])<4)i++;
   if(i>=gray.length){this.lost++;this.velocity=null;return null}
   const {w,h}=this,p=pyramid(gray,w,h);
   const evaluate=(key,pred,base)=>{
    const pairs=flow(key,p,pred);
    if(pairs.length<Math.max(7,.23*key.pts.length))return null;
    const f=fit(pairs,w,h,this.perspective);
    if(!f||f.pts.length<Math.max(7,.23*key.pts.length))return null;
    let m=mul(f.m,base);
    const X=map(m,w*.5,h*.5),Y=map(m,w*.5+1,h*.5),Z=map(m,w*.5,h*.5+1);
    const zoom=Math.hypot(Y[0]-X[0],Y[1]-X[1]),angle=Math.atan2(Y[1]-X[1],Y[0]-X[0])*180/Math.PI;
    const ratio=Math.hypot(Z[0]-X[0],Z[1]-X[1])/zoom;
    if(!m.every(Number.isFinite)||!Number.isFinite(zoom)||!Number.isFinite(ratio)||zoom<.35||zoom>3.2||ratio<.62||ratio>1.62||Math.abs(m[6])*w+Math.abs(m[7])*h>.62)return null;
    const last=map(this.pose,w/2,h/2);
    if(!this.lost&&Math.hypot(last[0]-X[0],last[1]-X[1])>w*.26)return null;
    const share=f.pts.length/key.pts.length,quality=f.pts.reduce((t,v)=>t+v[4],0)/f.pts.length;
    const confidence=Math.min(1,Math.sqrt(share)*quality*Math.exp(-.28*f.rms));
    if(confidence<.38)return null;
    return {...f,m,total:key.pts.length,zoom,angle,confidence,share}
   };
   const current=mul(this.pose,inv(this.base));
   const canPredict=this.velocity&&this.lost===0;
   const pred=canPredict?mul(this.velocity,current):current;
   let result=evaluate(this.key,pred,this.base),method=canPredict?'predict':'direct';
   if(canPredict&&(!result||result.confidence<.53)){
    const stable=evaluate(this.key,current,this.base);
    if(stable&&(!result||stable.confidence>result.confidence)){result=stable;method='direct'}
   }
   if(this.key!==this.anchor&&(!result||this.frame%15===0)){
    const original=evaluate(this.anchor,result?.m||this.pose,I());
    if(original&&(!result||original.confidence>=result.confidence*.85)){
     result=original;this.key=this.anchor;this.base=I();method='anchor'
    }
   }
   if(!result){
    // Recovery seeds are measured from two immutable snapshots. Validate against
    // the full-resolution key, never integrate unverified inter-frame motion.
    const step=relocate(this.recent,p,w,h,this.lost>0);
    if(step){
     const found=evaluate(this.key,mul(step,current),this.base);
     if(found&&found.confidence>.46){result=found;method='search'}
    }
    if(!result&&this.recent!==this.home&&this.lost>0){
     const seed=relocate(this.home,p,w,h,true);
     const found=evaluate(this.anchor,seed||I(),I());
     if(found&&found.confidence>.46){result=found;this.key=this.anchor;this.base=I();method='anchor'}
    }
   }
   if(!result){this.lost++;this.velocity=null;return null}
   const recovered=this.lost>0;
   const dist=Math.max(...boxCorners([0,0,w,h]).map(q=>{
    const a=map(this.display,...q),b=map(result.m,...q);return Math.hypot(a[0]-b[0],a[1]-b[1])
   }));
   // Suppress subpixel tremor without dragging the overlay behind a pan.
   const still=1/(1+(dist/.76)**2);
   const alpha=recovered?1:1-Math.min(.98,this.smooth*1.5)*still;
   const step=mul(result.m,inv(this.pose));
   this.velocity=!recovered&&result.confidence>.52&&dist>.48&&dist<w*.128?step:null;
   this.display=this.display.map((v,k)=>v+(result.m[k]-v)*alpha);
   this.lost=0;this.pose=result.m;this.recent={level:p[2],pts:result.pts};
   if(result.share<.56&&result.confidence>.5&&this.frame%6===0){
    const fresh=refresh(p,this.home.original,this.box,result);
    if(fresh){this.key=fresh;this.base=result.m}
   }
   return {...result,m:this.display,method,recovered}
  }
 }
 return {Plane,map,homography,mul,inv,resized,I,fit,boxCorners}
})();
if(typeof module!=='undefined')module.exports=Motion;
