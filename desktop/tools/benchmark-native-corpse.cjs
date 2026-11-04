'use strict';
// Replay captured viewer death operations through fresh native helpers.
// Compare the same capture across builds; timings include initialization and
// all published/extended ticks, and the digest covers every physics response.
// node desktop/tools/benchmark-native-corpse.cjs --capture capture.json --helper NativePhysics.dll --world NativeWorldAssets/hash --out result.json [--compare baseline.json] [--repeats 5]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),readline=require('node:readline'),{spawn}=require('node:child_process'),{once}=require('node:events');
const arg=(n,d)=>{const i=process.argv.indexOf(n);return i<0?d:process.argv[i+1];};
const required=n=>{const v=arg(n);if(!v)throw Error('Required '+n);return path.resolve(v);};
const capture=required('--capture'),helper=required('--helper'),world=required('--world'),out=required('--out');
const engine=arg('--engine','C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/halo3.dll');
const input=JSON.parse(fs.readFileSync(capture,'utf8')).followCamera,rounds=Number(arg('--repeats',5));
assert.equal(input.passed,true,'capture must pass');assert.ok(rounds>0&&rounds<=20);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const jobs=input.exchanges.filter(r=>r.action==='native-world-open'&&r.result?.session).map(r=>({initialize:r.payload,requests:input.exchanges.filter(e=>e.action==='native-world-execute'&&e.payload.session===r.result.session).map(e=>e.payload.operations)})).filter(j=>j.requests.some(batch=>batch.some(o=>o.op==='create-authored-model')));
assert.ok(jobs.length,'capture must contain a corpse');
async function run(job){
 const start=performance.now(),process=spawn('dotnet',[helper,'--serve',engine,world],{windowsHide:true,stdio:['pipe','pipe','pipe']}),queue=[];let stderr='',bytes=0,failed=null;
 const fail=e=>{failed=e;for(const q of queue.splice(0))q.reject(e);};
 process.stderr.on('data',b=>stderr+=b);process.on('error',fail);process.on('exit',code=>{if(queue.length)fail(Error('Native helper exited '+code+': '+stderr));});
 readline.createInterface({input:process.stdout}).on('line',line=>{bytes+=Buffer.byteLength(line);const q=queue.shift();if(!q)return fail(Error('Unexpected native response'));try{const value=JSON.parse(line);if(!value.ok)throw Error(value.error);assert.equal(value.id,q.id);q.resolve(value.result);}catch(e){q.reject(e);fail(e);}});
 const exchange=async rows=>{if(failed)throw failed;const pending=rows.map(row=>new Promise((resolve,reject)=>queue.push({id:row.id,resolve,reject}))),all=Promise.all(pending);all.catch(()=>{});
  for(const row of rows)if(!process.stdin.write(JSON.stringify(row)+'\n'))await once(process.stdin,'drain');return all;};
 const timeout=setTimeout(()=>{fail(Error('Native benchmark timeout'));process.kill();},60000),digest=crypto.createHash('sha256'),phases={};let steps=0;
 try{
  const [identity]=await exchange([{id:0,op:'initialize',...job.initialize}]);const initializeMs=performance.now()-start;
  for(const batch of job.requests){const before=performance.now(),results=await exchange(batch),kind=batch.some(r=>r.op==='step')?'simulation':batch[0].op;phases[kind]=(phases[kind]||0)+performance.now()-before;
   // Constraint memory dumps contain process addresses. Compare their decoded
   // frames/motors and all body/contact/relaxation values, not address bytes.
   for(let i=0;i<batch.length;i++){const op=batch[i].op;if(op==='step'||op==='replicated-object-update'||op==='ragdoll-relaxation'||op==='create-authored-model')digest.update(JSON.stringify(results[i],(key,value)=>key==='dataBytes'?undefined:value));if(op==='step')steps++;}}
  return {initializeMs,startupMs:identity.startupMs,collisionResourceCacheHit:identity.collisionResourceCacheHit,bakeMs:performance.now()-start-initializeMs,totalMs:performance.now()-start,phases,steps,bytes,digest:digest.digest('hex')};
 }finally{clearTimeout(timeout);process.kill();}
}
(async()=>{
 const rows=[];for(let repeat=0;repeat<rounds;repeat++)for(let job=0;job<jobs.length;job++)rows.push({repeat,job,...await run(jobs[job])});
 const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)],digests=jobs.map((_,i)=>{const d=new Set(rows.filter(r=>r.job===i).map(r=>r.digest));assert.equal(d.size,1,'repeated native poses differ');return [...d][0];});
 if(arg('--compare'))assert.deepEqual(digests,JSON.parse(fs.readFileSync(arg('--compare'),'utf8')).digests,'native simulation must remain bit-identical');
 const report={capture:hash(fs.readFileSync(capture)),helper:hash(fs.readFileSync(helper)),jobs:jobs.length,rounds,digests,median:{initializeMs:median(rows.map(r=>r.initializeMs)),bakeMs:median(rows.map(r=>r.bakeMs)),totalMs:median(rows.map(r=>r.totalMs))},rows};
 fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2));console.log(JSON.stringify({out,jobs:jobs.length,rounds,median:report.median,bitIdentical:true}));
})().catch(e=>{console.error(e);process.exitCode=1;});
