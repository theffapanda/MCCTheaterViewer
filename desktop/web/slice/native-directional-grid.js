// Installed240A60 ->23FF04. This is a resolved blend-screen request, not an
// actor pitch/velocity producer. Counts and axis signs follow native field use.
const f=Math.fround,epsilon=f(.0001);
export function nativeDirectionalGridRequest(screen,x,y){
 if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('Finite native screen inputs required');
 const angle=k=>{const v=screen[k]?.radians;if(!Number.isFinite(v)||v<0)throw Error('Native screen angle required: '+k);return f(v);};
 const count=k=>{const v=screen[k];if(!Number.isInteger(v)||v<0||v>32767)throw Error('Native screen count required: '+k);return v;};
 const right=count('RightFrameCount'),left=count('LeftFrameCount'),down=count('DownPitchFrameCount'),up=count('UpPitchFrameCount'),width=right+left+1;
 x=f(x);y=f(y);const yaw=angle(x<0?'RightYawPerFrame':'LeftYawPerFrame'),pitch=angle(y<0?'DownPitchPerFrame':'UpPitchPerFrame');
 const u=f(Math.max(-right,Math.min(left,yaw<epsilon?0:f(x/yaw)))+right),v=f(Math.max(-down,Math.min(up,pitch<epsilon?0:f(y/pitch)))+down);
 const lower=Math.max(0,Math.min(down+up,Math.floor(v))),upper=Math.max(0,Math.min(down+up,Math.ceil(v))),fraction=f(v-lower);
 let firstFrame=f(f(width*lower)+u),secondFrame=f(f(width*upper)+u),secondWeight=fraction,secondEnabled=true;
 if(fraction<=epsilon){secondFrame=0;secondWeight=0;secondEnabled=false;}
 else if(f(upper-v)<=epsilon){firstFrame=secondFrame;secondFrame=0;secondWeight=0;secondEnabled=false;}
 return {firstFrame,secondFrame,secondWeight,secondEnabled,width,frameCount:width*(down+up+1)};
}
