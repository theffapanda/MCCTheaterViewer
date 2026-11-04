// Carry the final camera basis into the map renderer, including vehicle roll.
// Reconstructing it from aim yaw/pitch alone loses the mounted camera's up axis.
export function renderedCamera(camera) {
 camera.updateMatrixWorld(true);
 const m=camera.matrixWorldInverse.elements,w=camera.matrixWorld.elements;
 const forward=[-w[8],-w[9],-w[10]];
 return {mode:'3d',perspective:true,
  center:forward.map((value,i)=>w[12+i]+value),distance:1,safeDistance:1,scale:1,
  viewBasis:[m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]],
  azimuth:Math.atan2(forward[0],forward[1]),elevation:-Math.asin(Math.max(-1,Math.min(1,forward[2]))),
  fov:camera.fov*Math.PI/180,near:camera.near,far:camera.far};
}

// Contract C3 camera fields of FrameIdentity (docs/fidelity-backlog-2026-10-23.md).
// The frame record describes the camera matrices used by the renderer. `world` and
// `foreground` are native target records, not evidence that those projections were
// used. Keep them separately so a trace cannot mistake intended native depth/FOV for
// the presented image. An independent pass supplies foregroundCamera; otherwise
// the record explicitly identifies foreground sharing with the world camera.
import { projectionMatrix, NATIVE_CAMERA } from './first-person-fov.mjs';
export function frameIdentityCamera({ camera, cameraMode, focusObjectId = null, world = null, foreground = null, foregroundCamera = null, foregroundRendered = foreground != null || foregroundCamera != null, viewport }) {
 if (!camera?.isPerspectiveCamera && !camera?.isOrthographicCamera) throw Error('Perspective or orthographic camera required');
 if (!(viewport?.width > 0) || !(viewport?.height > 0)) throw Error('Viewport required');
 camera.updateMatrixWorld(true);
 const worldProjection = renderedProjection(camera);
 const foregroundProjection = foregroundRendered ?
  { ...renderedProjection(foregroundCamera ?? camera), sharedWithWorld: !foregroundCamera || foregroundCamera === camera } : null;
 return { cameraMode, focusObjectId, viewMatrix: Array.from(camera.matrixWorldInverse.elements),
  worldProjection, foregroundProjection, fovYRad: worldProjection.fovY, near: worldProjection.near, far: worldProjection.far,
  intendedNativeProjections: { world: intendedProjection(world), foreground: intendedProjection(foreground) },
  viewport: { w: viewport.width, h: viewport.height } };
}
function renderedProjection(camera) {
 if (!camera?.isPerspectiveCamera && !camera?.isOrthographicCamera) throw Error('Perspective or orthographic camera required');
 const matrix = Array.from(camera.projectionMatrix.elements), perspective = !!camera.isPerspectiveCamera;
 // Derive the angular span from the actual matrix, including zoom/view offsets,
 // instead of reporting the nominal camera.fov left over from a different mode.
 const fovY = perspective ? Math.atan((1 + matrix[9]) / matrix[5]) - Math.atan((-1 + matrix[9]) / matrix[5]) : null;
 const bounds = perspective ? null : { left: (-1 - matrix[12]) / matrix[0], right: (1 - matrix[12]) / matrix[0],
  bottom: (-1 - matrix[13]) / matrix[5], top: (1 - matrix[13]) / matrix[5] };
 return { kind: perspective ? 'perspective' : 'orthographic', fovY, aspect: Math.abs(matrix[5] / matrix[0]),
  near: camera.near, far: camera.far, matrix, bounds, source: 'rendered-camera', rendered: true };
}
const intendedProjection = p => p ? { ...pick(p), kind: p.kind, matrix: projectionMatrix(p), source: p.source,
 status: 'intended-native-reference', rendered: false } : null;
const pick = p => ({ fovY: p.fovY, aspect: p.aspect, near: p.near, far: p.far });

// Assemble only after the complete frame has rendered. A requested/pending
// camera is not a presented FrameIdentity. Fractional film time is the viewer's
// sample position, not recovered native simulation interpolation state.
// The depth-surface report is frozen and replaced (never mutated) when its
// inputs change, so it is shared by reference instead of re-serialised per frame.
function snapshotForegroundState({depthSurface,...rest}){
 const copy=JSON.parse(JSON.stringify(rest));
 if(depthSurface)copy.depthSurface=Object.isFrozen(depthSurface)?depthSurface:JSON.parse(JSON.stringify(depthSurface));
 return copy;
}
export function presentedFrameIdentity({cameraRecord,identity,clock,order=null,frameId=null,graphicsSettings={},foregroundState=null}) {
 if(!cameraRecord?.worldProjection?.rendered)throw Error('Actual rendered camera record required');
 if(!Number.isFinite(clock)||clock<0)throw Error('Nonnegative film clock required');
 const filmHash=identity?.filmSha256??identity?.filmHash??null,mapHash=identity?.mapSha256??identity?.mapHash??null,suppliedDllHash=identity?.halo3Sha256??identity?.dllHash??null,dllHash=suppliedDllHash??NATIVE_CAMERA.dllSha256;
 const tick=Math.floor(clock),alpha=clock-tick;
 return {schema:'mcc-frame-identity/v1',filmHash,mapHash,dllHash,tick,alpha,sampleClock:clock,
  order:Number.isFinite(order)?order:null,frameId,...cameraRecord,
  graphicsSettings:JSON.parse(JSON.stringify(graphicsSettings)),
  foregroundState:foregroundState?snapshotForegroundState(foregroundState):null,
  provenance:{camera:'rendered-matrices',time:'viewer-film-sample',identity:filmHash&&mapHash&&dllHash?'complete':'partial',dll:suppliedDllHash?'supplied-frame-identity':'projection-reference-build',nativeAcceptedInterpolation:false,nativeImageMatched:false}};
}
