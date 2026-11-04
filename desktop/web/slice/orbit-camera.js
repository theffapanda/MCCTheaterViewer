import * as T from './three.module.js';

// Keep the camera object shared by depth/effect passes; change its projection
// to the exact parent orbit viewport rather than using the close-up camera.
export function applyOrbitCamera(camera,source,width,height,basis){
 const m=basis(source),back=new T.Vector3(m[2],m[5],m[8]);
 camera.up.set(m[1],m[4],m[7]);
 camera.position.fromArray(source.center).addScaledVector(back,1500);
 camera.lookAt(new T.Vector3(...source.center));
 camera.near=0;camera.far=3000;
 camera.isPerspectiveCamera=false;camera.isOrthographicCamera=true;
 const halfWidth=width/(2*source.scale),halfHeight=height/(2*source.scale);
 camera.projectionMatrix.makeOrthographic(-halfWidth,halfWidth,halfHeight,-halfHeight,camera.near,camera.far);
 camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
 camera.updateMatrixWorld(true);
}
