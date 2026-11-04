// Separate map-authored vehicle assets from captured per-frame runtime state.
// Scenario placement is creation metadata, not evidence of a film-frame pose.
(function(root){'use strict';
function createVehicleAssetPacket({assets,definitionId}){
 if(assets?.schema!=='halo3-native-vehicle-assets/v1'||!Array.isArray(assets.definitions))throw Error('Native vehicle asset manifest required');
 if(typeof assets.mapSha256!=='string'||!/^[a-f0-9]{64}$/.test(assets.mapSha256))throw Error('Map-bound vehicle asset manifest required');
 const definition=assets.definitions.find(d=>d.definitionId===definitionId);
 if(!definition)return null;
 return {schema:'halo3-vehicle-asset/v1',mapSha256:assets.mapSha256,definitionId:definition.definitionId,definitionTag:definition.definitionTag??null,hlmtTagId:definition.hlmtTagId??null,modelTagId:definition.modelTagId,modelTag:definition.modelTag??null,model:definition.model,materials:definition.materials,defaultModelVariant:definition.defaultModelVariant??null,authoredVariants:definition.authoredVariants??null};
}
function createVehicleFramePacket({asset,vehicle,frame}){
 if(asset?.schema!=='halo3-vehicle-asset/v1'||!vehicle||!frame||typeof frame.mapSha256!=='string'||!/^[a-f0-9]{64}$/.test(frame.mapSha256))throw Error('Vehicle asset, sampled vehicle and frame required');
 if(asset.mapSha256!==frame.mapSha256)throw Error('Vehicle asset and frame map identity mismatch');
 if(asset.definitionId!==vehicle.tagIndex)return null;
 if(asset.hlmtTagId!=null&&vehicle.modelTagId!==undefined&&asset.hlmtTagId!==vehicle.modelTagId)return null;
 if(vehicle.renderModelTagId!==undefined&&asset.modelTagId!==vehicle.renderModelTagId)return null;
 if((typeof frame.captureEpoch!=='string'&&!Number.isInteger(frame.captureEpoch))||frame.captureEpoch==='')return null;
 if((typeof frame.runtimeGeneration!=='string'&&!Number.isInteger(frame.runtimeGeneration))||frame.runtimeGeneration==='')return null;
 const p=vehicle.position,o=vehicle.orientation;
 if(!p||p.saturated||!Array.isArray(p.xyz)||p.xyz.length!==3||!p.xyz.every(Number.isFinite)||!o||!Array.isArray(o.value)||o.value.length!==4||!o.value.every(Number.isFinite))return null;
 // World pose is safe only after the same snapshot positively reports unparented.
 const parent=vehicle.parent;
 if(!parent||parent.value!==null)return null;
 const s=vehicle.scale;
 if(!s||!Number.isFinite(s.value))return null;
 const sameEpoch=value=>value?.captureEpoch===frame.captureEpoch&&value?.runtimeGeneration===frame.runtimeGeneration;
 if(vehicle.runtimeGeneration!==frame.runtimeGeneration||!sameEpoch(p)||!sameEpoch(o)||!sameEpoch(s)||!sameEpoch(parent))return null;
 const selection=vehicle.selection;
 if(selection?.accepted!==true||selection.captureEpoch!==frame.captureEpoch||selection.runtimeGeneration!==frame.runtimeGeneration||typeof selection.variant!=='string'||!asset.authoredVariants?.some(v=>v.name===selection.variant)||!Array.isArray(selection.regions)||selection.regions.length===0)return null;
 // All submitted vehicle sections use the native final model pose, including
 // vertexFormat 2 skin palettes. Authored inverse binds are asset data only.
 const pose=vehicle.finalNodePose;
 if(!Array.isArray(asset.model?.nodes)||!asset.model.nodes.length||!pose||pose.source!=='native-final-node-pose'||pose.mapSha256!==frame.mapSha256||pose.instanceId!==vehicle.id||!sameEpoch(pose)||!(pose.values instanceof Float32Array)||pose.values.length!==asset.model.nodes.length*13||!pose.values.every(Number.isFinite))return null;
 return {schema:'halo3-vehicle-frame/v1',mapSha256:frame.mapSha256,frame:{clock:frame.clock,order:frame.order,captureEpoch:frame.captureEpoch},instanceId:vehicle.id,runtimeGeneration:frame.runtimeGeneration,assetRef:{definitionId:asset.definitionId,modelTagId:asset.modelTagId},transform:{position:p.xyz,orientation:o.value,scale:s.value,source:{positionBit:p.sourceBit??null,orientationBit:o.sourceBit??null,scaleBit:s.sourceBit??null}},selection:{variant:selection.variant,regions:selection.regions},finalNodePose:pose};
}
const api={createVehicleAssetPacket,createVehicleFramePacket};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Halo3VehicleRenderInputs=api;
})(globalThis);
