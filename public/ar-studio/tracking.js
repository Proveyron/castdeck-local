'use strict';
// Zero-mean normalized cross-correlation on a fixed point template in the uncomposited image.
class PointTracker {
 constructor(w=320,h=180){this.w=w;this.h=h;this.r=10;this.model=null;this.lost=0}
 gray(bytes){
  const a=new Uint8Array(this.w*this.h);
  for(let i=0;i<a.length;i++)a[i]=(bytes[i*4]*77+bytes[i*4+1]*150+bytes[i*4+2]*29)>>8;
  return a
 }
 lock(a,x,y){
  let r=this.r,m=[],v=0;
  x=Math.max(r,Math.min(this.w-r-1,Math.round(x)));y=Math.max(r,Math.min(this.h-r-1,Math.round(y)));
  for(let j=-r;j<=r;j+=2)for(let i=-r;i<=r;i+=2){let val=a[(y+j)*this.w+x+i];v+=val;m.push(val)}
  m=m.map(z=>z-v/m.length);let norm=Math.sqrt(m.reduce((s,z)=>s+z*z,0));
  if(norm<Math.sqrt(m.length)*7){this.model=null;return false}
  this.model=Float32Array.from(m,z=>z/norm);this.x=x;this.y=y;this.ox=x;this.oy=y;this.lost=0;this.score=1;return true
 }
 match(a){
  if(!this.model)return null;
  const W=this.w,r=this.r,m=this.model,range=this.lost?25:13;
  let best=-2,bx=this.x,by=this.y;
  for(let y=Math.max(r,this.y-range);y<=Math.min(this.h-r-1,this.y+range);y++){
   for(let x=Math.max(r,this.x-range);x<=Math.min(W-r-1,this.x+range);x++){
    let sum=0,sq=0,dot=0,q=0;
    for(let j=-r;j<=r;j+=2){let offset=(y+j)*W+x;for(let i=-r;i<=r;i+=2){let u=a[offset+i];sum+=u;sq+=u*u;dot+=u*m[q++]}}
    let variance=sq-sum*sum/m.length;if(variance<16*m.length)continue;
    let score=dot/Math.sqrt(variance)-.0006*(Math.abs(x-this.x)+Math.abs(y-this.y));
    if(score>best){best=score;bx=x;by=y}
   }
  }
  this.score=best;
  if(best<(this.lost?.78:.64)){this.lost++;return null}
  this.lost=0;this.x=bx;this.y=by;return {dx:bx-this.ox,dy:by-this.oy}
 }
}
if(typeof module!=='undefined')module.exports=PointTracker;
