/* Original MCC MOPP ray candidate walk, native3f10e0/44a250.
 * Explicit original map code/offset inputs. No nearest-instance substitute.
 * An optional terminal callback supplies the collision collector fraction.
 * Scene dispatch remains responsible for native candidate deduplication. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Halo3MoppRay=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b)),div=(a,b)=>f(f(a)/f(b));
 const mix=(a,b,t)=>a.map((v,i)=>add(mul(sub(1,t),v),mul(t,b[i])));
 function enumerate(mopp,start,end,{visit=null,maxFraction=1}={}){
  const data=mopp.Data,offset=mopp.Info.Offset,scale=mul(offset.W,1/65536),inverse=div(1,offset.W),result=[];
  const o=[offset.I,offset.J,offset.K],normalize=p=>p.map((v,i)=>mul(sub(v,o[i]),scale));
  let steps=0,fraction=f(maxFraction);
  if(!Number.isFinite(fraction)||fraction<0||fraction>1)throw new RangeError('Native MOPP collector fraction required');
  const worldStart=start.map(f),worldEnd=end.map(f);
  function shortenedEnd(state){return mix(worldStart,worldEnd,fraction).map((v,i)=>sub(mul(sub(v,o[i]),state.scale),state.offset[i]));}
  function byte(p){if(!Number.isInteger(p)||p<0||p>=data.length)throw new RangeError('MOPP bytecode address out of range');return data[p];}
  function be(p,n){let v=0;for(let i=0;i<n;i++)v=v*256+byte(p+i);return v>>>0;}
  function walk(pc,state,a,b,chunk=0,depth=0){
   if(depth>256)throw new RangeError('MOPP recursion limit');
   state={...state,offset:state.offset.slice()};
   for(;;){
    if(++steps>1000000)throw new RangeError('MOPP instruction limit');
    const op=byte(pc);
    if(op===0)return;
    if(op>=1&&op<=4){
     const shift=[byte(pc+1),byte(pc+2),byte(pc+3)],factor=1<<op;
     a=a.map((v,i)=>mul(sub(v,shift[i]),factor));b=b.map((v,i)=>mul(sub(v,shift[i]),factor));
     state.offset=state.offset.map((v,i)=>mul(add(v,shift[i]),factor));state.scale=mul(state.scale,factor);pc+=4;continue;
    }
    if(op>=5&&op<=7){const n=op-4;pc+=1+n+be(pc+1,n);continue;}
    if(op===9||op===10){const n=op-8;state.terminal=(state.terminal+be(pc+1,n))>>>0;pc+=n+1;continue;}
    if(op===11){state.terminal=be(pc+1,4);pc+=5;continue;}
    if(op===12){chunk=be(pc+1,2);pc=chunk*512;continue;}
    if(op===13){pc+=5;continue;}
    if(op>=0x30&&op<=0x53){
     const key=op<0x50?op-0x30:be(pc+1,op-0x4f);
     const terminal=((state.terminal+key)|(chunk<<8))>>>0;
     result.push(terminal);
     if(visit){const next=visit(terminal,fraction);if(next!==undefined){const value=f(next);if(!Number.isFinite(value)||value<0||value>fraction)throw new RangeError('Native MOPP collector fraction must not increase');fraction=value;}}
     return;
    }
    // Native property commands do not change the terminal key's chunk field.
    // Nonzero property slots alias native ray scratch storage and need their
    // full shape-consumer contract; fail explicitly until that route is bound.
    if(op>=0x60&&op<=0x6b)throw new Error('MOPP property commands require native shape-consumer state');
    if(op>=0x26&&op<=0x2b){
     const wide=op>=0x29,axis=op-(wide?0x29:0x26);
     let lo,hi;
     if(wide){lo=sub(mul(mul(be(pc+1,3),inverse),state.scale),state.offset[axis]);hi=sub(mul(mul(be(pc+4,3),inverse),state.scale),state.offset[axis]);pc+=7;}
     else{lo=byte(pc+1);hi=byte(pc+2);pc+=3;}
     const x=a[axis],y=b[axis],increasing=y>x;
     if(increasing?(lo>y||x>hi):(lo>x||y>hi))return;
     const oldA=a,oldB=b,dx=sub(x,hi),dy=sub(y,hi);
     if(mul(dy,dx)<0){const p=mix(oldA,oldB,div(dx,sub(dx,dy)));if(increasing)b=p;else a=p;}
     const lx=sub(x,lo),ly=sub(y,lo);
     if(mul(ly,lx)<0){const p=mix(oldA,oldB,div(lx,sub(lx,ly)));if(increasing)a=p;else b=p;}
     continue;
    }
    if((op>=0x10&&op<=0x1c)||(op>=0x20&&op<=0x25)){
     let x,y,lo,hi,left=0,right,axis=999;
     if(op>=0x20&&op<=0x22){axis=op-0x20;x=a[axis];y=b[axis];hi=byte(pc+1);lo=add(hi,1);right=byte(pc+2);pc+=3;}
     else if(op>=0x23){axis=op-0x23;x=a[axis];y=b[axis];lo=byte(pc+1);hi=byte(pc+2);left=be(pc+3,2);right=be(pc+5,2);pc+=7;}
     else{
      lo=byte(pc+1);hi=byte(pc+2);right=byte(pc+3);pc+=4;
      if(op<=0x12){axis=op-0x10;x=a[axis];y=b[axis];}
      else{
       const project=p=>{
        switch(op){
         case 0x13:return add(p[2],p[1]);case 0x14:return sub(p[1],p[2]);
         case 0x15:return add(p[2],p[0]);case 0x16:return sub(p[0],p[2]);
         case 0x17:return add(p[1],p[0]);case 0x18:return sub(p[0],p[1]);
         case 0x19:return add(add(p[1],p[0]),p[2]);case 0x1a:return sub(add(p[1],p[0]),p[2]);
         case 0x1b:return add(sub(p[0],p[1]),p[2]);case 0x1c:return sub(sub(p[0],p[1]),p[2]);
        }
       };
       x=project(a);y=project(b);
       const bias=[0x14,0x16,0x18].includes(op)?255:op===0x1a||op===0x1b?255:op===0x1c?510:0;
       const factor=op>=0x19?3:2;lo=lo*factor-bias;hi=hi*factor-bias;
      }
     }
     if(hi>y&&hi>x){pc+=left;continue;}
     if(x>lo&&y>lo){pc+=right;continue;}
     const lx=sub(x,lo),ly=sub(y,lo),hx=sub(x,hi),hy=sub(y,hi);
     if(ly>lx){
      const nearEnd=mul(ly,lx)<0?mix(a,b,div(lx,sub(lx,ly))):b.slice();
      walk(pc+left,state,a.slice(),nearEnd,chunk,depth+1);
      if(mul(hy,hx)<0)a=mix(a,b,div(hx,sub(hx,hy)));
      if(fraction<1){b=shortenedEnd(state);if(axis<3&&hi>b[axis])return;}
      pc+=right;
     }else{
      const nearEnd=mul(hy,hx)<0?mix(a,b,div(hx,sub(hx,hy))):b.slice();
      walk(pc+right,state,a.slice(),nearEnd,chunk,depth+1);
      if(mul(ly,lx)<0)a=mix(a,b,div(lx,sub(lx,ly)));
      if(fraction<1){b=shortenedEnd(state);if(axis<3&&b[axis]>lo)return;}
      pc+=left;
     }
     continue;
    }
    throw new Error('Unsupported native MOPP opcode 0x'+op.toString(16));
   }
  }
  walk(0,{offset:[0,0,0],scale,terminal:0},normalize(start),normalize(end));return result;
 }
 return Object.freeze({enumerate});
});
