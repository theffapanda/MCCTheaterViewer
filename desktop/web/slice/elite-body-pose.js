import {groundedGait} from './recorded-motion.js';
import {BodyPoseHistory} from './body-pose-history.js';
// Icebox's installed 55-node dervish/Elite graph, sampled on the film clock.
// The film supplies actor position and death time, but no accepted Elite graph
// channel. Clip selection, 30 fps, and phase are reconstruction, not native state.
const SOURCE_FPS=30;
const FILM_FPS=60;
const DEATH_BLEND_TICKS=12;
const MOVE_SEAM_FRAMES=2;
function decodePoseClip(clip,bones) {
 const expected=clip?.frameCount*bones*8;
 if(!clip||clip.frameCount<1||!Number.isSafeInteger(expected))throw Error('Elite source pose unavailable');
 const raw=atob(clip.values),bytes=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 if(bytes.byteLength!==expected*4)throw Error('Elite source pose length mismatch');
 const values=new Float32Array(bytes.buffer);
 for(const value of values)if(!Number.isFinite(value))throw Error('Elite source pose contains invalid values');
 return values;
}
export function prepareEliteBodyPose(model, source) {
 if(source?.schema!=='halo3-elite-poses/v1'||source.sourceMapHash!==model?.sourceMapHash||source.skeleton?.length!==model.bones?.length)
  throw Error('Elite source pose identity mismatch');
 if(source.skeleton.some((node,index)=>node.name!==model.bones[index].name||node.parent!==model.bones[index].parent))
  throw Error('Elite source pose skeleton mismatch');
 const clips={};
 for(const [key,name] of [
  ['idle','combat:rifle:idle'],['moveFront','combat:rifle:move_front'],['moveBack','combat:rifle:move_back'],
  ['moveLeft','combat:rifle:move_left'],['moveRight','combat:rifle:move_right'],
  ['airborne','combat:rifle:airborne'],['airborneArc','combat:rifle:airborne_arc'],
  ['landHard','combat:rifle:land_hard'],['landSoft','combat:rifle:land_soft'],
  ['walkFront','combat:rifle:walk_front'],['walkBack','combat:rifle:walk_back'],
  ['walkLeft','combat:rifle:walk_left'],['walkRight','combat:rifle:walk_right'],
  ['turnLeft','combat:rifle:turn_left'],['turnRight','combat:rifle:turn_right'],
  ['landingDead','combat:landing_dead']]){
  const sourceClip=source.clips?.[key];
  if(sourceClip?.name===name)clips[key]={...sourceClip,values:decodePoseClip(sourceClip,model.bones.length)};
 }
 if(!clips.idle)throw Error('Elite idle source pose unavailable');
 const death=clips.landingDead,deathValues=death?.values.slice((death.frameCount-1)*model.bones.length*8)??null;
 return {clips,values:clips.idle.values,deathValues,
  deathClip:deathValues?{name:death.name,animationIndex:death.animationIndex,frame:death.frameCount-1}:null,
  sourceMapHash:source.sourceMapHash,graphTagId:source.graphTagId,animationIndex:clips.idle.animationIndex,frameCount:clips.idle.frameCount};
}

export function prepareEliteTurretPose(model,source,entry,base){
 if(source?.schema!=='halo3-elite-turret-poses/v1'||!entry||!model)
  throw Error('Elite turret source identity mismatch');
 if(entry.sourceMapHash!==model.sourceMapHash||source.skeleton?.length!==model.bones?.length||
    source.skeleton.some((node,index)=>node.name!==model.bones[index].name||node.parent!==model.bones[index].parent))
  throw Error('Elite turret source skeleton mismatch');
 const clips={...base.clips};
 for(const [key,name] of Object.entries({
  idle:'combat:turret:mp:idle:var1',
  moveFront:'combat:turret:move_front',moveBack:'combat:turret:move_back',
  moveLeft:'combat:turret:move_left',moveRight:'combat:turret:move_right',
  airborneArc:'combat:turret:airborne_arc'
 })){
  const clip=source.clips?.[key],route=entry.clips?.[key];
  if(clip?.name!==name||!route||route.resourceSha256!==clip.resourceSha256||
     route.sourceGraphTagId!==entry.graphTagId||!Number.isInteger(route.animationIndex)||
     !Number.isInteger(route.resourceGroupIndex)||!Number.isInteger(route.resourceGroupMemberIndex))
   throw Error('Elite turret source clip route mismatch: '+key);
  clips[key]={...clip,...route,values:decodePoseClip(clip,model.bones.length)};
 }
 return {...base,clips,values:clips.idle.values,sourceMapHash:entry.sourceMapHash,
  graphTagId:entry.graphTagId,animationIndex:clips.idle.animationIndex,frameCount:clips.idle.frameCount};
}

function clamp(value,min,max){return Math.max(min,Math.min(max,value));}
function clipFrames(clip,frame,loop,seamFrames=1){
 const last=clip.frameCount-1;
 // The decoded forward graph has 20 DxDy frames, with a larger leg rotation
 // from frame 19 to 0 than its normal frame steps. Use a two-frame
 // reconstructed bridge there, while retaining the source's 20-frame cycle.
 const period=last+seamFrames;
 const warped=loop?frame*period/clip.frameCount:frame;
 const bounded=loop?((warped%period)+period)%period:clamp(warped,0,last);
 const seam=loop&&bounded>=last;
 const a=seam?last:Math.floor(bounded),b=seam?0:Math.min(a+1,last);
 return {a,b,t:seam?(bounded-last)/seamFrames:bounded-a,frame:bounded};
}
function component(clip,bone,field,frames){
 const stride=clip.values.length/clip.frameCount,offset=bone*8+field;
 return clip.values[frames.a*stride+offset]*(1-frames.t)+clip.values[frames.b*stride+offset]*frames.t;
}
function rotation(clip,bone,frames,out){
 const stride=clip.values.length/clip.frameCount,a=frames.a*stride+bone*8+3,b=frames.b*stride+bone*8+3;
 const values=clip.values,sign=values[a]*values[b]+values[a+1]*values[b+1]+values[a+2]*values[b+2]+values[a+3]*values[b+3]<0?-1:1;
 for(let i=0;i<4;i++)out[i]=values[a+i]*(1-frames.t)+sign*values[b+i]*frames.t;
 const length=Math.hypot(...out)||1;
 for(let i=0;i<4;i++)out[i]/=length;
}
function sampleBone(clip,bone,frames,out){
 for(let i=0;i<3;i++)out.position[i]=component(clip,bone,i,frames);
 rotation(clip,bone,frames,out.quaternion);
 out.scale=component(clip,bone,7,frames);
}
function blendBone(a,b,weight){
 if(weight<=0)return;
 if(weight>=1){for(let i=0;i<3;i++)a.position[i]=b.position[i];for(let i=0;i<4;i++)a.quaternion[i]=b.quaternion[i];a.scale=b.scale;return;}
 const dot=a.quaternion.reduce((sum,value,i)=>sum+value*b.quaternion[i],0),sign=dot<0?-1:1;
 for(let i=0;i<3;i++)a.position[i]=a.position[i]*(1-weight)+b.position[i]*weight;
 for(let i=0;i<4;i++)a.quaternion[i]=a.quaternion[i]*(1-weight)+sign*b.quaternion[i]*weight;
 const length=Math.hypot(...a.quaternion)||1;
 for(let i=0;i<4;i++)a.quaternion[i]/=length;
 a.scale=a.scale*(1-weight)+b.scale*weight;
}
function writeBone(bone,sample){bone.position.set(...sample.position);bone.quaternion.set(...sample.quaternion);bone.scale.setScalar(sample.scale);}
function validateRig(rig,bundle){
 if(rig.data.sourceMapHash!==bundle?.sourceMapHash||rig.bones.length*8>bundle?.values?.length)throw Error('Elite rig/pose mismatch');
}
function sourceStride(bundle,key){
 const stride=bundle.clips[key]?.sourceStrideMeters;
 return Number.isFinite(stride)&&stride>.1?stride:bundle.clips.moveFront?.sourceStrideMeters??null;
}
// Cycle length in one direction at a ground speed: the walk/run blend when both clips carry gait
// (attachEliteGait), with the Spartan weights (recorded-motion.js groundedGait); else the run clip's.
function directionStride(bundle,direction,speed){
 const walk=bundle.clips['walk'+direction]?.gait,run=bundle.clips['move'+direction]?.gait;
 if(walk&&run&&run.speed>walk.speed)return walk.strideMeters+(run.strideMeters-walk.strideMeters)*clamp((speed-walk.speed)/(run.speed-walk.speed),0,1);
 return sourceStride(bundle,'move'+direction);
}
const gaitKey=label=>label.replace(/_(.)/,(_,c)=>c.toUpperCase());
// Left-foot contact as a fraction of the cycle that clipFrames plays (frames - 1 + seam).
const footPhase=(clip,seamFrames)=>Number.isInteger(clip?.gait?.leftFoot)?clip.gait.leftFoot/(clip.frameCount-1+seamFrames):0;
// Walk/run gait (build-elite-body-actions.cjs): authored strides, speeds and foot events of the installed
// combat and crouch rifle walk/move clips, attached only to clips with the same resource.
export function attachEliteGait(bundle,gait){
 const attach=(clips,source)=>{let count=0;for(const [key,g]of Object.entries(source||{})){const clip=clips?.[key];
  if(!clip||clip.name!==g.name||clip.resourceSha256!==g.resourceSha256||clip.frameCount!==g.frames)continue;clip.gait=g;count++;}return count;};
 const status={combat:attach(bundle.clips,gait?.combat),crouch:attach(bundle.crouchView?.clips,gait?.crouch)};
 delete bundle.travelCache;if(bundle.crouchView)delete bundle.crouchView.travelCache;
 return status;
}
// One gait axis: the run clip, blended from the walk clip below the run speed.
function sampleGait(bone,run,runFrames,walk,walkFrames,runWeight,out,scratch){
 sampleBone(run,bone,runFrames,out);
 if(!walk||runWeight>=1)return;
 sampleBone(walk,bone,walkFrames,scratch);blendBone(scratch,out,runWeight);
 for(let i=0;i<3;i++)out.position[i]=scratch.position[i];for(let i=0;i<4;i++)out.quaternion[i]=scratch.quaternion[i];out.scale=scratch.scale;
}
function validPositionSegment(a,b){
 if(!a||!b||a[7]||b[7])return false;
 const ticks=b[0]-a[0],distance=Math.hypot(b[3]-a[3],b[4]-a[4],b[5]-a[5]);
 return ticks>0&&ticks<=15&&distance<=4&&distance*60/ticks<=60&&Number.isFinite(distance);
}
function beforeOrAt(row,clock,order){return row[0]<clock||row[0]===clock&&row[1]<=order;}
function buildTravel(track,bundle){
 const rows=track.positions,aims=track.aims||[],prefix=new Float64Array(rows.length),steps=new Float64Array(rows.length);
 let aimIndex=-1,valid=0;
 for(let i=1;i<rows.length;i++){
  const a=rows[i-1],b=rows[i];
  while(aimIndex+1<aims.length&&beforeOrAt(aims[aimIndex+1],a[0],a[1]))aimIndex++;
  if(validPositionSegment(a,b)){
   const dx=b[3]-a[3],dy=b[4]-a[4],distance=Math.hypot(dx,dy),aim=aims[aimIndex];
   const aimLength=aim?Math.hypot(aim[3],aim[4]):0;
   const cx=aimLength>0?aim[3]/aimLength:1,cy=aimLength>0?aim[4]/aimLength:0;
   const localX=dx*cx+dy*cy,localY=-dx*cy+dy*cx,total=Math.abs(localX)+Math.abs(localY),speed=distance*FILM_FPS/(b[0]-a[0]);
   const strideX=directionStride(bundle,localX>=0?'Front':'Back',speed);
   const strideY=directionStride(bundle,localY>=0?'Left':'Right',speed);
   const stride=total>0&&strideX&&strideY?(Math.abs(localX)*strideX+Math.abs(localY)*strideY)/total:null;
   if(stride&&distance>0){steps[i]=distance/stride;valid++;}
  }
  prefix[i]=prefix[i-1]+steps[i];
 }
 return {rows,aims,length:rows.length,prefix,steps,valid};
}
// The film does not carry Elite graph phase. Integrating recorded path length
// against the installed graph's DxDy stride gives a seek-stable foot cadence.
// Gaps, quantized coordinate saturation, and teleports contribute no cycles.
export function recordedEliteGaitCycles(track,bundle,clock,order=Infinity){
 if(!track||!Array.isArray(track.positions)||track.positions.length<2||!Number.isFinite(clock))return null;
 const cache=bundle.travelCache??=new WeakMap();
 let travel=cache.get(track);
 if(!travel||travel.rows!==track.positions||travel.aims!==(track.aims||travel.aims)||travel.length!==track.positions.length){
  travel=buildTravel(track,bundle);cache.set(track,travel);
 }
 if(!travel.valid)return null;
 const rows=travel.rows;let lo=0,hi=rows.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(beforeOrAt(rows[mid],clock,order))lo=mid+1;else hi=mid;}
 const i=lo-1;if(i<0)return 0;
 let cycles=travel.prefix[i];
 const next=rows[i+1];
 if(order===Infinity&&next&&validPositionSegment(rows[i],next)&&clock>rows[i][0]&&clock<next[0])
  cycles+=travel.steps[i+1]*(clock-rows[i][0])/(next[0]-rows[i][0]);
 return cycles;
}
// localVelocity is in the actor's aim-oriented coordinates, in map metres/s.
// Native graph phase is absent. The selected source gait is reconstructed from
// replicated velocity; source root XY must not be added to film position.
// Crouch-mode clips (build-elite-crouch-poses.cjs) from the same installed Elite graph.
export function prepareEliteCrouchPose(model,base,source){
 if(source?.schema!=='halo3-elite-crouch-poses/v1'||!base?.clips)throw Error('Elite crouch pose source required');
 if(source.sourceMapHash!==base.sourceMapHash&&source.mapAudit?.[base.sourceMapHash]!=='same')throw Error('Elite crouch poses not verified for this map');
 if(source.skeleton?.length!==model.bones?.length||source.skeleton.some((n,i)=>n.name!==model.bones[i].name||n.parent!==model.bones[i].parent))throw Error('Elite crouch skeleton mismatch');
 const crouch={};
 for(const [key,clip]of Object.entries(source.clips))crouch[key]={...clip,values:decodePoseClip(clip,model.bones.length)};
 for(const key of ['crouchIdle','crouchMoveFront','crouchMoveBack','crouchMoveLeft','crouchMoveRight','crouchAirborneArc'])if(!crouch[key])throw Error('Elite crouch clip missing: '+key);
 // Stance view of the bundle: the same keys the living pose uses, crouch clips substituted.
 const view={...base,clips:{...base.clips,idle:crouch.crouchIdle,moveFront:crouch.crouchMoveFront,moveBack:crouch.crouchMoveBack,
  moveLeft:crouch.crouchMoveLeft,moveRight:crouch.crouchMoveRight,airborneArc:crouch.crouchAirborneArc,
  walkFront:crouch.crouchWalkFront,walkBack:crouch.crouchWalkBack,walkLeft:crouch.crouchWalkLeft,walkRight:crouch.crouchWalkRight,
  turnLeft:crouch.crouchTurnLeft,turnRight:crouch.crouchTurnRight}};
 delete view.crouchView;delete view.travelCache;
 return {...base,crouchView:view,crouchClips:crouch};
}
// Unit state-change transition (H3EK 140AACA70: 8/30 s on mode change), linear from the pose
// captured at the change tick, one tick in (same consumer as animations.js / the death ping).
const STATE_CHANGE_SECONDS=Math.fround(8/30);
const stanceHistories=new WeakMap();
export function applyEliteAnimatedPose(rig,bundle,options={}){
 if(options.historicalInputs&&options.deathClock==null){
  let entry=stanceHistories.get(rig);
  if(!entry||entry.bundle!==bundle||entry.token!==options.historyToken||entry.track!==options.track){
   entry={bundle,token:options.historyToken,track:options.track,options};
   entry.history=new BodyPoseHistory({
    stateAt:t=>{const input=entry.options.historicalInputs(t);return input?{...input.stance,input}:null;},
    evaluate:(t,s)=>{const result=applyEliteBasePose(rig,s.mode==='crouch'?bundle.crouchView:bundle,s.input),action=entry.options.applyAction?.(s.input.action,s.mode==='crouch'?'crouch':'combat');return {...result,action,values:rig.bones.map(b=>({position:b.position.toArray(),quaternion:b.quaternion.toArray(),scale:b.scale.x}))};},
    copy:p=>({...p,values:p.values.map(b=>({position:[...b.position],quaternion:[...b.quaternion],scale:b.scale}))}),
    blend:(a,b,w)=>{for(let i=0;i<a.values.length;i++)blendBone(a.values[i],b.values[i],w);return {...b,values:a.values};}
   });stanceHistories.set(rig,entry);
  }
  entry.options=options;const posed=entry.history.at(options.clock);
  if(!posed)throw Error('Historical Elite body inputs unavailable');
  for(let i=0;i<rig.bones.length;i++)writeBone(rig.bones[i],posed.values[i]);
  const {values,...status}=posed;return {...status,historicalComposition:true};
 }
 const stance=options.stance;
 if(!stance)return applyEliteBasePose(rig,bundle,options);
 if(!['combat','crouch'].includes(stance.mode)||!Number.isFinite(stance.rate))throw Error('Elite body stance required');
 if((stance.mode==='crouch'||stance.fromMode==='crouch')&&!bundle.crouchView)throw Error('Elite crouch poses not prepared');
 const pick=mode=>mode==='crouch'?bundle.crouchView:bundle;
 const weight=stance.fromMode&&stance.fromMode!==stance.mode&&Number.isFinite(stance.changeClock)&&options.deathClock==null
  ?Math.min(1,Math.max(0,Math.fround((options.clock-stance.changeClock+1)/stance.rate)/STATE_CHANGE_SECONDS)):1;
 if(weight>=1)return {...applyEliteBasePose(rig,pick(stance.mode),options),stance:stance.mode};
 // No history means no trustworthy outgoing pose. Do not reuse current inputs
 // at an old timestamp and label the result a captured native transition.
 return {...applyEliteBasePose(rig,pick(stance.mode),options),stance:stance.mode,stanceBlend:null};
}
function applyEliteBasePose(rig,bundle,{clock,lifeStart=0,localVelocity=[0,0,0],deathClock=null,airborne=null,track=null,order=Infinity}={},capture=null,from=null,fromWeight=1){
 validateRig(rig,bundle);
 if(!Number.isFinite(clock)||!Number.isFinite(lifeStart))throw Error('Elite film clock required');
 const bones=rig.bones.length,idle=bundle.clips.idle;
 const death=deathClock!==null&&Number.isFinite(deathClock)&&clock>=deathClock?bundle.clips.landingDead:null;
 if(airborne&&(airborne.provenance!=='playback-derived-airborne'||!Number.isFinite(airborne.phase)))
  throw Error('Playback-derived Elite airborne phase required');
 // Freeze the inferred living pose at the death boundary. Otherwise the
 // idle/gait base keeps advancing underneath the death crossfade.
 const baseClock=death?deathClock:clock,baseFrame=(baseClock-lifeStart)*SOURCE_FPS/FILM_FPS;
 const idleFrames=clipFrames(idle,baseFrame,true);
 const travelCycles=track?recordedEliteGaitCycles(track,bundle,baseClock,order):null;
 const runFrameCount=bundle.clips.moveFront?.frameCount??20;
 const gaitFrame=travelCycles===null?baseFrame:travelCycles*runFrameCount;
 const x=Array.isArray(localVelocity)?localVelocity[0]:localVelocity?.x;
 const y=Array.isArray(localVelocity)?localVelocity[1]:localVelocity?.y;
 const forward=Number.isFinite(x)?x:0,side=Number.isFinite(y)?y:0;
 const total=Math.abs(forward)+Math.abs(side),speed=Math.hypot(forward,side);
 const moveX=bundle.clips[forward>=0?'moveFront':'moveBack'];
 const moveY=bundle.clips[side>=0?'moveLeft':'moveRight'];
 // Walk/run blend with the Spartan weights when the walk and move clips carry gait.
 const gait=groundedGait([forward,side],label=>{const g=bundle.clips[gaitKey(label)]?.gait;return g?{speed:g.speed}:null;});
 const walkX=gait?bundle.clips[forward>=0?'walkFront':'walkBack']:null,walkY=gait?bundle.clips[side>=0?'walkLeft':'walkRight']:null;
 const moveWeight=gait?gait.weight:moveX||moveY?clamp(speed/.9,0,1):0;
 const xWeight=total?Math.abs(forward)/total:0;
 const xFrames=moveWeight>0&&Math.abs(forward)>1e-6&&moveX?clipFrames(moveX,gaitFrame,true,MOVE_SEAM_FRAMES):null;
 const yFrames=moveWeight>0&&Math.abs(side)>1e-6&&moveY?clipFrames(moveY,gaitFrame,true,MOVE_SEAM_FRAMES):null;
 // The walk cycle follows the run cycle, aligned at the left-foot contact.
 const walkFrames=(walk,run)=>clipFrames(walk,(gaitFrame/runFrameCount+footPhase(walk,1)-footPhase(run,MOVE_SEAM_FRAMES))*walk.frameCount,true);
 const wxFrames=xFrames&&walkX?walkFrames(walkX,moveX):null,wyFrames=yFrames&&walkY?walkFrames(walkY,moveY):null;
 const runX=gait?.a.runWeight??1,runY=gait?.b.runWeight??1;
 const flight=airborne&&bundle.clips.airborneArc;
 const flightFrames=flight?clipFrames(flight,clamp(airborne.phase,0,1)*(flight.frameCount-1),false):null;
 let secondary=null,secondaryFrames=null,weight=0,status=moveWeight>0?(gait?'source-elite-walk-run-gait-reconstructed-phase':'source-elite-directional-gait-reconstructed-phase'):'source-elite-idle-reconstructed-phase';
 if(death){
  const age=clock-deathClock;
  secondary=death;
  secondaryFrames=clipFrames(death,Math.max(0,age-DEATH_BLEND_TICKS)*SOURCE_FPS/FILM_FPS,false);
  const t=clamp(age/DEATH_BLEND_TICKS,0,1);
  weight=t*t*(3-2*t);
  status='source-elite-landing-dead-reconstructed-phase';
 }else if(flight){
  secondary=flight;
  secondaryFrames=flightFrames;
  weight=1;
  status='source-elite-airborne-arc-derived-phase';
 }
 const base={position:[0,0,0],quaternion:[0,0,0,1],scale:1};
 const active={position:[0,0,0],quaternion:[0,0,0,1],scale:1};
 const cross={position:[0,0,0],quaternion:[0,0,0,1],scale:1};
 const scratch={position:[0,0,0],quaternion:[0,0,0,1],scale:1};
 for(let i=0;i<bones;i++){
  sampleBone(idle,i,idleFrames,base);
  if(!flight){
   if(xFrames&&yFrames){
    sampleGait(i,moveX,xFrames,walkX,wxFrames,runX,active,scratch);
    sampleGait(i,moveY,yFrames,walkY,wyFrames,runY,cross,scratch);
    blendBone(active,cross,1-xWeight);
   }else if(xFrames)sampleGait(i,moveX,xFrames,walkX,wxFrames,runX,active,scratch);
   else if(yFrames)sampleGait(i,moveY,yFrames,walkY,wyFrames,runY,active,scratch);
   if((xFrames||yFrames)&&rig.data.bones[i]?.parent<0){active.position[0]=base.position[0];active.position[1]=base.position[1];}
   if(xFrames||yFrames)blendBone(base,active,moveWeight);
  }
  // A death while descending must start from the same airborne pose shown at
  // the death boundary. The recorded death clock owns the fade into the
  // authored landing-dead clip; changing base to gait here causes a snap.
  if(death&&flight){
   sampleBone(flight,i,flightFrames,active);
   if(rig.data.bones[i]?.parent<0){active.position[0]=base.position[0];active.position[1]=base.position[1];}
   blendBone(base,active,1);
  }
  if(secondary){
   sampleBone(secondary,i,secondaryFrames,active);
   if(rig.data.bones[i]?.parent<0){active.position[0]=base.position[0];active.position[1]=base.position[1];}
   blendBone(base,active,weight);
  }
  if(capture){capture[i]={position:[...base.position],quaternion:[...base.quaternion],scale:base.scale};continue;}
  if(from){const target={position:[...base.position],quaternion:[...base.quaternion],scale:base.scale};const out={position:[...from[i].position],quaternion:[...from[i].quaternion],scale:from[i].scale};blendBone(out,target,fromWeight);writeBone(rig.bones[i],out);continue;}
  writeBone(rig.bones[i],base);
 }
 const axisClip=(run,walk,runWeight)=>walk&&runWeight<.5?walk.name:run.name;
 const nameX=xFrames?axisClip(moveX,walkX,runX):null,nameY=yFrames?axisClip(moveY,walkY,runY):null;
 const gaitClip=nameX&&nameY?`${nameX}+${nameY}`:nameX??nameY??idle.name;
 const phaseSource=death?'recorded-death-clock/30fps-assumption':secondary===bundle.clips.airborneArc
  ?'playback-derived-airborne-arc':travelCycles===null?'film-clock/30fps-assumption':gait?'recorded-travel/authored-walk-run-strides':'recorded-travel/authored-DxDy-strides';
 return {status,clip:secondary?.name??gaitClip,frame:secondaryFrames?.frame??xFrames?.frame??yFrames?.frame??idleFrames.frame,
  blend:secondary?weight:moveWeight,phaseSource,
  provenance:'installed-map-elite-graph/film-clock-reconstruction'};
}

export function applyEliteReferencePose(rig,bundle,phase='idle') {
 validateRig(rig,bundle);
 const values=phase==='death'?bundle?.deathValues:bundle?.values;
 if(!values)throw Error('Elite reference pose unavailable');
 for(let i=0;i<rig.bones.length;i++){
  const offset=i*8,bone=rig.bones[i];
  bone.position.set(values[offset],values[offset+1],values[offset+2]);
  bone.quaternion.set(values[offset+3],values[offset+4],values[offset+5],values[offset+6]);
  bone.scale.setScalar(values[offset+7]);
 }
}
