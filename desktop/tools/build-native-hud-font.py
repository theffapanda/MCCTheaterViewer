"""Rebuild the HUD font of native-hud-data.js from MCC's own text rasterisation; build-time only (Windows x64).

Usage: python build-native-hud-font.py MCC_ROOT FREETYPE.dll CURRENT_native-hud-data.js OUTPUT.js

MCC draws Halo 3 HUD text (CHUD text widgets and the message feed, font slot 6 = en_x3\\conduit-18) with
FreeType 2.6.0's classic TrueType interpreter35 from FF_ConduitITC-Light.ufont in its PAK, at 18 pt,
96 DPI, transformed x3 (MCCTheaterCapture/native-state-recorder/NativeFontAssets.cpp). H3EK's font_package_x3.bin is a
GDI build of the same face with different advances (R 31 vs MCC 36) and blank line padding in every
cell, so text drew narrower than MCC. This writes MCC's glyphs, bearings, advances and kerning
(rounded as the recorder's host service rounds them) and keeps the current file's strings, layout and
supplemental icon glyphs. It refuses to write unless the recorder's audited R/X/Q and AV values come out.
Needs Pillow only to copy supplemental glyphs out of the current atlas.
"""
import base64, ctypes as c, hashlib, io, json, math, pathlib, re, struct, sys, zlib

mcc, library, current, output = map(pathlib.Path, sys.argv[1:5])
with (mcc / 'mcc/content/paks/MCC-WindowsNoEditor.pak').open('rb') as pak:
    pak.seek(10319640576 + 53)
    font_bytes = pak.read(70440)
font_hash = hashlib.sha256(font_bytes).hexdigest()
if font_hash != '59939819d1a9133171e8683a598965f84893a4f193e215a150b1821074855601':
    raise ValueError('Unexpected MCC Conduit font identity')
library_hash = hashlib.sha256(library.read_bytes()).hexdigest()
if library_hash != '558f16aec5ae86588afa80d46d9f2029c3081dc21015017ef85db7cf25e293a6':
    raise ValueError('Unexpected FreeType runtime identity (the recorder verifies the same DLL)')
if c.sizeof(c.c_long) != 4 or c.sizeof(c.c_void_p) != 8:
    raise RuntimeError('This reader uses the Windows x64 FreeType ABI')

source = current.read_text(encoding='utf8')
data = json.loads(re.search(r'window\.HaloNativeHudData=(\{.*\});\s*$', source, re.S).group(1))
if data.get('schema') != 'halo3-native-hud-font/v1' or data.get('fontScale') != 3:
    raise ValueError('Unexpected native-hud-data.js')

f = c.CDLL(str(library.resolve()))
P = c.c_void_p
class Matrix(c.Structure):
    _fields_ = [('xx', c.c_long), ('xy', c.c_long), ('yx', c.c_long), ('yy', c.c_long)]
class Vector(c.Structure):
    _fields_ = [('x', c.c_long), ('y', c.c_long)]
for name, args in {
    'FT_Init_FreeType': [c.POINTER(P)], 'FT_New_Memory_Face': [P, P, c.c_long, c.c_long, c.POINTER(P)],
    'FT_Set_Char_Size': [P, c.c_long, c.c_long, c.c_uint, c.c_uint], 'FT_Set_Transform': [P, c.POINTER(Matrix), P],
    'FT_Load_Char': [P, c.c_ulong, c.c_int32], 'FT_Get_First_Char': [P, c.POINTER(c.c_uint)],
    'FT_Get_Next_Char': [P, c.c_ulong, c.POINTER(c.c_uint)], 'FT_Get_Kerning': [P, c.c_uint, c.c_uint, c.c_uint, c.POINTER(Vector)],
    'FT_Library_Version': [P, c.POINTER(c.c_int), c.POINTER(c.c_int), c.POINTER(c.c_int)],
    'FT_Property_Set': [P, c.c_char_p, c.c_char_p, P], 'FT_Property_Get': [P, c.c_char_p, c.c_char_p, P],
    'FT_Done_Face': [P], 'FT_Done_FreeType': [P]
}.items():
    getattr(f, name).argtypes = args
f.FT_Get_First_Char.restype = f.FT_Get_Next_Char.restype = c.c_ulong
def check(result):
    if result: raise RuntimeError('FreeType error ' + str(result))
def ptr(p, o): return P.from_address(p + o).value
def i32(p, o): return c.c_int32.from_address(p + o).value
def lround(v): return int(math.floor(v + 0.5)) if v >= 0 else -int(math.floor(-v + 0.5))  # C lround

lib, face = P(), P()
check(f.FT_Init_FreeType(c.byref(lib)))
glyphs, bitmaps, indices, kerning = {}, {}, {}, []
try:
    # MCC's embedded FreeType 2.6.0 only runs the classic interpreter35; the 2.13.2 DLL defaults to 40.
    want, got = c.c_uint(35), c.c_uint(0)
    check(f.FT_Property_Set(lib, b'truetype', b'interpreter-version', c.byref(want)))
    check(f.FT_Property_Get(lib, b'truetype', b'interpreter-version', c.byref(got)))
    if got.value != 35: raise RuntimeError('interpreter35 unavailable')
    font_buffer = c.create_string_buffer(font_bytes)
    check(f.FT_New_Memory_Face(lib, font_buffer, len(font_bytes), 0, c.byref(face)))
    check(f.FT_Set_Char_Size(face, 0, 18 * 64, 96, 96))
    matrix = Matrix(3 * 65536, 0, 0, 3 * 65536)
    f.FT_Set_Transform(face, c.byref(matrix), None)
    version = [c.c_int() for _ in range(3)]
    f.FT_Library_Version(lib, *(c.byref(v) for v in version))
    size, slot = ptr(face.value, 0x80), ptr(face.value, 0x78)
    ascent, descent = lround(i32(size, 0x24) / 64 * 3), lround(-i32(size, 0x28) / 64 * 3)
    index = c.c_uint()
    code = f.FT_Get_First_Char(face, c.byref(index))
    while index.value:
        if 32 <= code <= 0xffff:
            check(f.FT_Load_Char(face, code, 4 | 8))  # FT_LOAD_RENDER | FT_LOAD_NO_BITMAP, as the recorder
            w, h, pitch = i32(slot, 0x6c), i32(slot, 0x68), i32(slot, 0x70)
            if w and h and c.c_ubyte.from_address(slot + 0x82).value != 2: raise ValueError('Expected grayscale glyph')
            pixels = ptr(slot, 0x78)
            bitmaps[code] = [c.string_at(pixels + row * pitch, w) for row in range(h)] if w and h else []
            glyphs[code] = dict(w=w, h=h, originX=i32(slot, 0x90), originY=i32(slot, 0x94), advance=lround(i32(slot, 0x58) / 64))
            indices[code] = index.value
        code = f.FT_Get_Next_Char(face, code, c.byref(index))
    vector = Vector()
    for first, left in indices.items():
        for second, right in indices.items():
            check(f.FT_Get_Kerning(face, left, right, 0, c.byref(vector)))
            # FT_Get_Kerning is untransformed; the host scales and rounds it (NativeFontAssets.cpp).
            offset = lround(vector.x / 64 * 3)
            if offset: kerning.append(dict(FirstCharacter=first, SecondCharacter=second, Offset=offset))
finally:
    if face.value: f.FT_Done_Face(face)
    f.FT_Done_FreeType(lib)

# The recorder's audited MCC values (NativeFontAssets.cpp InitializeNativeFontAssets).
audited = {82: (28, 45, 6, 45, 36), 88: (29, 45, 2, 45, 33), 81: (27, 54, 6, 45, 39)}
for code, want in audited.items():
    g = glyphs[code]
    if (g['w'], g['h'], g['originX'], g['originY'], g['advance']) != want: raise ValueError('MCC glyph check failed for ' + chr(code))
pair = {(k['FirstCharacter'], k['SecondCharacter']): k['Offset'] for k in kerning}
if (ascent, descent) != (57, 18) or pair.get((65, 86)) != -3: raise ValueError('MCC metric check failed')

# Glyphs the MCC face does not provide (HUD icon pages, the supplemental icon font) are copied unchanged
# from the current atlas with their own metrics.
supplemental = {int(code): g for code, g in data['glyphs'].items() if int(code) not in glyphs}
old_atlas = None
if supplemental:
    from PIL import Image
    old_atlas = Image.open(io.BytesIO(base64.b64decode(data['atlas'].split(',', 1)[1]))).convert('RGBA')

width, x, y, row_height = 1024, 1, 1, 0
placed = list(glyphs.items()) + list(supplemental.items())
for code, g in placed:
    if g['w'] == 0 or g['h'] == 0:
        g['x'], g['y'] = 0, 0
        continue
    if x + g['w'] + 1 > width: x, y, row_height = 1, y + row_height + 2, 0
    g['newX'], g['newY'] = x, y
    x += g['w'] + 2
    row_height = max(row_height, g['h'])
height = y + row_height + 1
rgba = bytearray(width * height * 4)
for code, g in placed:
    if 'newX' not in g: continue
    if code in supplemental:
        crop = old_atlas.crop((g['x'], g['y'], g['x'] + g['w'], g['y'] + g['h'])).tobytes()
        for dy in range(g['h']):
            start = ((g['newY'] + dy) * width + g['newX']) * 4
            rgba[start:start + g['w'] * 4] = crop[dy * g['w'] * 4:(dy + 1) * g['w'] * 4]
    else:
        for dy, row in enumerate(bitmaps[code]):
            for dx, alpha in enumerate(row):
                start = ((g['newY'] + dy) * width + g['newX'] + dx) * 4
                rgba[start:start + 4] = bytes((255, 255, 255, alpha))
    g['x'], g['y'] = g.pop('newX'), g.pop('newY')
def chunk(kind, payload):
    return struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload))
raw = b''.join(b'\0' + rgba[row * width * 4:(row + 1) * width * 4] for row in range(height))
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')

ordered = dict(sorted({**{code: {k: g[k] for k in ('x', 'y', 'w', 'h', 'advance', 'originX', 'originY')} for code, g in glyphs.items()},
                       **{code: g for code, g in supplemental.items()}}.items()))
data.update(ascent=ascent, descent=descent, glyphs=ordered, kerning=kerning, atlas='data:image/png;base64,' + base64.b64encode(png).decode())
data['provenance'].update(
    fontPackage='MCC mcc/content/paks/MCC-WindowsNoEditor.pak FF_ConduitITC-Light.ufont (18 pt, 96 DPI, x3)',
    fontSha256=font_hash,
    raster='FreeType ' + '.'.join(str(v.value) for v in version) + ' interpreter35, FT_LOAD_RENDER|FT_LOAD_NO_BITMAP, as MCC\'s embedded FreeType 2.6.0 host '
           '(MCCTheaterCapture/native-state-recorder/NativeFontAssets.cpp); advances and kerning rounded to pixels; audited R/X/Q and AV reproduced',
    freeTypeSha256=library_hash,
    limits='Engine notification timers, HDR text color and curved projection are not yet certified.')
output.write_text('// Generated by desktop/tools/build-native-hud-font.py from installed MCC font and Halo locale assets.\n'
                  'window.HaloNativeHudData=' + json.dumps(data, separators=(',', ':'), ensure_ascii=False) + ';\n', encoding='utf8')
print(json.dumps(dict(glyphs=len(ordered), mcc=len(glyphs), copied=len(supplemental), kerningPairs=len(kerning), atlas=[width, height])))
