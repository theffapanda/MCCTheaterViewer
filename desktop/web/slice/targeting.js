// Prototype targeting from recorded aim and current model points; not a recorded
// engine autoaim flag. Geometry occlusion is supplied by the scene renderer.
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
