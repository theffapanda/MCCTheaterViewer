import assert from 'node:assert/strict';
import {availableNativeRoute} from '../web/slice/native-route-availability.js';

const route={name:'combat:rifle:airborne_arc',index:231};
assert.equal(availableNativeRoute(null,route),231);
assert.equal(availableNativeRoute({},route),null);
assert.equal(availableNativeRoute({
 'combat:rifle:airborne_arc':{animationIndex:213,resourceSha256:'a'.repeat(64)}
},route),231);
assert.throws(()=>availableNativeRoute({
 'combat:rifle:airborne_arc':{animationIndex:213,resourceSha256:'wrong'}
},route),/Unverified/);
console.log('Map-native route gate suppresses absent clips and preserves evaluator-local IDs.');
