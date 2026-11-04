# Native creation-placement query

This isolated fixture invokes shipped retail `1F9768` (H3EK `625540`) against the original map MOPP. It reconstructs the COM/pivot segments used by H3EK `A96390` from an explicitly captured seed and native tick-zero body/constraint snapshots. It does not change production placement or assert that an arbitrary seed is correct.

Run from the repository root, with locally captured data and the installed supported `halo3.dll`:

```powershell
node desktop/tests/native-placement-query-test/create-segments.cjs desktop/tools/fixtures/death-contact-drift/baseline-direct.json desktop/tools/fixtures/death-contact-drift/packaged-seed.json desktop/tools/fixtures/fidelity-continuation/app-data/NativeWorldAssets/94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd .local-smoke/death-placement-query/tracked-segments.json --expect-clear --construct-control
dotnet run --project desktop/tests/native-placement-query-test/NativePlacementQuery.Test.csproj -- 'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/halo3.dll' desktop/tools/fixtures/fidelity-continuation/app-data/NativeWorldAssets/94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd .local-smoke/death-placement-query/tracked-segments.json
```

`--expect-clear` is the regression assertion for the measured Bestfrmn seed, not a general assumption. Omit it for another capture. `--construct-control` adds the known upper-floor hit and an empty-space miss, and checks the exact map identity. Both query layers 13 and 14 are exercised. JSON output includes hashes and actual native results; unexpected asserted results return exit code 1.

The fixture contains only the authored static map. Dynamic-object collisions, runtime character layer selection, and an actual MCC node-state checkpoint remain outside this test. See [development limitations](../../../docs/DEVELOPMENT.md).
