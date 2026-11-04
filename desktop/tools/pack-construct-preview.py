import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

if len(sys.argv) != 3:
    raise SystemExit('Usage: pack-construct-preview.py SCENE_DIRECTORY OUTPUT_ZIP')
root = Path(__file__).resolve().parents[1]
source = Path(sys.argv[1]).resolve()
destination = Path(sys.argv[2]).resolve()
marker = json.loads((source / 'complete.json').read_text())
scene = json.loads((source / 'scene.json').read_text())
if (scene.get('sourceFile') != 'construct.map' or scene.get('nativeLightingQuery') is not None
        or scene.get('sourceMapHash') != marker.get('mapHash')):
    raise ValueError('Input must be a validated first-frame Construct scene.')
for key in ('mapHash', 'sharedHash'):
    if not re.fullmatch(r'[a-f0-9]{64}', marker.get(key, '')):
        raise ValueError('Invalid source identity: ' + key)
inventory = json.loads((root / 'generated/assets-manifest.json').read_text())
identities = {item['name']: item['sha256'] for item in inventory['files']}

def digest_text(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()

converter_hash = digest_text(''.join(identities['extractor/' + name] for name in (
    'MCCSceneExtractor.dll', 'Reclaimer.Blam.dll', 'Reclaimer.Core.dll', 'TagTool.dll', 'Newtonsoft.Json.dll')))
converter_hash = digest_text(converter_hash + '/object-material-catalog-v1/' + identities['extractor/object-material-catalog.json'])
converter_hash = digest_text(converter_hash + '/first-frame-extractor-v1/' + identities['extractor/MCCSceneExtractor.Fast.dll'])
marker['converterHash'] = converter_hash
files = marker['files']
if not 4 <= len(files) <= 512:
    raise ValueError('Unexpected preview resource count.')
destination.parent.mkdir(parents=True, exist_ok=True)
def add_file(archive, name, data):
    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=1)

with zipfile.ZipFile(destination, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=False) as out:
    add_file(out, 'complete.json', json.dumps(marker, separators=(',', ':')).encode('utf-8'))
    for item in files:
        name = item['name']
        if '/' in name or '\\' in name or name in ('.', '..'):
            raise ValueError('Unsafe preview resource path: ' + name)
        path = source / name
        if path.stat().st_size != item['bytes']:
            raise ValueError('Preview resource length changed: ' + name)
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest != item['hash']:
            raise ValueError('Preview resource hash changed: ' + name)
        add_file(out, name, data)
print(destination, destination.stat().st_size)
