using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace MCCTheaterViewer;

internal static class Program
{
    [STAThread]
    public static void Main(string[] args)
    {
        var app = new Application();
        app.DispatcherUnhandledException += (_, e) => { MessageBox.Show(e.Exception.Message, "MCCTheaterViewer Beta"); e.Handled = true; };
        app.Run(new ViewerWindow(args));
    }
}

internal sealed class Preferences
{
    public const int DefaultSceneCacheMiB = 16384;
    public static string DefaultMovies => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "AppData", "LocalLow", "MCC", "Temporary", "UserContent", "Halo3", "Movie");
    public string Movies { get; set; } = DefaultMovies;
    public string Maps { get; set; } = "";
    public bool LocalVisuals { get; set; }
    public int SceneCacheMiB { get; set; } = DefaultSceneCacheMiB;
    public int SceneCachePolicyVersion { get; set; }
    public int AssetCacheMiB { get; set; } = 2048;
    public List<string> Recent { get; set; } = new();
    public SavedWindowPlacement? WindowPlacement { get; set; }

    public void UpgradeSceneCachePolicy()
    {
        if (SceneCachePolicyVersion >= 2) return;
        // Old builds serialized their 2 GiB default, so a new property initializer
        // alone cannot give existing profiles room for more than one large map.
        // Policy 1's 8 GiB default holds only about five of today's ~1.6 GB scenes.
        if (SceneCacheMiB == 2048 || SceneCacheMiB == 8192) SceneCacheMiB = DefaultSceneCacheMiB;
        SceneCachePolicyVersion = 2;
    }
}

internal sealed record FilmEntry(string Id, string Name, string Map, long Bytes, string Modified, bool CanDecode, string? Reason,
    bool HasGeometry, string FilmUrl, string MapUrl, string MapMetadataUrl, string? GeometryUrl, string CacheKey,
    string? GameType, string? GameVariantName);
internal sealed record FilmSource(FilmEntry Entry, string FilmPath, string MapPath);

internal sealed class ViewerWindow : Window
{
    private const string Origin = "https://mcc-theater.local";
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true };
    // The user's own MCC video settings for Halo 3: LocalLow\MCC\Saved\Config\WindowsNoEditor\
    // GameUserSettings.ini, GraphicsQualityThrottlesPerGame[2]. halo3.dll consumes these through the
    // host video settings (MotionBlur -> render flag 0x20, texture filtering -> 1800D88A0 anisotropy
    // scale, AntiAliasing -> the FXAAPS pass). Read-only; an absent or unreadable file gives
    // {available:false} and the viewer keeps its own defaults.
    private static object ReadMccHalo3VideoSettings()
    {
        try
        {
            var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "AppData", "LocalLow", "MCC", "Saved", "Config", "WindowsNoEditor", "GameUserSettings.ini");
            if (!File.Exists(path)) return new { available = false, reason = "GameUserSettings.ini not found" };
            var lines = File.ReadAllLines(path);
            var line = lines.FirstOrDefault(l => l.StartsWith("GraphicsQualityThrottlesPerGame[2]=", StringComparison.Ordinal));
            if (line == null) return new { available = false, reason = "No Halo 3 (index 2) settings entry" };
            // FOVSetting[2] is the Halo 3 profile FOV (degrees) that halo3.dll reads at profile+0x6C
            // (18017EB88); the pixel gate registered native frames at 0.0 px with this value.
            // VehicleFOVSetting[2] is the profile+0x70 vehicle FOV (18017EC48), read by the following
            // (third-person vehicle seat) camera c_following_camera::update 180213CF4; see vehicle-camera.js.
            double? Degrees(string key) { var raw = lines.FirstOrDefault(l => l.StartsWith(key + "=", StringComparison.Ordinal)); return raw != null && double.TryParse(raw.Substring(key.Length + 1), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : (double?)null; }
            string? Value(string key) { var m = Regex.Match(line, "[(,]" + Regex.Escape(key) + "=([^,()]+)"); return m.Success ? m.Groups[1].Value : null; }
            int? Integer(string key) => int.TryParse(Value(key), System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var v) ? v : (int?)null;
            bool? Flag(string key) { var s = Value(key); if (s == null) return null; if (s.Equals("True", StringComparison.OrdinalIgnoreCase)) return true; if (s.Equals("False", StringComparison.OrdinalIgnoreCase)) return false; return null; }
            return new
            {
                available = true, source = "GameUserSettings.ini GraphicsQualityThrottlesPerGame[2]",
                antiAliasing = Flag("AntiAliasing"), motionBlur = Flag("MotionBlur"), textureFilteringQuality = Integer("TextureFilteringQuality"),
                textureResolution = Integer("TextureResolution"), lightingQuality = Integer("LightingQuality"), effectsQuality = Integer("EffectsQuality"),
                shadowQuality = Integer("ShadowQuality"), detailsQuality = Integer("DetailsQuality"), postProcessingQuality = Integer("PostProcessingQuality"),
                disablePatchyFog = Flag("DisablePatchyFog"), disableFirstPersonShadow = Flag("DisableFirstPersonShadow"),
                fieldOfView = Degrees("FOVSetting[2]"), vehicleFieldOfView = Degrees("VehicleFOVSetting[2]")
            };
        }
        catch (Exception e) { return new { available = false, reason = e.Message }; }
    }
    // Accepted v10 pipeline keys are fixed. Feature switches (e.g. motionBlur:false to opt out of a
    // default-on feature) come from <data dir>\feature-flags.json and then --prototype name=value
    // arguments; only boolean and numeric values are accepted, and pipeline keys cannot be overridden.
    private static readonly string[] PipelinePrototypeKeys = { "mode", "navpoints", "geometry", "geometryMerge", "dds", "readiness", "submissionMode", "mapGrouping", "portalCulling", "worldSubmission", "pipelineMode", "pipelineReadiness", "pipelineQueries", "pipelineBackground" };
    private string PrototypeFlagsJson()
    {
        var flags = new Dictionary<string, object> { ["mode"] = "all", ["navpoints"] = true, ["geometry"] = true, ["geometryMerge"] = true, ["dds"] = true, ["readiness"] = true, ["mapGrouping"] = true, ["portalCulling"] = true, ["worldSubmission"] = true, ["pipelineReadiness"] = true, ["pipelineQueries"] = true, ["pipelineBackground"] = false };
        // The 3D frame and its composer run in their own renderer process by default (docs/threading-plan.md
        // Stage 1); feature-flags.json or --prototype isolatedFrame=false opts out.
        flags["isolatedFrame"] = true;
        // The native 3D view (NativeRenderer.cs: the host draws the world, objects, HUD and the multi-view grid from the page's
        // packets; the page issues no GL draws) is the default since 2026-11-23; feature-flags.json or --prototype nativeView=false
        // restores the browser renderer, nativeViewMirror=true keeps both for comparisons.
        flags["nativeView"] = true;
        void Set(string key, object value) { if (Regex.IsMatch(key, "^[A-Za-z][A-Za-z0-9]{0,63}$") && Array.IndexOf(PipelinePrototypeKeys, key) < 0) flags[key] = value; }
        try
        {
            var path = Path.Combine(dataRoot, "feature-flags.json");
            if (File.Exists(path))
                using (var document = JsonDocument.Parse(File.ReadAllText(path)))
                    foreach (var property in document.RootElement.EnumerateObject())
                        if (property.Value.ValueKind is JsonValueKind.True or JsonValueKind.False) Set(property.Name, property.Value.GetBoolean());
                        else if (property.Value.ValueKind == JsonValueKind.Number) Set(property.Name, property.Value.GetDouble());
        }
        catch (Exception e) { RecordStartupEvent("feature-flags-unreadable", new { reason = e.Message }); }
        for (var i = 0; i + 1 < args.Length; i++)
        {
            if (args[i] != "--prototype") continue;
            var pair = args[i + 1].Split(new[] { '=' }, 2);
            if (pair.Length != 2) continue;
            if (bool.TryParse(pair[1], out var b)) Set(pair[0], b);
            else if (double.TryParse(pair[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d)) Set(pair[0], d);
        }
        return JsonSerializer.Serialize(flags);
    }
    // MCC's presented frame rate drives frame-counted CHUD state (halo3.dll samples the motion sensor
    // ring once per main frame, 0x18032DA98): [/Script/MCC.MCCGameUserSettings] bUseVSync and
    // FrameRateLimit (0 = none) from the same GameUserSettings.ini, and the primary display's current
    // refresh rate (EnumDisplaySettings), where MCC presents. Read-only; the web side combines them.
    private static object ReadMccFrameCadence()
    {
        try
        {
            var mode = new DisplayMode { dmSize = (short)Marshal.SizeOf(typeof(DisplayMode)) };
            int? refreshHz = EnumDisplaySettings(null, -1, ref mode) && mode.dmDisplayFrequency > 1 ? mode.dmDisplayFrequency : null;
            var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "AppData", "LocalLow", "MCC", "Saved", "Config", "WindowsNoEditor", "GameUserSettings.ini");
            if (!File.Exists(path)) return new { available = false, reason = "GameUserSettings.ini not found", refreshHz };
            string? section = null, vSync = null, limit = null;
            foreach (var raw in File.ReadLines(path))
            {
                var line = raw.Trim();
                if (line.StartsWith("[", StringComparison.Ordinal)) { section = line; continue; }
                if (section != "[/Script/MCC.MCCGameUserSettings]") continue;
                if (line.StartsWith("bUseVSync=", StringComparison.Ordinal)) vSync = line.Substring(10);
                else if (line.StartsWith("FrameRateLimit=", StringComparison.Ordinal)) limit = line.Substring(15);
            }
            bool? vSyncFlag = vSync == null ? null : vSync.Equals("True", StringComparison.OrdinalIgnoreCase) ? true : vSync.Equals("False", StringComparison.OrdinalIgnoreCase) ? false : null;
            double? frameRateLimit = double.TryParse(limit, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var l) ? l : null;
            if (vSyncFlag == null || frameRateLimit == null || refreshHz == null) return new { available = false, reason = "bUseVSync, FrameRateLimit or display refresh unavailable", vSync = vSyncFlag, frameRateLimit, refreshHz };
            return new { available = true, source = "GameUserSettings.ini MCCGameUserSettings + EnumDisplaySettings", vSync = vSyncFlag, frameRateLimit, refreshHz };
        }
        catch (Exception e) { return new { available = false, reason = e.Message }; }
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DisplayMode
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
        public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
        public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public short dmLogPixels;
        public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency, dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumDisplaySettings(string? deviceName, int modeNumber, ref DisplayMode mode);
    private readonly WebView2 browser = new();
    private readonly ContextMenu moreMenu = new() { Background = new SolidColorBrush(Color.FromRgb(23, 35, 47)), Foreground = Brushes.White };
    private readonly TextBlock status = new() { Text = "Preparing the viewer\u2026", Foreground = Brushes.LightGray, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12, 0, 6, 0) };
    private readonly string[] args;
    private readonly string dataRoot;
    private readonly string? startupDiagnostics;
    private readonly Stopwatch startupClock = Stopwatch.StartNew();
    private readonly object startupDiagnosticsGate = new();
    private readonly ConcurrentDictionary<string, FilmSource> sources = new();
    private readonly ConcurrentDictionary<ResponseStream, byte> responses = new();
    private readonly ConcurrentDictionary<string, Task<string>> mapMetadata = new();
    private readonly Dictionary<string, string> geometries = new(StringComparer.OrdinalIgnoreCase);
    private Preferences preferences = new();
    private string assets = "", decoderReferencesIdentity = "";
    private EmbeddedAssets assetStore = null!;
    private LocalScenes localScenes = null!;
    private SharedRuntime sharedRuntime = null!;
    private LocalBitmaps localBitmaps = null!;
    private readonly NativePhysicsBridge nativePhysics = new();
    // Native 3D view (NativeRenderer.cs; HaloPrototype.nativeView=true): a Direct3D 11 child window over the page's stage.
    private readonly Grid rootGrid = new();
    private NativeView? nativeView;
    // The native view's shared buffer (WebView2 shared memory): the 3D frame writes its per-tick object packet into it
    // (slice/native-view-objects.js) and "renderer-objects" reads it in place; posted to the frame on "renderer-enable".
    private CoreWebView2SharedBuffer? nativeSharedBuffer; private const ulong NativeSharedBytes = 68UL << 20; // 64 MiB frame layout (slice/preview.js) + the page's 4 MiB HUD region (native-page-hud.js)
    // First-level frames alive now (FrameCreated/Destroyed): the shared buffer is posted to the page and to each of them, so the
    // 3D frame holds it whichever frame carried the enable request (the embed asks through its parent frame's bridge).
    private readonly List<CoreWebView2Frame> frames = new();
    private NativeView EnsureNativeView()
    {
        if (nativeView != null) return nativeView;
        nativeView = new NativeView { HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top, Width = 16, Height = 16, Visibility = Visibility.Hidden };
        // Mouse input over the view goes to the WebView2 (orbit drags, wheel zoom); its popups (select lists) show through the view.
        nativeView.PageHostWindow = () => browser.Handle;
        nativeView.FocusPage = () => { if (!browser.IsKeyboardFocusWithin) browser.Focus(); };
        nativeView.PostEvent = json => { try { browser.CoreWebView2?.PostWebMessageAsJson(json); } catch (InvalidOperationException) { /* page gone */ } };
        rootGrid.Children.Add(nativeView);
        return nativeView;
    }
    // Native view visibility (the window sits over the page, so a stale picture shows over whatever page is under it):
    //   Hidden   - no stage rect (2D / free camera views, another page);
    //   Awaiting - the page reported a stage rect, but this page has not presented a frame that reached the swap chain yet;
    //   Shown.
    // A navigation hides the view, pauses its frame thread and drops the page holes; the next page's stage rect waits for that
    // page's first presentation (renderer-present) and for the frame thread to draw it, so the previous film's last picture or
    // the old map under the new camera never shows. A view re-covering the stage within the same page (2D -> 3D) waits for a
    // fresh frame too, up to NativeViewSameRevealMs, then shows the picture it has.
    private enum NativeViewState { Hidden, Awaiting, Shown }
    private NativeViewState nativeViewState = NativeViewState.Hidden;
    private bool nativePresentedThisPage; private long nativeRevealFrame = -1; private DateTime nativeAwaitStarted;
    private const double NativeViewSameRevealMs = 250;
    private System.Windows.Threading.DispatcherTimer? nativeRevealTimer;
    private void PlaceNativeView(double x, double y, double width, double height)
    {
        var view = EnsureNativeView();
        if (width < 1 || height < 1) { SetNativeViewState(NativeViewState.Hidden); return; }
        view.Margin = new Thickness(x, y, 0, 0); view.Width = width; view.Height = height;
        if (nativeViewState == NativeViewState.Shown) { view.Raise(); view.RefreshPopups(); return; }
        if (nativeViewState == NativeViewState.Hidden) { nativeRevealFrame = nativePresentedThisPage ? view.Renderer.Frames + 2 : -1; nativeAwaitStarted = DateTime.UtcNow; }
        SetNativeViewState(NativeViewState.Awaiting);
    }
    private void SetNativeViewState(NativeViewState next)
    {
        nativeViewState = next;
        if (nativeView != null) nativeView.Renderer.Suspended = next == NativeViewState.Hidden && !nativePresentedThisPage;
        if (next == NativeViewState.Awaiting) { nativeRevealTimer ??= CreateNativeRevealTimer(); nativeRevealTimer.Start(); TryRevealNativeView(); return; }
        nativeRevealTimer?.Stop();
        if (nativeView == null) return;
        if (next == NativeViewState.Hidden) nativeView.Visibility = Visibility.Hidden;
        else { nativeView.Visibility = Visibility.Visible; nativeView.SyncWindowSize(); nativeView.Raise(); nativeView.RefreshPopups(); }
    }
    private System.Windows.Threading.DispatcherTimer CreateNativeRevealTimer()
    {
        var timer = new System.Windows.Threading.DispatcherTimer(System.Windows.Threading.DispatcherPriority.Render) { Interval = TimeSpan.FromMilliseconds(16) };
        timer.Tick += (_, _) => TryRevealNativeView();
        return timer;
    }
    // Awaiting -> Shown once the frame thread has drawn two frames after this page's presentation (the first may still be the
    // old swap-chain content) on a ready scene; within the same page also after NativeViewSameRevealMs without one.
    private void TryRevealNativeView()
    {
        if (nativeViewState != NativeViewState.Awaiting || nativeView == null) return;
        var renderer = nativeView.Renderer;
        bool drawn = nativeRevealFrame >= 0 && renderer.Frames >= nativeRevealFrame && renderer.Status == "ready";
        bool samePageTimeout = nativePresentedThisPage && (DateTime.UtcNow - nativeAwaitStarted).TotalMilliseconds >= NativeViewSameRevealMs;
        if (drawn || samePageTimeout) SetNativeViewState(NativeViewState.Shown);
    }
    private void NoteNativePresent()
    {
        if (nativeView == null) return;
        if (!nativePresentedThisPage) { nativePresentedThisPage = true; nativeView.Renderer.Suspended = false; }
        if (nativeViewState == NativeViewState.Awaiting && nativeRevealFrame < 0) nativeRevealFrame = nativeView.Renderer.Frames + 2;
    }
    private void ResetNativeViewForNavigation()
    {
        nativePresentedThisPage = false; nativeRevealFrame = -1;
        SetNativeViewState(NativeViewState.Hidden);
        nativeView?.SetPageHoles(Array.Empty<(double, double, double, double)>());
        nativeView?.Renderer.ResetPageOverlay();
    }
    private int nativePresentCount;
        // Native view messages: the object packet (renderer-objects), the HUD packet (renderer-hud) and the camera + frame state
        // (renderer-frame); renderer-present carries all three of a presentation in one message (objects, HUD, then the frame)
        // and answers with the slim per-frame snapshot.
        private object? ApplyObjectsMessage(JsonElement root, string? storeKey = null)
        {
            if (nativeView == null || nativeSharedBuffer == null) throw new InvalidOperationException("Native view is not enabled");
            var renderer = nativeView.Renderer;
            // The packet's slot in the object region (two presentations in flight, slice/preview.js NATIVE_VIEW_SLOTS).
            long objectsOffset = root.TryGetProperty("offset", out var oo) && oo.ValueKind == JsonValueKind.Number ? (long)oo.GetDouble() : 0;
            if (objectsOffset < 0 || objectsOffset % 16 != 0 || objectsOffset + 32 + 16 * 16 > (long)nativeSharedBuffer.Size) throw new IOException("Object packet offset outside the shared buffer");
            var data = renderer.ApplyObjects(nativeSharedBuffer.Buffer + (int)objectsOffset, (long)nativeSharedBuffer.Size - objectsOffset, root, storeKey);
            if (root.TryGetProperty("textures", out var textureList) && textureList.ValueKind == JsonValueKind.Array)
            foreach (var t in textureList.EnumerateArray())
            {
                var textureId = t.GetProperty("id").GetInt32(); var relative = t.GetProperty("file").GetString() ?? ""; var srgb = t.TryGetProperty("srgb", out var sg) && sg.ValueKind == JsonValueKind.True;
                // An authored environment cube block (per_pixel environment_mapping): its layout rides the record as `cube`.
                NativeRenderer.CubeLayout? cube = null;
                if (t.TryGetProperty("cube", out var cubeElement) && cubeElement.ValueKind == JsonValueKind.Object)
                {
                    cube = new NativeRenderer.CubeLayout { View = cubeElement.GetProperty("view").GetString() ?? "", Width = cubeElement.GetProperty("width").GetInt32(), Height = cubeElement.GetProperty("height").GetInt32(), Mips = cubeElement.GetProperty("mips").GetInt32() };
                    foreach (var p in cubeElement.GetProperty("subresources").EnumerateArray()) cube.Parts.Add((p.GetProperty("face").GetInt32(), p.GetProperty("mip").GetInt32(), p.GetProperty("offset").GetInt32(), p.GetProperty("length").GetInt32()));
                }
                renderer.ObjectTexturePending(textureId, storeKey);
                _ = Task.Run(async () => { string? file = null; try { file = await LocalFileFor(relative); } catch (Exception ex) { renderer.ObjectTextureFailed(textureId, relative + ": " + ex.Message, storeKey); return; } if (cube != null) renderer.LoadObjectCube(textureId, file, cube, relative, storeKey); else renderer.LoadObjectTexture(textureId, file, srgb, relative, storeKey); });
            }
            return data;
        }
        // Lighting query buffers shared with the page (one per request; disposed when the top-level page navigates).
        private readonly List<CoreWebView2SharedBuffer> lightingQueryBuffers = new(); private int lightingQuerySequence;
        private static readonly System.Text.RegularExpressions.Regex LightingQueryFile = new(@"^query-[a-zA-Z0-9-]+\.(bin|dds)$");
        private async Task<object> LightingQueryBuffers(JsonElement root, Action<CoreWebView2SharedBuffer, string>? postShared)
        {
            if (postShared == null) throw new IOException("No shared buffer channel for this sender");
            var hash = root.GetProperty("hash").GetString() ?? "";
            if (!System.Text.RegularExpressions.Regex.IsMatch(hash, "^[0-9a-f]{16,128}$")) throw new IOException("Invalid scene hash");
            var directory = localScenes.DirectoryForSourceMap(hash) ?? Path.GetDirectoryName(localScenes.Resolve(hash, "scene.json")) ?? throw new IOException("Scene directory missing");
            var names = new List<string>();
            foreach (var f in root.GetProperty("files").EnumerateArray())
            {
                var name = f.GetString() ?? "";
                // The page's own read() rule (native-object-lighting.js), minus JSON: local query files only.
                if (!LightingQueryFile.IsMatch(name) || Path.GetFileName(name) != name) throw new IOException("Unsafe lighting resource " + name);
                names.Add(name);
            }
            var started = System.Diagnostics.Stopwatch.StartNew();
            // Each file starts on a 16-byte boundary: the page wraps them as Uint16Array / Float32Array / DataView views.
            var offsets = new long[names.Count]; var lengths = new long[names.Count]; long total = 0;
            for (int i = 0; i < names.Count; i++) { var length = new FileInfo(Path.Combine(directory, names[i])).Length; offsets[i] = total; lengths[i] = length; total += (length + 15) & ~15L; }
            var buffer = browser.CoreWebView2.Environment.CreateSharedBuffer((ulong)Math.Max(16, total));
            try
            {
                var basePointer = buffer.Buffer.ToInt64();
                await Task.Run(() =>
                {
                    var chunk = new byte[1 << 20];
                    for (int i = 0; i < names.Count; i++)
                    {
                        using var stream = new FileStream(Path.Combine(directory, names[i]), FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 16, FileOptions.SequentialScan);
                        long done = 0;
                        while (done < lengths[i]) { int n = stream.Read(chunk, 0, (int)Math.Min(chunk.Length, lengths[i] - done)); if (n <= 0) throw new IOException("Lighting resource truncated: " + names[i]); System.Runtime.InteropServices.Marshal.Copy(chunk, 0, new IntPtr(basePointer + offsets[i] + done), n); done += n; }
                    }
                });
            }
            catch { buffer.Dispose(); throw; }
            lightingQueryBuffers.Add(buffer);
            var channel = "lighting-query:" + hash + ":" + (++lightingQuerySequence);
            postShared(buffer, JsonSerializer.Serialize(new { channel, bytes = total }, Json));
            var files = new object[names.Count]; for (int i = 0; i < names.Count; i++) files[i] = new object[] { names[i], offsets[i], lengths[i] };
            return new { channel, bytes = total, files, readMs = started.Elapsed.TotalMilliseconds };
        }
        private object? ApplyHudMessage(JsonElement root)
        {
            if (nativeView == null || nativeSharedBuffer == null) throw new InvalidOperationException("Native view is not enabled");
            long hudOffset = root.TryGetProperty("offset", out var ho) && ho.ValueKind == JsonValueKind.Number ? (long)ho.GetDouble() : 0;
            if (hudOffset < 0 || hudOffset + 64 > (long)nativeSharedBuffer.Size) throw new IOException("HUD region outside the shared buffer");
            return nativeView.Renderer.ApplyHud(nativeSharedBuffer.Buffer + (int)hudOffset, (long)nativeSharedBuffer.Size - hudOffset, root);
        }
        private object? ApplyFrameMessage(JsonElement root, bool fullSnapshot)
        {
            // A provisional (exposure seed) frame is drawn for its meter only, never shown (NativeRenderer.SetProvisional).
            nativeView?.Renderer.SetProvisional(root.TryGetProperty("hide", out var hideValue) && hideValue.ValueKind == JsonValueKind.True, root.TryGetProperty("hold", out var holdValue) && holdValue.ValueKind == JsonValueKind.Number ? holdValue.GetDouble() : 0);
        // Native-only mode: the browser's exposure meter request for this frame (local-scene.js requestHostMeter); measured by the host.
            if (nativeView != null && root.TryGetProperty("meters", out var meterList) && meterList.ValueKind == JsonValueKind.Array) foreach (var meterElement in meterList.EnumerateArray()) nativeView.Renderer.RequestMeter(meterElement.GetProperty("resourceId").GetInt32(), meterElement.GetProperty("sequence").GetInt32(), (float)meterElement.GetProperty("sensitivity").GetDouble(), meterElement.TryGetProperty("rect", out var meterRect) && meterRect.ValueKind == JsonValueKind.Array ? Floats(meterRect) : null);
            if (nativeView != null && root.TryGetProperty("post", out var postElement) && postElement.ValueKind == JsonValueKind.Object) nativeView.Renderer.SetPost(postElement);
            if (nativeView != null && root.TryGetProperty("grading", out var gradingElement) && gradingElement.ValueKind == JsonValueKind.Array) foreach (var g in gradingElement.EnumerateArray()) nativeView.Renderer.SetGrading(g.GetProperty("slot").GetInt32(), Convert.FromBase64String(g.GetProperty("rgba").GetString() ?? ""));
            if (nativeView != null) nativeView.Renderer.SetViews(root.TryGetProperty("views", out var viewsElement) ? viewsElement : default, root.TryGetProperty("viewsLayout", out var viewsLayoutElement) && viewsLayoutElement.ValueKind == JsonValueKind.Number ? (long?)(long)viewsLayoutElement.GetDouble() : null, root.TryGetProperty("anchorPoints", out var anchorPointsElement) ? anchorPointsElement : default);
            nativeView?.Renderer.SetCamera(Floats(root.GetProperty("view")), Floats(root.GetProperty("projection")), root.TryGetProperty("position", out var eye) ? Floats(eye) : Array.Empty<float>(), root.TryGetProperty("clock", out var clockValue) ? clockValue.GetDouble() : 0, root.TryGetProperty("exposure", out var exposureValue) && exposureValue.ValueKind == JsonValueKind.Number ? (float)exposureValue.GetDouble() : 1f,
                root.TryGetProperty("cameraSeq", out var cameraSeqValue) && cameraSeqValue.ValueKind == JsonValueKind.Number ? (long?)(long)cameraSeqValue.GetDouble() : null);
            return nativeView?.Renderer.Snapshot(fullSnapshot);
        }
    private static float[] Floats(JsonElement e) { var list = new List<float>(); if (e.ValueKind == JsonValueKind.Array) foreach (var v in e.EnumerateArray()) list.Add((float)v.GetDouble()); return list.ToArray(); }
    private bool ready, closing;
    private string? smokeReport;

    public ViewerWindow(string[] arguments)
    {
        args = arguments;
        dataRoot = Path.GetFullPath(Argument("--data-dir") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MCCTheaterViewer", "Beta"));
        Shaders.Prepare(dataRoot);
        startupDiagnostics = Argument("--startup-diagnostics");
        smokeReport = Argument("--map-storage-report") ?? Argument("--clear-prepared-maps-report") ?? Argument("--prepare-installed-maps-report");
        RecordStartupEvent("window-created");
        Title = BaseTitle; Width = 1440;
        Height = 960; MinWidth = 920; MinHeight = 650;
        WindowStartupLocation = WindowStartupLocation.CenterScreen; Background = new SolidColorBrush(Color.FromRgb(12, 17, 24));
        SourceInitialized += (_, _) => ApplyWindowAppearance();
        LoadPreferences();
        preferences.UpgradeSceneCachePolicy();
        if (preferences.WindowPlacement is { IsValid: true } placement)
        {
            WindowStartupLocation = WindowStartupLocation.Manual;
            SourceInitialized += (_, _) => placement.Restore(this);
        }
        void AddMoreItem(string label, Func<Task> action)
        {
            var item = new MenuItem { Header = label };
            item.Click += async (_, _) => { try { if (ready) await action(); } catch (Exception e) { ShowError(e.Message); } };
            moreMenu.Items.Add(item);
        }
        AddMoreItem("Theater folder\u2026", () => { PickFolder(false); Navigate("home.html"); return Task.CompletedTask; });
        AddMoreItem("Map folder\u2026", () => { PickFolder(true); Navigate("home.html"); return Task.CompletedTask; });
        moreMenu.Items.Add(new Separator());
        AddMoreItem("Prepare theater map visuals", () => { StartMapPreparation(); return Task.CompletedTask; });
        AddMoreItem("Stop map preparation", () => { localScenes.CancelPrewarm(); return Task.CompletedTask; });
        moreMenu.Items.Add(new Separator());
        AddMoreItem("Clear replay cache", async () => {
            if (ready) await browser.CoreWebView2.ExecuteScriptAsync("window.MCCDesktop?.clearCache().then(()=>window.MCCDesktop.native('status',{text:'Replay cache cleared. Source recordings were kept.'})).catch(e=>window.MCCDesktop.native('status',{text:'Unable to clear cache: '+e.message}))");
        });
        AddMoreItem("Delete saved scenes and unused generated assets...", async () => {
            if (MessageBox.Show(this,
                "Delete saved prepared map scenes and unused generated assets? They can be built again. Installed MCC maps and recordings will remain.",
                "Delete generated data", MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return;
            var scene = await localScenes.ClearUnused();
            var bundled = await Task.Run(() => assetStore.TrimUnused(true));
            var bitmaps = await localBitmaps.ClearUnused();
            using var a = JsonDocument.Parse(JsonSerializer.Serialize(scene));
            using var b = JsonDocument.Parse(JsonSerializer.Serialize(bundled));
            using var c = JsonDocument.Parse(JsonSerializer.Serialize(bitmaps));
            var removed = a.RootElement.GetProperty("removedBytes").GetDouble()+b.RootElement.GetProperty("removedBytes").GetDouble()+c.RootElement.GetProperty("removedBytes").GetDouble();
            var remaining = a.RootElement.GetProperty("remainingBytes").GetDouble()+b.RootElement.GetProperty("remainingBytes").GetDouble()+c.RootElement.GetProperty("remainingBytes").GetDouble();
            status.Text = $"Cleared {removed/1048576:F0} MiB; generated scenes/assets use {remaining/1048576:F0} MiB. Open assets were kept.";
        });
        // The pages' own background (ui-modern.css / home.css #0c1010) behind every navigation: WebView2 paints its default
        // white between one page's teardown and the next page's first paint (the library <-> viewer flash).
        browser.DefaultBackgroundColor = System.Drawing.Color.FromArgb(12, 16, 16);
        rootGrid.Children.Add(browser); Content = rootGrid;
        Loaded += async (_, _) => await Initialize();
        Closing += (_, _) => SaveWindowPlacement();
        Closed += (_, _) => { closing = true; nativeView?.Dispose(); nativePhysics.Dispose(); localScenes?.Dispose(); localBitmaps?.Dispose(); browser.Dispose(); assetStore?.Dispose(); foreach (var stream in responses.Keys) stream.Dispose(); };
        AllowDrop = true;
        Drop += async (_, e) => {
            try {
                if (e.Data.GetData(DataFormats.FileDrop) is not string[] files) return;
                if (files.FirstOrDefault(f => f.EndsWith(".mov", StringComparison.OrdinalIgnoreCase)) is string film) await OpenFilm(film);
                else if (files.FirstOrDefault(f => f.EndsWith(".map", StringComparison.OrdinalIgnoreCase)) is string map) OpenMap(map);
            } catch (Exception error) { ShowError(error.Message); }
        };
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref uint value, int size);

    private void ApplyWindowAppearance()
    {
        var window = new WindowInteropHelper(this).Handle;
        // Match TheaterCapture: COLORREF is 0x00BBGGRR, with standard caption controls.
        // Dark mode provides a non-white fallback on older Windows versions.
        uint dark = 1, gold = 0x0072bbe7, text = 0x00101a21;
        DwmSetWindowAttribute(window, 20, ref dark, sizeof(uint));
        int captionResult = DwmSetWindowAttribute(window, 35, ref gold, sizeof(uint));
        int textResult = DwmSetWindowAttribute(window, 36, ref text, sizeof(uint));
        RecordStartupEvent("window-appearance", new { caption = "#e7bb72", text = "#211a10", captionResult, textResult });
    }

    private const string BaseTitle = "MCCTheaterViewer · Beta";
    private string? Argument(string name) { var index = Array.IndexOf(args, name); return index >= 0 && index + 1 < args.Length ? args[index + 1] : null; }
    private void ShowError(string message) { status.Text = message; if (smokeReport == null) MessageBox.Show(this, message, "MCCTheaterViewer Beta", MessageBoxButton.OK, MessageBoxImage.Information); }
    private async Task Initialize()
    {
        try
        {
            Directory.CreateDirectory(dataRoot);
            preferences.Recent ??= new();
            if (!Directory.Exists(preferences.Maps)) preferences.Maps = FindMaps() ?? "";
            preferences.SceneCacheMiB = Math.Max(0, Math.Min(32768, preferences.SceneCacheMiB));
            preferences.AssetCacheMiB = Math.Max(0, Math.Min(16384, preferences.AssetCacheMiB));
            assetStore = await Task.Run(() => new EmbeddedAssets(dataRoot, cacheBudget: preferences.AssetCacheMiB * 1024L * 1024L));
            assets = assetStore.Root;
            decoderReferencesIdentity = assetStore.ContentIdentityGroup("references/installed-weapons/coverage.json", "references/vehicle-weapon-routes/", "references/vehicle-placements/");
            await Task.Run(() => assetStore.Ensure("geometry-manifest.json"));
            sharedRuntime = new SharedRuntime(dataRoot, assets, () => assetStore.EnsureGroup("extractor/"));
            await Task.Run(() => assetStore.Ensure("local-bitmaps/index.json"));
            localBitmaps = new LocalBitmaps(dataRoot, assets, () => assetStore.EnsureGroup("extractor/"), sharedRuntime);
            localScenes = new LocalScenes(dataRoot, assets, () => assetStore.EnsureGroup("extractor/"), sharedRuntime, preferences.SceneCacheMiB * 1024L * 1024L,
                startupDiagnostics == null ? null : RecordStartupEvent, prototypeDds: true,
                assetIdentity: assetStore.ContentIdentity, prepareConstructPreview: () => assetStore.Ensure("scene-preview/construct.zip"),
                // Fidelity smokes must measure this converter's output, not an earlier one shown meanwhile.
                reuseEarlierScenes: Array.IndexOf(args, "--require-current-scene") < 0, reuseStages: Array.IndexOf(args, "--full-scene-conversion") < 0);
            using (var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(assets, "geometry-manifest.json"))))
                foreach (var map in manifest.RootElement.GetProperty("maps").EnumerateArray()) geometries[map.GetProperty("name").GetString()!] = map.GetProperty("path").GetString()!;
            SavePreferences();
            RecordStartupEvent("webview-environment-start"); HostStalls.Boot(Dispatcher);
            // The 3D frame is a hidden iframe in a renderer process of its own until its first picture. Chromium counts that
            // process as background and its film decode worker then runs at about half speed (measured 12-13, the same film
            // decoded beside it in the page: 15.4 s against 8.8 s, viewer ready 35.2 s against 26.4 s). No renderer is background here.
            // The viewer's addresses end in .local, and Windows tries to find such a name on the network before the browser asks this
            // program for the file: each of the three documents of a film open (page, 3D frame, 3D view) then sat idle about 2 s
            // before its first script request (measured 12-13/12-14: documents at 1.5/4.1/6.5 s without the rule, 1.5/2.2/2.4 s with
            // it; first picture 15.5-15.9 s against 12.5-12.8 s). The rule answers those names at once with this computer's own
            // address; every request to them is still answered here or by the mapped folders.
            // OFF by default since 12-14: with the rule a browser process crashed about 2 s after launch (exit 0x80000003) in 4 of 46
            // opens, without it in 0 of 24; cause not established. MCC_NAME_RULE=1 turns it on for testing.
            var browserArguments = "--disable-renderer-backgrounding" + (Environment.GetEnvironmentVariable("MCC_NAME_RULE") != "1" ? "" : " --host-resolver-rules=\"MAP mcc-theater*.local 127.0.0.1\"");
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataRoot, "WebView2"), new CoreWebView2EnvironmentOptions(browserArguments));
            RecordStartupEvent("webview-environment-ready");
            // Windows parks a process it counts as background (minimised, or behind a game on another screen) on the efficiency cores
            // and stretches its timers; here that doubled the time of every frame (measured 12-07 and 12-13). The viewer plays in
            // real time wherever its window is, so it and its WebView2 processes opt out.
            FullSpeed.Apply(Process.GetCurrentProcess().Id);
            // A blocking full collection stops the window and the frame thread together (40-230 ms here); this mode collects beside them.
            System.Runtime.GCSettings.LatencyMode = System.Runtime.GCLatencyMode.SustainedLowLatency;
            void FullSpeedChildren() { try { foreach (var info in environment.GetProcessInfos()) FullSpeed.Apply(info.ProcessId); } catch (Exception e) when (e is InvalidOperationException or NotImplementedException or COMException) { } }
            environment.ProcessInfosChanged += (_, _) => FullSpeedChildren(); FullSpeedChildren();
            environment.BrowserProcessExited += (_, e) => RecordStartupEvent("webview-browser-exited", new { kind = e.BrowserProcessExitKind.ToString(), processId = e.BrowserProcessId });
            RecordStartupEvent("webview-control-start");
            await browser.EnsureCoreWebView2Async(environment);
            RecordStartupEvent("webview-control-ready");
            var core = browser.CoreWebView2;
            core.ProcessFailed += (_, e) => RecordStartupEvent("webview-process-failed", new { kind = e.ProcessFailedKind.ToString(), reason = e.Reason.ToString(), exitCode = e.ExitCode, description = e.ProcessDescription });
            // Accepted v10 configuration. The historical property name is a runtime ABI.
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloPrototype=Object.freeze(" + PrototypeFlagsJson() + ");");
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloBuildIdentity=Object.freeze(" + JsonSerializer.Serialize(new { archiveSha256 = assetStore.Identity }, Json) + ");");
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloMccVideoSettings=Object.freeze(" + JsonSerializer.Serialize(ReadMccHalo3VideoSettings(), Json) + ");");
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloMccFrameCadence=Object.freeze(" + JsonSerializer.Serialize(ReadMccFrameCadence(), Json) + ");");
            if (Environment.GetEnvironmentVariable("MCC_DIRECT_OUTER") == "0") await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloDirectOuter=false;");
            if (Environment.GetEnvironmentVariable("MCC_TWO_PHASE") == "0") await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloEmbedTwoPhase=false;");
            if (Environment.GetEnvironmentVariable("MCC_EARLY_MODULES") == "0") await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloEarlyModules=false;");
            RecordStartupEvent("webview-injection-ready");
            core.Settings.AreDefaultContextMenusEnabled = false;
            // Manual QA traces need the console without entering a smoke path
            // that automatically closes the viewer.
            core.Settings.AreDevToolsEnabled = smokeReport != null || Array.IndexOf(args, "--frame-trace-debug") >= 0;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            if (DirectFiles)
            {
                assetFilesRoot = Path.GetDirectoryName(assetStore.Root)!; sceneFilesRoot = CacheStorage.CanonicalPath(Path.Combine(dataRoot, "LocalScenes")); Directory.CreateDirectory(sceneFilesRoot);
                core.SetVirtualHostNameToFolderMapping(AssetFilesHost, assetFilesRoot, CoreWebView2HostResourceAccessKind.Allow);
                core.SetVirtualHostNameToFolderMapping(SceneFilesHost, sceneFilesRoot, CoreWebView2HostResourceAccessKind.Allow);
            }
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += ResourceRequested;
            core.WebMessageReceived += MessageReceived;
            core.FrameCreated += FrameCreated;
            bool maintenanceStarted = false;
            core.NavigationCompleted += (_, _) => {
                if (maintenanceStarted) return;
                maintenanceStarted = true; assetStore.QueueMaintenance();
                _ = Task.Run(() => {
                    RecordStartupEvent("staging-cleanup-ready", localScenes.RemoveAbandonedStaging());
                    RecordStartupEvent("superseded-scenes-cleanup-ready", localScenes.RemoveSupersededScenes());
                });
            };
            core.NavigationStarting += (_, e) => {
                if (!IsLocal(e.Uri)) { e.Cancel = true; return; }
                ResetNativeViewForNavigation();
                PrepareFilmScene(e.Uri);
                // The page's views of the lighting query buffers go away with it.
                foreach (var queryBuffer in lightingQueryBuffers) queryBuffer.Dispose();
                lightingQueryBuffers.Clear();
                foreach (var stream in responses.Keys) stream.Dispose();
            };
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            ready = true; status.Text = "Beta \u00B7 Local playback \u00B7 Choose a Halo 3 .mov recording";
            if (Argument("--prepare-installed-maps-report") != null)
            {
                var selected = Argument("--prepare-installed-maps-maps")?.Split(',');
                var maps = InstalledSceneMaps().Where(map => selected == null || selected.Contains(map.Name, StringComparer.OrdinalIgnoreCase)).ToArray();
                WriteSmoke(await localScenes.StartPrewarm(maps, _ => { })); Close(); return;
            }
            if (Argument("--map-storage-report") != null)
            {
                WriteSmoke(await Task.Run(() => localScenes.StorageReport(InstalledSceneMaps()))); Close(); return;
            }
            if (Argument("--clear-prepared-maps-report") != null)
            {
                WriteSmoke(await localScenes.ClearPrepared()); Close(); return;
            }
            var requestedMap = Argument("--map") ?? args.FirstOrDefault(a => a.EndsWith(".map", StringComparison.OrdinalIgnoreCase));
            if (requestedMap != null) { OpenMap(requestedMap); return; }
            var requested = Argument("--film") ?? args.FirstOrDefault(a => a.EndsWith(".mov", StringComparison.OrdinalIgnoreCase));
            if (requested != null) await OpenFilm(requested);
            else
            {
                if (!Directory.Exists(preferences.Movies))
                {
                    MessageBox.Show(this,
                        "We couldn't find your Halo 3 theater folder. Please select the folder containing your .mov recordings.\n\n" +
                        "The normal default location is:\n" + Preferences.DefaultMovies,
                        "Locate your theater folder", MessageBoxButton.OK, MessageBoxImage.Information);
                    PickFolder(false);
                }
                Navigate("home.html");
            }
        }
        catch (WebView2RuntimeNotFoundException)
        {
            status.Text = "Microsoft WebView2 Runtime is needed to display the viewer.";
            if (smokeReport != null) { WriteSmoke(new { ok = false, error = status.Text }); Close(); return; }
            var panel = new StackPanel { Margin = new Thickness(50), VerticalAlignment = VerticalAlignment.Center };
            panel.Children.Add(new TextBlock { Text = "One-time WebView2 setup", FontSize = 24, Foreground = Brushes.White });
            panel.Children.Add(new TextBlock { Text = "Install Microsoft's shared WebView2 Runtime, then reopen the viewer. No Node or .NET installation is needed.", Foreground = Brushes.LightGray, Margin = new Thickness(0, 16, 0, 20), TextWrapping = TextWrapping.Wrap });
            var install = new Button { Content = "Get Microsoft WebView2 Runtime", Padding = new Thickness(16), HorizontalAlignment = HorizontalAlignment.Left };
            install.Click += (_, _) => Process.Start(new ProcessStartInfo("https://developer.microsoft.com/microsoft-edge/webview2/") { UseShellExecute = true }); panel.Children.Add(install); Content = panel;
        }
        catch (Exception e) { if (smokeReport != null) { WriteSmoke(new { ok = false, error = e.ToString() }); Close(); } else ShowError(e.Message); }
    }
    // The 3D frame may be served from its own host so Chromium site isolation gives it a renderer
    // process (and main thread) of its own (docs/threading-plan.md). Same files, same handler.
    // Multi-view tile frames (animated-beta-client.js) are the same frame.html on hosts of their own,
    // mcc-theater-3d-1.local .. -8.local: a different registrable domain each, so every tile view gets
    // its own renderer process instead of sharing the 3D frame's thread.
    public const int TileFrameHosts = 8;
    private static readonly string[] LocalHosts = new[] { "mcc-theater.local", "mcc-theater-3d.local" }.Concat(Enumerable.Range(1, TileFrameHosts).Select(i => "mcc-theater-3d-" + i + ".local")).ToArray();
    private static readonly string FrameSources = string.Join(" ", LocalHosts.Select(host => "https://" + host));
    // WebView2 maps these two hosts straight onto the asset bundle and prepared scene folders, and the 3D view reads its
    // .json and .bin data files from them (web/slice/direct-files.js asks /direct-files/... for the folder address). A
    // response stream of this process reaches the page at 130-240 MB/s (measured 12-13: 81 MB in 0.63 s alone, four at
    // once 235 MB/s in all) and a 3D view load reads about 600 MB; the mapped folder gave the same file in 55 ms.
    // A redirect from the stream path to these hosts does not work: WebView2 maps a host only for a request made to it.
    // MCC_DIRECT_FILES=0 turns it off.
    private const string AssetFilesHost = "mcc-theater-files.local", SceneFilesHost = "mcc-theater-scenes.local";
    private static readonly bool DirectFiles = Environment.GetEnvironmentVariable("MCC_DIRECT_FILES") != "0";
    private string assetFilesRoot = "", sceneFilesRoot = "";
    private string? DirectUrl(string file)
    {
        foreach (var (root, host) in new[] { (assetFilesRoot, AssetFilesHost), (sceneFilesRoot, SceneFilesHost) })
        {
            if (root.Length == 0 || !file.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) continue;
            return "https://" + host + "/" + string.Join("/", file.Substring(root.Length + 1).Split(Path.DirectorySeparatorChar).Select(Uri.EscapeDataString));
        }
        return null;
    }
    private static bool IsLocal(string address) => Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme == "https" && Array.IndexOf(LocalHosts, uri.Host) >= 0 && uri.IsDefaultPort;
    private void Navigate(string path) { if (ready && !closing) { RecordStartupEvent("navigation-start", new { path }); browser.CoreWebView2.Navigate(Origin + "/" + path); } }
    private void RecordStartupEvent(string phase, object? details = null)
    {
        if (startupDiagnostics == null) return;
        try
        {
            var file = Path.GetFullPath(startupDiagnostics);
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            lock (startupDiagnosticsGate)
                File.AppendAllText(file, JsonSerializer.Serialize(new { timestampUtc = DateTimeOffset.UtcNow, elapsedSeconds = startupClock.Elapsed.TotalSeconds, processId = Process.GetCurrentProcess().Id, phase, details }, Json) + Environment.NewLine);
        }
        catch (Exception error) { Debug.WriteLine("Unable to write startup diagnostics: " + error.Message); }
    }
    private void SavePreferences() => File.WriteAllText(Path.Combine(dataRoot, "settings.json"), JsonSerializer.Serialize(preferences, Json));

    private void LoadPreferences()
    {
        try
        {
            var settings = Path.Combine(dataRoot, "settings.json");
            if (File.Exists(settings)) preferences = JsonSerializer.Deserialize<Preferences>(File.ReadAllText(settings), Json) ?? new();
        }
        catch (Exception e) when (e is JsonException || e is IOException || e is UnauthorizedAccessException)
        {
            Debug.WriteLine("Unable to load viewer preferences: " + e.Message);
        }
    }

    private void SaveWindowPlacement()
    {
        var placement = SavedWindowPlacement.Capture(this);
        if (placement == null) return;
        preferences.WindowPlacement = placement;
        try
        {
            Directory.CreateDirectory(dataRoot);
            SavePreferences();
        }
        catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
        {
            Debug.WriteLine("Unable to save window placement: " + e.Message);
        }
    }

    private static string? FindMaps()
    {
        var roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Steam") };
        foreach (var value in new[] { Registry.GetValue(@"HKEY_CURRENT_USER\Software\Valve\Steam", "SteamPath", null), Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath", null) }) if (value is string path) roots.Add(path);
        foreach (var root in roots.ToArray())
        {
            var vdf = Path.Combine(root, "steamapps", "libraryfolders.vdf");
            if (!File.Exists(vdf)) continue;
            foreach (Match match in Regex.Matches(File.ReadAllText(vdf), "\"path\"\\s+\"([^\"]+)\"")) roots.Add(match.Groups[1].Value.Replace("\\\\", "\\"));
        }
        return roots.Select(root => Path.Combine(root, "steamapps", "common", "Halo The Master Chief Collection", "halo3", "maps")).FirstOrDefault(Directory.Exists);
    }
    private string? PickFilm()
    {
        var dialog = new OpenFileDialog { Title = "Choose a Halo 3 Theater recording", Filter = "Halo 3 Theater recordings (*.mov)|*.mov", CheckFileExists = true, Multiselect = false };
        if (Directory.Exists(preferences.Movies)) dialog.InitialDirectory = preferences.Movies;
        if (dialog.ShowDialog(this) != true) return null;
        var folder = Path.GetDirectoryName(dialog.FileName)!;
        if (!string.Equals(preferences.Movies, folder, StringComparison.OrdinalIgnoreCase))
        {
            preferences.Movies = folder;
            SavePreferences();
        }
        return dialog.FileName;
    }
    private void PickFolder(bool maps)
    {
        var dialog = new OpenFolderDialog { Title = maps ? "Choose MCC's halo3\\maps folder" : "Choose the Halo 3 Movie folder", Multiselect = false };
        var current = maps ? preferences.Maps : preferences.Movies; if (Directory.Exists(current)) dialog.InitialDirectory = current;
        if (dialog.ShowDialog(this) != true) return;
        if (maps) preferences.Maps = dialog.FolderName; else preferences.Movies = dialog.FolderName;
        sources.Clear(); SavePreferences();
    }
    private FilmEntry Register(string file)
    {
        file = Path.GetFullPath(file); var info = new FileInfo(file);
        if (!info.Exists || !file.EndsWith(".mov", StringComparison.OrdinalIgnoreCase)) throw new IOException("Choose a Halo 3 .mov recording.");
        var header = new byte[0x340]; using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) stream.ReadExactly(header);
        var map = Encoding.ASCII.GetString(header, 0x2ec, 0x54).Split('\0')[0].Split('\\', '/').Last();
        if (Encoding.ASCII.GetString(header, 0, 4) != "_blf" || !Regex.IsMatch(map, "^[a-zA-Z0-9_]+$")) throw new IOException("This file does not have a supported Halo 3 film header.");
        var metadata = FilmMetadata.Read(file);
        var mapFile = Path.Combine(preferences.Maps, map + ".map");
        if (!File.Exists(mapFile) && File.Exists(Path.Combine(preferences.Maps, "REMOVED_" + map + ".map"))) mapFile = Path.Combine(preferences.Maps, "REMOVED_" + map + ".map");
        var mapInfo = new FileInfo(mapFile);
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(file.ToLowerInvariant())))[..20].ToLowerInvariant();
        var geometryIdentity = geometries.TryGetValue(map, out var geometryAsset) ? assetStore.ContentIdentity(geometryAsset) : "no-geometry";
        var key = string.Join('|', "replay-inputs-v4", assetStore.ContentIdentity("decoder-worker.js"), decoderReferencesIdentity, geometryIdentity, file, info.Length, info.LastWriteTimeUtc.Ticks, mapFile, mapInfo.Exists ? mapInfo.Length : 0, mapInfo.Exists ? mapInfo.LastWriteTimeUtc.Ticks : 0);
        key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();
        var reason = !mapInfo.Exists ? $"Matching map is missing: {map}.map. Choose your MCC halo3/maps folder." : !geometries.ContainsKey(map) ? "This map is not included in the embedded multiplayer maps." : null;
        var entry = new FilmEntry(id, info.Name, map, info.Length, info.LastWriteTimeUtc.ToString("O"), reason == null, reason,
            geometries.ContainsKey(map), $"{Origin}/input/{id}/film.mov", $"{Origin}/input/{id}/map.map", $"{Origin}/input/{id}/map-metadata.json", geometries.ContainsKey(map) ? Origin + "/" + geometries[map] : null, key,
            metadata?.GameType, metadata?.GameVariantName);
        sources[id] = new(entry, file, mapFile); return entry;
    }
    // Free RAM and dedicated GPU memory for the page's multi-view process budget (animated-beta-client.js
    // tiles.measure): each tile process holds a decoded replay and a scene of its own, so the grid sizes its
    // process count from what is free when it opens. RAM from GlobalMemoryStatusEx; the GPU's dedicated size
    // from DXGI (the first hardware adapter) and its system-wide dedicated usage from the "GPU Adapter Memory"
    // performance counters (Task Manager's "Dedicated GPU memory"), summed over that adapter's instances.
    // Parts that cannot be read are null with a reason; the page then budgets on what it has.
    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatusEx { public uint dwLength, dwMemoryLoad; public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual; }
    [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatusEx buffer);
    [DllImport("dxgi.dll")]
    private static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DxgiAdapterDesc1 { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description; public uint VendorId, DeviceId, SubSysId, Revision; public UIntPtr DedicatedVideoMemory, DedicatedSystemMemory, SharedSystemMemory; public long AdapterLuid; public uint Flags; }
    [ComImport, Guid("770aae78-f26f-4dba-a829-253c83d1b387"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDXGIFactory1
    {
        void SetPrivateData(); void SetPrivateDataInterface(); void GetPrivateData(); void GetParent();
        void EnumAdapters(); void MakeWindowAssociation(); void GetWindowAssociation(); void CreateSwapChain(); void CreateSoftwareAdapter();
        [PreserveSig] int EnumAdapters1(uint index, out IntPtr adapter);
    }
    [ComImport, Guid("29038f61-3839-4626-91fd-086879011a05"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDXGIAdapter1
    {
        void SetPrivateData(); void SetPrivateDataInterface(); void GetPrivateData(); void GetParent();
        void EnumOutputs(); void GetDesc(); void CheckInterfaceSupport();
        [PreserveSig] int GetDesc1(out DxgiAdapterDesc1 desc);
    }
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern uint PdhOpenQueryW(string? source, IntPtr userData, out IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern uint PdhAddEnglishCounterW(IntPtr query, string path, IntPtr userData, out IntPtr counter);
    [DllImport("pdh.dll")] private static extern uint PdhCollectQueryData(IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern uint PdhGetFormattedCounterArrayW(IntPtr counter, uint format, ref uint bufferSize, out uint itemCount, IntPtr buffer);
    [DllImport("pdh.dll")] private static extern uint PdhCloseQuery(IntPtr query);
    private static object SystemMemory()
    {
        long? totalRam = null, availableRam = null; string? ramReason = null;
        try
        {
            var status = new MemoryStatusEx { dwLength = (uint)Marshal.SizeOf<MemoryStatusEx>() };
            if (GlobalMemoryStatusEx(ref status)) { totalRam = (long)(status.ullTotalPhys >> 20); availableRam = (long)(status.ullAvailPhys >> 20); }
            else ramReason = "GlobalMemoryStatusEx failed";
        }
        catch (Exception e) { ramReason = e.Message; }
        object? gpu = null; string? gpuReason = null;
        try { gpu = GpuMemory(); if (gpu == null) gpuReason = "No hardware adapter with dedicated memory"; }
        catch (Exception e) { gpuReason = e.Message; }
        return new { totalRamMB = totalRam, availableRamMB = availableRam, ramReason, gpu, gpuReason };
    }
    private static object? GpuMemory()
    {
        var iid = typeof(IDXGIFactory1).GUID;
        if (CreateDXGIFactory1(ref iid, out var factoryPointer) != 0) return null;
        var factory = (IDXGIFactory1)Marshal.GetObjectForIUnknown(factoryPointer); Marshal.Release(factoryPointer);
        try
        {
            for (uint i = 0; factory.EnumAdapters1(i, out var adapterPointer) == 0; i++)
            {
                var adapter = (IDXGIAdapter1)Marshal.GetObjectForIUnknown(adapterPointer); Marshal.Release(adapterPointer);
                try
                {
                    // Flags bit 1: DXGI_ADAPTER_FLAG_SOFTWARE (the Basic Render Driver).
                    if (adapter.GetDesc1(out var desc) != 0 || (desc.Flags & 2) != 0 || desc.DedicatedVideoMemory == UIntPtr.Zero) continue;
                    var dedicated = (long)((ulong)desc.DedicatedVideoMemory >> 20);
                    var used = GpuDedicatedUsageMB(desc.AdapterLuid);
                    return new { name = desc.Description, dedicatedMB = dedicated, usedMB = used, freeMB = used == null ? null : (long?)Math.Max(0, dedicated - used.Value) };
                }
                finally { Marshal.ReleaseComObject(adapter); }
            }
            return null;
        }
        finally { Marshal.ReleaseComObject(factory); }
    }
    // Sum of "\GPU Adapter Memory(luid_0x<high>_0x<low>_phys_*)\Dedicated Usage" for the adapter, in MB; null when
    // the counters are unavailable. PDH_FMT_LARGE items are {LPWSTR name; DWORD status; LONGLONG value} (24 bytes).
    private static long? GpuDedicatedUsageMB(long luid)
    {
        if (PdhOpenQueryW(null, IntPtr.Zero, out var query) != 0) return null;
        try
        {
            if (PdhAddEnglishCounterW(query, @"\GPU Adapter Memory(*)\Dedicated Usage", IntPtr.Zero, out var counter) != 0) return null;
            if (PdhCollectQueryData(query) != 0) return null;
            uint size = 0;
            var status = PdhGetFormattedCounterArrayW(counter, 0x400, ref size, out _, IntPtr.Zero);
            if (status != 0x800007D2 && status != 0) return null;
            var buffer = Marshal.AllocHGlobal((int)size);
            try
            {
                if (PdhGetFormattedCounterArrayW(counter, 0x400, ref size, out var count, buffer) != 0) return null;
                var prefix = string.Format("luid_0x{0:X8}_0x{1:X8}_", (uint)(luid >> 32), (uint)(luid & 0xFFFFFFFF));
                long bytes = 0; var matched = false;
                for (var i = 0; i < count; i++)
                {
                    var item = buffer + i * 24;
                    var name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(item)) ?? "";
                    if (!name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || Marshal.ReadInt32(item, 8) != 0) continue;
                    bytes += Marshal.ReadInt64(item, 16); matched = true;
                }
                return matched ? bytes >> 20 : null;
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        finally { PdhCloseQuery(query); }
    }
    private object Catalog()
    {
        var files = new List<string>(preferences.Recent.Where(File.Exists));
        if (Directory.Exists(preferences.Movies)) files.AddRange(Directory.EnumerateFiles(preferences.Movies, "*.mov"));
        var films = new List<FilmEntry>();
        foreach (var file in files.Distinct(StringComparer.OrdinalIgnoreCase)) { try { films.Add(Register(file)); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
        return new { movies = preferences.Movies, maps = preferences.Maps, films = films.OrderByDescending(f => f.Modified).ToArray(), desktop = true, embeddedMaps = geometries.Count };
    }
    private async Task OpenFilm(string file)
    {
        if (!ready) return;
        if (!Directory.Exists(preferences.Maps)) PickFolder(true);
        var film = Register(file);
        if (!film.CanDecode) { ShowError(film.Reason!); Navigate("home.html"); return; }
        preferences.Recent.RemoveAll(f => string.Equals(f, Path.GetFullPath(file), StringComparison.OrdinalIgnoreCase));
        preferences.Recent.Insert(0, Path.GetFullPath(file)); preferences.Recent = preferences.Recent.Take(20).ToList(); SavePreferences();
        // Navigating prepares the film's map (PrepareFilmScene).
        status.Text = $"Opening {film.Name} \u00B7 {film.Map}"; Navigate("index.html?film=" + film.Id); await Task.CompletedTask;
    }
    // The recording header already identifies its map. Begin opening the prepared scene while the browser decodes the film
    // and builds playback, for every way a film page opens (file, library, film switcher, reload).
    private void PrepareFilmScene(string address)
    {
        var match = Regex.Match(address, "/index\\.html\\?(?:[^#]*&)?film=([^&#]+)");
        if (!match.Success || !sources.TryGetValue(Uri.UnescapeDataString(match.Groups[1].Value), out var source)) return;
        if (source.Entry.CanDecode && File.Exists(source.MapPath)) localScenes.Start(source.Entry.Map.ToLowerInvariant(), source.MapPath);
    }
    private void OpenMap(string fileOrName)
    {
        var name = Path.GetFileNameWithoutExtension(fileOrName);
        if (name.StartsWith("REMOVED_", StringComparison.OrdinalIgnoreCase)) name = name.Substring(8);
        if (!geometries.ContainsKey(name)) throw new IOException("This map is not included. Use Maps to choose a bundled multiplayer map.");
        Navigate("maps.html?map=" + Uri.EscapeDataString(name.ToLowerInvariant()));
    }
    private (string Name, string MapFile)[] InstalledSceneMaps()
    {
        var recentMaps = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var recording in preferences.Recent.Where(File.Exists))
        {
            try
            {
                using var stream = new FileStream(recording, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                if (stream.Length < 0x340) continue;
                stream.Position = 0x2ec;
                var bytes = new byte[0x54]; stream.ReadExactly(bytes);
                var name = Encoding.ASCII.GetString(bytes).Split('\0')[0].Split('\\', '/').Last();
                if (geometries.ContainsKey(name) && !recentMaps.ContainsKey(name)) recentMaps[name] = recentMaps.Count;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
        return geometries.Keys.OrderBy(name => recentMaps.TryGetValue(name, out var order) ? order : int.MaxValue)
            .ThenBy(name => name, StringComparer.OrdinalIgnoreCase)
            .Select(name =>
            {
                var normal = Path.Combine(preferences.Maps, name + ".map");
                var removed = Path.Combine(preferences.Maps, "REMOVED_" + name + ".map");
                return (Name: name, MapFile: File.Exists(normal) ? normal : removed);
            }).Where(map => File.Exists(map.MapFile)).ToArray();
    }
    private Dictionary<string, int> TheaterRecordingCounts()
    {
        var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        if (!Directory.Exists(preferences.Movies)) return counts;
        string[] recordings;
        try { recordings = Directory.GetFiles(preferences.Movies, "*.mov"); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return counts; }
        foreach (var recording in recordings)
        {
            try
            {
                var header = new byte[0x340];
                using (var stream = new FileStream(recording, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) stream.ReadExactly(header);
                var map = Encoding.ASCII.GetString(header, 0x2ec, 0x54).Split('\0')[0].Split('\\', '/').Last();
                if (Encoding.ASCII.GetString(header, 0, 4) != "_blf" || !Regex.IsMatch(map, "^[a-zA-Z0-9_]+$")) continue;
                counts[map] = counts.TryGetValue(map, out var count) ? count + 1 : 1;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
        return counts;
    }
    private (string Name, string MapFile, int Recordings)[] TheaterSceneMaps()
    {
        var counts = TheaterRecordingCounts();
        return InstalledSceneMaps().Where(map => counts.ContainsKey(map.Name))
            .OrderByDescending(map => counts[map.Name]).ThenBy(map => map.Name, StringComparer.OrdinalIgnoreCase)
            .Select(map => (map.Name, map.MapFile, counts[map.Name])).ToArray();
    }
    // Only maps with theater recordings: a full scene is ~1.6 GB, and opening any
    // other map still builds its scene on demand.
    private int StartMapPreparation()
    {
        var maps = TheaterSceneMaps().Select(map => (map.Name, map.MapFile)).ToArray();
        if (maps.Length == 0) throw new IOException("No supported installed maps match recordings in the selected theater folder.");
        _ = localScenes.StartPrewarm(maps, text => Dispatcher.BeginInvoke(new Action(() => { if (!closing) status.Text = text; })));
        return maps.Length;
    }
    // A string message is a request whose JSON text the page built itself (library.js __rawRequest: the corpse bake
    // worker serializes its own host requests); it is parsed like any other request.
    private static string RequestText(Func<string> asJson, Func<string> asString)
    {
        long from = HostStalls.On ? System.Diagnostics.Stopwatch.GetTimestamp() : 0; var json = asJson(); var text = json.Length > 0 && json[0] == '"' ? asString() : json;
        if (from != 0) HostStalls.Count("message text", (System.Diagnostics.Stopwatch.GetTimestamp() - from) * 1000.0 / System.Diagnostics.Stopwatch.Frequency); return text;
    }
    // Every message object adds its size as memory pressure when the WebView2 wrapper makes it and gives it back only in its
    // finalizer. The corpse bake sends about 2 MB a exchange, so the runtime ran full collections several times a second while bakes
    // ran (measured 12-14: 26 in 5 s), and the cleanup of the finalized message objects held the window thread 20-70 ms at a time
    // (stack: InterfaceMarshaler.ConvertToManaged waiting), which is where every picture is taken. A message is read once, here, so its
    // native object is released and its pressure returned at once. MCC_KEEP_MESSAGE_ARGS=1 leaves them to the finalizer as before.
    private static readonly System.Reflection.FieldInfo? MessageRaw = typeof(CoreWebView2WebMessageReceivedEventArgs).GetField("_rawNative", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance), MessageUsage = typeof(CoreWebView2WebMessageReceivedEventArgs).GetField("_memoryUsage", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
    private static readonly bool ReleaseMessages = MessageRaw != null && MessageUsage != null && MessageUsage.FieldType == typeof(long) && Environment.GetEnvironmentVariable("MCC_KEEP_MESSAGE_ARGS") != "1";
    internal static long MessagesReleased;
    private static (string source, string text) TakeMessage(CoreWebView2WebMessageReceivedEventArgs e)
    {
        var source = e.Source; var text = RequestText(() => e.WebMessageAsJson, e.TryGetWebMessageAsString);
        if (ReleaseMessages)
        {
            try
            {
                var raw = MessageRaw!.GetValue(e); long usage = (long)MessageUsage!.GetValue(e);
                if (raw != null && Marshal.IsComObject(raw)) { Marshal.FinalReleaseComObject(raw); if (usage > 0) GC.RemoveMemoryPressure(usage); GC.SuppressFinalize(e); MessagesReleased++; }
            }
            catch (Exception error) when (error is ArgumentException or InvalidCastException or FieldAccessException or InvalidOperationException) { }
        }
        return (source, text);
    }
    private void MessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e) { var (source, text) = TakeMessage(e); HandleMessageFrom(source, text); }
    private void HandleMessageFrom(string messageSource, string messageText) => HandleMessage(messageSource, messageText, json => browser.CoreWebView2.PostWebMessageAsJson(json), text => browser.CoreWebView2.PostWebMessageAsString(text), (buffer, json) => browser.CoreWebView2.PostSharedBufferToScript(buffer, CoreWebView2SharedBufferAccess.ReadWrite, json));
    // A first-level iframe served from the 3D-frame host (docs/threading-plan.md) talks to the host
    // through the same chrome.webview channel; its replies go back to that frame.
    private void FrameCreated(object? sender, CoreWebView2FrameCreatedEventArgs e)
    {
        var frame = e.Frame;
        frames.Add(frame); frame.Destroyed += (_, _) => frames.Remove(frame);
        frame.WebMessageReceived += (_, m) => { var (messageSource, messageText) = TakeMessage(m); HandleMessage(messageSource, messageText, json => { try { frame.PostWebMessageAsJson(json); } catch (InvalidOperationException) { /* frame already gone */ } }, text => { try { frame.PostWebMessageAsString(text); } catch (InvalidOperationException) { /* frame already gone */ } }, (buffer, json) => { try { frame.PostSharedBufferToScript(buffer, CoreWebView2SharedBufferAccess.ReadWrite, json); } catch (InvalidOperationException) { /* frame already gone */ } }); };
    }
    // Native world operations (12-13). One corpse exchange is ~1.3 MB of operations out and ~1 MB of results back. As one JSON
    // request it was parsed, re-serialized and answered on the window thread, which also takes every picture: 50-220 ms each
    // while the rest-of-film bake runs, so pictures came up to half a second apart for the first ~25 s of a film. Now the page
    // sends the helper's own lines as text in pieces ("X" + id, session, part/parts, then the text) and nobody here reads them;
    // the results go back in pieces too ("S" + id, part/parts, then the text), one per message-loop turn, so a picture
    // waits for at most one piece. Order within a session is the page's: it sends the next exchange after the last answer.
    private readonly Dictionary<string, List<string>> worldParts = new(StringComparer.Ordinal);
    private void HandleWorldPart(string source, string text, Action<string> reply, Action<string> replyString)
    {
        if (!IsLocal(source)) return;
        string id = "";
        try
        {
            int a = text.IndexOf('\n'), b = a < 0 ? -1 : text.IndexOf('\n', a + 1), c = b < 0 ? -1 : text.IndexOf('\n', b + 1);
            if (c < 0) return; id = text.Substring(1, a - 1); var session = text.Substring(a + 1, b - a - 1); var place = text.Substring(b + 1, c - b - 1).Split('/');
            if (place.Length != 2 || !int.TryParse(place[0], out var part) || !int.TryParse(place[1], out var parts) || parts < 1 || part < 0 || part >= parts) throw new InvalidDataException("Malformed native world request.");
            // Ids are per page and frame (library.js counts from 1 in each): the sender is part of the key.
            var key = source + "\n" + id;
            if (part == 0) worldParts[key] = new List<string>(parts);
            if (!worldParts.TryGetValue(key, out var held) || held.Count != part) throw new InvalidDataException("Native world request pieces out of order.");
            held.Add(text.Substring(c + 1)); if (part + 1 < parts) return;
            worldParts.Remove(key); RunWorldRequest(id, session, held, reply, replyString);
        }
        catch (Exception ex) { if (!closing) reply(JsonSerializer.Serialize(new { id, ok = false, error = ex.Message }, Json)); }
    }
    private async void RunWorldRequest(string id, string session, List<string> held, Action<string> reply, Action<string> replyString)
    {
        try
        {
            var pieces = await Task.Run(() => nativePhysics.ExecuteText(session, held));
            for (int i = 0; i < pieces.Count; i++)
            {
                if (closing) return;
                long sent = System.Diagnostics.Stopwatch.GetTimestamp();
                replyString("S" + id + "\n" + i + "/" + pieces.Count + "\n" + pieces[i]);
                if (HostStalls.On) HostStalls.Count("world reply piece", (System.Diagnostics.Stopwatch.GetTimestamp() - sent) * 1000.0 / System.Diagnostics.Stopwatch.Frequency);
                if (i + 1 < pieces.Count) await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
            }
        }
        catch (Exception ex) { if (!closing) reply(JsonSerializer.Serialize(new { id, ok = false, error = ex.Message }, Json)); }
    }
    private void HandleMessage(string source, string messageJson, Action<string> reply, Action<string> replyString, Action<CoreWebView2SharedBuffer, string>? postShared = null)
    {
        long entered = System.Diagnostics.Stopwatch.GetTimestamp(); bool world = messageJson.Length > 0 && messageJson[0] == 'X';
        if (world) HandleWorldPart(source, messageJson, reply, replyString); else RunMessage(source, messageJson, reply, replyString, postShared);
        if (HostStalls.On) HostStalls.Count("message " + (world ? "world part" : HostStalls.Action), (System.Diagnostics.Stopwatch.GetTimestamp() - entered) * 1000.0 / System.Diagnostics.Stopwatch.Frequency);
    }
    private async void RunMessage(string source, string messageJson, Action<string> reply, Action<string> replyString, Action<CoreWebView2SharedBuffer, string>? postShared)
    {
        if (!IsLocal(source)) return;
        string? id = null; long messageStarted = System.Diagnostics.Stopwatch.GetTimestamp(); bool present = false;
        double PhaseMs(long from) => (System.Diagnostics.Stopwatch.GetTimestamp() - from) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
        try
        {
            using var message = JsonDocument.Parse(messageJson); var root = message.RootElement;
            present = messageJson.Length < 400000 && messageJson.Contains("\"renderer-present\""); if (present) nativeView?.Renderer.NoteBridge("parse", PhaseMs(messageStarted));
            id = root.GetProperty("id").GetString(); var action = root.GetProperty("action").GetString(); object? data;
            HostStalls.Action = action ?? ""; HostStalls.Note("parse", PhaseMs(messageStarted), action + " " + messageJson.Length);
            switch (action)
            {
                case "catalog": data = Catalog(); break;
                case "system-memory": data = await Task.Run(SystemMemory); break;
                case "native-world-open":
                    if (!sources.TryGetValue(root.GetProperty("filmId").GetString() ?? "", out var nativeSource)) throw new IOException("Open a local replay first.");
                    // extractor/ carries the exporter for maps without packaged native assets.
                    // Off the window thread: the asset and runtime checks, the helper's process start and its first exchange.
                    var worldRate = root.GetProperty("tickRate").GetInt32(); var worldHash = root.GetProperty("mapSha256").GetString() ?? ""; var worldPolicy = root.TryGetProperty("collisionPolicy",out var nativePolicy)?nativePolicy.GetString()??"default":"default";
                    data = await Task.Run(async () =>
                    {
                        assetStore.EnsureGroup("native-physics/"); assetStore.EnsureGroup("extractor/"); assetStore.EnsureGroup("native-world-assets/" + Path.GetFileNameWithoutExtension(nativeSource.MapPath) + "/");
                        var physicsHost = await sharedRuntime.Ensure(text => Dispatcher.Invoke(() => status.Text = text), CancellationToken.None).ConfigureAwait(false);
                        return await nativePhysics.Open(assets, nativeSource.MapPath, worldRate, worldHash, worldPolicy, physicsHost, dataRoot).ConfigureAwait(false);
                    });
                    break;
                case "native-world-execute": data = await nativePhysics.Execute(root.GetProperty("session").GetString() ?? "", root.GetProperty("operations")); break;
                case "native-world-close": { var closingWorld = root.GetProperty("session").GetString() ?? ""; data = await Task.Run(() => nativePhysics.Close(closingWorld)); break; }
                case "maps": data = geometries.OrderBy(m => m.Key).Select(m => new { name = m.Key, url = Origin + "/" + m.Value }).ToArray(); break;
                case "map-storage-report": data = await Task.Run(() => localScenes.StorageReport(InstalledSceneMaps())); break;
                case "theater-map-targets": data = new { movies = preferences.Movies, maps = TheaterSceneMaps().Select(map => new { name = map.Name, recordings = map.Recordings }).ToArray() }; break;
                case "map-cache-budget":
                    if (!Uri.TryCreate(source, UriKind.Absolute, out var budgetHome) || budgetHome.AbsolutePath != "/home.html") throw new IOException("Open the library to change the map cache limit.");
                    var budgetMiB = root.GetProperty("mib").GetInt32();
                    if (budgetMiB != 8192 && budgetMiB != 16384 && budgetMiB != 24576 && budgetMiB != 32768) throw new IOException("Unsupported map cache limit.");
                    preferences.SceneCacheMiB = budgetMiB; SavePreferences(); localScenes.SetCacheBudget(budgetMiB * 1024L * 1024L);
                    data = new { cacheBudgetMiB = budgetMiB }; break;
                case "prepare-theater-maps":
                    if (!Uri.TryCreate(source, UriKind.Absolute, out var prepareHome) || prepareHome.AbsolutePath != "/home.html") throw new IOException("Open the library to prepare maps.");
                    data = new { started = true, count = StartMapPreparation() }; break;
                case "stop-map-preparation": localScenes.CancelPrewarm(); data = null; break;
                case "clear-prepared-maps":
                    if (!Uri.TryCreate(source, UriKind.Absolute, out var home) || home.AbsolutePath != "/home.html") throw new IOException("Open the library to clear prepared maps.");
                    data = await localScenes.ClearPrepared(); break;
                case "campaign-maps": data = await Task.Run(CampaignMaps); break;
                case "campaign-section":
                    {
                        var target = SceneTarget(root);
                        if (target.Section is not int sectionIndex) throw new IOException("Unknown campaign map section.");
                        var sections = MapSections(target.MapFile);
                        var sectionHash = await Task.Run(() => localScenes.SourceHash(target.MapFile));
                        data = new { name = target.Name, map = Path.GetFileNameWithoutExtension(target.MapFile), section = sectionIndex, count = sections.Length, sourceMapHash = sectionHash, bounds = sections[sectionIndex].Bounds };
                        break;
                    }
                case "scene-state": data = localScenes.Status(SceneStateName(root)); break;
                case "scene-prepare":
                    var sceneTarget = SceneTarget(root);
                    preferences.LocalVisuals = true; SavePreferences();
                    localScenes.Start(sceneTarget.Name, sceneTarget.MapFile, sceneTarget.Section); data = localScenes.Status(sceneTarget.Name); break;
                case "pick-film": var file = PickFilm(); if (file != null) await OpenFilm(file); data = null; break;
                case "pick-maps": PickFolder(true); data = Catalog(); break;
                case "pick-movies": PickFolder(false); data = Catalog(); break;
                case "show-menu":
                    moreMenu.PlacementTarget = browser;
                    moreMenu.Placement = System.Windows.Controls.Primitives.PlacementMode.MousePoint;
                    moreMenu.IsOpen = true; data = null; break;
                // Native 3D view messages (preview.js nativeViewFrame, app.js stage rect).
                case "renderer-enable":
                {
                    var hash = root.GetProperty("hash").GetString() ?? "";
                    var directory = localScenes.DirectoryForSourceMap(hash) ?? Path.GetDirectoryName(localScenes.Resolve(hash, "scene.json")) ?? throw new IOException("Scene directory missing");
                    var view = EnsureNativeView(); _ = view.Renderer.LoadScene(directory);
                    nativeSharedBuffer ??= browser.CoreWebView2.Environment.CreateSharedBuffer(NativeSharedBytes);
                    var sharedInfo = JsonSerializer.Serialize(new { channel = "native-view", bytes = NativeSharedBytes }, Json);
                    browser.CoreWebView2.PostSharedBufferToScript(nativeSharedBuffer, CoreWebView2SharedBufferAccess.ReadWrite, sharedInfo);
                    foreach (var f in frames.ToArray()) { try { f.PostSharedBufferToScript(nativeSharedBuffer, CoreWebView2SharedBufferAccess.ReadWrite, sharedInfo); } catch (InvalidOperationException) { /* frame gone */ } }
                    data = new { directory, sharedBytes = NativeSharedBytes }; break;
                }
                // Phase 3 (objects): the frame's packet in the shared buffer (header, geometry / material / draw / bone sections) and
                // the texture files it names (resolved like page requests: scene cache files or packaged assets).
                case "renderer-objects": data = ApplyObjectsMessage(root); break;
                // The object-lighting query buffers (native-object-lighting.js, halo3-playback-probes.js loadQueryBuffers): read
                // once here into one shared buffer instead of ~1,200 page fetches through the resource callback (11-27: 3.8 s).
                case "lighting-query-buffers": data = await LightingQueryBuffers(root, postShared); break;
                case "renderer-stage": PlaceNativeView(root.GetProperty("x").GetDouble(), root.GetProperty("y").GetDouble(), root.GetProperty("width").GetDouble(), root.GetProperty("height").GetDouble()); data = null; break;
                case "renderer-holes": EnsureNativeView().SetPageHoles(root.TryGetProperty("rects", out var holeList) && holeList.ValueKind == JsonValueKind.Array ? holeList.EnumerateArray().Select(r => (r.GetProperty("x").GetDouble(), r.GetProperty("y").GetDouble(), r.GetProperty("width").GetDouble(), r.GetProperty("height").GetDouble())).ToArray() : Array.Empty<(double, double, double, double)>()); data = null; break;
                case "renderer-frame": data = ApplyFrameMessage(root, fullSnapshot: true); NoteNativePresent(); break;
                // The orbit camera streamed by the page during a drag (app.js streamOrbitCamera), ahead of the next presentation.
                case "renderer-camera": data = nativeView?.Renderer.SetDirectCamera(Floats(root.GetProperty("view")), Floats(root.GetProperty("projection")), root.TryGetProperty("position", out var directEye) ? Floats(directEye) : Array.Empty<float>(), (long)root.GetProperty("seq").GetDouble()); break;
                case "renderer-hud": data = ApplyHudMessage(root); break;
                case "renderer-overlay": data = nativeView?.Renderer.ApplyOverlay(root); break;
                case "renderer-fp":
                    if (root.TryGetProperty("release", out var fpRelease) && fpRelease.ValueKind == JsonValueKind.True) data = nativeView?.Renderer.ReleaseTiles();
                    else if (root.TryGetProperty("clear", out var fpClear) && fpClear.ValueKind == JsonValueKind.True) data = nativeView?.Renderer.ClearFp(root.TryGetProperty("player", out var fpPlayer) && fpPlayer.ValueKind == JsonValueKind.String ? fpPlayer.GetString() : null);
                    else data = ApplyObjectsMessage(root, "fp");
                    break;
                case "renderer-present":
                {
                    object? objectsReply = null, hudReply = null; if (nativeView != null) nativeView.Renderer.UiPhase = "present.begin";
                    if (nativeView != null && (++nativePresentCount % 30) == 0) nativeView.Raise();
                    // The message is one picture: the frame thread takes none of it until all of it is applied (NativeRenderer.BeginPresent).
                    var presentRenderer = nativeView?.Renderer; presentRenderer?.BeginPresent(); long frameStarted;
                    try
                    {
                    if (root.TryGetProperty("objects", out var objectsElement) && objectsElement.ValueKind == JsonValueKind.Object) objectsReply = ApplyObjectsMessage(objectsElement);
                    if (root.TryGetProperty("hud", out var hudElement) && hudElement.ValueKind == JsonValueKind.Object) hudReply = ApplyHudMessage(hudElement);
                    // The tiles' live shield meter widgets (preview.js nativeTileShieldPacket; store "tileShield" in the descriptor).
                    object? tileShieldReply = null; if (root.TryGetProperty("tileShield", out var tileShieldElement) && tileShieldElement.ValueKind == JsonValueKind.Object) tileShieldReply = ApplyHudMessage(tileShieldElement);
                    frameStarted = System.Diagnostics.Stopwatch.GetTimestamp();
                    data = new { frame = ApplyFrameMessage(root, fullSnapshot: false), objects = objectsReply, hud = hudReply, tileShield = tileShieldReply };
                    }
                    finally { presentRenderer?.EndPresent(); }
                    NoteNativePresent();
                    nativeView?.Renderer.NoteBridge("frame", PhaseMs(frameStarted)); nativeView?.Renderer.NoteBridge("message", PhaseMs(messageStarted));
                    break;
                }
                // {lean:true}: the per-frame reply snapshot (flare draws/tests, patchy fog, tile flares), which the full one omits.
                case "renderer-status": data = nativeView?.Renderer.Snapshot(!(root.ValueKind == JsonValueKind.Object && root.TryGetProperty("lean", out var leanValue) && leanValue.ValueKind == JsonValueKind.True)); break;
                // Diagnostic (11-28): host private-memory breakdown; {collect:true} runs a full GC first (blocks briefly).
                case "renderer-memory": data = nativeView?.Renderer.MemoryBreakdown(root.TryGetProperty("collect", out var mc) && mc.ValueKind == JsonValueKind.True, root.TryGetProperty("trim", out var mt) && mt.ValueKind == JsonValueKind.True); break;
                case "renderer-input": data = nativeView?.InputSnapshot(); break;
                case "renderer-draws": data = nativeView?.Renderer.DrawDump(root.TryGetProperty("max", out var dm) && dm.ValueKind == JsonValueKind.Number ? dm.GetInt32() : 400, root.TryGetProperty("store", out var ds) && ds.ValueKind == JsonValueKind.String ? ds.GetString() : null, root.TryGetProperty("player", out var dp) && dp.ValueKind == JsonValueKind.String ? dp.GetString() : null); break;
                case "renderer-ablate": { if (nativeView != null) nativeView.Renderer.AblateMask = root.TryGetProperty("mask", out var am) && am.ValueKind == JsonValueKind.Number ? am.GetInt32() : 0; data = new { mask = nativeView?.Renderer.AblateMask ?? 0 }; break; }
                // Diagnostic (NativeRenderer SkipMask / SkipMaterials / SkipMapMaterials): {mask, materials:[object material ids], mapMaterials:[map material indices]}; {} clears.
                case "renderer-skip": { if (nativeView != null) { var rr = nativeView.Renderer; HashSet<int>? Ids(string name) { if (!root.TryGetProperty(name, out var a) || a.ValueKind != JsonValueKind.Array) return null; var h = new HashSet<int>(); foreach (var x in a.EnumerateArray()) if (x.ValueKind == JsonValueKind.Number) h.Add(x.GetInt32()); return h.Count > 0 ? h : null; } rr.SkipMaterials = Ids("materials"); rr.SkipMapMaterials = Ids("mapMaterials"); rr.SkipMask = root.TryGetProperty("mask", out var sm) && sm.ValueKind == JsonValueKind.Number ? sm.GetInt32() : 0; } data = new { mask = nativeView?.Renderer.SkipMask ?? 0, materials = nativeView?.Renderer.SkipMaterials?.Count ?? 0, mapMaterials = nativeView?.Renderer.SkipMapMaterials?.Count ?? 0 }; break; }
                case "renderer-capture": { var capturePath = Path.Combine(dataRoot, "native-view-capture.png"); nativeView?.Renderer.Capture(capturePath); data = new { path = capturePath }; break; }
                case "renderer-meter-dump": { var rr = nativeView?.Renderer; if (rr == null) { data = null; break; } if (root.TryGetProperty("request", out var mdr) && mdr.ValueKind == JsonValueKind.True) { rr.MeterDump = null; rr.MeterDumpRequested = true; data = new { requested = true }; } else data = rr.MeterDump; break; }
                // Consecutive presented frames as PNGs under <dataRoot>/native-view-record (flicker diagnostics); renderer-status reports record / recordSaved.
                case "renderer-record": { if (nativeView == null) throw new InvalidOperationException("Native view is not enabled"); var recordDir = Path.Combine(dataRoot, "native-view-record"); data = nativeView.Renderer.StartRecord(root.TryGetProperty("frames", out var rf) && rf.ValueKind == JsonValueKind.Number ? rf.GetInt32() : 60, root.TryGetProperty("stride", out var rs) && rs.ValueKind == JsonValueKind.Number ? rs.GetInt32() : 1, recordDir); break; }
                // Diagnostic (11-30): the pacing of the pictures on screen; {skipIdentical:false} restores the redraw of every refresh, {reset:true} restarts the statistics.
                case "renderer-pacing": { if (nativeView != null && root.TryGetProperty("skipIdentical", out var si) && (si.ValueKind == JsonValueKind.True || si.ValueKind == JsonValueKind.False)) nativeView.Renderer.SkipIdentical = si.ValueKind == JsonValueKind.True; if (nativeView != null && root.TryGetProperty("cullObjects", out var co) && (co.ValueKind == JsonValueKind.True || co.ValueKind == JsonValueKind.False)) nativeView.Renderer.CullObjects = co.ValueKind == JsonValueKind.True; data = nativeView?.Renderer.Pacing(root.TryGetProperty("reset", out var pr) && pr.ValueKind == JsonValueKind.True); break; }
                case "renderer-stalls": { var stallView = nativeView?.Renderer; if (stallView == null) { data = null; break; } if (root.TryGetProperty("on", out var so) && so.ValueKind == JsonValueKind.True) HostStalls.Start(Dispatcher, () => stallView.FramePhase, () => stallView.UiPhase); else if (root.TryGetProperty("on", out so) && so.ValueKind == JsonValueKind.False) HostStalls.Stop(); data = HostStalls.Take(); break; }
                case "status": status.Text = root.GetProperty("text").GetString(); data = null; break;
                default: throw new InvalidOperationException("Unsupported desktop request.");
            }
            // Native world results arrive as finished JSON text built off this thread. They go to the page as a string
            // message ("R" + id + "\n" + text, library.js), so the browser never parses the body snapshots on the render
            // thread: the corpse bake worker parses them on its own heap (2026-11-20; the parsed objects were garbage
            // the render thread produced and cloned every exchange).
            // Any renderer message but the read-only ones may change what the native view draws: its frame loop draws on change (NativeRenderer.Invalidate);
            // the side streams (HUD packets, tile arm poses, the grid overlay) ride on the next picture (InvalidateSoft).
            if (action != null && action.StartsWith("renderer-", StringComparison.Ordinal) && action != "renderer-status" && action != "renderer-memory" && action != "renderer-input" && action != "renderer-draws") { if (action == "renderer-hud" || action == "renderer-fp" || action == "renderer-overlay") nativeView?.Renderer.InvalidateSoft(); else nativeView?.Renderer.Invalidate(); }
            if (closing) return;
            if (data is NativePhysicsBridge.RawJson raw) { long rawStarted = System.Diagnostics.Stopwatch.GetTimestamp(); replyString("R" + id + "\n" + raw.Text); HostStalls.Note("reply", PhaseMs(rawStarted), action + " " + raw.Text.Length); }
            else { long serializeStarted = System.Diagnostics.Stopwatch.GetTimestamp(); var json = JsonSerializer.Serialize(new { id, ok = true, data }, Json); if (present) nativeView?.Renderer.NoteBridge("serialize", PhaseMs(serializeStarted)); reply(json); HostStalls.Count("reply " + action, PhaseMs(serializeStarted)); HostStalls.Note("reply", PhaseMs(serializeStarted), action + " " + json.Length); if (present) { nativeView?.Renderer.NoteBridge("total", PhaseMs(messageStarted)); if (nativeView != null) nativeView.Renderer.UiPhase = "present.replied"; } }
        }
        catch (Exception ex) { if (!closing) reply(JsonSerializer.Serialize(new { id, ok = false, error = ex.Message }, Json)); }
    }
    // Campaign maps: installed maps with several sections (scenario structure BSPs), opened from Maps
    // one section at a time. A section scene is named "<map>@<section index>".
    private static readonly Regex SectionSceneName = new("^([a-z0-9_]+)@([0-9]{1,2})$", RegexOptions.Compiled);
    private readonly ConcurrentDictionary<string, (long Bytes, long Ticks, MapMetadata.Section[] Sections)> mapSections = new(StringComparer.OrdinalIgnoreCase);
    private MapMetadata.Section[] MapSections(string mapFile)
    {
        var info = new FileInfo(mapFile);
        if (mapSections.TryGetValue(mapFile, out var saved) && saved.Bytes == info.Length && saved.Ticks == info.LastWriteTimeUtc.Ticks) return saved.Sections;
        var sections = MapMetadata.ReadSections(mapFile);
        mapSections[mapFile] = (info.Length, info.LastWriteTimeUtc.Ticks, sections);
        return sections;
    }
    private object CampaignMaps()
    {
        var maps = new List<object>();
        if (!Directory.Exists(preferences.Maps)) return maps;
        foreach (var file in Directory.GetFiles(preferences.Maps, "*.map").OrderBy(f => f, StringComparer.OrdinalIgnoreCase))
        {
            var name = Path.GetFileNameWithoutExtension(file);
            if (!Regex.IsMatch(name, "^[a-z0-9_]+$") || geometries.ContainsKey(name)) continue;
            // shared.map and campaign.map hold no scenario; any unreadable file is simply not listed.
            try { var sections = MapSections(file); if (sections.Length > 1) maps.Add(new { name, sections = sections.Select(s => new { index = s.Index, bounds = s.Bounds }).ToArray() }); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or OverflowException or ArgumentException) { }
        }
        return maps;
    }
    private string SceneStateName(JsonElement message)
    {
        var name = message.GetProperty("map").GetString() ?? "";
        return SectionSceneName.IsMatch(name) ? name : SceneName(message);
    }
    private (string Name, string MapFile, int? Section) SceneTarget(JsonElement message)
    {
        var name = message.GetProperty("map").GetString() ?? "";
        var match = SectionSceneName.Match(name);
        if (!match.Success)
        {
            name = SceneName(message);
            var file = Path.Combine(preferences.Maps, name + ".map");
            if (!File.Exists(file)) file = Path.Combine(preferences.Maps, "REMOVED_" + name + ".map");
            return (name, file, null);
        }
        var map = match.Groups[1].Value; var section = int.Parse(match.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
        var mapFile = Path.Combine(preferences.Maps, map + ".map");
        if (geometries.ContainsKey(map) || !File.Exists(mapFile)) throw new IOException("Unknown campaign map.");
        var sections = MapSections(mapFile);
        if (sections.Length < 2 || section >= sections.Length) throw new IOException("Unknown campaign map section.");
        return (name, mapFile, section);
    }
    private string SceneName(JsonElement message)
    {
        var name = message.GetProperty("map").GetString() ?? "";
        if (!Regex.IsMatch(name, "^[a-z0-9_]+$") || !geometries.ContainsKey(name)) throw new IOException("Unknown multiplayer map.");
        return name;
    }
    private async Task<string> LocalFileFor(string relative)
    {
        var parts = relative.Split('/');
        if (parts.Length == 3 && parts[0] == "local-scene") return localScenes.Resolve(parts[1], parts[2]);
        if (parts.Length == 3 && parts[0] == "input" && sources.TryGetValue(parts[1], out var source)) return parts[2] switch { "film.mov" => source.FilmPath, "map.map" => source.MapPath, _ => throw new FileNotFoundException(relative) };
        if (parts[0] == "mcc-emblems" || relative.EndsWith("map-metadata.json")) throw new FileNotFoundException("Not a file: " + relative);
        return localBitmaps.Contains(relative) ? await localBitmaps.Ensure(relative, preferences.Maps) : await Task.Run(() => assetStore.Ensure(relative));
    }
    private async void ResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        using var deferral = e.GetDeferral(); long requestedAt = System.Diagnostics.Stopwatch.GetTimestamp();
        try
        {
            // The two mapped folder hosts are answered by WebView2 itself.
            if (DirectFiles && e.Request.Method == "GET" && Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var asked) && asked.Scheme == "https" && (asked.Host == AssetFilesHost || asked.Host == SceneFilesHost)) return;
            if (!IsLocal(e.Request.Uri) || e.Request.Method != "GET") { e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(null, 403, "Forbidden", ""); return; }
            var relative = Uri.UnescapeDataString(new Uri(e.Request.Uri).AbsolutePath).TrimStart('/');
            if (relative.Length == 0) relative = "home.html";
            string file; var parts = relative.Split('/'); long requestResumed = 0;
            if (parts.Length == 3 && parts[0] == "input" && parts[2] == "map-metadata.json" && sources.TryGetValue(parts[1], out var metadataSource))
            {
                var stat = new FileInfo(metadataSource.MapPath);
                var key = metadataSource.MapPath + "|" + stat.Length + "|" + stat.LastWriteTimeUtc.Ticks;
                var json = await mapMetadata.GetOrAdd(key, _ => Task.Run(() => JsonSerializer.Serialize(MapMetadata.Read(metadataSource.MapPath), Json)));
                if (closing) return;
                var buffer = Encoding.UTF8.GetBytes(json);
                e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(buffer), 200, "OK", "Content-Type: application/json\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n");
                return;
            }
            if (parts[0] == "image-sizes")
            {
                // Width and height of PNG files, from their headers (web/slice/image-sizes.js): /image-sizes/assets?names=a.png,b.png
                // for slice/assets, /image-sizes/scene/<key>?names=... for a prepared scene. The host renderer draws these images
                // from its own copy, and the 3D view needs only their size; it downloaded each one whole to learn it (306 files,
                // 115 MB of a Lockout open, measured 12-14). A name with no readable PNG header is left out of the answer.
                bool ofScene = parts.Length == 3 && parts[1] == "scene"; if (!ofScene && !(parts.Length == 2 && parts[1] == "assets")) throw new FileNotFoundException();
                var query = new Uri(e.Request.Uri).Query; var maps = preferences.Maps;
                var names = (query.StartsWith("?names=", StringComparison.Ordinal) ? query.Substring(7) : "").Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries).Select(Uri.UnescapeDataString).Take(4096).ToArray();
                var sizes = await Task.Run(async () =>
                {
                    var found = new Dictionary<string, int[]>(); var header = new byte[24];
                    foreach (var name in names)
                    {
                        try
                        {
                            if (!Regex.IsMatch(name, "^[\\w./-]+\\.png$") || name.Contains("..")) continue;
                            string path; if (ofScene) path = localScenes.Resolve(parts[2], name); else { var asset = "slice/assets/" + name; path = localBitmaps.Contains(asset) ? await localBitmaps.Ensure(asset, maps) : assetStore.Ensure(asset); }
                            using var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 64);
                            if (input.Read(header, 0, 24) != 24 || header[0] != 0x89 || header[1] != 0x50 || header[2] != 0x4E || header[3] != 0x47 || header[4] != 0x0D || header[5] != 0x0A || header[6] != 0x1A || header[7] != 0x0A
                                || header[12] != 0x49 || header[13] != 0x48 || header[14] != 0x44 || header[15] != 0x52) continue;
                            long width = (uint)(header[16] << 24 | header[17] << 16 | header[18] << 8 | header[19]), height = (uint)(header[20] << 24 | header[21] << 16 | header[22] << 8 | header[23]);
                            if (width < 1 || height < 1 || width > 16384 || height > 16384) continue;
                            found[name] = new[] { (int)width, (int)height };
                        }
                        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException or InvalidOperationException or OperationCanceledException) { }
                    }
                    return found;
                });
                if (closing) return;
                e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(sizes))), 200, "OK", "Content-Type: application/json\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n");
                return;
            }
            if (parts[0] == "direct-files")
            {
                // The mapped folder address of the asset bundle, or of one prepared scene (web/slice/direct-files.js).
                string? folder = !DirectFiles ? null : parts.Length == 2 && parts[1] == "assets" ? DirectUrl(Path.Combine(assetStore.Root, "x"))
                    : parts.Length == 3 && parts[1] == "scene" ? DirectUrl(localScenes.Resolve(parts[2], "scene.json")) : null;
                if (folder == null) throw new FileNotFoundException();
                var answer = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { @base = folder.Substring(0, folder.LastIndexOf('/') + 1) }));
                e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(answer), 200, "OK", "Content-Type: application/json\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n");
                return;
            }
            if (parts.Length >= 2 && parts[0] == "mcc-emblems")
            {
                var (body, contentType) = await Task.Run(() => MccEmblems.Serve(parts, preferences.Maps));
                if (closing) return;
                e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(body), 200, "OK", $"Content-Type: {contentType}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n");
                return;
            }
            if (parts.Length == 3 && parts[0] == "local-scene") file = localScenes.Resolve(parts[1], parts[2]);
            else if (parts.Length == 3 && parts[0] == "input" && sources.TryGetValue(parts[1], out var source))
                file = parts[2] switch { "film.mov" => source.FilmPath, "map.map" => source.MapPath, _ => throw new FileNotFoundException() };
            else
            {
                // MCC_HOST_TRACE: where a request's time in this handler goes (window thread before the wait, thread pool queue,
                // the file lookup, the wait to get back onto the window thread).
                long awaiting = System.Diagnostics.Stopwatch.GetTimestamp(), pooled = 0, ensured = 0; double Span(long from, long to) => (to - from) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
                file = localBitmaps.Contains(relative) ? await localBitmaps.Ensure(relative, preferences.Maps)
                    : await Task.Run(() => { pooled = System.Diagnostics.Stopwatch.GetTimestamp(); var found = assetStore.Ensure(relative); ensured = System.Diagnostics.Stopwatch.GetTimestamp(); return found; });
                if (HostStalls.On)
                {
                    long resumed = System.Diagnostics.Stopwatch.GetTimestamp(); HostStalls.Count("request 1 window thread before wait", Span(requestedAt, awaiting));
                    if (pooled != 0) { HostStalls.Count("request 2 thread pool queue", Span(awaiting, pooled)); HostStalls.Count("request 3 file lookup", Span(pooled, ensured)); HostStalls.Count("request 4 back to window thread", Span(ensured, resumed)); }
                    else HostStalls.Count("request 2-4 local bitmap", Span(awaiting, resumed));
                    requestResumed = resumed;
                }
                if (closing) return;
            }
            var type = Path.GetExtension(file) switch { ".html" => "text/html; charset=utf-8", ".js" or ".mjs" => "text/javascript; charset=utf-8", ".css" => "text/css; charset=utf-8", ".png" => "image/png", ".json" or ".gz" => "application/json", _ => "application/octet-stream" };
            // Stream local binary inputs directly; avoid base64 copies over WebMessage.
            var stream = new ResponseStream(file, s => responses.TryRemove(s, out _)); responses[stream] = 0;
            var headers = $"Content-Type: {type}\r\nContent-Length: {stream.Length}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n";
            // frame-src: the 3D frame may be served from its own host (docs/threading-plan.md); without this
            // entry default-src blocks the cross-host iframe with a Chromium error page.
            headers += "Content-Security-Policy: default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'" + (DirectFiles ? " https://" + AssetFilesHost + " https://" + SceneFilesHost : "") + "; frame-src 'self' " + FrameSources + ";\r\n";
            e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(stream, 200, "OK", headers);
            if (requestResumed != 0) HostStalls.Count("request 5 open file and answer", (System.Diagnostics.Stopwatch.GetTimestamp() - requestResumed) * 1000.0 / System.Diagnostics.Stopwatch.Frequency);
            HostStalls.Count("request total", (System.Diagnostics.Stopwatch.GetTimestamp() - requestedAt) * 1000.0 / System.Diagnostics.Stopwatch.Frequency);
            HostStalls.Note("resource", (System.Diagnostics.Stopwatch.GetTimestamp() - requestedAt) * 1000.0 / System.Diagnostics.Stopwatch.Frequency, relative + " " + stream.Length);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or InvalidOperationException or OperationCanceledException)
        { if (!closing) e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes("Local file unavailable: " + ex.Message)), 404, "Not Found", "Content-Type: text/plain\r\n"); }
    }
    private void WriteSmoke(object result)
    {
        if (smokeReport == null) return;
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(smokeReport))!);
        File.WriteAllText(smokeReport, JsonSerializer.Serialize(result, new JsonSerializerOptions(Json) { WriteIndented = true }));
    }
}

// WebView2 consumes responses asynchronously and does not own managed streams.
// Release the file at EOF; canceled requests are released on navigation/close.
// SetProcessInformation(ProcessPowerThrottling): execution speed and timer resolution never throttled for the process.
internal static class FullSpeed
{
    [StructLayout(LayoutKind.Sequential)] private struct PowerThrottling { public uint Version, ControlMask, StateMask; }
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetProcessInformation(IntPtr process, int information, ref PowerThrottling value, uint size);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    public static bool Apply(int processId)
    {
        var handle = OpenProcess(0x0200, false, processId); if (handle == IntPtr.Zero) return false;
        try
        {
            // Windows 10 knows execution speed (1) only and refuses the timer bit (4).
            var both = new PowerThrottling { Version = 1, ControlMask = 1 | 4, StateMask = 0 }; if (SetProcessInformation(handle, 4, ref both, 12)) return true;
            var speed = new PowerThrottling { Version = 1, ControlMask = 1, StateMask = 0 }; return SetProcessInformation(handle, 4, ref speed, 12);
        }
        finally { CloseHandle(handle); }
    }
}
internal sealed class ResponseStream : Stream
{
    private readonly Stream source;
    private readonly Action<ResponseStream> finished;
    private readonly long length;
    private long position;
    private int disposed;
    public ResponseStream(string file, Action<ResponseStream> finished)
    {
        var input = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (file.EndsWith(".gz", StringComparison.OrdinalIgnoreCase))
        {
            // Intercepted WebView2 responses do not automatically decode gzip.
            // Stream the expanded JSON; keep only compressed geometry on disk.
            input.Seek(-4, SeekOrigin.End); var trailer = new byte[4]; input.ReadExactly(trailer); length = BitConverter.ToUInt32(trailer); input.Position = 0;
            source = new GZipStream(input, CompressionMode.Decompress);
        }
        else { source = input; length = input.Length; }
        this.finished = finished;
    }
    public override bool CanRead => disposed == 0;
    public override bool CanSeek => disposed == 0 && source.CanSeek;
    public override bool CanWrite => false;
    public override long Length => length;
    public override long Position { get => position; set { source.Position = value; position = value; } }
    public override int Read(byte[] buffer, int offset, int count)
    {
        if (disposed != 0) return 0;
        long from = HostStalls.On ? System.Diagnostics.Stopwatch.GetTimestamp() : 0;
        var read = source.Read(buffer, offset, count); position += read;
        if (from != 0) HostStalls.Count((System.Windows.Threading.Dispatcher.FromThread(Thread.CurrentThread) != null ? "file read on window thread " : "file read ") + count, (System.Diagnostics.Stopwatch.GetTimestamp() - from) * 1000.0 / System.Diagnostics.Stopwatch.Frequency);
        if (read == 0 && count > 0) Dispose(); return read;
    }
    public override long Seek(long offset, SeekOrigin origin) { position = source.Seek(offset, origin); return position; }
    public override void Flush() { }
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    protected override void Dispose(bool disposing)
    { if (Interlocked.Exchange(ref disposed, 1) == 0) { if (disposing) source.Dispose(); finished(this); } base.Dispose(disposing); }
}

