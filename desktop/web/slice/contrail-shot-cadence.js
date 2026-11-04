// Retail b209d845 36916E..3691A0 updates the barrel counter; 369ABB..369AD3
// clears projectile +15C bit 1 on non-tracer rounds. That does not imply that
// the projectile's attached effect has no contrail. H3EK A85287..A852AC agrees.
// Heretic captures contain BR effect 2113 -> contrail 2114 and nonempty GPU
// strips on all three burst rounds, including counter values 1 and 2.
// Restrict this correction to the captured definition. Other definitions keep
// the existing estimate until their emission routes have been verified.
const everyRound=Object.freeze({interval:1,source:'retail-capture-projectile-attachment-every-round'});
export function contrailShotCadence(data,barrel){
 if(data?.sourceMapHash==='f0e0932dbc73b2a2b904c20e6ba2f9a0ef7ab559272971d4860f79242baddc3a'&&
    barrel?.instantaneous===true&&barrel.projectileTagIndex===2112&&
    barrel.projectile==='objects\\weapons\\rifle\\battle_rifle\\projectiles\\battle_rifle_bullet'&&
    barrel.contrails?.length===1&&barrel.contrails[0].tag===2114&&
    barrel.contrails[0].route?.some(r=>r.effect?.id===2113&&r.part?.Type?.id===2114))return everyRound;
 return {interval:barrel.roundsBetweenTracers+1,source:'viewer-estimated-tracer-counter'};
}
