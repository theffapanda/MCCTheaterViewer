// Prototype targeting from recorded aim and current model points; not a recorded
// engine autoaim flag. Geometry occlusion is supplied by the scene renderer.
// Limits for a full autoaim value (the red crosshair, channel A = 15). Measured from the recorded
// targeting of 8 films on 5 maps: the full value ends at the weapon tag's autoaim falloff range,
// the range grows with the weapon's magnification and the angle shrinks by it (battle rifle: 10.5
// unzoomed, 21 at 2x; 3 deg p95 unzoomed, 1.1 deg zoomed).
export function fullAutoaimLimits(targeting,magnification=1){
 const zoom=Number.isFinite(magnification)&&magnification>1?magnification:1;
 return {range:(targeting?.falloff??targeting?.range??10.5)*zoom,angle:(targeting?.angle??3)/zoom};
}
export function enemyUnderAim(origin,direction,team,candidates,blocked,range=17,angle=3,hostile=null){
 const magnitude=Math.hypot(...direction);if(!magnitude||team==null||(!hostile&&team<0))return null;
 const aim=direction.map(v=>v/magnitude),threshold=Math.cos(angle*Math.PI/180);
 let best=null;
 for(const candidate of candidates){
  if(candidate.dead||candidate.team==null)continue;
  if(hostile?hostile(team,candidate.team)?.hostile!==true:candidate.team<0||candidate.team===team)continue;
  for(const point of candidate.points){const delta=point.map((v,i)=>v-origin[i]),distance=Math.hypot(...delta);if(!distance||distance>range)continue;
   const alignment=delta.reduce((n,v,i)=>n+v*aim[i],0)/distance;
   if(alignment<threshold||blocked(origin,point,distance))continue;
   if(!best||alignment>best.alignment)best={id:candidate.id,distance,alignment};
  }
 }return best;
}
