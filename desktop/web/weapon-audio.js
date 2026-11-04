/* Main replay-owned audio. Native action timeline is the sole cue source. */
(function(root){
  'use strict';
  function cuesFor(actions, manifest, rate=60){
    const cues=[],byId=new Map((actions||[]).map(a=>[a.id,a]));
    for(const a of actions||[]){
      if(manifest.cueFilter&&(a.profileId!==manifest.cueFilter.profileId||a.kind!==manifest.cueFilter.kind))continue;
      const fireTag=a.kind==='fire'&&manifest.fireTags?.[a.profileId];
      const sounds=fireTag?[{seconds:0,tag:fireTag}]:a.sounds||[];
      sounds.forEach((sound,i)=>{
        const variants=manifest.sounds?.[sound.tag];
        if(!variants?.length)return;
        const seed=Array.from(a.id+':'+i).reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,0);
        const sample=variants[seed%variants.length], start=a.start[0]+sound.seconds*rate;
        const nextFire=a.cancelledBy&&byId.get(a.cancelledBy)?.kind==='fire';
        const boundary=a.kind==='fire'&&(!a.cancelledBy||nextFire)?(a.lifetimeEnd?.[0]??Infinity):a.end[0];
        const end=Math.min(boundary,start+sample.duration*rate);
        if(end>start)cues.push({id:a.id+':'+i,trackId:a.trackId,start,end,url:sample.url,order:a.start[1]});
      });
    }
    return cues.sort((a,b)=>a.start-b.start||a.order-b.order);
  }
  class Scheduler{
    constructor({contextFactory=()=>new (root.AudioContext||root.webkitAudioContext)({sampleRate:48000}),fetcher=root.fetch?.bind(root),onStatus=()=>{}}={}){
      this.contextFactory=contextFactory;this.fetcher=fetcher;this.onStatus=onStatus;this.buffers=new Map();this.sources=new Map();this.cues=[];this.enabled=false;this.last=null;this.generation=0;
    }
    async load(url='audio/manifest.json'){
      try{
        const response=await this.fetcher(url);if(!response.ok)throw Error('Audio cache unavailable');
        const manifest=await response.json();if(manifest.schema!=='halo3-weapon-audio/v1')throw Error('Unsupported audio cache');
        if(!Object.values(manifest.sounds||{}).some(v=>v.length))throw Error('BR/AR audio has not been extracted yet');
        this.manifest=manifest;this.onStatus('Audio cache ready');return true;
      }catch(error){this.onStatus(error.message);return false;}
    }
    async enable(){
      this.context ||= this.contextFactory();await this.context.resume();
      if(!this.manifest&&!await this.load())return false;
      this.output ||= this.context.createGain();this.output.gain.value=this.manifest.gain??0.25;
      this.output.disconnect();this.output.connect(this.context.destination);
      try{
        await Promise.all([...new Set(Object.values(this.manifest.sounds).flat().map(s=>s.url))].map(async url=>{
          if(this.buffers.has(url))return;
          const response=await this.fetcher(url);if(!response.ok)throw Error('Audio sample unavailable: '+url);
          this.buffers.set(url,await this.context.decodeAudioData(await response.arrayBuffer()));
        }));
        this.rebuild();
        this.enabled=true;this.last=null;this.onStatus('Weapon audio on');return true;
      }catch(error){this.onStatus(error.message);return false;}
    }
    rebuild(){this.cues=cuesFor(this.timeline?.all,this.manifest||{},this.timeline?.rate||60);this.maxTail=this.cues.reduce((n,c)=>Math.max(n,c.end-c.start),0);}
    setTimeline(timeline){if(timeline===this.timeline)return;this.stop();this.timeline=timeline;this.rebuild();this.last=null;}
    stop(){this.generation++;for(const s of this.sources.values()){try{s.stop();}catch{}s.disconnect();}this.sources.clear();}
    disable(){this.enabled=false;this.stop();this.last=null;this.onStatus('Weapon audio off');}
    update(state){
      const {clock,playing,speed=1,rate=60,focusTrack,order=Infinity}=state;
      const previous=this.last;this.last={...state};
      if(!this.enabled||!playing||speed<=0){if(this.sources.size)this.stop();return;}
      const reset=!previous||!previous.playing||previous.speed!==speed||previous.rate!==rate||previous.focusTrack!==focusTrack||clock<previous.clock||clock-previous.clock>rate*.5*speed;
      if(reset)this.stop();
      for(const [id,s] of this.sources)if(clock>=s.cue.end){try{s.stop();}catch{}s.disconnect();this.sources.delete(id);}
      let lo=0,hi=this.cues.length;while(lo<hi){const mid=(lo+hi)>>>1;if(this.cues[mid].start<clock-(this.maxTail||0))lo=mid+1;else hi=mid;}
      for(let i=lo;i<this.cues.length&&this.cues[i].start<=clock;i++){const cue=this.cues[i];
        if(cue.trackId!==focusTrack||cue.start>clock||cue.end<=clock||cue.start===clock&&cue.order>order||this.sources.has(cue.id))continue;
        // Normal playback crosses cues once; pause/seek/rate/camera changes resume an active cue at its recorded offset.
        if(!reset&&(cue.start<previous.clock||cue.start===previous.clock&&cue.order<=(previous.order??Infinity)))continue;
        const buffer=this.buffers.get(cue.url);if(!buffer)continue;
        const offset=(clock-cue.start)/rate;if(offset>=buffer.duration)continue;
        const source=this.context.createBufferSource();source.buffer=buffer;source.playbackRate.value=speed;source.cue=cue;source.connect(this.output);
        this.sources.set(cue.id,source);source.onended=()=>{if(this.sources.get(cue.id)===source)this.sources.delete(cue.id);source.disconnect();};
        source.start(0,offset,Math.min(buffer.duration-offset,(cue.end-clock)/rate));
      }
    }
  }
  const api={Scheduler,cuesFor};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HaloWeaponAudio=api;
})(typeof window==='undefined'?globalThis:window);
