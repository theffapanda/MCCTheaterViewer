# Construct first-frame converter

The packaged `extractor/source.zip` is the source for the complete scene
converter. The first-frame converter uses those same files and dependencies,
with [FastProgram.cs](FastProgram.cs) replacing `Program.cs` and
[FastTexturePreparation.cs](FastTexturePreparation.cs) replacing
`TexturePreparation.cs`. Set the project
`AssemblyName` to `MCCSceneExtractor.Fast` before publishing, so the first-frame
DLL can coexist with the complete converter in one directory. The packaged
`extractor/FastProgram.cs` and `extractor/FastTexturePreparation.cs` contain
the same reviewed source. Both converters compile [DecoratorAssets.cs](DecoratorAssets.cs)
to add the source BSP's decorator grids to prepared scene geometry. The viewer requests 512 px first-frame textures and
uses a separate texture cache recipe, so full-scene textures remain intact.

Extract `vendor/reclaimer-source.zip` as directed by `source.zip`'s `BUILD.txt`.
The project references TagTool and Newtonsoft.Json from the repository's audio
vendor paths; for an isolated build, point those two `HintPath` values at the
packaged extractor DLLs and point the `fmod.dll` item at the packaged file.
Then publish with the .NET 9 SDK:

```powershell
dotnet publish SceneExtractor.csproj -c Release --self-contained false -o dist -p:NuGetAudit=false
python desktop/tools/pack-construct-preview.py path/to/Construct-preview-cache path/to/construct-preview.zip
node desktop/tools/update-fast-scene-assets.cjs path/to/dist path/to/construct-preview.zip
node desktop/tools/compact-asset-archive.cjs
```

For the complete converter, build with [Program.cs](Program.cs),
[SceneExtractor.csproj](SceneExtractor.csproj), and `DecoratorAssets.cs` in
the extracted source tree. Update `extractor/source.zip` with those reviewed
files, then package its published DLL and source ZIP:

```powershell
node desktop/tools/update-full-scene-assets.cjs path/to/full-dist path/to/updated-source.zip
node desktop/tools/update-web-assets.cjs
```

The update tool inserts the first-frame DLL, runtime manifests, this source,
and the updated browser loader into the asset archive. The original converter
DLL remains byte-identical, so existing full-scene cache identities survive.
The optional second input is a `complete.json`-validated first-frame Construct
scene ZIP for one exact `construct.map` and `shared.map` revision. The viewer
uses it only when both source hashes match, and runs the fast converter for
other revisions. Once packaged, the update tool retains that ZIP when the
second input is omitted on later updates.
