// Installed26D668 timer curve;22ED18 applies A0CD8 + A090C to original/current
// orientations. Inputs must be captured/resolved manager state, never film time.
const f=Math.fround;
export function nativeTransitionFraction(elapsed,total,curve){
 if(!Number.isFinite(elapsed)||!Number.isFinite(total)||!Number.isInteger(curve)||curve<0||curve>65535)throw Error('Explicit native transition timer and curve required');
 elapsed=f(elapsed);total=f(total);if(total===0)return 0;let t=total>f(.0001)?f(elapsed/total):0;
 if(curve===1){const square=f(t*t),twice=f(square+square);t=f(f(square*3)-f(twice*t));}
 else if(curve===2){const cube=f(f(t*t)*t),fourth=f(cube*t);t=f(f(f(f(fourth*6)*t)-f(f(cube*15)*t))+f(cube*10));}
 else if(curve===3){const d=f(t-1);t=f(1-f(d*d));}
 else if(curve===4){const d=f(1-t);t=f(1-f(f(d*d)*d));}
 return f(Math.max(0,Math.min(1,t)));
}
export function nativeTransitionQuaternionMix(out,a,b,weight){
 if(!Number.isFinite(weight)||weight<0||weight>1)throw Error('Resolved transition weight required');
 const aa=[a.x,a.y,a.z,a.w].map(f),bb=[b.x,b.y,b.z,b.w].map(f);if(![...aa,...bb].every(Number.isFinite))throw Error('Finite native transition quaternions required');
 let dot=f(f(bb[0]*aa[0])+f(bb[1]*aa[1]));dot=f(dot+f(bb[2]*aa[2]));dot=f(dot+f(bb[3]*aa[3]));const w=f(weight),old=f(1-w),incoming=dot<0?-w:w,q=aa.map((v,i)=>f(f(v*old)+f(bb[i]*incoming)));
 let norm=f(f(q[0]*q[0])+f(q[1]*q[1]));norm=f(norm+f(q[2]*q[2]));norm=f(norm+f(q[3]*q[3]));if(!(norm>0))return out.set(0,0,0,1);const inverse=f(1/f(Math.sqrt(norm)));return out.set(...q.map(v=>f(v*inverse)));
}
