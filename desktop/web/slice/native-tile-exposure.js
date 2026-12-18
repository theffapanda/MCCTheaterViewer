// Per-tile exposure for the host-drawn multi-view (11-22). Native keeps one exposure camera state per render window
// ("render game globals": 4 windows x 0x368, halo3.dll 287F88); a host-drawn tile is such a window, so each tile owns a
// camera state of its own: a seed measured on its own cell (authored-lighting-playback.js initialize + viewer-exposure-state.js
// seedViewerExposure), the native three-slot meter queue and the per-tick adaptation (halo3-exposure.js updateCamera, the
// per-window update 2877EC). The main view keeps its own path (authored-lighting-playback.js); tiles share its per-frame
// inputs (brightness and screen-effect stops) and resolve the map's camera-fx layers at the tile camera's own location.
// The meters are the host's (NativeRenderer.cs MeasureExposure with the cell's rect); their sequences start at
// TILE_METER_SEQUENCE_BASE so they never collide with the main view's (local-scene.js hostMeterSequence).
import {ViewerExposureClock,seedViewerExposure} from './viewer-exposure-state.js';

export const TILE_METER_SEQUENCE_BASE=1000000000;

export class NativeTileExposure{
 // Random per-instance offset: the host retains results across page loads and grid reopenings (see local-scene.js hostMeterSequence).
 constructor(){this.tiles=new Map();this.sequence=TILE_METER_SEQUENCE_BASE+Math.floor(Math.random()*9e8);this.stats={seeded:0,updates:0,held:0,reseeds:0,requests:0};}
 clear(){this.tiles.clear();}
 forget(key){this.tiles.delete(key);}
 snapshot(){return {...this.stats,seedLog:this.seedLog,tiles:[...this.tiles].map(([key,t])=>({key,seeded:!!t.state,pendingSeed:t.pendingSeed,stops:t.state?.stops??null,readbacks:t.state?.readbackCount??null}))};}
 // key: the tile's player id. frame: {position (world, the tile camera), clock, seekEpoch, rect (the cell in stage UV)}.
 // context: {api (Halo3Exposure), spatial, cameraFx, view, inputs, locate(position, previous)} (authored-lighting-playback.js
 // tileExposureContext). meterValueOf(sequence) -> the host's measurement or undefined. requests: the present's meter list
 // ({resourceId, sequence, sensitivity, rect}). Returns {exposure, alternateExposure, seeded}: null exposure until seeded.
 update(key,{position,clock,seekEpoch=null,rect,rendered=null,awaitSteady=false},context,meterValueOf,requests){
  const E=context.api;let tile=this.tiles.get(key);
  if(!tile){tile={clock:new ViewerExposureClock(),state:null,seedState:null,location:null,pendingSeed:null};this.tiles.set(key,tile);}
  const timing=tile.clock.sample(clock,key,'',seekEpoch);
  tile.location=context.locate(position,tile.location);
  const {layers,palette}=E.resolveLayers(context.cameraFx,context.spatial,tile.location,context.view);
  // A seek (backward tick or a new seek epoch) re-establishes the checkpoint at the target, as the main view does.
  if(timing.fresh&&(tile.state||tile.pendingSeed!==null)){tile.state=null;tile.seedState=null;tile.pendingSeed=null;tile.hold=null;this.stats.reseeds++;}
  // While a lost result is seeded again the cell keeps its last exposure (tile.hold), not the main view's.
  const unseeded=()=>tile.hold??{exposure:null,alternateExposure:null,seeded:false};
  const request=sensitivity=>{const sequence=++this.sequence;requests.push({resourceId:sequence,sequence,sensitivity,rect});this.stats.requests++;return sequence;};
  if(!tile.state){
   if(tile.pendingSeed===null){
    // awaitSteady: the main view's seed frames are still to come; the request goes with one of them (preview.js nativeTileAwaitsSteady).
    if(awaitSteady)return unseeded();
    // A fresh camera state (initialize): the map's own sensitivity for the first meter, never resetCamera's neutral default.
    const state={previousStops:0,writeIndex:0,meterResources:[-1,-1,-1],selfIllumPreferred:0,selfIllumScale:1,selfIlluminationStops:0,additionalStops:0};
    E.resetCamera({grading:{flags:1}},state);
    // The seed target is autoBrightness + previousStops - meterLog (halo3-exposure.js step), and the meter reads the cell as it was
    // drawn: at its held exposure, or the main view's while it has none. previousStops is therefore the stops of that picture, as
    // the main view's seed takes its rendered stops (authored-lighting-playback.js seedPasses). At 0 the seed missed by the drawn
    // stops and ran into the exposure range limit: every tile started a seek at the same value and drifted for a second (12-14).
    {const drawn=tile.hold?.exposure??rendered,i=context.inputs,gain=i?.globalGain,mixed=(i?.scriptMix||0)!==0||(i?.scriptOffset||0)!==0;
     const stops=Number.isFinite(tile.hold?.stops)?tile.hold.stops:(!mixed&&drawn>0&&gain>0&&Number.isFinite(i?.brightnessStops)?Math.log2(drawn*1.4938015937805176/gain)-i.brightnessStops:NaN);
     if(Number.isFinite(stops)&&globalThis.window?.HaloPrototype?.tileSeedRenderedStops!==false){state.previousStops=state.stops=Math.fround(stops);this.stats.seedStops=stops;}}
    for(const field of ['autoExposureSensitivity','autoExposureAntiBloom'])state[field]=Math.fround(E.selectTag(layers,field).fields[field].value);
    tile.seedAsked=[+clock.toFixed(1),tile.hold?1:0,+(rendered??-1).toFixed(3)];tile.seedState=state;tile.pendingSeed=request(state.autoExposureSensitivity);
    return unseeded();
   }
   const value=meterValueOf(tile.pendingSeed);
   // A seed result that never comes (the tile left the list while its request was out, and the page's 64-result window moved on)
   // is asked for again (12-08): before, the tile stayed on the main view's exposure until the next seek.
   if(value===undefined||!Number.isFinite(value)){if((tile.waits=(tile.waits|0)+1)>90){tile.waits=0;tile.pendingSeed=null;tile.seedState=null;this.stats.reseeds++;}return unseeded();}
   tile.waits=0;
   {const from=tile.seedState.previousStops;tile.state=seedViewerExposure(E,tile.seedState,layers,palette,context.inputs,value);(this.seedLog??=[]).push([key.slice(0,6),+clock.toFixed(1),+from.toFixed(3),+value.toFixed(3),+tile.state.stops.toFixed(3),tile.seedAsked]);if(this.seedLog.length>80)this.seedLog.shift();}tile.seedState=null;tile.pendingSeed=null;this.stats.seeded++;
  }else if(timing.advance){
   const state=tile.state,requested=E.meterRequest(state);
   // Adapt once the three-slot queue is full and its oldest measurement is in (a cold zero is not a scene measurement);
   // a measurement still on the GPU holds the state and enqueues nothing, as the main view does (meterPending).
   if(state.readbackCount===3&&requested!==null){
    const value=meterValueOf(requested);
    // Held for 12 ticks in a row = the result is lost (evicted while the tile was out of the list, or dropped by the host's
    // 32-request queue): start again from a seed (12-08). Before, the state held until the next seek (a frozen cell exposure).
    if(value===undefined||!Number.isFinite(value)){this.stats.held++;if((tile.waits=(tile.waits|0)+1)>12){tile.waits=0;tile.state=null;tile.seedState=null;tile.pendingSeed=null;tile.hold=tile.last??null;this.stats.reseeds++;return unseeded();}}
    else{tile.waits=0;
     E.updateCamera(state,layers,palette,{...context.inputs,meterLog:value});E.updateSelfIllumination(state,layers,context.inputs);E.updateBloomColors(state,layers);this.stats.updates++;
     E.enqueueMeter(state,request(state.autoExposureSensitivity));
    }
   }else E.enqueueMeter(state,request(state.autoExposureSensitivity));
  }
  const factors=E.frameFactors({...context.inputs,...tile.state});
  tile.hold=null;return tile.last={exposure:factors.exposure,alternateExposure:factors.alternateExposure,seeded:true,stops:tile.state.stops+(tile.state.additionalStops||0)}; // the stops of the drawn picture, screen effects included
 }
}
