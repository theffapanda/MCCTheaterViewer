# Native contact response regression

This Windows x64 test links the current native helper sources and executes the
installed, hash-pinned `halo3.dll`. It requires a verified Construct native-world
cache for map SHA-256
`94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd`.
It does not attach to MCC, change installed game files, or modify cached assets.

```powershell
dotnet build desktop/tests/native-contact-response-test/NativeContactResponse.Test.csproj -c Release
dotnet desktop/tests/native-contact-response-test/bin/Release/net9.0-windows/NativeContactResponse.Test.dll '<installed halo3.dll>' '<Construct native assets>' '.local-smoke/death-fidelity-review/contact-response-regression.json'
```

The six isolated native worlds use actual Construct BSP surfaces 2177 and 1066
(global materials 99 and 86), restored through the original root child-shape
builder `21CF6C`, and actual Spartan PHMO Pill 0. A separate read-only listener
runs after the production listener. It reads full solver properties from the
manager's original virtual `+48` getter and verifies that the addition event's
material pointer equals full properties `+8`. It never uses the production
snapshot or writer to calculate the expected coefficients.

Expected packing comes from the installed `15E1E0`, called with test-owned
contact/component/TLS storage through the existing ground-probe TLS thunk.
The source coefficients are read independently from verified cache JSON;
their products use the installed `sqrtf`. The expected packed pairs are
217/44 for material 99, 211/41 for material 86, and 0/44 for slip.

Both world insertion orders are covered, and the native callbacks actually
exercise both body orders. Each body is removed, repositioned, and re-added to
verify persistent contact removal and reconstruction. The report records
whether contacts were still live at manual removal; a prior native bounce may
already have retired them. Re-entry steps continue until a real persistent
contact is available for callback controls. The slip case changes
only bit 6 of its private generated environment leaf: Construct has no natural
slip surfaces, so this is explicitly a flag fixture, not a recorded slip death.
One case starts at 100 WU/s toward the surface. Actual TOI additions are read
and must retain Havok's whole-body packed pair 166/44, as the game listener's
type guard requires. Retail map-body construction `143B6C` calls `413A70`
and changes only the shape, collision filter, and motion type. It retains
the defaults of friction 0.5 and restitution 0.4, which `413EF0` copies to
body `+8C/+90` at `41422B..41424F`. The earlier 166/0 result measured the
helper's former zero-restitution map body; it was not the shipped engine's
map-body response. Both persistent material checks and TOI memory checks
now run with the original map-body defaults in all six fixtures.
The fixture independently executes `413A70`, reads its `+AC/+B0` defaults,
and checks the created fixed body's actual `+8C/+90` values against them.
It combines those native defaults with the PHMO coefficients through native
`sqrtf` and `15E1E0` to obtain the TOI packing oracle.
The map fixture also passes collision filter 1 and retains the original
constructor's callback delay `0xFFFF`. An independent `413EF0` call receives
only `143B6C`'s shape/filter/motion overrides after `413A70`; its output filter
at body `+4C` and callback delay at `+9A` must match the actual fixture body.
The callback-delay copy is explicit at `41401E..414022`, and the filter copy
at `414029..41402B`.

Additional test-owned callback events use a live native manager/property block
to check both explicit collidable orders, restoration after deliberately
corrupting packed properties, fresh identities when a manager/contact id is
reused, and removal. Sentinel events verify that TOI addition, confirmation,
TOI removal, and rejected persistent addition do not modify or create persistent
response state. Process fixtures also verify that an identical id under a
different manager, or a mismatched ordered owner pair, cannot rewrite the live
contact. These controls are reported separately from real world contacts.

This verifies contact selection and solver memory, not agreement of an entire
corpse trajectory with MCC. Binary addresses are documented above; the remaining runtime-state comparison
is outside this fixture. See [development limitations](../../../docs/DEVELOPMENT.md).
