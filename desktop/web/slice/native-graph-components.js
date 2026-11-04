const f=Math.fround,valid=c=>!!c.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
//22F9D0. Descriptor96_72B0 kind0 has eight12-byte interpolators, three
//34-byte temporal channels, five34-byte directional channels and one5C-byte
//facial channel. The callback order is part of the simulation state machine.
export function updateNativeGraphComponents(manager,runtime){
 if(!Number.isInteger(manager.kind))throw Error('Native manager kind required');
 if((manager.kind>>>0)>2)return false;
 if(manager.kind!==0)throw Error('Native manager descriptor registration required');
 const {interpolators,overlays,directional,facial}=manager;
 for(const [rows,n] of [[interpolators,8],[overlays,3],[directional,5],[facial,1]])if(!Array.isArray(rows)||rows.length!==n)throw Error('Native manager component layout required');
 let active=false;
 for(const interpolator of interpolators){
  if(!Number.isInteger(interpolator.type))throw Error('Native interpolator state required');
  //26DEA4 exits immediately for type byte+9 zero.
  if(interpolator.type!==0)active=!!runtime.updateInterpolator(interpolator)||active;
 }
 for(const channel of overlays)if(valid(channel))active=!!runtime.advanceChannel(channel)||active;
 for(const channel of directional)if(valid(channel)){
  if(!Array.isArray(channel.current)||!Array.isArray(channel.target)||channel.current.length!==2||channel.target.length!==2||![...channel.current,...channel.target].every(Number.isFinite))throw Error('Native directional channel state required');
  for(let i=0;i<2;i++){
   const delta=f(f(channel.target[i])-f(channel.current[i]));
   if(Math.abs(delta)<f(.0001))channel.current[i]=f(channel.target[i]);
   else{channel.current[i]=f(f(delta*f(.333))+f(channel.current[i]));active=true;}
  }
 }
 //26E6B0 has side effects (including TLS random), but22F9D0 does not OR
 //its return value into active. It must execute even when all others stop.
 for(const channel of facial)if(valid(channel))runtime.updateFacial(channel);
 return active;
}
