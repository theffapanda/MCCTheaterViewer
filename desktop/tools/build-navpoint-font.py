"""Reproduce MCC slot 6 with FreeType; build-time only (Windows x64).

Usage: python build-navpoint-font.py FONT.ttf-or-MCC.pak FREETYPE.dll OUTPUT.js [POINTS GLOBAL]
The font is FF_ConduitITC-Light.ufont from the installed MCC PAK. The PAK
offset below is build-specific; the payload hash must match before use.
No OS font substitution, browser font sizing, or guessed advance widths.
POINTS is the retail halo3.dll slot size (RVA 0x20C85F switch): slot 6 = 18,
slots 1 and 9 = 16. GLOBAL names the browser global the atlas is bound to.
"""
import base64, ctypes as c, hashlib, json, pathlib, struct, sys, zlib

font, library, output = map(pathlib.Path, sys.argv[1:4])
points = int(sys.argv[4]) if len(sys.argv) > 4 else 18
global_name = sys.argv[5] if len(sys.argv) > 5 else 'HaloPlayerNavpointFont'
if font.suffix.lower() == '.pak':
    with font.open('rb') as pak:
        pak.seek(10319640576 + 53)
        font_bytes = pak.read(70440)
else:
    font_bytes = font.read_bytes()
font_hash = hashlib.sha256(font_bytes).hexdigest()
if font_hash != '59939819d1a9133171e8683a598965f84893a4f193e215a150b1821074855601':
    raise ValueError('Unexpected MCC Conduit font identity')
if c.sizeof(c.c_long) != 4 or c.sizeof(c.c_void_p) != 8:
    raise RuntimeError('This reader uses the Windows x64 FreeType ABI')
f = c.CDLL(str(library.resolve()))
P = c.c_void_p
class Matrix(c.Structure):
    _fields_ = [('xx', c.c_long), ('xy', c.c_long), ('yx', c.c_long), ('yy', c.c_long)]
class Vector(c.Structure):
    _fields_ = [('x', c.c_long), ('y', c.c_long)]
for name, args in {
    'FT_Init_FreeType': [c.POINTER(P)], 'FT_New_Memory_Face': [P, P, c.c_long, c.c_long, c.POINTER(P)],
    'FT_Set_Char_Size': [P, c.c_long, c.c_long, c.c_uint, c.c_uint],
    'FT_Set_Transform': [P, c.POINTER(Matrix), P], 'FT_Load_Char': [P, c.c_ulong, c.c_int32],
    'FT_Get_First_Char': [P, c.POINTER(c.c_uint)], 'FT_Get_Next_Char': [P, c.c_ulong, c.POINTER(c.c_uint)],
    'FT_Get_Kerning': [P, c.c_uint, c.c_uint, c.c_uint, c.POINTER(Vector)],
    'FT_Library_Version': [P, c.POINTER(c.c_int), c.POINTER(c.c_int), c.POINTER(c.c_int)],
    'FT_Done_Face': [P], 'FT_Done_FreeType': [P]
}.items():
    getattr(f, name).argtypes = args
f.FT_Get_First_Char.restype = f.FT_Get_Next_Char.restype = c.c_ulong
def check(result):
    if result: raise RuntimeError('FreeType error ' + str(result))
def ptr(p, o): return P.from_address(p + o).value
def i32(p, o): return c.c_int32.from_address(p + o).value
lib, face = P(), P()
check(f.FT_Init_FreeType(c.byref(lib)))
font_buffer = c.create_string_buffer(font_bytes)
check(f.FT_New_Memory_Face(lib, font_buffer, len(font_bytes), 0, c.byref(face)))
try:
    check(f.FT_Set_Char_Size(face, 0, points * 64, 96, 96))
    matrix = Matrix(3 * 65536, 0, 0, 3 * 65536)
    f.FT_Set_Transform(face, c.byref(matrix), None)
    version = [c.c_int() for _ in range(3)]
    f.FT_Library_Version(lib, *(c.byref(v) for v in version))
    slot = ptr(face.value, 0x78)
    # FT_Size_Metrics (face->size + 0x18): ascender/descender in 26.6 pixels,
    # untransformed, so scale by the same factor of 3 as the glyphs.
    size = ptr(face.value, 0x80)
    ascent, descent = round(i32(size, 0x24) / 64 * 3), round(-i32(size, 0x28) / 64 * 3)
    if points == 18 and (ascent, descent) != (57, 18):
        raise ValueError('FreeType size metrics do not reproduce the audited 18-point atlas')
    glyphs, indices, bitmaps = {}, {}, {}
    index = c.c_uint()
    code = f.FT_Get_First_Char(face, c.byref(index))
    while index.value:
        if 32 <= code <= 0xffff:
            # FT_LOAD_RENDER | FT_LOAD_NO_BITMAP, default face hinting.
            check(f.FT_Load_Char(face, code, 4 | 8))
            w, h, pitch = i32(slot, 0x6c), i32(slot, 0x68), i32(slot, 0x70)
            pixel_mode = c.c_ubyte.from_address(slot + 0x82).value
            if w and h and pixel_mode != 2: raise ValueError('Expected grayscale glyph')
            pixels = ptr(slot, 0x78)
            bitmaps[code] = [c.string_at(pixels + row * pitch, w) for row in range(h)]
            glyphs[code] = dict(w=w, h=h, originX=i32(slot, 0x90), originY=i32(slot, 0x94), advance=i32(slot, 0x58) / 64)
            indices[code] = index.value
        code = f.FT_Get_Next_Char(face, code, c.byref(index))
    kerning = []
    vector = Vector()
    for first, left in indices.items():
        for second, right in indices.items():
            check(f.FT_Get_Kerning(face, left, right, 0, c.byref(vector)))
            # FT_Get_Kerning is not transformed by FT_Set_Transform.
            if vector.x: kerning.append([first, second, vector.x / 64 * 3])
finally:
    f.FT_Done_Face(face)
    f.FT_Done_FreeType(lib)

width, x, y, row_height = 1024, 1, 1, 0
for g in glyphs.values():
    if x + g['w'] + 1 > width: x, y, row_height = 1, y + row_height + 2, 0
    g.update(x=x, y=y)
    x += g['w'] + 2
    row_height = max(row_height, g['h'])
height = y + row_height + 1
rgba = bytearray(width * height * 4)
for code, g in glyphs.items():
    for dy, row in enumerate(bitmaps[code]):
        for dx, alpha in enumerate(row):
            start = ((g['y'] + dy) * width + g['x'] + dx) * 4
            rgba[start:start+4] = bytes((255, 255, 255, alpha))
def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
raw = b''.join(b'\0' + rgba[row*width*4:(row+1)*width*4] for row in range(height))
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
data = dict(font='MCC/ConduitITC-Light', fontScale=3, pointSize=points, dpi=96, emPixels=points * 96 / 72,
            ascent=ascent, descent=descent, glyphs=glyphs, kerning=kerning,
            atlas='data:image/png;base64,' + base64.b64encode(png).decode(),
            provenance=dict(fontSha256=font_hash, freeTypeVersion='.'.join(str(v.value) for v in version),
                            freeTypeSha256=hashlib.sha256(library.read_bytes()).hexdigest(),
                            method='MCC font/size/DPI reproduced with FreeType; not a captured MCC atlas'))
output.write_text('// Generated by desktop/tools/build-navpoint-font.py.\n(function(r,d){if(typeof module===\'object\'&&module.exports)module.exports=d;else r.' + global_name + '=d;})(globalThis,' + json.dumps(data, separators=(',', ':')) + ');\n', encoding='utf8')
print(json.dumps(dict(glyphs=len(glyphs), kerningPairs=len(kerning), atlas=[width,height], fontSha256=font_hash)))
