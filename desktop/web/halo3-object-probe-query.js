/* Native3aec3c object probe ray construction and first-success selection.
 * Object radius/up vector/type/flags are native runtime inputs. The trace
 * callback must implement22bd70, including dynamic object exclusions. */
(function(root){'use strict';
const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b));
const fan=[[-10,0,-5],[10,0,-5],[0,-10,-5],[0,10,-5],[0,0,-40],[-10,0,5],[10,0,5],[0,-10,5],[0,10,5]];
function rays(input){
 const {position,up,radius,type,flags,objectFlags,gameStateByte,vertical}=input;
 if(![position,up].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||!Number.isFinite(radius)||![type,flags,objectFlags,gameStateByte].every(Number.isInteger)||typeof vertical!=='boolean')throw Error('Native object probe runtime inputs required');
 const r=Math.max(f(radius),f(.05)),extent=Math.max(r,f(.4));let directions,offsets;
 if(flags&1){directions=fan.map(v=>v.map(x=>mul(x,r)));return directions.map(direction=>({origin:position.map((p,i)=>sub(p,mul(direction[i],.001))),direction}));}
 if(flags&4)throw Error('Native null-direction probe route requires its runtime binding');
 if(vertical){const span=add(extent,extent),zero=mul(span,0);directions=[[zero,zero,mul(span,-1)],[zero,zero,span]];offsets=[[0,0,0],[0,0,0]];}
 else if(type===0&&(objectFlags&4)){
  const span=mul(extent,10),zero=mul(span,0),down=mul(span,-1),rzero=mul(r,0);
  directions=[[zero,zero,down],up.map(v=>mul(v,mul(extent,-3))),up.map(v=>mul(v,mul(extent,-4)))];
  offsets=[[rzero,rzero,r],[mul(zero,-.01),mul(zero,-.01),mul(down,-.01)],up.map(v=>mul(v,r))];
 }else if(type===0||type===6){
  const first=up.map(v=>mul(v,mul(extent,-3))),span=mul(extent,10),zero=mul(span,0),rzero=mul(r,0);
  directions=[first,up.map(v=>mul(v,mul(extent,-4))),[zero,zero,mul(span,-1)]];
  offsets=[first.map(v=>mul(v,-.01)),up.map(v=>mul(v,r)),[rzero,rzero,r]];
 }else{
  const span=mul(extent,10),zero=mul(span,0),height=type===1&&r>2&&(gameStateByte&32)?mul(r,.1):r;
  directions=[[zero,zero,mul(span,-1)]];offsets=[[mul(height,0),mul(height,0),height]];
 }
 return directions.map((direction,i)=>({origin:position.map((p,j)=>add(p,offsets[i][j])),direction}));
}
function query(input,trace){
 if(typeof trace!=='function'||!Number.isInteger(input.excludedObject))throw Error('Native lighting trace and excluded object identity required');
 let rejected=false;const attempted=[];
 for(const ray of rays(input)){
  const result=trace(ray,{staticOnly:false,excludedObject:input.excludedObject});
  if(!Number.isInteger(result?.status)||result.status<0||result.status>5)throw Error('Native22bd70 trace status required');
  attempted.push({ray,status:result.status});
  if(result.status===0)return {status:0,probe:result.probe,canInterpolate:result.canInterpolate,attempted};
  rejected||=result.status===3;
 }
 return {status:rejected?3:2,probe:null,attempted};
}
//3ae77c ordinary-object fallback region. Authored object/model overrides must
//be resolved before entering here; callbacks preserve their native statuses.
function resolveOrdinary({fan,vertical,currentValid},{surface,air,fallback}){
 if(![fan,vertical,currentValid].every(v=>typeof v==='boolean')||![surface,air,fallback].every(v=>typeof v==='function'))throw Error('Native ordinary-object probe controls and source producers required');
 let packet=null,canInterpolate=false;const calls=[];
 function run(kind,fn,...args){const result=fn(...args);if(!Number.isInteger(result?.status)||result.status<0||result.status>5)throw Error('Native probe source status required');calls.push({kind,status:result.status});if(result.probe!==undefined){packet=result.probe;canInterpolate=result.canInterpolate;}return result.status;}
 const failed=s=>s>=1&&s<=4;
 let status=run('surface',surface,fan?1:0,vertical),hadRejected=status===3;
 if(!failed(status))return {accepted:true,probe:packet,canInterpolate,calls};
 if(!vertical&&fan){status=run('surface',surface,1,false);hadRejected||=status===3;if(!failed(status))return {accepted:true,probe:packet,canInterpolate,calls};}
 if(status!==4&&!(hadRejected&&currentValid)){
  status=run('air',air);if(!failed(status))return {accepted:true,probe:packet,canInterpolate,calls};
 }
 if(hadRejected&&currentValid)return {accepted:false,probe:packet,canInterpolate,calls};
 status=run('fallback',fallback);
 return {accepted:status===0,probe:packet,canInterpolate,calls};
}
const api={rays,query,resolveOrdinary};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Halo3ObjectProbeQuery=api;
})(typeof globalThis!=='undefined'?globalThis:this);
