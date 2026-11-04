# MCCTheaterViewer tests

Run from the repository root. `suites.json` separates the default offline suite, opt-in GPU checks, browser checks and individually invoked focused tests. Test files live together at this level so runtime-relative imports remain stable; native test projects and browser harnesses have their own subdirectories.

```powershell
node desktop/tests/run.cjs
node desktop/tests/run.cjs --list
node desktop/tests/run.cjs --report .local-smoke/regressions.json
node desktop/tests/run.cjs --gpu
```

The 27 default checks need Node, repository sources, portable fixtures and the hydrated Git LFS archive. They do not launch the viewer, require MCC maps, or read `desktop/tools/fixtures`. Two checks also exercise diagnostic helper logic without attaching to a live process.

Browser checks require Edge/Chrome. Invoke the desired file explicitly, for example `node desktop/tests/test-dolly-camera-ui.cjs`. Focused tests can require local maps, H3EK, native recordings, exporter output or command-line arguments; read their headers before running. Absence from the default suite does not mean a test is obsolete. Do not bulk-execute every script.

`native-collision-cache-test`, `native-contact-response-test`, `native-placement-query-test` and `render-part-visibility-test` contain native test projects. Follow their individual READMEs and build prerequisites. The CHUD visual harness is in `chud-pass-harness`.

The fixture [manifest](fixtures/manifest.json) identifies every portable input. Large builder/reference-film data remains local under `desktop/tools/fixtures`. Regenerate fixture hashes deliberately when refreshing evidence. Generated module stages and reports belong under `.local-smoke` and are not committed.

Live performance drivers and historical source comparisons are in [desktop/diagnostics](../diagnostics/README.md). Asset packaging and release checks remain in [desktop/tools](../tools/README.md).
