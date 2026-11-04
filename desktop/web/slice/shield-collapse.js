import {GrenadeEffects} from './grenade-effects.js';
import {effectScreenDatums} from './screen-effect-sources.js';

// The recorded positive -> zero vitality transition owns the event, not the
// weapon animation. This also preserves missed swings, overshields and seeks.
export function shieldCollapseEvent(input,definition,position){
 if(!input?.breakKey||!definition||!position)return null;
 return {id:`shield-collapse:${input.lifetime}:${input.breakKey.join(':')}`,key:input.breakKey,
  definition,position,sampleOrigin:()=>position};
}
export class ShieldCollapseEffects {
 constructor(scene,camera=null){this.effects=new GrenadeEffects(scene,camera);}
 setAssets(profile,textures){this.profile=profile;this.effects.setAssets({...profile,effects:{}},textures);}
 // Effect tag -> sefc parts (impact-dispatch.json areaScreenEffects), keyed by the same
 // cache tag index the collapse definition carries.
 setScreenEffectCatalog(catalog){this.screenCatalog=catalog||null;}
 update(actors,inputs,clock,order,rate,origin,isFirstPerson){
  const events=[],screenEffects=[],screenUnsupported=new Set();let unsupportedModelBindings=0;
  for(const actor of actors){
   const track=actor.track,input=track&&inputs?.[track.id];
   if(!track||input?.lifetime!==track.lifetime||input.clock!==clock||input.order!==order||!input.breakKey)continue;
   const modelTag=actor.rig?.data?.tag;
   const definition=this.profile?.definitions?.[modelTag]??
    (modelTag&&modelTag===this.profile?.model?.tag?this.profile.definition:null);
   const breakAge=clock-input.breakKey[0];
   const lifetime=definition?.lifetime??this.profile?.definition?.lifetime;
   if(!lifetime||breakAge<0||breakAge>=lifetime*rate||breakAge===0&&input.breakKey[1]>order)continue;
   // A different model may have a separately authored palette and animation
   // rate. Never route it through the default Spartan collapse definition.
   if(!definition){unsupportedModelBindings++;continue;}
   const layers=definition.layers.filter(l=>l.cameraMode!=='ThirdPersonOnly'||!isFirstPerson(actor));
   const event=shieldCollapseEvent(input,{...definition,layers},origin(actor));if(event)events.push(event);
   // The collapse effect is created on the biped, so its sefc datum is attached to it
   // (owner = this track for 0x18028CDC0). Its point is the part's location marker; the
   // particle origin above is the 'body' marker, so only a zero-offset 'body' part uses it.
   const entry=event&&this.screenCatalog?.get(definition.tagIndex);
   if(entry)for(const d of effectScreenDatums(entry,{key:input.breakKey,rngKey:event.id},clock,order,part=>part.location==='body'&&(part.localPosition||[0,0,0]).every(v=>v===0)?{position:event.position,attached:true,ownerTrackId:track.id}:{unsupported:'shield-collapse-screen-effect-location'},rate))
    if(d.unsupported)screenUnsupported.add(d.unsupported);else screenEffects.push(d);
  }
  return {...this.effects.update(events,clock,order,rate),supported:!!this.profile,exactParity:false,
   unsupportedModelBindings,screenEffects,screenEffectUnsupported:[...screenUnsupported],limitations:this.profile?.limitations};
 }
 dispose(){this.effects.dispose();}
}
