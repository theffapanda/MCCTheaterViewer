// Exact, sparse reads of captured native pose samples. These records came from
// engine memory polls; they are not coherent presented frames or manager state.
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const lowerHash = value => typeof value === 'string' ? value.toLowerCase() : '';
const asBytes = value => value instanceof Uint8Array ? value : new Uint8Array(value);
const verifiedOpen = Symbol('verified native animation frame stream');

async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) throw Error('SHA-256 verification is unavailable');
  return hex(await globalThis.crypto.subtle.digest('SHA-256', asBytes(bytes)));
}

function sameIdentity(actual, expected) {
  for (const key of ['filmSha256', 'mapSha256', 'halo3Sha256']) {
    if (expected?.[key] && lowerHash(actual?.[key]) !== lowerHash(expected[key])) return false;
  }
  return true;
}

export class NativeAnimationFrameStream {
  static async open({indexEntry, manifestBytes, poseBuffer, expectedIdentity}) {
    if (!indexEntry || !manifestBytes || !poseBuffer) throw Error('Incomplete native frame stream');
    const manifestHash = await sha256(manifestBytes);
    if (manifestHash !== lowerHash(indexEntry.manifestSha256)) throw Error('Native frame manifest hash mismatch');
    const manifest = JSON.parse(new TextDecoder().decode(asBytes(manifestBytes)));
    if (!sameIdentity(manifest.identity, indexEntry) ||
        !sameIdentity(manifest.identity, expectedIdentity)) {
      throw Error('Native frame stream identity mismatch');
    }
    if (manifest.poseBuffer?.file !== indexEntry.bufferFile ||
        lowerHash(manifest.poseBuffer?.sha256) !== lowerHash(indexEntry.bufferSha256)) {
      throw Error('Native frame stream buffer identity mismatch');
    }
    const actualBufferHash = await sha256(poseBuffer);
    if (actualBufferHash !== lowerHash(manifest.poseBuffer.sha256)) {
      throw Error('Native frame stream pose hash mismatch');
    }
    return new NativeAnimationFrameStream(manifest, poseBuffer, verifiedOpen);
  }

  constructor(manifest, poseBuffer, token) {
    if (token !== verifiedOpen) throw Error('Open native frame streams through SHA-256 verification');
    if (manifest?.schema !== 'native-animation-frame-stream/v1' ||
        typeof manifest?.timebase?.captureIsAtomicUpdate !== 'boolean' ||
        typeof manifest?.timebase?.captureIsPresentedFrame !== 'boolean' ||
        !Array.isArray(manifest.rigs) || !Array.isArray(manifest.records)) {
      throw Error('Invalid native frame stream schema');
    }
    const bytes = asBytes(poseBuffer);
    if (bytes.byteLength !== manifest.poseBuffer?.byteLength) throw Error('Invalid native frame pose length');
    this.poseBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    this.manifest = manifest;
    this.poseStatus = manifest.timebase.captureIsPresentedFrame ?
      'native-presented-frame-pose' : manifest.timebase.captureIsAtomicUpdate ?
      'native-atomic-update-pose' : 'observed-engine-poll-pose';
    this.byObject = new Map();
    this.byTick = new Map();
    this.unboundByTick = new Map();
    this.rigs = new Map();
    for (const rig of manifest.rigs) {
      if (!rig.rigId || !Number.isSafeInteger(rig.nodeCount) || rig.nodeCount < 1 ||
          rig.nodeStrideBytes !== 52 || rig.skeleton?.length !== rig.nodeCount ||
          this.rigs.has(rig.rigId)) throw Error('Invalid native frame rig');
      this.rigs.set(rig.rigId, rig);
    }
    for (const record of manifest.records) {
      const rig = this.rigs.get(record.rigId);
      if (!rig || !Number.isSafeInteger(record.engineClockTick) ||
          !Number.isSafeInteger(record.poseOffset) || record.poseOffset < 0 ||
          record.poseOffset % 4 ||
          record.poseOffset + rig.nodeCount * rig.nodeStrideBytes > bytes.byteLength) {
        throw Error('Invalid native frame record');
      }
      const target = record.bindingStatus === 'validated-track-window' ? this.byTick : this.unboundByTick;
      if (record.bindingStatus === 'validated-track-window') {
        if (!Number.isSafeInteger(record.trackId) || !record.objectKey) throw Error('Missing verified lifetime');
        const key = `${record.trackId}:${record.objectKey}`;
        let ticks = this.byObject.get(key);
        if (!ticks) this.byObject.set(key, ticks = new Map());
        if (ticks.has(record.engineClockTick)) throw Error('Duplicate native object/tick sample');
        ticks.set(record.engineClockTick, record);
      } else if (record.bindingStatus !== 'outside-validated-track-window' ||
                 record.trackId !== null || record.objectKey !== null) {
        throw Error('Unverified native frame has an object binding');
      }
      let records = target.get(record.engineClockTick);
      if (!records) target.set(record.engineClockTick, records = []);
      records.push(record);
    }
  }

  // Never interpolates, carries a previous pose, or crosses an object lifetime.
  seek({trackId, objectKey, engineClockTick}) {
    if (!Number.isSafeInteger(engineClockTick) || !Number.isSafeInteger(trackId) || !objectKey) {
      throw Error('Exact native seek requires tick, track and lifetime');
    }
    const ticks = this.byObject.get(`${trackId}:${objectKey}`);
    if (!ticks) return {status: 'unknown-object-lifetime', record: null, values: null};
    const record = ticks.get(engineClockTick);
    if (!record) return {status: 'no-observed-sample-at-tick', record: null, values: null};
    const rig = this.rigs.get(record.rigId);
    return {status: this.poseStatus, record,
      provenance: {sourceKind: this.manifest.source?.kind ?? null,
        atomicUpdate: this.manifest.timebase.captureIsAtomicUpdate,
        presentedFrame: this.manifest.timebase.captureIsPresentedFrame},
      values: new Float32Array(this.poseBuffer, record.poseOffset, rig.nodeCount * 13)};
  }

  // A tick group is an index of observations, not proof of atomic frame capture.
  observationsAtTick(engineClockTick) {
    if (!Number.isSafeInteger(engineClockTick)) throw Error('Invalid engine clock tick');
    return {verified: this.byTick.get(engineClockTick) || [],
      unbound: this.unboundByTick.get(engineClockTick) || []};
  }
}
