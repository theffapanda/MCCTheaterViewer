// Native motion blur: H3EK displacement_motion_blur.hlsl in Halo3Postprocess.motionBlur,
// constants tag_test 1408D5975..1408D5C4D / halo3.dll 18028D3E2..18028D6DD, camera history
// and gate tag_test 1408D8EC0 / halo3.dll 180283F78 (previous = last rendered frame).
// Inhibition alpha: static passes write 0 (motion_blur_static); first-person opaque keeps
// its source alpha (motion_blur_inhibit); world particles blend alpha with their native
// blend mode; FP transparents follow the blur. Per-frame result: LocalScene.motionBlurStatus.
export const motionBlurAvailability=Object.freeze({
 active:true,
 source:'H3EK-displacement-motion-blur',
 inhibition:'static-alpha-0-first-person-source-alpha-particle-native-alpha',
 unresolved:Object.freeze(['per-user crosshair offset: screen centre','sky alpha (native: drawn in transparents: sky after the static clear; viewer: cleared to 0)','map/beam/contrail/light-volume/decal/shot-effect alpha factors still keep destination alpha','patchy fog alpha','distortion buffer absent (do_distortion false)']),
 nativeFrameParity:false
});
