(function(root){
// Arithmetic recovered from DLL RVAs 0xa35f8 and 0x1f7a40.
function scalar(q,lo,hi,n,midpoint=false){
 let limit=2**n-1;if(midpoint)limit-=limit%2;
 if(q===0)return lo;if(q>=limit)return hi;
 return Math.fround(Math.fround(Math.fround((limit-q)*lo)+Math.fround(q*hi))/limit);
}
function point(q,bounds){return q.map((x,i)=>scalar(x,...bounds[i],16));}
function direction(packed){
 const a=scalar((packed>>>3)&255,-1,1,8,true),b=scalar((packed>>>11)&255,-1,1,8,true);
 const cube=[[1,a,b],[a,1,b],[a,b,1],[-1,a,b],[a,-1,b],[a,b,-1]][packed&7]||[0,0,1];
 // Equivalent mathematical normalization, not a claim of bit-identical native sqrt.
 const length=Math.hypot(...cube);return cube.map(v=>v/length);
}
function vector(encoded,n,minimum,maximum){
 if(encoded.zero)return {xyz:[0,0,0],magnitude:0};
 const q=encoded.magnitude,limit=2**n-1;
 // 0x110818 calls imported logf (IAT 0x6fa8b8) and expf (0x6fa8b0).
 const magnitude=q===0?minimum:q>=limit?maximum:Math.fround(Math.exp(scalar(q,Math.fround(Math.log(minimum)),Math.fround(Math.log(maximum)),n)));
 return {xyz:direction(encoded.direction).map(v=>Math.fround(v*magnitude)),magnitude};
}
function orientation(encoded){
 const up=encoded.defaultUp?[0,0,1]:direction(encoded.upPacked);
 const angle=scalar(encoded.angle,-Math.fround(Math.PI),Math.fround(Math.PI),8,true);
 // 0x10feac chooses a perpendicular basis using the smaller absolute X/Y component.
 let basis=Math.abs(up[1])>Math.abs(up[0])?[0,up[2],-up[1]]:[up[2],0,-up[0]];
 const normalize=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 basis=normalize(basis);
 const c=Math.abs(angle)===Math.fround(Math.PI)?-1:Math.cos(angle),s=Math.abs(angle)===Math.fround(Math.PI)?0:Math.sin(angle);
 const rotated=cross(up,basis),dot=up.reduce((v,x,i)=>v+x*basis[i],0);
 const forward=normalize(basis.map((v,i)=>v*c+rotated[i]*s+up[i]*dot*(1-c)));
 return {up,forward,left:normalize(cross(up,forward)),angleRadians:angle};
}
// Formula-compatible numeric helpers. Transcendentals/normalization are not promised
// bit-identical to the installed CRT's float implementations.
const api={scalar,point,direction,vector,orientation};root.HaloQuantization=api;if(typeof module!=="undefined"&&module.exports)module.exports=api;

})(globalThis);
