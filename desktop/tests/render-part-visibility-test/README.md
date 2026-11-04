# Native render-part visibility regression

This opt-in test reads installed MCC Halo 3 maps. Build with the .NET 9 SDK and
`-p:VendorDir=PATH_TO_PACKAGED_EXTRACTOR_DEPENDENCIES`, then run the DLL with one
or more `.map` paths. The dependency directory must include Reclaimer, TagTool,
their drawing dependencies, and `fmod.dll`.

The test compares every BSP mesh segment's visibility with TagTool's independent
`RenderGeometry.Part.TypeNew` reader. Narrows (`chill.map`) must exclude its ten
`LightmapOnly` parts while retaining five visible parts using the same beam
materials. This guards against hiding a material globally or confusing the
adjacent `IgnoredByLightmapper` flag with the part type.

Both complete and first-frame extractors apply this check before emitting index
ranges. Their changed DLL identities invalidate earlier prepared-scene caches.
