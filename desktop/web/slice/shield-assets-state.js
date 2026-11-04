// Loaded map data supplies authored shield inputs; map identity never selects
// an engine equation or a replacement manifest.
function resolveShieldTag(manifest,sourceMapHash,tag){
 const unavailable=reason=>({supported:false,reason,settings:null});
 if(typeof sourceMapHash!=='string'||!sourceMapHash)return unavailable('missing-source-map-identity');
 if(!manifest)return unavailable('missing-authored-shield-assets');
 if(manifest.schema!=='halo3-native-shields/v1')return unavailable('unsupported-shield-schema');
 if(manifest.sha256!==sourceMapHash)return unavailable('shield-assets-map-identity-mismatch');
 if(typeof tag!=='string'||!tag||!Array.isArray(manifest.shields))return unavailable('missing-authored-shield-reference');
 const settings=manifest.shields.find(s=>s.tag===tag);
 if(!settings)return unavailable('unresolved-authored-shield-reference');
 for(const field of ['extrusion','textureScale','scrollSpeed'])if(!Number.isFinite(settings[field]))return unavailable('missing-authored-shield-parameter:'+field);
 for(const [field,size] of [['plasma1',3],['plasma2',3],['impact1',4],['impact2',4],['impactAmbient',4],['overshield1',4],['overshield2',4],['overshieldAmbient',4]])if(!Array.isArray(settings[field])||settings[field].length!==size||!settings[field].every(Number.isFinite))return unavailable('missing-authored-shield-parameter:'+field);
 for(const field of ['noise1','noise2'])if(typeof settings[field]?.file!=='string'||!settings[field].file||typeof settings[field]?.sha256!=='string'||!settings[field].sha256)return unavailable('missing-authored-shield-texture:'+field);
 return {supported:true,reason:null,settings};
}

export function resolveShieldSettings(manifest,sourceMapHash){
 return resolveShieldTag(manifest,sourceMapHash,manifest?.defaultShield);
}

// Halo 3 `hlmt` model tags bind first-person and third-person `shit` tags
// separately. A missing binding means there is no authored shell for that view.
export function resolveModelShieldSettings(manifest,sourceMapHash,modelTag,view){
 const unavailable=reason=>({supported:false,reason,settings:null});
 if(view!=='firstPerson'&&view!=='thirdPerson')return unavailable('invalid-shield-view');
 if(typeof modelTag!=='string'||!modelTag)return unavailable('missing-authored-model-reference');
 const base=resolveShieldTag(manifest,sourceMapHash,manifest?.defaultShield);
 if(!base.supported)return base;
 const model=manifest.models?.find(m=>m.tag===modelTag);
 if(!model)return unavailable('missing-authored-model-shield-binding');
 // A missing third-person override uses the authored global settings; an
 // absent first-person reference does not authorize a camera-space shell.
 const tag=view==='thirdPerson'&&!model.thirdPerson?manifest.defaultShield:model[view];
 return resolveShieldTag(manifest,sourceMapHash,tag);
}
