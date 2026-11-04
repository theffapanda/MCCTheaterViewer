const invalid=n=>n===-1||n===0xffffffff,f=Math.fround;
const unitType=t=>!!((1<<(t&31))&0x1003);
//34B614 object animation callback. Native dispatch sites are retained so the
// presentation/audio consumers receive the actual routed event and audience.
export function dispatchNativeObjectAnimationEvent(event,object,runtime){
 if(!Number.isInteger(event.type)||!Number.isInteger(object.datum)||!Number.isInteger(object.headerType))throw Error('Native object animation callback context required');
 const tag=event.reference?.index??event.reference?.Index??-1;
 if(event.type===1&&!invalid(tag)){
  if(!Number.isInteger(object.objectType)||!Number.isInteger(event.referenceFlags))throw Error('Native sound callback context required');
  const view=unitType(object.objectType)?runtime.localView(object.datum):-1;
  if(!(event.referenceFlags&1)&&!invalid(view))return;
  const marker=event.marker;
  if(!Number.isInteger(marker))throw Error('Native sound marker required');
  let resolved=null;
  if(!invalid(marker)&&marker!==0x94)resolved=runtime.resolveMarker(object.datum,marker);
  runtime.sound({site:'157734',objectDatum:object.datum,soundTag:tag,node:resolved?.node??0,position:resolved?.position??[0,0,0],direction:resolved?.direction??[1,0,0],scale:1});return;
 }
 if(event.type===2&&!invalid(tag)){
  const location=invalid(object.datum)?[0xffffffff,0xffffffff,255]:runtime.effectLocation(object.datum),marker=event.marker;
  if(!Number.isInteger(marker))throw Error('Native effect marker required');
  const named=((marker+1)>>>0)>1;
  runtime.effect({site:named?'14D440':'14D1C8',objectDatum:object.datum,effectTag:tag,marker:named?marker:null,location,flags:0x1a,scale:1});return;
 }
 if(event.type===3&&Number.isInteger(event.eventType)&&(event.eventType&65535)<=8&&unitType(object.headerType)){
  runtime.dialogue({site:'396148',objectDatum:object.datum,type:[20,18,19,17,22,23,24,25,26][event.eventType],targetDatum:-1,priority:11});return;
 }
 //37F74C only runs the biped footstep path for generic frame events.
 if(object.headerType!==0||event.type!==0||!object.hasGraph)return;
 if(!Array.isArray(object.velocity)||object.velocity.length!==3||!object.velocity.every(Number.isFinite))throw Error('Native footstep velocity required');
 object.footstepTimer=127;
 const [x,y,z]=object.velocity.map(f),speed2=f(f(f(x*x)+f(y*y))+f(z*z));
 let movement=speed2>f(2.25)?1:0,foot=2;
 switch(event.eventType){case 2:foot=0;break;case 3:foot=1;break;case 9:movement=3;break;case 10:movement=7;break;default:return;}
 runtime.footstep({site:'37F3D8',objectDatum:object.datum,movement,foot,scale:1});
}
