// Native object-function evaluation (halo3.dll sha256 b209d845...efb63).
// docs/graphics-evidence-2026-10-24.md section 2.
//  1803463B0 lookup: string id 0 -> 1 (active); 'one' (0x24C) -> 1 (active); 'zero' (0x24D) ->
//            0 (inactive); object-type imports through the per-type handler (object 1803486BC);
//            otherwise the definition's own exports (0x2C-stride block at definition+0xAC/+0xB0).
//  180346118 evaluate one s_object_function_definition (flags +0, import +4, export +8,
//            turn off with +0xC, min value +0x10, function data +0x14, scale by +0x28).
//  18024FA50 + 1802500E4 c_function_definition evaluation; periodic type 3 takes the raw input.
//  1801712A8 periodic table evaluator (12 x 1024 byte table, 36.5714 entries per period).
// Not reproduced (callers must treat as unsupported): 18039B4DC override hook (assumed false),
// parent-object fallthrough (object flags bit 26), flag bit 3 random time offset, colour outputs.
const f = Math.fround;
const clamp01 = x => (x > 0 ? (x < 1 ? x : 1) : 0); // 180346370 / 180348DF3 (NaN -> 0)
const lerp = (a, b, t) => f(a + f(f(b - a) * t));
const PERIODIC_ENTRIES_PER_PERIOD = f(36.57143020629883); // halo3.dll 180847348 (tag_test 14109285C)
const STRING_ID = Object.freeze({ none: 0, one: 0x24c, zero: 0x24d });

// 1801712A8 (== tag_test 1404CB000).
export function periodic(table, type, x) {
  if (type === 0) return 1;
  if (!(table instanceof Uint8Array) || table.length !== 12 * 1024) throw Error('Native periodic table unavailable');
  if (!Number.isInteger(type) || type < 0 || type > 11) throw Error('Native periodic type ' + type);
  const s = f(f(x) * PERIODIC_ENTRIES_PER_PERIOD), frac = f(s % 1);
  const whole = f(s - frac), index = Math.trunc(f(whole + (whole >= 0 ? 0.5 : -0.5))) & 1023, row = type * 1024;
  const a = f(table[row + index] * f(0.003921568859368563));
  let b = f(table[row + ((index + 1) & 1023)] * f(0.003921568859368563));
  if (type === 6 || type === 7) {
    if (a > 0.75 && b < 0.25) b = f(b + 1);
    let y = f(f(f(1 - frac) * a) + f(frac * b));
    if (y > 1) y = f(y - 1);
    return y;
  }
  return f(f(f(1 - frac) * a) + f(frac * b));
}

// Decoded once per distinct definition (11-21): the material animations evaluate every draw, and the base64 decode
// was most of evaluateObjectFunction's self time (run 18 profile).
const decodedData = new Map();
function bytes(base64) {
  if (typeof base64 !== 'string' || !base64) throw Error('Native function data required');
  let b = decodedData.get(base64);
  if (!b) { b = (r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(base64)); decodedData.set(base64, b); }
  return b;
}
// One export-name map per Functions block (the block is the exported definition array, shared by every call).
const exportMaps = new WeakMap(), noFunctions = new Map();
function exportsOf(functions) {
  if (!functions || typeof functions !== 'object') return noFunctions;
  let m = exportMaps.get(functions);
  if (!m) { m = new Map(functions.map(fn => [fn.ExportName?.text, fn])); exportMaps.set(functions, m); }
  return m;
}

// 18024FA50 periodic branch + 18025003B exclusion/clamp + 1802500E4 scalar output mapping.
export function evaluatePeriodicDefinition(data, x, range, table) {
  const b = bytes(data), v = new DataView(b.buffer), r = o => v.getFloat32(o, true);
  if (b[0] !== 3) throw Error('Not a periodic function');
  if (b[2] !== 0) throw Error('Periodic colour output unsupported');
  let y = lerp(r(0x2c), r(0x30), periodic(table, b[0x20], f(f(f(x) * r(0x24)) + r(0x28))));
  if (b[1] & 1) { const y2 = lerp(r(0x40), r(0x44), periodic(table, b[0x34], f(f(f(x) * r(0x38)) + r(0x3c)))); y = f(y + f(f(y2 - y) * range)); }
  if ((b[1] & 8) && y > r(0x14)) y = f(f(r(0x18) - r(0x14)) + y);
  if (b[1] & 4) y = clamp01(y);
  return lerp(r(4), r(8), (b[1] & 4) ? clamp01(y) : y);
}

// functions: the object definition's Functions block as exported (ImportName/ExportName/TurnOffWith/
// ScaleBy {value,text}, Flags {value}, MinimumValue, DefaultFunction.Data.base64).
// imports: Map name -> raw native import value (the object handler clamps it; active = clamped > 0).
// curve(data, x): the existing non-periodic tag-curve evaluator (returns the mapped output).
// randomTimeOffset (seconds, optional): the time offset of a function with the "random time offset" flag. The engine takes it from
// the object datum, which no film carries; without one such a function is refused.
export function evaluateObjectFunction(functions, exportName, { imports, gameSeconds, periodicTable, curve, randomTimeOffset }) {
  const byExport = exportsOf(functions);
  const stack = new Set();
  function lookup(id) { // 1803463B0
    const name = id?.text, value = id?.value;
    if (!value || name === 'invalid') return { value: 1, active: true };
    if (value === STRING_ID.one) return { value: 1, active: true };
    if (value === STRING_ID.zero) return { value: 0, active: false };
    if (imports.has(name)) { const v = clamp01(imports.get(name)); return { value: v, active: v > 0 }; }
    const fn = byExport.get(name);
    if (!fn) throw Error('Native object function input ' + name + ' unavailable');
    return evaluate(fn);
  }
  function evaluate(fn) { // 180346118
    if (stack.has(fn)) throw Error('Recursive object function ' + fn.ExportName?.text);
    stack.add(fn);
    try {
      const flags = fn.Flags?.value ?? 0, data = fn.DefaultFunction?.Data?.base64, type = bytes(data)[0];
      if ((flags & 8) && !Number.isFinite(randomTimeOffset)) throw Error('Native random time offset (flag 3) requires the object datum');
      const seconds = (flags & 8) ? gameSeconds + randomTimeOffset : gameSeconds;
      const mappingControlsActive = !(flags & 2);
      const input = lookup(fn.ImportName);
      let value, active = input.active;
      if (type === 3) {
        if (!Number.isFinite(gameSeconds)) throw Error('Native game time required');
        value = () => f(input.value * evaluatePeriodicDefinition(data, seconds, 1, periodicTable));
      } else if (!input.active && !mappingControlsActive) value = input.value;
      else {
        const x = (flags & 1) ? f(1 - input.value) : input.value;
        value = curve(data, x);
        if (mappingControlsActive) active = value > 0;
      }
      const scaleBy = fn.ScaleBy;
      if (scaleBy?.value && scaleBy.text !== 'invalid') {
        const s = lookup(scaleBy), base = value;
        value = typeof base === 'function' ? () => f(base() * s.value) : f(base * s.value);
        active = active && s.active;
      }
      const resolve = () => (typeof value === 'function' ? value() : value);
      if (active && fn.MinimumValue > 0) active = resolve() > fn.MinimumValue;
      let on = (flags & 4) ? true : active;
      const off = fn.TurnOffWith;
      if (off?.value && off.text !== 'invalid') {
        if (on) { const t = lookup(off); on = t.active && (!(flags & 0x20) || t.value !== 0); }
      }
      // Inactive functions export 0 unless "always exports value" (flag 4 bit 0x10); the
      // periodic value is only needed when it is exported.
      return { value: on || (flags & 0x10) ? clamp01(resolve()) : 0, active: on };
    } finally { stack.delete(fn); }
  }
  const fn = byExport.get(exportName);
  if (!fn) throw Error('Object function ' + exportName + ' absent');
  return evaluate(fn);
}
