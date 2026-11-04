// Assault CHUD arming meter (ui\chud\scoreboard.chud_definition collection
// "arming_meter"), assets from desktop/tools/build-assault-arming-meter.cjs.
// Inputs come from HaloGameModeState.armingMeter (halo3.dll 0x1aaab0). This
// module only selects the authored widget and shades it; anchor placement is
// the caller's existing CHUD placement path (see report: hud.js hook).
import {scoreMeterPixels} from './score-meter.js';
const GAME_ENGINE_STATE_ARMING_METER_AVAILABLE=16; // chud_game_engine_state_enum bit 4
const UNIT_MISC_FIRST_PERSON=256,UNIT_MISC_THIRD_PERSON=512;
export function armingMeterWidget(assets,{meter,firstPerson}){
 if(assets?.schema!=='halo3-assault-arming-meter/v1')return {active:false,reason:'arming-meter-assets-unavailable'};
 if(assets.groupState['game engine state']!==GAME_ENGINE_STATE_ARMING_METER_AVAILABLE)return {active:false,reason:'arming-meter-group-state-unexpected'};
 if(!meter||meter.unresolved?.length)return {active:false,reason:meter?.unresolved?.[0]??'arming-meter-inputs-unavailable'};
 if(!meter.available)return {active:false,reason:'arming-meter-unavailable'};
 if(typeof firstPerson!=='boolean')return {active:false,reason:'camera-person-state-unavailable'};
 const misc=firstPerson?UNIT_MISC_FIRST_PERSON:UNIT_MISC_THIRD_PERSON;
 const widget=assets.widgets.find(w=>w.state.some(s=>s['unit misc state']===misc));
 if(!widget)return {active:false,reason:'arming-meter-widget-missing'};
 // Scalar outputs A/B = inputs A ("arming meter frac") / B ("one").
 if(widget.render.shader!=='meter single-color'||widget.render.inputB!=='one'||widget.render.scalarOutputs.join()!=='external input A,external input B,custom scalar A,custom scalar B,custom scalar C,custom scalar D')
  return {active:false,reason:'arming-meter-render-unsupported'};
 return {active:true,widget,amount:meter.frac,max:1};
}
// rgb: the native "arming meter" color output, HUD state +0xDC = 0xFF000000 |
// 0x0cfc8(team) * 255 per channel (0x1aad20..0x1aad78). Its alpha is 0xFF, so
// widget flag "scale alpha by col. out A" (1024) scales alpha by 1.
export function armingMeterPixels(image,assets,selection,rgb){
 if(!selection?.active)return null;
 const b=assets.bitmap,sprite={x:0,y:0,width:b.width,height:b.height};
 if(b.sequences.length)return null; // the authored bitmap has no sprite sequences
 return {width:sprite.width,height:sprite.height,pixels:scoreMeterPixels(image,sprite,rgb,selection.amount,selection.max,selection.widget.render)};
}
