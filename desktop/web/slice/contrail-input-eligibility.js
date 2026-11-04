// Shared authored-input diagnostics. Complete dependencies do not certify native point membership.
import './native-particle-functions.js';
export function propertyInputDependencies(gpu,index){
 const p=gpu?.properties?.[index];if(!Array.isArray(p)||p.length!==4)throw Error('Missing authored compiled property');
 if(p[1]&2097152)return [];
 const ids=new Set([(p[3]>>>17)&31]);
 if(p[1]&31)ids.add((p[1]>>>5)&31);
 const modifier=p[2]&3;if(modifier===1||modifier===2)ids.add((p[2]>>>2)&31);else if(modifier)throw Error('Unsupported authored modifier');
 return [...ids].sort((a,b)=>a-b);
}
const dependencyCache=new WeakMap();
export function contrailPropertyEligibility(gpu,indices,inputs){
 if(!gpu||typeof gpu!=='object')throw Error('Missing authored compiled property');
 let cache=dependencyCache.get(gpu);if(!cache){cache=new Map();dependencyCache.set(gpu,cache);}
 const key=indices.join(',');let entry=cache.get(key),same=!!entry;
 if(same)for(let j=0;j<indices.length;j++){const p=gpu?.properties?.[indices[j]],s=entry.signature[j];if(!Array.isArray(p)||p.length!==4||p[1]!==s[0]||p[2]!==s[1]||p[3]!==s[2]){same=false;break;}}
 if(!same){entry={required:[...new Set(indices.flatMap(i=>propertyInputDependencies(gpu,i)))].sort((a,b)=>a-b),signature:indices.map(i=>gpu.properties[i].slice(1))};cache.set(key,entry);}
 const required=entry.required.slice(),missing=required.filter(i=>!Number.isFinite(inputs?.[i]));
 return {status:missing.length?'unknown':'complete',required,missing};
}
export function evaluateJoinedContrailProperty(gpu,index,inputs){
 const status=contrailPropertyEligibility(gpu,[index],inputs);if(status.status!=='complete')return {...status,value:null};
 return {...status,value:globalThis.HaloNativeFunctions.evaluateProperty(gpu,index,inputs)};
}
export function nativeTracerEligibility(roundsBetweenTracers,{acceptedDecision,acceptedDecisionEvidence}={}){
 if(!Number.isSafeInteger(roundsBetweenTracers)||roundsBetweenTracers<0)throw Error('Missing authored tracer interval');
 if(roundsBetweenTracers===0)return {status:'complete',eligible:true,reason:'All rounds authored as tracers; phase cannot affect eligibility'};
 if(typeof acceptedDecision!=='boolean'||!Array.isArray(acceptedDecisionEvidence)||!acceptedDecisionEvidence.length)return {status:'unknown',eligible:null,reason:'Actual native tracer eligibility decision required; counter increment/reset order still unproven'};
 return {status:'complete',eligible:acceptedDecision};
}

