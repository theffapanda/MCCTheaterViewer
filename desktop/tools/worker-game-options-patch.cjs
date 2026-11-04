'use strict';
// Expose the film's saved game options as replay.gameOptions. MCC flmh v10.1
// places game_options at chunk+0x120 (header constructor 0xa69c): +0 game mode,
// +1 simulation (copied to TLS game globals+0x11 by EEABC; the film-start path
// H3EK 1402422B2 replaces only playback word +0x150), +0x15F8 variant engine.
// Replicated corpse corrections (selector 57A24) depend on simulation and on
// whether the engine is Forge; see docs/death-airborne-handoff-trace-2026-10-23.md.
function patchWorkerGameOptions(input){
 const eol=input.includes('\r\n')?'\r\n':'\n';
 let source=input.replaceAll('\r\n','\n');
 const replaceOnce=(needle,replacement)=>{
  if(source.includes(replacement))return;
  if(!source.includes(needle)||source.indexOf(needle)!==source.lastIndexOf(needle))throw Error('Game options worker adapter changed');
  source=source.replace(needle,replacement);
 };
 const reader="(bytes=>{for(let p=0;p+12<=bytes.length;){const tag=bytes.toString('ascii',p,p+4),size=tag==='flmd'?bytes.readUInt32LE(p+4):bytes.readUInt32BE(p+4);"+
  "if(size<12||p+size>bytes.length)return null;"+
  "if(tag==='flmh'){if(size!==0xfc80||bytes.readUInt16BE(p+8)!==10||bytes.readUInt16BE(p+10)!==1)return null;const o=p+0x120;"+
  // Machines/players as H3EK 1403685B0 applies them to players globals (read by
  // E3538/ED1CC for correction authority): valid mask +0xD70, local exists
  // +0xDDA, local identifier +0xDDB; players +0x1F0 stride 0xB8, machine +8, UTF-16 name +0x18.
  "const id=q=>bytes.subarray(q,q+6).toString('hex'),players=[];"+
  "for(let i=0;i<16;i++){const q=o+0x1f0+i*0xb8;if(!bytes.readUInt32LE(q))continue;players.push({index:i,name:bytes.toString('utf16le',q+0x18,q+0x38).replace(/\\0.*$/s,''),machineIdentifier:id(q+8)});}"+
  "return {gameMode:bytes[o],gameSimulation:bytes[o+1],gameEngine:bytes.readInt32LE(o+0x15f8),machineValidMask:bytes.readUInt32LE(o+0xd70),localMachineExists:bytes[o+0xdda]!==0,localMachineIdentifier:id(o+0xddb),players,source:{container:'flmh',fileOffset:o,simulationFileOffset:o+1,engineFileOffset:o+0x15f8,machinesFileOffset:o+0xd70,playersFileOffset:o+0x1f0,layout:'mcc-halo3-flmh-v10.1'}};}"+
  "if(tag==='_eof')break;p+=size;}return null;})(bytes)";
 replaceOnce("deathContext:readDeathContext(bytes),","deathContext:readDeathContext(bytes),gameOptions:"+reader+",");
 replaceOnce("gameVariant: manifest.gameVariant ?? null,","gameVariant: manifest.gameVariant ?? null,\n    gameOptions: manifest.gameOptions ?? null,");
 return source.replaceAll('\n',eol);
}
module.exports={patchWorkerGameOptions};
