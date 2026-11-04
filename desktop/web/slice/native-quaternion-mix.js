// Installed241008: hemisphere-correct linear mix then scalar float sqrt/normalize.
// This is the replacement component stage, not complete channel accumulation.
const f=Math.fround;
export function nativeQuaternionMix(out,a,b,weight){
 if(!Number.isFinite(weight)||weight<0||weight>1)throw Error('Resolved native quaternion weight required');
 const aa=[a.x,a.y,a.z,a.w].map(f),bb=[b.x,b.y,b.z,b.w].map(f);if(![...aa,...bb].every(Number.isFinite))throw Error('Finite native quaternions required');
 let dot=f(f(bb[1]*aa[1])+f(bb[0]*aa[0]));dot=f(dot+f(bb[2]*aa[2]));dot=f(dot+f(bb[3]*aa[3]));
 const w=f(weight),q=aa.map((n,i)=>dot<0?f(n-f(f(bb[i]+n)*w)):f(f(f(bb[i]-n)*w)+n));
 let norm=f(f(q[1]*q[1])+f(q[0]*q[0]));norm=f(norm+f(q[2]*q[2]));norm=f(norm+f(q[3]*q[3]));
 if(!(norm>0))throw Error('Degenerate native quaternion mix');const inverse=f(f(1)/f(Math.sqrt(norm)));
 return out.set(...q.map(n=>f(n*inverse)));
}
// Installed241E88 weights the delta toward signed identity, then multiplies;
// it does not normalize here. Final transform conversion remains a separate stage.
export function nativeOverlayQuaternion(out,a,b,weight){
 if(!Number.isFinite(weight)||weight<0||weight>1)throw Error('Resolved native overlay weight required');
 const [x,y,z,w]=[a.x,a.y,a.z,a.w].map(f),t=f(weight),bx=f(f(b.x)*t),by=f(f(b.y)*t),bz=f(f(b.z)*t),sign=b.w<0||Object.is(b.w,-0)?-1:1,bw=f(f(f(f(b.w)-sign)*t)+sign);
 if(![x,y,z,w,bx,by,bz,bw].every(Number.isFinite))throw Error('Finite native overlay quaternions required');
 return out.set(f(f(f(f(x*bw)+f(bx*w))+f(y*bz))-f(z*by)),f(f(f(f(w*by)+f(y*bw))+f(bx*z))-f(x*bz)),f(f(f(f(z*bw)+f(bz*w))+f(x*by))-f(bx*y)),f(f(f(f(w*bw)-f(bx*x))-f(y*by))-f(z*bz)));
}
