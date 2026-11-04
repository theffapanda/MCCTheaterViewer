'use strict';
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');

(async()=>{
 const {DEFAULT_HORIZONTAL_FOV_DEGREES,horizontalToVerticalFovDegrees}=await import(pathToFileURL(path.join(__dirname,'../web/slice/first-person-fov.mjs')).href);
 const at16by9=horizontalToVerticalFovDegrees(DEFAULT_HORIZONTAL_FOV_DEGREES,2560/1440);
 assert(Math.abs(at16by9-70)<1e-10,'default preserves the prior 70-degree vertical framing at 16:9');
 const comparisonAt16by9=horizontalToVerticalFovDegrees(91,2560/1440);
 assert(Math.abs(comparisonAt16by9-59.574)<.001,'91-degree horizontal comparison angle converts to the expected 16:9 vertical angle');
 const comparisonAt4by3=horizontalToVerticalFovDegrees(91,1600/1200);
 assert(comparisonAt4by3>comparisonAt16by9,'a taller live canvas widens vertical FOV while retaining horizontal FOV');
 const reconstructedHorizontal=2*Math.atan(Math.tan(comparisonAt4by3*Math.PI/360)*(1600/1200))*180/Math.PI;
 assert(Math.abs(reconstructedHorizontal-91)<1e-10,'conversion retains the selected horizontal angle after resize');
 assert.throws(()=>horizontalToVerticalFovDegrees(91,0),RangeError);
 console.log('First-person horizontal FOV conversion checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
