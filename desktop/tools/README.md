# MCCTheaterViewer tools

Run commands from the repository root. Tests are in [desktop/tests](../tests/README.md); live profilers are in [desktop/diagnostics](../diagnostics/README.md).

| Purpose | Command |
|---|---|
| Package/dependency audit | `node desktop/tools/audit-project-parity.cjs --full` |
| GitHub/local/release inventory | `node desktop/tools/audit-release.cjs` (`--json` for paths) |
| Package selected sources | `node desktop/tools/update-web-assets.cjs <asset> ...` |
| Remove explicitly retired package assets | `node desktop/tools/update-web-assets.cjs --retire-only` |
| Compact the asset archive | `node desktop/tools/compact-asset-archive.cjs` |
| Per-map source coverage | `node desktop/tools/report-fidelity-coverage-matrix.cjs --markdown` |
| Preview generated-output cleanup | `powershell -File desktop/tools/clean-local.ps1` |

Packaging without asset names updates the full catalog and requires native exporter output. Rebuild the EXE and refresh checksums after changing the package. Builders named `build-*` and exporter projects reconstruct assets and may need external game/vendor inputs. They are not the ordinary viewer build. Local builder/capture inputs stay in `fixtures`; portable test inputs are in `../tests/fixtures`.

The `worker-*-patch.cjs` tools are active decoder packaging transformations. Their names refer to the Web Worker, not task ownership. Keep them with the packager. Smoke scripts such as `objective-color-smoke.js` run through the host's `--follow-smoke-script` option.

See [development](../../docs/DEVELOPMENT.md) and [release contents](../../docs/RELEASE.md).
