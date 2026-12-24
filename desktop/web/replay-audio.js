/* Map-backed audio scene. Replay clocks, never render counts, own every voice. */
(function(root){
 'use strict';
 const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
 const hash=s=>Array.from(String(s)).reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,2166136261);
 const db=x=>Math.pow(10,(x||0)/20),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 const nativeAudioDll='B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63';
 // H3EK sound\sound_classes.sound_classes (build-F-sound-classes.cjs --check).
 // Cache class data matches it: every packaged scene sound's per-tag limit and
 // priority equal this table. Keyed by the scene className.
 const SOUND_CLASSES={"ProjectileImpact":{"index":0,"perTag":6,"perObject":4,"preemptionMs":100,"flags":0,"priority":3,"attack":[0,0],"distance":[2,15],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-3},"ProjectileDetonation":{"index":1,"perTag":8,"perObject":4,"preemptionMs":200,"flags":0,"priority":7,"attack":[0,0],"distance":[8,50],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-6.0206},"ProjectileFlyby":{"index":2,"perTag":6,"perObject":4,"preemptionMs":100,"flags":0,"priority":3,"attack":[0,0],"distance":[2,10],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-6},"ProjectileDetonationLod":{"index":3,"perTag":4,"perObject":1,"preemptionMs":200,"flags":0,"priority":4,"attack":[15,40],"distance":[45,100],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-6},"WeaponFire":{"index":4,"perTag":8,"perObject":2,"preemptionMs":0,"flags":0,"priority":5,"attack":[0,0],"distance":[3,55],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-9},"WeaponReady":{"index":5,"perTag":4,"perObject":1,"preemptionMs":500,"flags":0,"priority":5,"attack":[0,0],"distance":[1.5,20],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-8},"WeaponReload":{"index":6,"perTag":8,"perObject":2,"preemptionMs":500,"flags":0,"priority":5,"attack":[0,0],"distance":[1.5,20],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-8},"WeaponEmpty":{"index":7,"perTag":4,"perObject":1,"preemptionMs":60,"flags":0,"priority":5,"attack":[0,0],"distance":[1,15],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-6.0206},"WeaponCharge":{"index":8,"perTag":4,"perObject":1,"preemptionMs":500,"flags":0,"priority":5,"attack":[0,0],"distance":[1.5,20],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-6.0206},"WeaponOverheat":{"index":9,"perTag":4,"perObject":1,"preemptionMs":500,"flags":0,"priority":5,"attack":[0,0],"distance":[3,25],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-6.0206},"WeaponIdle":{"index":10,"perTag":4,"perObject":1,"preemptionMs":500,"flags":0,"priority":5,"attack":[0,0],"distance":[1,9],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-8},"WeaponMelee":{"index":11,"perTag":4,"perObject":1,"preemptionMs":500,"flags":0,"priority":5,"attack":[0,0],"distance":[2,20],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-8},"WeaponAnimation":{"index":12,"perTag":4,"perObject":1,"preemptionMs":500,"flags":2048,"priority":5,"attack":[0,0],"distance":[1,9],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-7},"ObjectImpacts":{"index":13,"perTag":4,"perObject":1,"preemptionMs":100,"flags":0,"priority":3,"attack":[0,0],"distance":[3,15],"gainDb":[-30,-12],"doppler":1,"airReverbGain":-9},"ParticleImpacts":{"index":14,"perTag":4,"perObject":1,"preemptionMs":100,"flags":8192,"priority":1,"attack":[0,0],"distance":[1.5,5],"gainDb":[-22,-14],"doppler":1,"airReverbGain":0},"WeaponFireLod":{"index":15,"perTag":8,"perObject":2,"preemptionMs":0,"flags":0,"priority":4,"attack":[3,20],"distance":[35,70],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-9},"Unused1Impacts":{"index":16,"perTag":0,"perObject":0,"preemptionMs":0,"flags":0,"priority":0,"attack":[0,0],"distance":[0,0],"gainDb":[-6,-6],"doppler":1,"airReverbGain":0},"Unused2Impacts":{"index":17,"perTag":0,"perObject":0,"preemptionMs":0,"flags":0,"priority":0,"attack":[0,0],"distance":[0,0],"gainDb":[-6,-6],"doppler":1,"airReverbGain":0},"UnitFootsteps":{"index":18,"perTag":4,"perObject":2,"preemptionMs":200,"flags":0,"priority":3,"attack":[0,0],"distance":[2,10],"gainDb":[-10,-10],"doppler":1,"airReverbGain":-3},"UnitDialog":{"index":19,"perTag":7,"perObject":7,"preemptionMs":100,"flags":544,"priority":9,"attack":[0,0],"distance":[4,45],"gainDb":[-3,-3],"doppler":0,"airReverbGain":-14},"UnitAnimation":{"index":20,"perTag":8,"perObject":2,"preemptionMs":500,"flags":2048,"priority":3,"attack":[0,0],"distance":[2,10],"gainDb":[-11,-11],"doppler":1,"airReverbGain":-6.0206},"UnitUnused":{"index":21,"perTag":0,"perObject":0,"preemptionMs":0,"flags":0,"priority":0,"attack":[0,0],"distance":[0,0],"gainDb":[0,0],"doppler":1,"airReverbGain":0},"VehicleCollision":{"index":22,"perTag":4,"perObject":2,"preemptionMs":400,"flags":0,"priority":8,"attack":[0,0],"distance":[7,25],"gainDb":[-24,-12],"doppler":1,"airReverbGain":-6.0206},"VehicleEngine":{"index":23,"perTag":16,"perObject":8,"preemptionMs":100,"flags":0,"priority":8,"attack":[0,0],"distance":[7,20],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-20},"VehicleAnimation":{"index":24,"perTag":10,"perObject":2,"preemptionMs":500,"flags":0,"priority":4,"attack":[0,0],"distance":[1,9],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-6.0206},"VehicleEngineLod":{"index":25,"perTag":8,"perObject":4,"preemptionMs":100,"flags":0,"priority":4,"attack":[5,15],"distance":[40,75],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-20},"DeviceDoor":{"index":26,"perTag":4,"perObject":1,"preemptionMs":100,"flags":0,"priority":8,"attack":[0,0],"distance":[3,12],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-6.0206},"DeviceUnused0":{"index":27,"perTag":4,"perObject":1,"preemptionMs":100,"flags":0,"priority":2,"attack":[0,0],"distance":[0.9,5],"gainDb":[-6,-6],"doppler":1,"airReverbGain":-6.0206},"DeviceMachinery":{"index":28,"perTag":4,"perObject":4,"preemptionMs":100,"flags":0,"priority":8,"attack":[0,0],"distance":[0.9,5],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-6},"DeviceStationary":{"index":29,"perTag":4,"perObject":1,"preemptionMs":100,"flags":256,"priority":8,"attack":[0,0],"distance":[0.9,5],"gainDb":[-12,-12],"doppler":0,"airReverbGain":-6.0206},"DeviceUnused1":{"index":30,"perTag":0,"perObject":0,"preemptionMs":0,"flags":0,"priority":0,"attack":[0,0],"distance":[0,0],"gainDb":[-6,-6],"doppler":1,"airReverbGain":0},"DeviceUnused2":{"index":31,"perTag":0,"perObject":0,"preemptionMs":0,"flags":0,"priority":0,"attack":[0,0],"distance":[0,0],"gainDb":[-6,-6],"doppler":1,"airReverbGain":0},"Music":{"index":32,"perTag":4,"perObject":4,"preemptionMs":100,"flags":770,"priority":10,"attack":[0,0],"distance":[0.9,5],"gainDb":[0,0],"doppler":0,"airReverbGain":-64},"AmbientNature":{"index":33,"perTag":4,"perObject":4,"preemptionMs":100,"flags":768,"priority":8,"attack":[0,0],"distance":[0.9,5],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-64},"AmbientMachinery":{"index":34,"perTag":4,"perObject":1,"preemptionMs":100,"flags":512,"priority":8,"attack":[0,0],"distance":[0.9,5],"gainDb":[-12,-12],"doppler":1,"airReverbGain":-64},"AmbientStationary":{"index":35,"perTag":4,"perObject":4,"preemptionMs":100,"flags":0,"priority":8,"attack":[0,0],"distance":[0.9,5],"gainDb":[-12,-12],"doppler":0,"airReverbGain":-64},"HugeAss":{"index":36,"perTag":4,"perObject":1,"preemptionMs":100,"flags":512,"priority":8,"attack":[0,0],"distance":[100,300],"gainDb":[-12,-12],"doppler":1,"airReverbGain":0},"ObjectLooping":{"index":37,"perTag":8,"perObject":1,"preemptionMs":100,"flags":0,"priority":3,"attack":[0,0],"distance":[2,10],"gainDb":[-30,-12],"doppler":1,"airReverbGain":-6.0206},"CinematicMusic":{"index":38,"perTag":4,"perObject":4,"preemptionMs":100,"flags":512,"priority":10,"attack":[0,0],"distance":[0.9,5],"gainDb":[-3,-3],"doppler":1,"airReverbGain":-64},"UnknownUnused0":{"index":39,"perTag":4,"perObject":1,"preemptionMs":100,"flags":0,"priority":4,"attack":[0,0],"distance":[0.5,3],"gainDb":[0,0],"doppler":1,"airReverbGain":-64},"UnknownUnused1":{"index":40,"perTag":0,"perObject":0,"preemptionMs":0,"flags":0,"priority":0,"attack":[0,0],"distance":[0,0],"gainDb":[0,0],"doppler":1,"airReverbGain":0},"AmbientFlock":{"index":41,"perTag":4,"perObject":1,"preemptionMs":100,"flags":0,"priority":1,"attack":[0,0],"distance":[0.9,5],"gainDb":[-20,0],"doppler":1,"airReverbGain":-64},"NoPad":{"index":42,"perTag":8,"perObject":4,"preemptionMs":100,"flags":0,"priority":9,"attack":[0,0],"distance":[0.9,5],"gainDb":[-3,-3],"doppler":1,"airReverbGain":-6},"NoPadStationary":{"index":43,"perTag":4,"perObject":1,"preemptionMs":100,"flags":0,"priority":9,"attack":[0,0],"distance":[0.9,5],"gainDb":[-3,-3],"doppler":0,"airReverbGain":-6.0206},"MissionUnused0":{"index":44,"perTag":4,"perObject":4,"preemptionMs":100,"flags":0,"priority":6,"attack":[0,0],"distance":[3,20],"gainDb":[-20,0],"doppler":0,"airReverbGain":-14},"CortanaMission":{"index":45,"perTag":4,"perObject":4,"preemptionMs":100,"flags":648,"priority":6,"attack":[0,0],"distance":[3,20],"gainDb":[-3,-3],"doppler":0,"airReverbGain":-64},"CortanaGravemindChannel":{"index":46,"perTag":4,"perObject":4,"preemptionMs":100,"flags":648,"priority":10,"attack":[0,0],"distance":[30000,30000],"gainDb":[-6,-6],"doppler":0,"airReverbGain":-6},"MissionDialog":{"index":47,"perTag":4,"perObject":4,"preemptionMs":100,"flags":648,"priority":10,"attack":[0,0],"distance":[4,45],"gainDb":[-3,-3],"doppler":0,"airReverbGain":-26},"CinematicDialog":{"index":48,"perTag":4,"perObject":4,"preemptionMs":100,"flags":648,"priority":10,"attack":[0,0],"distance":[500,500],"gainDb":[-3,-3],"doppler":0,"airReverbGain":-26},"ScriptedCinematicFoley":{"index":49,"perTag":4,"perObject":4,"preemptionMs":100,"flags":512,"priority":9,"attack":[0,0],"distance":[0.9,5],"gainDb":[-6,-6],"doppler":1,"airReverbGain":-64},"GameEvent":{"index":50,"perTag":4,"perObject":1,"preemptionMs":100,"flags":768,"priority":8,"attack":[0,0],"distance":[3,20],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-64},"Ui":{"index":51,"perTag":4,"perObject":1,"preemptionMs":100,"flags":769,"priority":8,"attack":[0,0],"distance":[3,20],"gainDb":[-15,-15],"doppler":1,"airReverbGain":-64},"Test":{"index":52,"perTag":16,"perObject":16,"preemptionMs":100,"flags":512,"priority":0,"attack":[0,0],"distance":[1,1000],"gainDb":[-9,-9],"doppler":1,"airReverbGain":0},"MultilingualTest":{"index":53,"perTag":16,"perObject":16,"preemptionMs":100,"flags":512,"priority":0,"attack":[0,0],"distance":[1,1000],"gainDb":[-9,-9],"doppler":1,"airReverbGain":0}};
 // The class fields SOUND_CLASSES leaves out (build-sound-class-propagation.cjs --check):
 // propagation (+10..+2C air/underwater reverb gain, direct path gain, base obstruction and
 // occlusion), +7C cortana channel occlusion factor, +80 doppler factor, +84 stereo playback
 // type (0 first person, 1 ambient), +88 transmission multiplier, +8C/+90 max bends.
 const SOUND_CLASS_PROPAGATION={"ProjectileImpact":{"air":{"reverbGain":-3,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"ProjectileDetonation":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":3,"obstructionMaxBend":0,"occlusionMaxBend":0},"ProjectileFlyby":{"air":{"reverbGain":-6,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"ProjectileDetonationLod":{"air":{"reverbGain":-6,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponFire":{"air":{"reverbGain":-9,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":3,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponReady":{"air":{"reverbGain":-8,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponReload":{"air":{"reverbGain":-8,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponEmpty":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponCharge":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponOverheat":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponIdle":{"air":{"reverbGain":-8,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponMelee":{"air":{"reverbGain":-8,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponAnimation":{"air":{"reverbGain":-7,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"ObjectImpacts":{"air":{"reverbGain":-9,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"ParticleImpacts":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"WeaponFireLod":{"air":{"reverbGain":-9,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"Unused1Impacts":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-3,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"Unused2Impacts":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"UnitFootsteps":{"air":{"reverbGain":-3,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"UnitDialog":{"air":{"reverbGain":-14,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":0,"transmission":3,"obstructionMaxBend":0,"occlusionMaxBend":0},"UnitAnimation":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"UnitUnused":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"VehicleCollision":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"VehicleEngine":{"air":{"reverbGain":-20,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":3,"obstructionMaxBend":0,"occlusionMaxBend":0},"VehicleAnimation":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"VehicleEngineLod":{"air":{"reverbGain":-20,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":3,"obstructionMaxBend":0,"occlusionMaxBend":0},"DeviceDoor":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"DeviceUnused0":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-3,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"DeviceMachinery":{"air":{"reverbGain":-6,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":1,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"DeviceStationary":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":1,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"DeviceUnused1":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"DeviceUnused2":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"Music":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":0,"doppler":0,"stereoPlayback":1,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"AmbientNature":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":1,"transmission":7,"obstructionMaxBend":0,"occlusionMaxBend":0},"AmbientMachinery":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":1,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"AmbientStationary":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":1,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"HugeAss":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":10,"obstructionMaxBend":0,"occlusionMaxBend":0},"ObjectLooping":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":5,"obstructionMaxBend":0,"occlusionMaxBend":0},"CinematicMusic":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":0,"doppler":1,"stereoPlayback":1,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"UnknownUnused0":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"UnknownUnused1":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"AmbientFlock":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"NoPad":{"air":{"reverbGain":-6,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":0,"doppler":1,"stereoPlayback":0,"transmission":3,"obstructionMaxBend":0,"occlusionMaxBend":0},"NoPadStationary":{"air":{"reverbGain":-6.0206,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-21,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":0,"transmission":3,"obstructionMaxBend":0,"occlusionMaxBend":0},"MissionUnused0":{"air":{"reverbGain":-14,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-3,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"CortanaMission":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"CortanaGravemindChannel":{"air":{"reverbGain":-6,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":0,"doppler":0,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"MissionDialog":{"air":{"reverbGain":-26,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-3,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"CinematicDialog":{"air":{"reverbGain":-26,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":-3,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":0,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"ScriptedCinematicFoley":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":1,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"GameEvent":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":1,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"Ui":{"air":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":-64,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"Test":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0},"MultilingualTest":{"air":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"underwater":{"reverbGain":0,"directPathGain":0,"baseObstruction":0,"baseOcclusion":0},"cortanaOcclusionFactor":15,"doppler":1,"stereoPlayback":0,"transmission":1,"obstructionMaxBend":0,"occlusionMaxBend":0}};
 // H3EK sound\sound_mix (same tool, --mix): the global mix 1801D4AF8 copies to 18214F4F4.
 const NATIVE_SOUND_MIX={"firstPersonLeft":[0,-2],"firstPersonMiddle":[0,0],"firstPersonRight":[-2,0],"firstPersonSurround":[0,-64],"ambientSurround":[0,-6],"monoUnspatializedDb":-6,"stereoTo3dDb":-6,"rearSurroundToFrontStereoDb":-9,"surroundCenter":[-6,0],"stereoCenter":[-6,-10],"stereoUnspatializedDb":-6,"leftRightBleed":0.03};
 // halo3.dll 180181E34 via 1800AF6D4, bounds from 1800AF608. A playback
 // field <= 0 takes the class value (tag_test 140514A30 sets bits 0..3:
 // don't-play, attack, minimum, maximum). Inside attack the curve mirrors
 // around maximum distance. Amplitude; 1800AE3DF converts with 180177BB0
 // (20*log10, floor -64 dB).
 function nativeFalloff(a,b,x){
  const f=Math.fround,eps=f(1e-4);let t;
  if(Math.abs(b-a)>=eps)t=f(f(x-b)/f(a-b));else t=b>x?1:0;
  t=clamp(t,0,1);const x2=Math.max(x,eps),a2=Math.max(a,eps),den=a>x2?a:x2;
  return f(f(a2/den)*t);
 }
 // Sound environments (reverb). Listener cluster: structure BSP collision lookup (acoustics.json
 // bsps[].clusterLookup: plane/node tree -> leaf -> cluster) -> cluster BackgroundSoundEnvironmentIndex
 // -> scenario acoustics palette -> sound_environment. The engine turns it into XAudio2 reverb
 // parameters (nativeI3dl2FromEnvironment -> nativeReverbParameters, exact) for a mono reverb fed
 // by mono per-voice sends (Mixer.reverbSend). MCC's XAudio2 reverb is linear time-invariant
 // once its parameters are applied (native-audio-reference: convolution error < 1e-7), so an
 // impulse response rendered by it (setNativeReverbImpulses) is exact. Without one, the viewer's
 // stand-in below is used: built from the I3DL2 parameter definitions (room / room HF level,
 // reflections and late levels and delays, LF decay time, HF decay ratio at the HF reference);
 // diffusion and density are not modelled. HaloPrototype.soundEnvironments=false turns it off.
 function acousticsClusterAt(acoustics,point){
  if(!point||!Array.isArray(acoustics?.bsps))return null;
  for(const bsp of acoustics.bsps){
   const look=bsp.clusterLookup;if(!look?.nodes?.length||!look.planes?.length)continue;
   let child=['Node',0];
   for(let guard=0;child?.[0]==='Node'&&guard<8192;guard++){const node=look.nodes[child[1]];if(!node)return null;const p=look.planes[node[0]];child=p[0]*point[0]+p[1]*point[1]+p[2]*point[2]-p[3]>=0?node[1]:node[2];}
   if(child?.[0]!=='Leaf')continue;
   const cluster=look.leafClusters?.[child[1]];if(!(cluster>=0)||!bsp.clusters?.[cluster])continue;
   return {bsp:bsp.index,cluster,acoustics:bsp.clusters[cluster].acoustics};
  }
  return null;
 }
 function soundEnvironmentAt(acoustics,point){
  const hit=acousticsClusterAt(acoustics,point);if(!hit||!(hit.acoustics>=0))return {cluster:hit,environment:null,name:null};
  const entry=acoustics.acousticsPalette?.[hit.acoustics],name=entry?.reverb?.environment||null;
  return {cluster:hit,name,environment:name?acoustics.environments?.[name]||null:null,interpolationSpeed:entry?.reverb?.interpolationSpeed??0};
 }
 // Stereo impulse response for one environment. Level of each part relative to the dry signal:
 // reflections = room + reflections dB from the reflections delay; late = room + reverb dB from
 // reflections delay + reverb delay, decaying 60 dB in decay time (LF) and decay time x HF ratio
 // above the HF reference; room HF lowers the wet HF. Diffusion and density are not modelled
 // (full echo density).
 function soundEnvironmentImpulse(context,e,seed,channels=2){
  const sr=context.sampleRate,lin=v=>Math.pow(10,(Number.isFinite(v)?v:0)/20);
  const reflectionsDelay=clamp(e.reflectionsDelay||0,0,.3),reverbDelay=clamp(e.reverbDelay||0,0,.1),decay=clamp(e.decayTime||1,.1,20),hfDecay=decay*clamp(e.decayHfRatio||1,.1,2);
  const lateStart=Math.floor(sr*(reflectionsDelay+reverbDelay)),reflStart=Math.floor(sr*reflectionsDelay),length=lateStart+Math.ceil(sr*decay*1.2)+1;
  const buffer=context.createBuffer(channels,length,sr),room=lin(e.roomDb),hf=lin(e.roomHfDb);
  const coefficient=Math.exp(-2*Math.PI*clamp(e.hfReference||5000,20,sr/2-1)/sr);
  let s=(seed>>>0)||1;const rnd=()=>{s=Math.imul(s,1664525)+1013904223>>>0;return s/2147483648-1;};
  for(let ch=0;ch<channels;ch++){
   const d=buffer.getChannelData(ch),reflections=new Float32Array(length);
   // Reflections: a diffuse burst between the first reflection and the start of the late part.
   const span=Math.max(1,lateStart-reflStart),reflectionLevel=room*lin(e.reflectionsDb)/Math.sqrt(span);
   for(let i=reflStart;i<lateStart;i++)reflections[i]=rnd()*reflectionLevel;
   // Late reverb: noise with energy normalised to the late level, LF/HF decays split at the HF reference.
   const lateLevel=room*lin(e.reverbDb),lfRate=6.907755/(decay*sr),hfRate=6.907755/(hfDecay*sr),norm=Math.sqrt(2*lfRate);
   let lp=0;
   for(let i=lateStart;i<length;i++){
    const t=i-lateStart,n=rnd();
    lp=coefficient*lp+(1-coefficient)*n;const high=n-lp;
    d[i]=(lp*Math.exp(-lfRate*t)+high*hf*Math.exp(-hfRate*t))*lateLevel*norm;
   }
   // Room HF also applies to the reflections.
   let rl=0;for(let i=reflStart;i<lateStart;i++){const x=reflections[i];rl=coefficient*rl+(1-coefficient)*x;d[i]+=rl+(x-rl)*hf;}
  }
  return buffer;
 }
 function nativeDistanceGain(d,bounds){
  const [dontPlay,attack,min,max]=bounds;if(!Number.isFinite(d))return 0;
  const g=d>=attack?nativeFalloff(min,max,d):nativeFalloff(max-attack,max-dontPlay,max-d);
  return g>0?Math.max(db(-64),Math.min(1,g)):0;
 }
 function nativeDistanceBounds(c){
  const cls=SOUND_CLASSES[c.className],r=c.range||[];
  const pick=(v,k)=>Number.isFinite(v)&&v>0?v:k;
  // Extractor acoustics (mcc-acoustics/v1): cache playback distances with
  // the field-disable bits (bit n set -> class value, tag_test 140514A30).
  const p=c.playbackDistances;
  if(p&&Number.isInteger(p.fieldDisableFlags)&&cls){
   const f=(bit,raw,k)=>(p.fieldDisableFlags>>bit)&1?k:raw;
   return [f(0,p.dontPlayDistance,cls.attack[0]),f(1,p.attackDistance,cls.attack[1]),f(2,p.minimumDistance,cls.distance[0]),f(3,p.maximumDistance,cls.distance[1])];
  }
  // Packaged scenes carry resolved min/max; tag don't-play/attack are not
  // packaged, so the class value is used (exact whenever the tag field is 0).
  return [pick(c.dontPlayDistance,cls?.attack[0]??0),pick(c.attackDistance,cls?.attack[1]??0),pick(r[0],cls?.distance[0]??1),pick(r[1],cls?.distance[1]??30)];
 }
 // halo3.dll 1800ACDF8: class priority + 2 within 4 wu, + 1 within 100 wu,
 // capped at 8, unless the class is >= 8 or "don't promote priority by
 // proximity" (flags bit 13).
 function nativeEffectivePriority(className,distance){
  const cls=SOUND_CLASSES[className];let p=cls?.priority??0;
  if(p<8&&!(cls.flags&0x2000)){const d=Math.trunc(distance);if(d<4)p+=2;else if(d<100)p+=1;if(p>8)p=8;}
  return p;
 }
 // halo3.dll 1800ACE68 (per-source byte +B8 comparison not modelled).
 function nativeBeats(newClass,newDistance,newTag,oldClass,oldDistance,oldTag){
  const a=nativeEffectivePriority(newClass,newDistance),b=nativeEffectivePriority(oldClass,oldDistance);
  if(a!==b)return a>b;return oldDistance>newDistance;
 }
 // halo3.dll 1800ACCE8: preempt the oldest same-tag voice whose age is at
 // least the class preemption time; none -> the new voice is refused
 // (1800ACABF). Ages are sound-clock milliseconds.
 function nativePreemptionVictim(candidates,nowMs,preemptionMs){
  let best=null,bestAge=0;
  for(const v of candidates){const age=nowMs-v.startMs;if(age>=preemptionMs&&age>bestAge){best=v;bestAge=age;}}
  return best;
 }
 // halo3.dll 180171D98: LCG seed*0x19660D+0x3C6EF35F, index=((seed>>16)*n)>>16,
 // played-mask shuffle bag; a full bag resets to just the last permutation.
 // Looping-sound detail schedule (tag_test 14051732F at loop start,
 // 1405187C0 per update): "start immediately with loop" (flags bit 2) plays
 // at the start, else the first play waits lo+r*(hi-lo) s; each play
 // reschedules trunc(now_ms + (lo+r*(hi-lo))*1000). r=(LCG seed>>16)/65535
 // (140FA4A98). Native seed is the global sound RNG (approximate here).
 // Period [0,0] is reset at tag build (14050771E) to the sound duration;
 // packaged scenes carry no such rows, so they are skipped.
 function nativeDetailSchedule(detail,firstClock,lastClock,rate,seed){
  const [lo,hi]=detail.period||[0,0];if(!(hi>0||lo>0))return [];
  const f=Math.fround,draw=()=>{seed.value=(Math.imul(seed.value,0x19660D)+0x3C6EF35F)>>>0;return f(f(f(f(seed.value>>>16)*f(1/65535))*f(hi-lo))+lo);};
  const toMs=c=>c/rate*1000,toClock=ms=>ms/1000*rate,out=[];
  let next=/StartImmediatelyWithLoop/.test(String(detail.flags||''))?toMs(firstClock):Math.trunc(toMs(firstClock)+f(draw()*1000));
  while(toClock(next)<lastClock&&out.length<10000){out.push(toClock(next));next=Math.trunc(next+f(draw()*1000));}
  return out;
 }
 // Native announcer path (MCC halo3.dll b209d845). The response handler 18011B6E8 picks the
 // sound and its delay (+0x2C seconds -> ticks) and calls 1801DB78C(sound, delay, event, queued):
 //  - repeat check: event hash (((type<<8 ^ +1C)<<4 ^ +14)<<4 ^ +18) ^ +10 ^ category; 4 recent
 //    entries (hash, 4 played sounds, time). A same-hash entry younger than ticks(0.9) is reused
 //    (its time refreshed), else the oldest is replaced and cleared. A sound already listed, or no
 //    free slot, is suppressed - except category 0 events 20/21 (respawn countdown) always play.
 //  - not queued: plays at once (158244), the delay is not used.
 //  - queued: global FIFO of 5 {sound, enqueue time, delay}; if full, the expiry pass runs, then a
 //    still-full queue drops the sound.
 // Each game-engine update (1800FD418 calls 1801DBA10 before that tick's event dispatch):
 //  expiry 1801DB954 removes entries not playing whose now - enqueue + delay >= ticks(5.0); then
 //  only the head advances: delay -= 1, the sound starts when it reaches -1; a started head is
 //  popped once its playing flag is clear.
 // Unknown input: the flag clear (other user 1800FA754, untraced) is read as "the sample ended".
 // No priority or preemption exists on this path (F-15, traced 2026-10-25): 18011B6E8 passes only
 // (sound [+0x40+16*lang], delay ticks(+0x2C), event, flags +0x30 bit 0) at 18011BAEF; 1801DB78C
 // reads none of the response's display priority / sub priority; the ready-event comparator
 // 18011B268 orders by time and event +0x10 only. The vtable +0x320 calls (1800F7BA3, 1800F7CC3,
 // 1801F1EE3) go to the MCC host interface [180A3CAB8], not to an announcer queue.
 // ticks() is 1800F3A88 (round). The repeat table and FIFO are per machine. Reconstructing
 // a separate schedule for each viewed player is viewer policy, not a traced theater rule.
 const ANNOUNCER_UNRESOLVED=Object.freeze([
  'playing-flag clear 1800FA754 untraced; selected sample duration substitutes for completion',
  'per-viewed-player queue reconstruction is viewer policy; native theater ownership untraced',
  'sample permutation seed and global draw order remain approximate'
 ]);
 function nativeAnnouncerEventHash(category,type,causePlayer,causeTeam,effectPlayer,effectTeam){
  return ((((((type<<8)^effectTeam)<<4)^causeTeam)<<4)^effectPlayer^causePlayer^category)>>>0;
 }
 function nativeAnnouncerSchedule(cues,rate){
  const ticks=s=>Math.round(s*rate),window=ticks(.9),expiry=ticks(5),out=new Map();
  const items=cues.filter(c=>c.announcer).map(c=>({c,t:Math.round(c.announcer.dispatchClock),delay:Math.max(0,Math.round(c.announcer.delayTicks||0)),dur:Math.max(0,c.end-c.start)}))
   .sort((a,b)=>a.t-b.t||a.c.order-b.c.order||a.c.id.localeCompare(b.c.id));
  const recent=Array.from({length:4},()=>({hash:null,sounds:[-1,-1,-1,-1],time:0})),queue=[];
  const playing=(q,t)=>q.start!=null&&t<q.end;
  const expire=t=>{for(let i=0;i<queue.length;){const q=queue[i];if(!playing(q,t)&&t-q.enq+q.delay>=expiry){if(q.start==null)out.set(q.item.c.id,{dropped:'expired'});queue.splice(i,1);}else i++;}};
  const update=t=>{
   expire(t);if(!queue.length)return;const head=queue[0];
   if(head.delay>=0){head.delay--;if(head.delay===-1){head.start=t;head.end=t+head.item.dur;out.set(head.item.c.id,{start:t,end:head.end,path:'queued'});}}
   else if(!playing(head,t))queue.shift();
  };
  const repeat=(item,t)=>{
   const a=item.c.announcer,h=a.eventHash,sound=item.c.soundTag;if(h==null)return true;
   let index=-1,fresh=true,best=-1,bestAge=-1;
   for(let i=0;i<4;i++){const r=recent[i],age=t-r.time;if(r.hash===h&&age<window){index=i;fresh=false;break;}if(age>bestAge){best=i;bestAge=age;}}
   if(index<0)index=best;const r=recent[index];r.time=t;if(fresh){r.hash=h;r.sounds=[-1,-1,-1,-1];}
   let play=false;for(let i=0;i<4;i++){if(r.sounds[i]===sound)break;if(r.sounds[i]===-1){r.sounds[i]=sound;play=true;break;}}
   return play||a.bypassRepeat;
  };
  let i=0,t=items.length?items[0].t:0;
  while(i<items.length||queue.length){
   update(t);
   for(;i<items.length&&items[i].t===t;i++){
    const item=items[i];
    if(!repeat(item,t)){out.set(item.c.id,{dropped:'repeat'});continue;}
    if(!item.c.announcer.queued){out.set(item.c.id,{start:t,end:t+item.dur,path:'immediate'});continue;}
    if(queue.length>=5)expire(t);
    if(queue.length<=4)queue.push({item,enq:t,delay:item.delay,start:null,end:null});else out.set(item.c.id,{dropped:'queue-full'});
   }
   t=!queue.length&&i<items.length?Math.max(t+1,items[i].t):t+1;
  }
  return out;
 }
 // Game-engine event recipient (tag_test 14037BFE0 -> 14037BAD0 -> 14037BBC0).
 // Event: +0C target player (set -> only that player), +10 cause player,
 // +14 cause team, +18 effect player, +1C effect team (film payload field0c..
 // field1c). Per local player the audiences are tried in order cause player
 // (0), effect player (2), cause team (1), effect team (3), all (4); the first
 // response row with that audience whose required field (+18: 1 cause player,
 // 2 cause team, 3 effect player, 4 effect team) is present and whose excluded
 // audience (+1A, same enum) does not contain the player is used.
 // viewer=null is the no-local-player case (only "all" can match).
 function nativeEventResponse(rows,event,viewer){
  if(!Array.isArray(rows))return null;
  if(event.target!==null&&(!viewer||viewer.slot!==event.target))return null;
  const present={0:true,1:event.cause!==null,2:event.causeTeam!==null,3:event.effect!==null,4:event.effectTeam!==null};
  const is={0:!!viewer&&viewer.slot===event.cause,1:!!viewer&&viewer.team!=null&&viewer.team===event.causeTeam,2:!!viewer&&viewer.slot===event.effect,3:!!viewer&&viewer.team!=null&&viewer.team===event.effectTeam};
  const excluded={0:false,1:is[0],2:is[1],3:is[2],4:is[3]};
  for(const [audience,match]of [[0,is[0]],[2,is[2]],[1,is[1]],[3,is[3]],[4,true]]){
   if(!match)continue;const row=rows.find(r=>r.audience===audience&&present[r.required]&&!excluded[r.excluded]);if(row)return row;
  }
  return null;
 }
 // Native source object (+10h): unit track, vehicle or equipment lifetime.
 function voiceObject(c){return c.trackId??c.vehicleId??c.equipmentLifetime??null;}
 function nativePermutationIndex(count,bag,seed,deterministic=false){
  const all=count>=32?0xffffffff:(1<<count)-1,last=deterministic?-1:bag.last;
  let index=0;
  for(;;){
   seed.value=(Math.imul(seed.value,0x19660D)+0x3C6EF35F)>>>0;index=Math.imul(seed.value>>>16,count)>>>16;
   if(((~bag.mask)&all)===0){bag.mask=count>1&&last>=0?(1<<last)>>>0:0;}
   if(bag.mask&(1<<index))continue;
   bag.mask=(bag.mask|(1<<index))>>>0;break;
  }
  // skip-fraction draw (second LCG step); skip fraction 0 always accepts.
  seed.value=(Math.imul(seed.value,0x19660D)+0x3C6EF35F)>>>0;
  if(!deterministic)bag.last=index;
  return index;
 }
 // 0xA8B4C -> 0x177940 mode 1 interpolates amplitude between authored
 // class + sound-scale dB bounds. The object-function value is not amplitude.
 function nativeFunctionGainDb(bounds,value){
  if(!Array.isArray(bounds)||bounds.length!==2||!bounds.every(Number.isFinite)||!Number.isFinite(value))return null;
  const f=Math.fround,amplitude=x=>f(Math.exp(f(f(f(x)/20)*f(Math.LN10)))),a=amplitude(bounds[0]),b=amplitude(bounds[1]);
  const result=f(a+f(f(b-a)*f(clamp(value,0,1))));
  return result>0?clamp(f(f(Math.log10(clamp(result,0,1)))*20),-64,0):-64;
 }
 // 0xAF1F4 uses resolved fade-out/fade-in clocks, the stored initial dB,
 // and mode 0/1/2. Keep those native inputs instead of guessing fade phase.
 function nativeFadeGain(f,clock){
  if(f.disabled===true)return 1;
  const t=f.inClock===f.outClock?(clock<f.inClock?1:0):clamp((clock-f.outClock)/(f.inClock-f.outClock),0,1);
  const a=db(f.outClock<f.inClock?f.initialDb:-64),b=db(f.outClock<f.inClock?0:f.initialDb);
  const p=f.mode===0?t:f.mode===1?(b>a?Math.sqrt(t):Math.sqrt(1-t)):(b>a?1-Math.sqrt(1-t):1-Math.sqrt(t));
  return clamp(a+(b-a)*p,db(-64),1);
 }
 function nativeEnvelopeAt(c,clock,order=Infinity){const f=at(c.nativeFades||[],clock,order);return f?nativeFadeGain(f,clock):1;}
 // 140319530 stores the fade length as truncated milliseconds; 140314410
 // resolves it against the next sound clock, one millisecond later.
 const fadeClocks=(seconds,rate)=>(Math.trunc(Math.fround(Math.fround(seconds)*1000))+1)/1000*rate;
 // Attached looping-sound track fades (tag_test 140519AFC start, 140519BF7
 // stop): a new track sound fades in from -64 dB (mode 1); a stopped track
 // with "fade out at stop" fades from its current gain (mode 2), else ends.
 function equipmentLoopFades(track,start,end,rate){
  const flags=String(track.flags||''),fadeIn=/FadeInAtStart/.test(flags)?{key:start,outClock:start[0],inClock:start[0]+fadeClocks(track.fadeIn,rate),initialDb:-64,mode:1}:{key:start,disabled:true};
  if(!end)return {fades:[fadeIn],end:[Infinity,Infinity]};
  if(!/FadeOutAtStop/.test(flags))return {fades:[fadeIn],end};
  const current=nativeFadeGain(fadeIn,end[0]),initialDb=clamp(20*Math.log10(Math.max(current,1e-6)),-64,0);
  const out={key:end,inClock:end[0],outClock:end[0]+fadeClocks(track.fadeOut,rate),initialDb,mode:2};
  return {fades:[fadeIn,out],end:[out.outClock,Infinity]};
 }
 // Root-node attachment markers (build-equipment-audio.cjs) are object-space
 // offsets (x forward, y left, z up) rotated by the recorded orientation.
 function equipmentPosition(c,clock,order){
  const p=position({positions:c.equipmentPositions},clock,order)||c.equipmentPlacement?.slice()||null;
  if(!p||!c.equipmentMarker)return p;
  const r=at(c.equipmentOrientations||[],clock,order)||c.equipmentPlacementOrientation;if(!r?.forward||!r.left||!r.up)return null;
  const m=c.equipmentMarker;return p.map((v,i)=>v+r.forward[i]*m[0]+r.left[i]*m[1]+r.up[i]*m[2]);
 }
 function nativeSourcePosition(c,clock,order){const row=at(c.nativeSourcePositions||[],clock,order);return row&&compare([clock,order],row.validUntil)<0?row.position.slice():null;}
 function at(rows,clock,order=Infinity,key=r=>r.key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1,k=key(rows[m]);if(k[0]<clock||k[0]===clock&&k[1]<=order)lo=m+1;else hi=m;}return rows[lo-1];}
 function position(track,clock,order=Infinity){
  const rows=track?.positions||[],a=at(rows,clock,order,r=>r);if(!a||a[7])return null;
  return a.slice(3,6);
 }
 function pillAxis(rotation){
  const yaw=rotation?.YawValue||0,pitch=rotation?.PitchValue||0,roll=rotation?.RollValue||0;
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
  return [cy*sp*cr+sy*sr,sy*sp*cr-cy*sr,cp*cr];
 }
 // An occupied engine is a viewer reconstruction. The movie carries unit
 // parent state, but does not supply accepted engine function/RPM values.
 // Never promote seat-event requests or vehicle movement into occupancy.
 function vehicleEngineIntervals(replay,scene){
  const film=replay.vehicles;if(film?.schema!=='halo3-film-vehicles/v1'||film.mapSha256!==scene.mapHash||film.filmSha256!==replay.film?.sha256)return [];
  const spans=[];
  for(const track of replay.tracks){
   const rows=track.attachments||[];
   for(const [i,row]of rows.entries()){
    const parent=row.unitParent;if(!parent?.present)continue;
    const datum=typeof parent.datum==='number'?parent.datum.toString(16).padStart(8,'0'):parent.datum;
    const vehicle=film.vehicles.find(v=>v.datum===datum&&compare(v.start,row.key)<=0&&(!v.end||compare(row.key,v.end)<0));
    if(!vehicle||!scene.vehicles?.[vehicle.tagIndex]?.driverSeats.includes(parent.seat))continue;
    const start=compare(row.key,track.start)<0?track.start:row.key;
    const ends=[rows[i+1]?.key,track.end,vehicle.end,[replay.lastClock,Infinity]].filter(Boolean).sort(compare),end=ends[0];
    if(compare(start,end)<0&&end[0]>start[0])spans.push({vehicle,start,end,sourceBit:row.sourceBit});
   }
  }
  spans.sort((a,b)=>a.vehicle.id.localeCompare(b.vehicle.id)||compare(a.start,b.start));
  const merged=[];
  for(const span of spans){const prior=merged[merged.length-1];if(prior?.vehicle.id===span.vehicle.id&&compare(span.start,prior.end)<=0){if(compare(span.end,prior.end)>0)prior.end=span.end;}else merged.push({...span});}
  return merged;
 }
 function vehicleSourcePosition(c,clock,order){
  const parent=at(c.vehicleParents,clock,order);
  // Attached turrets need a parent-node pose; the existing visible timeline
  // provides that reconstructed transform when it is available.
  const visible=root.HaloVisibleVehicleTimeline;
  if(visible){const frame=visible.sample(clock,order);if(frame.mapSha256===c.vehicleMapHash)return frame.instances.find(v=>v.id===c.vehicleId)?.position?.slice()||null;}
  if(parent?.parent)return null;
  const row=at(c.vehiclePositions,clock,order);
  if(row?.position)return row.position.saturated?null:row.position.xyz.slice();
  return c.vehiclePlacement?.slice()||null;
 }
 // halo3.dll 1800AD058 / 180178636: source cents = lerp(sound scale pitch
 // modifier bounds, source scale) + source pitch offset (float math).
 function nativeSourceCents(sound,scale,offset=0){
  const b=sound?.pitchModifierBounds,f=Math.fround;if(!Array.isArray(b)||b.length!==2||!b.every(Number.isFinite)||!Number.isFinite(scale))return null;
  return f(f(f(f(b[1]-b[0])*f(scale))+b[0])+f(offset||0));
 }
 // halo3.dll 180171ACC: keep the preferred range while cents lie inside its
 // max-gain bounds; else the first usable range whose max-gain bounds hold
 // cents; else the minimum signed distance outside its bend bounds (seed
 // FLT_MAX 180847578, strict less-than keeps the earliest tie).
 function nativePitchRangeIndex(ranges,cents,preferred=-1,usable=()=>true){
  if(!Array.isArray(ranges)||!Number.isFinite(cents))return -1;
  const inside=r=>Array.isArray(r?.maxGainPitchBounds)&&cents>=r.maxGainPitchBounds[0]&&r.maxGainPitchBounds[1]>=cents;
  if(preferred>=0&&preferred<ranges.length&&inside(ranges[preferred])&&usable(ranges[preferred],preferred))return preferred;
  let best=-1,distance=3.4028234663852886e38;
  for(const [i,r]of ranges.entries()){
   if(!usable(r,i)||!Array.isArray(r.bendBounds))continue;if(inside(r))return i;
   const d=Math.fround(cents>r.bendBounds[1]?cents-r.bendBounds[1]:r.bendBounds[0]-cents);if(distance>d){distance=d;best=i;}
  }
  return best;
 }
 // halo3.dll 1800AD10C/180176914: playback pitch = expf((cents-natural)/1200*ln2)
 // (1808474AC=1200, 180846DA0=ln2, IAT 1806FA8B0=expf).
 function nativePitchRatio(cents,naturalPitch){
  if(!Number.isFinite(cents)||!Number.isFinite(naturalPitch))return null;const f=Math.fround;
  return f(Math.exp(f(f(f(f(cents)-f(naturalPitch))/1200)*f(Math.LN2))));
 }
 // C1 accepted object-function value (packet A). Field = the attachment's
 // primary-scale export name, i.e. the value tag_test 140A42C70 returns for
 // the looping-sound attachment. Absent/unresolved -> null (fallback).
 function acceptedFunctionSeries(replay,datum,field){
  const s=replay.acceptedState;if(s?.schema!=='halo3-accepted-state/v1'||s.filmHash!==replay.film?.sha256||!Array.isArray(s.records))return null;
  const rows=s.records.filter(r=>r.objectId===datum&&r.field===`objectFunction:${field}`&&r.source!=='unresolved'&&Number.isFinite(r.tick)&&Number.isFinite(r.value)).map(r=>({key:[r.tick,-Infinity],value:r.value,source:r.source})).sort((a,b)=>a.key[0]-b.key[0]);
  return rows.length?rows:null;
 }
 function vehicleIdleRange(sound){
  const ranges=sound?.pitchRanges||[];
  // Aircraft author names such as banshee_idle_stereo and hornet_idle_left.
  // Keep the exact authored range index, never assume range zero is idle.
  return ranges.find(p=>/(?:^|_)idle(?:_|$)/i.test(p.name))??ranges.find(p=>/(?:^|_)(?:lo|low)(?:_|$)/i.test(p.name))??(ranges.length===1?ranges[0]:null);
 }
 function compile(replay,scene,index,timeline,medalCues=root.HaloMedals?.soundCues(root.HaloMedals.compile(replay))||[]){
  // Extractor acoustics carrier (attached by the lead as replay.acoustics).
  const acousticSounds=replay.acoustics?.schema==='mcc-acoustics/v1'&&replay.acoustics.sourceMapHash===scene.mapHash&&replay.acoustics.sounds&&typeof replay.acoustics.sounds==='object'?replay.acoustics.sounds:null;
  const rate=replay.rate.value,cues=[],persistent=[],tracks=new Map(replay.tracks.map(t=>[t.id,t])),handled=new Set(),stats={unmappedEvents:0,missingPositions:0,derivedActions:0};
  const owner=e=>replay.tracks.find(t=>t.datum===e.participants?.[0]?.datum&&compare(t.start,[e.clock,e.order])<=0&&(!t.end||compare([e.clock,e.order],t.end)<0));
  function make(id,binding,clock,order,options={}){
   const definition=scene.sounds[binding.sound],allVariants=definition?.variants?.filter(v=>index.samples[v.sample]);if(!allVariants?.length)return null;
   // Additional pitch ranges describe state-dependent sound sets, not random alternates.
   const firstRange=options.pitchRange??Math.min(...allVariants.map(v=>v.pitchRange||0)),variants=allVariants.filter(v=>(v.pitchRange||0)===firstRange);if(!variants.length)return null;
   const variant=variants[hash(id)%variants.length],sample=index.samples[variant.sample];
   const start=clock+((binding.delay||0)+(hash(id+':delay')/4294967296)*Math.max(0,(binding.delayMax||0)-(binding.delay||0)))*rate;
   // Authored fixed pitch (equal random pitch bounds, cents) shortens playback.
   const pitchRatio=Number.isFinite(definition.pitchCents)?Math.pow(2,definition.pitchCents/1200):1;
   const playbackDistances=options.range===undefined?acousticSounds?.[definition.name]:undefined;
   return {playbackDistances,permutationPool:variants,permutationRange:firstRange,permutationBaseDb:definition.gainDb+(options.gainDb||0),optionEnd:options.end,id,start,order,soundTag:binding.sound,className:definition.className,maxVoices:definition.maxVoices||8,sample:variant.sample,gain:db(definition.gainDb+variant.gainDb+(options.gainDb||0)),range:definition.range,priority:definition.priority,camera:binding.camera||'IndependentOfCameraMode',category:'weapons',pitchRatio,...options,end:Math.min(options.end??Infinity,start+sample.duration*rate/pitchRatio)};
  }
  // Native55B38 ->3771A8 applies the recorded object flag;36EC80 sets fatal
  // result bit0 and object+110 bit2, then37347C/3548EC reach395D38.
  // Falling category1 in recorded dist-client4 selects involuntary0, NOT1.
  const deathInputs=replay.deathAudioInputs,deathScene=scene.deathAudio;
  if(deathInputs?.schema==='halo3-recorded-death-inputs/v1'&&deathInputs.mapHash===scene.mapHash&&deathInputs.filmHash===replay.film?.sha256&&deathInputs.nativeDllSha256===nativeAudioDll&&deathScene?.forcedDamage?.category===1&&Number.isInteger(deathScene.forcedDamage.flags)&&(deathScene.forcedDamage.flags&128)===0){
   const units=new Map(),voices=new Map();
   for(const r of deathInputs.records||[]){
    if(!Array.isArray(r.key)||r.key.length!==2||!r.key.every(Number.isFinite))continue;
    if(r.kind==='voice'){if(typeof r.secondaryVoice==='boolean')voices.set(r.playerSlot,{playerId:r.playerId,secondary:r.secondaryVoice});continue;}
    if(r.kind==='create'){if(!units.has(r.unitLifetime))units.set(r.unitLifetime,{tag:r.unitTagIndex,secondary:r.secondaryVoice,dead:false,deleted:false});continue;}
    const u=units.get(r.unitLifetime),track=tracks.get(r.trackId);if(!u||u.deleted)continue;
    if(r.kind==='delete'){u.deleted=true;continue;}
    if(r.kind!=='object-death-flag'||r.value!==true||u.dead)continue;
    // This flag is a one-way native kill operation; false never resurrects it.
    u.dead=true;
    if(!track||track.lifetime!==r.unitLifetime||compare(r.key,track.start)<0||track.end&&compare(r.key,track.end)>=0)continue;
    const context=at(deathInputs.contexts||[],...r.key),unit=deathScene.units?.[u.tag];
    const voice=voices.get(r.playerSlot),secondary=voice?.playerId===track.playerId?voice.secondary:u.secondary;
    if(!unit||typeof secondary!=='boolean'||context?.simulation!==4)continue;
    const dialogueTag=secondary&&unit.secondaryDialogue!=null?unit.secondaryDialogue:unit.primaryDialogue;
    const dialogue=deathScene.dialogues?.[dialogueTag],vocalizationIndex=deathScene.involuntary?.[0],name=deathScene.vocalizations?.[vocalizationIndex],binding=dialogue?.vocalizations?.[name];
    // 395968 rejects absent sound references;395A30 death priority15 admits
    // this lifetime's first death above existing priorities0..14.
    if(!binding?.sound||binding.index!==vocalizationIndex)continue;
    add('death:'+r.unitLifetime,[{sound:binding.sound}],...r.key,{trackId:r.trackId,category:'effects',death:true,unitLifetime:r.unitLifetime,dialogueTag,vocalization:name,nativePriority:15,evidence:'recorded-native-object-death-apply',sourceBit:r.sourceBit});
   }
  }
  // Announcer queue inputs (see nativeAnnouncerSchedule). Event fields +0 category, +4 type,
  // +10 cause player, +14 cause team, +18 effect player, +1C effect team (NONE = -1).
  // queued = response flags +0x30 bit 0 ("announcer sound", 11B99E). Medal bindings carry it;
  // engine/personal bindings were exported without flags and are read as announcer sounds.
  function announcerInfo(p,dispatchClock,binding,delayTicks=null){
   const f=(name,max)=>p&&p[name+'.none']===0&&Number.isInteger(p[name])&&p[name]>=0&&p[name]<max?p[name]:-1;
   const fields=p?[p.category??-1,p.eventId??-1,f('field10',16),f('field14',9),f('field18',16),f('field1c',9)]:null;
   const flags=binding?.flags,queued=flags==null?true:/AnnouncerSound/.test(String(flags));
   return {dispatchClock,delayTicks,eventHash:fields?nativeAnnouncerEventHash(...fields):null,bypassRepeat:!!p&&p.category===0&&(p.eventId===20||p.eventId===21),
    queued,queuedSource:flags==null?'assumed-announcer-flag (binding exported without flags)':'binding-flags'};
  }
  function add(id,bindings,clock,order,options={}){
   for(const [i,b]of (bindings||[]).entries()){
    const cue=make(`${id}:${i}`,b,clock,order,options);if(!cue||cue.end<=cue.start)continue;
    if(!cue.global&&!cue.position&&!(cue.equipmentPositions?equipmentPosition(cue,clock,order):position(tracks.get(cue.trackId),clock,order))){stats.missingPositions++;continue;}
    if(options.announcer){const a=options.announcer;cue.announcer={...a,delayTicks:a.delayTicks??cue.start-a.dispatchClock};}
    cues.push(cue);
   }
  }
  const engineSpans=vehicleEngineIntervals(replay,scene);let engineCues=0,unsupportedEngineRanges=0,acceptedScaleCues=0;
  for(const span of engineSpans){
   const v=span.vehicle;
   for(const a of scene.vehicles[v.tagIndex].engineAttachments)for(const [i,t]of (scene.loops[a.loop]?.tracks||[]).entries()){
    const sound=scene.sounds[t.sound],ranges=sound?.pitchRanges||[];
    // Accepted primary-scale value (C1) when packet A publishes it; else the
    // documented fallback: range chosen at scale 0, played at natural pitch.
    const series=acceptedFunctionSeries(replay,v.datum,a.primaryScale),scale0=series?at(series,...span.start)?.value??null:null;
    const usable=(r,k)=>sound?.variants?.some(x=>(x.pitchRange||0)===k&&index.samples[x.sample]);
    const cents=nativeSourceCents(sound,scale0??0),rangeIndex=nativePitchRangeIndex(ranges,cents,-1,usable),range=ranges[rangeIndex];
    if(!range){unsupportedEngineRanges++;continue;}
    const pitchRatio=series&&scale0!==null?nativePitchRatio(cents,range.naturalPitch):1;
    // Attached looping-sound track fades are the same native path as
    // equipment loops (tag_test 140519AFC start / 140519BF7 stop).
    const open=span.end[0]===replay.lastClock&&span.end[1]===Infinity,loopFades=equipmentLoopFades(t,span.start,open?null:span.end,rate),fades=loopFades.fades,end=loopFades.end[0]===Infinity?[replay.lastClock,Infinity]:loopFades.end;
    const c=make(`vehicle:${v.id}:${span.start.join(':')}:${a.attachmentIndex}:${i}`,{sound:t.sound},...span.start,{category:'effects',loop:true,vehicleEngine:true,vehicleId:v.id,vehicleTag:v.tagIndex,vehicleMapHash:scene.mapHash,vehiclePositions:v.states.filter(s=>s.position),vehicleParents:v.states.filter(s=>s.parent!==undefined),vehiclePlacement:v.scenarioPlacement?.position,pitchRange:rangeIndex,engineRange:range.name,pitchRatio,engineScale:series,engineSound:series?{pitchModifierBounds:sound.pitchModifierBounds,naturalPitch:range.naturalPitch,functionGainBoundsDb:sound.functionGainBoundsDb,functionGainBaseDb:sound.functionGainBaseDb}:null,nativeFades:fades,gainDb:t.gainDb+(series&&scale0!==null?(nativeFunctionGainDb(sound.functionGainBoundsDb,scale0)??sound.functionGainBaseDb)-sound.functionGainBaseDb:0),range:scene.loops[a.loop].range,end:end[0],endOrder:end[1],sourceBit:span.sourceBit,evidence:series?'recorded-driver-occupancy/accepted-primary-scale/native-pitch-range':'recorded-driver-occupancy/unresolved-primary-scale(scale 0 range, natural pitch)',nativeVerified:false});
    if(c){c.end=end[0];cues.push(c);engineCues++;if(series)acceptedScaleCues++;}
   }
  }
  stats.vehicleAudio={occupiedIntervals:engineSpans.length,cues:engineCues,acceptedScaleCues,unsupportedEngineRanges,nativeVerified:false,behavior:acceptedScaleCues?'Accepted primary scale drives native cents/pitch range/function gain; range re-choice at permutation boundaries, bend-rate limit, in/out sounds and LOD loops are unsupported':'Primary scale unresolved (C1): native range at scale 0 at natural pitch, native track fades; RPM/gear/boost/contact/in-out/LOD unsupported'};
  const groundAudio=replay.recordedVehicleGroundAudio;
  if(groundAudio?.schema==='halo3-recorded-vehicle-ground-audio/v1'&&groundAudio.mapHash===scene.mapHash&&groundAudio.filmHash===replay.film?.sha256){
   cues.push(...groundAudio.records);stats.vehicleGroundAudio=groundAudio.stats;
  }
  const vehicleShots=root.HaloVehicleWeaponAudio?.collect(replay,scene,index,timeline?.weaponLoopInputs?.recorderFire?.vehicleShots);
  stats.vehicleWeaponAudio=vehicleShots?.stats??{matchedOnsets:0,reason:'Vehicle weapon audio module unavailable'};
  for(const shot of vehicleShots?.onsets||[]){
   const vehicle=shot.vehicle,source={vehicleId:vehicle.id,vehicleMapHash:scene.mapHash,vehiclePositions:vehicle.states.filter(s=>s.position),vehicleParents:vehicle.states.filter(s=>s.parent!==undefined),vehiclePlacement:vehicle.scenarioPlacement?.position};
   if(!vehicleSourcePosition(source,...shot.key)){stats.vehicleWeaponAudio.missingPositions=(stats.vehicleWeaponAudio.missingPositions||0)+1;continue;}
   for(const [i,binding]of shot.bindings.entries()){
    const cue=make(`${shot.id}:${i}`,binding,...shot.key,{...source,trackId:shot.trackId,vehicleWeapon:true,vehicleTag:shot.vehicleTag,weaponTag:shot.weaponTag,barrel:shot.barrel,sourceBit:shot.sourceBit,evidence:shot.evidence,nativeVerified:false});
    if(cue&&cue.end>cue.start)cues.push(cue);
   }
   handled.add(shot.key.join(':')+':fire');
  }
  function weaponAt(t,clock,order){const inv=at(t?.inventory||[],clock,order);return inv?.weapons?.[inv.primary]?.tagIndex;}
  const footsteps=replay.recordedFootsteps;
  if(footsteps?.schema==='halo3-recorded-footsteps/v1'&&footsteps.mapHash===scene.mapHash&&footsteps.filmHash===replay.film?.sha256){
   for(const step of footsteps.records)add(step.id,step.sounds,...step.key,{trackId:step.trackId,position:step.position,category:'footsteps',footstep:true,material:step.material,selectedMaterial:step.selectedMaterial,animation:step.animation,animationFrame:step.animationFrame,evidence:step.evidence});
   stats.footsteps=footsteps.records.length;stats.footstepCoverage=footsteps.stats;
  }
  const displayedZoom=replay.recordedPlaybackZoomAudio;
  if(displayedZoom?.schema==='halo3-recorded-playback-zoom-audio/v1'&&displayedZoom.mapHash===scene.mapHash&&displayedZoom.filmHash===replay.film?.sha256){
   const seen=new Set();for(const r of displayedZoom.records||[]){
    const zoom=scene.weapons[r.weaponTag]?.zoom;
    if(r.provenance!=='recorded-playback'||r.reason!=='displayed-zoom-transition'||typeof r.id!=='string'||seen.has(r.id)||!tracks.has(r.trackId)||!Array.isArray(r.key)||!r.key.every(Number.isFinite)||!zoom||zoom.levels<=0||r.fromLevel===r.toLevel||![r.fromLevel,r.toLevel].every(n=>Number.isInteger(n)&&n>=-1&&n<zoom.levels))continue;
    add(r.id,[{sound:zoom[r.toLevel===-1?'out':'in'],camera:'FirstPersonOnly'}],...r.key,{global:true,trackId:r.trackId,zoomTransition:true,zoomReason:r.reason,fromLevel:r.fromLevel,toLevel:r.toLevel,evidence:'recorded-playback-zoom-reconstruction'});seen.add(r.id);
   }
  }
  // Zoom sounds belong to changed accepted unit state (34F243..34F3D0),
  // not input requests, inspection controls, or state restored by a seek.
  const zoomAudio=replay.nativeZoomTransitions;
  if(zoomAudio?.schema==='halo3-native-zoom-transitions/v1'&&zoomAudio.mapHash===scene.mapHash&&zoomAudio.nativeDllSha256===nativeAudioDll&&(!replay.film?.sha256||zoomAudio.filmHash===replay.film.sha256)){
   const ids=new Set(),transitions=new Set();
   for(const r of Array.isArray(zoomAudio.records)?zoomAudio.records:[]){
    const track=tracks.get(r?.trackId),zoom=scene.weapons[r?.weaponTag]?.zoom,dispatch=r?.nativeDispatch;
    const binocular=dispatch?.route==='binocular'?scene.binocularZoom?.find(b=>b.representationIndex===dispatch.representationIndex):null;
    const levels=binocular&&dispatch.site==='34F3D0'?dispatch.levels:zoom?.levels;
    if(r?.accepted!==true||r.provenance!=='accepted-native-state'||typeof r.id!=='string'||!r.id||ids.has(r.id)||!track||typeof r.weaponLifetime!=='string'||!r.weaponLifetime||!Array.isArray(r.key)||r.key.length!==2||!r.key.every(Number.isFinite)||!Number.isInteger(levels)||levels<=0||![r.fromLevel,r.toLevel].every(n=>Number.isInteger(n)&&n>=-1&&n<levels)||r.fromLevel===r.toLevel||compare(r.key,track.start)<0||track.end&&compare(r.key,track.end)>=0)continue;
    const identity=JSON.stringify([r.trackId,r.weaponLifetime,r.key]);if(transitions.has(identity))continue;
    const reason=r.reason||'accepted-level-change';
    if(!['accepted-level-change','forced-unzoom'].includes(reason))continue;
    const sound=(binocular??zoom)?.[r.toLevel===-1?'out':'in'],definition=scene.sounds[sound];if(!definition)continue;
    // Active reload can block weapon cycling and select character binocular
    // audio at 352B6D. Both routes still require an actual352B97 dispatch.
    if(reason==='forced-unzoom'&&(r.toLevel!==-1||r.fromLevel<0||dispatch?.site!=='352B97'||!['weapon','binocular'].includes(dispatch.route)||dispatch.route==='binocular'&&!binocular||String(dispatch.soundTag)!==String(sound)||dispatch.functionValue!==1))continue;
    const selection=r.toLevel===-1||levels<=1?1:Math.fround(Math.fround(r.toLevel)/Math.fround(levels-1));
    if(reason==='accepted-level-change'&&dispatch&&(dispatch.site!=='34F3D0'||!['weapon','binocular'].includes(dispatch.route)||dispatch.route==='binocular'&&!binocular||String(dispatch.soundTag)!==String(sound)||dispatch.functionValue!==selection))continue;
    const gain=nativeFunctionGainDb(definition.functionGainBoundsDb,selection);if(gain===null)continue;
    add('zoom:'+r.id,[{sound,camera:'FirstPersonOnly'}],...r.key,{global:true,trackId:r.trackId,zoomTransition:true,zoomReason:reason,weaponLifetime:r.weaponLifetime,fromLevel:r.fromLevel,toLevel:r.toLevel,nativeSelection:selection,gainDb:gain-definition.functionGainBaseDb,evidence:'accepted-native-zoom-transition'});
    ids.add(r.id);transitions.add(identity);
   }
  }
  // Staged native track-submission consumer. Default films have no carrier.
  // This accepts explicit accepted stages, never derives trigger/lifetime from
  // inventory, shots, animation duration, or gaps between replicated records.
  const nativeAudio=replay.nativeWeaponAudio;
  if(nativeAudio?.schema==='halo3-native-weapon-audio-stages/v1'&&nativeAudio.mapHash===scene.mapHash&&nativeAudio.nativeDllSha256===nativeAudioDll){
   const key=k=>Array.isArray(k)&&k.length===2&&k.every(Number.isFinite),ids=new Set();
   for(const r of Array.isArray(nativeAudio.records)?nativeAudio.records:[]){
    if(!r||typeof r!=='object')continue;
    const weapon=scene.weapons[r.weaponTag],a=weapon?.loopAttachments?.find(a=>a.attachmentIndex===r.attachmentIndex),loop=scene.loops[a?.loop],t=loop?.tracks[r.loopTrack],sound=t?.[{intro:'intro',loop:'sound',outro:'outro'}[r.stage]],definition=scene.sounds[sound];
    if(r.accepted!==true||typeof r.id!=='string'||!r.id||ids.has(r.id)||!tracks.has(r.trackId)||typeof r.weaponLifetime!=='string'||!r.weaponLifetime||!Number.isFinite(r.sourceBit)||!key(r.start)||!key(r.end)||compare(r.start,r.end)>=0||r.start[0]>=r.end[0]||!a||!sound||!Number.isFinite(r.functionValue)||r.functionValue<0||r.functionValue>1)continue;
    const positions=r.sourcePositions,fades=r.fades;
    if(!Array.isArray(positions)||!positions.length||!positions.every((p,i)=>key(p.key)&&key(p.validUntil)&&compare(p.key,p.validUntil)<0&&Array.isArray(p.position)&&p.position.length===3&&p.position.every(Number.isFinite)&&(!i||compare(positions[i-1].key,p.key)<0))||!Array.isArray(fades)||!fades.every((f,i)=>key(f.key)&&(f.disabled===true||Number.isFinite(f.inClock)&&Number.isFinite(f.outClock)&&Number.isFinite(f.initialDb)&&f.initialDb>=-64&&f.initialDb<=0&&[0,1,2].includes(f.mode))&&(!i||compare(fades[i-1].key,f.key)<0)))continue;
    const functionDb=nativeFunctionGainDb(definition.functionGainBoundsDb,r.functionValue);if(functionDb===null)continue;
    // A single value is sufficient for constant authored gain bounds.
    // Other authored mappings require a dynamic value carrier.
    if(definition.functionGainBoundsDb[0]!==definition.functionGainBoundsDb[1])continue;
    const c=make('native-weapon:'+r.id,{sound},...r.start,{trackId:r.trackId,category:'weapons',loop:r.stage==='loop',gainDb:t.gainDb+functionDb-definition.functionGainBaseDb,range:loop.range,nativeWeapon:true,nativeStage:r.stage,weaponLifetime:r.weaponLifetime,sourceBit:r.sourceBit,nativeSourcePositions:positions,nativeFades:fades,evidence:'accepted-native-loop-track',end:r.end[0],endOrder:r.end[1]});
    if(!c||!nativeSourcePosition(c,...r.start))continue;
    if(c.loop)c.end=r.end[0];ids.add(r.id);cues.push(c);
   }
  }
  // Looping-sound attachments of held weapons (recorded-weapon-loops.mjs): Sentinel Beam and SMG
  // fire loops, flamethrower fire, charge and overheat loops. A run is the ticks its scale is
  // active. Track stages: the intro plays from the start, the loop follows it, the outro plays
  // at the stop; track fades as for the other attached loops (equipmentLoopFades).
  const weaponLoops=replay.recordedWeaponLoops;
  if(weaponLoops?.schema==='halo3-recorded-weapon-loops/v1'&&weaponLoops.mapHash===scene.mapHash&&weaponLoops.filmHash===(replay.film?.sha256??null)){
   let made=0;
   for(const r of weaponLoops.records||[]){
    const track=tracks.get(r.trackId),loop=scene.loops[r.loop];
    if(!track||!loop||!Number.isFinite(r.start)||!Number.isFinite(r.stop)||r.stop<=r.start||!position(track,r.start,Infinity))continue;
    const start=[r.start,0],stop=[r.stop,0];
    for(const [i,t]of loop.tracks.entries()){
     const base={trackId:r.trackId,category:'weapons',gainDb:t.gainDb,range:loop.range,equipmentLoop:true,weaponLoop:true,weaponTag:r.weaponTag,weaponLoopScale:r.scale,evidence:r.provenance+'/authored-weapon-loop'};
     const {fades,end}=equipmentLoopFades(t,start,stop,rate),fadeEnd=end[0];
     let loopStart=r.start;
     if(t.intro){
      const c=make(`${r.id}:${i}:intro`,{sound:t.intro},...start,{...base,nativeFades:fades});
      if(c){loopStart=c.end;c.end=Math.min(c.end,fadeEnd);c.endOrder=Infinity;if(c.end>c.start){cues.push(c);made++;}}
     }
     if(t.sound&&loopStart<r.stop){
      // The intro carries the track's fade in; the loop that follows starts at full gain.
      const c=make(`${r.id}:${i}:loop`,{sound:t.sound},loopStart,0,{...base,loop:true,nativeFades:loopStart>r.start?fades.slice(1):fades});
      if(c){c.end=fadeEnd;c.endOrder=Infinity;cues.push(c);made++;}
     }
     if(t.outro){const c=make(`${r.id}:${i}:outro`,{sound:t.outro},...stop,{...base,equipmentLoop:false});if(c&&c.end>c.start){cues.push(c);made++;}}
    }
   }
   stats.weaponLoops={...weaponLoops.stats,cues:made};
  }
  const anim=(w,name)=>w?.animations?.[name]||Object.entries(w?.animations||{}).find(([k])=>k.startsWith(name))?.[1];
  // Lunge clips of a lunging melee weapon (weapon-actions.js lungeWeapons, energy sword) are not in
  // the exported animation table. Their own graph sound events bind by tag path to the map's
  // exported sound definitions; events whose sound was not exported are counted, not substituted.
  const soundIds=new Map(Object.entries(scene.sounds||{}).map(([id,s])=>[s?.name,id]));
  const lungeSounds=a=>{if(!(a.meleeType>=2))return undefined;const out=[];for(const s of a.sounds||[]){const id=soundIds.get(s.tag);if(id)out.push({sound:id,delay:s.seconds||0,camera:'IndependentOfCameraMode'});else stats.unexportedLungeSounds=(stats.unexportedLungeSounds||0)+1;}return out;};
  function fireAudio(w,barrel,clip=null){
   const direct=w?.barrels?.[barrel]?.fire;
   if(direct?.length)return {bindings:direct};
   // The Hammer's primary attack is a melee lunge, not a barrel fire. Its
   // installed audio scene has Hammer melee samples but no fire binding.
   if(w?.name?.endsWith('gravity_hammer\\gravity_hammer')&&(!clip||/^first_person melee_lunge/.test(clip)))
    return {bindings:anim(w,'melee_strike_1')?.sounds,source:'authored-hammer-melee-for-primary-lunge'};
   return {bindings:direct};
  }
  for(const medal of medalCues){
   const binding=Object.values(scene.medalAnnouncements||{}).find(b=>b.path===medal.soundPath);
   if(!binding||!medal.audiencePlayerId)continue;
   // The HUD's medal timeline owns event identity, recipient and native 60Hz delay (recorded medals, and the
   // other players' reconstructed ones). Do not trigger audio by sampling the visible HUD.
   // Medal responses route through the native announcer path (18011B6E8 -> 1801DB78C);
   // the per-user queue arbitration happens in the Mixer (nativeAnnouncerSchedule).
   const dispatchClock=Number.isFinite(medal.dispatchClock)?medal.dispatchClock:medal.clock;
   add(medal.id,[{...binding,delay:0}],medal.clock,medal.order,{global:true,category:'announcer',audiencePlayerId:medal.audiencePlayerId,medal:true,evidence:medal.source,sourceBit:medal.sourceBit,notificationPriority:binding.priority,notificationSubPriority:binding.subPriority,
    announcer:announcerInfo(medal.event,dispatchClock,binding,medal.clock-dispatchClock)});
  }
  const firedByAction=new Set();
  for(const a of timeline?.all||[]){
   // A fire action from another player's simulated shot (weapon-actions.js remoteShot) only animates: its sound is
   // that shot's remote-fire cue below, one per shot, which an action (bursts, held-hand filter) cannot promise.
   if(a.kind==='fire'&&a.remoteShot)continue;
   if(a.kind==='fire'&&handled.has(a.start.join(':')+':fire'))continue;
   if(a.kind==='grenade'){
    const grenade=scene.grenades?.find(g=>g.type===a.payload?.grenadeType||a.projectileTagIndex!=null&&g.projectileTag===a.projectileTagIndex);
    if(grenade?.throw?.length){add(a.id+':grenade-throw',grenade.throw,...a.start,{trackId:a.trackId,end:a.lifetimeEnd?.[0]??Infinity,evidence:a.source,grenadeThrow:true,releaseKey:a.releaseKey});handled.add(a.start.join(':')+':grenade');}
   }
   const t=tracks.get(a.trackId),tag=a.payload?.weaponDefinition?.tagIndex??weaponAt(t,...a.start),w=scene.weapons[tag];if(!w)continue;
   if(a.kind==='fire')firedByAction.add(a.trackId+':'+tag+':'+(a.payload?.barrel||0));
    let bindings,soundBindingSource;
    if(a.kind==='fire'){const fire=fireAudio(w,a.payload?.barrel||0,a.clip);bindings=fire.bindings;soundBindingSource=fire.source;}
   else if(a.kind==='empty')bindings=w.barrels[0]?.empty;
   else{bindings=anim(w,a.clip.replace(/^first_person /,'').replace(/\.JM.$/,''))?.sounds??lungeSounds(a);
    // A lunge clip without sound events of its own keeps the weapon's primary-attack stand-in (fireAudio).
    if(!bindings?.length&&a.meleeType>=2&&/melee_lunge/.test(a.clip)){const fire=fireAudio(w,0,a.clip);if(fire.source){bindings=fire.bindings;soundBindingSource=fire.source;}}}
   // A silent dash still owns its initiate event: no strike sound falls back to it.
   if(!bindings?.length){if(a.meleeType>=2)handled.add(a.start.join(':')+':'+a.kind);continue;}
   const end=a.kind==='fire'?(a.lifetimeEnd?.[0]??Infinity):a.end[0];
    add(a.id,bindings,...a.start,{trackId:a.trackId,end,evidence:a.source,soundBindingSource});handled.add(a.start.join(':')+':'+a.kind);
   if(a.source?.startsWith('inventory'))stats.derivedActions++;
  }
  // Another player's continuous-prediction barrel (plasma rifle, sentinel gun, ...) has no weapon_fire
  // event, and a battery weapon has no magazine row to derive a fire action from. The fire simulation
  // (recorder-fire-simulation.js, shot.remote) holds those shots: each one plays the barrel's fire sound, and is the
  // only fire sound of that shot (its fire action, if any, is silent above). weapon-actions.js drops the magazine and
  // battery fire guesses of a weapon those shots fire; a fire action that still has a sound for the same life, weapon
  // and barrel (an older timeline without remote shots) keeps it and the shot stays silent, so a shot never sounds twice.
  let remoteFire=0;
  for(const shot of timeline?.weaponLoopInputs?.recorderFire?.shots||[]){
   if(!shot.remote||shot.empty||firedByAction.has(shot.trackId+':'+shot.weaponTagIndex+':'+(shot.barrel||0))||!tracks.has(shot.trackId))continue;
   // A shot weapon-actions.js dropped inside a running reload, throw or melee whose weapon spent no replicated round did not fire.
   if(timeline?.suppressedRemoteShots?.has(shot.trackId+':'+shot.weaponSlot+':'+(shot.barrel||0)+':'+shot.clock))continue;
   const bindings=scene.weapons[shot.weaponTagIndex]?.barrels?.[shot.barrel||0]?.fire;if(!bindings?.length)continue;
   const order=Number.isFinite(shot.order)?shot.order:0;
   add('remote-fire:'+shot.trackId+':'+shot.weaponSlot+':'+(shot.barrel||0)+':'+shot.clock,bindings,shot.clock,order,{trackId:shot.trackId,end:Infinity,evidence:shot.source||'remote-continuous-prediction',remoteFire:true});remoteFire++;
  }
  if(remoteFire)stats.remoteFireShots=remoteFire;
  const actionNames={weapon_fire:'fire',weapon_empty_click:'empty',weapon_reload:'reload',unit_melee_initiate:'melee',unit_throw_initiate:'grenade',weapon_put_away:'put_away',weapon_pickup:'pickup'};
  // Recorded game-engine events reach the response dispatcher through the native event queue
  // (HaloMedals.dispatchSchedule: 0.15 s, or 2 s for joined/rejoined/pre-game over; a still-valid
  // identifier slot drops the event). Without the queue module the recorded key is kept.
  const engineQueue=root.HaloMedals?.dispatchSchedule?.(replay.events,rate)??null;
  const roster=root.HaloRoster?.forReplay?.(replay),recordedRespawns=new Map();
  const respawnPlayer=e=>{
   const p=e.payload||{},slot=p.field10;
   if(p['field10.none']!==0||!Number.isInteger(slot)||slot<0||slot>=16)return null;
   // CausePlayer is the authored audience. A missing target means untargeted,
   // while a different explicit target cannot address the cause player.
   if(p['field0c.none']===0&&p.field0c!==slot)return null;
   return roster?roster.atSlot(slot,[e.clock,e.order]):replay.players?.find(x=>x.slot===slot);
  };
  for(const e of replay.events){
   if(e.name!=='game_engine'||e.payload?.category!==0||![20,21].includes(e.payload.eventId))continue;
   const player=respawnPlayer(e);if(!player?.identifier)continue;
   const rows=recordedRespawns.get(player.identifier)||[];rows.push([e.clock,e.order]);recordedRespawns.set(player.identifier,rows);
  }
  for(const e of replay.events){
   const p=e.payload||{},kind=actionNames[e.name],t=owner(e);
   if(kind){
    if(handled.has(`${e.clock}:${e.order}:${kind}`))continue;
    // weapon_reload apply 0x180091694: field00 != 0 cancels the reload (weapon-actions.js nativeReload, native-dual-hand-
    // actions.js); it starts none, so it plays no reload sound. The cancelled reload's own cue already ends at this key.
    if(kind==='reload'&&Number.isInteger(p.field00)&&p.field00!==0)continue;
    const inv=at(t?.inventory||[],e.clock,e.order),slot=p.weaponSlot??(p.weaponSlotPlusOne!=null?p.weaponSlotPlusOne-1:inv?.primary),w=scene.weapons[p.weaponDefinition?.tagIndex??inv?.weapons?.[slot]?.tagIndex];
     let bindings,duration,soundBindingSource;
     if(kind==='fire'){const fire=fireAudio(w,p.barrel||0);bindings=fire.bindings;soundBindingSource=fire.source;}
    else if(kind==='empty')bindings=w?.barrels[0]?.empty;
    else if(kind==='pickup')bindings=w?.pickup;
    else {
     const prior=at(t?.inventory||[],e.clock,e.order-1),name=kind==='reload'?(prior?.weapons?.[slot]?.loaded===0?'reload_empty':'reload_full'):kind==='melee'?'melee_strike_1':kind==='grenade'?(p.throwType===1?'throw_equipment':'throw_grenade'):kind;
     const a=anim(w,name);bindings=a?.sounds;duration=a?.duration;
    }
     if(bindings?.length&&t)add(`event:${e.sourceBit??e.order}`,bindings,e.clock,e.order,{trackId:t.id,end:Math.min(t.end?.[0]??Infinity,duration?e.clock+duration*rate:Infinity),evidence:'recorded-action',soundBindingSource});
    else stats.unmappedEvents++;
   } else if(e.name==='game_engine'){
    const queued=engineQueue?engineQueue.get(e):null;if(engineQueue&&!queued){stats.droppedEngineEvents=(stats.droppedEngineEvents||0)+1;continue;}
    const [eClock,eOrder]=queued?.key??[e.clock,e.order],queueEvidence=queued?{queueDelayTicks:queued.delay??0,queueIdentifier:queued.identifier,recordedKey:[e.clock,e.order]}:{queueDelayTicks:null};
    const personal=scene.personalAnnouncements?.[`${p.category}:${p.eventId}`];
    if(personal?.length){
     const player=respawnPlayer(e);
     if(player){
      // Recorded re-sends of one event (same identifier, 5-7 ticks later on Construct and
      // Cyberdyne) are removed by the native queue slot rule above; no extra viewer window.
      add(`engine:${e.sourceBit??e.order}`,[personal[0]],eClock,eOrder,{global:true,category:'announcer',audiencePlayerId:player.identifier,evidence:'recorded-personal-respawn-event',respawn:true,eventSerial:p.field08,...queueEvidence,announcer:announcerInfo(p,eClock,personal[0])});
     }
     continue;
    }
    const candidates=scene.announcements[`${p.category}:${p.eventId}`]||[];
    // One response per engine event; no replaying all localization/response rows.
    const rows=root.HaloNotificationData?.maps?.[replay.map?.sha256]?.rows?.filter(r=>r.category===p.category&&r.eventId===p.eventId),roster=root.HaloRoster?.forReplay?.(replay);
    // Scene sounds that name their response row (tools/build-event-audio.cjs): the native recipient choice over every row of the event,
    // so a line for the cause player, a team or the effect player is heard by exactly those views, and by no free camera.
    if(candidates.length&&rows?.length&&roster&&candidates.every(c=>Number.isInteger(c.row))){
     const f=(name,max)=>p[name+'.none']===0&&Number.isInteger(p[name])&&p[name]>=0&&p[name]<max?p[name]:null;
     const ev={target:f('field0c',16),cause:f('field10',16),causeTeam:f('field14',9),effect:f('field18',16),effectTeam:f('field1c',9)},byRow=new Map(candidates.map(c=>[c.row,c])),groups=new Map();
     const group=c=>groups.get(c)||groups.set(c,{ids:[],free:false}).get(c);
     for(const pl of roster.playersAt([e.clock,e.order])||[]){const c=byRow.get(nativeEventResponse(rows,ev,pl)?.index);if(c)group(c).ids.push(pl.identifier);}
     const free=byRow.get(nativeEventResponse(rows,ev,null)?.index);if(free)group(free).free=true;
     for(const [c,g]of groups)add(`engine:${e.sourceBit??e.order}:${c.row}`,[c],eClock,eOrder,{global:true,category:'announcer',audiencePlayerIds:g.ids,audienceFreeCamera:g.free,evidence:'recorded-engine-event/native-recipient',...queueEvidence,announcer:announcerInfo(p,eClock,c)});
     continue;
    }
    // Join scene sounds to response rows by string id; ambiguous rows (e.g.
    // several 'invalid' ids) keep the previous broadcast behaviour.
    if(candidates.length&&rows?.length&&roster&&candidates.every(c=>c.name&&c.name!=='invalid'&&rows.filter(r=>r.stringId===c.name).length===1)){
     // Per-recipient response choice; a scene sound plays only for players
     // (and the no-player camera) whose resolved row is that sound's row.
     const f=(name,max)=>p[name+'.none']===0&&Number.isInteger(p[name])&&p[name]>=0&&p[name]<max?p[name]:null;
     const ev={target:f('field0c',16),cause:f('field10',16),causeTeam:f('field14',9),effect:f('field18',16),effectTeam:f('field1c',9)},byName=new Map(candidates.map(c=>[c.name,c])),groups=new Map();
     for(const pl of roster.playersAt([e.clock,e.order])||[]){const row=nativeEventResponse(rows,ev,pl),c=row&&byName.get(row.stringId);if(c)(groups.get(c)||groups.set(c,{ids:[],free:false}).get(c)).ids.push(pl.identifier);}
     const free=byName.get(nativeEventResponse(rows,ev,null)?.stringId);if(free)(groups.get(free)||groups.set(free,{ids:[],free:false}).get(free)).free=true;
     for(const [c,g]of groups)add(`engine:${e.sourceBit??e.order}:${c.name}`,[c],eClock,eOrder,{global:true,category:'announcer',audiencePlayerIds:g.ids,audienceFreeCamera:g.free,evidence:'recorded-engine-event/native-recipient',...queueEvidence,announcer:announcerInfo(p,eClock,c)});
     continue;
    }
    const broadcast=candidates.find(c=>c.row===undefined||c.audience==='All');
    if(broadcast)add(`engine:${e.sourceBit??e.order}`,[broadcast],eClock,eOrder,{global:true,category:'announcer',evidence:'recorded-engine-event',...queueEvidence,announcer:announcerInfo(p,eClock,broadcast)});
   } else if(['projectile_impact_effect','projectile_object_impact_effect'].includes(e.name)){
    // Object-relative impacts require unresolved bone transforms. Never treat them as world coordinates.
    if(p.position?.space!=='map')continue;
    const proj=scene.projectiles[p.projectileDefinition?.tagIndex];
    add(`impact:${e.sourceBit??e.order}`,proj?.impact,e.clock,e.order,{position:p.position.xyz,category:'effects',evidence:'recorded-impact'});
   }
  }
  // 8F074 -> 38AE84: recorded flags select super, airborne or ground.
  // Work directly from native events so every authored projectile is eligible.
  for(const e of replay.events||[]){
   if(e.name!=='projectile_effect')continue;
   const input=e.payload,p=scene.projectiles[input?.projectileDefinition?.tagIndex],flags=input?.flags;
   if(!p||!Number.isInteger(flags)||input.position?.space!=='map')continue;
   const bindings=[];
   if(flags&3)bindings.push(...(p[flags&2?'super':flags&16?'air':'ground']||[]));
   if(flags&8)bindings.push(...(p.detonation||[]));
   if(flags&4){
    const routing=scene.projectileMaterialAudio,material=input.materialPlusOne-1;
    const foot=routing?.projectiles?.[input.projectileDefinition.tagIndex]?.materialEffects;
    let row=null,current=material;const visited=new Set();
    if(routing?.schema==='halo3-projectile-material-audio/v1')while(Number.isInteger(current)&&current>=0&&routing.materials[current]&&!visited.has(current)){
     visited.add(current);row=routing.effects[foot]?.find(r=>r.material===current);
     if(row)break;current=routing.materials[current].parent;
    }
    if(row){bindings.push(...row.sounds);if(row.sweetenerMode===1)stats.unresolvedProjectileSweeteners=(stats.unresolvedProjectileSweeteners||0)+1;}
    else stats.unresolvedProjectileMaterials=(stats.unresolvedProjectileMaterials||0)+1;
   }
   for(const b of bindings)if(!scene.sounds[b.sound]?.variants?.some(v=>index.samples[v.sample]))stats.missingProjectileSamples=(stats.missingProjectileSamples||0)+1;
   add(`blast:${e.sourceBit??e.order}`,bindings,e.clock,e.order,{position:input.position.xyz,category:'effects',evidence:'recorded-detonation'});
  }
  // The shield shell follows damage_aftermath, which can exist without a
  // projectile-material effect. Use the map's authored shield-hit sample for
  // those impacts, but do not layer it over an already decoded impact sound.
  const shieldSound=Object.keys(scene.sounds).find(id=>scene.sounds[id].name?.endsWith('bullet_impact_energy'));
  if(shieldSound){
   const authoredByClock=new Map();
   for(const cue of cues)if(cue.soundTag===shieldSound&&cue.category==='effects'&&cue.position){
    const clock=Math.floor(cue.start);if(!authoredByClock.has(clock))authoredByClock.set(clock,[]);authoredByClock.get(clock).push(cue);
   }
   const seen=new Set(),hits=[];
   const collect=hit=>{
    if(!hit?.datum||!Array.isArray(hit.key)||hit.key.length!==2||!hit.key.every(Number.isFinite)||
       !Number.isFinite(hit.shield)||hit.shield<=0||!Number.isFinite(hit.body)||hit.body<0)return;
    const id=`${hit.datum}:${hit.key[0]}:${hit.key[1]}:${hit.sourceBit??''}`;
    if(seen.has(id))return;seen.add(id);hits.push({...hit,id});
   };
   for(const e of replay.events||[]){
    if(e.name!=='damage_aftermath')continue;
    const target=e.participants?.find(p=>p.index===0),damage=e.payload?.damage;
    if(target?.datum&&damage)collect({...damage,datum:target.datum,key:[e.clock,e.order],sourceBit:e.sourceBit});
   }
   for(const hit of replay.combat?.damageEvents||[])collect(hit);
   for(const hit of hits){
    const track=replay.tracks.find(t=>t.datum===hit.datum&&compare(t.start,hit.key)<=0&&(!t.end||compare(hit.key,t.end)<0));
    const p=position(track,...hit.key);if(!p)continue;
    const authored=[-1,0,1].some(offset=>(authoredByClock.get(Math.floor(hit.key[0])+offset)||[]).some(c=>Math.abs(c.start-hit.key[0])<=1&&Math.hypot(...c.position.map((n,i)=>n-p[i]))<=2));
    if(authored)continue;
    add(`shield-impact:${hit.id}`,[{sound:shieldSound}],...hit.key,{trackId:track.id,position:p,category:'effects',shieldImpact:true,evidence:'recorded-shield-damage/authored-impact-sample',sourceBit:hit.sourceBit});
   }
  }
  // A connecting melee (0x35A480 -> 0x35A194, build-impact-audio.cjs) plays the struck object's
  // authored melee sound on the attacker. Film damage_aftermath carries the strike: participant
  // 0 is the victim, 1 the attacker. One strike can report several aftermaths at the same tick.
  const impactAudio=scene.impactAudio;
  if(impactAudio?.schema==='halo3-impact-audio/v1'&&impactAudio.mapHash===scene.mapHash){
   const meleeDamage=new Set(impactAudio.meleeDamage),lastHit=new Map(),melee={hits:0,noVictimSound:0,noAttacker:0};
   const lifeUnit=new Map();
   for(const [source,kind] of [[replay.nativeFilmInputs,'unit-create'],[replay.deathAudioInputs,'create']])if(source?.mapHash===scene.mapHash)for(const r of source.records||[])if(r.kind===kind&&r.unitLifetime!=null)lifeUnit.set(r.unitLifetime,r.unitTagIndex);
   const authored=[...new Set(Object.values(impactAudio.units).map(u=>u.meleeSound).filter(Boolean))];
   const live=(datum,key)=>replay.tracks.find(t=>t.datum===datum&&compare(t.start,key)<=0&&(!t.end||compare(key,t.end)<0));
   for(const e of replay.events||[]){
    if(e.name!=='damage_aftermath'||!meleeDamage.has(e.payload?.damageDefinition?.tagIndex))continue;
    const key=[e.clock,e.order],victim=live(e.participants?.find(p=>p.index===0)?.datum,key),attacker=live(e.participants?.find(p=>p.index===1)?.datum,key);
    if(!victim||!attacker){melee.noAttacker++;continue;}
    const pair=`${attacker.datum}:${victim.datum}`;
    if(e.clock-(lastHit.get(pair)??-Infinity)<=3)continue;lastHit.set(pair,e.clock);
    // Every player biped shares one melee sound on the shipped maps; the film's unit-create
    // record decides when a map authors more than one.
    const sound=impactAudio.units[lifeUnit.get(victim.lifetime)]?.meleeSound??(authored.length===1?authored[0]:null);
    if(!sound){melee.noVictimSound++;continue;}
    add(`melee-impact:${e.sourceBit??e.order}`,[{sound}],e.clock,e.order,{trackId:attacker.id,category:'effects',meleeImpact:true,evidence:'recorded-melee-damage/authored-struck-object-melee-sound',sourceBit:e.sourceBit});
    melee.hits++;
   }
   stats.meleeImpacts=melee;
  }
  // Deployed equipment (build-equipment-audio.cjs): attachment effect sounds
  // and attached loops start at the recorded object creation, loops stop at
  // its recorded deletion, and recorded damage_section_response events play
  // the response's transition-effect sounds.
  const equipmentAudio=scene.equipmentAudio;
  if(equipmentAudio?.schema==='halo3-equipment-audio/v1'&&equipmentAudio.mapHash===scene.mapHash){
   // Response type 0 = applied response (transition effects), type 1 = delayed
   // response start (delay effect); tag_test 1401A86B0 / 140A71D70.
   const responses=new Map(),counts={objects:0,cues:0,responses:0,delayResponses:0,gatedLoops:0};
   for(const e of replay.events||[])if(e.name==='damage_section_response'&&(e.payload?.responseType===0||e.payload?.responseType===1)){const d=e.participants?.[0]?.datum;if(d)(responses.get(d)||responses.set(d,[]).get(d)).push(e);}
   for(const o of replay.equipment?.objects||[]){
    const def=equipmentAudio.objects[o.tagIndex];if(!def||!Array.isArray(o.start))continue;counts.objects++;
    const source={category:'effects',equipmentPositions:o.positions||[],equipmentPlacement:o.variantPlacement?.position,equipmentOrientations:o.orientations||[],equipmentPlacementOrientation:o.variantPlacement?.forward?{forward:o.variantPlacement.forward,left:o.variantPlacement.left,up:o.variantPlacement.up}:null,equipmentLifetime:o.lifetime};
    const before=cues.length;
    for(const [i,p]of def.creation.entries())add(`equipment:${o.lifetime}:create:${i}`,[{sound:p.sound,delay:p.delay}],...o.start,{...source,...(Number.isFinite(p.gainDb)?{gainDb:p.gainDb}:{}),...(p.marker?{equipmentMarker:p.marker}:{}),evidence:'recorded-equipment-creation/authored-attachment-effect'});
    for(const [k,loopId]of def.loops.entries()){
     // Scale-function gate (build-equipment-audio.cjs): the loop starts startTicks after creation.
     const opt=def.loopOptions?.[k]||{},start=opt.startTicks>0?[o.start[0]+opt.startTicks,0]:o.start;
     if(o.end&&compare(start,o.end)>=0||start[0]>replay.lastClock)continue;if(opt.startTicks>0)counts.gatedLoops++;
     for(const [i,t]of (scene.loops[loopId]?.tracks||[]).entries()){
      const {fades,end}=equipmentLoopFades(t,start,o.end,rate),stop=end[0]===Infinity?[replay.lastClock,Infinity]:end;
      const c=make(`equipment:${o.lifetime}:loop:${loopId}${def.loops.indexOf(loopId)===k?'':'#'+k}:${i}`,{sound:t.sound},...start,{...source,...(opt.marker?{equipmentMarker:opt.marker}:{}),loop:true,equipmentLoop:true,gainDb:t.gainDb,range:scene.loops[loopId].range,nativeFades:fades,end:stop[0],endOrder:stop[1],evidence:'recorded-equipment-lifetime/authored-attached-loop'+(opt.gate?'/'+opt.gate:'')});
      if(c&&equipmentPosition(c,...start)){c.end=stop[0];cues.push(c);}
     }
    }
    for(const e of responses.get(o.datum)||[]){
     const key=[e.clock,e.order];if(compare(key,o.start)<0||o.end&&compare(key,o.end)>0)continue;
     const delayed=e.payload.responseType===1,list=(delayed?def.delayResponses:def.responses)?.[`${e.payload.section}:${e.payload.response}`];if(!list)continue;counts[delayed?'delayResponses':'responses']++;
     add(`equipment-${delayed?'delay-':''}response:${e.sourceBit??e.order}`,list.map(p=>({sound:p.sound,delay:p.delay})),...key,{...source,evidence:delayed?'recorded-damage-section-response-delay/authored-delay-effect':'recorded-damage-section-response/authored-transition-effect',sourceBit:e.sourceBit});
    }
    counts.cues+=cues.length-before;
   }
   // Item pickup sounds. The film's unit_pickup event (halo3.dll apply 0x18008B6A0) plays the item
   // definition's "pickup sound" (eqip +0x238) on the player's unit for pickup types 2 (grenade) and
   // 3 (equipment, powerup), and for type 1 when the item is not a weapon (0x180384004 -> 0x1803849E0
   // -> 0x180157FE8, scale 1). Type 0 (a new weapon) plays nothing here.
   const pickups=equipmentAudio.pickups;
   if(pickups){
    counts.pickups=0;
    for(const e of replay.events||[]){
     if(e.name!=='unit_pickup'||![1,2,3].includes(e.payload?.pickupType))continue;
     const sound=pickups[e.payload.itemDefinition?.tagIndex],t=sound&&owner(e);if(!t)continue;
     const before=cues.length;
     add(`equipment-pickup:${e.sourceBit??e.clock+':'+e.order}`,[{sound}],e.clock,e.order,{trackId:t.id,category:'effects',equipmentPickup:true,evidence:'recorded-unit-pickup/authored-pickup-sound',sourceBit:e.sourceBit});
     counts.pickups+=cues.length-before;
    }
   }
   stats.equipmentAudio=counts;
  }
  // Ammunition pickup sound. unit_pickup type 1 with a weapon item (0x18008B801): the weapon
  // definition's pickup sound (+0x3AC) plays unspatialised, scale 1 (0x180158244), and only when a
  // user is viewing that player (0x1800EE504: the player's viewer mask is not empty).
  {
   let ammoPickups=0;
   for(const e of replay.events||[]){
    if(e.name!=='unit_pickup'||e.payload?.pickupType!==1)continue;
    const bindings=scene.weapons[e.payload.itemDefinition?.tagIndex]?.pickup,t=bindings?.length&&owner(e);if(!t)continue;
    const before=cues.length;
    add(`ammo-pickup:${e.sourceBit??e.clock+':'+e.order}`,bindings,e.clock,e.order,{global:true,trackId:t.id,audiencePlayerId:t.playerId,category:'effects',ammoPickup:true,evidence:'recorded-unit-pickup/authored-weapon-pickup-sound',sourceBit:e.sourceBit});
    ammoPickups+=cues.length-before;
   }
   stats.ammoPickups=ammoPickups;
  }
  // D-11 device effect sounds (slice/native-device-effects.js; 0x1803948FC 'snd!' -> 0x180157734 at the object origin, scale 1).
  const deviceEffects=replay.nativeDeviceEffects,deviceAudio=scene.deviceAudio;
  if(deviceEffects?.schema==='halo3-native-device-effects/v1'&&deviceEffects.mapHash===scene.mapHash&&deviceEffects.filmHash===replay.film?.sha256&&deviceAudio?.schema==='halo3-device-audio/v1'&&deviceAudio.mapHash===scene.mapHash){
   const counts={records:0,cues:0,missingSound:0};
   for(const r of deviceEffects.records||[]){
    if(r.dispatch!=='sound')continue;counts.records++;
    const key=String(r.effect?.tagIndex);
    if(deviceAudio.devices?.[r.deviceTagIndex]?.slots?.[r.slot]!==key||scene.sounds[key]?.name!==r.effect.name){counts.missingSound++;continue;}
    const before=cues.length;
    add(r.id,[{sound:key}],r.tick,Number.isFinite(r.order)?r.order:Number.MAX_SAFE_INTEGER,{position:r.position,category:'effects',deviceEffect:true,deviceSlot:r.slot,evidence:r.source+':'+r.rule});
    counts.cues+=cues.length-before;
   }
   stats.deviceEffects=counts;
  }
  // Object damage-response effect sounds (slice/native-object-response-scene.js schedule over the
  // scene's effect-sounds.json): tag_test 0x14045C580 'snd!' parts at the part's location
  // (0x14046AB30) or on the object node (0x1404670B0, positions per tick). Responses whose sounds
  // the library's equipmentAudio already voices (above) are left to it.
  const effectSounds=replay.nativeEffectSounds;
  if(effectSounds?.schema==='halo3-effect-sound-schedule/v1'&&effectSounds.filmHash===replay.film?.sha256&&effectSounds.mapHash===scene.mapHash){
   const counts={records:0,cues:0,equipmentLibrary:0,missingSound:0},libraryEquipment=new Map();
   if(equipmentAudio?.schema==='halo3-equipment-audio/v1'&&equipmentAudio.mapHash===scene.mapHash)for(const o of replay.equipment?.objects||[])if(equipmentAudio.objects[o.tagIndex])libraryEquipment.set(o.datum+':'+o.tagIndex,equipmentAudio.objects[o.tagIndex]);
   for(const r of effectSounds.records||[]){
    counts.records++;
    // An effect created by a unit animation's effect event (preview.js animation blasts; the hammer swing): its 'snd!' parts are in
    // the audio scene (tools/build-animation-effect-audio.cjs), each started on the first tick at or after its event delay. A
    // first-person graph's effect (camera FirstPersonOnly) is heard only from that player's own view, unspatialised.
    if(typeof r.effect==='string'){
     const rows=scene.animationEffectAudio?.effects?.[r.effect];if(!rows?.length){counts.missingSound++;continue;}
     const before=cues.length,own=r.camera==='FirstPersonOnly';
     rows.forEach((row,i)=>{if(scene.sounds[row.sound])add(r.id+':'+i,[own?{sound:row.sound,camera:r.camera}:{sound:row.sound}],r.key[0]+Math.ceil((row.delay?.[0]??0)*rate-1e-6),r.key[1],
      {...(own?{global:true}:{position:r.position}),trackId:r.trackId,category:'effects',evidence:'animation-effect-event/effect-part-sound'});else counts.missingSound++;});
     counts.cues+=cues.length-before;continue;
    }
    const voiced=libraryEquipment.get(r.datum+':'+r.tagIndex);
    if(voiced&&(r.responseType===1?voiced.delayResponses:voiced.responses)?.[r.responseKey]){counts.equipmentLibrary++;continue;}
    if(!scene.sounds[r.sound]){counts.missingSound++;continue;}
    const before=cues.length;
    add(r.id,[{sound:r.sound}],...r.key,{position:r.position,...(r.positions?{nativeSourcePositions:r.positions,objectResponseSound:true}:{}),category:'effects',sourceBit:r.sourceBit,evidence:'recorded-damage-section-response/effect-part-sound'});
    counts.cues+=cues.length-before;
   }
   stats.effectSounds={...counts,unresolved:effectSounds.unresolved??{}};
  }
  function ambient(id,loopId,options){
   const loop=scene.loops[loopId];if(!loop)return;
   for(const [i,t]of loop.tracks.entries()){
    const c=make(`${id}:track:${i}`,{sound:t.sound},replay.firstClock,-1,{...options,loop:true,category:'environment',gainDb:t.gainDb,range:options.range?.[1]>0?options.range:loop.range,evidence:'authored-map'});
    if(c){c.end=Infinity;persistent.push(c);}
   }
   for(const [i,d]of loop.details.entries()){
    const schedule=nativeDetailSchedule(d,replay.firstClock,replay.lastClock,rate,{value:hash(`${id}:detail:${i}`)});
    for(const [n,clock]of schedule.entries())add(`${id}:detail:${i}:${n}`,[{sound:d.sound}],clock,-1,{...options,category:'environment',gainDb:d.gainDb,evidence:'native-detail-schedule/approximate-seed'});
   }
  }
  for(const emitter of scene.emitters)ambient(emitter.id,emitter.loop,{position:emitter.position,range:emitter.range,height:emitter.height,shape:emitter.type,axis:emitter.type==='Pill'?pillAxis(emitter.rotation):undefined});
  const regionLoops=new Set(scene.regions.flatMap(r=>r.loops));
  for(const id of regionLoops)ambient('region:'+id,id,{global:true,regionLoop:id});
  // State intervals are ordered recorded vitality, not invented damage or
  // recharge timers. Unknown shield rows silence the warning. Life end closes it.
  for(const track of replay.tracks){
   if(track.slot<0||!track.playerId)continue;
   // Native FC518 gates 2CDFB0 on effective player shield capacity, not
   // vitality or mode name. Enum 1 disables shields; 0 leaves native state.
   const traits=(replay.shieldWarningInputs?.records||[]).filter(r=>r.playerId===track.playerId);
   let capacity=0;for(const r of traits)if(compare(r.key,track.start)<0)capacity=r.capacity;
   const rows=[...(track.vitality||[]).map(row=>({key:row.key,row})),...traits.map(trait=>({key:trait.key,trait}))].sort((a,b)=>compare(a.key,b.key));
   let active=null,start=null,vital=null;
   const emit=end=>{if(!active||compare(end,start)<=0)return;const binding=scene.hudWarnings?.[active],loop=scene.loops[binding?.loop];if(!loop)return;
    for(const[i,t]of loop.tracks.entries()){const c=make(`warning:${track.id}:${start.join(':')}:${active}:${i}`,{sound:t.sound},...start,{global:true,loop:true,category:'effects',trackId:track.id,audiencePlayerId:track.playerId,gainDb:t.gainDb,warning:active,evidence:'recorded-quantized-shield/native-hud-latch'});if(c){c.end=end[0];c.endOrder=end[1];cues.push(c);}}
   };
   for(const entry of rows){if(compare(entry.key,track.start)<0)continue;if(track.end&&compare(entry.key,track.end)>=0)break;
    if(entry.trait)capacity=entry.trait.capacity;else vital=entry.row;
    const shield=vital?.shield?.value,kind=capacity===1||vital?.health?.value===0?null:shield===0?'shieldEmpty':Number.isFinite(shield)&&shield>0&&shield<(scene.hudWarnings?.shieldLow?.threshold??0)?'shieldLow':null;
    if(kind!==active){emit(entry.key);active=kind;start=entry.key;}
   }
   emit(track.end||[replay.lastClock,Infinity]);
  }
  // Personal countdown events are often recorded only for the recording
  // player. For other deaths, use the same next-spawn boundary as the HUD.
  // This is approximate timer reconstruction, not a native event: only the
  // final three seconds and the spawn chime, never a final death or first join.
  // Any recorded countdown in the interval owns it, including queue-dropped
  // resends, so reconstruction cannot double the real countdown.
  stats.reconstructedRespawnCues=0;
  if(scene.personalAnnouncements?.['0:20']?.length&&scene.personalAnnouncements?.['0:21']?.length){
   for(const death of root.HaloPlayback?.deaths(replay)||[]){
    if(!death.respawn||!death.playerId||compare(death.start,death.respawn)>=0)continue;
    if((recordedRespawns.get(death.playerId)||[]).some(key=>compare(key,death.start)>=0&&compare(key,death.respawn)<=0))continue;
    for(let seconds=3;seconds>=0;seconds--){
     const key=[death.respawn[0]-seconds*rate,seconds?0:death.respawn[1]];
     if(compare(key,death.start)<=0)continue;
     const before=cues.length;
     add(`respawn:${death.playerId}:${death.start.join(':')}:${seconds}`,[scene.personalAnnouncements[seconds?'0:20':'0:21'][0]],...key,
      {global:true,category:'announcer',audiencePlayerId:death.playerId,respawn:true,respawnSeconds:seconds,deathKey:death.start,respawnKey:death.respawn,evidence:'reconstructed-respawn-countdown',exactParity:false});
     stats.reconstructedRespawnCues+=cues.length-before;
    }
   }
  }
  cues.sort((a,b)=>a.start-b.start||a.order-b.order||a.id.localeCompare(b.id));
  const unique=new Map(cues.map(c=>[c.id,c]));
  // Native permutation choice (halo3.dll 180171C74 -> 180171D98) in start
  // order: per sound/pitch-range played-mask shuffle bag, last permutation
  // excluded after a refill, deterministic classes keep no last permutation.
  // One LCG stream like the global 182D6731C seed; its initial value and the
  // engine-wide consumption order are unknown (approximate).
  // Other players' reconstructed medals never sounded on the recorder's machine: they draw from their own
  // stream, so every other sound keeps its choice.
  const bags=new Map(),streamSeed=replay.film?.sha256||scene.mapHash||'',recordedSeed={value:hash(streamSeed)},medalSeed={value:hash(streamSeed+':medals')};let reselected=0;
  for(const c of unique.values()){
   const pool=c.permutationPool;if(!pool||!pool.length||c.loop)continue;
   const added=c.evidence==='reconstructed-medal',seed=added?medalSeed:recordedSeed,key=`${added?'medal:':''}${c.soundTag}:${c.permutationRange}`,bag=bags.get(key)||{mask:0,last:-1},deterministic=(SOUND_CLASSES[c.className]?.flags&0x20)!==0;
   const pick=nativePermutationIndex(pool.length,bag,seed,deterministic);bags.set(key,bag);
   if(pool.length<2)continue;const v=pool[pick],sample=index.samples[v.sample];if(!sample)continue;
   c.sample=v.sample;c.permutationIndex=pick;c.gain=db(c.permutationBaseDb+v.gainDb);c.end=Math.min(c.optionEnd??Infinity,c.start+sample.duration*rate/(c.pitchRatio||1));reselected++;
  }
  stats.permutations={reselected,behavior:'native shuffle bag (180171D98); seed and global draw order approximate; skip fraction not packaged (exact for 0)'};
  return {cues:[...unique.values()],persistent,stats};
 }
 // Native mixer, halo3.dll b209d845 with MCC xaudio2_9redist 5F39B8E9. Reference values come
 // from MCC's own X3DAudio/XAudio2 with the engine's setup (desktop/tools/native-audio-reference,
 // fixture tools/fixtures/native-audio-reference.json; test-native-audio-mix.cjs).
 //  - 1800F9E4E/1800FA0B4: X3DAudioInitialize(0x3F = 5.1, speed of sound 111.54855 from the sound
 //    config 180795A28+0x18) whatever the output device; 6 destination channels (1808F3D78).
 //  - 1800F9B26 (flags 0x1003D = MATRIX|LPF_DIRECT|LPF_REVERB|REVERB|DOPPLER|ZEROCENTER): listener
 //    fixed at the origin, front +x, top +z (1800ABC2E); emitter = listener-space position with y
 //    negated (1800F9AC9), zero channel radius and azimuths, volume and reverb curve 1808A33E0
 //    {(0,1),(1,1)}, default LPF curves, CurveDistanceScaler FLT_MAX, DopplerScaler 0. Every curve
 //    is read at distance 0: LPF direct 1, LPF reverb 0.75, reverb level 1, Doppler factor 1.
 //    Distance falloff stays in nativeDistanceGain (1801D4958 -> 180181E34).
 //  - 1801D4958: matrix *= distance gain, then 1801D4804 bleeds (FL,FR) and (BL,BR) by the
 //    sound_mix left/right bleed; 1801D52A6 weights it by the 3D mix gain (0 dB; the 2D path
 //    stays at -64 dB in steady state, 1800AE4E2) plus "stereo to 3d gain" for 2-channel voices.
 //  - 1801D547C: dry send = min(1, (1-obstruction)*direct path gain*matrix) to the 6-channel
 //    submix; 1801D6418 routes it to slot 0 (6 channels, Waves L360) and the mastering voice.
 //    1801D7690 sets that matrix only for 8-speaker devices, so a stereo device uses XAudio2's
 //    default 6->2 downmix (NATIVE_DOWNMIX_51_TO_STEREO, read back from MCC's XAudio2).
 const X3D_SPEED_OF_SOUND=111.54855346679688,X3D_FLAGS=0x1003D,X3D_FLT_MAX=3.4028234663852886e38;
 const X3D_DEFAULT_LPF_DIRECT=[[0,1],[1,.75]],X3D_DEFAULT_LPF_REVERB=[[0,.75],[1,.75]],NATIVE_X3D_CURVE=[[0,1],[1,1]];
 const NATIVE_DOWNMIX_51_TO_STEREO=[[1,0,.707945764,0,.707945764,0],[0,1,.707945764,0,0,.707945764]];
 const fdb=x=>Math.fround(Math.exp(Math.fround(Math.fround(Math.fround(x)/20)*Math.fround(Math.LN10))));
 // X3DAudio distance curve: piecewise linear in normalized distance, clamped at both ends.
 function x3dCurve(points,x){
  if(x<=points[0][0])return points[0][1];
  for(let i=1;i<points.length;i++)if(x<=points[i][0]){const [x0,y0]=points[i-1],[x1,y1]=points[i];return y0+(y1-y0)*(x-x0)/(x1-x0);}
  return points[points.length-1][1];
 }
 // World point -> engine listener space (x forward, y left, z up) for the listener's camera frame.
 function x3dListenerSpace(p,listener){
  const lp=listener.position,d=[p[0]-lp[0],p[1]-lp[1],p[2]-lp[2]],n=v=>{const l=Math.hypot(...v);return l?v.map(x=>x/l):null;};
  const f=n(listener.forward||[0,1,0])||[0,1,0],u0=listener.up||[0,0,1];
  const l=n([u0[1]*f[2]-u0[2]*f[1],u0[2]*f[0]-u0[0]*f[2],u0[0]*f[1]-u0[1]*f[0]])||n([-f[1],f[0],0])||[0,1,0];
  const u=[f[1]*l[2]-f[2]*l[1],f[2]*l[0]-f[0]*l[2],f[0]*l[1]-f[1]*l[0]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  return [dot(d,f),dot(d,l),dot(d,u)];
 }
 // X3DAudio 5.1 row [FL,FR,FC,LFE,BL,BR] for each source channel (zero channel radius gives every
 // channel the same row). Measured over 1533 directions: FL/FR/BL/BR sit at +-45/+-135 degrees of
 // horizontal azimuth (elevation ignored), the two speakers adjacent to the azimuth share it
 // linearly in the cosine of their angular distance, ZEROCENTER keeps FC at 0 and LFE stays 0. A
 // source with no horizontal offset (on the up axis, or at the listener) feeds the four at 0.25.
 // X3DAudio blends toward that for horizontal offsets under ~2e-6 wu; not ported.
 function x3dMatrix51(local){
  const x=local[0],y=local[1];
  if(!x&&!y)return [.25,.25,0,0,.25,.25];
  const q=Math.PI/4,a=Math.atan2(y,x);let i,j,t;
  if(a>=-q&&a<=q){i=1;j=0;t=a+q;}else if(a>q&&a<=3*q){i=0;j=4;t=a-q;}else if(a<-q&&a>=-3*q){i=5;j=1;t=a+3*q;}else {i=4;j=5;t=a>0?a-3*q:a+5*q;}
  const gi=Math.cos(t),gj=Math.cos(2*q-t),out=[0,0,0,0,0,0];out[i]=Math.fround(gi/(gi+gj));out[j]=Math.fround(gj/(gi+gj));
  return out;
 }
 // All X3DAudioCalculate outputs the engine reads (0x1800F9B2C, 0x1801D4958), for its setup.
 // velocity is the emitter velocity as the request carries it (not y-negated, 1800F9ADF).
 function nativeX3dTerms(local,velocity=[0,0,0]){
  const f=Math.fround,e=[f(local[0]),f(-local[1]),f(local[2])],d=f(Math.hypot(...e)),nd=d/X3D_FLT_MAX;
  const ve=d>0?f(-(velocity[0]*e[0]+velocity[1]*e[1]+velocity[2]*e[2])/d):0;
  return {matrix:x3dMatrix51(local),lpfDirect:f(x3dCurve(X3D_DEFAULT_LPF_DIRECT,nd)),lpfReverb:f(x3dCurve(X3D_DEFAULT_LPF_REVERB,nd)),reverbLevel:f(x3dCurve(NATIVE_X3D_CURVE,nd)),
   // DopplerScaler 0: (c - 0*vl)/(c - 0*ve) = 1 for every velocity (reference: all moving cases).
   doppler:1,distance:d,emitterVelocityComponent:ve,listenerVelocityComponent:0};
 }
 // halo3.dll 1801D4804: a' = a*g0 + b*g1, b' = b*g0 + a'*g1 (the new a'), rescaled to the input
 // power when the new power exceeds 0.001. g0 = sqrtf(1-bleed), g1 = sqrtf(bleed) (1801D4AF8).
 function nativeBleedPair(a,b,g0,g1){
  const f=Math.fround,p=f(f(b*b)+f(a*a));let x=f(f(a*g0)+f(b*g1)),y=f(f(b*g0)+f(x*g1));const q=f(f(x*x)+f(y*y));
  if(q>f(1e-3)){const s=f(Math.sqrt(f(p/q)));x=f(x*s);y=f(y*s);}
  return [x,y];
 }
 // Stereo gains of one source channel of a positioned voice (the X3D path above), including its
 // distance gain (falloff * request +0x40): matrix, bleed, 3D weight, dry send with obstruction
 // and direct path gain, default downmix. channels: the voice's sample channel count.
 function nativeSpatialStereo(local,distanceGain,{channels=1,obstruction=0,directPathDb=0,mix=NATIVE_SOUND_MIX}={}){
  const f=Math.fround,b=clamp(mix.leftRightBleed,0,1),g0=f(Math.sqrt(f(1-b))),g1=f(Math.sqrt(f(b)));
  const m=x3dMatrix51(local).map(v=>f(f(distanceGain)*v));
  [m[0],m[1]]=nativeBleedPair(m[0],m[1],g0,g1);[m[4],m[5]]=nativeBleedPair(m[4],m[5],g0,g1);
  const w=fdb(channels===2?mix.stereoTo3dDb:0),direct=fdb(directPathDb),clear=f(1-obstruction);
  const send=m.map(v=>Math.min(1,f(clear*f(direct*f(w*v)))));
  return NATIVE_DOWNMIX_51_TO_STEREO.map(row=>row.reduce((s,c,i)=>s+c*send[i],0));
 }
 // halo3.dll 1800AF384: Doppler pitch offset in cents. d = (source - listener) normalized by
 // 1800212AC (kept as is under 1e-4), ratio = (c + vL.d) / max(c + vS.d, 0.001) with c =
 // 111.54855 (1808473CC), clamped to [0.125, 4], cents = logf(ratio)*1200/ln2. 1800AD175 scales
 // it by the class doppler factor and the source fade amplitude (1800AE308 +0x14, 1 when not
 // fading) and adds it to the voice pitch. Velocities are world units per second.
 function nativeDopplerCents(source,sourceVelocity,listener,listenerVelocity){
  const f=Math.fround;let d=[0,1,2].map(i=>f(source[i]-listener[i]));
  const len=f(Math.sqrt(f(f(f(d[0]*d[0])+f(d[1]*d[1]))+f(d[2]*d[2]))));
  if(Math.abs(len)>=f(1e-4)){const s=f(1/len);d=d.map(v=>f(v*s));}
  const vl=listenerVelocity||[0,0,0],vs=sourceVelocity||[0,0,0];
  const dl=f(f(f(vl[1]*d[1])+f(vl[0]*d[0]))+f(vl[2]*d[2])),ds=f(f(f(d[1]*vs[1])+f(d[0]*vs[0]))+f(d[2]*vs[2]));
  const c=f(X3D_SPEED_OF_SOUND),ratio=clamp(f(f(c+dl)/Math.max(f(ds+c),f(1e-3))),.125,4);
  return f(f(f(Math.log(ratio))*1200)/f(Math.LN2));
 }
 // halo3.dll 1800ADBE4 (per source, after the rays) -> the two X3D post-multipliers. rays =
 // [r0,r1,r2] from the obstruction query record +0x30 (built 1800AD3A8, filled per listener by
 // 18017CDE4 -> 18017D140: r0 from collision rays 1801FD748 listener<->source, r1/r2 from the
 // cluster propagation 18017D640 and the per-cluster array). x8 = cortana channel occlusion
 // factor * globals+0x2A0 (cortanaChannel), t = transmission multiplier:
 //  direct: o = x8+(1-x8)(1-(1-r0)(1-r2)); v = t>0.001 && o>0.001 ? powf(clamp01(o), 1/t) : 0
 //  reverb (1800ADB5C): the same with r1 for r0.
 //  multiplier = clamp01(base + (1-base)*v), base = air or underwater (listener byte +B5) base
 //  obstruction / occlusion. No query state: both multipliers 0, rates 0 (1800ADF58).
 // 0x1800F9B2C then targets obstruction = LPFDirect(1)*direct, occlusion = LPFReverb(0.75)*reverb
 // and moves each by at most dt*(max bend || 2) per update (nativeFilterBend).
 function nativeObstruction(className,rays,{underwater=false,cortanaChannel=0,dt=0}={}){
  const p=SOUND_CLASS_PROPAGATION[className],f=Math.fround;if(!p)return null;
  if(!rays)return {directMultiplier:0,reverbMultiplier:0,obstruction:0,occlusion:0,directRate:0,reverbRate:0};
  const base=underwater?p.underwater:p.air,x8=f(f(p.cortanaOcclusionFactor)*f(cortanaChannel)),t=f(p.transmission),eps=f(1e-3);
  const open=(a,b)=>f(f(f(1-f(f(1-b)*f(1-a)))*f(1-x8))+x8);
  const curve=o=>t>eps&&o>eps?f(Math.pow(Math.min(Math.max(o,0),1),f(1/t))):0;
  const direct=Math.min(Math.max(f(f(f(1-base.baseObstruction)*curve(open(rays[0],rays[2])))+base.baseObstruction),0),1);
  const reverb=Math.min(Math.max(f(f(curve(open(rays[1],rays[2]))*f(1-base.baseOcclusion))+base.baseOcclusion),0),1);
  return {directMultiplier:direct,reverbMultiplier:reverb,obstruction:f(1*direct),occlusion:f(f(.75)*reverb),directRate:f(f(dt)*f(p.obstructionMaxBend||2)),reverbRate:f(f(dt)*f(p.occlusionMaxBend||2))};
 }
 // 0x1800F9B5C: current += clamp(target - current, -step, step); the request's first update
 // (flags bit 2) sets the target at once.
 function nativeFilterBend(current,target,step,first=false){
  const f=Math.fround;if(first)return f(target);
  let d=f(target-current);d=Math.max(d,-step);if(!(step>d))d=step;return f(d+current);
 }
 // halo3.dll 1801D8E6B: sound environment -> XAUDIO2FX_REVERB_I3DL2_PARAMETERS (dB*100 truncated
 // to millibels, diffusion and density *100, wet/dry 100), then 1801D8550 = the SDK's inline
 // ReverbConvertI3DL2ToNative with sevenDotOneReverb TRUE (1801D8FA2), SetEffectParameters 0x39
 // bytes on the reverb (CreateAudioReverb, mono in/out on a 1-channel submix, 1801D8B6E).
 function nativeI3dl2FromEnvironment(e){
  const f=Math.fround,mb=v=>Math.trunc(f(f(v||0)*100));
  return {WetDryMix:100,Room:mb(e.roomDb),RoomHF:mb(e.roomHfDb),RoomRolloffFactor:f(e.roomRolloff||0),DecayTime:f(e.decayTime),DecayHFRatio:f(e.decayHfRatio),
   Reflections:mb(e.reflectionsDb),ReflectionsDelay:f(e.reflectionsDelay||0),Reverb:mb(e.reverbDb),ReverbDelay:f(e.reverbDelay||0),Diffusion:f(f(100)*f(e.diffusion)),Density:f(f(100)*f(e.density)),HFReference:f(e.hfReference)};
 }
 function nativeReverbParameters(i,sevenDotOne=true){
  const f=Math.fround,p={WetDryMix:f(i.WetDryMix),ReflectionsDelay:0,ReverbDelay:0,RearDelay:sevenDotOne?20:5,SideDelay:5,PositionLeft:6,PositionRight:6,PositionMatrixLeft:27,PositionMatrixRight:27,
   EarlyDiffusion:0,LateDiffusion:0,LowEQGain:8,LowEQCutoff:4,HighEQGain:8,HighEQCutoff:6,RoomFilterFreq:f(i.HFReference),RoomFilterMain:f(f(i.Room)/100),RoomFilterHF:f(f(i.RoomHF)/100),
   ReflectionsGain:f(f(i.Reflections)/100),ReverbGain:f(f(i.Reverb)/100),DecayTime:f(i.DecayTime),Density:f(i.Density),RoomSize:100,DisableLateField:0};
  const band=k=>{let n=Math.trunc(k*f(Math.log10(f(i.DecayHFRatio))));if(n<-8)n=-8;return n<0?n+8:8;};
  if(i.DecayHFRatio>=1){p.LowEQGain=band(-4);p.DecayTime=f(f(i.DecayTime)*f(i.DecayHFRatio));}else p.HighEQGain=band(4);
  let r=f(f(i.ReflectionsDelay)*1000);r=r>=300?299:r<=1?1:r;p.ReflectionsDelay=Math.trunc(r);
  let v=f(f(i.ReverbDelay)*1000);if(v>=85)v=84;p.ReverbDelay=Math.trunc(v);
  p.EarlyDiffusion=p.LateDiffusion=Math.trunc(f(f(f(15)*f(i.Diffusion))/100));
  return p;
 }
 // Superseded stereo-mask law (X3DAudio with speaker mask 0x3); kept for comparison only.
 // halo3.dll initializes X3DAudio for 5.1 and downmixes (nativeSpatialStereo).
 function x3dStereoPan(p,listener){
  const lp=listener.position,f=listener.forward||[0,1,0],u=listener.up||[0,0,1],d=[p[0]-lp[0],p[1]-lp[1],p[2]-lp[2]];
  const r=[f[1]*u[2]-f[2]*u[1],f[2]*u[0]-f[0]*u[2],f[0]*u[1]-f[1]*u[0]],rl=Math.hypot(...r)||1,fl=Math.hypot(...f)||1;
  const x=(d[0]*r[0]+d[1]*r[1]+d[2]*r[2])/rl,z=(d[0]*f[0]+d[1]*f[1]+d[2]*f[2])/fl;
  if(!x&&!z)return [1,1];
  const right=.5+.5*x/(Math.hypot(x,z)+Math.abs(z));return [1-right,right];
 }
 // Extractor acoustics (mcc-acoustics/v1) can arrive after a mixer exists;
 // Metadata loading does not need the parent map renderer: detailed playback owns a
 // separate GL context and may never allocate that renderer.
 async function loadAcoustics(scene,sourceUrl,mapHash,{fetcher=root.fetch?.bind(root),signal,isCurrent=()=>true}={}){
  const manifest=scene?.acoustics;
  if(manifest?.schema!=='mcc-acoustics/v1'||typeof manifest.url!=='string')return {state:'unavailable',reason:'scene-has-no-acoustics'};
  const response=await fetcher(new URL(manifest.url,sourceUrl).href,{signal});
  if(!response.ok)throw Error('Acoustics assets unavailable');
  const acoustics=await response.json();
  if(signal?.aborted||!isCurrent())return {state:'stale'};
  if(acoustics?.sourceMapHash!==mapHash||!setAcoustics(acoustics))throw Error('Acoustics map identity mismatch');
  return {state:'ready',sourceMapHash:mapHash};
 }
 // One map's delayed export must not replace another map's carrier or restart its audio.
 const liveMixers=new Set(),acousticsByMap=new Map();
 function setAcoustics(acoustics){
  if(acoustics?.schema!=='mcc-acoustics/v1'||!/^[a-f0-9]{64}$/i.test(acoustics.sourceMapHash))return false;
  const mapHash=acoustics.sourceMapHash.toLowerCase();acousticsByMap.set(mapHash,acoustics);root.HaloReplayAcoustics=acoustics;
  for(const m of liveMixers){
   if(m.replay.map?.sha256?.toLowerCase()!==mapHash||m.replay.acoustics===acoustics)continue;
   m.replay.acoustics=acoustics;if(m.scene){m.rebuild();if(m.enabled)void m.enable().catch(error=>{m.disable();m.onStatus(error.message);});}
  }
  return true;
 }
 // Exact reverb impulse responses rendered by MCC's XAudio2 reverb from nativeReverbParameters
 // (tools/native-audio-reference, mono in and out, 48 kHz). Keyed by the parameter set, so every
 // map environment with the same tag values shares one response.
 const nativeReverbImpulses=new Map(),nativeReverbKey=p=>JSON.stringify(Object.keys(p).sort().map(k=>[k,p[k]]));
 function setNativeReverbImpulses(carrier){
  if(carrier?.schema!=='mcc-native-reverb-ir/v1'||!Array.isArray(carrier.impulses))return false;
  for(const i of carrier.impulses)if(i?.parameters&&i.samples?.length)nativeReverbImpulses.set(nativeReverbKey(i.parameters),{samples:i.samples,sampleRate:carrier.sampleRate||48000});
  for(const m of liveMixers)if(m.reverb){m.reverb.impulses.clear();m.reverb.name=undefined;}
  return true;
 }
 // Object damage-response effect sounds of one film (slice/native-object-response-scene.js):
 // {schema, filmHash, mapHash, sounds (definitions keyed 'effect-sound:<snd! tag>'), samples
 // (scene WAVs), records [{id, key, sound, position, positions?, datum, tagIndex, ...}]}.
 const effectSoundsByFilm=new Map();
 function setEffectSounds(schedule){
  if(schedule?.schema!=='halo3-effect-sound-schedule/v1'||typeof schedule.filmHash!=='string')return false;
  effectSoundsByFilm.set(schedule.filmHash,schedule);
  for(const m of liveMixers){
   if(m.replay.film?.sha256!==schedule.filmHash||m.replay.map?.sha256!==schedule.mapHash||m.effectSoundsSource===schedule)continue;
   m.replay.nativeEffectSounds=schedule;if(m.scene){m.rebuild();if(m.enabled)void m.enable().catch(error=>{m.disable();m.onStatus(error.message);});}
  }
  return true;
 }
 const deviceEffectsByFilm=new Map();
 function setDeviceEffects(schedule){
  if(schedule?.schema!=='halo3-native-device-effects/v1'||typeof schedule.filmHash!=='string')return false;
  deviceEffectsByFilm.set(schedule.filmHash,schedule);
  for(const m of liveMixers){
   if(m.replay.film?.sha256!==schedule.filmHash||m.replay.map?.sha256!==schedule.mapHash||m.deviceEffectsSource===schedule)continue;
   m.replay.nativeDeviceEffects=schedule;if(m.scene){m.rebuild();if(m.enabled)void m.enable().catch(error=>{m.disable();m.onStatus(error.message);});}
  }
  return true;
 }
 // Sound is heard outputLatency plus the limiter's 6 ms look-ahead after it is scheduled; a picture is
 // shown about 15 ms after its clock is sampled (12-12 phase check: draw p50 6.8 ms, host arrival to
 // present p50 4.6 ms, plus scan-out). The mixer runs ahead of the film clock by the difference.
 const LIMITER_DELAY=.006,PICTURE_DELAY=.015,MAX_OUTPUT_LEAD=.5,LEAD_TOLERANCE=.02,HOLD_DRIFT_TOLERANCE=.005;
 class Mixer{
  constructor(replay,{fetcher=root.fetch?.bind(root),contextFactory=()=>new (root.AudioContext||root.webkitAudioContext)({sampleRate:48000}),onStatus=()=>{}}={}){
   Object.assign(this,{replay,fetcher,contextFactory,onStatus});liveMixers.add(this);const prepared=acousticsByMap.get(replay.map?.sha256?.toLowerCase());if(prepared&&!replay.acoustics)replay.acoustics=prepared;this.buffers=new Map();this.sources=new Map();this.loadingBuffers=new Map();this.volume=.5;this.enabled=false;this.epoch=0;this.last=null;this.categoryLevels={weapons:1,effects:1,footsteps:1,environment:1,announcer:1};this.stats={};
   this.tracks=new Map(replay.tracks.map(t=>[t.id,t]));this.candidates=[];this.cues=[];this.persistent=[];this.maxTail=0;this.decodedBytes=0;this.zoomSource=replay.nativeZoomTransitions;
  }
  async load(){
   if(this.loaded)return true;
   const get=async url=>{const r=await this.fetcher(url);if(!r.ok)throw Error('Audio assets unavailable');return r.json();};
   this.index=await get('audio/index.json');if(this.index.schema!=='halo3-replay-audio/v2')throw Error('Unsupported audio library');
   const entry=this.index.maps[this.replay.map.sha256];if(!entry)throw Error('Audio is not prepared for this map revision');
   const scene=await get(entry.url);if(scene.mapHash!==this.replay.map.sha256||scene.schema!=='halo3-audio-scene/v1')throw Error('Audio map identity mismatch');
   if(root.HaloRoster&&this.replay.playerInputVersion===1)this.recordedZoomModule=await import('./recorded-zoom-audio.mjs');
   if(scene.footsteps?.surfaces){const module=await import('./recorded-footstep-audio.mjs');this.replay.recordedFootsteps=await module.loadRecordedFootsteps(this.replay,scene,this.fetcher);}
   if(scene.vehicleGroundAudio?.mapHash===scene.mapHash){const module=await import('./recorded-vehicle-ground-audio.mjs');this.replay.recordedVehicleGroundAudio=await module.loadRecordedVehicleGroundAudio(this.replay,this.fetcher);}
   if(Object.values(scene.weapons||{}).some(w=>w?.loopAttachments?.length))try{this.weaponLoopModule=await import('./recorded-weapon-loops.mjs');}catch(error){console.error('Weapon loop audio unavailable',error);}
   this.scene=scene;
   try{this.rebuild();this.loaded=true;return true;}catch(error){this.scene=null;this.loaded=false;throw error;}
  }
  rebuild(){if(!this.scene)return;this.discontinuity();if(!this.replay.nativeDeviceEffects&&deviceEffectsByFilm.has(this.replay.film?.sha256))this.replay.nativeDeviceEffects=deviceEffectsByFilm.get(this.replay.film.sha256);this.deviceEffectsSource=this.replay.nativeDeviceEffects??null;if(this.recordedZoomModule)this.replay.recordedPlaybackZoomAudio=this.recordedZoomModule.createRecordedZoomAudio(this.replay,this.scene,root.HaloRoster.forReplay(this.replay),this.timeline);this.syncWeaponLoops();
   // Effect sounds bring their own definitions and scene samples beside the library's.
   if(!this.replay.nativeEffectSounds&&effectSoundsByFilm.has(this.replay.film?.sha256))this.replay.nativeEffectSounds=effectSoundsByFilm.get(this.replay.film.sha256);
   const effect=this.effectSoundsSource=this.replay.nativeEffectSounds?.mapHash===this.scene.mapHash?this.replay.nativeEffectSounds:null;this.effectSamples=effect?.samples??null;
   const scene=effect?{...this.scene,sounds:{...this.scene.sounds,...effect.sounds}}:this.scene,index=effect?{...this.index,samples:{...this.index.samples,...effect.samples}}:this.index;
   const medalCues=this.medals?root.HaloMedals?.soundCues(this.medals):undefined;this.medalEvents=this.medals?.events;
   Object.assign(this,compile({...this.replay,rate:{value:this.clockRate||this.replay.rate.value}},scene,index,this.timeline,medalCues));this.zoomSource=this.replay.nativeZoomTransitions;this.scanCues=this.cues.filter(c=>!c.announcer);this.announcerCues=this.cues.filter(c=>c.announcer);this.announcerByFocus=new Map();this.maxTail=this.scanCues.reduce((n,c)=>Math.max(n,c.end-c.start),0);}
  // Native queue rules with approximate completion/ownership inputs (null = free camera).
  announcerFor(focus,rate){
   const key=(focus??'')+':'+rate,cached=this.announcerByFocus?.get(key);if(cached){this.stats.announcer=cached.stats;return cached.cues;}
   const mine=(this.announcerCues||[]).filter(c=>c.audiencePlayerId?focus===c.audiencePlayerId:c.audiencePlayerIds?(focus?c.audiencePlayerIds.includes(focus):!!c.audienceFreeCamera):true);
   const schedule=nativeAnnouncerSchedule(mine,rate),list=[];
   for(const c of mine){const s=schedule.get(c.id);if(s&&!s.dropped&&Number.isFinite(s.start))list.push({...c,start:s.start,end:s.end,announcerPath:s.path,announcerSource:'native-rules/approximate-inputs',compiledStart:c.start});}
   const assumedFlags=mine.filter(c=>c.announcer.queuedSource?.startsWith('assumed-')).length;
   const unresolved=assumedFlags?[...ANNOUNCER_UNRESOLVED,'response announcer flags missing for '+assumedFlags+' cues; queued flag assumed']:ANNOUNCER_UNRESOLVED;
   const stats={focus,scheduled:list.length,dropped:mine.length-list.length,source:'native-rules/approximate-inputs',assumedFlags,unresolved};
   list.sort((a,b)=>a.start-b.start||a.order-b.order||a.id.localeCompare(b.id));(this.announcerByFocus||=new Map()).set(key,{cues:list,stats});this.stats.announcer=stats;return list;
  }
  // Weapon looping sounds: rebuilt when the page's action inputs (recorder fire simulation,
  // weapon-state.json) or the scene's weapon function table change. The table is fetched once
  // per scene; until it arrives only scales that are direct imports resolve.
  syncWeaponLoops(){
   const module=this.weaponLoopModule,inputs=this.timeline?.weaponLoopInputs;if(!module)return;
   if(!inputs?.weaponState){this.replay.recordedWeaponLoops=null;this.weaponLoopKey=null;return;}
   const url=inputs.sceneUrl||null,table=url?(this.weaponFunctionTables||=new Map()).get(url):null;
   if(url&&table===undefined){
    this.weaponFunctionTables.set(url,null);
    (async()=>{const r=await this.fetcher(new URL('query-object-bindings.json',new URL(url,root.location?.href)).href);if(!r.ok)throw Error('Weapon function table unavailable');return module.weaponFunctionTable(await r.json());})()
     .then(functions=>{this.weaponFunctionTables.set(url,functions);if(this.timeline?.weaponLoopInputs?.sceneUrl!==url)return;this.rebuild();if(this.enabled)void this.enable().catch(error=>this.onStatus(error.message));})
     .catch(error=>console.error('Weapon function table unavailable',error));
   }
   const key=this.weaponLoopKey;
   if(key&&key.inputs===inputs&&key.table===(table||null)&&key.scene===this.scene)return;
   try{this.replay.recordedWeaponLoops=module.createRecordedWeaponLoops(this.replay,this.scene,{recorderFire:inputs.recorderFire,weaponState:inputs.weaponState,functions:table||null});}
   catch(error){console.error('Weapon loop audio unavailable',error);this.replay.recordedWeaponLoops=null;}
   this.weaponLoopKey={inputs,table:table||null,scene:this.scene};
  }
  // medals: the page's medal timeline (recorded, and the other players' reconstructed). Its events array is replaced
  // when the map's damage names arrive (HaloMedals.applyReconstruction), which changes the announcer cues.
  setTimeline(t,medals=this.medals){if(t===this.timeline&&medals===this.medals&&medals?.events===this.medalEvents)return;this.timeline=t;this.medals=medals;this.medalEvents=medals?.events;this.rebuild();if(this.enabled)void this.enable().catch(error=>{this.disable();this.onStatus(error.message);});}
  async buffer(id){
   if(this.buffers.has(id))return this.buffers.get(id);
   if(this.loadingBuffers.has(id))return this.loadingBuffers.get(id);
   const job=(async()=>{const s=this.effectSamples?.[id]??this.index.samples[id],r=await this.fetcher(s.url);if(!r.ok)throw Error('Missing audio sample');const b=await this.context.decodeAudioData(await r.arrayBuffer());this.buffers.set(id,b);this.decodedBytes+=b.length*b.numberOfChannels*4;return b;})();
   this.loadingBuffers.set(id,job);try{return await job;}finally{this.loadingBuffers.delete(id);}
  }
  async enable(){
   const token=this.enableToken=(this.enableToken||0)+1;
   this.context ||= this.contextFactory();this.setHold(false);if(this.holdTransition)await this.holdTransition;await this.context.resume();
   if(token!==this.enableToken)return false;
   if(!this.output){this.output=this.context.createGain();this.output.gain.value=this.volume;const limiter=this.context.createDynamicsCompressor();limiter.threshold.value=-3;limiter.knee.value=3;limiter.ratio.value=20;limiter.attack.value=.003;limiter.release.value=.1;this.output.connect(limiter);limiter.connect(this.context.destination);}
   if(!this.reverb&&this.context.createConvolver){
    // Mono like the engine's 1-channel reverb submixes (1801D8BE5); sends are summed mono taps.
    const input=this.context.createGain();input.channelCount=1;input.channelCountMode='explicit';
    const slots=[0,1].map(()=>{const convolver=this.context.createConvolver(),gain=this.context.createGain();convolver.normalize=false;gain.gain.value=0;input.connect(convolver);convolver.connect(gain);gain.connect(this.output);return {convolver,gain,name:null};});
    this.reverb={input,slots,active:0,name:undefined,impulses:new Map()};
   }
   await this.load();
   this.onStatus('Preparing synchronized audio...');
   // Prepare chosen variants before enabling, so arbitrary seeks never wait on a network fetch.
   for(;;){
    if(this.zoomSource!==this.replay.nativeZoomTransitions)this.rebuild();
    const ids=[...new Set([...this.cues,...this.persistent].map(c=>c.sample))].filter(id=>!this.buffers.has(id));if(!ids.length)break;let cursor=0;
    await Promise.all(Array.from({length:4},async()=>{while(cursor<ids.length&&token===this.enableToken){const id=ids[cursor++];await this.buffer(id);}}));
    if(token!==this.enableToken)return false;
   }
   if(token!==this.enableToken)return false;
   this.enabled=true;this.last=null;this.onStatus(this.replay.actionVersion===1?'Map and replay audio ready':'Legacy replay: reopen the film to rebuild action audio');return true;
  }
  setVolume(value){this.volume=clamp(Number(value)||0,0,1);if(this.output)this.output.gain.value=this.volume;}
  setHold(held){
   this.holdDesired=!!held;
   const externallySuspended=()=>!this.holdDesired&&['suspended','interrupted'].includes(this.context?.state);
   if(!this.context||this.holdTransition||!!this.contextHeld===this.holdDesired&&!externallySuspended())return;
   // Serialize context transitions: a late suspend must never win over resume,
   // mute or seek. Freeze the audio clock rather than canceling every voice.
   this.holdTransition=(async()=>{
    while(!!this.contextHeld!==this.holdDesired||externallySuspended()){
     const target=this.holdDesired;
     await (target?this.context.suspend():this.context.resume());
     this.contextHeld=target;
    }
   })().catch(error=>{this.enabled=false;this.stop();this.onStatus('Audio transport failed: '+error.message);}).finally(()=>{this.holdTransition=null;});
  }
  get transportPending(){return this.enabled&&!!this.holdTransition;}
  setCategory(name,value){if(name in this.categoryLevels){this.categoryLevels[name]=clamp(Number(value)||0,0,1);this.discontinuity();}}
  // Seconds the mixer runs ahead of the film clock. Kept while playback continues, so reported
  // jitter never moves the clock; only a different output device (> 20 ms) replaces it.
  updateOutputLead(){
   if(root.HaloPrototype?.audioOutputLead===false){this.outputLead=0;return;}
   const reported=this.context?.state==='running'?this.context.outputLatency:0;if(!(reported>0))return;
   const lead=clamp(reported+LIMITER_DELAY-PICTURE_DELAY,0,MAX_OUTPUT_LEAD);
   if(Math.abs(lead-(this.outputLead||0))>LEAD_TOLERANCE){this.outputLead=lead;this.checkAnchor=true;}
  }
  stop(){this.epoch++;this.anchor=null;for(const voice of this.sources.values())this.release(voice);this.sources.clear();this.started=new Set();this.stopNativeMix();}
  release(v){
   const now=this.context?.currentTime||0,p=v.envelope?.gain;
   if(p?.linearRampToValueAtTime){p.cancelAndHoldAtTime?.(now);if(!p.cancelAndHoldAtTime)p.cancelScheduledValues(now);p.linearRampToValueAtTime(0,now+.004);try{v.source.stop(now+.004);}catch{}return;}
   try{v.source.stop();}catch{}v.source.disconnect();v.gain.disconnect();v.envelope?.disconnect();v.send?.disconnect();v.send?.taps?.forEach(n=>n.disconnect());v.pan?.nodes.forEach(n=>n.disconnect());
  }
  discontinuity(){this.stop();this.last=null;}
  // Listener sound environment -> active reverb slot. A change crossfades over the palette's
  // reverb interpolation speed (1/s); speed 0 switches within one 50 ms declick.
  updateSoundEnvironment(position,now){
   const r=this.reverb;if(!r)return;
   const enabled=root.HaloPrototype?.soundEnvironments!==false&&this.replay.acoustics?.schema==='mcc-acoustics/v1';
   let env=null;try{env=enabled&&position?soundEnvironmentAt(this.replay.acoustics,position):null;}catch{env=null;}
   const name=env?.environment?env.name:null;
   this.stats.soundEnvironment=name;this.stats.acousticsCluster=env?.cluster?.cluster??null;
   if(name===r.name)return;
   r.name=name;const fade=Math.min(5,env?.interpolationSpeed>0?1/env.interpolationSpeed:.05),from=r.slots[r.active];
   const ramp=(param,value)=>{param.cancelScheduledValues(now);param.setValueAtTime(param.value,now);param.linearRampToValueAtTime(value,now+fade);};
   ramp(from.gain.gain,0);
   if(!name)return;
   // The engine's reverb is XAudio2's (mono in, mono out, then FL=FR into the 5.1 mix, so L=R);
   // its parameters are exact (nativeReverbParameters). An impulse response rendered from them by
   // MCC's XAudio2 (setNativeReverbImpulses) replaces the synthesized stand-in when present.
   let impulse=r.impulses.get(name);
   if(!impulse){
    const parameters=nativeReverbParameters(nativeI3dl2FromEnvironment(env.environment)),native=nativeReverbImpulses.get(nativeReverbKey(parameters));
    impulse=native?{buffer:this.nativeImpulseBuffer(native),source:'native-xaudio2-impulse',parameters}:{buffer:soundEnvironmentImpulse(this.context,env.environment,hash(name),1),source:'synthesized-mono-fallback',parameters};
    r.impulses.set(name,impulse);
   }
   this.stats.soundEnvironmentReverb={source:impulse.source,parameters:impulse.parameters};
   r.active=1-r.active;const to=r.slots[r.active];
   if(to.name!==name){to.convolver.buffer=impulse.buffer;to.name=name;}
   ramp(to.gain.gain,1);
  }
  nativeImpulseBuffer(native){
   const samples=native.samples instanceof Float32Array?native.samples:Float32Array.from(native.samples),buffer=this.context.createBuffer(1,samples.length,native.sampleRate||48000);
   buffer.getChannelData(0).set(samples);return buffer;
  }
  // Reverb send of one voice relative to its volume node (which carries the distance gain dg):
  // native send = (dg*reverbLevel*w3D + w2D)*class reverb gain per source channel, summed into
  // the 1-channel reverb submix (1801D52A6; w3D/w2D 0/-64 dB, 2D voices the reverse), then split
  // by occlusion (1801D56E8, min(1,(1-occlusion)*send)). Panned voices tap the summed mono node.
  reverbSend(c,{panned=false,distanceGain=1,channels=1,occlusion=0}={}){
   if(!this.reverb||!this.reverb.name)return null;
   const p=SOUND_CLASS_PROPAGATION[c.className],cls=SOUND_CLASSES[c.className],reverbDb=p?.air.reverbGain??cls?.airReverbGain;if(!Number.isFinite(reverbDb))return null;
   const send=this.context.createGain();send.channelCount=1;send.channelCountMode='explicit';send.gain.value=this.reverbSendLevel(reverbDb,{panned,distanceGain,channels,occlusion});send.connect(this.reverb.input);return send;
  }
  reverbSendLevel(reverbDb,{panned,distanceGain,channels,occlusion}){
   if(root.HaloPrototype?.nativeSpatialMix===false)return db(reverbDb);
   const f=Math.fround,on=1,off=fdb(-64),w3=panned?fdb(channels===2?NATIVE_SOUND_MIX.stereoTo3dDb:0):fdb(-64),w2=panned?off:on;
   const dg=panned?distanceGain:1,level=f(f(f(f(dg*1)*w3)+w2)*fdb(reverbDb)),clear=Math.min(1,f(f(1-occlusion)*level));
   return panned?(dg>0?clear/dg:0):clear;
  }
  // Film-derived source velocity (world units per second): the displacement over the replicated
  // interval ending at or before the clock. Fixed positions (impacts, scenery) do not move.
  sourceVelocity(c,clock,order,rate){
   const step=(rows,key,pos)=>{
    let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1,k=key(rows[m]);if(k[0]<clock||k[0]===clock&&k[1]<=order)lo=m+1;else hi=m;}
    const a=rows[lo-2],b=rows[lo-1];if(!a||!b)return null;const pa=pos(a),pb=pos(b),dt=(key(b)[0]-key(a)[0])/rate;
    return pa&&pb&&dt>0?[0,1,2].map(i=>(pb[i]-pa[i])/dt):null;
   };
   const track=r=>r[7]?null:r.slice(3,6),keyed=r=>r.key;
   const native=this.nativeVoiceFrame(c,clock);if(native?.velocity)return native.velocity;
   if(c.vehicleEngine||c.vehicleWeapon)return step(c.vehiclePositions||[],keyed,r=>r.position&&!r.position.saturated?r.position.xyz:null);
   if(c.nativeWeapon)return step(c.nativeSourcePositions||[],keyed,r=>r.position);
   if(c.equipmentPositions)return c.equipmentPositions.length?step(c.equipmentPositions,r=>r,track):[0,0,0];
   if(c.objectResponseSound)return step(c.nativeSourcePositions||[],keyed,r=>r.position)??[0,0,0];
   if(c.position)return [0,0,0];
   const t=this.tracks.get(c.trackId);return t?step(t.positions||[],r=>r,track):null;
  }
  // Native state seam for the headless halo3.dll recorder, schema mcc-native-audio/v1:
  //  voices: [{cueId | soundTag+startTick, frames:[{tick, rays:[r0,r1,r2], dopplerCents (the cents
  //   1800AD175 adds, after the class factor), velocity:[x,y,z]}]}] - per-voice engine state.
  //   rays feed nativeObstruction (reported; the obstructed and occluded
  //   paths run through the Waves Q10 EQs h3_obstruction_q1/h3_occlusion_q1, not yet available
  //   here), velocity replaces the film-derived one, dopplerCents the computed shift.
  //  mix: {sampleRate, tickRate, firstTick, perspectivePlayerId, chunks:[{tick, samples}]} - the
  //   engine's final stereo mix (interleaved Float32 L,R) for the recorded perspective. It plays
  //   instead of the reconstruction while that player is listened to in first person and the mix
  //   covers the clock (HaloPrototype.nativeAudioMix=false opts out).
  nativeAudio(){const n=this.replay.nativeAudio;return n?.schema==='mcc-native-audio/v1'&&(!n.filmSha256||n.filmSha256===this.replay.film?.sha256)?n:null;}
  // A voice record matches a cue by cueId, or by {soundTag (the audio scene's sound key, i.e. the
  // cache tag index), startTick} when the recorder cannot know the viewer's cue ids.
  nativeVoiceFrame(c,clock){
   const n=this.nativeAudio();if(!n?.voices)return null;
   if(this.nativeVoicesSource!==n.voices){
    this.nativeVoicesSource=n.voices;this.nativeVoices=new Map();
    for(const v of n.voices)if(Array.isArray(v?.frames)){if(typeof v.cueId==='string')this.nativeVoices.set(v.cueId,v.frames);if(v.soundTag!=null&&Number.isFinite(v.startTick))this.nativeVoices.set(`${v.soundTag}@${v.startTick}`,v.frames);}
   }
   const frames=this.nativeVoices.get(c.id)??this.nativeVoices.get(`${c.soundTag}@${Math.round(c.start)}`);return frames?at(frames,clock,Infinity,r=>[r.tick,-Infinity]):null;
  }
  playNativeMix(mix,clock,rate,speed,now,reset){
   const sr=mix.sampleRate||48000,tickRate=mix.tickRate||rate,chunks=Array.isArray(mix.chunks)?mix.chunks:[];
   const seconds=t=>(t-mix.firstTick)/tickRate,position=seconds(clock);
   const chunk=chunks.find(k=>seconds(k.tick)<=position&&position<seconds(k.tick)+k.samples.length/2/sr);if(!chunk)return false;
   const playing=this.nativeMixVoices||[],expected=v=>v.offset+(now-v.when)*speed;
   const current=playing.find(v=>v.chunk===chunk&&now>=v.when);
   // Transport policy: restart on seeks/speed changes or 50 ms of drift from the film clock.
   if(reset||!current||Math.abs(expected(current)-(position-seconds(chunk.tick)))>.05||current.speed!==speed){
    this.stopNativeMix();const offset=position-seconds(chunk.tick);this.nativeMixVoices=[this.nativeMixVoice(chunk,sr,now,offset,speed)];
   }
   // Queue the following chunk (chunks in tick order) at the end of the last scheduled one.
   const last=this.nativeMixVoices[this.nativeMixVoices.length-1],next=chunks.find(k=>seconds(k.tick)>seconds(last.chunk.tick));
   if(next&&!this.nativeMixVoices.some(v=>v.chunk===next)&&last.end-now<.5)this.nativeMixVoices.push(this.nativeMixVoice(next,sr,last.end,0,speed));
   this.nativeMixVoices=this.nativeMixVoices.filter(v=>v.end>now);
   return true;
  }
  nativeMixVoice(chunk,sr,when,offset,speed){
   const cache=this.nativeMixBuffers||=new WeakMap();let buffer=cache.get(chunk);
   if(!buffer){const s=chunk.samples,frames=s.length/2;buffer=this.context.createBuffer(2,frames,sr);const l=buffer.getChannelData(0),r=buffer.getChannelData(1);for(let i=0;i<frames;i++){l[i]=s[2*i];r[i]=s[2*i+1];}cache.set(chunk,buffer);}
   const source=this.context.createBufferSource();source.buffer=buffer;source.playbackRate.value=speed;source.connect(this.output);source.start(when,offset);
   return {chunk,source,when,offset,speed,end:when+(buffer.duration-offset)/speed};
  }
  stopNativeMix(){for(const v of this.nativeMixVoices||[]){try{v.source.stop();}catch{}v.source.disconnect();}this.nativeMixVoices=[];}
  disable(){this.enableToken=(this.enableToken||0)+1;this.enabled=false;this.discontinuity();this.setHold(false);this.onStatus('Audio muted');}
  region(position){
   if(!position)return null;
   if(this.regionScene!==this.scene){this.regionScene=this.scene;this.orderedRegions=this.scene.regions.slice().sort((a,b)=>a.bounds.reduce((n,x)=>n*(x[1]-x[0]),1)-b.bounds.reduce((n,x)=>n*(x[1]-x[0]),1));}
   return this.orderedRegions.find(r=>r.bounds.every((b,i)=>position[i]>=b[0]&&position[i]<=b[1]));
  }
  update(input){
   this.state=input;if(!this.enabled||!this.scene)return;
   // Mechanics publishes a complete carrier atomically. Rebuild/preload when
   // it arrives after audio was enabled, and start from a fresh snapshot so
   // past transitions are never replayed as a burst at the current clock.
   if(this.zoomSource!==this.replay.nativeZoomTransitions){
    this.rebuild();this.enabled=false;
    this.zoomRefresh=this.enable().catch(error=>{this.disable();this.onStatus(error.message);}).finally(()=>{this.zoomRefresh=null;});
    return;
   }
   this.updateOutputLead();
   const lead=input.playing?(this.outputLead||0)*(input.rate??60)*(input.speed??1):0,state=this.state=lead>0?{...input,clock:input.clock+lead}:input;
   const {clock,order=Infinity,playing,speed=1,rate=60,listener,focusTrack}=state;
   if(rate!==(this.clockRate||this.replay.rate.value)){this.clockRate=rate;this.rebuild();}
   const previous=this.last;
   if(!playing||speed<=0){this.setHold(false);if(this.sources.size)this.stop();this.last={...state};return;}
   const trackChanged=previous?.focusTrack!==focusTrack&&(!state.focusPlayerId||previous?.focusPlayerId!==state.focusPlayerId);
   const transitionReset=!previous||!previous.playing||previous.speed!==speed||previous.rate!==rate||previous.personal!==state.personal||previous.focusPlayerId!==state.focusPlayerId||trackChanged||clock<previous.clock;
   const reset=transitionReset||clock-previous.clock>rate*.4*speed;
   if(state.holding){if(reset&&previous)this.stop();this.last={...state};this.checkAnchor=true;this.setHold(true);return;}
   this.setHold(false);if(this.holdTransition){this.checkAnchor=true;return;}
   if(reset)this.stop();this.last={...state};
   // The context time this film clock was sampled at (playback-transport.mjs audioSeconds): the transport takes the
   // context time as a continuous value, and scheduling against the same value keeps every cue exact on the film clock.
   const now=Number.isFinite(state.contextSeconds)?state.contextSeconds:this.context.currentTime;
   // A hold stops the film at its last sampled clock, but the voices run on until the context is
   // suspended and wait for it to resume. Voices that no longer match the film start again at their
   // film offset below; `resynced` lets the cues that never start late (zoom, death, footstep) do so.
   let resynced=null;
   if(this.anchor&&this.checkAnchor&&Math.abs(now-this.anchor.now-(clock-this.anchor.clock)/(rate*speed))>HOLD_DRIFT_TOLERANCE){
    resynced=new Set(this.sources.keys());for(const [id,v]of this.sources){this.release(v);this.started.delete(id);}
    this.sources.clear();this.anchor=null;this.stats.resyncs=(this.stats.resyncs||0)+1;
   }
   this.checkAnchor=false;this.anchor||={now,clock};
   const horizon=clock+rate*speed*.1,region=this.region(listener?.position),tracks=this.tracks;
   const nativeMix=root.HaloPrototype?.nativeAudioMix!==false?this.nativeAudio()?.mix:null;
   if(nativeMix&&state.personal&&(state.focusPlayerId||tracks.get(focusTrack)?.playerId)===nativeMix.perspectivePlayerId){
    let on=false;try{on=this.playNativeMix(nativeMix,clock,rate,speed,now,reset||!!resynced);}catch(error){this.stats.nativeMixError=String(error?.message||error);this.stopNativeMix();}
    if(on){for(const [id,v]of this.sources){this.release(v);this.sources.delete(id);}this.stats.nativeMix='native-final-mix';return;}
   }
   if(this.nativeMixVoices?.length)this.stopNativeMix();
   this.stats.nativeMix=null;
   this.updateSoundEnvironment(listener?.position,now);
   const audible=c=>{
    if(c.vehicleEngine&&(compare([clock,order],[c.start,c.order])<0||compare([clock,order],[c.end,c.endOrder])>=0))return false;
    if((c.nativeWeapon||c.equipmentLoop)&&(clock<c.start||clock===c.start&&order<c.order||clock>c.end||clock===c.end&&order>=c.endOrder))return false;
    if(c.warning&&(!state.personal||c.trackId!==focusTrack||clock<c.start||clock>c.end||clock===c.end&&order>=c.endOrder))return false;
    if(c.audiencePlayerId&&(!state.personal||(state.focusPlayerId||tracks.get(focusTrack)?.playerId)!==c.audiencePlayerId))return false;
    if(c.audiencePlayerIds){const focus=state.personal?(state.focusPlayerId||tracks.get(focusTrack)?.playerId):null;if(focus?!c.audiencePlayerIds.includes(focus):!c.audienceFreeCamera)return false;}
    if(c.regionLoop&&!region?.loops.includes(c.regionLoop))return false;
    const firstPerson=state.personal&&c.trackId===focusTrack;
    if(c.camera==='FirstPersonOnly'&&!firstPerson||c.camera==='ThirdPersonOnly'&&firstPerson)return false;
    return (this.categoryLevels[c.category]??1)>0;
   };
   const sourcePosition=(c,clock=state.clock,order=state.order??Infinity)=>{
    if(c.vehicleEngine||c.vehicleWeapon)return vehicleSourcePosition(c,clock,order);
    if(c.nativeWeapon)return nativeSourcePosition(c,clock,order);
    if(c.equipmentPositions)return equipmentPosition(c,clock,order);
    if(c.objectResponseSound)return nativeSourcePosition(c,clock,order);
    const p=c.position?.slice()||position(tracks.get(c.trackId),clock,order);if(!p)return null;
    if(c.shape==='VerticalCylinder'&&listener?.position)p[2]=clamp(listener.position[2],p[2],p[2]+Math.max(0,c.height||0));
    // Pill sound scenery spans a rotated segment. Attenuate from its nearest
    // point; a base-only source makes a lift quiet near the top.
    if(c.shape==='Pill'&&listener?.position){const axis=c.axis||[0,0,1],delta=listener.position.map((v,i)=>v-p[i]),along=clamp(delta.reduce((n,v,i)=>n+v*axis[i],0),0,Math.max(0,c.height||0));for(let i=0;i<3;i++)p[i]+=axis[i]*along;}
    return p;
   };
   // Accepted primary scale (C1) re-evaluated per presented clock: native
   // cents/pitch for the fixed chosen range and function gain relative to
   // the gain compiled at the cue start.
   const engineState=c=>{
    if(!c.engineScale||!c.engineSound)return null;const row=at(c.engineScale,clock,order);if(!row)return null;const e=c.engineSound;
    const ratio=nativePitchRatio(nativeSourceCents(e,row.value),e.naturalPitch),start=at(c.engineScale,c.start,c.order)?.value??row.value;
    const g=v=>nativeFunctionGainDb(e.functionGainBoundsDb,v)??e.functionGainBaseDb;
    return {ratio:ratio??c.pitchRatio??1,gainScale:db(g(row.value)-g(start))};
   };
   const distanceGainFor=(c,p)=>{if(c.global||!p||!listener)return 1;const lp=listener.position;return nativeDistanceGain(Math.hypot(p[0]-lp[0],p[1]-lp[1],p[2]-lp[2]),nativeDistanceBounds(c));};
   const gainFor=(c,p)=>clamp(c.gain*(this.categoryLevels[c.category]??1)*(engineState(c)?.gainScale??1)*distanceGainFor(c,p),0,4);
   // Positioned voices other than the viewed player's own take the engine's 3D path; the volume
   // node already carries the distance gain, so the pan is the native stereo pair over it.
   const isPanned=(c,p)=>!c.global&&!!p&&!!listener&&!(state.personal&&c.trackId===focusTrack);
   // HaloPrototype.nativeSpatialMix=false (or a failure) keeps the earlier stereo-mask law.
   const nativeSpatial=root.HaloPrototype?.nativeSpatialMix!==false;
   const panFor=(c,p,channels)=>{
    if(nativeSpatial)try{const dg=distanceGainFor(c,p);if(!(dg>0))return [0,0];const s=nativeSpatialStereo(x3dListenerSpace(p,listener),dg,{channels});if(s.every(Number.isFinite))return [s[0]/dg,s[1]/dg];}catch(error){this.stats.nativeSpatialError=String(error?.message||error);}
    return x3dStereoPan(p,listener);
   };
   const sendFor=(c,p,channels,panned)=>this.reverbSendLevel(SOUND_CLASS_PROPAGATION[c.className]?.air.reverbGain??SOUND_CLASSES[c.className]?.airReverbGain??0,{panned,distanceGain:distanceGainFor(c,p),channels,occlusion:0});
   // Doppler (nativeDopplerCents) with film-derived velocities: the source's displacement over its
   // last replicated interval, the listener's over the film clock between updates.
   const dopplerOn=root.HaloPrototype?.nativeDoppler!==false,lm=this.listenerMotion;
   let listenerVelocity=null;
   if(!listener?.position)this.listenerMotion=null;
   else if(reset||!lm)this.listenerMotion={clock,position:listener.position.slice(),velocity:null};
   else if(clock>lm.clock){listenerVelocity=listener.position.map((v,i)=>(v-lm.position[i])/((clock-lm.clock)/rate));this.listenerMotion={clock,position:listener.position.slice(),velocity:listenerVelocity};}
   else listenerVelocity=lm.velocity;
   // Lookahead starts take the source velocity at their own start tick (the film is known ahead);
   // the listener's is the last measured one, zero until two updates follow a reset.
   const dopplerFor=(c,p,at=clock)=>{
    try{
     const cls=SOUND_CLASS_PROPAGATION[c.className],native=this.nativeVoiceFrame(c,at);if(!dopplerOn||!p||!cls?.doppler)return 1;
     if(Number.isFinite(native?.dopplerCents))return Math.pow(2,native.dopplerCents/1200);
     const vs=this.sourceVelocity(c,at,at===clock?order:c.order,rate);if(!vs||!vs.every(Number.isFinite))return 1;
     const ratio=Math.pow(2,Math.fround(nativeDopplerCents(p,vs,listener.position,listenerVelocity||[0,0,0])*cls.doppler)/1200);
     return Number.isFinite(ratio)?ratio:1;
    }catch(error){this.stats.nativeDopplerError=String(error?.message||error);return 1;}
   };
   // Native per-voice obstruction rays (seam above): the engine's amounts, reported only while the
   // Waves Q10 obstruction/occlusion EQs that carry them are unavailable.
   if(this.nativeAudio()?.voices){let voices=0,obstructed=0;for(const v of this.sources.values()){const rays=this.nativeVoiceFrame(v.cue,clock)?.rays;if(!rays)continue;voices++;const o=nativeObstruction(v.cue.className,rays,{dt:1/rate});if(o&&(o.obstruction>0||o.occlusion>0))obstructed++;}this.stats.obstruction={nativeVoices:voices,obstructed,rendered:false,blocker:'Waves Q10 h3_obstruction_q1/h3_occlusion_q1 EQ untraced'};}
   this.stats.nativeMixer={pan:'x3daudio-5.1/left-right-bleed/xaudio2-default-downmix',doppler:dopplerOn?'native-formula/film-velocity':'off',reverb:'mono native-parameter send',x3d:X3D_FLAGS};
   for(const [id,v]of this.sources){const c=v.cue,p=sourcePosition(c);if(!audible(c)||clock>=(v.end??c.end)&&(!(c.warning||c.nativeWeapon||c.equipmentLoop||c.vehicleEngine)||clock>c.end||order>=c.endOrder)||(!c.global&&!p)){this.release(v);this.sources.delete(id);continue;}const gain=gainFor(c,p);if(gain!==v.targetGain){v.gain.gain.setTargetAtTime(gain,now,.02);v.targetGain=gain;}
    // One-shots keep the Doppler shift of their start (their end envelope is scheduled from it);
    // loops follow it every update like the engine's per-update frequency ratio.
    const es=engineState(c),dop=c.loop&&v.pan?dopplerFor(c,p):v.doppler??1,ratio=(es?.ratio??c.pitchRatio??1)*dop;
    if((es||c.loop&&v.pan)&&ratio!==v.targetRatio&&v.source.playbackRate.setTargetAtTime){v.source.playbackRate.setTargetAtTime(speed*ratio,now,.02);v.targetRatio=ratio;}
    if(p&&v.pan&&listener){const [l,r]=panFor(c,p,v.channels);if(l!==v.pan.target[0]){v.pan.left.gain.setTargetAtTime(l,now,.02);v.pan.target[0]=l;}if(r!==v.pan.target[1]){v.pan.right.gain.setTargetAtTime(r,now,.02);v.pan.target[1]=r;}}
    if(v.send){const s=sendFor(c,p,v.channels,!!v.pan);if(s!==v.targetSend){v.send.gain.setTargetAtTime(s,now,.02);v.targetSend=s;}}}
   // Binary search avoids scanning all historical cues each animation frame.
   const scan=this.scanCues||this.cues;let lo=0,hi=scan.length;while(lo<hi){const m=(lo+hi)>>>1;if(scan[m].start<clock-this.maxTail)lo=m+1;else hi=m;}
   const candidates=this.candidates;candidates.length=0;for(const c of this.persistent)if(!this.sources.has(c.id))candidates.push(c);for(const c of this.announcerFor(state.personal?(state.focusPlayerId||tracks.get(focusTrack)?.playerId||null):null,rate))if(c.start<=horizon&&c.end>clock&&!this.started.has(c.id))candidates.push(c);for(let i=lo;i<scan.length&&scan[i].start<=horizon;i++){const c=scan[i];if((c.end>clock||(c.warning||c.nativeWeapon||c.equipmentLoop||c.vehicleEngine)&&c.end===clock&&order<c.endOrder)&&!this.started.has(c.id))candidates.push(c);}
   candidates.sort((a,b)=>((b.trackId===focusTrack?100:0)+(b.priority||0))-((a.trackId===focusTrack?100:0)+(a.priority||0)));
   for(const c of candidates){
    // A long rendered frame can cross a displayed zoom while playback remains
    // continuous. Keep its still-live tail; explicit seeks clear last, and
    // player/transport changes still suppress restored transitions.
    if((c.zoomTransition||c.death||c.footstep)&&!resynced?.has(c.id)&&(((c.zoomTransition||c.footstep)?transitionReset:reset)||compare([c.start,c.order],[previous.clock,previous.order??Infinity])<=0))continue;
    if(this.sources.has(c.id)||!c.loop&&this.started.has(c.id)||!audible(c)||c.start===clock&&c.order>order)continue;
    if(!reset&&!c.loop&&previous&&c.start<previous.clock&&c.end<=previous.clock)continue;
    const buffer=this.buffers.get(c.sample);if(!buffer)continue;
    const p=sourcePosition(c),gain=gainFor(c,p);if(!c.global&&!p||gain<.0001)continue;
    // halo3.dll 1800AC6C8/1800ACA35: same-tag same-object start in the same
    // sound-clock millisecond is refused; per-object then per-tag class
    // limits preempt via 1800ACCE8 or refuse the new voice.
    {
     const cls=SOUND_CLASSES[c.className],ms=x=>Math.trunc(x/rate*1000),nowMs=ms(c.start),obj=voiceObject(c);
     const sameTag=[...this.sources.values()].filter(v=>v.cue.soundTag===c.soundTag).map(v=>(v.startMs??=ms(v.cue.start),v));
     const sameObject=obj===null?[]:sameTag.filter(v=>voiceObject(v.cue)===obj);
     if(sameObject.some(v=>v.startMs===nowMs))continue;
     const perObject=cls?.perObject??Infinity,perTag=cls?.perTag??c.maxVoices;
     const pool=sameObject.length>=perObject?sameObject:sameTag.length>=perTag?sameTag:null;
     if(pool){const victim=nativePreemptionVictim(pool,nowMs,cls?.preemptionMs??0);if(!victim)continue;this.release(victim);this.sources.delete(victim.cue.id);}
    }
    // Voice-pool cap (64 is a viewer limit); the victim rule is 1800ACE68.
    if(this.sources.size>=64){
     const dist=q=>{if(!q||!listener)return 0;const lp=listener.position;return Math.hypot(q[0]-lp[0],q[1]-lp[1],q[2]-lp[2]);},nd=dist(p);
     let weakest=null,wd=0;for(const v of this.sources.values()){const vd=dist(sourcePosition(v.cue));if(nativeBeats(c.className,nd,c.soundTag,v.cue.className,vd,v.cue.soundTag)&&(!weakest||nativeBeats(weakest.cue.className,wd,weakest.cue.soundTag,v.cue.className,vd,v.cue.soundTag))){weakest=v;wd=vd;}}
     if(!weakest)continue;this.release(weakest);this.sources.delete(weakest.cue.id);
    }
    const startAt=Math.max(clock,c.start),panned=isPanned(c,p),n=buffer.numberOfChannels,doppler=panned?dopplerFor(c,startAt===clock?p:sourcePosition(c,startAt,c.order)||p,startAt):1;
    const sample=this.index.samples[c.sample],source=this.context.createBufferSource(),volume=this.context.createGain();const pitch=(c.pitchRatio||1)*doppler;source.buffer=buffer;source.playbackRate.value=speed*pitch;volume.gain.value=gain;
    // Offsets and lengths below are buffer seconds; authored pitch advances the buffer faster.
    let offset=Math.max(0,(clock-c.start)/rate)*pitch,when=now+Math.max(0,(c.start-clock)/(rate*speed));
    if(c.loop){source.loop=true;const begin=sample.loopStart||0,end=sample.loopEnd>begin&&sample.loopEnd<=buffer.duration?sample.loopEnd:buffer.duration;source.loopStart=begin;source.loopEnd=end;offset=begin+(offset%(end-begin));}
    if(!c.loop&&offset>=buffer.duration)continue;
    // Positioned voices: every source channel gets the same X3DAudio row (zero channel radius), so
    // the channels are summed into one point, then volume/envelope, then the native stereo pair.
    let pan;if(panned){
     const mono=this.context.createGain(),left=this.context.createGain(),right=this.context.createGain(),merge=this.context.createChannelMerger(2),target=panFor(c,p,n),nodes=[mono,left,right,merge];
     mono.channelCount=1;mono.channelCountMode='explicit';left.gain.value=target[0];right.gain.value=target[1];
     if(n>1){const split=this.context.createChannelSplitter(n);source.connect(split);for(let i=0;i<n;i++)split.connect(mono,i);nodes.push(split);}else source.connect(mono);
     mono.connect(volume);pan={left,right,target,nodes,merge};}else source.connect(volume);
    // A Doppler-shifted one-shot that ends with its sample plays the whole sample at the shifted
    // rate (the engine's frequency ratio changes the duration); an option end still cuts it.
    const endClock=c.loop||doppler===1||Number.isFinite(c.optionEnd)&&c.optionEnd<=c.end?c.end:Math.max(clock,c.start)+(buffer.duration-offset)/pitch*rate;
    const envelope=this.context.createGain(),ep=envelope.gain;
    if((c.nativeWeapon||c.equipmentLoop||c.vehicleEngine&&c.nativeFades)&&ep.linearRampToValueAtTime){
     const begin=Math.max(clock,c.start),end=c.end,bounds=[begin,end];
     for(const f of c.nativeFades)for(const x of [f.key[0],f.inClock,f.outClock])if(x>begin&&x<end)bounds.push(x);
     const sorted=[...new Set(bounds)].sort((a,b)=>a-b);ep.setValueAtTime(nativeEnvelopeAt(c,begin,order),when);
     for(let i=1;i<sorted.length;i++){
      const a=sorted[i-1],b=sorted[i],curve=Float32Array.from({length:257},(_,j)=>nativeEnvelopeAt(c,a+(b-a)*j/256)),time=when+(a-begin)/(rate*speed);
      if(curve.every(v=>v===curve[0]))ep.setValueAtTime(curve[0],time);
      // Ramp knots remain valid when a live audio render quantum advances
      // during setup. Value curves clamp past starts and can then overlap
      // the following interval during a seek or player switch.
      else {ep.setValueAtTime(curve[0],time);for(let j=1;j<curve.length;j++)ep.linearRampToValueAtTime(curve[j],time+(b-a)*j/(256*rate*speed));}
     }
    }
    else if(ep.linearRampToValueAtTime){const attackFade=c.loop||offset>0||c.className!=='WeaponFire';ep.setValueAtTime(attackFade?0:1,when);if(attackFade)ep.linearRampToValueAtTime(1,when+.003);if(!c.loop){const finish=when+Math.min(buffer.duration-offset,(endClock-Math.max(clock,c.start))/rate*pitch)/(speed*pitch);ep.setValueAtTime(1,Math.max(when+.003,finish-.003));ep.linearRampToValueAtTime(0,Math.max(when+.003,finish));}}
    else ep.value=1;
    volume.connect(envelope);
    if(pan){envelope.connect(pan.left);envelope.connect(pan.right);pan.left.connect(pan.merge,0,0);pan.right.connect(pan.merge,0,1);pan.merge.connect(this.output);}else envelope.connect(this.output);
    // Reverb send: a summed mono tap (panned voices are already mono after the summing node).
    const send=this.reverbSend(c,{panned,distanceGain:distanceGainFor(c,p),channels:n});
    if(send){if(pan||n===1)envelope.connect(send);else {const split=this.context.createChannelSplitter(n);envelope.connect(split);for(let i=0;i<n;i++)split.connect(send,i);send.taps=[split];}}
    const voice={source,gain:volume,envelope,pan,send,cue:c,targetGain:gain,targetSend:send?.gain.value,channels:n,doppler,end:endClock};this.sources.set(c.id,voice);
    source.onended=()=>{if(this.sources.get(c.id)===voice)this.sources.delete(c.id);source.disconnect();volume.disconnect();envelope.disconnect();send?.disconnect();send?.taps?.forEach(n=>n.disconnect());pan?.nodes.forEach(n=>n.disconnect());};
    if(c.loop){source.start(when,offset);if(c.nativeWeapon||c.equipmentLoop||c.vehicleEngine)source.stop(when+(c.end-Math.max(clock,c.start))/(rate*speed));}else {source.start(when,offset,Math.min(buffer.duration-offset,(endClock-Math.max(clock,c.start))/rate*pitch));this.started.add(c.id);}
   }
   Object.assign(this.stats,{voices:this.sources.size,region:region?.name||null,clock,decodedBytes:this.decodedBytes});
  }
 }
 const api={Mixer,compile,nativeAnnouncerSchedule,nativeAnnouncerEventHash,position,hash,x3dStereoPan,nativeFunctionGainDb,nativeFadeGain,nativeEnvelopeAt,vehicleEngineIntervals,vehicleSourcePosition,vehicleIdleRange,nativeSourceCents,nativePitchRangeIndex,nativePitchRatio,acceptedFunctionSeries,equipmentLoopFades,equipmentSourcePosition:equipmentPosition,SOUND_CLASSES,nativeFalloff,nativeDistanceGain,nativeDistanceBounds,nativeEffectivePriority,nativeBeats,nativePreemptionVictim,nativePermutationIndex,nativeDetailSchedule,setAcoustics,setDeviceEffects,setEffectSounds,loadAcoustics,nativeEventResponse,acousticsClusterAt,soundEnvironmentAt,soundEnvironmentImpulse,
  SOUND_CLASS_PROPAGATION,NATIVE_SOUND_MIX,NATIVE_DOWNMIX_51_TO_STEREO,X3D_SPEED_OF_SOUND,X3D_FLAGS,x3dCurve,x3dListenerSpace,x3dMatrix51,nativeX3dTerms,nativeBleedPair,nativeSpatialStereo,nativeDopplerCents,nativeObstruction,nativeFilterBend,nativeI3dl2FromEnvironment,nativeReverbParameters,setNativeReverbImpulses};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HaloReplayAudio=api;
})(typeof window==='undefined'?globalThis:window);
