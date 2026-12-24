(function(root){
 'use strict';
 function attach(stage,replay,invalidate){
  const D=root.HaloMedalData,timeline=root.HaloMedals.compile(replay);
  const host=document.createElement('div');host.id='medalHud';host.className='medal-hud';host.setAttribute('role','status');
  const canvas=document.createElement('canvas'),label=document.createElement('span');canvas.setAttribute('aria-hidden','true');label.className='kill-feed-text';host.append(canvas,label);stage.append(host);
  const projection=root.HaloHudProjection.create(canvas);
  const art=new Image();let ready=false;art.onload=()=>{ready=true;invalidate();};art.src=D.atlas;
  // The medal sprites into a canvas context or a page HUD recorder (c), the drawn bounds accumulated; shared by the page's
  // medals (update) and the multi-view tiles' (updateTile).
  function paint(c,medals,L,bounds){
   medals.forEach(m=>{const s=m.definition.sprite,x=L.x+(m.position+.5)*58,y=L.y-29,sw=(s.right-s.left)*art.width,sh=(s.bottom-s.top)*art.height;
    const angle=m.rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
    for(const a of [-sw/2,sw/2])for(const b of [-sh/2,sh/2]){const px=a*m.scale[0],py=b*m.scale[1],xx=x+px*cos-py*sin,yy=y+px*sin+py*cos;bounds[0]=Math.min(bounds[0],xx);bounds[1]=Math.min(bounds[1],yy);bounds[2]=Math.max(bounds[2],xx);bounds[3]=Math.max(bounds[3],yy);}
    c.save();c.globalAlpha=m.alpha;c.translate(x,y);c.rotate(m.rotation*Math.PI/180);c.scale(...m.scale);c.drawImage(art,s.left*art.width,s.top*art.height,sw,sh,-sw/2,-sh/2,sw,sh);c.restore();
   });
  }
  // A multi-view tile's medals (app.js updateTileHuds, native tiles): a page HUD layer of that player, drawn by the host in the
  // player's cell; nothing on the page. clock null empties it (the player left the grid).
  const tileShown=new Set();
  function updateTile(playerId,clock,order){
   const pageHud=root.HaloNativePageHud,sink=pageHud?.active()?pageHud:null;if(!sink)return;
   const name='medals:'+playerId,layer={order:41,primitive:'quad',player:String(playerId)};
   const medals=clock==null?[]:root.HaloMedals.sample(timeline,playerId,clock,order);
   if(!medals.length){if(tileShown.delete(playerId))sink.begin(name,layer);return;}
   tileShown.add(playerId);const c=sink.begin(name,layer);if(!ready)return;
   paint(c,medals,root.HaloNativeKillFeed.layout(1280,720),[Infinity,Infinity,-Infinity,-Infinity]);
  }
  function update(playerId,clock,order,animated){
   const medals=root.HaloMedals.sample(timeline,playerId,clock,order);host.hidden=!medals.length;label.textContent=medals.map(m=>m.definition.text||m.definition.medal).join('\n');host.dataset.events=medals.map(m=>m.eventId).join(',');host.dataset.clock=clock;
   const top=0,[w,h]=root.HaloElementSize?.(stage)??[stage.clientWidth,stage.clientHeight],dpr=Math.min(devicePixelRatio||1,2),L=root.HaloNativeKillFeed.layout(w,h);
   // Native-only 3D view (native-page-hud.js): the medals are recorded as a CHUD layer the host draws.
   const pageHud=root.HaloNativePageHud,sink=pageHud?.active()?pageHud:null,sinkLayer={order:41,primitive:'quad'};
   projection.prepare(w,h,dpr);if(host.hidden){if(sink)sink.begin('medals',sinkLayer);return;} // Prepare geometry while empty; no texture upload.
   host.style.top=top+'px';host.style.height=h+'px';
   const c=sink?sink.begin('medals',sinkLayer):projection.begin(w,h,dpr);if(!ready){if(!sink)projection.end();return;}
   const bounds=[Infinity,Infinity,-Infinity,-Infinity];
   // H3EK 1409AA684..1409AA702: x=(slot+.5)*medal_width, where slot is the eased native
   // position (+0x1C; newest at 0, older medals slide right), y=-.5*medal_width.
   // Icebox chgd fullscreen medal_width is 58.
   paint(c,medals,L,bounds);
   if(!sink)projection.end(bounds.every(Number.isFinite)?bounds:undefined);
  }
  return {update,updateTile,timeline,soundCues:root.HaloMedals.soundCues(timeline)};
 }
 root.HaloMedalHud={attach};
})(window);
