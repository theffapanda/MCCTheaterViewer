// Source strings/item icons and extracted font pixels. Selection and placement
// are playback reconstruction; no claim of a native CHUD producer or timing.
export function drawInteractionPrompt(ctx,font,packet,visible=()=>true){
 const result={visible:false,nativeVerified:false,source:packet?.source??null,candidates:packet?.candidates?.length||0,unsupported:[]};
 const resolver=window.HaloInteractions??(window.HaloHost||window.parent).HaloInteractions;
 const selected=packet?.candidates?.find(p=>!p.position||visible(p));if(!selected||!resolver)return result;
 const bindings=selected.kind==='boarding-melee'?{0xe45f:'F',0xe445:'F'}:selected.kind==='boarding-grenade'?{0xe456:'G',0xe445:'G'}:{};
 const displayed=selected.kind.startsWith('boarding-')?packet.candidates.filter(p=>p.kind.startsWith('boarding-')&&p.datum===selected.datum):selected.kind==='weapon'?packet.candidates.filter(p=>p.kind==='weapon'&&p.datum===selected.datum):[selected];
 const text=displayed.map(p=>resolver.resolveText(p.text,bindings)).join('\n'),lines=text.replace(/\r/g,'').split('\n');
 const missing=[...text].filter(c=>c!=='\r'&&c!=='\n'&&!font.data.glyphs[c.codePointAt(0)]).map(c=>c.codePointAt(0));
 if(missing.length){result.unsupported.push({stringId:selected.stringId,reason:'source-input-glyph-unresolved',codepoints:[...new Set(missing)]});return result;}
 const layout=font.data.layout,scale=layout.stateScale||1.25,unit=scale/font.data.fontScale,lineHeight=(font.data.ascent+font.data.descent)*unit;
 const top=360+720*(layout.stateAnchorY||.15),bounds=[];
 ctx.save();ctx.fillStyle='#9bdcff';ctx.globalAlpha=1;
 for(const [i,line]of lines.entries()){const width=font.measure(line,scale),x=640-width/2,baseline=top+font.data.ascent*unit+i*lineHeight;font.draw(ctx,line,x,baseline,{scale});bounds.push({x,y:baseline-font.data.ascent*unit,width,height:lineHeight});}ctx.restore();
 return {...result,visible:true,text,selected,displayed,bounds,inputLayout:'viewer-keyboard',placementSource:'source-state-text-scale-with-reconstructed-centered-anchor'};
}
