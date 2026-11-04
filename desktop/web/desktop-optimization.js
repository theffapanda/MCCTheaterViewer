/* Defer the obstruction tree until playback preparation or the first collision query. */
(function () {
  'use strict';
  const prototype = window.HaloRenderer.Renderer.prototype;
  const build = prototype.buildCameraBvh, obstruction = prototype.cameraObstructionDistance;
  prototype.buildCameraBvh = function () { this.desktopBvhPending = true; return null; };
  prototype.prepareCameraBvh = function () {
    if (this.desktopBvhPending || !this.cameraBvh || this.cameraBvhPositions !== this.positions || this.cameraBvhIndices !== this.indices) {
      this.cameraBvh = build.call(this);
      this.cameraBvhPositions = this.positions; this.cameraBvhIndices = this.indices;
      this.desktopBvhPending = false;
    }
    return this.cameraBvh;
  };
  prototype.cameraObstructionDistance = function (...args) {
    this.prepareCameraBvh();
    return obstruction.apply(this, args);
  };
})();
