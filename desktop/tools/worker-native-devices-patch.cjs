'use strict';

// World-device channel for the packaged film worker.
// The worker source is absent from this checkout, so this patches the
// generated bundle like the other worker-*-patch.cjs modules.
//
// Native evidence (halo3.dll sha256 b209d845..., image base 0x180000000):
// - Entity type 22 "device": vtable RVA 0x768590, state 0xB0 bytes, decode
//   slot 0x92EA0 (references/halo3-entity-definitions.json).
// - Decode 0x180092EA0: four presence bits (0x180016DB4), each followed by a
//   14-bit read (0x180111328) dequantized by 0x1800A35F8(q, 0.0, 1.0, 14,
//   exact_midpoint=false); [0x180846EC0] = 1.0f. Results land in state
//   +0xA0 (mask bit 14), +0xA4 (bit 15), +0xA8 (bit 16), +0xAC (bit 17).
// - Build-state 0x1800926AC fills those from device+0x170 (position),
//   position-group value, device+0x164 (power), power-group value.
// - Apply: create 0x180092808 (force=1) and update 0x180092928 (force=0)
//   both call 0x1800929D8, which range-checks [0,1], writes device+0x170
//   (position, +0x174 cleared) / device+0x164 (power, +0x168 cleared) and the
//   group tables. H3EK halo3_tag_test 0x1402AAC70 is the same routine with
//   its log strings ("update has bad position/position group position/power/
//   power group power").
// Raw quantized values are preserved; dequantization lives in the consumer.
// Keys replicate build-playback's [clock, order] counter (order++ per record,
// order++ per queue item) and are verified against replay.records at finish.
const helper = `
// Native device channel (worker-native-devices-patch.cjs).
function createNativeDeviceInputs(manifest){
 const devices=[],active=new Map(),endOrders=[],unsupported=[];
 return {
  consume(d,c,r,key){
   if(d.entityType!==22)return;
   const datum=d.gamestate.hex;
   if(c.type===2){
    const prior=active.get(datum);if(prior){prior.end=key;prior.endReason='datum-recreated';}
    const tagIndex=manifest.map.objectTagIndices?.[d.creation?.objectTagOrdinal]??null;
    const t={id:datum+'@'+key.join(':'),datum,salt:d.gamestate.salt,index:d.gamestate.index,tagIndex,start:key,end:null,endReason:null,
     creation:{key,sourceBit:c.sourceBit,scenarioPlacement:d.creation?.scenarioPlacement??null,variantIndex:d.creation?.field4Present?d.creation.field4:null,field6:d.creation?.field6??null,fieldC:d.creation?.fieldCDefault?null:d.creation?.fieldC??null},
     states:[],poses:[]};
    devices.push(t);active.set(datum,t);
   }
   const t=active.get(datum);
   if(!t){unsupported.push({key,datum,queueType:c.type,sourceBit:c.sourceBit,reason:'device item without live creation'});return;}
   if(c.type===4||c.deleted){t.end=key;t.endReason='deleted';active.delete(datum);return;}
   const raw={},bits={};
   for(const f of d.fields){const m=/^device\\.state(1[4-7])\\.value$/.exec(f.name);if(m){raw[m[1]]=f.value;bits[m[1]]=c.sourceBit+f.startBit;}}
   if(Object.keys(raw).length)t.states.push({key,update:r.update,create:c.type===2,updateMask:d.updateMask>>>0,raw,sourceBits:bits});
   const s=d.objectState||{};
   if(c.position||s.orientation)t.poses.push({key,position:c.position?c.position.xyz:null,saturated:c.position?!!c.position.saturated:null,orientation:s.orientation?.decoded??null,sourceBit:c.sourceBit});
  },
  endRecord(r,order){endOrders.push([r.clock,r.update,order]);},
  finish(replay){
   const rows=replay.records;
   if(rows.length!==endOrders.length||rows.some((row,i)=>row[0]!==endOrders[i][0]||row[1]!==endOrders[i][1]||row[2]!==endOrders[i][2]))throw Error('Native device keys diverged from playback record order');
   return {schema:'halo3-native-devices/v1',mapHash:manifest.map.sha256,filmHash:manifest.film.sha256,
    nativeDllSha256:'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63',
    quantization:{bits:14,minimum:0,maximum:1,exactMidpoint:false,dequantizeRva:'0xa35f8'},
    fields:{14:'position',15:'positionGroupPosition',16:'power',17:'powerGroupPower'},
    native:{decodeRva:'0x92ea0',applyCreateRva:'0x92808',applyUpdateRva:'0x92928',applyHelperRva:'0x929d8',buildStateRva:'0x926ac'},
    devices,unsupported};
  }
 };
}
`;

function replaceOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0)
    throw Error('Film worker native-devices patch no longer matches generated source: ' + label);
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchWorkerNativeDevices(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  if (source.includes('function createNativeDeviceInputs(manifest)')) return source.replaceAll('\n', eol);
  source = replaceOnce(source, 'self.onmessage = async ({ data }) => {\n', helper + 'self.onmessage = async ({ data }) => {\n', 'onmessage');
  source = replaceOnce(source, '    async function* records() {\n',
    '    const nativeDevices = createNativeDeviceInputs(manifest);\n    let nativeDeviceOrder = 0;\n    async function* records() {\n', 'records');
  source = replaceOnce(source, '        const r = decode(frame.payload), changes = [];\n',
    '        const r = decode(frame.payload), changes = [];\n        nativeDeviceOrder++;\n', 'record-order');
  source = replaceOnce(source, '          changes.push(c);\n        }\n',
    '          nativeDeviceOrder++;\n          nativeDevices.consume(d, c, r, [r.clock, nativeDeviceOrder]);\n          changes.push(c);\n        }\n        nativeDevices.endRecord(r, nativeDeviceOrder);\n', 'item-order');
  source = replaceOnce(source, '    const replay = await buildReplay(manifest, records());\n',
    '    const replay = await buildReplay(manifest, records());\n    replay.nativeDevices = nativeDevices.finish(replay);\n', 'finish');
  return source.replaceAll('\n', eol);
}

module.exports = {patchWorkerNativeDevices};
