import {resolveNativeGraphAnimation} from './native-graph-routes.js';
const f=Math.fround;
// 2324F4. Authored weights are cumulative thresholds. Native draws exactly
// once for a variant family whose first threshold is below1, even if it has
// no next sibling. The caller supplies the actual global or TLS550 seed.
export function selectNativeAnimationVariant(definitions,graphTag,pair,{useTls,random}){
 if(typeof useTls!=='boolean')throw Error('Native animation random stream selection required');
 if(pair.animationId<0)return {...pair};
 let animation=resolveNativeGraphAnimation(definitions,graphTag,pair);
 if(!animation)throw Error('Native variant source animation unavailable');
 if(animation.parentAnimation===-1&&animation.nextAnimation===-1)return {...pair};
 let selected={...pair,animationId:animation.parentAnimation===-1?pair.animationId:animation.parentAnimation};
 animation=resolveNativeGraphAnimation(definitions,graphTag,selected);
 if(!animation||!Number.isFinite(animation.weight))throw Error('Native variant family metadata required');
 if(f(animation.weight)>=1)return selected;
 const stream=useTls?'tls':'global',seed=random?.[stream];
 if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw Error('Native animation random seed required');
 const next=(Math.imul(seed,0x19660d)+0x3c6ef35f)>>>0;random[stream]=next;
 const threshold=f((next>>>16)*f(1/65535)),seen=new Set();
 while(animation.nextAnimation!==-1){
  if(seen.has(selected.animationId))throw Error('Cyclic native animation variant family');seen.add(selected.animationId);
  if(f(animation.weight)>=threshold)break;
  selected={...selected,animationId:animation.nextAnimation};
  animation=resolveNativeGraphAnimation(definitions,graphTag,selected);
  if(!animation||!Number.isFinite(animation.weight))throw Error('Native variant sibling metadata required');
 }
 return selected;
}
