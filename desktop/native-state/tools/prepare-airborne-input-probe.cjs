const fs=require('fs'),path=require('path'),crypto=require('crypto');
// Run from repository root; creates an isolated diagnostic host. No game or
// sibling-project files are modified. The installed engine hash and every
// observed call target are checked before observers are installed in memory.
const args=process.argv.slice(2),flag=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const source=path.resolve(flag('--source','../MCCTheaterCapture/native-state-recorder')),out=path.resolve(flag('--out','.local-smoke/airborne-inputs-20261103')),dest=path.join(out,'recorder'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
if(dest===source||dest.startsWith(source+path.sep))throw Error('Output must be separate from the source project');
fs.mkdirSync(dest,{recursive:true});
const identities=[];for(const name of fs.readdirSync(source)){const file=path.join(source,name);if(!fs.statSync(file).isFile())continue;const bytes=fs.readFileSync(file);fs.writeFileSync(path.join(dest,name),bytes);identities.push({name,sha256:sha(bytes)});}
const replace=(text,a,b)=>{if(!text.includes(a)||text.indexOf(a)!==text.lastIndexOf(a))throw Error('Expected unique source: '+a);return text.replace(a,b);};
let s=fs.readFileSync(path.join(dest,'NativeStateExport.cpp'),'utf8');
s=replace(s,'List& objects, List& units, List& weapons)', 'List& objects, List& units, List& weapons, List& motors)');
s=replace(s,'        if (unit || type == kWeaponType) {',`        // Diagnostic only: 3D0438 reads signed object+162 offset; 3D0552
        // reads phase at motor+C, target+10, remaining+14 and counter+18.
        if (type == 0) {
            int16_t motorOffset = 0;
            if (Read(object + 0x162, motorOffset) && motorOffset > 0) {
                Element m{datum, {}};
                Put(m.bytes, datum); Put(m.bytes, static_cast<uint16_t>(0)); Put(m.bytes, static_cast<uint16_t>(0x24));
                if (PutRaw(m.bytes, object + motorOffset, 0x24)) motors.push_back(std::move(m));
                else ++readFailures;
            } else ++readFailures;
        }
        if (unit || type == kWeaponType) {`);
s=replace(s,'    List objects, units, weapons;','    List objects, units, weapons, motors;');
s=replace(s,'    BuildObjects(tls, objects, units, weapons);','    BuildObjects(tls, objects, units, weapons, motors);\n    EncodeList(record, Tag("MOTR"), motors, keyframe);');
s=replace(s,'    Put(time, secondsPerTick);',`    Put(time, secondsPerTick);
    // 3D046B..3D0474: actual gravity scalar, not a hard-coded default.
    BYTE* physicsGlobals = nullptr; float gravity = 0;
    if (!Read(tls + 0x130, physicsGlobals) || !physicsGlobals || !Read(physicsGlobals, gravity)) ++readFailures;
    Put(time, gravity);`);
const probe=fs.readFileSync(path.join(__dirname,'airborne-input-probe.inc'),'utf8');
s=replace(s,'bool InstallTickHook() {',probe+'\n\nbool InstallTickHook() {');
s=replace(s,'    tickHookInstalled = InstallTickHook();','    if (!InstallAirborneInputProbe()) { Log("airborne_probe_error", "observer installation failed"); return false; }\n    tickHookInstalled = InstallTickHook();');
s=replace(s,'    CloseChunk();\n    const double seconds', '    CloseChunk();\n    { std::lock_guard<std::mutex> probeLock(airborneProbeMutex); airborneProbe.flush(); }\n    const double seconds');
fs.writeFileSync(path.join(dest,'NativeStateExport.cpp'),s);
let build=fs.readFileSync(path.join(dest,'build.ps1'),'utf8').replace('C:\\Program Files\\Microsoft Visual Studio\\2022\\Community','C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools');fs.writeFileSync(path.join(dest,'build.ps1'),build);
let reader=fs.readFileSync('desktop/native-state/tools/native-state-stream.cjs','utf8');
reader=replace(reader,'secondsPerTick: c.f32() };','secondsPerTick: c.f32(), gravity: s.GTIM.length >= 12 ? c.f32() : null };');
reader=replace(reader,"[['UNIT', 'units', UNIT_FIELDS], ['WEAP', 'weapons', WEAPON_FIELDS]]","[['UNIT', 'units', UNIT_FIELDS], ['WEAP', 'weapons', WEAPON_FIELDS], ['MOTR', 'motors', {program:[0,'i32'], phase:[12,'f32'], target:[16,'f32'], remaining:[20,'f32'], predictionCounter:[24,'i32'], admission:[32,'i32']}]]");
reader=replace(reader,"['OBJS', 'UNIT', 'WEAP', 'EFCT'","['OBJS', 'UNIT', 'WEAP', 'MOTR', 'EFCT'");
fs.writeFileSync(path.join(out,'airborne-state-reader.cjs'),reader);
fs.writeFileSync(path.join(out,'airborne-recorder-source.json'),JSON.stringify({source,identities,modifiedExportSha256:sha(Buffer.from(s)),probeSha256:sha(Buffer.from(probe)),scope:'Diagnostic copy; no production viewer fallback changes; motor values valid as airborne phase only in program 1.'},null,2));
console.log(dest);
