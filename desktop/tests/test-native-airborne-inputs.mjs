// Real retail-DLL call observations. These tests supply captured collision
// results; passing them does not certify a film-only contact/trace producer.
import fs from 'node:fs';import zlib from 'node:zlib';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const fixture=JSON.parse(zlib.gunzipSync(fs.readFileSync('desktop/tests/fixtures/native-airborne-inputs.json.gz'))),packaged=process.argv.includes('--packaged');
const archive=packaged?createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive('desktop/generated/assets.zip'):null;
const load=async name=>import('data:text/javascript;base64,'+(archive?archive.read('slice/'+name):fs.readFileSync('desktop/web/slice/'+name)).toString('base64'));
let A,M,S;try{[A,M,S]=await Promise.all([load('native-airborne-phase.js'),load('native-airborne-transition.js'),load('native-character-support.js')]);}finally{archive?.close();}
assert.equal(fixture.schema,'native-airborne-inputs/v1');assert.deepEqual(fixture.recordings.map(r=>r.name),['guardian','cyberdyne']);
const counts={predictions:0,traces:0,phases:0,landings:0,falls:0,support:0};
for(const recording of fixture.recordings){
 assert.equal(recording.engineSha256,'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63');
 for(const r of recording.predictions){let next=0;const actual=A.nativeAirbornePredictLanding({...r,traceSegment:segment=>{const t=r.traces[next++];assert.ok(t,'Unexpected native trace');assert.deepEqual(segment,{start:t.start,displacement:t.displacement});counts.traces++;return t.hitPosition;}});assert.equal(actual,r.expected,recording.name+' prediction '+r.cursor);assert.equal(next,r.traces.length);counts.predictions++;}
 for(const r of recording.phases){let calls=0;const actual=A.nativeAirborneMotorStep(r.before,{...r.input,predictLanding:horizon=>{assert.equal(horizon,1);calls++;return r.input.prediction;}});assert.deepEqual(actual,r.expected,recording.name+' phase '+r.cursor);assert.equal(calls,Number(r.input.predictionCalled));counts.phases++;}
 for(const r of recording.landings){assert.equal(M.nativeLandingTransition(r.input)?.program??1,r.expectedProgram,recording.name+' landing '+r.cursor);counts.landings++;}
 for(const r of recording.falls){assert.equal(M.nativeFallTransition(r.input),r.expected,recording.name+' fall '+r.cursor);counts.falls++;}
 for(const r of recording.support){const actual=S.nativeStaticCharacterSupportResult(r.input);assert.equal(actual.resultFlags,r.expectedFlags,recording.name+' support flags '+r.cursor);assert.deepEqual(actual.normal,r.expectedNormal,recording.name+' support normal '+r.cursor);counts.support++;}
}
assert.deepEqual(counts,{predictions:69,traces:120,phases:598,landings:598,falls:2248,support:2627});
console.log('Retail airborne inputs: '+JSON.stringify(counts)+' pass (captured native contacts/hits; production adapter unverified).');
