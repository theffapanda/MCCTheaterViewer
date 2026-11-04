import {createNativeFilmState} from './native-film-state.js';
import {runNativeFilmSchedule} from './native-film-scheduler.js';
import {createAcceptedZoomTimeline} from './native-weapon-zoom.js';
import {createNativeCharacterChannelTimeline} from './native-character-channels.js';

// Runtime owns native command/context/object ordering. Publish only after the
// entire schedule succeeds, never a partial accepted-state prefix.
export function connectNativeFilmMechanics(replay,{definitions,nativeDllSha256,runtime,phases}){
 if(!replay.film?.sha256)throw Error('Native film identity required');
 if(nativeDllSha256!=='B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63')throw Error('Supported native DLL identity required');
 const executor=createNativeFilmState({mapSha256:replay.map.sha256,nativeDllSha256,tickRate:replay.rate.value,definitions,runtime});
 const result=runNativeFilmSchedule(replay,executor,phases),updates=replay.nativeFilmInputs.updates;
 if(!updates.length)throw Error('Native film coverage required');
 const nativeZoomStates={schema:'halo3-native-zoom-states/v1',mapHash:replay.map.sha256,filmHash:replay.film.sha256,nativeDllSha256,
  start:[...updates[0].key],end:[...updates.at(-1).endKey],records:result.zoomCheckpoints};
 createAcceptedZoomTimeline({...replay,nativeZoomStates});
 const nativeCharacterChannels={schema:'native-character-channels/v1',mapSha256:replay.map.sha256,filmSha256:replay.film.sha256,nativeDllSha256,records:result.characterChannels};
 createNativeCharacterChannelTimeline({...replay,nativeCharacterChannels});
 result.nativeZoomTransitions={...result.nativeZoomTransitions,filmHash:replay.film.sha256};
 replay.nativeZoomStates=nativeZoomStates;
 replay.nativeCharacterChannels=nativeCharacterChannels;
 replay.nativeZoomTransitions=result.nativeZoomTransitions;
 return result;
}
