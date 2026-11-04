'use strict';
// HUD font data (desktop/web/native-hud-data.js, from build-native-hud-font.py) against MCC's own text
// rasterisation: the recorder's audited Conduit 18 x3 values (MCCTheaterCapture/native-state-recorder/
// NativeFontAssets.cpp).
// H3EK's font_package_x3.bin spaced the same glyphs narrower (R advance 31 against MCC's 36), so HUD
// text drew 11-16% narrower than native frames of Cyberdyne 6eef7f40.
//   node desktop/tests/test-native-hud-font.cjs
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),file=path.join(root,'web/native-hud-data.js'),source=fs.readFileSync(file);
const context={};context.window=context;vm.createContext(context);vm.runInContext(source.toString('utf8'),context);
const D=context.HaloNativeHudData;
assert.equal(D.schema,'halo3-native-hud-font/v1');
assert.equal(D.font,'en_x3\\conduit-18','font slot 6 identity (audit-installed-h3-navpoints.cjs)');
assert.equal(D.fontScale,3);assert.deepEqual([D.ascent,D.descent],[57,18]);
for(const [ch,w,h,left,top,advance] of [['R',28,45,6,45,36],['X',29,45,2,45,33],['Q',27,54,6,45,39]]){
 const g=D.glyphs[ch.codePointAt(0)];
 assert.deepEqual([g.w,g.h,g.originX,g.originY,g.advance],[w,h,left,top,advance],'MCC audited glyph '+ch);
}
const kern=new Map(D.kerning.map(k=>[k.FirstCharacter+':'+k.SecondCharacter,k.Offset]));
assert.equal(kern.get('65:86'),-3,'MCC audited AV kerning');
assert.equal(D.provenance.fontSha256,'59939819d1a9133171e8683a598965f84893a4f193e215a150b1821074855601','MCC FF_ConduitITC-Light.ufont');
assert.match(D.provenance.raster,/interpreter35/);
for(const [id,text] of Object.entries(D.strings))for(const ch of text)assert.ok(D.glyphs[ch.codePointAt(0)],'string '+id+' lacks glyph U+'+ch.codePointAt(0).toString(16));
// The packaged copy is the reviewed source.
const manifest=JSON.parse(fs.readFileSync(path.join(root,'generated/assets-manifest.json'),'utf8')),entry=manifest.files.find(f=>f.name==='native-hud-data.js');
assert.ok(entry,'native-hud-data.js is packaged');
assert.equal(entry.sha256,require('node:crypto').createHash('sha256').update(source).digest('hex'),'packaged native-hud-data.js matches the source; run update-web-assets.cjs native-hud-data.js');
console.log('native HUD font: MCC Conduit 18 x3 metrics (R/X/Q, AV, 57/18), '+Object.keys(D.glyphs).length+' glyphs cover all '+Object.keys(D.strings).length+' strings, packaged copy matches.');
