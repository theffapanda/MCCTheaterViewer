using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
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
        app.DispatcherUnhandledException += (_, e) => { MessageBox.Show(e.Exception.Message, "MCC Theater Viewer Beta"); e.Handled = true; };
        app.Run(new ViewerWindow(args));
    }
}

internal sealed class Preferences
{
    public const int DefaultSceneCacheMiB = 8192;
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
        if (SceneCachePolicyVersion >= 1) return;
        // Old builds serialized their 2 GiB default, so a new property initializer
        // alone cannot give existing profiles room for more than one large map.
        if (SceneCacheMiB == 2048) SceneCacheMiB = DefaultSceneCacheMiB;
        SceneCachePolicyVersion = 1;
    }
}

internal sealed record FilmEntry(string Id, string Name, string Map, long Bytes, string Modified, bool CanDecode, string? Reason,
    bool HasGeometry, string FilmUrl, string MapUrl, string MapMetadataUrl, string? GeometryUrl, string CacheKey);
internal sealed record FilmSource(FilmEntry Entry, string FilmPath, string MapPath);

internal sealed class ViewerWindow : Window
{
    private const string Origin = "https://mcc-theater.local";
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true };
    private readonly WebView2 browser = new();
    private readonly TextBlock status = new() { Text = "Preparing the viewer…", Foreground = Brushes.LightGray, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12, 0, 6, 0) };
    private readonly Button openButton;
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
    private bool ready, closing;
    private string? smokeReport;

    public ViewerWindow(string[] arguments)
    {
        args = arguments;
        dataRoot = Path.GetFullPath(Argument("--data-dir") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MCCTheaterViewer", "Beta"));
        startupDiagnostics = Argument("--startup-diagnostics");
        smokeReport = Argument("--smoke-report") ?? Argument("--map-smoke-report") ?? Argument("--local-scene-smoke-report") ?? Argument("--startup-smoke-report");
        RecordStartupEvent("window-created");
        Title = "MCC Theater Viewer · Beta"; Width = 1440; Height = 960; MinWidth = 920; MinHeight = 650;
        WindowStartupLocation = WindowStartupLocation.CenterScreen; Background = new SolidColorBrush(Color.FromRgb(12, 17, 24));
        LoadPreferences();
        preferences.UpgradeSceneCachePolicy();
        if (preferences.WindowPlacement is { IsValid: true } placement)
        {
            WindowStartupLocation = WindowStartupLocation.Manual;
            SourceInitialized += (_, _) => placement.Restore(this);
        }
        var layout = new DockPanel();
        var toolbar = new DockPanel { Background = new SolidColorBrush(Color.FromRgb(17, 25, 35)), LastChildFill = true, Margin = new Thickness(0, 0, 0, 1) };
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(10, 7, 0, 7) };
        openButton = MakeButton("Open recording…", async () => { var film = PickFilm(); if (film != null) await OpenFilm(film); });
        buttons.Children.Add(openButton);
        buttons.Children.Add(MakeButton("Library", () => { Navigate("home.html"); return Task.CompletedTask; }));
        buttons.Children.Add(MakeButton("Maps", () => { Navigate("maps.html"); return Task.CompletedTask; }));
        buttons.Children.Add(MakeButton("Movie folder…", () => { PickFolder(false); Navigate("home.html"); return Task.CompletedTask; }));
        buttons.Children.Add(MakeButton("Map folder…", () => { PickFolder(true); Navigate("home.html"); return Task.CompletedTask; }));
        buttons.Children.Add(MakeButton("Clear replay cache", async () => {
            if (ready) await browser.CoreWebView2.ExecuteScriptAsync("window.MCCDesktop?.clearCache().then(()=>window.MCCDesktop.native('status',{text:'Replay cache cleared. Source recordings were kept.'})).catch(e=>window.MCCDesktop.native('status',{text:'Unable to clear cache: '+e.message}))");
        }));
        buttons.Children.Add(MakeButton("Clear unused assets", async () => {
            var scene = await localScenes.ClearUnused();
            var bundled = await Task.Run(() => assetStore.TrimUnused(true));
            var bitmaps = await localBitmaps.ClearUnused();
            using var a = JsonDocument.Parse(JsonSerializer.Serialize(scene));
            using var b = JsonDocument.Parse(JsonSerializer.Serialize(bundled));
            using var c = JsonDocument.Parse(JsonSerializer.Serialize(bitmaps));
            var removed = a.RootElement.GetProperty("removedBytes").GetDouble()+b.RootElement.GetProperty("removedBytes").GetDouble()+c.RootElement.GetProperty("removedBytes").GetDouble();
            var remaining = a.RootElement.GetProperty("remainingBytes").GetDouble()+b.RootElement.GetProperty("remainingBytes").GetDouble()+c.RootElement.GetProperty("remainingBytes").GetDouble();
            status.Text = $"Cleared {removed/1048576:F0} MiB; generated scenes/assets use {remaining/1048576:F0} MiB. Open assets were kept.";
        }));
        DockPanel.SetDock(buttons, Dock.Left); toolbar.Children.Add(buttons); toolbar.Children.Add(status);
        DockPanel.SetDock(toolbar, Dock.Top); layout.Children.Add(toolbar); layout.Children.Add(browser); Content = layout;
        Loaded += async (_, _) => await Initialize();
        Closing += (_, _) => SaveWindowPlacement();
        Closed += (_, _) => { closing = true; nativePhysics.Dispose(); localScenes?.Dispose(); localBitmaps?.Dispose(); browser.Dispose(); assetStore?.Dispose(); foreach (var stream in responses.Keys) stream.Dispose(); };
        AllowDrop = true;
        Drop += async (_, e) => {
            try {
                if (e.Data.GetData(DataFormats.FileDrop) is not string[] files) return;
                if (files.FirstOrDefault(f => f.EndsWith(".mov", StringComparison.OrdinalIgnoreCase)) is string film) await OpenFilm(film);
                else if (files.FirstOrDefault(f => f.EndsWith(".map", StringComparison.OrdinalIgnoreCase)) is string map) OpenMap(map);
            } catch (Exception error) { ShowError(error.Message); }
        };
    }

    private string? Argument(string name) { var index = Array.IndexOf(args, name); return index >= 0 && index + 1 < args.Length ? args[index + 1] : null; }
    private Button MakeButton(string text, Func<Task> action)
    {
        var button = new Button { Content = text, Padding = new Thickness(12, 7, 12, 7), Margin = new Thickness(0, 0, 7, 0), Background = new SolidColorBrush(Color.FromRgb(33, 48, 61)), Foreground = Brushes.White, BorderBrush = Brushes.SlateGray };
        button.Click += async (_, _) => { try { if (ready) await action(); } catch (Exception e) { ShowError(e.Message); } }; return button;
    }
    private void ShowError(string message) { status.Text = message; if (smokeReport == null) MessageBox.Show(this, message, "MCC Theater Viewer Beta", MessageBoxButton.OK, MessageBoxImage.Information); }
    private async Task Initialize()
    {
        try
        {
            Directory.CreateDirectory(dataRoot);
            preferences.Recent ??= new();
            if (!Directory.Exists(preferences.Movies) && Directory.Exists(Preferences.DefaultMovies)) preferences.Movies = Preferences.DefaultMovies;
            if (!Directory.Exists(preferences.Maps)) preferences.Maps = FindMaps() ?? "";
            preferences.SceneCacheMiB = Math.Max(0, Math.Min(16384, preferences.SceneCacheMiB));
            preferences.AssetCacheMiB = Math.Max(0, Math.Min(16384, preferences.AssetCacheMiB));
            assetStore = await Task.Run(() => new EmbeddedAssets(dataRoot, cacheBudget: preferences.AssetCacheMiB * 1024L * 1024L));
            assets = assetStore.Root;
            decoderReferencesIdentity = assetStore.ContentIdentityGroup("references/installed-weapons/coverage.json", "references/vehicle-weapon-routes/", "references/vehicle-placements/");
            await Task.Run(() => assetStore.Ensure("geometry-manifest.json"));
            sharedRuntime = new SharedRuntime(dataRoot, assets, () => assetStore.EnsureGroup("extractor/"));
            await Task.Run(() => assetStore.Ensure("local-bitmaps/index.json"));
            localBitmaps = new LocalBitmaps(dataRoot, assets, () => assetStore.EnsureGroup("extractor/"), sharedRuntime);
            localScenes = new LocalScenes(dataRoot, assets, () => assetStore.EnsureGroup("extractor/"), sharedRuntime, preferences.SceneCacheMiB * 1024L * 1024L,
                startupDiagnostics == null ? null : RecordStartupEvent, prototypeDds: true);
            using (var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(assets, "geometry-manifest.json"))))
                foreach (var map in manifest.RootElement.GetProperty("maps").EnumerateArray()) geometries[map.GetProperty("name").GetString()!] = map.GetProperty("path").GetString()!;
            SavePreferences();
            RecordStartupEvent("webview-environment-start");
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataRoot, "WebView2"));
            RecordStartupEvent("webview-environment-ready");
            environment.BrowserProcessExited += (_, e) => RecordStartupEvent("webview-browser-exited", new { kind = e.BrowserProcessExitKind.ToString(), processId = e.BrowserProcessId });
            RecordStartupEvent("webview-control-start");
            await browser.EnsureCoreWebView2Async(environment);
            RecordStartupEvent("webview-control-ready");
            var core = browser.CoreWebView2;
            core.ProcessFailed += (_, e) => RecordStartupEvent("webview-process-failed", new { kind = e.ProcessFailedKind.ToString(), reason = e.Reason.ToString(), exitCode = e.ExitCode, description = e.ProcessDescription });
            // Accepted v10 configuration. The historical property name is a runtime ABI.
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.HaloPrototype=Object.freeze({mode:'all',navpoints:true,geometry:true,geometryMerge:true,dds:true,readiness:true,submissionMode:'map',mapGrouping:true,portalCulling:true,worldSubmission:false,pipelineMode:'combined',pipelineReadiness:true,pipelineQueries:true,pipelineBackground:true});");
            RecordStartupEvent("webview-injection-ready");
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = smokeReport != null;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += ResourceRequested;
            core.WebMessageReceived += MessageReceived;
            bool maintenanceStarted = false;
            core.NavigationCompleted += (_, _) => { if (!maintenanceStarted) { maintenanceStarted = true; assetStore.QueueMaintenance(); } };
            core.NavigationStarting += (_, e) => { if (!IsLocal(e.Uri)) e.Cancel = true; else foreach (var stream in responses.Keys) stream.Dispose(); };
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            ready = true; status.Text = "Beta · Local playback · Choose a Halo 3 .mov recording";
            if (Argument("--startup-smoke-report") != null) { Navigate("home.html"); await RunStartupSmoke(); return; }
            if (Argument("--local-scene-smoke-report") != null) { await RunLocalSceneSmoke(); return; }
            if (Argument("--map-smoke-report") != null) { await RunMapSmoke(); return; }
            if (smokeReport != null) { await RunSmoke(); return; }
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
    private static bool IsLocal(string address) => Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme == "https" && uri.Host == "mcc-theater.local" && uri.IsDefaultPort;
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
        return dialog.ShowDialog(this) == true ? dialog.FileName : null;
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
        var mapFile = Path.Combine(preferences.Maps, map + ".map");
        if (!File.Exists(mapFile) && File.Exists(Path.Combine(preferences.Maps, "REMOVED_" + map + ".map"))) mapFile = Path.Combine(preferences.Maps, "REMOVED_" + map + ".map");
        var mapInfo = new FileInfo(mapFile);
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(file.ToLowerInvariant())))[..20].ToLowerInvariant();
        var geometryIdentity = geometries.TryGetValue(map, out var geometryAsset) ? assetStore.ContentIdentity(geometryAsset) : "no-geometry";
        var key = string.Join('|', "replay-inputs-v1", assetStore.ContentIdentity("decoder-worker.js"), decoderReferencesIdentity, geometryIdentity, file, info.Length, info.LastWriteTimeUtc.Ticks, mapFile, mapInfo.Exists ? mapInfo.Length : 0, mapInfo.Exists ? mapInfo.LastWriteTimeUtc.Ticks : 0);
        key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();
        var reason = !mapInfo.Exists ? $"Matching map is missing: {map}.map. Choose your MCC halo3/maps folder." : !geometries.ContainsKey(map) ? "This map is not included in the embedded multiplayer maps." : null;
        var entry = new FilmEntry(id, info.Name, map, info.Length, info.LastWriteTimeUtc.ToString("O"), reason == null, reason,
            geometries.ContainsKey(map), $"{Origin}/input/{id}/film.mov", $"{Origin}/input/{id}/map.map", $"{Origin}/input/{id}/map-metadata.json", geometries.ContainsKey(map) ? Origin + "/" + geometries[map] : null, key);
        sources[id] = new(entry, file, mapFile); return entry;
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
        status.Text = $"Opening {film.Name} · {film.Map}"; Navigate("index.html?film=" + film.Id); await Task.CompletedTask;
    }
    private void OpenMap(string fileOrName)
    {
        var name = Path.GetFileNameWithoutExtension(fileOrName);
        if (name.StartsWith("REMOVED_", StringComparison.OrdinalIgnoreCase)) name = name.Substring(8);
        if (!geometries.ContainsKey(name)) throw new IOException("This map is not included. Use Maps to choose a bundled multiplayer map.");
        Navigate("maps.html?map=" + Uri.EscapeDataString(name.ToLowerInvariant()));
    }
    private async void MessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsLocal(e.Source)) return;
        string? id = null;
        try
        {
            using var message = JsonDocument.Parse(e.WebMessageAsJson); var root = message.RootElement;
            id = root.GetProperty("id").GetString(); var action = root.GetProperty("action").GetString(); object? data;
            switch (action)
            {
                case "catalog": data = Catalog(); break;
                case "native-world-open":
                    if (!sources.TryGetValue(root.GetProperty("filmId").GetString() ?? "", out var nativeSource)) throw new IOException("Open a local replay first.");
                    await Task.Run(() => { assetStore.EnsureGroup("native-physics/"); assetStore.EnsureGroup("native-world-assets/" + Path.GetFileNameWithoutExtension(nativeSource.MapPath) + "/"); });
                    var physicsHost = await sharedRuntime.Ensure(text => Dispatcher.Invoke(() => status.Text = text), CancellationToken.None);
                    data = await nativePhysics.Open(assets, nativeSource.MapPath, root.GetProperty("tickRate").GetInt32(), root.GetProperty("mapSha256").GetString() ?? "",root.TryGetProperty("collisionPolicy",out var nativePolicy)?nativePolicy.GetString()??"default":"default",physicsHost); break;
                case "native-world-execute": data = await nativePhysics.Execute(root.GetProperty("session").GetString() ?? "", root.GetProperty("operations")); break;
                case "native-world-close": data = await nativePhysics.Close(root.GetProperty("session").GetString() ?? ""); break;
                case "maps": data = geometries.OrderBy(m => m.Key).Select(m => new { name = m.Key, url = Origin + "/" + m.Value }).ToArray(); break;
                case "scene-settings": data = new { enabled = preferences.LocalVisuals }; break;
                case "scene-state": data = localScenes.Status(SceneName(root)); break;
                case "scene-disable": preferences.LocalVisuals = false; SavePreferences(); localScenes.Cancel(); data = null; break;
                case "scene-prepare":
                    var sceneName = SceneName(root);
                    preferences.LocalVisuals = true; SavePreferences();
                    var sceneMap = Path.Combine(preferences.Maps, sceneName + ".map");
                    if (!File.Exists(sceneMap)) sceneMap = Path.Combine(preferences.Maps, "REMOVED_" + sceneName + ".map");
                    localScenes.Start(sceneName, sceneMap); data = localScenes.Status(sceneName); break;
                case "pick-film": var file = PickFilm(); if (file != null) await OpenFilm(file); data = null; break;
                case "pick-maps": PickFolder(true); data = Catalog(); break;
                case "status": status.Text = root.GetProperty("text").GetString(); data = null; break;
                default: throw new InvalidOperationException("Unsupported desktop request.");
            }
            if (!closing) browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, ok = true, data }, Json));
        }
        catch (Exception ex) { if (!closing) browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, ok = false, error = ex.Message }, Json)); }
    }
    private string SceneName(JsonElement message)
    {
        var name = message.GetProperty("map").GetString() ?? "";
        if (!Regex.IsMatch(name, "^[a-z0-9_]+$") || !geometries.ContainsKey(name)) throw new IOException("Unknown multiplayer map.");
        return name;
    }
    private async void ResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        using var deferral = e.GetDeferral();
        try
        {
            if (!IsLocal(e.Request.Uri) || e.Request.Method != "GET") { e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(null, 403, "Forbidden", ""); return; }
            var relative = Uri.UnescapeDataString(new Uri(e.Request.Uri).AbsolutePath).TrimStart('/');
            if (relative.Length == 0) relative = "home.html";
            string file; var parts = relative.Split('/');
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
            if (parts.Length == 3 && parts[0] == "local-scene") file = localScenes.Resolve(parts[1], parts[2]);
            else if (parts.Length == 3 && parts[0] == "input" && sources.TryGetValue(parts[1], out var source))
                file = parts[2] switch { "film.mov" => source.FilmPath, "map.map" => source.MapPath, _ => throw new FileNotFoundException() };
            else
            {
                file = localBitmaps.Contains(relative) ? await localBitmaps.Ensure(relative, preferences.Maps) : await Task.Run(() => assetStore.Ensure(relative));
                if (closing) return;
            }
            var type = Path.GetExtension(file) switch { ".html" => "text/html; charset=utf-8", ".js" or ".mjs" => "text/javascript; charset=utf-8", ".css" => "text/css; charset=utf-8", ".png" => "image/png", ".json" or ".gz" => "application/json", _ => "application/octet-stream" };
            // Stream local binary inputs directly; avoid base64 copies over WebMessage.
            var stream = new ResponseStream(file, s => responses.TryRemove(s, out _)); responses[stream] = 0;
            var headers = $"Content-Type: {type}\r\nContent-Length: {stream.Length}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n";
            headers += "Content-Security-Policy: default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self';\r\n";
            e.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(stream, 200, "OK", headers);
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
    private async Task RunStartupSmoke()
    {
        var timer = Stopwatch.StartNew();
        JsonElement result = default;
        while (timer.Elapsed < TimeSpan.FromSeconds(30))
        {
            await Task.Delay(100);
            var response = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify({ready:location.pathname==='/home.html'&&document.readyState==='complete'&&!!window.MCCDesktop&&!!document.getElementById('films')&&/recordings found|Choose your MCC|Choose a/.test(document.getElementById('status')?.textContent||''),status:document.getElementById('status')?.textContent,heading:document.querySelector('h1')?.textContent,bodyBackground:getComputedStyle(document.body).backgroundColor,films:document.querySelectorAll('#films button').length})");
            var json = JsonSerializer.Deserialize<string>(response);
            if (json == null) continue;
            result = JsonSerializer.Deserialize<JsonElement>(json);
            if (result.GetProperty("ready").GetBoolean()) break;
        }
        if (result.ValueKind == JsonValueKind.Undefined || !result.GetProperty("ready").GetBoolean()) throw new TimeoutException("Recording library did not become ready during normal startup.");
        using (var picture = File.Create(Path.ChangeExtension(smokeReport!, ".png"))) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, picture);
        WriteSmoke(new { ok = true, seconds = timer.Elapsed.TotalSeconds, library = result, executable = Environment.ProcessPath, dataRoot });
        if (!args.Contains("--startup-smoke-keep-open")) Close();
    }
    private async Task RunSmoke()
    {
        var film = Argument("--film") ?? throw new ArgumentException("--smoke-report requires --film.");
        await OpenFilm(film);
        var timer = Stopwatch.StartNew();
        string snapshot = "null";
        while (timer.Elapsed < TimeSpan.FromMinutes(3))
        {
            await Task.Delay(300);
            snapshot = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify({ready:document.getElementById('loading')?.classList.contains('hidden')===true,error:document.getElementById('loading')?.firstElementChild?.textContent==='Unable to open replay'?document.getElementById('loading').innerText:null,players:window.HALO_REPLAY?.players?.length,positions:window.HALO_REPLAY?.counts?.explicitPositions,geometry:window.HALO_MAP?.hasGeometry,view:document.getElementById('view3d')?.getAttribute('aria-pressed'),firstPerson:document.getElementById('animatedBeta')?.getAttribute('aria-pressed')})");
            var inner = JsonSerializer.Deserialize<string>(snapshot);
            if (inner == null) continue;
            using var doc = JsonDocument.Parse(inner);
            if (doc.RootElement.TryGetProperty("error", out var error) && error.ValueKind == JsonValueKind.String) throw new Exception(error.GetString());
            if (doc.RootElement.GetProperty("ready").GetBoolean()) break;
        }
        if (timer.Elapsed >= TimeSpan.FromMinutes(3)) throw new TimeoutException("Desktop replay did not become ready.");
        var start = JsonSerializer.Deserialize<string>(snapshot);
        // The native-world smoke option traverses the real WebView host bridge
        // after ordinary decoding. It does not certify character animation.
        object? nativeWorldSmoke = null;
        if (args.Contains("--check-native-world")) {
            await browser.CoreWebView2.ExecuteScriptAsync("window.__nativeWorldSmoke={pending:true};(async()=>{if(HALO_REPLAY.nativeFilmInputs?.physicsInputVersion!==1)throw Error('Physics inputs missing');const inputs=HALO_REPLAY.nativeFilmInputs.records.filter(r=>r.kind==='unit-physics-input').length;if(!inputs)throw Error('No native world inputs');const opened=await MCCDesktop.native('native-world-open',{filmId:new URLSearchParams(location.search).get('film'),tickRate:HALO_REPLAY.rate.value,mapSha256:HALO_REPLAY.map.sha256});const response=await MCCDesktop.native('native-world-execute',{session:opened.session,operations:[{id:1,op:'step',tick:0,velocityChanges:[]}]});window.__nativeWorldSmoke={ok:response.results[0].ok&&response.results[0].result.tick===0,physicsInputs:inputs,ordinaryReplayNativeJumpVerified:false};})().catch(e=>window.__nativeWorldSmoke={ok:false,error:e.message})");
            var nativeTimer=Stopwatch.StartNew();
            while(nativeTimer.Elapsed<TimeSpan.FromSeconds(45)) {
                await Task.Delay(200);
                var nativeJson=await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify(window.__nativeWorldSmoke)");
                var value=JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(nativeJson)!);
                if(value.TryGetProperty("pending",out _))continue;
                if(!value.GetProperty("ok").GetBoolean())throw new Exception("Native world bridge check failed: "+nativeJson);
                nativeWorldSmoke=value;break;
            }
            if(nativeWorldSmoke==null)throw new TimeoutException("Native world bridge check timed out.");
        }
        var combatOpening = new List<JsonElement>();
        // Scoreboard is now closed by default; open it explicitly for this check.
        await browser.CoreWebView2.ExecuteScriptAsync("if(document.getElementById('objectiveHud').hidden)document.getElementById('viewScoreboard').click()");
        foreach (var seconds in new[] { 10, 20, 30, 10, 30 })
        {
            await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('timeline').value=window.HALO_REPLAY.firstClock+" + (seconds * 60) + ";document.getElementById('timeline').dispatchEvent(new Event('input',{bubbles:true}))");
            await Task.Delay(200);
            var combatJson = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify((()=>{const s=HaloScoreboard.sample(HALO_REPLAY,Number(document.getElementById('timeline').value));const rows=[...document.querySelectorAll('#objectiveRoster tr')].map(r=>[...r.children].map(c=>c.textContent));const expected=s.players.map(p=>[p.gamertag,...[p.score,p.kills,p.deaths].map(v=>v===null?'—':String(v)),HaloScoreboard.formatRatio(p.kills,p.deaths),...[p.damageDone,p.damageTaken].map(v=>v===null?'—':'≈'+v.toFixed(1)),HaloScoreboard.formatRatio(p.damageDone,p.damageTaken)]);return {clock:Number(document.getElementById('timeline').value),mode:s.mode,rows,visible:!document.getElementById('objectiveHud').hidden,matched:JSON.stringify(rows)===JSON.stringify(expected),available:s.available}})())");
            var combatResult = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(combatJson)!);
            if (!combatResult.GetProperty("matched").GetBoolean() || !combatResult.GetProperty("visible").GetBoolean() || !combatResult.GetProperty("available").GetBoolean()) throw new Exception("Native scoreboard did not match decoded cursor state.");
            combatOpening.Add(combatResult);
        }
        await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('viewHeatmap').click()"); await Task.Delay(600);
        var heat3d = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify({on:document.getElementById('viewHeatmap').getAttribute('aria-pressed'),view:document.getElementById('view3d').getAttribute('aria-pressed'),summary:document.getElementById('heatCoverage').textContent,error:document.getElementById('loading').classList.contains('hidden')?null:document.getElementById('loading').innerText})");
        var picture = Path.ChangeExtension(smokeReport, ".png"); using (var stream = File.Create(picture!)) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
        await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('view2d').click()"); await Task.Delay(350);
        var heat2d = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify({on:document.getElementById('viewHeatmap').getAttribute('aria-pressed'),view:document.getElementById('view2d').getAttribute('aria-pressed'),summary:document.getElementById('heatCoverage').textContent})");
        await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('timeline').value=Math.min(window.HALO_REPLAY.lastClock,4200);document.getElementById('timeline').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('heatWindow').value='60';document.getElementById('heatWindow').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('heatScope').value='0';document.getElementById('heatScope').dispatchEvent(new Event('input',{bubbles:true}))"); await Task.Delay(350);
        var filtered = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify({summary:document.getElementById('heatSummary').textContent,coverage:document.getElementById('heatCoverage').textContent,before:Number(document.getElementById('timeline').value)})");
        await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('play').click()"); await Task.Delay(450);
        var played = await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('play').click();Number(document.getElementById('timeline').value)");
        await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('viewHeatmap').click();document.getElementById('view3d').click()"); await Task.Delay(250);
        var off = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify({on:document.getElementById('viewHeatmap').getAttribute('aria-pressed'),view:document.getElementById('view3d').getAttribute('aria-pressed')})");
        var a = JsonSerializer.Deserialize<JsonElement>(start!); var b = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(heat3d)!);
        var c = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(heat2d)!); var d = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(off)!);
        var f = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(filtered)!);
        var advanced = double.Parse(played, System.Globalization.CultureInfo.InvariantCulture) > f.GetProperty("before").GetDouble();
        var ok = a.GetProperty("view").GetString() == "true" && a.GetProperty("players").GetInt32() > 0 && b.GetProperty("on").GetString() == "true" && b.GetProperty("view").GetString() == "true" && b.GetProperty("error").ValueKind == JsonValueKind.Null && c.GetProperty("on").GetString() == "true" && c.GetProperty("view").GetString() == "true" && d.GetProperty("on").GetString() == "false" && d.GetProperty("view").GetString() == "true" && advanced && f.GetProperty("summary").GetString()!.Contains("Red team");
        var followCamera = JsonSerializer.Deserialize<JsonElement>("null");
        var followScript = Argument("--follow-smoke-script");
        if (followScript != null)
        {
            await browser.CoreWebView2.ExecuteScriptAsync("if(!document.getElementById('objectiveHud').hidden)document.getElementById('viewScoreboard').click()");
            await browser.CoreWebView2.ExecuteScriptAsync(File.ReadAllText(Path.GetFullPath(followScript)));
            var followTimer = Stopwatch.StartNew();
            var preparationTimer = Stopwatch.StartNew();
            while (followTimer.Elapsed < TimeSpan.FromSeconds(60))
            {
                await Task.Delay(250);
                // Cold native extraction is a separate phase from playback.
                // The readiness script reports this phase explicitly; its own
                // 5-minute deadline and the host cap both remain bounded.
                var preparing = await browser.CoreWebView2.ExecuteScriptAsync("window.__mccScenePreparationEvidence?.phase === 'preparing'") == "true";
                if (preparing)
                {
                    if (preparationTimer.Elapsed >= TimeSpan.FromMinutes(5)) throw new TimeoutException("MCC scene preparation did not finish within five minutes.");
                    followTimer.Restart();
                }
                var result = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify(window.__mccFollowCheck || null)");
                var inner = JsonSerializer.Deserialize<string>(result);
                if (inner == null || inner == "null") continue;
                followCamera = JsonSerializer.Deserialize<JsonElement>(inner);
                break;
            }
            if (followCamera.ValueKind == JsonValueKind.Null) throw new TimeoutException("Follow Camera smoke did not finish.");
            ok = ok && followCamera.GetProperty("passed").GetBoolean();
            var followPicture = Path.ChangeExtension(smokeReport, ".follow.png");
            using (var stream = File.Create(followPicture!)) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
        }
        WriteSmoke(new { ok, seconds = timer.Elapsed.TotalSeconds, nativeWorldSmoke, combatOpening, startup = a, heat3d = b, heat2d = c, heatOff = d, filter = f, playbackAdvanced = advanced, followCamera, screenshot = picture, executable = Environment.ProcessPath, dataRoot });
        Close();
    }
    private async Task RunMapSmoke()
    {
        var results = new List<JsonElement>();
        foreach (var name in geometries.Keys.OrderBy(n => n))
        {
            OpenMap(name); var timer = Stopwatch.StartNew();
            while (true)
            {
                await Task.Delay(150);
                var response = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify({name:window.HaloMapPreview?.name,error:document.getElementById('message-title')?.textContent==='Unable to display this map'?document.getElementById('message-detail').textContent:null})");
                var text = JsonSerializer.Deserialize<string>(response);
                if (text != null)
                {
                    using var state = JsonDocument.Parse(text);
                    if (state.RootElement.TryGetProperty("error", out var error) && error.ValueKind == JsonValueKind.String) throw new IOException(name + ": " + error.GetString());
                    if (state.RootElement.TryGetProperty("name", out var current) && current.GetString() == name) break;
                }
                if (timer.Elapsed > TimeSpan.FromSeconds(60)) throw new TimeoutException("Map did not render: " + name);
            }
            var script = "JSON.stringify((()=>{const v=HaloMapPreview,c=document.getElementById('map-canvas'),gl=c.getContext('webgl2');const samples=[];for(const mode of ['3d','2d']){v.camera.mode=mode;v.draw();const p=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,p);let colored=0;for(let i=0;i<p.length;i+=4)if(Math.abs(p[i]-11)+Math.abs(p[i+1]-17)+Math.abs(p[i+2]-24)>12)colored++;samples.push({mode,colored,error:gl.getError()});}v.camera.mode='3d';v.draw();return {name:v.name,triangles:v.triangles,samples,passed:samples.every(s=>s.colored>100&&s.error===0)}})())";
            var sampled = await browser.CoreWebView2.ExecuteScriptAsync(script);
            var result = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(sampled)!);
            if (!result.GetProperty("passed").GetBoolean()) throw new IOException("Empty or invalid map rendering: " + name);
            results.Add(result);
            if (name == "construct" || name == "s3d_edge" || name == "s3d_waterfall" || name == "sandbox")
            {
                var picture = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(smokeReport!))!, "maps-" + name + ".png");
                Directory.CreateDirectory(Path.GetDirectoryName(picture)!);
                using var stream = File.Create(picture); await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
            }
        }
        WriteSmoke(new { ok = results.Count == 27, maps = results, executable = Environment.ProcessPath }); Close();
    }
    private async Task RunLocalSceneSmoke()
    {
        var results = new List<JsonElement>();
        foreach (var name in (Argument("--local-scene-smoke-maps") ?? "construct,guardian,construct").Split(','))
        {
            preferences.LocalVisuals = false; OpenMap(name); var timer = Stopwatch.StartNew();
            while (timer.Elapsed < TimeSpan.FromSeconds(60))
            {
                await Task.Delay(200);
                if (await browser.CoreWebView2.ExecuteScriptAsync("window.HaloMapPreview?.name === '" + name + "' && !!document.getElementById('local-visuals')") == "true") break;
            }
            var sample = "JSON.stringify((()=>{HaloMapPreview.draw();const c=document.getElementById('map-canvas'),g=c.getContext('webgl2'),p=new Uint8Array(c.width*c.height*4);g.readPixels(0,0,c.width,c.height,g.RGBA,g.UNSIGNED_BYTE,p);let sum=0;for(let i=0;i<p.length;i+=4)sum=(sum+p[i]*3+p[i+1]*5+p[i+2]*7)>>>0;return {sum,error:g.getError(),enhanced:HaloMapPreview.enhanced}})())";
            var before = await browser.CoreWebView2.ExecuteScriptAsync(sample);
            await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('local-visuals').click()");
            timer.Restart(); bool loaded = false;
            while (timer.Elapsed < TimeSpan.FromMinutes(5))
            {
                await Task.Delay(300);
                if (await browser.CoreWebView2.ExecuteScriptAsync("window.HaloMapPreview?.enhanced === true") == "true") { loaded = true; break; }
                var statusText = JsonSerializer.Deserialize<string>(await browser.CoreWebView2.ExecuteScriptAsync("document.getElementById('local-visuals-status').textContent"));
                if (statusText != null && (statusText.Contains("could not") || statusText.Contains("retained"))) throw new IOException(statusText);
            }
            if (!loaded) throw new TimeoutException("Local scene did not become ready: " + name);
            // Hold gain at one while comparing lighting modes; temporal adaptation is tested separately.
            await browser.CoreWebView2.ExecuteScriptAsync("HaloMapPreview.setAutoExposure(false)");
            var after = await browser.CoreWebView2.ExecuteScriptAsync(sample);
            var a = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(before)!);
            var b = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(after)!);
            if (a.GetProperty("sum").GetDouble() == b.GetProperty("sum").GetDouble() || b.GetProperty("error").GetInt32() != 0) throw new IOException("Local visuals did not change rendered pixels cleanly.");
            await browser.CoreWebView2.ExecuteScriptAsync("HaloMapPreview.setBakedLighting(false)");
            var unlitJson = await browser.CoreWebView2.ExecuteScriptAsync(sample);
            var unlit = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(unlitJson)!);
            if (unlit.GetProperty("sum").GetDouble() == b.GetProperty("sum").GetDouble() || unlit.GetProperty("error").GetInt32() != 0) throw new IOException("Baked lighting did not change rendered pixels.");
            using (var stream = File.Create(Path.ChangeExtension(smokeReport, "." + name + ".approximate.png"))) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
            var coverageJson = await browser.CoreWebView2.ExecuteScriptAsync("JSON.stringify(HaloMapPreview.setBakedLighting(true))");
            var coverage = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(coverageJson)!);
            var restoredJson = await browser.CoreWebView2.ExecuteScriptAsync(sample);
            var restored = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(restoredJson)!);
            if (restored.GetProperty("sum").GetDouble() != b.GetProperty("sum").GetDouble()) throw new IOException("Baked lighting did not restore deterministically.");
            var autoExposure = await browser.CoreWebView2.ExecuteScriptAsync("HaloMapPreview.exposure");
            await browser.CoreWebView2.ExecuteScriptAsync("HaloMapPreview.setAutoExposure(false)");
            var fixedJson = await browser.CoreWebView2.ExecuteScriptAsync(sample);
            var fixedExposure = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Deserialize<string>(fixedJson)!);
            using (var stream = File.Create(Path.ChangeExtension(smokeReport, "." + name + ".fixed.png"))) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
            await browser.CoreWebView2.ExecuteScriptAsync("HaloMapPreview.setAutoExposure(true)");
            var info = JsonSerializer.Serialize(new { name, seconds = timer.Elapsed.TotalSeconds, before = a, after = b, approximate = unlit, fixedExposure, autoExposure, coverage, state = localScenes.Status(name) }, Json);
            results.Add(JsonSerializer.Deserialize<JsonElement>(info));
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(smokeReport!))!);
            using (var stream = File.Create(Path.ChangeExtension(smokeReport, "." + name + ".png"))) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
            if (name == "construct")
            {
                await browser.CoreWebView2.ExecuteScriptAsync("Object.assign(HaloMapPreview.camera,{perspective:true,center:[0,2,7.1],distance:11,fov:.9273,azimuth:0,elevation:.025});HaloMapPreview.draw()");
                using var inside = File.Create(Path.ChangeExtension(smokeReport, ".construct.inside.png"));
                await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, inside);
            }
        }
        WriteSmoke(new { ok = true, results }); Close();
    }
}

// WebView2 consumes responses asynchronously and does not own managed streams.
// Release the file at EOF; canceled requests are released on navigation/close.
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
        var read = source.Read(buffer, offset, count); position += read;
        if (read == 0 && count > 0) Dispose(); return read;
    }
    public override long Seek(long offset, SeekOrigin origin) { position = source.Seek(offset, origin); return position; }
    public override void Flush() { }
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    protected override void Dispose(bool disposing)
    { if (Interlocked.Exchange(ref disposed, 1) == 0) { if (disposing) source.Dispose(); finished(this); } base.Dispose(disposing); }
}

