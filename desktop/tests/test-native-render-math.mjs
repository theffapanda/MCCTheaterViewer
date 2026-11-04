import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {motionBlurAvailability} from '../web/slice/motion-blur-history.mjs';
import {chudSimplePixels,chudDisplayColor,chudDisplayChannel} from '../web/slice/chud-simple.mjs';
import {scoreMeterPixels} from '../web/slice/score-meter.js';
import {nativeBlurConstants,nativeBlurPixel,nativeFirstPersonFov} from '../tools/native-render-math-reference.mjs';

// Installed Icebox rasg 10519, offsets 0x88..0xA0, not EXE fallbacks.
const tag={taps:6,max:[.03,.05],scale:[.05,.15],falloff:1.4,expectedDt:.03};
const frame={dt:.03,damageCap:1,damageEffect:1,damageFalloff:1,crosshair:[.5,.5]};
const c=nativeBlurConstants(tag,frame);
assert.deepEqual(c.maxAndScale,[Math.fround(.03),Math.fround(.05),Math.fround(.05),-Math.fround(.15)]);
assert.equal(c.numTaps,6);assert.deepEqual(c.crosshair,[0,0]);
assert.equal(nativeBlurConstants({...tag,taps:1},frame).numTaps,2);
assert.equal(nativeBlurConstants({...tag,taps:30},frame).numTaps,20);
assert.equal(nativeBlurConstants(tag,{...frame,dt:0}).misc[1],1);
assert.equal(nativeBlurConstants(tag,{...frame,dt:.015}).maxAndScale[2],Math.fround(.1));
assert.deepEqual(nativeBlurConstants(tag,{...frame,crosshair:[.25,.75]}).crosshair,[-.5,-.5]);
assert.throws(()=>nativeBlurConstants(tag,{dt:.03}),/Missing native/);

// Analytic ramp: six forward samples at .01.. .06 average .035. Including
// the center, as the removed implementation did, incorrectly yields .03.
const rampConstants={numTaps:6,misc:[6,1,1,1],maxAndScale:[.06,.06,1,1],crosshair:[0,0]};
const args={screen:[1,0],previousScreen:[0,0],uv:[0,0],constants:rampConstants};
const ramp=nativeBlurPixel({...args,sample:([x])=>[x,0,0,0]});
assert.ok(Math.abs(ramp[0]-.035)<1e-12);assert.equal(ramp[3],0);
let reads=0;
assert.deepEqual(nativeBlurPixel({...args,sample:()=>{reads++;return [.4,.5,.6,1];}}),[.4,.5,.6,0]);
assert.equal(reads,1,'inhibition alpha=1 suppresses the tap loop');
assert.deepEqual(nativeBlurPixel({...args,screen:[0,0],sample:()=>[.4,.5,.6,0]}),[.4,.5,.6,0]);
assert.equal(motionBlurAvailability.active,true);
{
 // The viewer's constant producer matches the reference equations on the scene.json schema.
 const context={};vm.runInNewContext(fs.readFileSync(new URL('../web/halo3-postprocess.js',import.meta.url),'utf8'),context);
 const P=context.Halo3Postprocess,scene={schema:'halo3-motion-blur-parameters/v1',taps:tag.taps,maxBlur:tag.max,blurScale:tag.scale,centerFalloff:tag.falloff,expectedTimePerTick:tag.expectedDt};
 for(const variant of [frame,{...frame,dt:0},{...frame,dt:.015},{...frame,crosshair:[.25,.75]}]){
  const viewer=P.motionBlurConstants(scene,variant),reference=nativeBlurConstants(tag,variant);
  assert.equal(viewer.numTaps,reference.numTaps);assert.deepEqual(Array.from(viewer.misc),reference.misc);assert.deepEqual(Array.from(viewer.blurMaxAndScale),reference.maxAndScale);assert.deepEqual(Array.from(viewer.crosshairCenter),[...reference.crosshair,0,0]);
 }
 assert.throws(()=>P.motionBlurConstants({...scene,schema:'x'},frame),/rasg/);
 const camera={eye:[0,0,0],forward:[1,0,0],up:[0,0,1]};
 assert.equal(P.motionBlurCameraGate(null,camera).active,false);
 assert.equal(P.motionBlurCameraGate(camera,{...camera,eye:[4.9,0,0]}).active,true);
 assert.equal(P.motionBlurCameraGate(camera,{...camera,eye:[5.1,0,0]}).active,false);
 assert.equal(P.motionBlurCameraGate(camera,{...camera,forward:[Math.cos(1.1),Math.sin(1.1),0]}).active,false);
 const m=[2,0,0,0,0,3,0,0,0,0,4,0,1,2,3,1],inv=P.invert4(m),id=[];
 for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=m[k*4+r]*inv[c*4+k];id.push(s);}
 id.forEach((v,i)=>assert.ok(Math.abs(v-(i%5===0?1:0))<1e-6));
}
const vfov=Math.fround(1.2),scale=Math.fround(.6908);
assert.equal(nativeFirstPersonFov({verticalFov:vfov,fieldOfViewScale:1,cortanaFovScale:1}),Math.fround(vfov*scale));
assert.throws(()=>nativeFirstPersonFov({verticalFov:vfov}),/Missing native/);

const layout=JSON.parse(fs.readFileSync(new URL('../web/slice/assets/hud-layout.json',import.meta.url)));
const border=Object.values(layout.mapSpecificHud).map(v=>v.energyBorder).find(v=>v?.sourceWidgetIndex===3);
assert.equal(border.sequence,0);assert.deepEqual(border.colorBinding.renderOutputs,[16,15,0,0,0,0]);
// Linear outputs (93,169,255) and (36,139,255), sRGB-encoded by the display RTV.
assert.deepEqual([...chudSimplePixels(new Uint8Array([255,255,0,200,0,0,255,180]),border.shaderColors)],
 [163,213,255,200,105,195,255,180],'native A=highlight, B=secondary, C=zero; red/blue do not alter this border');
assert.deepEqual(chudDisplayColor([0,19,35]),[0,77,104],'motion tracker custom color A as displayed');
assert.deepEqual(chudDisplayColor([93,169,255]),[163,213,255],'globals highlight background as displayed');
{
 // chud_meter_single_color output before the display encode, from the shader math.
 const atlas={width:3,height:1,data:new Uint8Array([200,0,255,255, 200,128,128,200, 200,255,0,150])},sprite={x:0,y:0,width:3,height:1};
 const render={'custom scalar B':'0.4','custom scalar C':'0.6'},rgb=[0.384314*255,0.0431373*255,0.0431373*255],amount=2,max=3;
 const encoded=scoreMeterPixels(atlas,sprite,rgb,amount,max,render);
 for(let x=0;x<3;x++){
  const tint=atlas.data[x*4+1]/255*2,mask=atlas.data[x*4+2]/255,value=max*(x+.5)/3;
  const gradient=value>amount?0:Math.pow(Math.max(0,(value-(amount-.6*max))/(.6*max))*mask,16);
  for(let k=0;k<3;k++){const linear=Math.min(255,rgb[k]*(rgb[k]/255*(1-Math.min(1,tint))+Math.min(1,tint)+Math.max(0,tint-1))+255*gradient);
   assert.ok(Math.abs(encoded[x*4+k]-chudDisplayChannel(linear/255))<=.5,'score meter = shader output through the display encode');}
  assert.equal(encoded[x*4+3],Math.round(atlas.data[x*4+3]*(value>amount?1+(.4-1)*mask:1)));
 }
}
assert.deepEqual(chudDisplayColor([0,0,0]),[0,0,0]);assert.deepEqual(chudDisplayColor([255,255,255]),[255,255,255]);
assert.equal(border.sprite.top,.375);
const require=createRequire(import.meta.url),archive=require('../tools/asset-archive.cjs').openArchive(fileURLToPath(new URL('../generated/assets.zip',import.meta.url)));
const root={};
try{vm.runInNewContext(archive.read('native-hud-data.js').toString(),{window:root});}finally{archive.close();}
vm.runInNewContext(fs.readFileSync(new URL('../web/native-kill-feed.js',import.meta.url),'utf8'),{window:root});
const geometry=root.HaloNativeKillFeed.textGeometry('Double Kill!'),b=geometry.bounds;
assert.equal(root.HaloNativeKillFeed.maxVisible,5);
// MCC's glyphs (FreeType, build-native-hud-font.py) carry no GDI line padding, so the truncated rendered
// bounds are the ink: from the tallest glyph top to the baseline (ascent 57/3 = 19) without descenders.
assert.ok(b[1]>0,'no blank line padding above the glyphs');assert.equal(b[3],19,'ink ends at the baseline without descenders');
const anchor=720*.72,origin=(b[1]+b[3])*.5,inkTop=Math.min(...geometry.quads.map(q=>q.y)),inkBottom=Math.max(...geometry.quads.map(q=>q.y+q.h));
assert.ok(Math.abs(anchor+.5*25+(inkTop+inkBottom)/2-origin-(anchor+12.5))<1,'the rendered glyph rectangle is centred on the message row');
assert.equal(geometry.missing,0);

// H3EK 14095F1D0 / 140961860 message slot lifecycle at 60 ticks per second.
root.HaloPlayback={beforeOrAt:(key,clock,order)=>key[0]<clock||key[0]===clock&&key[1]<=order};
const feed=root.HaloNativeKillFeed,msg=(tick,text)=>({key:[tick,0],text});
let shown=feed.slots([msg(0,'a')],0,Infinity,60);
assert.equal(shown.length,1);assert.equal(shown[0].row,0);assert.ok(Math.abs(shown[0].opacity-.2)<1e-9);assert.ok(Math.abs(shown[0].scale-.2)<1e-9);
assert.equal(feed.slots([msg(0,'a')],9,Infinity,60)[0].opacity,1,'0.15 s intro');
assert.equal(feed.slots([msg(0,'a')],210,Infinity,60)[0].opacity,1,'3.5 s hold');
assert.ok(Math.abs(feed.slots([msg(0,'a')],255,Infinity,60)[0].opacity-.5)<1e-9,'1.5 s fade');
assert.equal(feed.slots([msg(0,'a')],300,Infinity,60).length,0,'expired at 5 s');
const four=[msg(0,'a'),msg(1,'b'),msg(2,'c')];
assert.equal(JSON.stringify(feed.slots(four,100,Infinity,60).map(e=>[e.text,e.row])),JSON.stringify([['c',0],['b',1],['a',2]]),'newest at the anchor, older below');
const sliding=feed.slots([...four,msg(100,'d')],107,Infinity,60).find(e=>e.text==='a');
assert.ok(sliding.row>2&&sliding.row<3&&sliding.opacity<1,'third row fades while sliding');
assert.equal(feed.slots([...four,msg(100,'d')],120,Infinity,60).some(e=>e.text==='a'),false,'only three rows remain visible');
// Three 25-unit rows from the 0.72 anchor end above the authored sensor disc.
const [,sensorY]=layout.globals['sensor origin'].split(',').map(Number);
assert.ok(720*.72+3*25<sensorY-Number(layout.globals['sensor radius']),'visible messages clear the motion tracker');
assert.deepEqual(layout.motionTracker.parent.originOffset,[5,3]);
console.log('Native constant math, masked blur reference, first-person FOV contract, CHUD bindings, and notification geometry passed. Runtime blur remains unsupported.');
