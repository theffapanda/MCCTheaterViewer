using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using SharpDX;
using SharpDX.D3DCompiler;
using SharpDX.Direct3D;
using SharpDX.Direct3D11;
using SharpDX.DXGI;
using Buffer = SharpDX.Direct3D11.Buffer;
using Device = SharpDX.Direct3D11.Device;
using MapFlags = SharpDX.Direct3D11.MapFlags;
using MCCTheaterViewer.NativeLighting;

namespace MCCTheaterViewer;

// Native 3D view (docs/native-renderer.md, 11-20): the world drawn by Direct3D 11 in the host process instead of by
// the browser. Phase 2 (lighting): the prepared map (LocalScenes scene.json: 32-byte vertices, 32-bit indices, parts
// by material) lit as the browser's surface shader lights it (local-scene.js): the per-vertex lighting stream
// (route + four SH coefficients + intensity, or the lighting atlas decoded per pixel), the dominant-light diffuse
// model, the default albedo chain (base gamma, detail map, albedo tint, diffuse coefficient), the fallback
// hemisphere light for uncovered vertices; sky parts unlit. Exposure comes from the browser each frame. Not yet:
// specular models, single probes, atmosphere, the post chain, normal maps. The viewer streams its camera every
// presented draw (preview.js nativeViewFrame -> App.cs "renderer-frame"); the view runs at the display rate on its
// own thread. SharpDX 4.2 (deps/sharpdx, MIT) is the managed binding; Direct3D itself comes from the system.
internal sealed class NativeView : HwndHost
{
    public readonly NativeRenderer Renderer = new();
    private IntPtr child;
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern IntPtr CreateWindowEx(int exStyle, string className, string windowName, int style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool DestroyWindow(IntPtr hwnd);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    // The view and the WebView2 control are sibling child windows of the WPF window; the one created last is on top until a
    // sibling raises itself. Raise the view after every placement and periodically with the presentations (11-22: the user saw
    // the page's empty stage where the native picture should be).
    public void Raise() { if (child != IntPtr.Zero) SetWindowPos(child, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); }
    private const int WS_CHILD = 0x40000000, WS_VISIBLE = 0x10000000, WS_CLIPCHILDREN = 0x02000000, WS_CLIPSIBLINGS = 0x04000000;
    protected override HandleRef BuildWindowCore(HandleRef parent)
    {
        child = CreateWindowEx(0, "static", "", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS, 0, 0, Math.Max(1, (int)Width), Math.Max(1, (int)Height), parent.Handle, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (child == IntPtr.Zero) throw new InvalidOperationException("Native view window could not be created.");
        Renderer.Attach(child);
        return new HandleRef(this, child);
    }
    protected override void DestroyWindowCore(HandleRef hwnd) { Unhook(); Renderer.Detach(); DestroyWindow(hwnd.Handle); child = IntPtr.Zero; }
    // WPF sizes the child window after layout (OnWindowPositionChanged, device pixels): the swap chain follows that.
    protected override void OnWindowPositionChanged(System.Windows.Rect bounds)
    {
        base.OnWindowPositionChanged(bounds);
        Renderer.Resize(Math.Max(1, (int)Math.Round(bounds.Width)), Math.Max(1, (int)Math.Round(bounds.Height)));
        QueuePopupRefresh();
    }
    protected override void Dispose(bool disposing) { if (disposing) { Unhook(); Renderer.Dispose(); } base.Dispose(disposing); }
    // Hidden -> Visible without a layout change (App.cs NativeViewState reveal after the stage rect was placed while hidden):
    // WPF neither sizes a hidden HwndHost's window nor calls OnWindowPositionChanged on becoming visible, so the swap chain kept
    // the 1x1 it got while hidden (11-24: the 3D view drew one stretched pixel, a solid green stage). Lay out now, place the
    // child window at the element's device-pixel rect and size the swap chain to it.
    public void SyncWindowSize()
    {
        UpdateLayout();
        if (child == IntPtr.Zero || ActualWidth < 1 || ActualHeight < 1) return;
        var source = PresentationSource.FromVisual(this);
        var toDevice = source?.CompositionTarget?.TransformToDevice ?? System.Windows.Media.Matrix.Identity;
        var root = source?.RootVisual as System.Windows.Media.Visual;
        var origin = root != null ? TransformToAncestor(root).Transform(new System.Windows.Point(0, 0)) : new System.Windows.Point(0, 0);
        int x = (int)Math.Round(origin.X * toDevice.M11), y = (int)Math.Round(origin.Y * toDevice.M22);
        int w = Math.Max(1, (int)Math.Round(ActualWidth * toDevice.M11)), h = Math.Max(1, (int)Math.Round(ActualHeight * toDevice.M22));
        SetWindowPos(child, IntPtr.Zero, x, y, w, h, 0x0004 | 0x0010 | 0x0040); // SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW
        Renderer.Resize(w, h);
        QueuePopupRefresh();
    }

    // Input and overlays (11-23). The view sits above the WebView2's host window, so every mouse message over the 3D picture
    // arrives here and would end here (the user could not grab the orbit camera). The WebView2's window chain under the WPF
    // window is: the control's host (in-process) > Chrome_WidgetWin_0 (in-process; posted mouse messages to it do nothing) >
    // Chrome_WidgetWin_1 (browser process) > Chrome_RenderWidgetHostHWND. Mouse messages are re-posted to Chrome_WidgetWin_1
    // in its client coordinates (checked in app: the orbit camera follows posted drags); a button press first returns keyboard
    // focus to the page. Keyboard input never arrives here (a static window takes no focus).
    // The page's own overlays (toolbar menus dropping over the stage, select lists, the markup tools) are drawn inside the
    // WebView2, beneath the view. The page reports the overlay rectangles over the stage (app.js reportNativeViewHoles ->
    // "renderer-holes", CSS px relative to the stage) and the view's window region excludes them (SetWindowRgn; checked in
    // app: the flip-model swap chain honours the region, the menu shows through and the rest keeps drawing). A WinEvent hook
    // on the browser process does the same for any popup child window under the WebView2 (none seen so far).
    public Func<IntPtr>? PageHostWindow; public Action? FocusPage; public Action<string>? PostEvent; // PostEvent: a JSON web message to the page ({event, ...}, library.js 'mcc-native-event')
    [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; public long Area => (long)Math.Max(0, Right - Left) * Math.Max(0, Bottom - Top); }
    private delegate bool EnumChildProc(IntPtr hwnd, IntPtr lParam);
    private delegate void WinEventProc(IntPtr hook, uint eventId, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool ClientToScreen(IntPtr hwnd, ref POINT point);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool ScreenToClient(IntPtr hwnd, ref POINT point);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool IsChild(IntPtr parent, IntPtr hwnd);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool EnumChildWindows(IntPtr parent, EnumChildProc callback, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int max);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll")] private static extern int SetWindowRgn(IntPtr hwnd, IntPtr region, [MarshalAs(UnmanagedType.Bool)] bool redraw);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr module, WinEventProc callback, uint processId, uint threadId, uint flags);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
    [DllImport("gdi32.dll")] private static extern int CombineRgn(IntPtr destination, IntPtr source1, IntPtr source2, int mode);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool DeleteObject(IntPtr handle);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr hwnd);
    private IntPtr pageWindow; private long forwarded; private string? inputError; private string? pageWindowClass;
    // The browser-side top window under the WebView2 control's host window: the parent of Chrome_RenderWidgetHostHWND
    // (Chrome_WidgetWin_1), else the first Chrome_WidgetWin_1 found, else the host's first child; re-resolved when it goes away
    // (the control recreates the chain after a browser process restart).
    private IntPtr ResolvePageWindow()
    {
        if (pageWindow != IntPtr.Zero && IsWindow(pageWindow)) return pageWindow;
        var host = PageHostWindow?.Invoke() ?? IntPtr.Zero;
        if (host == IntPtr.Zero) return IntPtr.Zero;
        IntPtr widget = IntPtr.Zero, browserTop = IntPtr.Zero; var name = new System.Text.StringBuilder(64);
        EnumChildWindows(host, (h, _) =>
        {
            name.Clear(); GetClassName(h, name, name.Capacity); var cls = name.ToString();
            if (cls == "Chrome_RenderWidgetHostHWND" && widget == IntPtr.Zero) widget = h;
            else if (cls == "Chrome_WidgetWin_1" && browserTop == IntPtr.Zero) browserTop = h;
            return true;
        }, IntPtr.Zero);
        pageWindow = widget != IntPtr.Zero ? GetParent(widget) : browserTop;
        if (pageWindow == IntPtr.Zero) pageWindow = GetWindow(host, 5 /* GW_CHILD */);
        if (pageWindow != IntPtr.Zero) { name.Clear(); GetClassName(pageWindow, name, name.Capacity); pageWindowClass = name.ToString(); EnsureHooks(pageWindow); }
        return pageWindow;
    }
    // Page overlay rectangles over the stage (CSS px relative to the stage, from "renderer-holes"); scaled to the view's
    // device pixels in UpdatePopupRegion.
    private readonly List<RECT> pageHoles = new();
    public void SetPageHoles(IEnumerable<(double x, double y, double width, double height)> rects)
    {
        pageHoles.Clear();
        foreach (var r in rects) if (r.width > 0 && r.height > 0) pageHoles.Add(new RECT { Left = (int)Math.Floor(r.x), Top = (int)Math.Floor(r.y), Right = (int)Math.Ceiling(r.x + r.width), Bottom = (int)Math.Ceiling(r.y + r.height) });
        QueuePopupRefresh();
    }
    protected override IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        // A static window without SS_NOTIFY answers the hit test HTTRANSPARENT, and the mouse message then goes to the WPF window
        // beneath, never here (11-23: the multi-view bar and tiles under the view took no clicks). HTCLIENT makes the view the target.
        if (msg == 0x0084) { handled = true; return (IntPtr)1; } // WM_NCHITTEST -> HTCLIENT
        if (msg >= 0x0200 && msg <= 0x020E) // WM_MOUSEMOVE .. WM_MOUSEHWHEEL
        {
            try
            {
                var target = ResolvePageWindow();
                if ((msg == 0x020A || msg == 0x020E) && PostEvent != null) // WM_MOUSEWHEEL / WM_MOUSEHWHEEL
                {
                    // Chromium re-routes a wheel message to the window under its screen point and drops it when that window is
                    // foreign (this view), so the wheel goes to the page through the bridge instead (app.js 'native-view-wheel').
                    long l = lParam.ToInt64(); var point = new POINT { X = (short)(l & 0xFFFF), Y = (short)((l >> 16) & 0xFFFF) };
                    ScreenToClient(hwnd, ref point);
                    double sx = Width > 0 && GetWindowRect(hwnd, out var wr) ? (wr.Right - wr.Left) / Width : 1, sy = Height > 0 && GetWindowRect(hwnd, out var hr) ? (hr.Bottom - hr.Top) / Height : 1;
                    int delta = (short)((wParam.ToInt64() >> 16) & 0xFFFF), keys = (int)(wParam.ToInt64() & 0xFFFF);
                    double notches = delta / 120.0 * 100.0;
                    PostEvent(JsonSerializer.Serialize(new { @event = "native-view-wheel", x = point.X / (sx > 0 ? sx : 1), y = point.Y / (sy > 0 ? sy : 1), deltaX = msg == 0x020E ? notches : 0, deltaY = msg == 0x020A ? -notches : 0, ctrlKey = (keys & 0x0008) != 0, shiftKey = (keys & 0x0004) != 0 }));
                    forwarded++; handled = true; return IntPtr.Zero;
                }
                if (target != IntPtr.Zero)
                {
                    if (msg != 0x020A && msg != 0x020E) // wheel messages already carry screen coordinates
                    {
                        long l = lParam.ToInt64();
                        var point = new POINT { X = (short)(l & 0xFFFF), Y = (short)((l >> 16) & 0xFFFF) };
                        ClientToScreen(hwnd, ref point); ScreenToClient(target, ref point);
                        lParam = new IntPtr(((point.Y & 0xFFFF) << 16) | (point.X & 0xFFFF));
                    }
                    if (msg == 0x0201 || msg == 0x0204 || msg == 0x0207 || msg == 0x020B) FocusPage?.Invoke(); // button presses
                    PostMessage(target, msg, wParam, lParam); forwarded++;
                    handled = true; return IntPtr.Zero;
                }
            }
            catch (Exception error) { inputError = error.Message; }
        }
        return base.WndProc(hwnd, msg, wParam, lParam, ref handled);
    }
    private WinEventProc? winEventProc; private IntPtr hookWindows, hookMoves; private uint hookedProcess; private bool popupRefreshQueued;
    private readonly List<RECT> popupHoles = new(); private string[] popupClasses = Array.Empty<string>(); private bool regionSet;
    private void EnsureHooks(IntPtr window)
    {
        GetWindowThreadProcessId(window, out var processId);
        if (processId == 0 || processId == hookedProcess) return;
        Unhook();
        winEventProc ??= OnWinEvent;
        hookWindows = SetWinEventHook(0x8001, 0x8003, IntPtr.Zero, winEventProc, processId, 0, 0); // EVENT_OBJECT_DESTROY .. EVENT_OBJECT_HIDE
        hookMoves = SetWinEventHook(0x800B, 0x800B, IntPtr.Zero, winEventProc, processId, 0, 0); // EVENT_OBJECT_LOCATIONCHANGE
        hookedProcess = processId;
    }
    private void Unhook()
    {
        if (hookWindows != IntPtr.Zero) UnhookWinEvent(hookWindows); if (hookMoves != IntPtr.Zero) UnhookWinEvent(hookMoves);
        hookWindows = hookMoves = IntPtr.Zero; hookedProcess = 0;
    }
    private void OnWinEvent(IntPtr hook, uint eventId, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
    {
        if (idObject != 0 || hwnd == IntPtr.Zero) return; // OBJID_WINDOW only
        var host = PageHostWindow?.Invoke() ?? IntPtr.Zero;
        if (host == IntPtr.Zero || !IsChild(host, hwnd)) return;
        QueuePopupRefresh();
    }
    private void QueuePopupRefresh()
    {
        if (popupRefreshQueued || child == IntPtr.Zero) return;
        popupRefreshQueued = true;
        Dispatcher.BeginInvoke(new Action(UpdatePopupRegion), System.Windows.Threading.DispatcherPriority.Input);
    }
    public void RefreshPopups() => QueuePopupRefresh();
    // Visible windows under the WebView2 smaller than half of it are popups (the full-size ones are the browser's render widget
    // and GPU windows); the view's region excludes their overlap with the view, in the view's own coordinates.
    private void UpdatePopupRegion()
    {
        popupRefreshQueued = false;
        if (child == IntPtr.Zero) return;
        var holes = new List<RECT>(); var classes = new List<string>();
        var host = PageHostWindow?.Invoke() ?? IntPtr.Zero;
        if (host != IntPtr.Zero && GetWindowRect(host, out var hostRect) && GetWindowRect(child, out var viewRect) && hostRect.Area > 0)
        {
            var name = new System.Text.StringBuilder(64);
            EnumChildWindows(host, (h, _) =>
            {
                if (h == child || !IsWindowVisible(h) || !GetWindowRect(h, out var r) || r.Area <= 0 || r.Area * 2 >= hostRect.Area) return true;
                var hole = new RECT { Left = Math.Max(r.Left, viewRect.Left) - viewRect.Left, Top = Math.Max(r.Top, viewRect.Top) - viewRect.Top, Right = Math.Min(r.Right, viewRect.Right) - viewRect.Left, Bottom = Math.Min(r.Bottom, viewRect.Bottom) - viewRect.Top };
                if (hole.Area <= 0) return true;
                holes.Add(hole); name.Clear(); GetClassName(h, name, name.Capacity); classes.Add(name.ToString());
                return true;
            }, IntPtr.Zero);
        }
        if (pageHoles.Count > 0 && GetWindowRect(child, out var deviceRect) && Width > 0 && Height > 0)
        {
            // CSS px relative to the stage -> the view's device pixels (the view covers the stage; WPF DIPs equal CSS px).
            double sx = (deviceRect.Right - deviceRect.Left) / Width, sy = (deviceRect.Bottom - deviceRect.Top) / Height;
            int w = deviceRect.Right - deviceRect.Left, hgt = deviceRect.Bottom - deviceRect.Top;
            foreach (var r in pageHoles)
            {
                var hole = new RECT { Left = Math.Max(0, (int)Math.Floor(r.Left * sx)), Top = Math.Max(0, (int)Math.Floor(r.Top * sy)), Right = Math.Min(w, (int)Math.Ceiling(r.Right * sx)), Bottom = Math.Min(hgt, (int)Math.Ceiling(r.Bottom * sy)) };
                if (hole.Area > 0) { holes.Add(hole); classes.Add("page"); }
            }
        }
        bool same = holes.Count == popupHoles.Count; for (int i = 0; same && i < holes.Count; i++) same = holes[i].Left == popupHoles[i].Left && holes[i].Top == popupHoles[i].Top && holes[i].Right == popupHoles[i].Right && holes[i].Bottom == popupHoles[i].Bottom;
        popupClasses = classes.ToArray();
        if (same && (holes.Count > 0) == regionSet) return;
        popupHoles.Clear(); popupHoles.AddRange(holes);
        if (holes.Count == 0) { SetWindowRgn(child, IntPtr.Zero, true); regionSet = false; return; }
        GetWindowRect(child, out var bounds);
        var region = CreateRectRgn(0, 0, Math.Max(1, bounds.Right - bounds.Left), Math.Max(1, bounds.Bottom - bounds.Top));
        foreach (var hole in holes) { var cut = CreateRectRgn(hole.Left, hole.Top, hole.Right, hole.Bottom); CombineRgn(region, region, cut, 4 /* RGN_DIFF */); DeleteObject(cut); }
        SetWindowRgn(child, region, true); regionSet = true; // the system owns the region from here
    }
    public object InputSnapshot() => new { pageWindow = pageWindow != IntPtr.Zero, pageWindowClass, hooked = hookedProcess != 0, forwarded, error = inputError, popups = popupClasses, holes = popupHoles.Count, pageHoles = pageHoles.Count, regionSet };
}

internal sealed class NativeRenderer : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    private struct FrameConstants { public Matrix View, Projection; public Vector4 EyeExposure, LightRanges, Lighting, Ablate; }
    public int AblateMask; // diagnostic: shader terms switched off (1 environment, 2 specular, 4 normal maps, 8 probes, 16 lighting; 8192 atmosphere in the map and object vertex shaders)
    // Diagnostic (renderer-skip, 11-28): draws switched off, to name what draws a shape by capture differences. Mask bits: 1 map,
    // 2 objects (every pass), 4 shadows, 8 effect meshes, 16 particle rows, 32 patchy fog, 64 distortion, 128 lens flares, 256 shield
    // rows, 512 transparent object rows, 1024 first-person object rows (camera index > 0). Sets: object material ids (packet ids,
    // renderer-draws "material") and map material indices (scene.json materials). Replaced whole by the command, read per frame.
    public volatile int SkipMask; public volatile HashSet<int>? SkipMaterials, SkipMapMaterials;
    // Host-owned object lighting (docs/native-renderer.md): the scene's query resources (loaded on the first ROOTS header, which
    // carries the eldo-like sampling flag) and the per-tick driver; LightingState idle / loading / ready / error.
    private HostObjectLighting? lighting; private SceneLightingResources? lightingResources; private Task? lightingLoad; private string? lightingDirectory;
    // Per-phase cost of a presentation message on the host (ms): exponential averages, last and max per phase (NoteBridge).
    public sealed class BridgePhase { public double Last, Avg, Max; public long Count; public void Note(double ms) { Last = ms; Avg = Count == 0 ? ms : Avg * 0.95 + ms * 0.05; if (ms > Max) Max = ms; Count++; } public object Snapshot() => new { last = Math.Round(Last, 3), avg = Math.Round(Avg, 3), max = Math.Round(Max, 2), count = Count }; }
    public readonly Dictionary<string, BridgePhase> Bridge = new();
    public void NoteBridge(string phase, double ms) { lock (Bridge) { if (!Bridge.TryGetValue(phase, out var p)) Bridge[phase] = p = new BridgePhase(); p.Note(ms); } }
    public object BridgeSnapshot() { lock (Bridge) { var o = new Dictionary<string, object>(); foreach (var kv in Bridge) o[kv.Key] = kv.Value.Snapshot(); return o; } }
    private static double Ms(long from) => (System.Diagnostics.Stopwatch.GetTimestamp() - from) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
    // Watchdog (diagnostics, off unless MCC_WATCHDOG=1): the phase each thread is in, written to
    // %TEMP%\MCCTheaterViewer\host-watchdog.txt twice a second.
    public volatile string UiPhase = "idle", FramePhase = "idle"; private Thread? watchdog;
    private static readonly bool WatchdogEnabled = Environment.GetEnvironmentVariable("MCC_WATCHDOG") == "1";
    private void StartWatchdog()
    {
        if (watchdog != null || !WatchdogEnabled) return;
        var file = Path.Combine(Path.GetTempPath(), "MCCTheaterViewer", "host-watchdog.txt");
        watchdog = new Thread(() =>
        {
            while (running)
            {
                try { Directory.CreateDirectory(Path.GetDirectoryName(file)!); File.WriteAllText(file, DateTime.UtcNow.ToString("O") + " frames=" + Frames + " status=" + Status + " ui=" + UiPhase + " frame=" + FramePhase + " lighting=" + LightingState + " packets=" + objects.Packets + " hudPackets=" + hud.Packets + " lastFrameMs=" + LastFrameMs.ToString("F1") + " draws=" + DrawsPerFrame + "/" + ObjectDrawsPerFrame + " frameError=" + (FrameError ?? "") + Environment.NewLine); }
                catch { }
                Thread.Sleep(500);
            }
        }) { IsBackground = true, Name = "native-view-watchdog" };
        watchdog.Start();
    }
    public string LightingState = "idle"; private string? lightingError; private readonly FunctionTables lightingTables = new(); private double lightingLoadMs, lightingTickMs;
    // Effects move step 1 (12-11): particle layers the host steps itself (packet section 18, native-lighting/NlParticlePrograms.cs).
    private ParticlePrograms? particlePrograms; private readonly object programsGate = new(); private float[] programScratch = Array.Empty<float>(); private readonly float[] programHeader = new float[80]; private readonly double[] programMatrix = new double[16];
    private readonly List<int> programsMissing = new(); private readonly List<uint> birthsMissing = new(); private readonly double[] birthWords = new double[ParticlePrograms.BirthWords], effectGroup = new double[16], effectFrame = new double[14]; private long effectSystems, effectParticles, effectErrors; private readonly HashSet<int> programBroken = new(); private long programSystems, programEmitters, programRows, programErrors, programPackets; private double programMs, programMaxMs; private string? programLastError;
    private long programCheckSystems, programCheckCountMismatch, programCheckRows, programCheckRowsDiffer; private double programCheckMaxDiff; private string? programCheckWorst; private readonly long[] programCheckFields = new long[36]; private readonly List<string> programCheckSamples = new();
    // Check mode: the host's rows of a system against the browser's rows of the same system (section 13 index `check`).
    private void CompareProgramRows(ObjectFrame frame, int check, float[] rows, int n)
    {
        programScratch = rows; programCheckSystems++;
        if (check >= frame.ParticleCount) { programCheckCountMismatch++; return; }
        var js = frame.Particles[check]; if (js.Count != n) { programCheckCountMismatch++; if (programCheckWorst == null || programCheckMaxDiff == 0) programCheckWorst = "count js " + js.Count + " host " + n; }
        for (int r = 0, m = Math.Min(n, js.Count); r < m; r++)
        {
            bool differ = false; programCheckRows++;
            for (int fld = 0; fld < 36; fld++)
            {
                if (fld == 2) continue; float a = js.Rows[r * 36 + fld], b = rows[r * 36 + fld]; if (BitConverter.ToInt32(BitConverter.GetBytes(a), 0) == BitConverter.ToInt32(BitConverter.GetBytes(b), 0)) continue;
                differ = true; programCheckFields[fld]++; double d = Math.Abs((double)a - b); if (double.IsNaN(d)) d = double.PositiveInfinity;
                if (programCheckSamples.Count < 12) programCheckSamples.Add("sys " + check + " row " + r + "/" + n + " f" + fld + " js " + a.ToString("R") + " host " + b.ToString("R") + " blend " + frame.Particles[check].Header[4] + " age? " + rows[r * 36 + 16]);
                if (d > programCheckMaxDiff || programCheckWorst == null) { if (d > programCheckMaxDiff) programCheckMaxDiff = d; programCheckWorst = "field " + fld + " js " + a.ToString("R") + " host " + b.ToString("R") + " layer " + frame.Particles[check].Header[4]; }
            }
            if (differ) programCheckRowsDiffer++;
        }
    }
    private uint[]? TakeBirthsMissing() { lock (programsGate) { if (birthsMissing.Count == 0) return null; var a = birthsMissing.ToArray(); birthsMissing.Clear(); return a; } }
    private int[]? TakeProgramsMissing() { lock (programsGate) { if (programsMissing.Count == 0) return null; var a = programsMissing.ToArray(); programsMissing.Clear(); return a; } }
    // Step 3 (12-11): host-built contrails (section 16 word 2 = 2 / 3).
    private long contrailMeshes, contrailVertices, contrailErrors, contrailCheckMeshes, contrailCheckVertices, contrailCheckDiffer; private double contrailMs, contrailCheckMaxDiff; private string? contrailCheckWorst; private readonly long[] contrailCheckFields = new long[20]; private float[] contrailCheckScratch = Array.Empty<float>();
    private object ContrailSnapshot() => new { meshes = contrailMeshes, vertices = contrailVertices, errors = contrailErrors, ms = contrailMs, check = new { meshes = contrailCheckMeshes, vertices = contrailCheckVertices, differ = contrailCheckDiffer, maxDiff = contrailCheckMaxDiff, worst = contrailCheckWorst, fields = contrailCheckFields } };
    private object ParticleProgramSnapshot() => new { layers = particlePrograms?.LayerCount ?? 0, packets = programPackets, systems = programSystems, emitters = programEmitters, rows = programRows, errors = programErrors, lastError = programLastError, births = particlePrograms?.BirthCount ?? 0, effectSystems, effectParticles, effectErrors, ms = programMs, maxMs = programMaxMs, check = new { systems = programCheckSystems, countMismatch = programCheckCountMismatch, rows = programCheckRows, rowsDiffer = programCheckRowsDiffer, maxDiff = programCheckMaxDiff, worst = programCheckWorst, fields = programCheckFields, samples = programCheckSamples } };
    private void ReadParticlePrograms(IntPtr buffer, int offset, int bytes, ObjectFrame frame)
    {
        // Layout (slice/native-view-objects.js write): u32 definitions, each {u32 id, u32 length, UTF-8 JSON padded to 4}; u32 systems, each
        // {80-float header, u32 emitters, i32 check (the index of the same system's browser rows in this packet's section 13, or -1),
        // emitters x {u32 layer, u32 seed, f64 age, f64 clock, f64 start tick, f64 end tick (world layers: births at or after it have no owner), f64[16] transform}}. A checked system is stepped and compared, never drawn.
        var started = System.Diagnostics.Stopwatch.StartNew(); int at = offset, end = offset + bytes;
        lock (programsGate)
        {
            var programs = particlePrograms ??= new ParticlePrograms(lightingTables); programPackets++; programs.BeginPacket(); programs.StatTicks = programs.StatBirths = programs.StatPrefix = programs.StatRows = programs.StatCompleted = programs.StatBirthClock = programs.StatPrefixClock = 0;
            if (at + 4 > end) throw new IOException("Particle programs short"); int defs = Marshal.ReadInt32(buffer, at); at += 4;
            for (int i = 0; i < defs; i++)
            {
                if (at + 8 > end) throw new IOException("Particle definition out of range"); int id = Marshal.ReadInt32(buffer, at), length = Marshal.ReadInt32(buffer, at + 4); at += 8;
                if (length < 0 || at + length > end) throw new IOException("Particle definition out of range"); var raw = new byte[length]; Marshal.Copy(buffer + at, raw, 0, length); at += (length + 3) & ~3;
                try { programs.Define(id, System.Text.Encoding.UTF8.GetString(raw)); } catch (Exception e) { programErrors++; programBroken.Add(id); programLastError = "define " + id + ": " + e.Message; }
            }
            if (at + 4 > end) throw new IOException("Particle programs short"); int systems = Marshal.ReadInt32(buffer, at); at += 4;
            for (int i = 0; i < systems; i++)
            {
                if (at + 328 > end) throw new IOException("Particle program out of range");
                Marshal.Copy(buffer + at, programHeader, 0, 80); int emitters = Marshal.ReadInt32(buffer, at + 320), check = Marshal.ReadInt32(buffer, at + 324); at += 328;
                if (emitters < 0 || at + emitters * 176 > end) throw new IOException("Particle emitters out of range");
                bool foreground = programHeader[27] > 0; ParticleSystemRecord? rec = check >= 0 ? null : frame.ParticleAt(frame.ParticleCount); var rows = rec?.Rows ?? programScratch; int n = 0;
                for (int k = 0; k < emitters; k++)
                {
                    int layer = Marshal.ReadInt32(buffer, at); uint seed = unchecked((uint)Marshal.ReadInt32(buffer, at + 4)); double age = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 8)), clock = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 16));
                    double startTick = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 24)), endTick = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 32));
                    Marshal.Copy(buffer + at + 40, programMatrix, 0, 16); double share = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 168)); at += 176; programEmitters++;
                    if (!programs.Has(layer)) { if (programBroken.Contains(layer)) programErrors++; else if (!programsMissing.Contains(layer)) programsMissing.Add(layer); continue; }
                    long emitAt = HostStalls.On ? System.Diagnostics.Stopwatch.GetTimestamp() : 0;
                    try { n = programs.Emit(layer, age, seed, programMatrix, startTick, endTick, clock, foreground, share, ref rows, n); if (emitAt != 0) HostStalls.Count("emit layer " + layer, Ms(emitAt)); } catch (Exception e) { programErrors++; programLastError = "layer " + layer + ": " + e.Message; }
                }
                programSystems++; programRows += n;
                if (rec != null) { rec.Rows = rows; if (n > 0) { Array.Copy(programHeader, rec.Header, 80); rec.Header[0] = n; rec.Count = n; frame.ParticleCount++; } }
                else CompareProgramRows(frame, check, rows, n);
            }
            // Step 2 (effect layers, grenade-effects.js): u32 births, each {u32 uid, u32 0, f64[64] words}; u32 systems, each {80-float header,
            // i32 check, u32 layer, u32 particles, u32 0, f64 clock, f64 emitter-age input, f64[16] group matrix, particles x {u32 uid, u32 0, f64 age}}.
            if (at + 4 <= end)
            {
                int birthDefs = Marshal.ReadInt32(buffer, at); at += 4;
                if (birthDefs < 0 || at + birthDefs * (8 + ParticlePrograms.BirthWords * 8) > end) throw new IOException("Effect births out of range");
                for (int i = 0; i < birthDefs; i++) { uint uid = unchecked((uint)Marshal.ReadInt32(buffer, at)); Marshal.Copy(buffer + at + 8, birthWords, 0, ParticlePrograms.BirthWords); at += 8 + ParticlePrograms.BirthWords * 8; programs.DefineBirth(uid, birthWords); }
                if (at + 4 > end) throw new IOException("Effect systems short"); int esystems = Marshal.ReadInt32(buffer, at); at += 4;
                for (int i = 0; i < esystems; i++)
                {
                    if (at + 592 > end) throw new IOException("Effect system out of range");
                    Marshal.Copy(buffer + at, programHeader, 0, 80); int check = Marshal.ReadInt32(buffer, at + 320), layer = Marshal.ReadInt32(buffer, at + 324), particles = Marshal.ReadInt32(buffer, at + 328);
                    double clock = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 336)), inputs1 = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 344)); Marshal.Copy(buffer + at + 352, effectGroup, 0, 16); Marshal.Copy(buffer + at + 480, effectFrame, 0, 14); at += 592;
                    if (particles < 0 || at + particles * 16 > end) throw new IOException("Effect particles out of range");
                    bool foreground = programHeader[27] > 0; ParticleSystemRecord? rec = check >= 0 ? null : frame.ParticleAt(frame.ParticleCount); var rows = rec?.Rows ?? programScratch; int n = 0; effectSystems++;
                    if (!programs.Has(layer)) { if (programBroken.Contains(layer)) programErrors++; else if (!programsMissing.Contains(layer)) programsMissing.Add(layer); at += particles * 16; continue; }
                    for (int k = 0; k < particles; k++)
                    {
                        uint uid = unchecked((uint)Marshal.ReadInt32(buffer, at)); double age = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 8)); at += 16; effectParticles++;
                        if (!programs.HasBirth(uid)) { if (!birthsMissing.Contains(uid)) birthsMissing.Add(uid); continue; }
                        try { n = programs.EmitEffect(layer, uid, age, clock, inputs1, effectGroup, effectFrame, foreground, ref rows, n); } catch (Exception e) { effectErrors++; programLastError = "effect " + layer + ": " + e.Message; }
                    }
                    programRows += n;
                    if (rec != null) { rec.Rows = rows; if (n > 0) { Array.Copy(programHeader, rec.Header, 80); rec.Header[0] = n; rec.Count = n; frame.ParticleCount++; } }
                    else CompareProgramRows(frame, check, rows, n);
                }
            }
        }
        programMs = started.Elapsed.TotalMilliseconds; if (programMs > programMaxMs) programMaxMs = programMs;
        if (HostStalls.On && particlePrograms is { } stat) HostStalls.Note("particles", programMs, "ticks " + stat.StatTicks + " births " + stat.StatBirths + " prefix " + stat.StatPrefix + " rows " + stat.StatRows + " completed " + stat.StatCompleted + " birthsMs " + Math.Round(stat.StatBirthClock * 1000.0 / System.Diagnostics.Stopwatch.Frequency, 1) + " prefixMs " + Math.Round(stat.StatPrefixClock * 1000.0 / System.Diagnostics.Stopwatch.Frequency, 1));
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct MaterialConstants
    {
        public Vector4 BaseTileOffset, AlbedoTint, DetailTransform, Params, PhongPower, PhongScale, NormalTint, GlancingTint, NormalTileOffset, NormalDetailTransform, EnvironmentTint, EnvironmentParams, OpacityTileCutoff;
        // Self illumination / halogram block (ShaderSource cbuffer Material, same order).
        public Vector4 EmissionParams, EmissionTransform, EmissionTint, EmissionDetailTransform, IllumChannelA, IllumChannelB, IllumChannelC, HalogramLayers, HalogramMisc, EdgeCenter, EdgeEdge;
        public Vector4 OverlayParams, OverlayTint, OverlayTransform, OverlayDetailTransform, OverlayMultiplyTransform, WarpTransform, WarpAmount, NoiseATransform, NoiseBTransform, PlasmaMaskTransform, PlasmaMedium, PlasmaWide, PlasmaSharp, PlasmaThinness;
        // Multi-detail albedo (browser detailAlbedoMode): detail_map2 transform; x mode (1 two_detail, 2 detail_blend, 3 two_detail_black_point, 4 two_detail_overlay, 5 three_detail_blend), y detail2 gamma, z third map gamma; third map (detail_map_overlay / detail_map3) transform.
        public Vector4 Detail2Transform, Detail2Params, Detail3Transform;
        // Cook-Torrance and the texture specular mask (ShaderSource cbuffer Material, same order): parameters; fresnel + analytical
        // contribution; tint + anti-shadow control; area; rim colour + rim albedo blend; environment fresnel + flag bits; transforms.
        public Vector4 CookParameters, CookFresnel, CookTint, CookArea, CookRim, CookEnvFresnel, CookMaterialTransform, SpecularTransform;
        public Vector4 AlbedoTint2, AlbedoTint3, NeutralGray, HeightTransform, ParallaxParams;
        // xy = this frame's alpha_test_map scroll (the animated offset minus the authored one), added to the clip sample's coordinates.
        public Vector4 OpacityOffset;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct PassConstants { public Vector4 PixelSizeOutput; public Vector4 Scale; public Vector4 HdrPass; public Vector4 K0, K1, K2, K3, K4; }
    [StructLayout(LayoutKind.Sequential)]
    private struct CompositeConstants { public Vector4 Hue0, Hue1, Hue2; public Vector4 ToneCurve; public Vector4 BloomTransform; public Vector4 ContrastBlend; }
    // The browser's resolved per-frame post parameters (local-scene.js profile: halo3-exposure bloomParameters,
    // halo3-final-composite compositeParameters/hueColumns), sent with the camera (preview.js nativeViewPost).
    // halo3-decorators.js shader inputs (map pass b5): head (enabled, vertex base), LOD, variant flags (wind, wavy, dominant, shaded),
    // wave flow, sun direction / colour, wind data (u, v scroll, 1 / gust size), wind data 2 (bend x / y, oscillation, time), camera, contrast + shaded.
    private struct DecoratorConstants { public Vector4 Head, Lod, Flags, WaveFlow, SunDirection, SunColor, WindData, WindData2, Camera, Contrast; }
    private sealed class PostParameters
    {
        // The page's decorator wind state (halo3-decorators.js updateWind: windData, windData2), wall-clock driven as in the browser.
        public Vector4 DecoratorWind0, DecoratorWind1; public bool Fxaa;
        // The page's lens flare plan (lens-flares.js plan): sequence, ILLUM_EXPOSURE, 22 floats per reflection draw, 14 per occlusion box.
        public int LensFlareSeq = -1; public float LensFlareIllum = 1; public float[] LensFlareDraws = new float[0], LensFlareBoxes = new float[0];
        // The page's patchy fog constants (local-scene.js drawPatchyFog planOnly: 23 float4), empty when the native gate is closed.
        public float[] PatchyFog = new float[0];
        // The page's atmosphere vectors (local-scene.js frameAtmosphere, 7 float4) and the custom fog settings' (materialAtmosphere flag 2) by index.
        public float[]? Atmosphere; public Dictionary<int, float[]> AtmosphereCustom = new();
        // The page's fog eye (local-scene.js frameEye) for the main view. Orbit is orthographic with its camera parked 1500 units
        // behind the target (orbit-camera.js), so scattering from the camera position clamps every surface at the max fog
        // distance; the map pass's eye is the orbit target (first person: the camera eye, the same point).
        public Vector3? FogEye;
        // The scene part indices the page's map pass leaves out (local-scene.js mapHiddenParts); null when the message has none.
        public HashSet<int>? MapHidden;
        // The page's motion blur plan (local-scene.js applyMotionBlur planOnly): sequence per page frame, gate, constants.
        public int BlurSeq = -1, BlurTaps; public bool BlurActive; public Vector4 BlurMisc, BlurMaxScale, BlurCrosshair;
        public float Threshold = float.MaxValue, Floor = 0, HdrScale = 128; public float Exposure = float.NaN, AlternateExposure = 1; public Vector4 HighlightScale = Vector4.One, InherentScale = Vector4.One, LightingScale = Vector4.One;
        public Vector4 Hue0 = new(1, 0, 0, 0), Hue1 = new(0, 1, 0, 0), Hue2 = new(0, 0, 1, 0); public float Contrast = 1; public Vector4 ToneCurve = new(1e9f, 1, 0, 0), BloomTransform = new(1, 1, 0, 0); public float GradingBlend = 0; public bool Received;
    }
    private sealed class PostTarget : IDisposable { public Texture2D? Texture; public RenderTargetView? View; public ShaderResourceView? Resource; public int Width, Height; public void Dispose() { Resource?.Dispose(); View?.Dispose(); Texture?.Dispose(); } }
    private sealed class Part { public int Start, Count, Material, LightAtlas = -1, ReflectionCube = -2 /* -2 none, -1 default dynamic cube */, SingleProbe = -1, SourceIndex = -1; public bool Sky, TwoSided; public Vector3 Centre; public float SortBias; }
    private sealed class Material
    {
        public string Name = ""; public ShaderResourceView? Base, Detail, Normal, NormalDetail; public bool BaseMissing, DetailMissing;
        // Normal mapping (browser hasNormal / nativeNormalDetail): bump_map tiling + offset, bump_detail_map transform and coefficient.
        public Vector2 NormalTile = Vector2.One, NormalOffset = Vector2.Zero; public Vector4 NormalDetailTransform = new(1, 1, 0, 0); public float NormalDetailCoefficient = 1; public bool HasNormalDetail;
        // Environment mapping (browser nativeEnvironment, dynamic option on the phong models): env_tint_color, the specular contribution and roughness scale.
        public bool HasEnvironment; public Vector3 EnvironmentTint; public Vector2 EnvironmentScale = new(0, 1);
        // Terrain (browser nativeTerrain): the 17 map slots (0 blend, 1 + layer x 4 + component: base, detail, bump, detail bump),
        // their textures (decoded sRGB for gamma != 1, as the browser's decoded slices) and the packed constants (TerrainConstants).
        public bool NoSpecularMask, PhongOrder3, NoDynamicLights, Foliage;
        // Render method flags (global_render_method_flags_defintion: bit 0 don't fog me, bit 1 use custom setting) and the custom setting index.
        public int FogFlags, FogIndex = -1; public bool HasTerrain; public ShaderResourceView?[] TerrainMaps = new ShaderResourceView?[17]; public float[]? TerrainConstants;
        public float BaseGamma = 1, DetailGamma = 2.2f, DiffuseCoefficient = 1; public Vector2 Tiling = Vector2.One; public Vector2 BaseOffset = Vector2.Zero;
        public ShaderResourceView? Detail2, Detail3; public float Detail2Gamma = 2.2f, Detail3Gamma = 2.2f; public int DetailMode; public Vector4 Detail2Transform = new(1, 1, 0, 0), Detail3Transform = new(1, 1, 0, 0);
        public Vector4 AlbedoTint = Vector4.One, DetailTransform = new(1, 1, 0, 0); public bool NativeAlbedo, ConstantAlbedo, Opaque = true;
        // Alpha mode (browser material.alphaMode): 0 opaque, 1 clip (opacity map alpha < cutoff discards), 2 blend, 3 pre_multiplied, 4 additive, 5 multiply, 6 double_multiply;
        // the opacity map is the browser's slot 7 (opacityMap, else baseMap) with its tiling.
        public int DecoratorSet = -1; public int AlphaMode; public float AlphaCutoff = 0.5f; public ShaderResourceView? Opacity; public Vector2 OpacityTile = Vector2.One; public Vector2 OpacityOffset; public float[]? TerrainBase;
        // Specular (browser nativePhong / nativeSinglePhong): 0 none, 1 two-lobe phong, 2 single-lobe phong; the
        // browser's phongPower/phongScale/tint uniforms from the material arguments; mask from the base alpha.
        public int PhongMode; public Vector4 PhongPower = new(1, 1, 1, 0), PhongScale = Vector4.Zero; public Vector3 NormalTint, GlancingTint, SingleTint; public float Roughness = 1;
        // Cook-Torrance (12-03, PhongMode 5; H3EK cook_torrance_fx calc_material_cook_torrance_base / _rim_fresnel_ps, browser nativeCook):
        // CookParameters = specular coefficient, albedo blend, environment contribution, roughness; CookArea = area contribution,
        // fresnel_power, rim coefficient, rim power. CookFlags: 1 rim model, 2 use_material_texture, 4 albedo_blend_with_specular_tint,
        // 8 use_fresnel_color_environment, 16 area lookups loaded, 32 order3_area_specular.
        public Vector4 CookParameters, CookArea, CookMaterialTransform = new(1, 1, 0, 0); public Vector3 CookFresnel, CookTint, CookRimColor, CookEnvFresnel; public float CookAnalytic, CookAntiShadow, CookRimAlbedoBlend; public int CookFlags; public ShaderResourceView? CookMaterial;
        // specular_mask_from_texture (browser specularMaskMode 2-4): the specular_mask_texture alpha through its transform.
        public ShaderResourceView? SpecularMap; public Vector4 SpecularTransform = new(1, 1, 0, 0);
        // parallax_fx simple (1) / interpolated (2): height_map, height_map_xform, height_scale.
        public ShaderResourceView? HeightMap; public Vector4 HeightTransform = new(1, 1, 0, 0); public float HeightScale; public int ParallaxMode;
        // color_mask albedo (DetailMode 6): albedo_color2, albedo_color3, neutral_gray; the mask map rides Detail2 / Detail2Transform.
        public Vector4 AlbedoTint2 = Vector4.One, AlbedoTint3 = Vector4.One; public Vector3 NeutralGray = Vector3.One;
        // environment_mapping per_pixel (H3EK calc_environment_map_per_pixel_ps, browser environmentPerPixel): the material's own cube.
        public ShaderResourceView? OwnCube;
        // Self illumination and the halogram rules (11-24, browser local-scene.js bindMaterial emission block + surface shader): IllumMode
        // 1 simple, 2 simple_with_alpha_mask, 3 illum_detail, 4 self_illum_times_diffuse, 5 3_channel_self_illum, 6 multilayer_additive
        // (halogram); plasma on its own flag; Unlit = halogram or material_model none (materialUnlit); halogram edge fade, overlays and warp.
        public int IllumMode, OverlayMode; public bool Unlit, EdgeFade, Plasma, Warp;
        public ShaderResourceView? Emissive, EmissiveDetail, OverlayMap, OverlayDetail, OverlayMultiply, WarpMap, NoiseA, NoiseB, PlasmaMask;
        public float EmissiveGamma = 2.2f, EmissiveDetailGamma = 2.2f; public Vector3 OverlayGammas = new(2.2f, 2.2f, 2.2f);
        // The authored arguments and their game-time render-method animations (vector() / scalar() in the browser); Current = this frame's values.
        public Dictionary<string, double[]> Args = new(StringComparer.Ordinal), Current = new(StringComparer.Ordinal); public Dictionary<string, List<MaterialAnimationFunction>>? Animations;
    }
    private sealed class LightAtlas { public ShaderResourceView? Coefficients, Intensity; }
    // Phase 3 (objects): the browser's per-tick object packet (slice/native-view-objects.js): geometries as their own
    // vertex streams (position, normal, uv, skin index, skin weight) and 32-bit indices, material records (64 floats),
    // draw records (112 words: int head, model, normal columns, bind matrices, objectSH) and the tick's bone matrices.
    private sealed class ObjectGeometry : IDisposable
    {
        public Buffer? Position, Normal, Uv, SkinIndex, SkinWeight, Tangent, Binormal, PrtA, PrtB, PrtC, Index; public int VertexCount, IndexCount; public float[]? DebugPos; public int[]? DebugIndex;
        // Set when an update record replaced this geometry (ReadGeometries): the replacement holds its uv, skin, tangent and index
        // buffers, so only the streams the update rewrote are this one's to release.
        public bool StaticHandedOn;
        public void Dispose() { foreach (var b in StaticHandedOn ? new[] { Position, Normal, PrtA, PrtB, PrtC } : new[] { Position, Normal, Uv, SkinIndex, SkinWeight, Tangent, Binormal, PrtA, PrtB, PrtC, Index }) b?.Dispose(); Position = Normal = Uv = SkinIndex = SkinWeight = Tangent = Binormal = PrtA = PrtB = PrtC = Index = null; }
    }
    // A packet's state (draws, bones, cameras, roots, the lit records): one of the store's pooled frames, filled by the UI thread outside
    // the state lock, published as Current under it, drawn by the frame thread while the next is filled (InUse = being drawn).
    private sealed class ObjectFrame
    {
        public long Arrived; // Stopwatch timestamp of the publication (NotePresented)
        public byte[] Draws = Array.Empty<byte>(); public int DrawCount; public bool DrawsSet; public byte[] Bones = Array.Empty<byte>(); public int BoneCount; public bool BonesSet;
        // A rig picture's generation (renderer-fp {picture, generation}): pose packets name the generation each track's records were posed for.
        public int PictureGeneration = -1;
        public float[][] Cameras = Array.Empty<float[]>(); public int CameraCount; public bool CamerasSet; public float[]?[] DrawMaterial = Array.Empty<float[]?>(); public int LitDraws, OverriddenDraws;
        // The material records this frame draws with (the store's copy-on-write dictionary at publish time) and the lighting's per-(material, root)
        // record copies (the lighting driver reuses its own pool every tick, so each frame keeps its own copies).
        public Dictionary<int, float[]> Materials = new(); public readonly List<RootInput> Roots = new(); public ViewInput? View;
        public readonly Dictionary<long, float[]> Overrides = new(); public readonly List<float[]> OverridePool = new(); public int OverridesUsed;
        public long Sequence = -1; public bool InUse; public bool Pinned;
        // Particle rows of the tick (packet section 13): pooled records, ParticleCount of them in use.
        public readonly List<ParticleSystemRecord> Particles = new(); public int ParticleCount;
        // The presented view's simple light list (section 14): count word + 160 floats, as the shaders' cbuffer.
        public readonly float[] SimpleLights = new float[164]; public bool SimpleLightsSet;
        // 12-08: the light candidates before the per-view selection (section 14 extension; PackViewLights). Count < 0: none sent.
        public float[] LightCandidates = Array.Empty<float>(); public int LightCandidateCount = -1, LightBudget, LightMainFirstPerson; public float LightScale = 1;
        // Host-owned projected shadows (section 15): the page's per-root facts and the jobs built from them after the lighting tick.
        public ShadowFrameInput? ShadowInput; public readonly List<ShadowJob> ShadowJobs = new();
        // Effect meshes (section 16): the listed meshes and the ids listed without vertices the store did not hold.
        public readonly List<EffectMeshRecord> Effects = new(); public bool EffectsSet; public readonly List<int> EffectsMissing = new();
        public ParticleSystemRecord ParticleAt(int i) { while (Particles.Count <= i) Particles.Add(new ParticleSystemRecord()); return Particles[i]; }
        public void Begin() { DrawsSet = BonesSet = CamerasSet = false; DrawCount = 0; BoneCount = 0; CameraCount = 0; ParticleCount = 0; Effects.Clear(); EffectsSet = false; EffectsMissing.Clear(); SimpleLightsSet = false; ShadowInput = null; ShadowJobs.Clear(); Roots.Clear(); View = null; Overrides.Clear(); OverridesUsed = 0; LitDraws = 0; OverriddenDraws = 0; }
        // Sections the packet left out keep the previous frame's state (the browser writes draws, bones and cameras every tick; a safety net).
        public void Complete(ObjectFrame previous)
        {
            if (!DrawsSet && DrawCount == 0 && previous.DrawCount > 0) { int bytes = previous.DrawCount * ObjectDrawBytes; if (Draws.Length < bytes) Draws = new byte[bytes]; System.Buffer.BlockCopy(previous.Draws, 0, Draws, 0, bytes); DrawCount = previous.DrawCount; }
            if (!BonesSet && BoneCount == 0 && previous.BoneCount > 0) { int bytes = previous.BoneCount * 64; if (Bones.Length < bytes) Bones = new byte[bytes]; System.Buffer.BlockCopy(previous.Bones, 0, Bones, 0, bytes); BoneCount = previous.BoneCount; }
            if (!SimpleLightsSet) { Array.Copy(previous.SimpleLights, SimpleLights, 164); SimpleLightsSet = previous.SimpleLightsSet; LightCandidateCount = previous.LightCandidateCount; LightBudget = previous.LightBudget; LightMainFirstPerson = previous.LightMainFirstPerson; LightScale = previous.LightScale; if (previous.LightCandidateCount > 0) { if (LightCandidates.Length < previous.LightCandidateCount * 20) LightCandidates = new float[previous.LightCandidateCount * 20]; Array.Copy(previous.LightCandidates, LightCandidates, previous.LightCandidateCount * 20); } }
            if (!EffectsSet) { Effects.AddRange(previous.Effects); EffectsSet = previous.EffectsSet; }
            if (!CamerasSet && CameraCount == 0 && previous.CameraCount > 0) { if (Cameras.Length < previous.CameraCount) Cameras = new float[previous.CameraCount][]; for (int i = 0; i < previous.CameraCount; i++) { var c = Cameras[i] ??= new float[32]; Array.Copy(previous.Cameras[i], c, 32); } CameraCount = previous.CameraCount; }
        }
        public float[] Override(long key, float[] source)
        {
            if (Overrides.TryGetValue(key, out var known)) return known;
            float[] o; if (OverridesUsed < OverridePool.Count) { o = OverridePool[OverridesUsed]; if (o.Length != source.Length) o = OverridePool[OverridesUsed] = new float[source.Length]; } else { o = new float[source.Length]; OverridePool.Add(o); }
            OverridesUsed++; Array.Copy(source, o, source.Length); Overrides[key] = o; return o;
        }
    }
    // One particle-rows system of a tick (slice/native-view-objects.js setParticleSystems): the 80-float header and Count rows of 36 floats.
    private sealed class ParticleSystemRecord { public readonly float[] Header = new float[80]; public float[] Rows = Array.Empty<float>(); public int Count; }
    // One effect mesh of a tick (section 16): its 32-float header and its vertices (the store's retained array, never written after the packet).
    private sealed class EffectMeshRecord { public readonly float[] Header = new float[32]; public float[] Vertices = Array.Empty<float>(); public int Count, First; }
    private sealed class ObjectStore : IDisposable
    {
        // Geometries and textures are read by the frame thread while the UI / loader threads add to them (concurrent); a replaced
        // geometry goes to Retired for the frame thread to dispose at its next intake. Materials is replaced (copy-on-write) by a packet
        // that carries material records, so a frame's reference stays consistent while it is drawn.
        public readonly ConcurrentDictionary<int, ObjectGeometry> Geometries = new();
        // 12-08: re-posed geometries (update records) of the MAIN store wait here until the frame thread takes the frame they came
        // with (ApplyGeometryUpdates at the intake). Before, the parse swapped them into Geometries while the frame thread was still
        // drawing the previous frame: the views drawn after the swap (late multi-view tiles) showed vehicle parts one tick ahead.
        public readonly List<(long epoch, int id, ObjectGeometry geometry)> PendingGeometryUpdates = new(); public long ParseEpoch, PublishedEpoch; public Dictionary<int, float[]> Materials = new(); public readonly List<ObjectGeometry> Retired = new();
        public readonly ConcurrentDictionary<int, ShaderResourceView> Textures = new(); public readonly List<IDisposable> TextureResources = new();
        public readonly List<ObjectFrame> Pool = new() { new(), new(), new() }; public ObjectFrame Current;
        public ObjectStore() { Current = Pool[0]; }
        // A frame neither published nor being drawn (three suffice: Current, the one drawn, one free); called under the state lock.
        // Pinned frames (a player's latest first-person picture) are never handed out; the pool grows when nothing is free.
        public ObjectFrame Acquire() { foreach (var f in Pool) if (f != Current && !f.InUse && !f.Pinned) return f; var fresh = new ObjectFrame(); Pool.Add(fresh); return fresh; }
        // Phase 5 step 1: rigs (parent index per bone, inverse binds) and the last pose evaluation check / authority.
        public readonly Dictionary<int, (int[] parents, float[] inverses)> Rigs = new(); public object? PoseCheck, TrsPoseCheck; public bool PosesAuthoritative; public int PosesApplied;
        /* 12-08: texture ids named by a packet whose load has not ended (id -> request time): a row whose base texture is in it waits instead of drawing with the white stand-in */ public readonly Dictionary<int, long> TexturesPending = new(); public int TexturesFailed, MissingGeometries, MissingMaterials; public long Packets, GeometryBytes, GeometryUpdates, GeometryUpdateMisses; public readonly List<string> TextureErrors = new();
        // Host-owned object lighting (sections 9-12): interned strings and curves, the materials' static lighting facts (UI thread only).
        public Dictionary<int, float[]> EffectVertices = new();
        public readonly Dictionary<int, string> Strings = new(); public readonly Dictionary<int, byte[]> Curves = new(); public readonly Dictionary<int, MaterialLighting> MaterialLighting = new();
        public bool RootsSeen, EldoLike;
        // Stage 3c retained rows (section 17).
        public byte[] RetainedDraws = Array.Empty<byte>(); public int RetainedCount; public long RetainedPackets;
        public void Dispose() { foreach (var g in Geometries.Values) g.Dispose(); Geometries.Clear(); lock (Retired) { foreach (var g in Retired) g.Dispose(); Retired.Clear(); } foreach (var r in TextureResources) r.Dispose(); TextureResources.Clear(); Textures.Clear(); Materials.Clear(); EffectVertices = new(); foreach (var f in Pool) f.Begin(); }
    }
    private const int ObjectDrawBytes = 128 * 4, ObjectMaterialBytes = 208 * 4;
    private sealed class Scene : IDisposable
    {
        public Buffer? Vertices, Indices, Lighting, Tangents; public int VertexCount, IndexCount; public readonly Dictionary<int, ShaderResourceView> ReflectionCubes = new(); public readonly Dictionary<int, Material> ObjectTerrains = new(); public readonly Dictionary<int, float[]> Probes = new(); public Part[] Parts = Array.Empty<Part>(); public Material[] Materials = Array.Empty<Material>();
        public readonly Dictionary<int, LightAtlas> Atlases = new(); public Vector4 LightRanges; public float IntensityRange; public ShaderResourceView?[]? CookLookups; public int OwnCubes, OwnCubesMissing, NativeSortParts, ObjectTerrainsRefused, SkyProbeParts; public int[]? BlendedParts;
        public readonly List<IDisposable> Resources = new(); public string Directory = "", VerticesFile = "", TangentsFile = ""; public bool HasLighting; public int TexturesLoaded, TexturesFailed; public readonly List<string> TextureErrors = new(); public ShaderResourceView? ExposureWeight;
        public ShaderResourceView? DecoratorVertices, DecoratorInstances, DecoratorWind; public int DecoratorVertexBase; public float DecoratorFadeScale; public readonly Dictionary<int, DecoratorSet> DecoratorSets = new(); public bool DecoratorSun; public Vector3 DecoratorSunDirection, DecoratorSunColor; public string? DecoratorError;
        public ShaderResourceView?[][] LensFlareTextures = new ShaderResourceView?[0][]; public bool[][] LensFlareSrgb = new bool[0][]; public int LensFlareTexturesLoaded, StaticLensFlares; public string? LensFlareError; public ShaderResourceView? PatchyFogNoise;
        public void Dispose() { foreach (var r in Resources) r.Dispose(); Resources.Clear(); }
    }

    private readonly object gate = new();
    // Immediate-context users on other threads (texture uploads, grading, captures, the HUD premultiply pass) and the frame thread's
    // draw + Present serialize on this lock; the state lock (gate) is taken inside it. Camera, post, snapshot and object packets take
    // gate alone, so they are not held up by the vsync wait.
    private readonly object gpuGate = new();
    private IntPtr hwnd;
    private Device? device; private DeviceContext? context; private SwapChain? swapChain;
    private RenderTargetView? target; private DepthStencilView? depthView; private Texture2D? depth; private DepthStencilView? depthReadView; private ShaderResourceView? depthResource;
    // Projected shadows: the structure depth copy, the receiver normal target, the 512^2 caster depth, the pass pipeline and its states.
    private Texture2D? structureDepth, normalTexture, casterDepth; private ShaderResourceView? structureResource, normalResource, casterResource; private RenderTargetView? normalView; private DepthStencilView? casterView;
    private VertexShader? casterVertexShader, volumeVertexShader; private PixelShader? casterPixelShader, receiverPixelShader; private InputLayout? casterLayout, volumeLayout; private Buffer? volumeVertices, shadowConstants;
    private RasterizerState? casterRasterCCW, casterRasterCW, casterRasterNone, shadowCullBack, shadowCullFront; private DepthStencilState? volumeStencilA, volumeStencilB, receiverStencil; private BlendState? colorMaskNone, receiverBlend;
    public int ShadowJobsDrawn, ShadowCasterDraws;
    private VertexShader? vertexShader; private PixelShader? pixelShader; private InputLayout? layout; private Buffer? frameConstants, materialConstants, terrainConstants, probeConstants, simpleLightConstants, decoratorConstants; private int decoratorDraws;
    private const int TerrainConstantFloats = 216; // transform[17] address[17] layers[4] lighting[4] specular[4] specTint[4] active misc dynamicMaterial transition
    private SamplerState? sampler, atlasSampler; private RasterizerState? cullBack, cullNone; private DepthStencilState? depthState; private BlendState? blendOpaque;
    // Map blend modes (browser draw: blend SRC_ALPHA / INV_SRC_ALPHA, pre_multiplied ONE / INV_SRC_ALPHA, additive ONE / ONE; alpha ONE / INV_SRC_ALPHA or ONE / ONE; depth test without write).
    private BlendState? mapBlendAlpha, mapBlendPremultiplied, mapBlendAdditive, mapBlendMultiply, mapBlendDoubleMultiply; private DepthStencilState? depthReadOnly;
    private ShaderResourceView? white, blackArray;
    // Post chain objects: the scene's two sRGB targets, the pass and composite programs, per-size intermediate targets,
    // the grading volumes (identity until the browser sends its own).
    private VertexShader? postVertex; private PixelShader? passShader, compositeShader, fxaaShader; private Buffer? passConstants, compositeConstants;
    private SamplerState? linearClamp, pointClamp; private readonly Dictionary<string, PostTarget> postTargets = new();
    private Texture2D? sceneLdr, sceneHdr; private RenderTargetView? sceneLdrView, sceneHdrView; private ShaderResourceView? sceneLdrResource, sceneHdrResource;
    // Active camouflage (native-camo.js): the scene LDR copied before the camouflaged rows draw (the shell samples it), the shell's blend (three NormalBlending) and depth (test, no write) states.
    private Texture2D? camoScene; private ShaderResourceView? camoSceneResource; private BlendState? camoBlend; private DepthStencilState? camoDepth;
    private readonly Texture3D?[] gradingTextures = new Texture3D?[2]; private readonly ShaderResourceView?[] gradingViews = new ShaderResourceView?[2]; private ShaderResourceView? identityGrading;
    private PostParameters post = new();
    // Atmosphere vectors (b6) for the map and object shaders; disabled = local-scene.js disabledAtmosphere.
    private Buffer? atmosphereConstants, fogEyeConstants;
    // The scattering eye (b7) for a view: the page's fog eye for the main view, else the view's camera (tiles are player cameras).
    private Vector3 FogEyeFor(ViewParams vp) => vp.Main && post.FogEye.HasValue ? post.FogEye.Value : vp.Eye;
    private void BindFogEye(DeviceContext ctx, ViewParams vp)
    {
        if (fogEyeConstants == null) return; var fe = new Vector4(FogEyeFor(vp), 0); ctx.UpdateSubresource(ref fe, fogEyeConstants); ctx.VertexShader.SetConstantBuffer(7, fogEyeConstants);
    }
    private static readonly float[] DisabledAtmosphere = { 0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
    // local-scene.js materialAtmosphere: render flag 1 disables, flag 2 with a custom setting index takes that setting's vectors
    // (none sent = disabled, as the browser's missing setting), otherwise the frame's.
    private float[] AtmosphereFor(int renderFlags, int customIndex)
    {
        if ((renderFlags & 1) != 0) return DisabledAtmosphere;
        if ((renderFlags & 2) != 0 && customIndex >= 0) return post.AtmosphereCustom.TryGetValue(customIndex, out var custom) ? custom : DisabledAtmosphere;
        return post.Atmosphere ?? DisabledAtmosphere;
    }
    private ObjectStore objects = new(); private ObjectFrame? drawingFrame; private ObjectStore? bonesUploadedStore; private long bonesUploadedSequence = -1, packetSequence;
    // Resources replaced while the frame thread may draw with them; disposed at its next intake (DisposeRetired, under the state lock).
    private readonly List<ObjectFrame> drawingFp = new();
    private readonly List<Scene> retiredScenes = new(); private readonly List<ObjectStore> retiredStores = new(); private readonly List<HudStore> retiredHud = new();
    // The UI thread's camera / post / size land in pending fields; the frame thread copies them at its intake (the draw owns view, projection, eye, exposure, post, width, height).
    private Matrix pendingView = Matrix.Identity, pendingProjection = Matrix.Identity; private Vector3 pendingEye; private double pendingClock; private float pendingExposure = 1; private bool cameraPending; private PostParameters? postPending; private int pendingWidth = 1, pendingHeight = 1;
    private VertexShader? objectVertexShader; private PixelShader? objectPixelShader; private InputLayout? objectLayout;
    // Particle rows (packet section 13): instanced quads; the system's constants (b1), per-blend states, the frame's instance buffer.
    private VertexShader? particleVertexShader, particleModelVertexShader; private PixelShader? particlePixelShader; private InputLayout? particleLayout, particleModelLayout; public int ParticleModelRowsDrawn; private Buffer? particleQuad, particleQuadIndex, particleInstances, particleConstants; private int particleInstanceCapacity; private long particleUploadedSequence = -1; private ObjectStore? particleUploadedStore; private readonly Dictionary<int, BlendState> particleBlendStates = new(); public int ParticleSystemsDrawn, ParticleRowsDrawn, SimpleLightsPerFrame;
    private VertexShader? effectVertexShader; private PixelShader? effectPixelShader; private InputLayout? effectLayout; private Buffer? effectVertices, effectConstants; private int effectVertexCapacity; private long effectUploadedSequence = -1; private ObjectStore? effectUploadedStore; private readonly Dictionary<int, BlendState> effectBlendStates = new(); private RasterizerState? effectCullNone, effectCullBack, effectCullFront, effectOffsetNone, effectOffsetBack, effectOffsetFront; private SamplerState? effectWrap; public int EffectMeshesDrawn, EffectVerticesDrawn;
    // Map parts hidden as the browser's map pass hides them (sourceDrawParts): replaced scenario placements (destroyed crates such as
    // fusion coils, crates and scenery presented as world models), invisible light quads, goal markers outside their game types.
    // Sticky: the last set a post carried.
    private HashSet<int> mapHidden = new(); public int MapPartsHidden;
    // Scenario objects left in the map pass (device machines and controls: shutter doors, tunnel doors, door signs, buttons) are
    // objects in the game, lit from the object probe cache (halo3.dll 28c2c4), never a lightmap route; scene.json gives them no
    // probe. The page samples one object probe per placement (slice/scenario-object-probes.js) and sends {scene part index ->
    // 48-float packet: 40 SH floats, direction,1, intensity,1} = the authored single-probe layout. Kept apart from postPending so
    // a newer post without the list cannot drop it; re-applied whenever the scene object changes.
    private LightingHistory? lightingHistoryPending;
    private Dictionary<int, float[]>? scenarioProbesPending; private Dictionary<int, float[]> scenarioProbes = new(); private Scene? scenarioProbesScene;
    public int ScenarioProbeParts; private const int ScenarioProbeBase = 1 << 20, SkyProbeBase = ScenarioProbeBase - 256;
    private void ApplyScenarioProbes(Scene s)
    {
        scenarioProbesScene = s; int bound = 0;
        foreach (var part in s.Parts)
        {
            if (scenarioProbes.TryGetValue(part.SourceIndex, out var packet)) { int index = ScenarioProbeBase + part.SourceIndex; s.Probes[index] = packet; part.SingleProbe = index; bound++; }
            else if (part.SingleProbe >= ScenarioProbeBase) { s.Probes.Remove(part.SingleProbe); part.SingleProbe = -1; }
        }
        ScenarioProbeParts = bound;
    }
    // Device machines (the Last Resort wheel and gates, Standoff shutter and tunnel doors, The Pit fans and targets, campaign doors)
    // are baked into the map's vertex stream at their default pose. The page poses them from the film's device states
    // (slice/native-machine-scene.js) into its own WebGL copy, which this renderer never draws, so here they never moved. The page
    // now sends: machineRanges, once per scene = each bound vertex range and the nodes its vertices follow (rigid: one node per
    // vertex; skinned: four weighted nodes); machinePoses = per range its node matrices for the current tick (new vertex = matrix
    // x baked vertex), or none for the baked pose. The arithmetic below is the page's (update() rigid loop and skinRange): doubles
    // until the float store, normals and tangent frames through the inverse-transpose (rigid) or the blended 3x3 (skinned).
    // The baked values are read from the scene's own vertex and tangent files; only the ranges' bytes are rewritten.
    private sealed class MachineRange { public int First, Count, NodeCount; public bool Skinned, HasTangents; public int[]? Nodes; public float[]? Weights, Original, Tangents; public double[]? Wanted, Applied; }
    private sealed class MachineSet { public int Key, VertexCount; public MachineRange[] Ranges = Array.Empty<MachineRange>(); public Scene? Scene; }
    private MachineSet? machinesPending, machines, machinesRestore; private int machinePosesKey; private Dictionary<int, double[]?>? machinePosesPending;
    public int MachineRangesBound, MachineRangesPosed, MachineUploads; public string? MachineError;
    private static MachineSet ParseMachineRanges(JsonElement e)
    {
        var set = new MachineSet { Key = e.TryGetProperty("key", out var k) && k.ValueKind == JsonValueKind.Number ? k.GetInt32() : 0, VertexCount = e.TryGetProperty("vertexCount", out var vc) && vc.ValueKind == JsonValueKind.Number ? vc.GetInt32() : 0 };
        var list = new List<MachineRange>();
        if (e.TryGetProperty("ranges", out var ranges) && ranges.ValueKind == JsonValueKind.Array)
            foreach (var re in ranges.EnumerateArray())
            {
                int I(string name) => re.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : -1;
                bool B(string name) => re.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;
                var r = new MachineRange { First = I("first"), Count = I("count"), NodeCount = I("nodeCount"), Skinned = B("skinned"), HasTangents = B("tangents") };
                if (re.TryGetProperty("nodes", out var ne) && ne.ValueKind == JsonValueKind.Array) { var n = new List<int>(); foreach (var v in ne.EnumerateArray()) n.Add(v.ValueKind == JsonValueKind.Number ? v.GetInt32() : -1); r.Nodes = n.ToArray(); }
                if (re.TryGetProperty("weights", out var we) && we.ValueKind == JsonValueKind.Array) r.Weights = Floats(we);
                int nodeCount = r.NodeCount;
                bool valid = r.First >= 0 && r.Count > 0 && nodeCount > 0 && (long)r.First + r.Count <= set.VertexCount
                    && (r.Skinned ? r.Nodes != null && r.Weights != null && r.Nodes.Length == r.Count * 4 && r.Weights.Length == r.Count * 4 && Array.TrueForAll(r.Weights, w => w >= 0 && !float.IsNaN(w) && !float.IsInfinity(w)) : r.Nodes == null ? nodeCount == 1 : r.Nodes.Length == r.Count)
                    && (r.Nodes == null || Array.TrueForAll(r.Nodes, n => n >= 0 && n < nodeCount));
                if (!valid) throw new IOException("Machine range " + list.Count + " malformed");
                list.Add(r);
            }
        set.Ranges = list.ToArray(); return set;
    }
    private static float[] ReadMachineFloats(FileStream file, long offset, int floats)
    {
        var bytes = new byte[floats * 4]; file.Seek(offset, SeekOrigin.Begin); int read = 0;
        while (read < bytes.Length) { int n = file.Read(bytes, read, bytes.Length - read); if (n <= 0) throw new IOException("Machine range outside the scene stream"); read += n; }
        var values = new float[floats]; System.Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length); return values;
    }
    private static bool SameMachinePose(double[]? a, double[]? b)
    {
        if (ReferenceEquals(a, b)) return true; if (a == null || b == null || a.Length != b.Length) return false;
        for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false; return true;
    }
    // three.js Matrix3.getNormalMatrix(m): the upper 3x3, inverted by cofactors (zero when singular), transposed.
    private static void MachineNormalMatrix(double[] m, int at, double[] o, int to)
    {
        double n11 = m[at], n21 = m[at + 1], n31 = m[at + 2], n12 = m[at + 4], n22 = m[at + 5], n32 = m[at + 6], n13 = m[at + 8], n23 = m[at + 9], n33 = m[at + 10];
        double t11 = n33 * n22 - n32 * n23, t12 = n32 * n13 - n33 * n12, t13 = n23 * n12 - n22 * n13, det = n11 * t11 + n21 * t12 + n31 * t13;
        if (det == 0) { for (int i = 0; i < 9; i++) o[to + i] = 0; return; }
        double inv = 1 / det;
        o[to] = t11 * inv; o[to + 3] = (n31 * n23 - n33 * n21) * inv; o[to + 6] = (n32 * n21 - n31 * n22) * inv;
        o[to + 1] = t12 * inv; o[to + 4] = (n33 * n11 - n31 * n13) * inv; o[to + 7] = (n31 * n12 - n32 * n11) * inv;
        o[to + 2] = t13 * inv; o[to + 5] = (n21 * n13 - n23 * n11) * inv; o[to + 8] = (n22 * n11 - n21 * n12) * inv;
    }
    // The posed vertex (8 floats) and tangent-frame (6 floats) values of a range; pose = NodeCount x 16 column-major elements.
    private static void PoseMachineRange(MachineRange r, double[] pose, float[] v, float[]? t)
    {
        var src = r.Original!; var ts = r.Tangents; int count = r.Count;
        if (r.Skinned)
        {
            var m = new double[16]; var nodes = r.Nodes!; var weights = r.Weights!;
            void Vec(float[] a, int o, float[] b, int q) { double x = a[o], y = a[o + 1], z = a[o + 2], X = m[0] * x + m[4] * y + m[8] * z, Y = m[1] * x + m[5] * y + m[9] * z, Z = m[2] * x + m[6] * y + m[10] * z, l = Math.Sqrt(X * X + Y * Y + Z * Z); if (l == 0) l = 1; b[q] = (float)(X / l); b[q + 1] = (float)(Y / l); b[q + 2] = (float)(Z / l); }
            for (int i = 0; i < count; i++)
            {
                Array.Clear(m, 0, 16);
                for (int q = 0; q < 4; q++) { double w = weights[i * 4 + q]; if (w == 0) continue; int b = nodes[i * 4 + q] * 16; for (int j = 0; j < 16; j++) m[j] += pose[b + j] * w; }
                int o = i * 8; double x = src[o], y = src[o + 1], z = src[o + 2];
                v[o] = (float)(m[0] * x + m[4] * y + m[8] * z + m[12]); v[o + 1] = (float)(m[1] * x + m[5] * y + m[9] * z + m[13]); v[o + 2] = (float)(m[2] * x + m[6] * y + m[10] * z + m[14]);
                Vec(src, o + 3, v, o + 3); v[o + 6] = src[o + 6]; v[o + 7] = src[o + 7];
                if (ts != null && t != null) { Vec(ts, i * 6, t, i * 6); Vec(ts, i * 6 + 3, t, i * 6 + 3); }
            }
            return;
        }
        var normal = new double[r.NodeCount * 9]; for (int n = 0; n < r.NodeCount; n++) MachineNormalMatrix(pose, n * 16, normal, n * 9);
        void Normal(float[] a, int o, float[] b, int q, int e) { double x = a[o], y = a[o + 1], z = a[o + 2], X = normal[e] * x + normal[e + 3] * y + normal[e + 6] * z, Y = normal[e + 1] * x + normal[e + 4] * y + normal[e + 7] * z, Z = normal[e + 2] * x + normal[e + 5] * y + normal[e + 8] * z, l = Math.Sqrt(X * X + Y * Y + Z * Z); double scale = 1 / (l == 0 || double.IsNaN(l) ? 1 : l); b[q] = (float)(X * scale); b[q + 1] = (float)(Y * scale); b[q + 2] = (float)(Z * scale); }
        for (int i = 0; i < count; i++)
        {
            int node = r.Nodes != null ? r.Nodes[i] : 0, e = node * 16, o = i * 8; double x = src[o], y = src[o + 1], z = src[o + 2], w = 1 / (pose[e + 3] * x + pose[e + 7] * y + pose[e + 11] * z + pose[e + 15]);
            v[o] = (float)((pose[e] * x + pose[e + 4] * y + pose[e + 8] * z + pose[e + 12]) * w); v[o + 1] = (float)((pose[e + 1] * x + pose[e + 5] * y + pose[e + 9] * z + pose[e + 13]) * w); v[o + 2] = (float)((pose[e + 2] * x + pose[e + 6] * y + pose[e + 10] * z + pose[e + 14]) * w);
            Normal(src, o + 3, v, o + 3, node * 9); v[o + 6] = src[o + 6]; v[o + 7] = src[o + 7];
            if (ts != null && t != null) { Normal(ts, i * 6, t, i * 6, node * 9); Normal(ts, i * 6 + 3, t, i * 6 + 3, node * 9); }
        }
    }
    private static void WriteMachineRange(DeviceContext ctx, Scene s, MachineRange r, double[]? pose)
    {
        float[] v = r.Original!; float[]? t = r.Tangents;
        if (pose != null) { v = new float[r.Count * 8]; t = r.Tangents != null ? new float[r.Count * 6] : null; PoseMachineRange(r, pose, v, t); }
        void Upload(float[] data, Buffer buffer, int stride)
        {
            var handle = System.Runtime.InteropServices.GCHandle.Alloc(data, System.Runtime.InteropServices.GCHandleType.Pinned);
            try { ctx.UpdateSubresource(new DataBox(handle.AddrOfPinnedObject(), 0, 0), buffer, 0, new ResourceRegion(r.First * stride, 0, 0, (r.First + r.Count) * stride, 1, 1)); } finally { handle.Free(); }
        }
        if (s.Vertices != null) Upload(v, s.Vertices, 32);
        if (t != null && s.Tangents != null && s.TangentsFile.Length > 0) Upload(t, s.Tangents, 24);
    }
    // Render thread, before the frame's map draws: the ranges whose wanted pose differs from the one in the scene's buffers.
    private void UpdateMachines(DeviceContext ctx, Scene s)
    {
        var old = machinesRestore; machinesRestore = null;
        if (old != null && ReferenceEquals(old.Scene, s)) foreach (var r in old.Ranges) if (r.Applied != null && r.Original != null) { WriteMachineRange(ctx, s, r, null); r.Applied = null; }
        var set = machines; if (set == null) { MachineRangesBound = MachineRangesPosed = 0; return; }
        if (!ReferenceEquals(set.Scene, s))
        {
            // A new scene object holds the baked values again; the ranges are read from its files and every wanted pose is re-applied.
            set.Scene = s; foreach (var r in set.Ranges) { r.Applied = null; r.Original = null; r.Tangents = null; }
            if (set.VertexCount != s.VertexCount) MachineError = "Machine ranges are for another scene (" + set.VertexCount + " vertices, scene " + s.VertexCount + ")";
            else
                try
                {
                    using var vf = File.OpenRead(s.VerticesFile); using var tf = s.TangentsFile.Length > 0 ? File.OpenRead(s.TangentsFile) : null;
                    foreach (var r in set.Ranges) { r.Original = ReadMachineFloats(vf, (long)r.First * 32, r.Count * 8); r.Tangents = r.HasTangents && tf != null ? ReadMachineFloats(tf, (long)r.First * 24, r.Count * 6) : null; }
                    MachineError = null;
                }
                catch (Exception ex) { MachineError = ex.Message; foreach (var r in set.Ranges) { r.Original = null; r.Tangents = null; } }
        }
        int bound = 0, posed = 0;
        foreach (var r in set.Ranges)
        {
            if (r.Original == null) continue; bound++;
            if (!SameMachinePose(r.Wanted, r.Applied)) { WriteMachineRange(ctx, s, r, r.Wanted); r.Applied = r.Wanted; MachineUploads++; }
            if (r.Applied != null) posed++;
        }
        MachineRangesBound = bound; MachineRangesPosed = posed;
    }
    private VertexShader? blurVertexShader; private PixelShader? blurPixelShader, staticAlphaShader; private Buffer? blurConstants; private BlendState? alphaOnlyBlend; private Texture2D? blurSource; private ShaderResourceView? blurSourceView;
    // Distortion (equipment bubble shield shell, PARTICLE_FLAG.distortion 4096): the rows' UV offsets into an RG16F target, applied by Displace / the blur.
    private VertexShader? distortVertexShader, distortSpriteVertexShader; private PixelShader? distortPixelShader, displacePixelShader; private BlendState? distortBlend; private Texture2D? distortTarget; private RenderTargetView? distortTargetView; private ShaderResourceView? distortResource; private bool distortionDrawn; public int DistortionRowsDrawn, DistortionApplied, SpriteDistortionRows;
    private Matrix blurCurrent, blurPrevious; private bool blurHaveCurrent, blurHavePrevious; private int blurSeq = -1; public int MotionBlurApplied;
    private VertexShader? fogVertexShader; private PixelShader? fogPixelShader; private Buffer? fogConstants; private BlendState? fogBlend; public int PatchyFogDraws; private long fogCountFrame = -1;
    // Weapon viewfinder (ZCamera) image per view size (ScopePass) and the one bound for the view being drawn; null outside a view's
    // first-person draws.
    private PixelShader? scopePixelShader; private Buffer? scopeConstants; private readonly Dictionary<long, (Texture2D texture, RenderTargetView view, ShaderResourceView resource)> scopeTargets = new(); private ShaderResourceView? scopeImage; public int ScopePasses, ScopePassesDrawn;
    private VertexShader? flareVertexShader, flareBoxVertexShader; private PixelShader? flarePixelShader; private InputLayout? flareBoxLayout; private Buffer? flareConstants, flareBoxVertices; private BlendState? flareBlend; private DepthStencilState? flareNoDepth; private int lensFlareBoxCapacity, flareQueriedSeq = -1;
    private readonly List<FlareBatch> flareBatches = new(); private readonly Stack<Query> flareQueryPool = new(); private object? lensFlareResult; private readonly Dictionary<int, int> tileFlareQueried = new(); private readonly Dictionary<int, object> tileFlareResults = new(); private long flareCountFrame = -1; private Scene? flareScene; public int LensFlareDraws, LensFlareTests, LensFlareResults;
    private struct FlareConstants { public Matrix View, Projection; public Vector4 CenterRotation, FlareScale, OriginBounds, Tint, Modulation, Options; }
    private VertexShader? shieldVertexShader; private PixelShader? shieldPixelShader; private InputLayout? shieldLayout; private BlendState? shieldBlend; public int ShieldDrawsPerFrame, ShieldDrawsDrawn;
    private Buffer? objectDrawConstants, objectMaterialConstants, objectTerrainConstants, boneBuffer; private ShaderResourceView? boneView; private int boneCapacity;
    private RasterizerState? cullBackCW, cullFrontCCW, cullFrontCW; public int ObjectDrawsPerFrame;
    // Object pipeline states by three's material inputs (object-bindless-pass draws: blending for transparent draws, depth
    // write / function, polygon offset on the cull state), created on first use and kept with the device.
    private readonly Dictionary<(int, int, int, int, int, int, bool), BlendState> objectBlendStates = new();
    private readonly Dictionary<(bool, int), DepthStencilState> objectDepthStates = new();
    private readonly Dictionary<(int, float, float), RasterizerState> objectRasterStates = new();
    private Scene? scene; private Task? loading; private string? loadingDirectory;
    // Which map the open page asked for. The host outlives every film page and keeps the last map's scene, so a film on the same map
    // needs no reload. A navigation takes the claim away (ReleaseSceneClaim) and only the new page's renderer-enable gives it back:
    // until then nothing of the kept scene is drawn or lights an object. A page that asks for another map drops the kept scene at once
    // (LoadScene), also when its map has no prepared scene yet (UnloadScene). Before 12-15 the old scene stayed until the next one was
    // read, so a film whose map was still being prepared showed its players on the previous film's map.
    private bool sceneClaimed; private int sceneLoad;
    // A whole picture of the page that holds the claim has been taken. Its first message is usually the exposure seed, which is measured
    // and then undone: the state it returns to was the previous page's (its camera, objects and HUD over the new map, seen in the app 12-15).
    private bool pagePictureTaken;
    private Scene? drawnScene; private volatile Scene? presentedScene;
    // The claimed map is loaded and has been on the swap chain (the host shows the view only then).
    public bool SceneShown { get { lock (gate) return sceneClaimed && scene != null && Status == "ready" && ReferenceEquals(presentedScene, scene); } }
    public void ReleaseSceneClaim()
    {
        lock (gate)
        {
            sceneClaimed = false; presentedScene = null; pagePictureTaken = false;
            // What the page that left had on screen. The next page's first object packet starts a new store itself (reset).
            retiredStores.Add(objects); objects = new ObjectStore();
            cameraPending = false; postPending = null; normalPost = null; provisionalPending = false; provisionalTaken.Set(); normalSinceIntake = false; holdUntil = 0; lightingHistoryPending = null;
            // Keyed by the old map's part indices.
            mapHidden = new HashSet<int>(); scenarioProbesPending = null; scenarioProbes = new(); scenarioProbesScene = null;
        }
        Invalidate();
    }
    public void UnloadScene() { lock (gate) { DropScene(); Status = device == null ? "idle" : "attached"; } Invalidate(); }
    // Under the state lock. The scene itself is disposed by the frame thread, after the draw that may still use it.
    private void DropScene()
    {
        sceneLoad++; loading = null; loadingDirectory = null; presentedScene = null;
        if (scene != null) { retiredScenes.Add(scene); scene = null; }
        lighting = null; lightingResources = null; lightingLoad = null; lightingDirectory = null; LightingState = "idle"; lightingError = null;
    }
    private int width = 1, height = 1; private bool resizePending;
    private Thread? thread; private volatile bool running;
    private Matrix view = Matrix.Identity, projection = Matrix.Identity; private Vector3 eye; private double clock; private float exposure = 1;
    // A view of the presentation (multi-view, 11-22): its rect in back-buffer pixels, camera, exposure, whether it is the main
    // view (HUD, meter, first-person draws) and the actors it hides (a tile hides its own player's body).
    public sealed class ViewParams { public int X, Y, W, H; public Matrix View = Matrix.Identity, Projection = Matrix.Identity; public Vector3 Eye; public float Exposure = float.NaN, Alternate = float.NaN; public bool Main = true; public HashSet<int>? HideActors; public string? Player; public bool FirstPerson; public int Track = -1;
        // A tile's damage / shield screen flash this presentation (renderer-present views[].flash {blend, color}; damage-response.js
        // screenFlashPass: blend mode of the 180277D38 table, byte-truncated colour): drawn over the tile's HUD. 0 = none.
        public int FlashBlend; public Vector4 FlashColor;
        // A tile's own final-composite terms (its area screen effects at its own eye, slice/native-tile-screen-effects.js): hue columns
        // and contrast; absent = the main view's (post). The composite pass redraws the tile's cell with them (scissored).
        public bool HasComposite; public Vector4 Hue0, Hue1, Hue2; public float Contrast = 1;
        // A tile's own patchy fog constants (views[].patchyFog, local-scene.js patchyFogTilePlan: the 92-float plan for its camera); null = none.
        public float[]? PatchyFog;
        // A tile's own lens flare plan (views[].lensFlares, local-scene.js lensFlareTilePlan): seq, illumExposure, draws, boxes; null = none.
        public int FlareSeq = -1; public float FlareIllum = 1; public float[]? FlareDraws, FlareBoxes; }
    // Tile players' first-person pictures (renderer-fp), one store per player id; drawn into the player's tile after its world.
    private readonly Dictionary<string, ObjectStore> fpStores = new();
    // The latest first-person frame per player (pinned in the shared FP store "fp"), drawn in that player's tile.
    private readonly Dictionary<string, ObjectFrame> fpFrames = new();
    // The latest HUD picture per tile player (renderer-hud {player}, pinned in the HUD store), drawn in that player's cell; tileHudDraw =
    // the intake's copy for the draw.
    private readonly Dictionary<string, HudFrame> hudFrames = new(); private readonly List<HudFrame> drawingTileHud = new(); private readonly Dictionary<string, HudFrame> tileHudDraw = new(); public int TileHudLayersDrawn;
    // The tiles' shield meter widgets, every presentation (renderer-present tileShield, preview.js nativeTileShieldPacket): one HUD frame in the
    // HUD store with a layer range per tile player, drawn in each cell over that player's (rotation-old) HUD picture, which leaves them out.
    private long hudUploadLimit = long.MaxValue; private HudFrame? tileShieldFrame, tileShieldDrawing; public int TileShieldLayersDrawn;
    // The intake's copies of the FP store and the pinned FP frames for the draw (the UI thread replaces or releases them under the lock).
    private ObjectStore? fpDrawStore; private ObjectFrame? fpDrawCurrent; private readonly Dictionary<string, ObjectFrame> fpDraw = new();
    // Rig pictures (host-posed tile arms, 11-23): a tile player's first-person draw rows pinned by track (renderer-fp {picture, track});
    // a pose packet (renderer-fp {rigPoses, tracks}) composes the "fp" store's current frame from them (UI thread only).
    private readonly Dictionary<int, ObjectFrame> fpPictures = new(); private readonly Dictionary<int, List<ObjectFrame>> fpPicturesPrior = new(); private const int PicturePriorKeep = 2;
    private void ClearPicturePriors() { foreach (var list in fpPicturesPrior.Values) foreach (var f in list) f.Pinned = false; fpPicturesPrior.Clear(); }
    private int fpComposedTracks, fpComposedRows, fpComposeMissing; private double fpComposeMs;
    // Tile arms gaps (11-25 diagnostics, "five tiles lose their weapons at once while the composed frame is whole"): DrawObjects counts
    // why a first-person call's rows for the view's track were not drawn; the tile loop logs a live tile whose arms drew nothing
    // (no FP frame, or rows that were skipped), and a tile whose rows vanished after drawing (renderer-status fpGaps, last 64).
    private struct FpDrawDiag { public int TrackRows, Geometry, Range, Material, Camo, Shield, Camera; }
    private FpDrawDiag fpDrawDiag; private readonly Dictionary<string, int> fpLastDrawn = new(); private readonly Queue<object> fpGapLog = new(); private long fpGapCount; private object? fpGapLast;
    private object[] FpGapSnapshot() { lock (fpGapLog) return fpGapLog.ToArray(); }
    private void NoteTileFp(ViewParams vp, ObjectFrame? fpFrame, bool pinned, int fpDrawn, bool attempted)
    {
        var player = vp.Player!; int before = fpLastDrawn.TryGetValue(player, out var b) ? b : -1; fpLastDrawn[player] = fpDrawn;
        var dd = attempted ? fpDrawDiag : default;
        // A tile with rows for its track that drew none, or one that drew last frame and has no rows now (lost, not a death or a skip upstream).
        if (fpDrawn > 0 || !(dd.TrackRows > 0 || before > 0)) return;
        var entry = new { frame = Frames, clock = pendingClock, player, track = vp.Track, before, pinned, attempted, cameraSet, sequence = fpFrame?.Sequence ?? -1, frameRows = fpFrame?.DrawCount ?? -1,
            cameras = fpFrame?.CameraCount ?? -1, bones = fpFrame?.BoneCount ?? -1, trackRows = dd.TrackRows, geometry = dd.Geometry, range = dd.Range, material = dd.Material, camo = dd.Camo, shield = dd.Shield,
            composed = fpComposedTracks, composedRows = fpComposedRows, composeMissing = fpComposeMissing };
        lock (fpGapLog) { fpGapCount++; fpGapLast = entry; fpGapLog.Enqueue(entry); while (fpGapLog.Count > 64) fpGapLog.Dequeue(); }
    }
    // Tile arms visibility (11-26 diagnostics, "drawn but hidden": a recorded frame showed a tile without its gun while every FP draw
    // was issued): two occlusion queries per tile FP call, the rows' pixels with the depth test off (on screen at all) and as drawn
    // (visible). Read back a few frames later; a tile whose visible pixels collapse is logged with its cameras (renderer-status fpHidden).
    private bool fpProbeNoDepth; private static readonly bool FpDiagnostics = Environment.GetEnvironmentVariable("MCC_FP_DIAG") == "1"; private readonly Stack<Query> fpVisPool = new();
    private sealed class FpVisPending { public Query Probe = null!, Drawn = null!; public long Frame; public double Clock; public string Player = ""; public int Track, Rows, Camera, W, H; public long Sequence, WorldSequence; public float EyeDelta, TileNear, TileFar, FpNear, FpFar; }
    private readonly List<FpVisPending> fpVisPending = new(); private readonly Dictionary<string, long> fpVisLastDrawn = new();
    private readonly Queue<object> fpHiddenLog = new(), fpVisLog = new(); private long fpHiddenCount; private object? fpHiddenLast;
    private object[] FpHiddenSnapshot() { lock (fpHiddenLog) return fpHiddenLog.ToArray(); }
    private object[] FpVisSnapshot() { lock (fpHiddenLog) return fpVisLog.ToArray(); }
    private static (float near, float far) NearFar(Matrix p) { float a = p.M33, b = p.M43; return (Math.Abs(a - 1) > 1e-9f ? b / (a - 1) : float.NaN, Math.Abs(a + 1) > 1e-9f ? b / (a + 1) : float.NaN); }
    // Per pose packet (11-26 diagnostics): each composed track's bones written vs its picture's, and how far its skinning translations
    // and row origins sit from its own camera (renderer-status full fpComposeLog, joined to fpHiddenLog by sequence).
    private readonly Queue<object> fpComposeLog = new();
    private object[] FpComposeSnapshot() { lock (fpHiddenLog) return fpComposeLog.ToArray(); }
    private void NoteCompose(ObjectFrame frame, List<ComposeTrack> list, Dictionary<int, int> written, int skipped, int missing, JsonElement root, Dictionary<int, int> degenerate, Dictionary<int, object> degenerateSample)
    {
        var tracks = new List<object>();
        foreach (var c in list)
        {
            float eyeX = float.NaN, eyeY = float.NaN, eyeZ = float.NaN; int ci = 1 + 2 * c.Index;
            if (ci < frame.CameraCount) { var vf = new float[16]; Array.Copy(frame.Cameras[ci], 0, vf, 0, 16); var e = Matrix.Invert(new Matrix(vf)).TranslationVector; eyeX = e.X; eyeY = e.Y; eyeZ = e.Z; }
            var eye = new Vector3(eyeX, eyeY, eyeZ); var dists = new List<float>(); int nan = 0, pb = c.Picture.BoneCount;
            for (int b = c.BoneOffset; b < c.BoneOffset + pb && (b + 1) * 64 <= frame.Bones.Length && b < frame.BoneCount; b++)
            {
                float x = BitConverter.ToSingle(frame.Bones, b * 64 + 48), y = BitConverter.ToSingle(frame.Bones, b * 64 + 52), z = BitConverter.ToSingle(frame.Bones, b * 64 + 56);
                if (float.IsNaN(x) || float.IsNaN(y) || float.IsNaN(z)) { nan++; continue; } dists.Add(Vector3.Distance(new Vector3(x, y, z), eye));
            }
            dists.Sort(); float rowMax = 0; int rows = 0;
            for (int i = 0; i < frame.DrawCount; i++)
            {
                int at = i * ObjectDrawBytes; if (BitConverter.ToInt32(frame.Draws, at + 117 * 4) != c.Track) continue; rows++;
                var p = new Vector3(BitConverter.ToSingle(frame.Draws, at + 20 * 4), BitConverter.ToSingle(frame.Draws, at + 21 * 4), BitConverter.ToSingle(frame.Draws, at + 22 * 4));
                rowMax = Math.Max(rowMax, Vector3.Distance(p, eye));
            }
            tracks.Add(new { t = c.Track, i = c.Index, off = c.BoneOffset, pb, gen = c.Picture.PictureGeneration, pseq = c.Picture.Sequence, w = written.TryGetValue(c.Track, out var wn) ? wn : 0, rows,
                med = dists.Count > 0 ? (float)Math.Round(dists[dists.Count / 2], 3) : -1, max = dists.Count > 0 ? (float)Math.Round(dists[dists.Count - 1], 3) : -1, nan, rowMax = (float)Math.Round(rowMax, 3), deg = degenerate.TryGetValue(c.Track, out var dg) ? dg : 0, degSample = degenerateSample.TryGetValue(c.Track, out var ds) ? ds : null });
        }
        var entry = new { seq = frame.Sequence, clock = root.TryGetProperty("clock", out var ck) && ck.ValueKind == JsonValueKind.Number ? ck.GetDouble() : -1, bones = frame.BoneCount, cams = frame.CameraCount, rows = frame.DrawCount, skipped, missing, tracks };
        lock (fpHiddenLog) { fpComposeLog.Enqueue(entry); while (fpComposeLog.Count > 600) fpComposeLog.Dequeue(); }
    }
    private Query FpVisQuery(Device dev) => fpVisPool.Count > 0 ? fpVisPool.Pop() : new Query(dev, new QueryDescription { Type = QueryType.Occlusion, Flags = QueryFlags.None });
    private void PollFpVis(DeviceContext ctx)
    {
        int done = 0;
        foreach (var p in fpVisPending)
        {
            if (!ctx.GetData(p.Probe, AsynchronousFlags.DoNotFlush, out long probe) || !ctx.GetData(p.Drawn, AsynchronousFlags.DoNotFlush, out long drawn)) break;
            done++; fpVisPool.Push(p.Probe); fpVisPool.Push(p.Drawn);
            long last = fpVisLastDrawn.TryGetValue(p.Player, out var l) ? l : -1; fpVisLastDrawn[p.Player] = drawn;
            var row = new { p.Frame, clock = Math.Round(p.Clock, 2), p.Player, p.Track, p.Rows, probe, drawn };
            bool hidden = p.Rows > 0 && last > 400 && drawn * 4 < last;
            lock (fpHiddenLog)
            {
                fpVisLog.Enqueue(row); while (fpVisLog.Count > 4096) fpVisLog.Dequeue();
                if (hidden)
                {
                    var entry = new { p.Frame, clock = p.Clock, p.Player, p.Track, p.Rows, probe, drawn, last, p.Camera, p.Sequence, p.WorldSequence, p.W, p.H, eyeDelta = p.EyeDelta, tileNear = p.TileNear, tileFar = p.TileFar, fpNear = p.FpNear, fpFar = p.FpFar };
                    fpHiddenCount++; fpHiddenLast = entry; fpHiddenLog.Enqueue(entry); while (fpHiddenLog.Count > 256) fpHiddenLog.Dequeue();
                }
            }
        }
        if (done > 0) fpVisPending.RemoveRange(0, done);
        // Never let a stuck query grow the list without bound.
        while (fpVisPending.Count > 512) { fpVisPending[0].Probe.Dispose(); fpVisPending[0].Drawn.Dispose(); fpVisPending.RemoveAt(0); }
    }
    private List<ViewParams>? pendingViews, views; private bool viewsPending;
    // The grid layout number of the views (renderer-present viewsLayout, multi-view.js layoutSeq): the latest received and the one drawn.
    // An overlay of another layout waits (pendingOverlayItems) until views of its layout are taken for a draw, so the cells' frames and
    // labels change with the tile pictures (11-24: an overlay applied at once framed black cells for the 30-200 ms the views lagged).
    private long? pendingViewsLayout, viewsLayout; private OverlayItem[]? pendingOverlayItems; private long pendingOverlayLayout; public int OverlayDeferred; private Vector4 meterRect = new Vector4(0, 0, 1, 1);
    public const int DrawFlagHiddenMain = 64, DrawFlagFirstPersonOnly = 128, DrawFlagCamouflaged = 256, DrawFlagShield = 512;
    // The presentation's views (renderer-present "views"; absent = one full-window view with the frame's camera).
    // points: renderer-present anchorPoints (preview.js nativeTileAnchorPoints, flat [key, x, y, z, ...]): the tile labels' players' head
    // points of this picture, taken with the views; an anchor with a follow key (anchor float 5) is projected at its key's point.
    public void SetViews(JsonElement e, long? layout = null, JsonElement points = default)
    {
        Dictionary<int, Vector3>? follow = null;
        if (points.ValueKind == JsonValueKind.Array)
        {
            var f = Floats(points);
            for (int i = 0; i + 3 < f.Length; i += 4)
            {
                int key = (int)f[i]; if (key <= 0 || float.IsNaN(f[i + 1]) || float.IsInfinity(f[i + 1]) || float.IsNaN(f[i + 2]) || float.IsInfinity(f[i + 2]) || float.IsNaN(f[i + 3]) || float.IsInfinity(f[i + 3])) continue;
                (follow ??= new Dictionary<int, Vector3>())[key] = new Vector3(f[i + 1], f[i + 2], f[i + 3]);
            }
        }
        var list = ParseViews(e);
        lock (gate) { pendingViews = list; pendingViewsLayout = list != null ? layout : null; pendingAnchorPoints = list != null ? follow : null; viewsPending = true; }
    }
    private List<ViewParams>? ParseViews(JsonElement e)
    {
        List<ViewParams>? list = null;
        if (e.ValueKind == JsonValueKind.Array)
        {
            list = new List<ViewParams>();
            foreach (var v in e.EnumerateArray())
            {
                if (v.ValueKind != JsonValueKind.Object) continue;
                var r = v.TryGetProperty("rect", out var re) ? Floats(re) : Array.Empty<float>(); var vm = v.TryGetProperty("view", out var ve) ? Floats(ve) : Array.Empty<float>(); var pm = v.TryGetProperty("projection", out var pe) ? Floats(pe) : Array.Empty<float>(); var pos = v.TryGetProperty("position", out var po) ? Floats(po) : Array.Empty<float>();
                if (r.Length < 4 || vm.Length != 16 || pm.Length != 16) continue;
                var p = new ViewParams { X = (int)Math.Round(r[0]), Y = (int)Math.Round(r[1]), W = (int)Math.Round(r[2]), H = (int)Math.Round(r[3]), View = new Matrix(vm), Projection = new Matrix(pm), Eye = pos.Length >= 3 ? new Vector3(pos[0], pos[1], pos[2]) : Vector3.Zero, Main = v.TryGetProperty("main", out var mn) && mn.ValueKind == JsonValueKind.True };
                if (v.TryGetProperty("exposure", out var ex) && ex.ValueKind == JsonValueKind.Number) { var f = (float)ex.GetDouble(); if (f > 0 && !float.IsNaN(f)) p.Exposure = f; }
                if (v.TryGetProperty("alternate", out var al) && al.ValueKind == JsonValueKind.Number) { var f = (float)al.GetDouble(); if (f > 0 && !float.IsNaN(f)) p.Alternate = f; }
                if (v.TryGetProperty("player", out var pl) && pl.ValueKind == JsonValueKind.String) { var ps = pl.GetString(); if (!string.IsNullOrEmpty(ps)) p.Player = ps; }
                if (v.TryGetProperty("track", out var tr) && tr.ValueKind == JsonValueKind.Number) p.Track = tr.GetInt32();
                if (!p.Main && v.TryGetProperty("flash", out var fl) && fl.ValueKind == JsonValueKind.Object && fl.TryGetProperty("blend", out var fb) && fb.ValueKind == JsonValueKind.Number && fl.TryGetProperty("color", out var fcol))
                { var c = Floats(fcol); if (c.Length >= 4 && Array.TrueForAll(c, x => !float.IsNaN(x) && !float.IsInfinity(x))) { p.FlashBlend = fb.GetInt32(); p.FlashColor = new Vector4(c[0], c[1], c[2], c[3]); } }
                if (!p.Main && v.TryGetProperty("lensFlares", out var vlf) && vlf.ValueKind == JsonValueKind.Object && vlf.TryGetProperty("seq", out var vls) && vls.ValueKind == JsonValueKind.Number)
                { p.FlareSeq = vls.GetInt32(); p.FlareIllum = vlf.TryGetProperty("illumExposure", out var vli) && vli.ValueKind == JsonValueKind.Number ? (float)vli.GetDouble() : 1; p.FlareDraws = vlf.TryGetProperty("draws", out var vld) ? Floats(vld) : Array.Empty<float>(); p.FlareBoxes = vlf.TryGetProperty("boxes", out var vlb) ? Floats(vlb) : Array.Empty<float>(); }
                if (!p.Main && v.TryGetProperty("patchyFog", out var vf) && vf.ValueKind == JsonValueKind.Array) { var ff = Floats(vf); if (ff.Length == 92 && Array.TrueForAll(ff, x => !float.IsNaN(x) && !float.IsInfinity(x))) p.PatchyFog = ff; }
                if (!p.Main && v.TryGetProperty("composite", out var vc) && vc.ValueKind == JsonValueKind.Object && vc.TryGetProperty("hueColumns", out var vh))
                {
                    var hf = Floats(vh); var ct = vc.TryGetProperty("contrast", out var vct) && vct.ValueKind == JsonValueKind.Number ? (float)vct.GetDouble() : 1f;
                    if (hf.Length >= 12 && Array.TrueForAll(hf, x => !float.IsNaN(x) && !float.IsInfinity(x)) && ct > 0 && !float.IsInfinity(ct))
                    { p.HasComposite = true; p.Hue0 = new Vector4(hf[0], hf[1], hf[2], hf[3]); p.Hue1 = new Vector4(hf[4], hf[5], hf[6], hf[7]); p.Hue2 = new Vector4(hf[8], hf[9], hf[10], hf[11]); p.Contrast = ct; }
                }
                if (v.TryGetProperty("hideActors", out var ha) && ha.ValueKind == JsonValueKind.Array) { p.HideActors = new HashSet<int>(); foreach (var id in ha.EnumerateArray()) if (id.ValueKind == JsonValueKind.Number) p.HideActors.Add(id.GetInt32()); }
                list.Add(p);
            }
            if (list.Count == 0) list = null;
        }
        return list;
    }
    private Dictionary<int, Vector3>? pendingAnchorPoints, anchorPoints;
    private volatile bool cameraSet;
    // A view's draw exposure: a tile's own (slice/native-tile-exposure.js, its cell metered by the host) when it has one, else the
    // main view's (the post profile's); the alternate (self-illumination) exposure likewise.
    private float ViewExposure(ViewParams vp) { float main = post.Exposure > 0 && !float.IsNaN(post.Exposure) ? post.Exposure : exposure; return vp.Main || float.IsNaN(vp.Exposure) || vp.Exposure <= 0 ? main : vp.Exposure; }
    private float ViewAlternate(ViewParams vp) => vp.Main || float.IsNaN(vp.Alternate) || vp.Alternate <= 0 ? post.AlternateExposure : vp.Alternate;
    public string Status = "idle"; public long Frames; public double LastFrameMs; public int DrawsPerFrame; public int ViewsDrawn; public int FpDrawsPerFrame; public int RangeSkips; public string? FrameError; public int FrameErrors;

    public void Attach(IntPtr handle)
    {
        lock (gate)
        {
            hwnd = handle;
            var description = new SwapChainDescription
            {
                BufferCount = 2, ModeDescription = new ModeDescription(width, height, new Rational(60, 1), Format.B8G8R8A8_UNorm), IsWindowed = true, OutputHandle = handle,
                SampleDescription = new SampleDescription(1, 0), SwapEffect = SwapEffect.FlipDiscard, Usage = Usage.RenderTargetOutput, Flags = SwapChainFlags.None
            };
            Device.CreateWithSwapChain(DriverType.Hardware, DeviceCreationFlags.BgraSupport, new[] { FeatureLevel.Level_11_0 }, description, out device, out swapChain);
            context = device.ImmediateContext;
            using (var factory = swapChain.GetParent<Factory>()) factory.MakeWindowAssociation(handle, WindowAssociationFlags.IgnoreAll);
            try { CreateShaders(); CreateStates(); CreateTargets(); }
            catch (Exception e) { Status = "attach error: " + e.Message; return; }
            Status = "attached";
            running = true; thread = new Thread(Loop) { IsBackground = true, Name = "native-view", Priority = ThreadPriority.AboveNormal }; thread.Start(); StartWatchdog();
        }
    }
    public void Detach()
    {
        running = false; thread?.Join(2000); thread = null;
        lock (gate) { ReleaseTargets(); DropScene(); drawnScene = null; DisposeRetired(); DisposeDevice(); hwnd = IntPtr.Zero; Status = "detached"; }
    }
    public void Resize(int w, int h) { lock (gate) { if (w == pendingWidth && h == pendingHeight) return; pendingWidth = w; pendingHeight = h; resizePending = true; } Invalidate(); }
    // Draw on change (11-30). A frame is a function of its inputs (the packets, cameras, views, post settings, HUD and overlay
    // stores, the scene and its lighting, the window size): the loop draws and presents only after one of them changed and
    // otherwise keeps ticking for the intake and the asynchronous results (meter readbacks, occlusion queries), so a new picture
    // starts drawing as soon as it arrives instead of behind a redraw of the picture already on screen (All 8 on Guardian:
    // each redraw took two or three 240 Hz refreshes, so evenly arriving pictures were shown unevenly). The flip-model swap
    // chain keeps the last presented picture on screen. Every writer calls Invalidate after its change: the page's renderer
    // messages (App.cs, after the handler), the scene and lighting loaders, Resize. SkipIdentical=false restores the redraw of
    // every refresh ("renderer-pacing" {skipIdentical}).
    private int dirty = 1, forceDraws; private readonly AutoResetEvent wake = new(false); public volatile bool SkipIdentical = true; public long Drawn, Skipped, TexturePendingSkips; private bool wasSuspended;
    public void Invalidate() { Interlocked.Exchange(ref dirty, 1); wake.Set(); }
    // A provisional frame message (the page's exposure seed, preview.js nativeViewFrame provisional) is drawn for its meter request
    // only: its trial exposure never reaches the screen. Before 12-13 every one was presented: each new view (first person entry, a
    // seek, a player switch) showed up to three trial-exposure frames between the carried frame and the seeded one, a whole-picture
    // blink (and, in the grid, frames without tiles). After the draw the camera, views and post go back to the shown ones and the
    // frame is drawn again for the screen. The page sends hide=false with HaloPrototype.hiddenProvisional=false.
    // Held picture (12-13): the first frame of a new view while the film is stopped arrives with the old view's exposure (the page's
    // carried frame) and the seeded frame follows 70-110 ms later, a brightness step of up to 25%. The page marks the carried frame
    // with the time it may be held (hold, ms): the host takes its state and draws (the seed's meter needs its objects), but the
    // screen keeps the last picture until a shown message without hold arrives or the time is over.
    // Steady picture: the seed stands for the exposure MCC's continuous playback has at this tick, and that one does not answer a
    // short effect (halo3.dll 287288 moves the stops only when the whole delay window's targets agree). A hidden seed frame therefore
    // leaves out what short effects add to the picture: their particles (header flag 131072 = a looping effect, kept), the beams and
    // trails, the dynamic flares (their indices follow the map's) and the effect lights. With them a seek onto a detonation metered
    // the blast and the seed ran into the map's lowest exposure (Heretic 5736: 2.5 stops for MCC's 2.9). The page: steady.
    private bool steadyPending, steadyDraw;
    // Exposure cells (12-15, preview.js meterExposureViews): the viewed player's eye at earlier ticks as a grid of small views, drawn for
    // their meters only, in a loop of their own: that loop takes no camera, view, post or meter message (they stay pending for the next
    // one) and goes back to the shown state after it, so the grid can never reach the screen or a shown picture's meter.
    private List<ViewParams>? cellsPending; private readonly List<MeterRequest> cellMeters = new(); private double cellsClock; public long CellDraws;
    public object SetExposureCells(JsonElement e, List<(int resource, int sequence, float sensitivity, float[] rect)> meters, double atClock)
    {
        var list = ParseViews(e); if (list == null || meters.Count == 0) return new { cells = 0 };
        lock (gate) { cellsPending = list; cellsClock = atClock; cellMeters.Clear(); foreach (var m in meters) if (m.rect.Length >= 4) cellMeters.Add(new MeterRequest { ResourceId = m.resource, Sequence = m.sequence, Sensitivity = m.sensitivity, Rect = new Vector4(m.rect[0], m.rect[1], m.rect[2], m.rect[3]) }); }
        return new { cells = list.Count };
    }
    private bool provisionalPending, normalSinceIntake; private PostParameters? normalPost; private long holdUntil; public long HiddenDraws, HeldDraws;
    // A provisional frame is drawn by itself (12-17). The pending camera, post and provisional mark are one set that the next message
    // overwrites: a shown frame that arrived before the frame thread had taken the provisional one cleared the mark and put its own
    // post in place, and the seed's meter request was then measured on that shown frame (the carried exposure, not the seed's trial
    // one): the seed settled up to 1.4 stops off, or not, by how the messages fell (Assembly, first person entered while stopped).
    // A shown frame message therefore first lets the frame thread take a provisional that is still waiting (App.cs, before the
    // message is applied and before BeginPresent, which would hold the intake back): at most ProvisionalWaitMs, not while suspended.
    private readonly ManualResetEventSlim provisionalTaken = new(true); public long ProvisionalWaits, ProvisionalWaitTimeouts; public int ProvisionalWaitMs = 40;
    public void AwaitProvisionalIntake() { bool wait; lock (gate) wait = provisionalPending && !Suspended && ProvisionalWaitMs > 0; if (!wait) return; ProvisionalWaits++; Invalidate(); if (!provisionalTaken.Wait(ProvisionalWaitMs)) ProvisionalWaitTimeouts++; }
    public void SetProvisional(bool on, double holdMs = 0, bool steady = false) { lock (gate) { if (on) provisionalTaken.Reset(); provisionalPending = on; steadyPending = on && steady; if (!on) { normalSinceIntake = true; holdUntil = holdMs > 0 ? System.Diagnostics.Stopwatch.GetTimestamp() + (long)(Math.Min(holdMs, 500) / 1000 * System.Diagnostics.Stopwatch.Frequency) : 0; } } }
    // A picture reaches the host as one present message (objects, HUD, cameras, views) plus side streams with their own cadence
    // (tile arm poses, tile and page HUD packets, the grid overlay: about ten messages a picture, 11-30 run 2). A side stream's
    // change is drawn with the next picture; alone it draws only once it has waited SoftDrawMs (a stopped transport, where no
    // picture follows). Drawing each of them at once kept the loop busy, and a picture then waited behind those draws.
    private const double SoftDrawMs = 33; private long softVersion, softDrawnVersion, softSince;
    public void InvalidateSoft() { Interlocked.Increment(ref softVersion); Interlocked.CompareExchange(ref softSince, System.Diagnostics.Stopwatch.GetTimestamp(), 0); }
    // Whole presentations (11-30). A present message is applied in steps on the UI thread (the object frame is published, then the
    // HUD, the meter requests, the views and the camera), each under the state lock on its own, and the frame thread's intake
    // could fall between two of them: it then drew the new objects under the cameras of the picture before (a meter request, a
    // side stream's deadline or an earlier message had it drawing), and the whole picture one draw later. A camera that rides a
    // moving object (a vehicle seat) was a tick behind it for that draw. Between BeginPresent and EndPresent the intake takes
    // nothing and the frame thread waits; a present left open longer than PresentHoldMs (a handler that never ended) no longer holds it.
    private long presentOpenedAt; private bool heldForPresent; public long PresentHolds; private const double PresentHoldMs = 250;
    public void BeginPresent() { lock (gate) presentOpenedAt = System.Diagnostics.Stopwatch.GetTimestamp(); }
    public void EndPresent() { lock (gate) presentOpenedAt = 0; }
    // Pacing of the pictures on screen: the time between the presents of consecutive new object pictures and each picture's
    // time from its publication (ApplyObjects) to its present, the last 4096 of each.
    private readonly object paceGate = new(); private readonly float[] paceIntervals = new float[4096], paceLatency = new float[4096]; private int paceCount; private long paceShownSequence = -1, paceShownAt, paceDrawnBase, paceSkippedBase, paceSince = System.Diagnostics.Stopwatch.GetTimestamp();
    private void NotePresented(ObjectFrame frame)
    {
        if (frame.Sequence == paceShownSequence) return; long now = System.Diagnostics.Stopwatch.GetTimestamp();
        lock (paceGate)
        {
            if (paceShownSequence >= 0 && paceShownAt != 0) { int i = paceCount++ & 4095; paceIntervals[i] = (float)((now - paceShownAt) * 1000.0 / System.Diagnostics.Stopwatch.Frequency); paceLatency[i] = frame.Arrived != 0 ? (float)((now - frame.Arrived) * 1000.0 / System.Diagnostics.Stopwatch.Frequency) : float.NaN; }
            paceShownSequence = frame.Sequence; paceShownAt = now;
        }
    }
    private long paceCulledBase, paceCullTestedBase, paceObjectTicksBase, paceObjectCallsBase;
    public object Pacing(bool reset)
    {
        lock (paceGate)
        {
            int n = Math.Min(paceCount, 4096); var iv = new float[n]; Array.Copy(paceIntervals, iv, n); var la = paceLatency.Take(n).Where(v => !float.IsNaN(v)).ToArray(); Array.Sort(iv); Array.Sort(la);
            static double Q(float[] a, double p) => a.Length == 0 ? 0 : Math.Round(a[Math.Min(a.Length - 1, (int)(a.Length * p))], 2);
            double mean = n > 0 ? iv.Average() : 0, sd = n > 0 ? Math.Sqrt(iv.Select(v => (v - mean) * (v - mean)).Average()) : 0; long now = System.Diagnostics.Stopwatch.GetTimestamp();
            var result = new { skipIdentical = SkipIdentical, seconds = Math.Round((now - paceSince) / (double)System.Diagnostics.Stopwatch.Frequency, 2), drawn = Drawn - paceDrawnBase, skipped = Skipped - paceSkippedBase, pictures = n, presentHolds = PresentHolds, cull = new { on = CullObjects, tested = CullTestedRows - paceCullTestedBase, culled = CulledRows - paceCulledBase }, objectPass = new { calls = ObjectPassCalls - paceObjectCallsBase, ms = Math.Round((ObjectCpuTicks - paceObjectTicksBase) * 1000.0 / System.Diagnostics.Stopwatch.Frequency, 2) },
                interval = new { mean = Math.Round(mean, 2), sd = Math.Round(sd, 2), p50 = Q(iv, .5), p95 = Q(iv, .95), p99 = Q(iv, .99), max = Q(iv, 1), over25 = iv.Count(v => v > 25), over33 = iv.Count(v => v > 33.4) },
                latency = new { mean = la.Length > 0 ? Math.Round(la.Average(), 2) : 0, p50 = Q(la, .5), p95 = Q(la, .95), max = Q(la, 1) } };
            if (reset) { paceCount = 0; paceDrawnBase = Drawn; paceSkippedBase = Skipped; paceSince = now; paceCulledBase = CulledRows; paceCullTestedBase = CullTestedRows; paceObjectTicksBase = ObjectCpuTicks; paceObjectCallsBase = ObjectPassCalls; }
            return result;
        }
    }
    // The viewer's camera (three.js matrices, column-major): matrixWorldInverse and projectionMatrix; the frame's exposure.
    // cameraSeq: set when the presentation's camera is the page's orbit camera (preview.js nativeViewOrbitSeq) = the sequence of
    // the streamed orbit camera (SetDirectCamera) the page had sent when it read this one. A presentation older than the streamed
    // camera keeps the streamed one: its clock and exposure still apply, its picture is drawn from the newer camera.
    public void SetCamera(float[] viewElements, float[] projectionElements, float[] position, double clockValue, float exposureValue = 1, long? cameraSeq = null)
    {
        if (viewElements.Length != 16 || projectionElements.Length != 16) return;
        UiPhase = "camera.wait";
        lock (gate)
        {
            UiPhase = "camera"; orbitPresented = cameraSeq.HasValue;
            if (cameraSeq.HasValue && cameraSeq.Value < directCameraSeq) DirectCameraKept++;
            else
            {
                pendingView = new Matrix(viewElements); pendingProjection = new Matrix(projectionElements);
                if (position.Length >= 3) pendingEye = new Vector3(position[0], position[1], position[2]);
            }
            pendingClock = clockValue; if (exposureValue > 0 && !float.IsNaN(exposureValue)) pendingExposure = exposureValue; cameraPending = true; cameraSet = true;
        }
    }
    // Orbit drags (renderer-camera, app.js streamOrbitCamera): the page's orbit camera, sent as the pointer moves instead of with
    // the next presentation, so the retained picture turns at the display rate whatever the presentation rate is. Taken only while
    // the presented view is the orbit view and only in sequence order.
    private long directCameraSeq; private bool orbitPresented; public long DirectCameraApplied, DirectCameraKept, DirectCameraRefused;
    public object SetDirectCamera(float[] viewElements, float[] projectionElements, float[] position, long seq)
    {
        bool applied = false;
        if (viewElements.Length == 16 && projectionElements.Length == 16)
            lock (gate)
            {
                if (orbitPresented && cameraSet && seq > directCameraSeq)
                {
                    directCameraSeq = seq; pendingView = new Matrix(viewElements); pendingProjection = new Matrix(projectionElements);
                    if (position.Length >= 3) pendingEye = new Vector3(position[0], position[1], position[2]);
                    cameraPending = true; applied = true; DirectCameraApplied++;
                }
                else DirectCameraRefused++;
            }
        return new { applied, seq, count = DirectCameraApplied, kept = DirectCameraKept, refused = DirectCameraRefused };
    }
    public void SetPost(JsonElement e)
    {
        float F(JsonElement x, float fallback) => x.ValueKind == JsonValueKind.Number ? (float)x.GetDouble() : fallback;
        Vector4 V(JsonElement x, Vector4 fallback) { var f = Floats(x); return f.Length >= 4 ? new Vector4(f[0], f[1], f[2], f[3]) : f.Length == 3 ? new Vector4(f[0], f[1], f[2], 1) : fallback; }
        var p = new PostParameters { Received = true };
        // The frame's resolved exposure (local-scene.js frameFactors: the camera/meter-driven value drawNative renders with), not the static reference scene.exposure.
        if (e.TryGetProperty("exposure", out var ex)) p.Exposure = F(ex, float.NaN);
        if (e.TryGetProperty("decoratorWind", out var dw)) { var wd = Floats(dw); if (wd.Length >= 8) { p.DecoratorWind0 = new Vector4(wd[0], wd[1], wd[2], wd[3]); p.DecoratorWind1 = new Vector4(wd[4], wd[5], wd[6], wd[7]); } }
        if (e.TryGetProperty("alternateExposure", out var ax)) p.AlternateExposure = F(ax, 1);
        if (e.TryGetProperty("lensFlares", out var lf) && lf.ValueKind == JsonValueKind.Object)
        {
            p.LensFlareSeq = lf.TryGetProperty("seq", out var lq) && lq.ValueKind == JsonValueKind.Number ? lq.GetInt32() : -1; p.LensFlareIllum = lf.TryGetProperty("illumExposure", out var li) ? F(li, 1) : 1;
            if (lf.TryGetProperty("draws", out var ld)) p.LensFlareDraws = Floats(ld); if (lf.TryGetProperty("boxes", out var lb)) p.LensFlareBoxes = Floats(lb);
        }
        if (e.TryGetProperty("patchyFog", out var pfog)) p.PatchyFog = Floats(pfog);
        if (e.TryGetProperty("atmosphere", out var atv)) { var a = Floats(atv); if (a.Length == 28 && Array.TrueForAll(a, v => !float.IsNaN(v) && !float.IsInfinity(v))) p.Atmosphere = a; }
        if (e.TryGetProperty("fogEye", out var fev)) { var a = Floats(fev); if (a.Length == 3 && Array.TrueForAll(a, v => !float.IsNaN(v) && !float.IsInfinity(v))) p.FogEye = new Vector3(a[0], a[1], a[2]); }
        if (e.TryGetProperty("atmosphereCustom", out var atc) && atc.ValueKind == JsonValueKind.Array)
            foreach (var entry in atc.EnumerateArray()) { var a = Floats(entry); if (a.Length == 29 && Array.TrueForAll(a, v => !float.IsNaN(v) && !float.IsInfinity(v))) { var v28 = new float[28]; Array.Copy(a, 1, v28, 0, 28); p.AtmosphereCustom[(int)a[0]] = v28; } }
        if (e.TryGetProperty("mapHidden", out var mh) && mh.ValueKind == JsonValueKind.Array) { var set = new HashSet<int>(); foreach (var v in mh.EnumerateArray()) if (v.ValueKind == JsonValueKind.Number) set.Add(v.GetInt32()); p.MapHidden = set; }
        // [part index, 48 floats] per scenario-object part (ApplyScenarioProbes); an empty list clears them.
        if (e.TryGetProperty("scenarioProbes", out var sprobes) && sprobes.ValueKind == JsonValueKind.Array)
        {
            var map = new Dictionary<int, float[]>();
            foreach (var entry in sprobes.EnumerateArray()) { var a = Floats(entry); if (a.Length != 49 || a[0] < 0 || !Array.TrueForAll(a, v => !float.IsNaN(v) && !float.IsInfinity(v))) continue; var packet = new float[48]; Array.Copy(a, 1, packet, 0, 48); map[(int)a[0]] = packet; }
            lock (gate) scenarioProbesPending = map;
        }
        // Device machines (UpdateMachines): the scene's ranges, then the tick's poses [range index, 16 elements per node] (index alone = baked).
        if (e.TryGetProperty("machineRanges", out var mranges) && mranges.ValueKind == JsonValueKind.Object)
        {
            try { var set = ParseMachineRanges(mranges); lock (gate) machinesPending = set; } catch (Exception machineException) { MachineError = machineException.Message; }
        }
        if (e.TryGetProperty("machinePoses", out var mposes) && mposes.ValueKind == JsonValueKind.Object && mposes.TryGetProperty("poses", out var mposeList) && mposeList.ValueKind == JsonValueKind.Array)
        {
            int key = mposes.TryGetProperty("key", out var mkey) && mkey.ValueKind == JsonValueKind.Number ? mkey.GetInt32() : 0; var poses = new Dictionary<int, double[]?>();
            foreach (var pe in mposeList.EnumerateArray())
            {
                if (pe.ValueKind != JsonValueKind.Array) continue; var d = new List<double>(); foreach (var v in pe.EnumerateArray()) d.Add(v.ValueKind == JsonValueKind.Number ? v.GetDouble() : double.NaN);
                if (d.Count == 0 || d.Exists(x => double.IsNaN(x) || double.IsInfinity(x))) continue;
                poses[(int)d[0]] = d.Count == 1 ? null : d.GetRange(1, d.Count - 1).ToArray();
            }
            lock (gate) { machinePosesKey = key; machinePosesPending = poses; }
        }
        // The viewed unit's lighting history after a seek (HostObjectLighting.LightingHistory; preview.js nativeLightingHistory).
        if (e.TryGetProperty("lightingHistory", out var lh) && lh.ValueKind == JsonValueKind.Object && lh.TryGetProperty("rows", out var lhRows) && lhRows.ValueKind == JsonValueKind.Array
            && lh.TryGetProperty("subject", out var lhSubject) && lhSubject.ValueKind == JsonValueKind.String && lh.TryGetProperty("tag", out var lhTag) && lhTag.ValueKind == JsonValueKind.String
            && lh.TryGetProperty("epoch", out var lhEpoch) && lhEpoch.ValueKind == JsonValueKind.Number)
        {
            var rows = new List<double>(); foreach (var v in lhRows.EnumerateArray()) rows.Add(v.ValueKind == JsonValueKind.Number ? v.GetDouble() : double.NaN);
            if (rows.Count % LightingHistory.Stride == 0) lock (gate) lightingHistoryPending = new LightingHistory { Subject = lhSubject.GetString()!, Tag = lhTag.GetString()!, Epoch = lhEpoch.GetInt32(), Rows = rows.ToArray() };
        }
        if (e.TryGetProperty("motionBlur", out var mb) && mb.ValueKind == JsonValueKind.Object)
        {
            p.BlurSeq = mb.TryGetProperty("seq", out var mq) && mq.ValueKind == JsonValueKind.Number ? mq.GetInt32() : -1; p.BlurActive = mb.TryGetProperty("active", out var ma) && ma.ValueKind == JsonValueKind.True;
            p.BlurTaps = mb.TryGetProperty("numTaps", out var mt) && mt.ValueKind == JsonValueKind.Number ? mt.GetInt32() : 0; if (p.BlurTaps < 2 || p.BlurTaps > 20) p.BlurActive = false;
            if (mb.TryGetProperty("misc", out var mm)) p.BlurMisc = V(mm, Vector4.Zero); if (mb.TryGetProperty("blurMaxAndScale", out var mx)) p.BlurMaxScale = V(mx, Vector4.Zero); if (mb.TryGetProperty("crosshairCenter", out var mc)) p.BlurCrosshair = V(mc, Vector4.Zero);
        }
        if (e.TryGetProperty("bloom", out var b) && b.ValueKind == JsonValueKind.Object)
        {
            p.Threshold = b.TryGetProperty("threshold", out var t) ? F(t, p.Threshold) : p.Threshold; p.Floor = b.TryGetProperty("floor", out var fl) ? F(fl, 0) : 0; p.HdrScale = b.TryGetProperty("hdrScale", out var hs) ? F(hs, 128) : 128;
            if (b.TryGetProperty("highlightScale", out var h)) p.HighlightScale = V(h, Vector4.One); if (b.TryGetProperty("inherentScale", out var i)) p.InherentScale = V(i, Vector4.One); if (b.TryGetProperty("lightingScale", out var l)) p.LightingScale = V(l, Vector4.One);
        }
        if (e.TryGetProperty("composite", out var c) && c.ValueKind == JsonValueKind.Object)
        {
            if (c.TryGetProperty("hueColumns", out var hc)) { var f = Floats(hc); if (f.Length >= 12) { p.Hue0 = new Vector4(f[0], f[1], f[2], f[3]); p.Hue1 = new Vector4(f[4], f[5], f[6], f[7]); p.Hue2 = new Vector4(f[8], f[9], f[10], f[11]); } }
            p.Contrast = c.TryGetProperty("contrast", out var ct) ? F(ct, 1) : 1; if (c.TryGetProperty("toneCurve", out var tc)) p.ToneCurve = V(tc, p.ToneCurve); if (c.TryGetProperty("bloomTransform", out var bt)) p.BloomTransform = V(bt, p.BloomTransform);
            p.GradingBlend = c.TryGetProperty("gradingBlend", out var gb) ? F(gb, 0) : 0;
            // The user's MCC AntiAliasing (composite.fxaa): the FXAA pass presents the composite (halo3-postprocess.js compose).
            p.Fxaa = c.TryGetProperty("fxaa", out var fx) && fx.ValueKind == JsonValueKind.True;
        }
        lock (gate) { postPending = p; if (!provisionalPending) normalPost = p; }
    }
    // A grading volume (16x16x16 RGBA8, the browser's halo3-final-composite gradingVolume output) for slot 0 or 1.
    public void SetGrading(int slot, byte[] rgba)
    {
        if (slot < 0 || slot > 1 || rgba.Length != 16 * 16 * 16 * 4) return;
        UiPhase = "grading.wait";
        lock (gpuGate) lock (gate)
        {
            UiPhase = "grading";
            if (device == null || context == null) return;
            if (gradingTextures[slot] == null)
            {
                gradingTextures[slot] = new Texture3D(device, new Texture3DDescription { Width = 16, Height = 16, Depth = 16, MipLevels = 1, Format = Format.R8G8B8A8_UNorm, Usage = ResourceUsage.Default, BindFlags = BindFlags.ShaderResource });
                gradingViews[slot] = new ShaderResourceView(device, gradingTextures[slot]);
            }
            var handle = GCHandle.Alloc(rgba, GCHandleType.Pinned);
            try { context.UpdateSubresource(new DataBox(handle.AddrOfPinnedObject(), 16 * 4, 16 * 16 * 4), gradingTextures[slot], 0); }
            finally { handle.Free(); }
        }
    }
    // full=false (the per-presentation reply): the counters that change per frame; the scene summary (LINQ over parts and
    // materials, the object store listing) is for renderer-status.
    public object Snapshot(bool full = true)
    {
        UiPhase = full ? "snapshot.full.wait" : "snapshot.wait";
        lock (gate)
        {
            UiPhase = full ? "snapshot.full" : "snapshot";
            if (!full) return new { status = Status, heatDraws = HeatDraws, heatError = HeatError, influenceDraws = InfluenceDraws, influenceError = InfluenceError, frameError = FrameError, frameErrors = FrameErrors, frames = Frames, drawn = Drawn, skipped = Skipped, lastFrameMs = LastFrameMs, draws = DrawsPerFrame, views = ViewsDrawn, overlayDeferred = OverlayDeferred, cameraSet, clock = pendingClock, exposure = pendingExposure, meter = meterResults.ToArray(), hostMs = Bridge.TryGetValue("message", out var bm) ? Math.Round(bm.Last, 2) : -1, overlayItems = OverlayItemsDrawn, fpStores = fpStores.Count, fpFrames = fpFrames.Count, fpPictures = fpPictures.Count, fpCompose = new { tracks = fpComposedTracks, rows = fpComposedRows, missing = fpComposeMissing, ms = Math.Round(fpComposeMs, 3) }, hudFrames = hudFrames.Count, tileHud = TileHudLayersDrawn, tileFlashes = TileFlashesDrawn, tileShield = TileShieldLayersDrawn, pageTileHud = PageTileHudLayersDrawn, pageFrames = pageFrames.Count, fpDraws = FpDrawsPerFrame, rangeSkips = RangeSkips, fpGaps = fpGapCount, fpGapLast, fpHidden = fpHiddenCount, fpHiddenLast, hud =new { layers = hud.Current.LayerCount, runs = hud.Current.RunCount, textures = hud.Textures.Count, drawn = HudLayersDrawn, packets = hud.Packets, missing = hud.MissingCount }, pageHud = new { layers = pageHud.Current.LayerCount, runs = pageHud.Current.RunCount, textures = pageHud.Textures.Count, drawn = PageHudLayersDrawn, packets = pageHud.Packets, missing = pageHud.MissingCount }, record = RecordState, recordSaved = RecordSaved, particles = ParticleSystemsDrawn, particleRows = ParticleRowsDrawn, distortionRows = DistortionRowsDrawn, spriteDistortionRows = SpriteDistortionRows, distortionApplied = DistortionApplied, effects = EffectMeshesDrawn, effectVertices = EffectVerticesDrawn, shields = ShieldDrawsDrawn, scopePasses = ScopePassesDrawn, mapHidden = new { set = mapHidden.Count, skipped = MapPartsHidden }, scenarioProbeParts = ScenarioProbeParts, machineRanges = MachineRangesBound, machinesPosed = MachineRangesPosed, machineUploads = MachineUploads, machineError = MachineError,patchyFog = PatchyFogDraws, motionBlur = MotionBlurApplied, lensFlares = lensFlareResult, tileLensFlares = TileFlareResults(), flares = new { draws = LensFlareDraws, tests = LensFlareTests, results = LensFlareResults, textures = scene?.LensFlareTexturesLoaded ?? 0, error = scene?.LensFlareError }, decorators = new { sets = scene?.DecoratorSets.Count ?? 0, streams = scene?.DecoratorVertices != null, error = scene?.DecoratorError, binds = decoratorDraws }, simpleLights = SimpleLightsPerFrame, shadowJobs = ShadowJobsDrawn, shadowCasters = ShadowCasterDraws, transparents = new { entries = TransparentEntriesLast, runs = TransparentRunsLast, nativeSortParts = scene?.NativeSortParts ?? 0, objectNative = TransparentObjectNativeLast }, hudLdr = HudLdrLayersDrawn };
            return new { mapAnimation = MapAnimationSnapshot(), status = Status, heatDraws = HeatDraws, heatError = HeatError, influenceDraws = InfluenceDraws, influenceError = InfluenceError, frameError = FrameError, frameErrors = FrameErrors, frames = Frames, lastFrameMs = LastFrameMs, draws = DrawsPerFrame, hiddenDraws = HiddenDraws, provisionalWaits = ProvisionalWaits, provisionalWaitTimeouts = ProvisionalWaitTimeouts, cellDraws = CellDraws, heldDraws = HeldDraws, blinks = BlinkCount, blinkLog = BlinkSnapshot(), blinkError = BlinkError, fpGaps = fpGapCount, fpGapLog = FpGapSnapshot(), fpHidden = fpHiddenCount, fpHiddenLog = FpHiddenSnapshot(), fpVisLog = FpVisSnapshot(), fpComposeLog = FpComposeSnapshot(), width, height, record = RecordState, recordSaved = RecordSaved, scene = scene?.Directory, postReceived = post.Received, grading = new[] { gradingViews[0] != null, gradingViews[1] != null }, parts = scene?.Parts.Length ?? 0, materials = scene?.Materials.Length ?? 0, lighting = scene?.HasLighting ?? false, atlases = scene?.Atlases.Count ?? 0, texturesLoaded = scene?.TexturesLoaded ?? 0, texturesFailed = scene?.TexturesFailed ?? 0, objectTerrains = scene?.ObjectTerrains.Count ?? 0, objectTerrainsRefused = scene?.ObjectTerrainsRefused ?? 0, textureErrors = scene?.TextureErrors.Take(8).ToArray(), cameraSet, clock = pendingClock, exposure = pendingExposure, ablate = AblateMask, profileExposure = post.Exposure, reflectionCubes = scene?.ReflectionCubes.Count ?? 0, terrainMaterials = scene?.Materials.Count(m => m.HasTerrain) ?? 0, probes = scene?.Probes.Count ?? 0, probeParts = scene?.Parts.Count(p => p.SingleProbe >= 0) ?? 0, transparents = new { entries = TransparentEntriesLast, runs = TransparentRunsLast, nativeSortParts = scene?.NativeSortParts ?? 0, objectNative = TransparentObjectNativeLast }, tangents = scene?.Tangents != null, normalMaps = scene?.Materials.Count(m => m.Normal != null) ?? 0, environmentMaterials = scene?.Materials.Count(m => m.HasEnvironment) ?? 0, meter = meterResults.ToArray(), hud = new { layers = hud.Current.LayerCount, runs = hud.Current.RunCount, textures = hud.Textures.Count, drawn = HudLayersDrawn, packets = hud.Packets, missing = hud.MissingCount }, pageHud = new { layers = pageHud.Current.LayerCount, runs = pageHud.Current.RunCount, textures = pageHud.Textures.Count, drawn = PageHudLayersDrawn, packets = pageHud.Packets, missing = pageHud.MissingCount }, exposureWeight = scene?.ExposureWeight != null, bridge = BridgeSnapshot(), objects = ObjectsSnapshot(), particles = ParticleSystemsDrawn, particleRows = ParticleRowsDrawn, distortionRows = DistortionRowsDrawn, spriteDistortionRows = SpriteDistortionRows, distortionApplied = DistortionApplied, simpleLights = SimpleLightsPerFrame, shadowJobs = ShadowJobsDrawn, shadowCasters = ShadowCasterDraws, shadows = shadowStatus };
        }
    }
    // Diagnostics (renderer-memory, 11-28 VRAM/RAM session): where the host's private bytes are. The managed heap
    // (GC.GetTotalMemory, after a full collection when asked), the address space walked with VirtualQuery (committed bytes by
    // kind; private allocations grouped by allocation base, largest first, and by size class) and the host's own known holder
    // (object-lighting query buffers). Native private minus managed ~= D3D driver, Havok, WebView2 controller, native heaps.
    [StructLayout(LayoutKind.Sequential)] private struct MemoryBasicInformation { public IntPtr BaseAddress, AllocationBase; public uint AllocationProtect; public IntPtr RegionSize; public uint State, Protect, Type; }
    [DllImport("kernel32.dll")] private static extern IntPtr VirtualQuery(IntPtr address, out MemoryBasicInformation info, IntPtr length);
    // Residency (round 2): an offline D3D11 test on this NVIDIA driver (scratch drvmem, 11-28) showed every Default/Immutable
    // resource commits process-private memory of its own size even with no data, but ~none of it is resident (640 MiB
    // committed, 38 MiB in RAM). So private bytes overstate RAM; residentMiB per class says what is really in memory.
    [StructLayout(LayoutKind.Sequential)] private struct WorkingSetExInfo { public IntPtr VirtualAddress, VirtualAttributes; }
    [DllImport("kernel32.dll", EntryPoint = "K32QueryWorkingSetEx", SetLastError = true)] private static extern bool QueryWorkingSetEx(IntPtr process, [In, Out] WorkingSetExInfo[] info, int cb);
    [DllImport("kernel32.dll")] private static extern IntPtr GetCurrentProcess();
    static Dictionary<long, long> ResidentByBase(List<(long at, long size, long allocationBase)> regions)
    {
        var result = new Dictionary<long, long>(); long pages = regions.Sum(r => r.size / 4096); if (pages == 0 || pages > 4_000_000) return result;
        var info = new WorkingSetExInfo[pages]; long k = 0; foreach (var r in regions) for (long a = r.at; a < r.at + r.size; a += 4096) info[k++].VirtualAddress = (IntPtr)a;
        if (!QueryWorkingSetEx(GetCurrentProcess(), info, checked((int)(pages * Marshal.SizeOf(typeof(WorkingSetExInfo)))))) return result;
        k = 0; foreach (var r in regions) { long valid = 0; for (long a = r.at; a < r.at + r.size; a += 4096) if ((info[k++].VirtualAttributes.ToInt64() & 1) != 0) valid++; result.TryGetValue(r.allocationBase, out var v); result[r.allocationBase] = v + valid * 4096; }
        return result;
    }
    [StructLayout(LayoutKind.Sequential)] private struct HeapSummaryInfo { public uint cb; public IntPtr cbAllocated, cbCommitted, cbReserved, cbMaxReserve; }
    [DllImport("kernel32.dll")] private static extern uint GetProcessHeaps(uint count, [Out] IntPtr[]? heaps);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool HeapSummary(IntPtr heap, uint flags, ref HeapSummaryInfo summary);
    // Round 2 (11-28): the first breakdown left ~2.1 GB "non-managed" with no owner. These split it: the GC's own committed bytes
    // (.NET CLR Memory counters; GC.GetTotalMemory counts live objects only), the NT heaps (HeapSummary: malloc/HeapAlloc,
    // SharpDX/WebView2 native heaps), the D3D memory DXGI charges to this process (local = VRAM, non-local = system memory the
    // driver gives the GPU), and every private allocation's protection (write-combine/no-cache = GPU-visible driver memory) and
    // reserve size. {trim:true} also asks the driver to drop its temporary allocations (IDXGIDevice3::Trim) to show what that frees.
    static object? GcCounters()
    {
        try
        {
            int pid = System.Diagnostics.Process.GetCurrentProcess().Id;
            var category = new System.Diagnostics.PerformanceCounterCategory(".NET CLR Memory");
            foreach (var name in category.GetInstanceNames())
            {
                using var id = new System.Diagnostics.PerformanceCounter(".NET CLR Memory", "Process ID", name, true);
                if (id.RawValue != pid) continue;
                double Read(string counter) { using var c = new System.Diagnostics.PerformanceCounter(".NET CLR Memory", counter, name, true); return Math.Round(c.RawValue / 1048576.0, 1); }
                return new { instance = name, committedMiB = Read("# Total committed Bytes"), reservedMiB = Read("# Total reserved Bytes"), allHeapsMiB = Read("# Bytes in all Heaps"), largeObjectHeapMiB = Read("Large Object Heap size"), gen0MiB = Read("Gen 0 heap size"), gen1MiB = Read("Gen 1 heap size"), gen2MiB = Read("Gen 2 heap size") };
            }
            return new { error = "no .NET CLR Memory instance for pid " + pid };
        }
        catch (Exception e) { return new { error = e.GetType().Name + ": " + e.Message }; }
    }
    static object NtHeaps()
    {
        try
        {
            uint n = GetProcessHeaps(0, null); var heaps = new IntPtr[n + 8]; n = GetProcessHeaps((uint)heaps.Length, heaps);
            long allocated = 0, committed = 0, reserved = 0; var rows = new List<(long committed, long allocated)>();
            for (int i = 0; i < n && i < heaps.Length; i++)
            {
                var s = new HeapSummaryInfo { cb = (uint)Marshal.SizeOf(typeof(HeapSummaryInfo)) };
                if (!HeapSummary(heaps[i], 0, ref s)) continue;
                allocated += s.cbAllocated.ToInt64(); committed += s.cbCommitted.ToInt64(); reserved += s.cbReserved.ToInt64(); rows.Add((s.cbCommitted.ToInt64(), s.cbAllocated.ToInt64()));
            }
            static double M(long b) => Math.Round(b / 1048576.0, 1);
            return new { heaps = n, allocatedMiB = M(allocated), committedMiB = M(committed), reservedMiB = M(reserved), largest = rows.OrderByDescending(r => r.committed).Take(8).Select(r => new { committedMiB = M(r.committed), allocatedMiB = M(r.allocated) }).ToArray() };
        }
        catch (Exception e) { return new { error = e.GetType().Name + ": " + e.Message }; }
    }
    object DxgiMemory(bool trim)
    {
        try
        {
            Device? dev; lock (gate) dev = device; if (dev == null) return new { error = "no device" };
            using var dxgiDevice = dev.QueryInterface<SharpDX.DXGI.Device>(); using var adapter = dxgiDevice.Adapter; using var a3 = adapter.QueryInterface<Adapter3>();
            object Info() { var l = a3.QueryVideoMemoryInfo(0, MemorySegmentGroup.Local); var nl = a3.QueryVideoMemoryInfo(0, MemorySegmentGroup.NonLocal); return new { localMiB = Math.Round(l.CurrentUsage / 1048576.0, 1), localBudgetMiB = Math.Round(l.Budget / 1048576.0, 1), nonLocalMiB = Math.Round(nl.CurrentUsage / 1048576.0, 1), nonLocalBudgetMiB = Math.Round(nl.Budget / 1048576.0, 1) }; }
            var before = Info(); string? trimmed = null;
            if (trim) { try { lock (gpuGate) lock (gate) { context?.Flush(); using var d3 = dxgiDevice.QueryInterface<SharpDX.DXGI.Device3>(); d3.Trim(); } trimmed = "ok"; } catch (Exception e) { trimmed = e.GetType().Name + ": " + e.Message; } }
            return new { before, trimmed, after = trim ? Info() : null };
        }
        catch (Exception e) { return new { error = e.GetType().Name + ": " + e.Message }; }
    }
    public object MemoryBreakdown(bool collect, bool trim = false)
    {
        if (collect) { GC.Collect(); GC.WaitForPendingFinalizers(); GC.Collect(); }
        var dxgi = DxgiMemory(trim);
        long managed = GC.GetTotalMemory(false), commitPrivate = 0, commitMapped = 0, commitImage = 0, address = 0;
        var privateRegions = new List<(long at, long size, long allocationBase)>(); var byBase = new Dictionary<long, long>(); var reservedByBase = new Dictionary<long, long>(); var protectByBase = new Dictionary<long, uint>(); var byProtect = new Dictionary<string, long>();
        var size = (IntPtr)Marshal.SizeOf(typeof(MemoryBasicInformation));
        static string ProtectName(uint p) { string b = (p & 0xFF) switch { 0x01 => "noaccess", 0x02 => "r", 0x04 => "rw", 0x08 => "writecopy", 0x10 => "x", 0x20 => "rx", 0x40 => "rwx", 0x80 => "rwx-copy", _ => "0x" + (p & 0xFF).ToString("X") }; if ((p & 0x100) != 0) b += "+guard"; if ((p & 0x200) != 0) b += "+nocache"; if ((p & 0x400) != 0) b += "+writecombine"; return b; }
        while (VirtualQuery((IntPtr)address, out var m, size) != IntPtr.Zero)
        {
            long region = m.RegionSize.ToInt64(); if (region <= 0) break;
            if (m.Type == 0x20000 && (m.State == 0x1000 || m.State == 0x2000)) { long b0 = m.AllocationBase.ToInt64(); reservedByBase.TryGetValue(b0, out var r0); reservedByBase[b0] = r0 + region; }
            if (m.State == 0x1000) // MEM_COMMIT
            {
                if (m.Type == 0x20000)
                {
                    commitPrivate += region; long b = m.AllocationBase.ToInt64(); privateRegions.Add((m.BaseAddress.ToInt64(), region, b)); byBase.TryGetValue(b, out var v); byBase[b] = v + region; protectByBase[b] = m.Protect | (protectByBase.TryGetValue(b, out var pp) ? pp & 0x700 : 0);
                    var key = ProtectName(m.Protect); byProtect.TryGetValue(key, out var pv); byProtect[key] = pv + region;
                }
                else if (m.Type == 0x40000) commitMapped += region; else if (m.Type == 0x1000000) commitImage += region;
            }
            long next = m.BaseAddress.ToInt64() + region; if (next <= address) break; address = next;
        }
        // Reservation shape of the 8-64 MiB class (round 1: ~1.6 GB there, many ~30 MiB blocks on 32 MiB strides).
        var midReserves = byBase.Where(kv => kv.Value >= 8L << 20 && kv.Value < 64L << 20).GroupBy(kv => (long)Math.Round(reservedByBase[kv.Key] / 1048576.0)).OrderByDescending(g => g.Sum(kv => kv.Value)).Take(8)
            .Select(g => new { reservedMiB = g.Key, count = g.Count(), committedMiB = Math.Round(g.Sum(kv => kv.Value) / 1048576.0, 1) }).ToArray();
        static double Mib(long b) => Math.Round(b / 1048576.0, 1);
        long Class(long lo, long hi) => byBase.Values.Where(v => v >= lo && v < hi).Sum();
        var resident = ResidentByBase(privateRegions); long Res(long b) => resident.TryGetValue(b, out var r) ? r : 0;
        long ResClass(long lo, long hi) => byBase.Where(kv => kv.Value >= lo && kv.Value < hi).Sum(kv => Res(kv.Key));
        var p = System.Diagnostics.Process.GetCurrentProcess();
        long lightingBytes; int lightingFiles; lock (gate) { lightingBytes = lightingResources?.PreloadedBytes ?? 0; lightingFiles = lightingResources?.PreloadedFiles ?? 0; }
        return new
        {
            privateMiB = Mib(p.PrivateMemorySize64), workingSetMiB = Mib(p.WorkingSet64), managedMiB = Mib(managed), collected = collect,
            gcCollections = new[] { GC.CollectionCount(0), GC.CollectionCount(1), GC.CollectionCount(2) },
            committed = new { privateMiB = Mib(commitPrivate), mappedMiB = Mib(commitMapped), imageMiB = Mib(commitImage), nonManagedPrivateMiB = Mib(commitPrivate - managed) },
            residentPrivateMiB = Mib(resident.Values.Sum()),
            residentBySize = new { over64MiB = Mib(ResClass(64L << 20, long.MaxValue)), from8to64MiB = Mib(ResClass(8L << 20, 64L << 20)), from1to8MiB = Mib(ResClass(1L << 20, 8L << 20)), under1MiB = Mib(ResClass(0, 1L << 20)) },
            privateBySize = new { over64MiB = Mib(Class(64L << 20, long.MaxValue)), from8to64MiB = Mib(Class(8L << 20, 64L << 20)), from1to8MiB = Mib(Class(1L << 20, 8L << 20)), under1MiB = Mib(Class(0, 1L << 20)), allocations = byBase.Count },
            largestPrivate = byBase.OrderByDescending(kv => kv.Value).Take(25).Select(kv => new { at = "0x" + kv.Key.ToString("X"), mib = Mib(kv.Value), residentMiB = Mib(Res(kv.Key)), reservedMiB = Mib(reservedByBase[kv.Key]), protect = ProtectName(protectByBase[kv.Key]) }).ToArray(),
            privateByProtect = byProtect.OrderByDescending(kv => kv.Value).Select(kv => new { protect = kv.Key, mib = Mib(kv.Value) }).ToArray(),
            midSizeReserves = midReserves,
            gc = GcCounters(), ntHeaps = NtHeaps(), dxgi,
            known = new { lightingQueryMiB = Mib(lightingBytes), lightingQueryFiles = lightingFiles }
        };
    }
    // The current back buffer as a PNG (renderer-capture): a staging copy read on the frame thread's lock.
    public void Capture(string path)
    {
        // The back buffer read below is the one two presents back (flip model): two draws of the current inputs first, so it holds them.
        { Interlocked.Exchange(ref forceDraws, 2); Invalidate(); long target = Interlocked.Read(ref Drawn) + 2; for (int i = 0; i < 100 && Interlocked.Read(ref Drawn) < target; i++) Thread.Sleep(5); }
        lock (gpuGate) lock (gate)
        {
            if (device == null || swapChain == null || context == null) throw new InvalidOperationException("Native view is not attached");
            using var back = swapChain.GetBackBuffer<Texture2D>(0);
            var d = back.Description;
            using var staging = new Texture2D(device, new Texture2DDescription { Width = d.Width, Height = d.Height, MipLevels = 1, ArraySize = 1, Format = d.Format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Staging, BindFlags = BindFlags.None, CpuAccessFlags = CpuAccessFlags.Read });
            context.CopyResource(back, staging);
            var box = context.MapSubresource(staging, 0, MapMode.Read, MapFlags.None);
            try
            {
                using var bitmap = new System.Drawing.Bitmap(d.Width, d.Height, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                var bits = bitmap.LockBits(new System.Drawing.Rectangle(0, 0, d.Width, d.Height), System.Drawing.Imaging.ImageLockMode.WriteOnly, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                try { for (int y = 0; y < d.Height; y++) Utilities.CopyMemory(bits.Scan0 + y * bits.Stride, box.DataPointer + y * box.RowPitch, d.Width * 4); }
                finally { bitmap.UnlockBits(bits); }
                bitmap.Save(path, System.Drawing.Imaging.ImageFormat.Png);
            }
            finally { context.UnmapSubresource(staging, 0); }
        }
    }

    // ---- scene ---------------------------------------------------------------------------------------------------
    public Task LoadScene(string directory)
    {
        lock (gate)
        {
            if (!sceneClaimed) pagePictureTaken = false;
            sceneClaimed = true;
            // The same map again joins its load, or keeps its scene; a failed load is tried again.
            if (loading != null && loadingDirectory == directory && !Status.StartsWith("scene error", StringComparison.Ordinal)) return loading;
            DropScene(); loadingDirectory = directory; Status = "loading"; int load = sceneLoad;
            return loading = Task.Run(() =>
            {
                try { var loaded = ReadScene(directory); textureFileBuffer = null; lock (gate) { if (load != sceneLoad) { retiredScenes.Add(loaded); return; } scene = loaded; Status = "ready"; } EnsureLightingLoaded(false); }
                catch (Exception e) { lock (gate) if (load == sceneLoad) Status = "scene error: " + e.Message; }
                Invalidate();
            });
        }
    }
    private static float Num(JsonElement e, float fallback) => e.ValueKind == JsonValueKind.Number ? (float)e.GetDouble() : fallback;
    private static float[] Floats(JsonElement e) { var list = new List<float>(); if (e.ValueKind == JsonValueKind.Array) foreach (var v in e.EnumerateArray()) list.Add(Num(v, 0)); return list.ToArray(); }
    // Native decorators (decorators.json from DecoratorAssets.cs; the browser's halo3-decorators.js load): the model-space vertex stream
    // (xyz + instance index, 16 bytes), the instance stream (position + motion, quaternion: 32 bytes), the wind gust bitmap (RG32F), the
    // per-set fade distances, early cull and render shader, and the cluster sky sun for the sun / shaded variants. Without the file the
    // scene's own static decorator pose is drawn (scenes extracted before the streams existed).
    private sealed class DecoratorSet { public int Shader; public float StartFade, EndFade, EarlyCull; public Vector4 WaveFlow; public Vector3 Contrast; }
    private static void ReadDecorators(Device dev, string directory, Scene result)
    {
        var file = Path.Combine(directory, "decorators.json"); if (!File.Exists(file)) return;
        using var doc = JsonDocument.Parse(File.ReadAllText(file)); var meta = doc.RootElement;
        string? S(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        int I(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : -1;
        if (S(meta, "schema") != "mcc-decorators/v1" || S(meta, "vertices") != "decorator-vertices.bin" || S(meta, "instances") != "decorator-instances.bin" || !meta.TryGetProperty("wind", out var wind) || !wind.TryGetProperty("gust", out var gust) || S(gust, "file") != "decorator-wind.bin" || S(gust, "format") != "RG32F") throw new IOException("Invalid native decorator manifest");
        int vertexBase = I(meta, "vertexBase"), vertexCount = I(meta, "vertexCount"), instanceCount = I(meta, "instanceCount"), gw = I(gust, "width"), gh = I(gust, "height");
        float fadeScale = meta.TryGetProperty("fadeDistanceScale", out var fs) ? Num(fs, -1) : -1;
        if (vertexBase < 0 || vertexCount <= 0 || vertexBase + vertexCount > result.VertexCount || instanceCount <= 0 || !(fadeScale >= 0) || gw <= 0 || gh <= 0) throw new IOException("Invalid native decorator ranges");
        var vertices = File.ReadAllBytes(Path.Combine(directory, "decorator-vertices.bin")); var instances = File.ReadAllBytes(Path.Combine(directory, "decorator-instances.bin")); var gustBytes = File.ReadAllBytes(Path.Combine(directory, "decorator-wind.bin"));
        if (vertices.Length != vertexCount * 16 || instances.Length != instanceCount * 32 || gustBytes.Length != gw * gh * 8) throw new IOException("Invalid native decorator streams");
        if (meta.TryGetProperty("sets", out var sets) && sets.ValueKind == JsonValueKind.Object)
            foreach (var p in sets.EnumerateObject())
            {
                if (!int.TryParse(p.Name, out var key)) continue; var v = p.Value;
                var wf = v.TryGetProperty("waveFlow", out var wv) ? Floats(wv) : Array.Empty<float>(); var ct = v.TryGetProperty("contrast", out var cv) ? Floats(cv) : Array.Empty<float>();
                result.DecoratorSets[key] = new DecoratorSet { Shader = Math.Max(0, I(v, "shader")), StartFade = v.TryGetProperty("startFade", out var sf) ? Num(sf, 0) : 0, EndFade = v.TryGetProperty("endFade", out var ef) ? Num(ef, 0) : 0, EarlyCull = v.TryGetProperty("earlyCull", out var ec) ? Num(ec, 0) : 0,
                    WaveFlow = wf.Length >= 4 ? new Vector4(wf[0], wf[1], wf[2], wf[3]) : Vector4.Zero, Contrast = ct.Length >= 3 ? new Vector3(ct[0], ct[1], ct[2]) : Vector3.Zero };
            }
        foreach (var m in result.Materials) if (m.DecoratorSet >= 0 && !result.DecoratorSets.ContainsKey(m.DecoratorSet)) throw new IOException("Decorator material without a native set");
        if (meta.TryGetProperty("sun", out var sun) && sun.ValueKind == JsonValueKind.Object && sun.TryGetProperty("resolved", out var resolved) && resolved.ValueKind == JsonValueKind.True)
        {
            var d = sun.TryGetProperty("direction", out var dv) ? Floats(dv) : Array.Empty<float>(); var c = sun.TryGetProperty("color", out var cl) ? Floats(cl) : Array.Empty<float>();
            if (d.Length >= 3 && c.Length >= 3) { result.DecoratorSun = true; result.DecoratorSunDirection = new Vector3(d[0], d[1], d[2]); result.DecoratorSunColor = new Vector3(c[0], c[1], c[2]); }
        }
        ShaderResourceView Structured(byte[] data, int count)
        {
            var buffer = Buffer.Create(dev, data, new BufferDescription { SizeInBytes = data.Length, Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource, OptionFlags = ResourceOptionFlags.BufferStructured, StructureByteStride = 16 }); result.Resources.Add(buffer);
            var view = new ShaderResourceView(dev, buffer, new ShaderResourceViewDescription { Format = Format.Unknown, Dimension = ShaderResourceViewDimension.ExtendedBuffer, BufferEx = new ShaderResourceViewDescription.ExtendedBufferResource { FirstElement = 0, ElementCount = count } }); result.Resources.Add(view); return view;
        }
        result.DecoratorVertices = Structured(vertices, vertexCount); result.DecoratorInstances = Structured(instances, instanceCount * 2);
        var handle = GCHandle.Alloc(gustBytes, GCHandleType.Pinned);
        try { var texture = new Texture2D(dev, new Texture2DDescription { Width = gw, Height = gh, MipLevels = 1, ArraySize = 1, Format = Format.R32G32_Float, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(handle.AddrOfPinnedObject(), gw * 8, 0) }); result.Resources.Add(texture); result.DecoratorWind = new ShaderResourceView(dev, texture); result.Resources.Add(result.DecoratorWind); }
        finally { handle.Free(); }
        result.DecoratorVertexBase = vertexBase; result.DecoratorFadeScale = fadeScale;
    }
    // halo3-decorators.js beginFrame / bindMaterial for one view: the set's LOD constants (0.7 / (start' - end'), 1 - x start') with the
    // fade distances scaled by decorator fade dist scale / max(0.001, field_of_view_scale) x max(W / 1280, H / 720); field_of_view_scale
    // from the view's vertical field of view as the browser inverts it (observer vertical = fovY / 0.785, its 4:3 horizontal,
    // x 0.785 / 70 degrees). Variant flags: wind, wavy, dominant light (sun), shaded; the sun variants without a resolved sun keep their
    // wind and fade only.
    private DecoratorConstants DecoratorConstantsFor(Scene s, int set, ViewParams vp, Matrix projection)
    {
        var c = new DecoratorConstants { WindData = post.DecoratorWind0, WindData2 = post.DecoratorWind1, Camera = new Vector4(vp.Eye, 0), SunDirection = new Vector4(s.DecoratorSunDirection, 0), SunColor = new Vector4(s.DecoratorSunColor, 0) };
        if (set < 0 || s.DecoratorVertices == null || !s.DecoratorSets.TryGetValue(set, out var d)) return c;
        float fovY = 2f * (float)Math.Atan(1.0 / Math.Max(1e-6f, projection.M22)), observerVertical = fovY / 0.785f, h = 2f * (float)Math.Atan(Math.Tan(observerVertical / 2.0) * 1.3333333730697632);
        float fovScale = 0.785f * (h / 1.2217304706573486f), res = Math.Max(vp.W / 1280f, vp.H / 720f), scale = s.DecoratorFadeScale / Math.Max(0.001f, fovScale) * res;
        float start = scale * d.StartFade, end = scale * d.EndFade, x = 0.7f / (start - end);
        bool wind = d.Shader == 0, wavy = d.Shader == 4, dominant = d.Shader == 3, shaded = d.Shader == 5, sunMissing = (dominant || shaded) && !s.DecoratorSun;
        c.Head = new Vector4(1, s.DecoratorVertexBase, 0, 0);
        // Fade distance scale 0: no decorators (the browser's LOD is non-finite there; every instance fades out).
        c.Lod = s.DecoratorFadeScale > 0 && !float.IsNaN(x) && !float.IsInfinity(x) ? new Vector4(x, 1 - x * start, 0, 0) : new Vector4(0, -1, 0, 0);
        c.Flags = new Vector4(wind ? 1 : 0, wavy ? 1 : 0, dominant && !sunMissing ? 1 : 0, shaded && !sunMissing ? 1 : 0); c.WaveFlow = d.WaveFlow;
        c.Contrast = new Vector4(d.Contrast, shaded && !sunMissing ? 1 : 0);
        return c;
    }
    private Scene ReadScene(string directory)
    {
        var dev = device ?? throw new InvalidOperationException("No device");
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
        var root = doc.RootElement;
        if (root.GetProperty("schema").GetString() != "mcc-local-scene/v1" || root.GetProperty("vertexStride").GetInt32() != 8) throw new IOException("Unsupported scene manifest");
        var result = new Scene { Directory = directory, VertexCount = root.GetProperty("vertexCount").GetInt32(), IndexCount = root.GetProperty("triangleCount").GetInt32() * 3 };
        result.VerticesFile = Path.Combine(directory, root.GetProperty("vertices").GetString()!);
        var vertices = File.ReadAllBytes(result.VerticesFile);
        var indices = File.ReadAllBytes(Path.Combine(directory, root.GetProperty("indices").GetString()!));
        if (vertices.Length != result.VertexCount * 32 || indices.Length != result.IndexCount * 4) throw new IOException("Scene buffers do not match the manifest");
        result.Vertices = Buffer.Create(dev, BindFlags.VertexBuffer, vertices); result.Resources.Add(result.Vertices);
        if (root.TryGetProperty("cookLighting", out var cook) && cook.TryGetProperty("resources", out var cookResources) && cookResources.ValueKind == JsonValueKind.Array)
        {
            // Slots by name as the browser's lookups array: cc0236 (noise A), dd0236 (noise B), c78d78 (area 7).
            var names = new[] { "cc0236", "dd0236", "c78d78" }; result.CookLookups = new ShaderResourceView?[3];
            foreach (var meta in cookResources.EnumerateArray())
            {
                var name = meta.TryGetProperty("name", out var nm) ? nm.GetString() : null; var slot = Array.IndexOf(names, name); var file = meta.TryGetProperty("file", out var fl) ? fl.GetString() : null;
                if (slot < 0 || file == null || !File.Exists(Path.Combine(directory, file))) continue;
                var bytes = File.ReadAllBytes(Path.Combine(directory, file)); if (bytes.Length != 32 * 32 * 8) continue;
                var handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
                try { var texture = new Texture2D(dev, new Texture2DDescription { Width = 32, Height = 32, MipLevels = 1, ArraySize = 1, Format = Format.R16G16B16A16_Float, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(handle.AddrOfPinnedObject(), 32 * 8, 0) }); result.Resources.Add(texture); var srv = new ShaderResourceView(dev, texture); result.Resources.Add(srv); result.CookLookups[slot] = srv; }
                finally { handle.Free(); }
            }
        }
        result.Indices = Buffer.Create(dev, BindFlags.IndexBuffer, indices); result.Resources.Add(result.Indices);
        // Authored tangent frame (mcc-tangent-frame/v1: T xyz, B xyz per vertex), the browser's nativeTangentFrame; zeros without it
        // (the shader then derives the frame from the screen-space derivatives, as the browser does).
        {
            var tangents = new byte[result.VertexCount * 24];
            if (root.TryGetProperty("tangents", out var tm) && tm.ValueKind == JsonValueKind.Object && tm.TryGetProperty("vertices", out var tv) && tv.ValueKind == JsonValueKind.String)
            {
                var file = Path.Combine(directory, tv.GetString()!);
                if (File.Exists(file)) { var bytes = File.ReadAllBytes(file); if (bytes.Length == tangents.Length) { tangents = bytes; result.TangentsFile = file; } }
            }
            result.Tangents = Buffer.Create(dev, BindFlags.VertexBuffer, tangents); result.Resources.Add(result.Tangents);
        }
        // Authored reflection cubes (mcc-single-cluster-reflections/v1): BC3 sRGB cube files, mip-major, 6 faces a mip, read through
        // the manifest's subresource table (face, mip, offset, length), as the browser's loadReflections uploads them.
        // Key -1 = the default dynamic cube (manifest defaultDynamicCube): the engine binds it (288304) for any world part whose
        // cluster / instance has no usable cube; the extractor writes reflectionCube -1 on those parts.
        var cubeEntries = new List<(int index, JsonElement cube)>();
        if (root.TryGetProperty("reflections", out var reflections) && reflections.ValueKind == JsonValueKind.Object)
        {
            if (reflections.TryGetProperty("cubes", out var cubes) && cubes.ValueKind == JsonValueKind.Array)
                foreach (var c in cubes.EnumerateArray()) if (c.TryGetProperty("index", out var ci) && ci.ValueKind == JsonValueKind.Number) cubeEntries.Add((ci.GetInt32(), c));
            if (reflections.TryGetProperty("defaultDynamicCube", out var dc) && dc.ValueKind == JsonValueKind.Object && dc.TryGetProperty("file", out _)) cubeEntries.Add((-1, dc));
        }
            foreach (var (index, c) in cubeEntries)
            {
                try
                {
                    int width = c.GetProperty("width").GetInt32(), mips = c.GetProperty("mips").GetInt32();
                    var file = Path.Combine(directory, c.GetProperty("file").GetString() ?? ""); if (!File.Exists(file) || c.GetProperty("format").GetString() != "BC3_SRGB") continue;
                    var bytes = File.ReadAllBytes(file); var handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
                    try
                    {
                        var boxes = new DataBox[6 * mips]; var seen = 0;
                        foreach (var sub in c.GetProperty("subresources").EnumerateArray())
                        {
                            int face = sub.GetProperty("face").GetInt32(), mip = sub.GetProperty("mip").GetInt32(), offset = sub.GetProperty("offset").GetInt32(), length = sub.GetProperty("length").GetInt32();
                            int w = Math.Max(1, width >> mip), pitch = Math.Max(1, (w + 3) / 4) * 16;
                            if (face < 0 || face > 5 || mip < 0 || mip >= mips || offset < 0 || offset + length > bytes.Length) throw new IOException("cube layout");
                            boxes[face * mips + mip] = new DataBox(handle.AddrOfPinnedObject() + offset, pitch, 0); seen++;
                        }
                        if (seen != 6 * mips) throw new IOException("cube subresources");
                        var texture = new Texture2D(dev, new Texture2DDescription { Width = width, Height = width, MipLevels = mips, ArraySize = 6, Format = Format.BC3_UNorm_SRgb, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource, OptionFlags = ResourceOptionFlags.TextureCube }, boxes);
                        result.Resources.Add(texture); var srv = new ShaderResourceView(dev, texture); result.Resources.Add(srv); result.ReflectionCubes[index] = srv;
                    }
                    finally { handle.Free(); }
                }
                catch (Exception e) { if (result.TextureErrors.Count < 32) result.TextureErrors.Add("reflection cube: " + e.Message); }
            }
        // Single probes (browser loadSingleProbes): the parts' probe indices into lightingSpatial.lightmaps[lighting.singleProbeBsp]
        // .singleProbes (half-float direction, intensity, RGB SH9), decoded (halo3-probes.js decodeFixedProbe) and packed as the
        // actor lighting upload (halo3-actor-lighting.js pack, minimum lighting 0 -> scale 1): 10 float4 of SH terms, then the
        // dominant direction and intensity.
        try
        {
            var wanted = new HashSet<int>();
            if (root.TryGetProperty("parts", out var partList) && partList.ValueKind == JsonValueKind.Array)
                foreach (var p in partList.EnumerateArray()) if (p.TryGetProperty("singleProbe", out var sp) && sp.ValueKind == JsonValueKind.Number) { var probe = sp.GetInt32(); if (probe >= 0 && probe < (1 << 20)) wanted.Add(probe); }
            if (wanted.Count > 0 && root.TryGetProperty("lighting", out var lightingMeta) && lightingMeta.TryGetProperty("singleProbeBsp", out var bspValue) && bspValue.ValueKind == JsonValueKind.Number
                && root.TryGetProperty("lightingSpatial", out var spatial) && spatial.TryGetProperty("lightmaps", out var lightmaps) && lightmaps.ValueKind == JsonValueKind.Array)
            {
                int bsp = bspValue.GetInt32();
                foreach (var map in lightmaps.EnumerateArray())
                {
                    if (!map.TryGetProperty("bsp", out var mb) || mb.ValueKind != JsonValueKind.Number || mb.GetInt32() != bsp || !map.TryGetProperty("singleProbes", out var probes) || probes.ValueKind != JsonValueKind.Array) continue;
                    int index = 0;
                    foreach (var probe in probes.EnumerateArray())
                    {
                        int current = index++; if (!wanted.Contains(current)) continue;
                        var direction = HalfWords(probe, "directionHalf", 3); var intensity = HalfWords(probe, "intensityHalf", 3);
                        if (direction == null || intensity == null || !probe.TryGetProperty("shHalf", out var shHalf) || shHalf.ValueKind != JsonValueKind.Array) continue;
                        var sh = new List<float[]>(); foreach (var channel in shHalf.EnumerateArray()) { var words = Floats(channel); if (words.Length != 9) break; var c = new float[9]; for (int k = 0; k < 9; k++) c[k] = Half((int)words[k]); sh.Add(c); }
                        if (sh.Count != 3) continue;
                        var packet = ProbePacket(sh, direction, intensity); if (packet != null) result.Probes[current] = packet;
                    }
                }
            }
        }
        catch (Exception e) { if (result.TextureErrors.Count < 32) result.TextureErrors.Add("single probes: " + e.Message); }
        byte[]? lightStream = null; // kept for the sky parts' routes below
        // Baked lighting (mcc-baked-diffuse/v1): 18 floats a vertex = light uv + route, sh0..sh3, intensity; ranges decode
        // the atlas texels; each atlas = 8 coefficient layers + 2 intensity layers (RGBA8 PNG).
        if (root.TryGetProperty("lighting", out var lighting) && lighting.ValueKind == JsonValueKind.Object && lighting.GetProperty("schema").GetString() == "mcc-baked-diffuse/v1")
        {
            var file = Path.Combine(directory, lighting.GetProperty("vertices").GetString()!);
            var ranges = Floats(lighting.GetProperty("ranges"));
            if (File.Exists(file) && ranges.Length == 5)
            {
                var bytes = File.ReadAllBytes(file);
                if (bytes.Length == result.VertexCount * 72)
                {
                    result.Lighting = Buffer.Create(dev, BindFlags.VertexBuffer, bytes); result.Resources.Add(result.Lighting); result.HasLighting = true; lightStream = bytes;
                    result.LightRanges = new Vector4(ranges[0], ranges[1], ranges[2], ranges[3]); result.IntensityRange = ranges[4];
                    if (lighting.TryGetProperty("atlases", out var atlases) && atlases.ValueKind == JsonValueKind.Array)
                        foreach (var atlas in atlases.EnumerateArray())
                        {
                            var entry = new LightAtlas();
                            try
                            {
                                entry.Coefficients = LoadArray(dev, atlas.GetProperty("coefficients"), directory, result.Resources);
                                entry.Intensity = LoadArray(dev, atlas.GetProperty("intensity"), directory, result.Resources);
                            }
                            catch (Exception e) { result.TextureErrors.Add("atlas: " + e.Message); }
                            result.Atlases[atlas.GetProperty("index").GetInt32()] = entry;
                        }
                }
            }
        }
        var textures = new Dictionary<string, ShaderResourceView?>(StringComparer.OrdinalIgnoreCase);
        var srgbFiles = PrimarySrgbFiles(root);
        ShaderResourceView? TextureFor(string url, out bool missing, bool? srgbOverride = null)
        {
            missing = false;
            if (string.IsNullOrEmpty(url)) return null;
            var srgb = srgbOverride ?? srgbFiles.Contains(url); var key = srgbOverride == null ? url : url + (srgb ? "|srgb" : "|linear");
            if (!textures.TryGetValue(key, out var srv))
            {
                try { srv = LoadTexture(dev, Path.Combine(directory, url), result.Resources, srgb); if (srv != null) result.TexturesLoaded++; else { result.TexturesFailed++; if (result.TextureErrors.Count < 32) result.TextureErrors.Add(url + ": missing"); } }
                catch (Exception e) { srv = null; result.TexturesFailed++; if (result.TextureErrors.Count < 32) result.TextureErrors.Add(url + ": " + e.Message); }
                textures[key] = srv;
            }
            missing = srv == null; return srv;
        }
        // environment_mapping per_pixel (browser loadPerPixelEnvironments): a material's own environment_map cube from the native
        // lighting query export (query-object-bindings.json materials[].textures[environment_map].resource, mcc-source-cube/v1), a
        // terrain material's from its own record (terrain.environmentCube.resource). One texture per cube file; a cube that cannot
        // be read leaves the material without the environment term and is reported in the texture errors.
        Dictionary<string, JsonElement>? cubeBindings = null; JsonDocument? cubeDocument = null; var ownCubes = new Dictionary<string, ShaderResourceView?>(StringComparer.OrdinalIgnoreCase);
        ShaderResourceView? OwnCubeFrom(JsonElement meta, string what)
        {
            try
            {
                if (meta.ValueKind != JsonValueKind.Object || !meta.TryGetProperty("file", out var fileValue) || fileValue.ValueKind != JsonValueKind.String) return null;
                var name = fileValue.GetString() ?? ""; if (ownCubes.TryGetValue(name, out var known)) return known;
                ownCubes[name] = null;
                if (meta.TryGetProperty("unsupported", out var unsupported) && unsupported.ValueKind == JsonValueKind.String) throw new IOException(unsupported.GetString());
                if (!meta.TryGetProperty("encoding", out var encoding) || encoding.GetString() != "mcc-source-cube/v1" || !System.Text.RegularExpressions.Regex.IsMatch(name, "^query-(object|terrain)-cube-\\d+\\.bin$")) throw new IOException("unsupported cube resource");
                var path = Path.Combine(directory, name); if (!File.Exists(path)) throw new IOException("missing");
                string view = meta.GetProperty("view").GetString() ?? ""; int w = meta.GetProperty("width").GetInt32(), h = meta.GetProperty("height").GetInt32(), mips = Math.Max(1, meta.GetProperty("mips").GetInt32());
                Format format = view switch { "BC1_UNORM" => Format.BC1_UNorm, "BC1_UNORM_SRGB" => Format.BC1_UNorm_SRgb, "BC2_UNORM" => Format.BC2_UNorm, "BC2_UNORM_SRGB" => Format.BC2_UNorm_SRgb, "BC3_UNORM" => Format.BC3_UNorm, "BC3_UNORM_SRGB" => Format.BC3_UNorm_SRgb, "B8G8R8A8_UNORM" => Format.B8G8R8A8_UNorm, "B8G8R8A8_UNORM_SRGB" => Format.B8G8R8A8_UNorm_SRgb, "B8G8R8X8_UNORM" => Format.B8G8R8X8_UNorm, "B8G8R8X8_UNORM_SRGB" => Format.B8G8R8X8_UNorm_SRgb, _ => Format.Unknown };
                if (format == Format.Unknown || w < 1 || w > 4096 || h != w) throw new IOException("cube view " + view + " unsupported");
                int blockBytes = format switch { Format.BC1_UNorm or Format.BC1_UNorm_SRgb => 8, Format.BC2_UNorm or Format.BC2_UNorm_SRgb or Format.BC3_UNorm or Format.BC3_UNorm_SRgb => 16, _ => 0 };
                var bytes = File.ReadAllBytes(path); var ranges = new Dictionary<(int face, int mip), (int offset, int length)>();
                foreach (var sub in meta.GetProperty("subresources").EnumerateArray()) ranges[(sub.GetProperty("face").GetInt32(), sub.GetProperty("mip").GetInt32())] = (sub.GetProperty("offset").GetInt32(), sub.GetProperty("length").GetInt32());
                var handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
                try
                {
                    var boxes = new DataBox[6 * mips];
                    for (int face = 0; face < 6; face++) for (int mip = 0; mip < mips; mip++)
                    {
                        int mw = Math.Max(1, w >> mip); int pitch = blockBytes > 0 ? Math.Max(1, (mw + 3) / 4) * blockBytes : mw * 4, rows = blockBytes > 0 ? Math.Max(1, (mw + 3) / 4) : mw;
                        if (!ranges.TryGetValue((face, mip), out var range) || range.offset < 0 || range.offset + range.length > bytes.Length || range.length < pitch * rows) throw new IOException("cube face " + face + " mip " + mip + " range");
                        boxes[face * mips + mip] = new DataBox(handle.AddrOfPinnedObject() + range.offset, pitch, pitch * rows);
                    }
                    var texture = new Texture2D(dev, new Texture2DDescription { Width = w, Height = w, MipLevels = mips, ArraySize = 6, Format = format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource, OptionFlags = ResourceOptionFlags.TextureCube }, boxes);
                    result.Resources.Add(texture); var srv = new ShaderResourceView(dev, texture); result.Resources.Add(srv); ownCubes[name] = srv; result.OwnCubes++; return srv;
                }
                finally { handle.Free(); }
            }
            catch (Exception e) { result.OwnCubesMissing++; if (result.TextureErrors.Count < 32) result.TextureErrors.Add("environment cube " + what + ": " + e.Message); return null; }
        }
        ShaderResourceView? OwnCubeForTag(string? tag)
        {
            if (string.IsNullOrEmpty(tag)) return null;
            if (cubeBindings == null)
            {
                cubeBindings = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
                try
                {
                    var bindingsPath = Path.Combine(directory, "query-object-bindings.json");
                    if (File.Exists(bindingsPath))
                    {
                        cubeDocument = JsonDocument.Parse(File.ReadAllText(bindingsPath));
                        if (cubeDocument.RootElement.TryGetProperty("materials", out var boundMaterials) && boundMaterials.ValueKind == JsonValueKind.Array)
                            foreach (var bound in boundMaterials.EnumerateArray())
                            {
                                if (!bound.TryGetProperty("tag", out var boundTag) || boundTag.ValueKind != JsonValueKind.String || !bound.TryGetProperty("textures", out var boundTextures) || boundTextures.ValueKind != JsonValueKind.Array) continue;
                                foreach (var texture in boundTextures.EnumerateArray())
                                    if (texture.ValueKind == JsonValueKind.Object && texture.TryGetProperty("name", out var textureName) && textureName.ValueKind == JsonValueKind.String && textureName.GetString() == "environment_map" && texture.TryGetProperty("resource", out var resource) && resource.ValueKind == JsonValueKind.Object) { cubeBindings[boundTag.GetString() ?? ""] = resource; break; }
                            }
                    }
                }
                catch (Exception e) { if (result.TextureErrors.Count < 32) result.TextureErrors.Add("environment cube bindings: " + e.Message); }
            }
            if (!cubeBindings.TryGetValue(tag!, out var meta)) { result.OwnCubesMissing++; if (result.TextureErrors.Count < 32) result.TextureErrors.Add("environment cube " + tag + ": not exported"); return null; }
            return OwnCubeFrom(meta, tag!);
        }
        // Terrain constants (browser bindTerrain): morph / dynamic_morph blending, the active layers (material_i not off), the map slots by
        // name, each map's transform and addressing, the per-layer lighting (diffuse coefficient for the specular variants, specular
        // coefficient, power, fresnel steepness), specular contributions (analytical, area, environment, variant flag) and specular tint
        // (+ albedo blend). Shared by map terrain (scene.json materials[].terrain, resource.url) and object terrain shaders
        // (query-object-bindings.json rmtr materials, resource.file). Sets material.HasTerrain / TerrainMaps / TerrainConstants.
        bool TerrainConstantsFrom(Material material, Dictionary<string, string> options, Dictionary<string, float[]> args, string blending, IEnumerable<JsonElement> terrainMaps, string urlProperty)
        {
            float Scalar(string name, float fallback) => args.TryGetValue(name, out var v) && v.Length >= 1 ? v[0] : fallback;
            var constants = new float[TerrainConstantFloats]; var active = new float[4]; int activeCount = 0;
            for (int i = 0; i < 4; i++) { active[i] = options.TryGetValue("material_" + i, out var v) && v != "off" ? 1 : 0; activeCount += (int)active[i]; }
            var slotOf = new Dictionary<string, int>(StringComparer.Ordinal) { ["blend_map"] = 0 };
            for (int i = 0; i < 4; i++) { slotOf["base_map_m_" + i] = 1 + i * 4; slotOf["detail_map_m_" + i] = 2 + i * 4; slotOf["bump_map_m_" + i] = 3 + i * 4; slotOf["detail_bump_m_" + i] = 4 + i * 4; }
            var present = new bool[17]; bool valid = activeCount > 0;
            foreach (var map in terrainMaps)
            {
                var name = map.TryGetProperty("name", out var mn) ? mn.GetString() ?? "" : ""; if (!slotOf.TryGetValue(name, out var slot)) continue;
                if (!map.TryGetProperty("resource", out var resource) || resource.ValueKind != JsonValueKind.Object) continue;
                var url = resource.TryGetProperty(urlProperty, out var ru) ? ru.GetString() ?? "" : ""; var gamma = GammaOr(resource, 1);
                material.TerrainMaps[slot] = TextureFor(url, out _, gamma != 1); present[slot] = material.TerrainMaps[slot] != null;
                var transform = map.TryGetProperty("transform", out var tr) ? Floats(tr) : new float[] { 1, 1, 0, 0 }; if (transform.Length < 4) transform = new float[] { 1, 1, 0, 0 };
                Array.Copy(transform, 0, constants, slot * 4, 4);
                float addressU = map.TryGetProperty("addressU", out var au) ? Num(au, 0) : 0, addressV = map.TryGetProperty("addressV", out var av) ? Num(av, 0) : 0, filter = map.TryGetProperty("filter", out var fi) ? Num(fi, 0) : 0;
                if (addressU > 5 || addressV > 5 || filter > 6) valid = false;
                constants[68 + slot * 4] = addressU; constants[68 + slot * 4 + 1] = addressV; constants[68 + slot * 4 + 2] = filter; constants[68 + slot * 4 + 3] = gamma != 1 ? 1 : 0;
            }
            if (!present[0] && activeCount != 1) valid = false;
            for (int i = 0; i < 4 && valid; i++)
            {
                var variant = options.TryGetValue("material_" + i, out var v) ? v : "off"; bool spec = variant.StartsWith("diffuse_plus_specular", StringComparison.Ordinal);
                for (int c = 0; c < 4; c++) constants[136 + i * 4 + c] = present[1 + i * 4 + c] ? 1 + i * 4 + c : -1;
                if (active[i] > 0 && (!present[1 + i * 4] || !present[3 + i * 4] || (!present[2 + i * 4] && variant != "diffuse_plus_specular_plus_self_illum"))) valid = false;
                constants[152 + i * 4] = spec ? Scalar("diffuse_coefficient_m_" + i, 1) : 1; constants[152 + i * 4 + 1] = Scalar("specular_coefficient_m_" + i, 0); constants[152 + i * 4 + 2] = Scalar("specular_power_m_" + i, 1); constants[152 + i * 4 + 3] = Scalar("fresnel_curve_steepness_m_" + i, 5);
                constants[168 + i * 4] = Scalar("analytical_specular_contribution_m_" + i, 0); constants[168 + i * 4 + 1] = Scalar("area_specular_contribution_m_" + i, 0); constants[168 + i * 4 + 2] = Scalar("environment_specular_contribution_m_" + i, 0); constants[168 + i * 4 + 3] = spec ? 1 : 0;
                var specTint = args.TryGetValue("specular_tint_m_" + i, out var st) && st.Length >= 3 ? st : new float[] { 1, 1, 1 };
                constants[184 + i * 4] = specTint[0]; constants[184 + i * 4 + 1] = specTint[1]; constants[184 + i * 4 + 2] = specTint[2]; constants[184 + i * 4 + 3] = Scalar("albedo_specular_tint_blend_m_" + i, 0);
            }
            if (valid)
            {
                Array.Copy(active, 0, constants, 200, 4);
                constants[204] = Scalar("global_albedo_tint", 1); constants[205] = activeCount < 4 ? 1 : 0; constants[206] = present[0] ? 0 : -1; constants[207] = blending == "dynamic_morph" ? 1 : 0;
                var dynamicMaterial = args.TryGetValue("dynamic_material", out var dm) && dm.Length >= 4 ? dm : new float[] { 0, 0, 0, 0 }; Array.Copy(dynamicMaterial, 0, constants, 208, 4);
                constants[212] = Scalar("transition_sharpness", 1); constants[213] = Scalar("transition_threshold", 0);
                material.HasTerrain = true; material.TerrainConstants = constants; material.PhongMode = 0;
                return true;
            }
            return false;
        }
        var list = new List<Material>();
        foreach (var m in root.GetProperty("materials").EnumerateArray())
        {
            var material = new Material { Name = m.TryGetProperty("name", out var n) ? n.GetString() ?? "" : "", Opaque = !m.TryGetProperty("alphaMode", out var a) || a.GetString() is "opaque" or "clip" };
            material.AlphaMode = m.TryGetProperty("alphaMode", out var alphaModeValue) ? (alphaModeValue.GetString() switch { "clip" => 1, "blend" => 2, "pre_multiplied" => 3, "additive" => 4, "multiply" => 5, "double_multiply" => 6, _ => 0 }) : 0;
            if (m.TryGetProperty("alphaCutoff", out var alphaCutoffValue) && alphaCutoffValue.ValueKind == JsonValueKind.Number) material.AlphaCutoff = (float)alphaCutoffValue.GetDouble();
            if (m.TryGetProperty("decoratorSet", out var decoratorSetValue) && decoratorSetValue.ValueKind == JsonValueKind.Number) material.DecoratorSet = decoratorSetValue.GetInt32();
            string? albedoOption = null, materialModel = null, specularMask = null, bumpMapping = null, environmentMapping = null, selfIllumination = null, sourceTag = null; bool hasParameters = false;
            var booleanFlags = new Dictionary<string, bool>(StringComparer.Ordinal);
            var args = new Dictionary<string, float[]>(StringComparer.Ordinal); var options = new Dictionary<string, string>(StringComparer.Ordinal);
            if (m.TryGetProperty("nativeParameters", out var np) && np.ValueKind == JsonValueKind.Object)
            {
                hasParameters = true;
                // foliage_fx (rmfl): static_common_ps vertex lighting x albedo (the browser's nativeFoliage).
                if (np.TryGetProperty("renderFlags", out var rfl) && rfl.ValueKind == JsonValueKind.Number) material.FogFlags = rfl.GetInt32();
                if (np.TryGetProperty("customFogSettingIndex", out var cfi) && cfi.ValueKind == JsonValueKind.Number) material.FogIndex = cfi.GetInt32();
                if (np.TryGetProperty("sourceTag", out var sourceTagValue) && sourceTagValue.ValueKind == JsonValueKind.String) sourceTag = sourceTagValue.GetString();
                material.Foliage = np.TryGetProperty("sourceGroup", out var sourceGroup) && sourceGroup.ValueKind == JsonValueKind.String && (sourceGroup.GetString() ?? "").Trim() == "rmfl";
                if (np.TryGetProperty("categories", out var categories) && categories.ValueKind == JsonValueKind.Array)
                    foreach (var c in categories.EnumerateArray()) if (c.TryGetProperty("name", out var cn) && c.TryGetProperty("value", out var cv)) { var name = cn.GetString(); options[name ?? ""] = cv.GetString() ?? ""; if (name == "albedo") albedoOption = cv.GetString(); else if (name == "material_model") materialModel = cv.GetString(); else if (name == "specular_mask") specularMask = cv.GetString(); else if (name == "bump_mapping") bumpMapping = cv.GetString(); else if (name == "environment_mapping") environmentMapping = cv.GetString(); else if (name == "self_illumination") selfIllumination = cv.GetString(); }
                if (np.TryGetProperty("arguments", out var arguments) && arguments.ValueKind == JsonValueKind.Array)
                    foreach (var arg in arguments.EnumerateArray()) if (arg.TryGetProperty("name", out var an) && arg.TryGetProperty("value", out var av)) args[an.GetString() ?? ""] = Floats(av);
                if (np.TryGetProperty("diffuseCoefficient", out var dc)) material.DiffuseCoefficient = Num(dc, 1);
                if (np.TryGetProperty("booleans", out var booleans) && booleans.ValueKind == JsonValueKind.Array)
                    foreach (var flag in booleans.EnumerateArray()) if (flag.TryGetProperty("name", out var fnm) && flag.TryGetProperty("value", out var fv) && (fv.ValueKind == JsonValueKind.True || fv.ValueKind == JsonValueKind.False)) { var flagName = fnm.GetString(); booleanFlags[flagName ?? ""] = fv.ValueKind == JsonValueKind.True; if (fv.ValueKind != JsonValueKind.True) continue; if (flagName == "order3_area_specular") material.PhongOrder3 = true; else if (flagName == "no_dynamic_lights") material.NoDynamicLights = true; }
            }
            if (m.TryGetProperty("baseMap", out var b) && b.ValueKind == JsonValueKind.Object)
            {
                var url = b.GetProperty("url").GetString() ?? "";
                material.BaseGamma = srgbFiles.Contains(url) ? 1 : GammaOr(b, 2.2f);
                if (b.TryGetProperty("tiling", out var t)) { var tiling = Floats(t); if (tiling.Length >= 2) material.Tiling = new Vector2(tiling[0], tiling[1]); }
                material.Base = TextureFor(url, out material.BaseMissing);
            }
            // Opacity (browser slot 7: opacityMap || baseMap, with its tiling): the clip test and the blend-mode alpha source.
            if (m.TryGetProperty("opacityMap", out var opacityMap) && opacityMap.ValueKind == JsonValueKind.Object) { var url = opacityMap.GetProperty("url").GetString() ?? ""; if (opacityMap.TryGetProperty("tiling", out var ot)) { var tiling = Floats(ot); if (tiling.Length >= 2) material.OpacityTile = new Vector2(tiling[0], tiling[1]); } material.Opacity = TextureFor(url, out _); }
            else if (m.TryGetProperty("baseMap", out var opacityBase) && opacityBase.ValueKind == JsonValueKind.Object) { if (opacityBase.TryGetProperty("tiling", out var ot)) { var tiling = Floats(ot); if (tiling.Length >= 2) material.OpacityTile = new Vector2(tiling[0], tiling[1]); } material.Opacity = material.Base; }
            if (m.TryGetProperty("detailMap", out var d) && d.ValueKind == JsonValueKind.Object)
            {
                var url = d.GetProperty("url").GetString() ?? "";
                material.DetailGamma = srgbFiles.Contains(url) ? 1 : GammaOr(d, 2.2f);
                material.Detail = TextureFor(url, out material.DetailMissing);
            }
            // Normal map (browser: hasNormal = a normal map; its tiling; bump_map zw offset) and the detail normal (bump_mapping
            // 'detail' with a detail normal map; 'detail_masked' needs the opacity/emissive mask and is not ported).
            if (m.TryGetProperty("normalMap", out var nm) && nm.ValueKind == JsonValueKind.Object)
            {
                var url = nm.GetProperty("url").GetString() ?? "";
                if (nm.TryGetProperty("tiling", out var t)) { var tiling = Floats(t); if (tiling.Length >= 2) material.NormalTile = new Vector2(tiling[0], tiling[1]); }
                material.Normal = TextureFor(url, out _);
            }
            if (m.TryGetProperty("normalDetailMap", out var nd) && nd.ValueKind == JsonValueKind.Object && bumpMapping == "detail")
            {
                material.NormalDetail = TextureFor(nd.GetProperty("url").GetString() ?? "", out _); material.HasNormalDetail = material.NormalDetail != null;
            }
            if (args.TryGetValue("bump_map", out var bumpMap) && bumpMap.Length >= 4) material.NormalOffset = new Vector2(bumpMap[2], bumpMap[3]);
            if (args.TryGetValue("bump_detail_map", out var bumpDetail) && bumpDetail.Length >= 4) material.NormalDetailTransform = new Vector4(bumpDetail[0], bumpDetail[1], bumpDetail[2], bumpDetail[3]);
            if (args.TryGetValue("bump_detail_coefficient", out var bumpCoefficient) && bumpCoefficient.Length >= 1) material.NormalDetailCoefficient = bumpCoefficient[0];
            // The browser's default albedo chain: albedo option 'default' with a detail map (nativeAlbedo): base^gamma *
            // detail^gamma * 4.59479 * albedo_color; base_map's zw offset applies; without it the base alone.
            // Multi-detail albedo (browser multiDetail, H3EK albedo_fx calc_albedo_two_detail_ps / detail_blend / two_detail_black_point):
            // both detail maps; two_detail = base x detail x detail2 x 4.59479^2. Before this the host drew these materials as the base alone
            // (Standoff: 26 two_detail materials, e.g. bunker_window_parts / bunker_plate_ext_2side white far walls).
            int detailMode = albedoOption == "two_detail" ? 1 : albedoOption == "detail_blend" ? 2 : albedoOption == "two_detail_black_point" ? 3 : albedoOption == "two_detail_overlay" ? 4 : albedoOption == "three_detail_blend" ? 5 : 0;
            string? thirdKey = detailMode == 4 ? "detailOverlayMap" : detailMode == 5 ? "detail3Map" : null; JsonElement d3 = default;
            bool thirdOk = thirdKey == null || (m.TryGetProperty(thirdKey, out d3) && d3.ValueKind == JsonValueKind.Object);
            if (hasParameters && detailMode > 0 && thirdOk && material.Detail != null && selfIllumination != "plasma" && m.TryGetProperty("detail2Map", out var d2) && d2.ValueKind == JsonValueKind.Object)
            {
                var url2 = d2.GetProperty("url").GetString() ?? "";
                material.Detail2Gamma = srgbFiles.Contains(url2) ? 1 : GammaOr(d2, 2.2f);
                material.Detail2 = TextureFor(url2, out _);
                if (thirdKey != null) { var url3 = d3.GetProperty("url").GetString() ?? ""; material.Detail3Gamma = srgbFiles.Contains(url3) ? 1 : GammaOr(d3, 2.2f); material.Detail3 = TextureFor(url3, out _); }
                if (material.Detail2 != null && (thirdKey == null || material.Detail3 != null)) material.DetailMode = detailMode;
            }
            if (material.DetailMode > 0 && args.TryGetValue("detail_map2", out var dt2) && dt2.Length >= 4) material.Detail2Transform = new Vector4(dt2[0], dt2[1], dt2[2], dt2[3]);
            if (material.DetailMode >= 4 && args.TryGetValue(material.DetailMode == 5 ? "detail_map3" : "detail_map_overlay", out var dt3) && dt3.Length >= 4) material.Detail3Transform = new Vector4(dt3[0], dt3[1], dt3[2], dt3[3]);
            // color_mask albedo (12-03; browser colorMask qualification): the mask map, a detail map, the five arguments, neutral_gray > 0.
            if (hasParameters && albedoOption == "color_mask" && material.Detail != null && selfIllumination != "plasma" && m.TryGetProperty("colorMaskMap", out var colorMaskMap) && colorMaskMap.ValueKind == JsonValueKind.Object
                && new[] { "color_mask_map", "albedo_color", "albedo_color2", "albedo_color3", "neutral_gray" }.All(args.ContainsKey) && args["neutral_gray"].Length >= 3 && args["neutral_gray"].Take(3).All(v => v > 0))
            {
                var mask = TextureFor(colorMaskMap.GetProperty("url").GetString() ?? "", out _);
                if (mask != null)
                {
                    material.Detail2 = mask; material.DetailMode = 6; var transform = args["color_mask_map"]; if (transform.Length >= 4) material.Detail2Transform = new Vector4(transform[0], transform[1], transform[2], transform[3]);
                    var c2 = args["albedo_color2"]; var c3 = args["albedo_color3"]; var gray = args["neutral_gray"];
                    if (c2.Length >= 4) material.AlbedoTint2 = new Vector4(c2[0], c2[1], c2[2], c2[3]); if (c3.Length >= 4) material.AlbedoTint3 = new Vector4(c3[0], c3[1], c3[2], c3[3]); material.NeutralGray = new Vector3(gray[0], gray[1], gray[2]);
                }
            }
            material.NativeAlbedo = hasParameters && (albedoOption == "default" || material.DetailMode > 0) && material.Detail != null;
            // Albedo option 'constant_color' (browser constantAlbedo; H3EK albedo_fx calc_albedo_constant_color_ps): no base map,
            // albedo = albedo_color.rgb and the specular mask = albedo_color.a. Sky domes on most maps and the plasma / blackness
            // quads use it; without this branch the host sampled its white fallback texture instead.
            material.ConstantAlbedo = hasParameters && albedoOption == "constant_color";
            if (args.TryGetValue("albedo_color", out var tint) && tint.Length >= 4) material.AlbedoTint = new Vector4(tint[0], tint[1], tint[2], tint[3]);
            if (args.TryGetValue("detail_map", out var dt) && dt.Length >= 4) material.DetailTransform = new Vector4(dt[0], dt[1], dt[2], dt[3]);
            if (material.NativeAlbedo && args.TryGetValue("base_map", out var bm) && bm.Length >= 4) material.BaseOffset = new Vector2(bm[2], bm[3]);
            // Specular, as the browser qualifies it: the albedo chain on, a phong material model, a mask from the diffuse or none.
            float Scalar(string name, float fallback) => args.TryGetValue(name, out var v) && v.Length >= 1 ? v[0] : fallback;
            Vector3 Vec3(string name) => args.TryGetValue(name, out var v) && v.Length >= 3 ? new Vector3(v[0], v[1], v[2]) : Vector3.Zero;
            // specular_mask_from_texture qualifies with its map (browser textureMask); the map is a raw (linear) texture.
            // World parallax, as the browser qualifies it: option simple / interpolated, the height map exported, both arguments present (a sky part only when the material is opaque: parallaxParams.z).
            if (options.TryGetValue("parallax", out var parallaxOption) && (parallaxOption == "simple" || parallaxOption == "interpolated") && args.TryGetValue("height_map", out var heightTransform) && heightTransform.Length >= 4 && args.ContainsKey("height_scale") && m.TryGetProperty("heightMap", out var heightMapValue) && heightMapValue.ValueKind == JsonValueKind.Object)
            {
                material.HeightMap = TextureFor(heightMapValue.GetProperty("url").GetString() ?? "", out _);
                if (material.HeightMap != null && Math.Abs(heightTransform[0]) > 1e-9f && Math.Abs(heightTransform[1]) > 1e-9f) { material.HeightTransform = new Vector4(heightTransform[0], heightTransform[1], heightTransform[2], heightTransform[3]); material.HeightScale = Scalar("height_scale", 0); material.ParallaxMode = parallaxOption == "interpolated" ? 2 : 1; }
            }
            if (specularMask == "specular_mask_from_texture" && selfIllumination != "plasma" && m.TryGetProperty("specularMap", out var specularMapValue) && specularMapValue.ValueKind == JsonValueKind.Object)
            {
                material.SpecularMap = TextureFor(specularMapValue.GetProperty("url").GetString() ?? "", out _);
                if (args.TryGetValue("specular_mask_texture", out var maskTransform) && maskTransform.Length >= 4) material.SpecularTransform = new Vector4(maskTransform[0], maskTransform[1], maskTransform[2], maskTransform[3]);
            }
            var maskOk = specularMask is "no_specular_mask" or "specular_mask_from_diffuse" || material.SpecularMap != null;
            if (material.NativeAlbedo && maskOk && materialModel == "two_lobe_phong" && new[] { "normal_specular_power", "glancing_specular_power", "fresnel_curve_steepness", "albedo_specular_tint_blend", "specular_coefficient", "analytical_specular_contribution", "area_specular_contribution", "analytical_anti_shadow_control", "normal_specular_tint", "glancing_specular_tint" }.All(args.ContainsKey))
            {
                material.PhongMode = 1;
                material.PhongPower = new Vector4(Scalar("normal_specular_power", 1), Scalar("glancing_specular_power", 1), Scalar("fresnel_curve_steepness", 1), Scalar("albedo_specular_tint_blend", 0));
                material.PhongScale = new Vector4(Scalar("specular_coefficient", 0), Scalar("analytical_specular_contribution", 0), Scalar("area_specular_contribution", 0), Scalar("analytical_anti_shadow_control", 0));
                material.NormalTint = Vec3("normal_specular_tint"); material.GlancingTint = Vec3("glancing_specular_tint");
            }
            else if (material.NativeAlbedo && maskOk && materialModel == "single_lobe_phong" && new[] { "roughness", "specular_tint", "specular_coefficient", "analytical_specular_contribution", "area_specular_contribution" }.All(args.ContainsKey))
            {
                material.PhongMode = 2; material.Roughness = Scalar("roughness", 1); material.SingleTint = Vec3("specular_tint");
                material.PhongScale = new Vector4(Scalar("specular_coefficient", 0), Scalar("analytical_specular_contribution", 0), Scalar("area_specular_contribution", 0), 0);
            }
            // Glass (browser nativeGlass: material_model glass, any blend mode, self illumination off, the seven arguments): mode 4;
            // material_models_fx defines BLEND_FRESNEL for every glass shader; blend_mode only picks the render-target state (Narrows riverworld_glass is alpha_blend).
            // PhongPower = roughness, fresnel coefficient, fresnel curve steepness, fresnel curve bias; PhongScale = specular coefficient,
            // analytical and area contributions.
            else if (material.NativeAlbedo && materialModel == "glass" && (options.TryGetValue("self_illumination", out var glassIllum) ? glassIllum : "off") == "off" && new[] { "roughness", "fresnel_coefficient", "fresnel_curve_steepness", "fresnel_curve_bias", "specular_coefficient", "analytical_specular_contribution", "area_specular_contribution" }.All(args.ContainsKey))
            {
                material.PhongMode = 4; material.PhongPower = new Vector4(Scalar("roughness", 0), Scalar("fresnel_coefficient", 0), Scalar("fresnel_curve_steepness", 1), Scalar("fresnel_curve_bias", 0));
                material.PhongScale = new Vector4(Scalar("specular_coefficient", 0), Scalar("analytical_specular_contribution", 0), Scalar("area_specular_contribution", 0), 0);
            }
            // Cook-Torrance (browser nativeCook qualification: the albedo chain on, not plasma, the model, the use_material_texture flag
            // declared and its map present when set, the seven arguments, a supported mask): mode 5.
            else if (material.NativeAlbedo && maskOk && selfIllumination != "plasma" && materialModel is "cook_torrance" or "cook_torrance_rim_fresnel" && booleanFlags.TryGetValue("use_material_texture", out var useMaterialTexture)
                && new[] { "fresnel_color", "roughness", "specular_coefficient", "specular_tint", "albedo_blend", "analytical_specular_contribution", "analytical_anti_shadow_control" }.All(args.ContainsKey))
            {
                ShaderResourceView? materialTexture = null;
                if (useMaterialTexture && m.TryGetProperty("cookMaterialMap", out var cookMap) && cookMap.ValueKind == JsonValueKind.Object) materialTexture = TextureFor(cookMap.GetProperty("url").GetString() ?? "", out _, false);
                if (!useMaterialTexture || materialTexture != null)
                {
                    bool rimModel = materialModel == "cook_torrance_rim_fresnel", lookups = result.CookLookups != null && result.CookLookups.Length >= 3 && result.CookLookups[0] != null && result.CookLookups[1] != null;
                    material.PhongMode = 5; material.CookMaterial = materialTexture;
                    material.CookParameters = new Vector4(Scalar("specular_coefficient", 0), Scalar("albedo_blend", 0), Scalar("environment_map_specular_contribution", 0), Scalar("roughness", 1));
                    material.CookFresnel = Vec3("fresnel_color"); material.CookTint = Vec3("specular_tint"); material.CookAnalytic = Scalar("analytical_specular_contribution", 0); material.CookAntiShadow = Scalar("analytical_anti_shadow_control", 0);
                    material.CookArea = new Vector4(Scalar("area_specular_contribution", 0), Scalar("fresnel_power", 1), Scalar("rim_fresnel_coefficient", 0), Scalar("rim_fresnel_power", 1));
                    material.CookRimColor = Vec3("rim_fresnel_color"); material.CookRimAlbedoBlend = Scalar("rim_fresnel_albedo_blend", 0); material.CookEnvFresnel = Vec3("fresnel_color_environment");
                    if (args.TryGetValue("material_texture", out var materialTransform) && materialTransform.Length >= 4) material.CookMaterialTransform = new Vector4(materialTransform[0], materialTransform[1], materialTransform[2], materialTransform[3]);
                    bool Flag(string name) => booleanFlags.TryGetValue(name, out var on) && on;
                    material.CookFlags = (rimModel ? 1 : 0) + (useMaterialTexture ? 2 : 0) + (Flag("albedo_blend_with_specular_tint") ? 4 : 0) + (Flag("use_fresnel_color_environment") ? 8 : 0) + (lookups ? 16 : 0) + (material.PhongOrder3 && result.CookLookups![2] != null ? 32 : 0);
                }
            }
            // Environment mapping as the browser qualifies it for the phong, glass and cook models. 'dynamic': the three arguments (glass:
            // tint and roughness scale), the cube chosen per part (reflectionCube). 'per_pixel' (12-03): the material's own cube with
            // env_tint_color and, outside glass, environment_map_specular_contribution; no roughness lod.
            bool glassModel = material.PhongMode == 4;
            if (material.PhongMode != 0 && selfIllumination != "plasma" && environmentMapping == "dynamic" && (glassModel ? new[] { "env_tint_color", "env_roughness_scale" } : new[] { "environment_map_specular_contribution", "env_tint_color", "env_roughness_scale" }).All(args.ContainsKey))
            {
                material.HasEnvironment = true; material.EnvironmentTint = Vec3("env_tint_color");
                material.EnvironmentScale = new Vector2(Scalar("environment_map_specular_contribution", 0), Scalar("env_roughness_scale", 1));
            }
            else if (material.PhongMode != 0 && selfIllumination != "plasma" && environmentMapping == "per_pixel" && (glassModel ? new[] { "env_tint_color" } : new[] { "environment_map_specular_contribution", "env_tint_color" }).All(args.ContainsKey))
            {
                material.OwnCube = OwnCubeForTag(sourceTag);
                if (material.OwnCube != null) { material.HasEnvironment = true; material.EnvironmentTint = Vec3("env_tint_color"); material.EnvironmentScale = new Vector2(Scalar("environment_map_specular_contribution", 0), Scalar("env_roughness_scale", 1)); }
            }
            material.NoSpecularMask = specularMask == "no_specular_mask";
            // Terrain (browser bindTerrain): morph / dynamic_morph blending, the active layers (material_i not off), the map slots by
            // name, each map's transform and addressing, the per-layer lighting (diffuse coefficient for the specular variants,
            // specular coefficient, power, fresnel steepness), specular contributions (analytical, area, environment, variant flag)
            // and specular tint (+ albedo blend). The environment term takes the part's cube with env_tint_color / env_roughness_scale.
            if (m.TryGetProperty("terrain", out var terrain) && terrain.ValueKind == JsonValueKind.Object && terrain.TryGetProperty("maps", out var terrainMaps) && terrainMaps.ValueKind == JsonValueKind.Array
                && options.TryGetValue("blending", out var blending) && (blending == "morph" || blending == "dynamic_morph"))
            {
                if (TerrainConstantsFrom(material, options, args, blending, terrainMaps.EnumerateArray(), "url"))
                {
                    if (options.TryGetValue("environment_map", out var terrainEnv) && terrainEnv == "dynamic" && args.ContainsKey("env_tint_color") && args.ContainsKey("env_roughness_scale"))
                    { material.HasEnvironment = true; material.EnvironmentTint = Vec3("env_tint_color"); material.EnvironmentScale = new Vector2(0, Scalar("env_roughness_scale", 1)); }
                    // Terrain environment_map per_pixel (browser terrainCubes: the cube travels with the terrain record).
                    else if (terrainEnv == "per_pixel" && args.ContainsKey("env_tint_color") && terrain.TryGetProperty("environmentCube", out var terrainCube) && terrainCube.ValueKind == JsonValueKind.Object && terrainCube.TryGetProperty("resource", out var terrainCubeResource))
                    { material.OwnCube = OwnCubeFrom(terrainCubeResource, sourceTag ?? "terrain"); if (material.OwnCube != null) { material.HasEnvironment = true; material.EnvironmentTint = Vec3("env_tint_color"); material.EnvironmentScale = new Vector2(0, 1); } }
                }
            }
            if (hasParameters) ParseMapEmission(m, material, args, options, selfIllumination, materialModel, albedoOption, srgbFiles, url => TextureFor(url, out _));
            list.Add(material);
        }
        cubeDocument?.Dispose();
        result.Materials = list.ToArray();
        // Object terrain shaders (rmtr on render models, e.g. Sandbox forge blocks stone_box_objects): query-object-bindings.json
        // materials of group rmtr, keyed by their shader tag id (the page sends it in record word 4 with MATERIAL_FLAG terrain 8192).
        // The same terrain constants as the map's; the object pass shades them by terrain_fx static_sh with the object's probe.
        try
        {
            var objectBindingsPath = Path.Combine(directory, "query-object-bindings.json");
            if (File.Exists(objectBindingsPath))
            {
                using var objectBindings = JsonDocument.Parse(File.ReadAllText(objectBindingsPath));
                if (objectBindings.RootElement.TryGetProperty("materials", out var boundMaterials) && boundMaterials.ValueKind == JsonValueKind.Array)
                    foreach (var bound in boundMaterials.EnumerateArray())
                    {
                        if (!bound.TryGetProperty("tagId", out var tagIdValue) || tagIdValue.ValueKind != JsonValueKind.Number || !bound.TryGetProperty("binding", out var binding) || binding.ValueKind != JsonValueKind.Object) continue;
                        if (!binding.TryGetProperty("sourceGroup", out var group) || group.ValueKind != JsonValueKind.String || (group.GetString() ?? "").Trim() != "rmtr") continue;
                        if (!bound.TryGetProperty("textures", out var boundTextures) || boundTextures.ValueKind != JsonValueKind.Array) continue;
                        var terrainOptions = new Dictionary<string, string>(StringComparer.Ordinal); var terrainArgs = new Dictionary<string, float[]>(StringComparer.Ordinal);
                        if (binding.TryGetProperty("categories", out var cats) && cats.ValueKind == JsonValueKind.Array) foreach (var c in cats.EnumerateArray()) if (c.TryGetProperty("name", out var cn) && c.TryGetProperty("value", out var cv)) terrainOptions[cn.GetString() ?? ""] = cv.GetString() ?? "";
                        if (binding.TryGetProperty("arguments", out var targs) && targs.ValueKind == JsonValueKind.Array) foreach (var arg in targs.EnumerateArray()) if (arg.TryGetProperty("name", out var an) && arg.TryGetProperty("value", out var av)) terrainArgs[an.GetString() ?? ""] = Floats(av);
                        if (!terrainOptions.TryGetValue("blending", out var objectBlending) || (objectBlending != "morph" && objectBlending != "dynamic_morph")) { result.ObjectTerrainsRefused++; continue; }
                        var terrainMaterial = new Material { Name = bound.TryGetProperty("tag", out var tn) ? tn.GetString() ?? "" : "" };
                        if (!TerrainConstantsFrom(terrainMaterial, terrainOptions, terrainArgs, objectBlending, boundTextures.EnumerateArray(), "file")) { result.ObjectTerrainsRefused++; continue; }
                        // environment_map per_pixel: the material's own cube (calc_environment_map_per_pixel_ps), bound for the draw in place of t15.
                        if (terrainOptions.TryGetValue("environment_map", out var objectEnv) && objectEnv == "per_pixel")
                            foreach (var tex in boundTextures.EnumerateArray()) if (tex.TryGetProperty("name", out var texName) && texName.GetString() == "environment_map" && tex.TryGetProperty("resource", out var cubeResource)) { terrainMaterial.OwnCube = OwnCubeFrom(cubeResource, terrainMaterial.Name); break; }
                        result.ObjectTerrains[tagIdValue.GetInt32()] = terrainMaterial;
                    }
            }
        }
        catch (Exception e) { if (result.TextureErrors.Count < 32) result.TextureErrors.Add("object terrain: " + e.Message); }
        // The light of a sky section that carries no vertex radiance stream (light route 0). The sky is an object in the game: its
        // light record is its own render model's SH (halo3.dll 28C363..28C497: scenery, object flag +0x15C bit 2 -> render model +0xF4 /
        // +0x134 / +0x174, dominant light from 22B560), and a section without the stream draws through the single-probe entry point
        // with its whole material model. scene.json lightingSpatial.skyFallback.skies carries that SH per scenario sky; the part's
        // "model" names the render model. Sections with the stream keep static_per_vertex_color (the stream x albedo).
        var skyProbes = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        try
        {
            if (root.TryGetProperty("lightingSpatial", out var skySpatial) && skySpatial.ValueKind == JsonValueKind.Object && skySpatial.TryGetProperty("skyFallback", out var skyFallback) && skyFallback.ValueKind == JsonValueKind.Object
                && skyFallback.TryGetProperty("skies", out var skies) && skies.ValueKind == JsonValueKind.Array)
                foreach (var entry in skies.EnumerateArray())
                {
                    if (entry.ValueKind != JsonValueKind.Object || !entry.TryGetProperty("renderModel", out var skyModel) || skyModel.ValueKind != JsonValueKind.String || skyProbes.ContainsKey(skyModel.GetString()!) || !entry.TryGetProperty("sh", out var shValue) || shValue.ValueKind != JsonValueKind.Array) continue;
                    var sh = shValue.EnumerateArray().Select(Floats).ToArray(); if (sh.Length != 3 || sh.Any(c => c.Length != 9)) continue;
                    var light = Probes.ExpandFullSh(sh); var packet = ProbePacket(light.Sh, light.Direction, light.Intensity); if (packet == null) continue;
                    int index = SkyProbeBase + skyProbes.Count; result.Probes[index] = packet; skyProbes[skyModel.GetString()!] = index;
                }
        }
        catch (Exception e) { if (result.TextureErrors.Count < 32) result.TextureErrors.Add("sky light: " + e.Message); }
        // The sky's blended layers sort as the parts of one object (halo3_tag_test 0x140937407 -> 0x140931AC0, the rule of
        // slice/render-model-sorting.js): point = the part's sorting position, or the model's zero point for a mesh flagged
        // UseRegionIndexForSorting, and key = -(view depth + 0.1 x region index). Every sky mesh of the multiplayer maps carries the
        // flag, so the layers have one fixed order, the highest region first, whatever the camera looks at. Tables: scene.json
        // renderModelSorting. With the layers' bounds centres (until 12-13) Blackout's water was drawn over its ice from half of the
        // directions.
        var skyOrders = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
        if (root.TryGetProperty("renderModelSorting", out var sortTable) && sortTable.ValueKind == JsonValueKind.Object && sortTable.TryGetProperty("models", out var sortModels) && sortModels.ValueKind == JsonValueKind.Array)
            foreach (var m in sortModels.EnumerateArray()) if (m.TryGetProperty("tag", out var sortTag) && sortTag.ValueKind == JsonValueKind.String) skyOrders[sortTag.GetString()!] = m;
        bool SkyOrder(JsonElement p, Part part)
        {
            if (!p.TryGetProperty("model", out var modelName) || modelName.ValueKind != JsonValueKind.String || !skyOrders.TryGetValue(modelName.GetString()!, out var model) || !p.TryGetProperty("scenarioMesh", out var meshValue) || meshValue.ValueKind != JsonValueKind.Number) return false;
            if (!model.TryGetProperty("regions", out var regions) || regions.ValueKind != JsonValueKind.Array || !model.TryGetProperty("meshes", out var meshes) || meshes.ValueKind != JsonValueKind.Array) return false;
            int mesh = meshValue.GetInt32(), region = -1, r = 0; var meshRows = meshes.EnumerateArray().ToArray(); if (mesh < 0 || mesh >= meshRows.Length) return false;
            foreach (var entry in regions.EnumerateArray())
            {
                if (entry.TryGetProperty("permutations", out var permutations) && permutations.ValueKind == JsonValueKind.Array)
                    foreach (var q in permutations.EnumerateArray()) { int first = q.GetProperty("mesh").GetInt32(), count = Math.Max(1, q.GetProperty("count").GetInt32()); if (first >= 0 && mesh >= first && mesh < first + count) { region = r; break; } }
                if (region >= 0) break; r++;
            }
            // A mesh that sorts by its part position keeps the caller's point: none of the maps' skies has one.
            if (region < 0 || !meshRows[mesh].TryGetProperty("regionSort", out var regionSort) || regionSort.ValueKind != JsonValueKind.True) return false;
            part.Centre = Vector3.Zero; part.SortBias = 0.1f * region; return true;
        }
        var parts = new List<Part>();
        int sourcePartIndex = -1;
        foreach (var p in root.GetProperty("parts").EnumerateArray())
        {
            sourcePartIndex++;
            var part = new Part { Start = p.GetProperty("start").GetInt32(), Count = p.GetProperty("count").GetInt32(), Material = p.GetProperty("material").GetInt32(), Sky = p.TryGetProperty("sky", out var s) && s.ValueKind == JsonValueKind.True, TwoSided = p.TryGetProperty("twoSided", out var ts) && ts.ValueKind == JsonValueKind.True };
            if (p.TryGetProperty("lightAtlas", out var la) && la.ValueKind == JsonValueKind.Number) part.LightAtlas = la.GetInt32();
            if (p.TryGetProperty("reflectionCube", out var rc) && rc.ValueKind == JsonValueKind.Number) part.ReflectionCube = rc.GetInt32();
            if (p.TryGetProperty("singleProbe", out var sp) && sp.ValueKind == JsonValueKind.Number) { var probe = sp.GetInt32(); if (probe >= 0 && probe < (1 << 20)) part.SingleProbe = probe; }
            if (part.Count > 0 && part.Start >= 0 && part.Start + part.Count <= result.IndexCount)
            {
                part.SourceIndex = sourcePartIndex; parts.Add(part);
                if (part.Sky && lightStream != null && p.TryGetProperty("model", out var partModel) && partModel.ValueKind == JsonValueKind.String && skyProbes.TryGetValue(partModel.GetString()!, out var skyProbe))
                {
                    int first = BitConverter.ToInt32(indices, part.Start * 4);
                    if (first >= 0 && first < result.VertexCount && BitConverter.ToSingle(lightStream, first * 72 + 8) < 0.5f) 
                    {
                        // Its dynamic environment map is the default cube: the sky branch of 28C2C4 fills the light and jumps over the cube
                        // pick (2B6BC8), so the record keeps 2779B0's index -1, for which 288304 binds default_dynamic_cube_map.
                        part.SingleProbe = skyProbe; part.ReflectionCube = -1; result.SkyProbeParts++;
                    }
                }
                if (part.Sky && SkyOrder(p, part)) continue;
                // Its sort position for the transparent list (DrawTransparents): the engine's point when the scene carries it
                // (extractor SortPositions, "cluster transparents" 0x1408E1F20: the part's part-sorting-position entry, else the
                // origin for a cluster part / the instance origin for an instance part, bias 0); older scenes: the centre of its
                // vertices' bounds (position = floats 0-2).
                if (p.TryGetProperty("sort", out var sortPoint) && sortPoint.ValueKind == JsonValueKind.Array)
                {
                    var xyz = new float[3]; int n = 0;
                    foreach (var v in sortPoint.EnumerateArray()) { if (n < 3) xyz[n] = (float)v.GetDouble(); n++; }
                    if (n == 3) { part.Centre = new Vector3(xyz[0], xyz[1], xyz[2]); result.NativeSortParts++; continue; }
                }
                var lo = new Vector3(float.MaxValue); var hi = new Vector3(float.MinValue);
                for (int k = part.Start, e = part.Start + part.Count; k < e; k++)
                {
                    int v = BitConverter.ToInt32(indices, k * 4); if (v < 0 || v >= result.VertexCount) continue;
                    var q = new Vector3(BitConverter.ToSingle(vertices, v * 32), BitConverter.ToSingle(vertices, v * 32 + 4), BitConverter.ToSingle(vertices, v * 32 + 8));
                    lo = Vector3.Min(lo, q); hi = Vector3.Max(hi, q);
                }
                part.Centre = lo.X <= hi.X ? (lo + hi) * 0.5f : Vector3.Zero;
            }
        }
        // Material order: one texture bind per run; sky last.
        // Browser map pass order: the opaque (and clip) parts by material, the sky, then the blend, pre_multiplied and additive parts
        // in part order (blended, no depth write).
        int ModeOf(Part p) { if (p.Sky) return 1; var mode = p.Material >= 0 && p.Material < result.Materials.Length ? result.Materials[p.Material].AlphaMode : 0; return mode >= 2 ? mode : 0; }
        result.Parts = parts.OrderBy(ModeOf).ThenBy(p => ModeOf(p) >= 2 ? 0 : p.Material).ThenBy(p => ModeOf(p) >= 2 ? 0 : p.LightAtlas).ToArray();
        try { ReadDecorators(dev, directory, result); } catch (Exception error) { result.DecoratorError = error.Message; result.DecoratorVertices = null; }
        try { ReadLensFlareTextures(dev, directory, root, result); } catch (Exception error) { result.LensFlareError = error.Message; }
        // The patchy fog bitmap (skya +0x04, a raw map texture: PatchyFogPS stage 0 has no sRGB read).
        { var pfUrl = root.TryGetProperty("atmosphere", out var pfAtm) && pfAtm.ValueKind == JsonValueKind.Object && pfAtm.TryGetProperty("controls", out var pfControls) && pfControls.ValueKind == JsonValueKind.Object && pfControls.TryGetProperty("patchyFog", out var pfMeta) && pfMeta.ValueKind == JsonValueKind.Object ? MapUrl(pfMeta, "texture") : null; if (pfUrl != null) result.PatchyFogNoise = TextureFor(pfUrl, out _); }
        // Exposure weight (mcc-exposure-weight/v1: RGBA8 w x h, green channel = the meter's weight_sampler; local-scene.js loadExposureWeight).
        if (root.TryGetProperty("exposureWeight", out var ew) && ew.ValueKind == JsonValueKind.Object && ew.TryGetProperty("width", out var eww) && ew.TryGetProperty("height", out var ewh))
        {
            var file = Path.Combine(directory, ew.TryGetProperty("file", out var ewFile) ? ewFile.GetString() ?? "exposure-weight.bin" : "exposure-weight.bin"); int w = eww.GetInt32(), h = ewh.GetInt32();
            if (File.Exists(file) && w > 0 && h > 0 && w <= 4096 && h <= 4096)
            {
                var bytes = File.ReadAllBytes(file);
                if (bytes.Length == w * h * 4)
                {
                    var handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
                    try { var tex = new Texture2D(dev, new Texture2DDescription { Width = w, Height = h, MipLevels = 1, ArraySize = 1, Format = Format.R8G8B8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(handle.AddrOfPinnedObject(), w * 4, 0) }); result.Resources.Add(tex); result.ExposureWeight = new ShaderResourceView(dev, tex); result.Resources.Add(result.ExposureWeight); }
                    finally { handle.Free(); }
                }
            }
        }
        return result;
    }
    // A lighting atlas set ({width, height, files[]} of RGBA8 PNGs) as a texture array, one layer per file.
    private ShaderResourceView LoadArray(Device dev, JsonElement set, string directory, List<IDisposable> resources)
    {
        int w = set.GetProperty("width").GetInt32(), h = set.GetProperty("height").GetInt32();
        var files = new List<string>(); foreach (var f in set.GetProperty("files").EnumerateArray()) files.Add(f.GetString() ?? "");
        if (files.Count == 0) throw new IOException("empty atlas set");
        var texture = new Texture2D(dev, new Texture2DDescription { Width = w, Height = h, MipLevels = 1, ArraySize = files.Count, Format = Format.B8G8R8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.ShaderResource });
        resources.Add(texture);
        for (int layer = 0; layer < files.Count; layer++)
        {
            using var bitmap = new System.Drawing.Bitmap(Path.Combine(directory, files[layer]));
            if (bitmap.Width != w || bitmap.Height != h) throw new IOException("atlas image size differs: " + files[layer]);
            var data = bitmap.LockBits(new System.Drawing.Rectangle(0, 0, w, h), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
            try { lock (gpuGate) lock (gate) context!.UpdateSubresource(new DataBox(data.Scan0, data.Stride, 0), texture, layer); }
            finally { bitmap.UnlockBits(data); }
        }
        var srv = new ShaderResourceView(dev, texture); resources.Add(srv); return srv;
    }
    // Textures of the cache: DDS with a DX10 header (BC1/BC2/BC3/BGRA8 with mips) and PNG (decoded by the framework, mips generated).
    // A light probe (SH9 per colour, dominant direction and intensity) as the actor lighting upload (halo3-actor-lighting.js pack).
    private static float[]? ProbePacket(IReadOnlyList<float[]> sh, float[] direction, float[] intensity)
    {
        var packet = new float[48]; float sqrt3 = (float)Math.Sqrt(3);
        packet[0] = sh[0][0]; packet[1] = sh[1][0]; packet[2] = sh[2][0]; packet[3] = 0;
        for (int color = 0; color < 3; color++)
        {
            var c = sh[color]; float quadratic = sqrt3 * c[6];
            packet[4 + color * 4] = c[3]; packet[5 + color * 4] = c[1]; packet[6 + color * 4] = -c[2]; packet[7 + color * 4] = 0;
            packet[16 + color * 4] = -c[4]; packet[17 + color * 4] = c[5]; packet[18 + color * 4] = c[7]; packet[19 + color * 4] = 0;
            packet[28 + color * 4] = -c[8]; packet[29 + color * 4] = c[8]; packet[30 + color * 4] = -quadratic; packet[31 + color * 4] = quadratic;
        }
        for (int k = 0; k < 3; k++) { packet[40 + k] = direction[k]; packet[44 + k] = intensity[k]; }
        packet[43] = 1; packet[47] = 1;
        return packet.All(v => !float.IsNaN(v) && !float.IsInfinity(v)) ? packet : null;
    }
    private static float Half(int bits)
    {
        int sign = (bits & 32768) != 0 ? -1 : 1, exponent = (bits >> 10) & 31, mantissa = bits & 1023;
        if (exponent == 31) return mantissa != 0 ? float.NaN : sign * float.PositiveInfinity;
        return (float)(sign * (exponent != 0 ? Math.Pow(2, exponent - 15) * (1 + mantissa / 1024.0) : mantissa * Math.Pow(2, -24)));
    }
    private static float[]? HalfWords(JsonElement probe, string key, int count)
    {
        if (!probe.TryGetProperty(key, out var words) || words.ValueKind != JsonValueKind.Array) return null;
        var values = Floats(words); if (values.Length != count) return null; var result = new float[count];
        for (int k = 0; k < count; k++) result[k] = Half((int)values[k]); return result;
    }
    // The map's gamma as the browser reads it (t.gamma || fallback): absent or zero -> fallback.
    private static float GammaOr(JsonElement map, float fallback) => map.TryGetProperty("gamma", out var g) && g.ValueKind == JsonValueKind.Number && g.GetDouble() != 0 && !double.IsNaN(g.GetDouble()) ? (float)g.GetDouble() : fallback;
    // local-scene.js bindMaterial, ported for the host map pass (11-24: the map pass drew no self illumination at all and lit halograms as
    // diffuse surfaces, so Guardian's lights stayed dark and its light-volume sheets showed as pale shards). Which emission route the browser
    // enables, its maps (files the browser uploads as sRGB at gamma 1, else the map's gamma) and the game-time render-method animations
    // (nativeMaterialAnimations: routes with an input or range name, and frame index, keep the link-time constant).
    private static void ParseMapEmission(JsonElement m, Material material, Dictionary<string, float[]> args, Dictionary<string, string> options, string? illum, string? materialModel, string? albedoOption, HashSet<string> srgbFiles, Func<string, ShaderResourceView?> load)
    {
        foreach (var kv in args) { var copy = new double[kv.Value.Length]; for (int k = 0; k < copy.Length; k++) copy[k] = kv.Value[k]; material.Args[kv.Key] = copy; material.Current[kv.Key] = copy; }
        bool Present(string key) => MapUrl(m, key) is { Length: > 0 };
        ShaderResourceView? Map(string key, out float gamma)
        {
            gamma = 2.2f; var url = MapUrl(m, key); if (string.IsNullOrEmpty(url)) return null;
            gamma = srgbFiles.Contains(url!) ? 1 : GammaOr(m.GetProperty(key), 2.2f); return load(url!);
        }
        bool Has(params string[] names) { foreach (var n in names) if (!args.ContainsKey(n)) return false; return true; }
        string Opt(string name) => options.TryGetValue(name, out var v) ? v : "";
        var np = m.GetProperty("nativeParameters"); bool halogram = np.TryGetProperty("sourceGroup", out var sg) && sg.ValueKind == JsonValueKind.String && (sg.GetString() ?? "").Trim() == "rmhg";
        material.Unlit = halogram || materialModel == "none";
        material.EdgeFade = halogram && Opt("edge_fade") == "simple";
        if (Present("emissiveMap"))
        {
            if ((illum == "simple" || illum == "simple_with_alpha_mask") && Has("self_illum_color", "self_illum_intensity", "self_illum_map")) material.IllumMode = illum == "simple" ? 1 : 2;
            else if (illum == "illum_detail" && Present("emissiveDetailMap") && Has("self_illum_color", "self_illum_intensity", "self_illum_map", "self_illum_detail_map")) material.IllumMode = 3;
            else if (illum == "self_illum_times_diffuse" && Has("self_illum_map", "self_illum_color", "self_illum_intensity") && (args.TryGetValue("primary_change_color_blend", out var blend) && blend.Length > 0 ? blend[0] : 0) == 0) material.IllumMode = 4;
            else if (illum == "3_channel_self_illum" && Has("self_illum_map", "self_illum_intensity") && new[] { "channel_a", "channel_b", "channel_c" }.All(n => args.TryGetValue(n, out var c) && c.Length == 4)) material.IllumMode = 5;
            else if (illum == "multilayer_additive" && halogram) material.IllumMode = 6;
            if (material.IllumMode != 0) material.Emissive = Map("emissiveMap", out material.EmissiveGamma);
            if (material.IllumMode == 3) material.EmissiveDetail = Map("emissiveDetailMap", out material.EmissiveDetailGamma);
            if (material.Emissive == null || (material.IllumMode == 3 && material.EmissiveDetail == null)) material.IllumMode = 0;
        }
        // from_diffuse (self_illumination_fx calc_self_illumination_from_diffuse_ps): albedo x colour x intensity x the alternate
        // exposure in place of the lit sum, no map. The browser takes it on every sky material and elsewhere when colour and
        // intensity are authored (local-scene.js skyFromDiffuse): mode 7 = both authored, 8 = sky parts only.
        if (illum == "from_diffuse") material.IllumMode = Has("self_illum_color", "self_illum_intensity") ? 7 : 8;
        if (illum == "plasma" && Present("noiseAMap") && Present("noiseBMap") && Present("plasmaMaskMap"))
        { material.NoiseA = Map("noiseAMap", out _); material.NoiseB = Map("noiseBMap", out _); material.PlasmaMask = Map("plasmaMaskMap", out _); material.Plasma = material.NoiseA != null && material.NoiseB != null && material.PlasmaMask != null; }
        // halogramOverlayMode (surface halograms): 1 additive, 2 additive_detail, 3 multiply, 4 multiply_and_additive_detail; 0 without its maps.
        if (halogram)
        {
            int mode = Opt("overlay") switch { "additive" => 1, "additive_detail" => 2, "multiply" => 3, "multiply_and_additive_detail" => 4, _ => 0 };
            if (mode != 0 && !Present("overlayMap")) mode = 0;
            if ((mode == 2 || mode == 4) && !Present("overlayDetailMap")) mode = 0;
            if (mode == 4 && (!Present("overlayMultiplyMap") || illum == "plasma" || albedoOption == "two_detail_overlay")) mode = 0;
            if (mode != 0)
            {
                material.OverlayMap = Map("overlayMap", out var g0); float g1 = 2.2f, g2 = 2.2f;
                if (Present("overlayDetailMap")) material.OverlayDetail = Map("overlayDetailMap", out g1);
                if (Present("overlayMultiplyMap")) material.OverlayMultiply = Map("overlayMultiplyMap", out g2);
                material.OverlayGammas = new Vector3(g0, g1, g2); material.OverlayMode = material.OverlayMap != null ? mode : 0;
            }
            if (Opt("warp") == "from_texture" && Present("warpMap") && Has("warp_map", "warp_amount_x", "warp_amount_y")) { material.WarpMap = Map("warpMap", out _); material.Warp = material.WarpMap != null; }
        }
        if (np.TryGetProperty("animations", out var animations) && animations.ValueKind == JsonValueKind.Array)
            foreach (var animation in animations.EnumerateArray())
            {
                var name = animation.TryGetProperty("name", out var an) ? an.GetString() ?? "" : ""; if (name.Length == 0 || !animation.TryGetProperty("functions", out var functions) || functions.ValueKind != JsonValueKind.Array) continue;
                foreach (var f in functions.EnumerateArray())
                {
                    int type = f.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.Number ? t.GetInt32() : -1;
                    string input = f.TryGetProperty("input", out var fi) ? fi.GetString() ?? "" : "", range = f.TryGetProperty("range", out var fr) ? fr.GetString() ?? "" : "";
                    if (type < 0 || type > 8 || type == 7 || input.Length != 0 || range.Length != 0 || !args.ContainsKey(name)) continue;
                    byte[] data; try { data = Convert.FromBase64String(f.GetProperty("data").GetString() ?? ""); } catch (FormatException) { continue; }
                    double period = f.TryGetProperty("period", out var fp) && fp.ValueKind == JsonValueKind.Number ? fp.GetDouble() : double.NaN;
                    if (data.Length < 32 || double.IsNaN(period) || double.IsInfinity(period)) continue;
                    material.Animations ??= new Dictionary<string, List<MaterialAnimationFunction>>(StringComparer.Ordinal);
                    if (!material.Animations.TryGetValue(name, out var listForName)) material.Animations[name] = listForName = new List<MaterialAnimationFunction>();
                    listForName.Add(new MaterialAnimationFunction { Type = type, Period = period, Data = data });
                }
            }
    }
    // This frame's animated arguments (the browser's vector() at nativeMaterialTime = clock / 60); a failure keeps the authored value.
    private int mapAnimationErrors; private string? mapAnimationError;
    private void UpdateMapAnimations(Scene s, double seconds)
    {
        foreach (var material in s.Materials)
        {
            if (material.Animations == null) continue;
            foreach (var kv in material.Animations)
            {
                if (!material.Args.TryGetValue(kv.Key, out var source)) continue;
                try { material.Current[kv.Key] = ObjectFunctions.AnimatedMaterialParameter(lightingTables, source, kv.Value, seconds, _ => double.NaN); }
                catch (Exception e) { material.Current[kv.Key] = source; mapAnimationErrors++; mapAnimationError = material.Name + "." + kv.Key + ": " + e.Message; }
            }
            ApplyMapAnimation(material);
        }
    }
    // The animated map materials and this frame's derived constants (renderer-status full): the in-app check that the surface arguments move.
    private object MapAnimationSnapshot()
    {
        var s = scene; if (s == null) return new { materials = 0 };
        var rows = new List<object>(); int count = 0;
        foreach (var m in s.Materials) { if (m.Animations == null) continue; count++; if (rows.Count < 80) rows.Add(new { name = m.Name, names = string.Join(",", m.Animations.Keys), baseOffset = new[] { m.BaseOffset.X, m.BaseOffset.Y }, detail = new[] { m.DetailTransform.Z, m.DetailTransform.W }, detail2 = new[] { m.Detail2Transform.Z, m.Detail2Transform.W }, normalOffset = new[] { m.NormalOffset.X, m.NormalOffset.Y }, tint = new[] { m.AlbedoTint.X, m.AlbedoTint.Y, m.AlbedoTint.Z }, opacityOffset = new[] { m.OpacityOffset.X, m.OpacityOffset.Y }, terrain = m.TerrainBase != null }); }
        return new { materials = count, errors = mapAnimationErrors, error = mapAnimationError, rows };
    }
    // The surface constants that read an animated argument, re-derived from this frame's values with the loader's own rules
    // (local-scene.js evaluateNativeMaterial reads every one of these through vector() / scalar() each frame; until 12-26 the host
    // kept the load-time copies, so scrolling clouds, water, conveyor belts, screens and pulsing glass tints stood still). Only the
    // animated names are touched; a constant the loader did not qualify (no albedo chain, no parallax, no mask map) stays as loaded.
    private static void ApplyMapAnimation(Material material)
    {
        var animated = material.Animations!; var current = material.Current;
        bool V4(string name, out Vector4 v) { v = default; if (!animated.ContainsKey(name) || !current.TryGetValue(name, out var a) || a.Length < 4) return false; v = new Vector4((float)a[0], (float)a[1], (float)a[2], (float)a[3]); return true; }
        bool V3(string name, out Vector3 v) { v = default; if (!animated.ContainsKey(name) || !current.TryGetValue(name, out var a) || a.Length < 3) return false; v = new Vector3((float)a[0], (float)a[1], (float)a[2]); return true; }
        bool S(string name, out float v) { v = 0; if (!animated.ContainsKey(name) || !current.TryGetValue(name, out var a) || a.Length < 1) return false; v = (float)a[0]; return true; }
        if (V4("albedo_color", out var tint)) material.AlbedoTint = tint;
        if (V4("detail_map", out var detail)) material.DetailTransform = detail;
        if (material.NativeAlbedo && V4("base_map", out var baseMap)) material.BaseOffset = new Vector2(baseMap.Z, baseMap.W);
        if (material.DetailMode >= 1 && material.DetailMode <= 5 && V4("detail_map2", out var detail2)) material.Detail2Transform = detail2;
        if ((material.DetailMode == 4 || material.DetailMode == 5) && V4(material.DetailMode == 5 ? "detail_map3" : "detail_map_overlay", out var detail3)) material.Detail3Transform = detail3;
        if (material.DetailMode == 6)
        {
            if (V4("color_mask_map", out var maskTransform)) material.Detail2Transform = maskTransform;
            if (V4("albedo_color2", out var tint2)) material.AlbedoTint2 = tint2; if (V4("albedo_color3", out var tint3)) material.AlbedoTint3 = tint3;
            if (V3("neutral_gray", out var gray) && gray.X > 0 && gray.Y > 0 && gray.Z > 0) material.NeutralGray = gray;
        }
        if (V4("bump_map", out var bump)) material.NormalOffset = new Vector2(bump.Z, bump.W);
        if (V4("bump_detail_map", out var bumpDetail)) material.NormalDetailTransform = bumpDetail;
        if (S("bump_detail_coefficient", out var bumpCoefficient)) material.NormalDetailCoefficient = bumpCoefficient;
        if (material.ParallaxMode != 0)
        {
            if (V4("height_map", out var height) && Math.Abs(height.X) > 1e-9f && Math.Abs(height.Y) > 1e-9f) material.HeightTransform = height;
            if (S("height_scale", out var heightScale)) material.HeightScale = heightScale;
        }
        if (material.SpecularMap != null && V4("specular_mask_texture", out var specularTransform)) material.SpecularTransform = specularTransform;
        if (material.PhongMode == 1) { if (V3("normal_specular_tint", out var normalTint)) material.NormalTint = normalTint; if (V3("glancing_specular_tint", out var glancingTint)) material.GlancingTint = glancingTint; }
        else if (material.PhongMode == 2) { if (V3("specular_tint", out var singleTint)) material.SingleTint = singleTint; }
        else if (material.PhongMode == 5)
        {
            if (V3("fresnel_color", out var fresnel)) material.CookFresnel = fresnel; if (V3("specular_tint", out var cookTint)) material.CookTint = cookTint;
            if (V3("rim_fresnel_color", out var rim)) material.CookRimColor = rim; if (V3("fresnel_color_environment", out var envFresnel)) material.CookEnvFresnel = envFresnel;
            if (V4("material_texture", out var materialTransform)) material.CookMaterialTransform = materialTransform;
        }
        if (material.HasEnvironment && V3("env_tint_color", out var envTint)) material.EnvironmentTint = envTint;
        // The clip sample has no authored offset on the host (its tiling comes with the exported map), so the animation adds its travel only.
        if (material.AlphaMode == 1 && animated.ContainsKey("alpha_test_map") && current.TryGetValue("alpha_test_map", out var alphaNow) && material.Args.TryGetValue("alpha_test_map", out var alphaAuthored) && alphaNow.Length >= 4 && alphaAuthored.Length >= 4)
            material.OpacityOffset = new Vector2((float)(alphaNow[2] - alphaAuthored[2]), (float)(alphaNow[3] - alphaAuthored[3]));
        // Terrain layer maps: the exported transform plus the animation's travel, in the layer's slot of the terrain constants.
        if (material.HasTerrain && material.TerrainConstants != null)
            foreach (var name in animated.Keys)
            {
                int slot = TerrainSlot(name); if (slot < 0 || !current.TryGetValue(name, out var now) || !material.Args.TryGetValue(name, out var authored) || now.Length < 4 || authored.Length < 4) continue;
                material.TerrainBase ??= (float[])material.TerrainConstants.Clone();
                for (int c = 0; c < 4; c++) material.TerrainConstants[slot * 4 + c] = material.TerrainBase[slot * 4 + c] + (float)(now[c] - authored[c]);
            }
    }
    // TerrainConstantsFrom's slots: blend_map 0, then base / detail / bump / detail bump per layer.
    private static int TerrainSlot(string name)
    {
        if (name == "blend_map") return 0; if (name.Length < 3 || name[name.Length - 2] != '_') return -1;
        int layer = name[name.Length - 1] - '0'; if (layer < 0 || layer > 3) return -1; var stem = name.Substring(0, name.Length - 1);
        return stem == "base_map_m_" ? 1 + layer * 4 : stem == "detail_map_m_" ? 2 + layer * 4 : stem == "bump_map_m_" ? 3 + layer * 4 : stem == "detail_bump_m_" ? 4 + layer * 4 : -1;
    }
    // The emission / halogram part of the map material constants from this frame's argument values.
    private static void FillMapEmission(ref MaterialConstants c, Material? material)
    {
        if (material == null) { c.EmissionTransform = c.EmissionDetailTransform = c.OverlayTransform = c.OverlayDetailTransform = c.OverlayMultiplyTransform = c.WarpTransform = c.NoiseATransform = c.NoiseBTransform = c.PlasmaMaskTransform = new Vector4(1, 1, 0, 0); return; }
        var current = material.Current;
        Vector4 V(string name, Vector4 fallback) { if (!current.TryGetValue(name, out var v)) return fallback; return new Vector4(v.Length > 0 ? (float)v[0] : fallback.X, v.Length > 1 ? (float)v[1] : fallback.Y, v.Length > 2 ? (float)v[2] : fallback.Z, v.Length > 3 ? (float)v[3] : fallback.W); }
        float S(string name, float fallback) => current.TryGetValue(name, out var v) && v.Length > 0 ? (float)v[0] : fallback;
        var identity = new Vector4(1, 1, 0, 0); var one = Vector4.One;
        c.EmissionParams = new Vector4(material.IllumMode, S("self_illum_intensity", 1), material.EmissiveGamma, material.EmissiveDetailGamma);
        c.EmissionTransform = V("self_illum_map", identity); c.EmissionTint = V("self_illum_color", one); c.EmissionDetailTransform = V("self_illum_detail_map", identity);
        c.IllumChannelA = V("channel_a", Vector4.Zero); c.IllumChannelB = V("channel_b", Vector4.Zero); c.IllumChannelC = V("channel_c", Vector4.Zero);
        c.HalogramLayers = new Vector4(S("layer_depth", 0), S("layer_contrast", 1), Math.Min(16, S("layers_of_4", 1)), S("texcoord_aspect_ratio", 1));
        c.HalogramMisc = new Vector4(S("depth_darken", 1), material.Unlit ? 1 : 0, material.EdgeFade ? 1 : 0, S("edge_fade_power", 1));
        c.EdgeCenter = V("edge_fade_center_tint", one); c.EdgeEdge = V("edge_fade_edge_tint", one);
        c.OverlayParams = new Vector4(material.OverlayMode, material.OverlayGammas.X, material.OverlayGammas.Y, material.OverlayGammas.Z);
        var overlayTint = V("overlay_tint", one); float overlayIntensity = S("overlay_intensity", 1); c.OverlayTint = new Vector4(overlayTint.X * overlayIntensity, overlayTint.Y * overlayIntensity, overlayTint.Z * overlayIntensity, 0);
        c.OverlayTransform = V("overlay_map", identity); c.OverlayDetailTransform = V("overlay_detail_map", identity); c.OverlayMultiplyTransform = V("overlay_multiply_map", identity);
        c.WarpTransform = V("warp_map", identity); c.WarpAmount = new Vector4(S("warp_amount_x", 0), S("warp_amount_y", 0), material.Warp ? 1 : 0, material.Plasma ? 1 : 0);
        c.NoiseATransform = V("noise_map_a", identity); c.NoiseBTransform = V("noise_map_b", identity); c.PlasmaMaskTransform = V("alpha_mask_map", identity);
        c.PlasmaMedium = V("color_medium", Vector4.Zero); c.PlasmaWide = V("color_wide", Vector4.Zero); c.PlasmaSharp = V("color_sharp", Vector4.Zero);
        c.PlasmaThinness = new Vector4(S("thinness_medium", 16), S("thinness_wide", 4), S("thinness_sharp", 32), 0);
    }
    private static string? MapUrl(JsonElement m, string key) => m.TryGetProperty(key, out var t) && t.ValueKind == JsonValueKind.Object && t.TryGetProperty("url", out var u) && u.ValueKind == JsonValueKind.String ? u.GetString() : null;
    private static bool GammaIsOne(JsonElement m, string key) => m.TryGetProperty(key, out var t) && t.ValueKind == JsonValueKind.Object && t.TryGetProperty("gamma", out var g) && g.ValueKind == JsonValueKind.Number && g.GetDouble() == 1;
    private static bool HasCategory(JsonElement m, string name, params string[] values)
    {
        if (!m.TryGetProperty("nativeParameters", out var np) || np.ValueKind != JsonValueKind.Object || !np.TryGetProperty("categories", out var cs) || cs.ValueKind != JsonValueKind.Array) return false;
        foreach (var c in cs.EnumerateArray()) if (c.TryGetProperty("name", out var cn) && cn.GetString() == name && c.TryGetProperty("value", out var cv) && Array.IndexOf(values, cv.GetString() ?? "") >= 0) return true;
        return false;
    }
    // local-scene.js primarySrgbFiles: the files the browser uploads as sRGB (hardware decode, gamma 1 in the shader). Colour maps
    // of the supported albedo options, the overlay/water maps and supported emission maps with gamma != 1, minus every file that
    // some material reads raw (normal, mask, height, specular, terrain and effect textures, colour maps with gamma 1).
    private static HashSet<string> PrimarySrgbFiles(JsonElement root)
    {
        var colour = new HashSet<string>(StringComparer.Ordinal); var raw = new HashSet<string>(StringComparer.Ordinal);
        if (!root.TryGetProperty("materials", out var materials) || materials.ValueKind != JsonValueKind.Array) return colour;
        var albedoOptions = new[] { "default", "color_mask", "two_detail", "two_detail_overlay", "three_detail_blend", "detail_blend", "chameleon", "chameleon_albedo_masked" };
        foreach (var m in materials.EnumerateArray())
        {
            bool emission = HasCategory(m, "self_illumination", "simple", "simple_with_alpha_mask", "3_channel_self_illum", "self_illum_times_diffuse", "scope_blur") || (HasCategory(m, "self_illumination", "illum_detail") && MapUrl(m, "emissiveDetailMap") != null);
            var colourKeys = new List<string>();
            if (HasCategory(m, "albedo", albedoOptions)) colourKeys.AddRange(new[] { "baseMap", "baseMaskedMap", "detailMap", "detail2Map", "detailOverlayMap", "detail3Map" });
            colourKeys.AddRange(new[] { "overlayMap", "overlayDetailMap", "overlayMultiplyMap", "watercolorMap", "foamMap", "foamDetailMap" });
            if (emission) colourKeys.AddRange(new[] { "emissiveMap", "emissiveDetailMap" });
            colourKeys.AddRange(new[] { "noiseAMap", "noiseBMap", "colorMaskMap" });
            foreach (var key in colourKeys) { var url = MapUrl(m, key); if (url != null && !GammaIsOne(m, key)) colour.Add(url); }
            foreach (var key in new[] { "normalMap", "normalDetailMap", "normalDetailMaskMap", "heightMap", "chameleonMaskMap", "noiseAMap", "noiseBMap", "plasmaMaskMap", "cookMaterialMap", "specularMap", "warpMap", "globalShapeMap" }) { var url = MapUrl(m, key); if (url != null) raw.Add(url); }
            foreach (var key in new[] { "baseMap", "baseMaskedMap", "detailMap", "detail2Map", "detailOverlayMap", "emissiveMap", "emissiveDetailMap", "colorMaskMap" }) { var url = MapUrl(m, key); if (url != null && GammaIsOne(m, key)) raw.Add(url); }
            if (!emission) { var url = MapUrl(m, "emissiveMap"); if (url != null) raw.Add(url); }
            if (m.TryGetProperty("terrain", out var terrain) && terrain.ValueKind == JsonValueKind.Object && terrain.TryGetProperty("maps", out var maps) && maps.ValueKind == JsonValueKind.Array)
                foreach (var t in maps.EnumerateArray()) { var url = MapUrl(t, "resource"); if (url != null) raw.Add(url); }
        }
        if (root.TryGetProperty("effects", out var effects) && effects.ValueKind == JsonValueKind.Object)
            foreach (var group in new[] { "volumes", "particles", "weather" })
                if (effects.TryGetProperty(group, out var list) && list.ValueKind == JsonValueKind.Array)
                    foreach (var e in list.EnumerateArray()) if (e.TryGetProperty("texture", out var t)) { if (t.ValueKind == JsonValueKind.String) raw.Add(t.GetString() ?? ""); else if (t.ValueKind == JsonValueKind.Object) { var url = MapUrl(e, "texture"); if (url != null) raw.Add(url); } }
        if (root.TryGetProperty("atmosphere", out var atm) && atm.ValueKind == JsonValueKind.Object && atm.TryGetProperty("controls", out var controls) && controls.ValueKind == JsonValueKind.Object && controls.TryGetProperty("patchyFog", out var fog) && fog.ValueKind == JsonValueKind.Object)
        { var url = MapUrl(fog, "texture"); if (url != null) raw.Add(url); }
        colour.ExceptWith(raw); return colour;
    }
    // Lens flare reflection textures (scene.json effects.lensFlares[i].reflections[j], MapEffects.cs), indexed as the page's plan names
    // them (scene flare index, reflection index). Loaded as linear views; the flare PS decodes the srgb-view ones as the browser's FS does.
    private void ReadLensFlareTextures(Device dev, string directory, JsonElement root, Scene result)
    {
        // Static placements (scene.json effects.lensFlares) first, then the dynamic definitions (impact-dispatch.json
        // weaponLensFlares: weapon attachment and effect-part lens tags, 11-28), so a page draw's flare index is
        // static count + dynamic definition index (slice/lens-flares.js dynamic submissions).
        var lists = new List<JsonElement>();
        if (root.TryGetProperty("effects", out var fx) && fx.ValueKind == JsonValueKind.Object && fx.TryGetProperty("lensFlares", out var list) && list.ValueKind == JsonValueKind.Array) { lists.Add(list); result.StaticLensFlares = list.EnumerateArray().Count(); }
        try
        {
            var dispatchPath = Path.Combine(directory, "impact-dispatch.json");
            if (File.Exists(dispatchPath)) { var dispatch = JsonDocument.Parse(File.ReadAllText(dispatchPath)); if (dispatch.RootElement.ValueKind == JsonValueKind.Object && dispatch.RootElement.TryGetProperty("weaponLensFlares", out var dyn) && dyn.ValueKind == JsonValueKind.Array) lists.Add(dyn); }
        }
        catch (Exception error) { result.LensFlareError ??= "impact-dispatch: " + error.Message; }
        if (lists.Count == 0) return;
        var flares = new List<ShaderResourceView?[]>(); var srgbs = new List<bool[]>();
        foreach (var f in lists.SelectMany(l => l.EnumerateArray()))
        {
            var views = new List<ShaderResourceView?>(); var srgb = new List<bool>();
            if (f.ValueKind == JsonValueKind.Object && f.TryGetProperty("reflections", out var rs) && rs.ValueKind == JsonValueKind.Array)
                foreach (var r in rs.EnumerateArray())
                {
                    string? file = r.ValueKind == JsonValueKind.Object && r.TryGetProperty("texture", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
                    ShaderResourceView? srv = null;
                    if (file != null && System.Text.RegularExpressions.Regex.IsMatch(file, @"^effect-\d+-\d+\.png$")) { srv = LoadTexture(dev, Path.Combine(directory, file), result.Resources); if (srv != null) result.LensFlareTexturesLoaded++; else result.LensFlareError ??= file + ": missing"; }
                    views.Add(srv); srgb.Add(r.ValueKind == JsonValueKind.Object && r.TryGetProperty("view", out var v) && v.ValueKind == JsonValueKind.String && v.GetString() == "srgb");
                }
            flares.Add(views.ToArray()); srgbs.Add(srgb.ToArray());
        }
        result.LensFlareTextures = flares.ToArray(); result.LensFlareSrgb = srgbs.ToArray();
    }
    private ShaderResourceView? LoadTexture(Device dev, string path, List<IDisposable> resources, bool srgb = false)
    {
        if (!File.Exists(path)) return null;
        // LocalBitmaps.Ensure touches a cached PNG's write time (a write handle) when the page asks for it,
        // often while this loads the same file. Bitmap(path) and File.ReadAllBytes share reads only, so
        // that overlap failed with a sharing violation and the material stayed white for the session.
        // The bytes go into one reused buffer: a scene reads ~800 MB of textures, and a new large array for each one made
        // the collector stop the window and frame threads again and again.
        byte[]? fileBytes = null; int fileLength;
        try
        {
        using (var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            fileLength = checked((int)input.Length); fileBytes = Interlocked.Exchange(ref textureFileBuffer, null); if (fileBytes == null || fileBytes.Length < fileLength) fileBytes = new byte[Math.Max(fileLength, 1 << 20)]; int read = 0;
            while (read < fileLength) { int n = input.Read(fileBytes, read, fileLength - read); if (n <= 0) throw new IOException("texture file ended early"); read += n; }
        }
        if (path.EndsWith(".dds", StringComparison.OrdinalIgnoreCase)) return LoadDds(dev, fileBytes, fileLength, resources, srgb);
        using var fileStream = new MemoryStream(fileBytes, 0, fileLength, false);
        using var bitmap = new System.Drawing.Bitmap(fileStream);
        int w = bitmap.Width, h = bitmap.Height;
        var data = bitmap.LockBits(new System.Drawing.Rectangle(0, 0, w, h), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        try
        {
            var texture = new Texture2D(dev, new Texture2DDescription { Width = w, Height = h, MipLevels = 0, ArraySize = 1, Format = srgb ? Format.B8G8R8A8_UNorm_SRgb : Format.B8G8R8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.ShaderResource | BindFlags.RenderTarget, OptionFlags = ResourceOptionFlags.GenerateMipMaps });
            resources.Add(texture);
            lock (gpuGate) lock (gate) { context!.UpdateSubresource(new DataBox(data.Scan0, data.Stride, 0), texture, 0); var srv = new ShaderResourceView(dev, texture); resources.Add(srv); context.GenerateMips(srv); return srv; }
        }
        finally { bitmap.UnlockBits(data); }
        }
        finally { if (fileBytes != null) textureFileBuffer = fileBytes; }
    }
    private static byte[]? textureFileBuffer;
    private static ShaderResourceView? LoadDds(Device dev, byte[] bytes, int length, List<IDisposable> resources, bool srgb = false)
    {
        if (length < 128 || BitConverter.ToUInt32(bytes, 0) != 0x20534444) throw new IOException("not a DDS file");
        int height = BitConverter.ToInt32(bytes, 12), width = BitConverter.ToInt32(bytes, 16), mips = Math.Max(1, BitConverter.ToInt32(bytes, 28));
        var fourCC = BitConverter.ToUInt32(bytes, 84); int offset = 128; Format format;
        if (fourCC == 0x30315844) { format = (Format)BitConverter.ToInt32(bytes, 128); offset = 148; }
        else if (fourCC == 0x31545844) format = Format.BC1_UNorm; else if (fourCC == 0x33545844) format = Format.BC2_UNorm; else if (fourCC == 0x35545844) format = Format.BC3_UNorm;
        else { var bits = BitConverter.ToInt32(bytes, 88); if (bits != 32) throw new IOException("DDS pixel format " + bits + " bpp unsupported"); format = Format.B8G8R8A8_UNorm; }
        if (srgb) format = format switch { Format.BC1_UNorm => Format.BC1_UNorm_SRgb, Format.BC2_UNorm => Format.BC2_UNorm_SRgb, Format.BC3_UNorm => Format.BC3_UNorm_SRgb, Format.BC7_UNorm => Format.BC7_UNorm_SRgb, Format.B8G8R8A8_UNorm => Format.B8G8R8A8_UNorm_SRgb, Format.R8G8B8A8_UNorm => Format.R8G8B8A8_UNorm_SRgb, _ => format };
        int blockBytes = format switch { Format.BC1_UNorm or Format.BC1_UNorm_SRgb or Format.BC4_UNorm => 8, Format.BC2_UNorm or Format.BC2_UNorm_SRgb or Format.BC3_UNorm or Format.BC3_UNorm_SRgb or Format.BC5_UNorm or Format.BC7_UNorm or Format.BC7_UNorm_SRgb => 16, _ => 0 };
        if (blockBytes == 0 && format != Format.B8G8R8A8_UNorm && format != Format.R8G8B8A8_UNorm && format != Format.B8G8R8A8_UNorm_SRgb && format != Format.R8G8B8A8_UNorm_SRgb) throw new IOException("DDS format " + format + " unsupported");
        var handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        try
        {
            var boxes = new DataBox[mips]; var at = offset; int w = width, h = height;
            for (int i = 0; i < mips; i++)
            {
                int pitch, rows;
                if (blockBytes > 0) { pitch = Math.Max(1, (w + 3) / 4) * blockBytes; rows = Math.Max(1, (h + 3) / 4); } else { pitch = w * 4; rows = h; }
                if (at + pitch * rows > length) { mips = i; break; }
                boxes[i] = new DataBox(handle.AddrOfPinnedObject() + at, pitch, 0); at += pitch * rows; w = Math.Max(1, w / 2); h = Math.Max(1, h / 2);
            }
            if (mips == 0) throw new IOException("DDS data shorter than its header");
            if (boxes.Length != mips) Array.Resize(ref boxes, mips);
            var texture = new Texture2D(dev, new Texture2DDescription { Width = width, Height = height, MipLevels = mips, ArraySize = 1, Format = format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, boxes);
            resources.Add(texture); var srv = new ShaderResourceView(dev, texture); resources.Add(srv); return srv;
        }
        finally { handle.Free(); }
    }

    // ---- device objects -----------------------------------------------------------------------------------------
    // The browser's surface shader, the parts ported so far (local-scene.js): lighting routes, decodeLight, the
    // dominant-light diffuse model (sourceDiffuse without specular), the default albedo chain, the fallback light,
    // exposure and the legacy display curve (the post chain is not ported yet).
    private const string ShaderSource = @"
cbuffer Frame : register(b0) { float4x4 view; float4x4 projection; float4 eyeExposure; float4 lightRanges; float4 lighting; float4 ablate; }
cbuffer Material : register(b1) { float4 baseTileOffset; float4 albedoTint; float4 detailTransform; float4 params; float4 phongPower; float4 phongScale; float4 normalTint; float4 glancingTint; float4 normalTileOffset; float4 normalDetailTransform; float4 environmentTint; float4 environmentParams; float4 opacityTileCutoff;
  // Self illumination / halogram block (NativeRenderer.FillMapEmission): mode, intensity, emissive gamma, detail gamma; transforms; tints.
  float4 emissionParams; float4 emissionTransform; float4 emissionTint; float4 emissionDetailTransform; float4 illumChannelA; float4 illumChannelB; float4 illumChannelC;
  float4 halogramLayers;  // layer_depth, layer_contrast, layers_of_4 (<= 16), texcoord_aspect_ratio
  float4 halogramMisc;    // depth_darken, unlit, edge fade, edge_fade_power
  float4 edgeCenter; float4 edgeEdge;
  float4 overlayParams;   // overlay mode, overlay / detail / multiply gammas
  float4 overlayTint; float4 overlayTransform; float4 overlayDetailTransform; float4 overlayMultiplyTransform; float4 warpTransform;
  float4 warpAmount;      // warp_amount_x, warp_amount_y, warp on, plasma on
  float4 noiseATransform; float4 noiseBTransform; float4 plasmaMaskTransform; float4 plasmaMedium; float4 plasmaWide; float4 plasmaSharp; float4 plasmaThinness;
  float4 detail2Transform; float4 detail2Params; float4 detail3Transform; // multi-detail albedo: detail_map2 transform; mode, detail2 gamma, third gamma; third map transform
  // Cook-Torrance (phongMode 5): specular coefficient, albedo blend, environment contribution, roughness; fresnel_color + analytical
  // contribution; specular_tint + anti-shadow control; area contribution, fresnel_power, rim coefficient, rim power; rim colour + rim
  // albedo blend; fresnel_color_environment + flag bits (1 rim model, 2 material texture, 4 albedo blend with tint, 8 environment
  // fresnel, 16 area lookups, 32 order 3); material_texture and specular_mask_texture transforms.
  float4 cookParameters; float4 cookFresnel; float4 cookTint; float4 cookArea; float4 cookRim; float4 cookEnvFresnel; float4 cookMaterialTransform; float4 specularTransform;
  float4 albedoTint2; float4 albedoTint3; float4 neutralGray; float4 heightTransform; float4 parallaxParams; float4 opacityOffset; } // color_mask albedo (detail mode 6): albedo_color2, albedo_color3, neutral_gray
TextureCube environmentOwn : register(t39); Texture2D cookMaterialMap : register(t40); Texture2D specularMaskMap : register(t41); Texture2D cookLookupC : register(t42); Texture2D cookLookupD : register(t43); Texture2D cookLookup78 : register(t44); Texture2D heightMap : register(t45);
Texture2D emissiveMap : register(t28); Texture2D emissiveDetailMap : register(t29); Texture2D overlayMap : register(t30); Texture2D overlayDetailMap : register(t31); Texture2D overlayMultiplyMap : register(t32);
Texture2D warpMap : register(t33); Texture2D noiseAMap : register(t34); Texture2D noiseBMap : register(t35); Texture2D plasmaMaskMap : register(t36); Texture2D detail2Map : register(t37); Texture2D detail3Map : register(t38);
Texture2D baseMap : register(t0); Texture2D detailMap : register(t1); Texture2DArray lightCoefficients : register(t2); Texture2DArray lightIntensity : register(t3);
Texture2D normalMap : register(t4); Texture2D normalDetailMap : register(t5); TextureCube environment0 : register(t6); Texture2D opacityMap : register(t7);
cbuffer Probe : register(b3) { float4 probeLighting[10]; float4 probeDirection; float4 probeIntensity; }
// Dynamic simple lights (packet section 14, slice/native-dynamic-lights.js): the presented view's list, five float4 a light.
cbuffer SimpleLights : register(b4) { int4 simpleLightCount; float4 simpleLights[40]; }
// H3EK simple_lights_fx calculate_simple_light / calc_simple_lights_analytical over the GPU light list. safe_pow(x, 0) = 1 (DX11).
void simpleLightTerms(float3 p, float3 n, float3 r, float power, out float3 diffuse, out float3 specular) {
  diffuse = float3(0, 0, 0); specular = float3(0, 0, 0);
  for (int i = 0; i < 8; i++) { if (i >= simpleLightCount.x) break;
    float4 a = simpleLights[i * 5], b = simpleLights[i * 5 + 1], c = simpleLights[i * 5 + 2], f = simpleLights[i * 5 + 3];
    float3 l = a.xyz - p; float d2 = dot(l, l); if (d2 >= simpleLights[i * 5 + 4].x) continue; l *= rsqrt(d2);
    float2 fall = max(float2(0.0001, 0.0001), float2(1.0 / (a.w + d2), dot(l, b.xyz)) * f.xy + f.zw); fall.y = pow(fall.y, c.w) + b.w;
    float3 radiance = c.xyz * (saturate(fall.x) * saturate(fall.y));
    diffuse += radiance * max(0.05, dot(n, l)); specular += radiance * (power == 0.0 ? 1.0 : pow(max(0.0, dot(l, r)), power));
  }
  specular *= power;
}
float3 probeLinear(float3 n) { return float3(dot(n, probeLighting[1].xyz), dot(n, probeLighting[2].xyz), dot(n, probeLighting[3].xyz)); }
float3 probeQuadraticA(float3 n) { float3 a = n.xyz * n.yzx; return float3(dot(a, probeLighting[4].xyz), dot(a, probeLighting[5].xyz), dot(a, probeLighting[6].xyz)); }
float3 probeQuadraticB(float3 n) { float4 b = float4(n * n, 1.0 / 3.0); return float3(dot(b, probeLighting[7]), dot(b, probeLighting[8]), dot(b, probeLighting[9])); }
cbuffer Terrain : register(b2) { float4 terrainTransform[17]; float4 terrainAddress[17]; float4 terrainLayers[4]; float4 terrainLighting[4]; float4 terrainSpecular[4]; float4 terrainSpecTint[4]; float4 terrainActive; float4 terrainMisc; float4 terrainDynamicMaterial; float4 terrainTransition; }
Texture2D terrainMap0 : register(t8); Texture2D terrainMap1 : register(t9); Texture2D terrainMap2 : register(t10); Texture2D terrainMap3 : register(t11); Texture2D terrainMap4 : register(t12); Texture2D terrainMap5 : register(t13); Texture2D terrainMap6 : register(t14); Texture2D terrainMap7 : register(t15); Texture2D terrainMap8 : register(t16);
Texture2D terrainMap9 : register(t17); Texture2D terrainMap10 : register(t18); Texture2D terrainMap11 : register(t19); Texture2D terrainMap12 : register(t20); Texture2D terrainMap13 : register(t21); Texture2D terrainMap14 : register(t22); Texture2D terrainMap15 : register(t23); Texture2D terrainMap16 : register(t24);
SamplerState baseSampler : register(s0); SamplerState atlasSampler : register(s1); SamplerState cubeSampler : register(s2);
struct VSIn { float3 position : POSITION; float3 normal : NORMAL; float2 uv : TEXCOORD0; float3 lightUVRoute : TEXCOORD1; float3 sh0 : TEXCOORD2; float3 sh1 : TEXCOORD3; float3 sh2 : TEXCOORD4; float3 sh3 : TEXCOORD5; float3 intensity : TEXCOORD6; float3 tangent : TEXCOORD7; float3 binormal : TEXCOORD8; };
struct VSOut { float4 position : SV_Position; float3 P : TEXCOORD0; float3 N : TEXCOORD1; float2 uv : TEXCOORD2; float3 LM : TEXCOORD3; float3 C0 : TEXCOORD4; float3 C1 : TEXCOORD5; float3 C2 : TEXCOORD6; float3 C3 : TEXCOORD7; float3 DI : TEXCOORD8; float3 T : TEXCOORD9; float3 B : TEXCOORD10; float2 DF : TEXCOORD11; float3 FL : TEXCOORD12; float3 EXT : TEXCOORD13; float3 INS : TEXCOORD14; };
// foliage_fx vertex lighting (the browser's foliageVertexLight, static_common_ps): the single probe's SH9 irradiance, else the
// per-vertex SH route's diffuse (direction from the luma-weighted linear terms, the dominant intensity split out).
float3 foliageVertexLight(float3 n, float3 c0, float3 c1, float3 c2, float3 c3, float3 intensity, bool probe) {
  if (probe) return max(float3(0, 0, 0), (0.886227 * probeLighting[0].rgb - 1.023328 * probeLinear(n) - 0.858086 * probeQuadraticA(n) - 0.429043 * probeQuadraticB(n)) / 3.1415926535);
  float3 luma = float3(0.212656, 0.715158, 0.0721856), direction = float3(-dot(c3, luma), -dot(c1, luma), dot(c2, luma)); direction = length(direction) > 1e-8 ? normalize(direction) : float3(0, 0, 0);
  float3 lin = c3 * n.x + c1 * n.y - c2 * n.z + 0.4886025 * dot(n, direction) * intensity; c0 -= 0.2820948 * intensity;
  return max(float3(0, 0, 0), (0.886227 * c0 - 1.023328 * lin) / 3.1415926535 + max(dot(direction, n), 0.0) * intensity * 0.281);
}
// Decorators (halo3-decorators.js VS_DECLARATIONS, H3EK decorators.hlsl default_vs): the instance's position, quaternion and motion,
// the wind gust bitmap, the LOD fade (an instance at or under the 0.3 alpha test is not drawn) and the variant flags (b5).
cbuffer Decorator : register(b5) { float4 decHead; float4 decLod; float4 decFlags; float4 decWaveFlow; float4 decSunDirection; float4 decSunColor; float4 decWindData; float4 decWindData2; float4 decCamera; float4 decContrast; }
cbuffer Atmosphere : register(b6) { float4 atmosphere[7]; }
cbuffer FogEye : register(b7) { float4 fogEye; } // the scattering eye (NativeRenderer.FogEyeFor): orbit = the target, not the parked camera
// local-scene.js nativeScattering (BEGIN NATIVE ATMOSPHERE), per vertex: the halo3 skya scattering of the selected atmosphere vectors
// (render flag 1 = disabled vectors, flag 2 = the custom setting's, else the frame blend; atmosphere[1].w < 0 = disabled).
void nativeScattering(float3 eye, float3 p, out float3 ext, out float3 scatter) {
  ext = float3(1, 1, 1); scatter = float3(0, 0, 0); if (atmosphere[1].w < 0.0) return;
  float3 delta = eye - p; float distanceToPoint = length(delta), cosTheta = -dot(delta / max(distanceToPoint, 1e-6), atmosphere[0].xyz);
  float dist = min(max(distanceToPoint + atmosphere[0].w, 0.0), atmosphere[1].w);
  float h0 = max(eye.z - atmosphere[3].w, 0.0), h1 = max(p.z - atmosphere[3].w, 0.0), diff = h0 - h1;
  float2 heights = float2(atmosphere[4].w, atmosphere[5].w), density;
  if (diff * diff > 0.001) density = -(exp2(-h0 * 1.4426950408889634 / heights) - exp2(-h1 * 1.4426950408889634 / heights)) * dist * heights / diff;
  else density = exp2(-h0 * 1.4426950408889634 / heights) * dist;
  ext = exp2(-(atmosphere[2].xyz * density.y + atmosphere[3].xyz * density.x));
  float3 phase = atmosphere[4].xyz * (1.0 + cosTheta * cosTheta) + atmosphere[5].xyz * pow(atmosphere[2].w - atmosphere[6].x * cosTheta, -1.5);
  scatter = atmosphere[1].xyz * phase * (1.0 - ext);
}
StructuredBuffer<float4> decoratorVertices : register(t25); StructuredBuffer<float4> decoratorInstances : register(t26); Texture2D<float2> decoratorWind : register(t27); SamplerState decoratorWindSampler : register(s3);
float3 decoratorRotate(float4 q, float3 v) { float3 u = q.xyz; return (q.w * q.w - dot(u, u)) * v + 2.0 * dot(u, v) * u + 2.0 * q.w * cross(u, v); }
VSOut VS(VSIn i, uint vid : SV_VertexID) {
  float3 position = i.position, normal = i.normal, light = i.sh0; float fade = 1.0, shade = 1.0; bool visible = true;
  if (decHead.x > 0.5) {
    int index = (int)vid - (int)decHead.y; float4 vd = decoratorVertices[max(index, 0)]; uint instance = (uint)(vd.w + 0.5);
    float4 ip = decoratorInstances[instance * 2], q = decoratorInstances[instance * 2 + 1];
    fade = saturate(length(ip.xyz - decCamera.xyz) * decLod.x + decLod.y);
    if (fade <= 0.3) visible = false;
    else {
      // 18027FD78 -> 18028E990: the position compression bounds go up x 2 (the built-in max scale of 2.0).
      float3 v = vd.xyz * 2.0; float motion = ip.w, heightScale = 1.0; float2 wind = float2(0, 0);
      if (decFlags.x > 0.5) { wind = decoratorWind.SampleLevel(decoratorWindSampler, ip.xy * decWindData.z + decWindData.xy, 0).xy * decWindData2.z + decWindData2.xy; motion *= saturate(v.z); wind *= motion; float h2 = dot(q, q) * v.z + 0.01; heightScale = sqrt(h2 / (h2 + dot(wind, wind))); }
      if (decFlags.y > 0.5) { float phase = v.z * decWaveFlow.w + decWindData2.w * decWaveFlow.z + dot(ip.xy, decWaveFlow.xy); v.x += motion * saturate(abs(v.z)) * sin(phase); }
      v.z *= heightScale; float3 rotated = decoratorRotate(q, v); position = rotated + ip.xyz; position.xy += wind * heightScale;
      if (decFlags.w > 0.5) { normal = normalize(rotated); shade = dot(rotated, decSunDirection.xyz) / sqrt(dot(rotated, rotated)); }
      if (decFlags.z > 0.5) light += motion * decSunColor.xyz * saturate(dot(normal, decSunDirection.xyz));
    }
  }
  VSOut o; float4 v4 = mul(view, float4(position, 1.0)); o.position = mul(projection, v4);
  o.position.z = (o.position.z + o.position.w) * 0.5;
  o.P = position; o.N = normal; o.uv = i.uv; o.LM = i.lightUVRoute; o.C0 = light; o.C1 = i.sh1; o.C2 = i.sh2; o.C3 = i.sh3; o.DI = i.intensity; o.T = i.tangent; o.B = i.binormal; o.DF = float2(fade, shade);
  int materialFlags = (int)params.w; bool foliageProbe = (materialFlags & 512) != 0; o.FL = float3(0, 0, 0);
  if ((materialFlags & 32768) != 0 && ((i.lightUVRoute.z > 1.5 && i.lightUVRoute.z < 2.5) || foliageProbe)) o.FL = foliageVertexLight(normal, light, i.sh1, i.sh2, i.sh3, i.intensity, foliageProbe);
  nativeScattering(fogEye.xyz, position, o.EXT, o.INS);
  if (((int)ablate.x & 8192) != 0) { o.EXT = float3(1, 1, 1); o.INS = float3(0, 0, 0); } // diagnostic: atmosphere off (AblateMask 8192)
  if (!visible) o.position = float4(0, 0, 0, 0);
  return o;
}
// Terrain (browser terrainSurface, hardware route): each slot is sampled whole through the anisotropic sampler with the
// texture-space derivatives; the authored addressing (0 wrap, 1 clamp, 2 mirror, 3 border, 4/5 mirror once) is applied to
// the coordinates; gamma != 1 maps are sRGB-decoded by their format.
float4 terrainSampleSlot(int slot, float2 q, float2 dx, float2 dy) {
  switch (slot) {
    case 0: return terrainMap0.SampleGrad(baseSampler, q, dx, dy); case 1: return terrainMap1.SampleGrad(baseSampler, q, dx, dy); case 2: return terrainMap2.SampleGrad(baseSampler, q, dx, dy); case 3: return terrainMap3.SampleGrad(baseSampler, q, dx, dy);
    case 4: return terrainMap4.SampleGrad(baseSampler, q, dx, dy); case 5: return terrainMap5.SampleGrad(baseSampler, q, dx, dy); case 6: return terrainMap6.SampleGrad(baseSampler, q, dx, dy); case 7: return terrainMap7.SampleGrad(baseSampler, q, dx, dy);
    case 8: return terrainMap8.SampleGrad(baseSampler, q, dx, dy); case 9: return terrainMap9.SampleGrad(baseSampler, q, dx, dy); case 10: return terrainMap10.SampleGrad(baseSampler, q, dx, dy); case 11: return terrainMap11.SampleGrad(baseSampler, q, dx, dy);
    case 12: return terrainMap12.SampleGrad(baseSampler, q, dx, dy); case 13: return terrainMap13.SampleGrad(baseSampler, q, dx, dy); case 14: return terrainMap14.SampleGrad(baseSampler, q, dx, dy); case 15: return terrainMap15.SampleGrad(baseSampler, q, dx, dy);
    case 16: return terrainMap16.SampleGrad(baseSampler, q, dx, dy);
  }
  return float4(0, 0, 0, 0);
}
float terrainAddressCoord(float q, float mode) { return mode == 1.0 ? saturate(q) : mode == 2.0 ? 1.0 - abs(frac(q * 0.5) * 2.0 - 1.0) : mode >= 4.0 ? saturate(abs(q)) : q; }
float4 terrainRead(int slot, float2 uv, float2 uvDx, float2 uvDy) {
  if (slot < 0) return float4(0, 0, 0, 0);
  float4 transform = terrainTransform[slot]; float2 q = uv * transform.xy + transform.zw, dx = uvDx * transform.xy, dy = uvDy * transform.xy; float4 address = terrainAddress[slot];
  if ((address.x == 3.0 && (q.x < 0.0 || q.x >= 1.0)) || (address.y == 3.0 && (q.y < 0.0 || q.y >= 1.0))) return float4(0, 0, 0, 0);
  return terrainSampleSlot(slot, float2(terrainAddressCoord(q.x, address.x), terrainAddressCoord(q.y, address.y)), dx, dy);
}
float3 terrainBump(float4 value) { float2 xy = value.rg * 2.0 - 1.0; return float3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy)))); }
void terrainSurface(inout float3 n, float3 N, float3 T, float3 B, float3 P, float2 uv, out float3 albedo, out float alpha, out float terrainDiffuse, out float4 normalAlbedo, out float4 specParameters) {
  float2 uvDx = ddx(uv), uvDy = ddy(uv); float3 posDx = ddx(P), posDy = ddy(P);
  float4 samples[17]; for (int k = 0; k < 17; k++) samples[k] = float4(0, 0, 0, 0);
  bool detailBump = terrainMisc.y > 0.5; samples[0] = terrainRead((int)terrainMisc.z, uv, uvDx, uvDy);
  for (int layer = 0; layer < 4; layer++) {
    if (terrainActive[layer] == 0.0) continue;
    for (int component = 0; component < 4; component++) {
      int slot = 1 + layer * 4 + component, id = (int)terrainLayers[layer][component];
      if (component == 1 && id < 0) { samples[slot] = float4(1, 1, 1, 1); continue; }
      if (component == 3 && (!detailBump || id < 0)) continue;
      samples[slot] = terrainRead(id, uv, uvDx, uvDy);
    }
  }
  float4 weights = samples[0];
  if (terrainMisc.w > 0.5) { float transition = saturate((weights.a - terrainTransition.y) * terrainTransition.x); weights.a = 0.0; weights = lerp(weights, terrainDynamicMaterial, transition); }
  weights = max(weights, 0.0) * terrainActive; float total = dot(weights, float4(1, 1, 1, 1));
  if (total > 0.0) weights /= total; else { weights = float4(0, 0, 0, 0); for (int i = 0; i < 4; i++) if (terrainActive[i] > 0.0) { weights[i] = 1.0; break; } }
  albedo = float3(0, 0, 0); alpha = 0.0; float3 bump = float3(0, 0, 0); terrainDiffuse = 0.0; normalAlbedo = float4(0, 0, 0, 0); float3 specScale = float3(0, 0, 0); float specPower = 0.001, specWeight = 0.001;
  for (int i = 0; i < 4; i++) {
    if (terrainActive[i] == 0.0) continue;
    float4 layerIds = terrainLayers[i]; float4 base = samples[1 + i * 4], detail = samples[2 + i * 4];
    albedo += weights[i] * base.rgb * detail.rgb * terrainMisc.x * 4.59479;
    alpha += weights[i] * base.a * detail.a;
    float3 normal = terrainBump(samples[3 + i * 4]); if (detailBump && layerIds.w >= 0.0) normal = normalize(normal + terrainBump(samples[4 + i * 4]));
    bump += normal * weights[i]; terrainDiffuse += weights[i] * terrainLighting[i].x;
    if (terrainSpecular[i].w > 0.0) {
      normalAlbedo += weights[i] * float4(terrainSpecTint[i].rgb * (1.0 - terrainSpecTint[i].a), terrainSpecTint[i].a);
      specScale += weights[i] * terrainLighting[i].y * terrainSpecular[i].xyz;
      specPower += weights[i] * terrainLighting[i].z; specWeight += weights[i];
    }
  }
  specPower /= specWeight; specParameters = float4(specScale, specPower);
  bump = length(bump) > 1e-8 ? normalize(bump) : float3(0, 0, 1);
  bool authored = dot(T, T) > 1e-12 && dot(B, B) > 1e-12;
  float3 dp1 = posDx, dp2 = posDy; float2 duv1 = uvDx, duv2 = uvDy; float det = duv1.x * duv2.y - duv1.y * duv2.x;
  float3 t = dp1 * duv2.y - dp2 * duv1.y, b = dp2 * duv1.x - dp1 * duv2.x;
  if (authored) n = normalize(T * bump.x + B * bump.y + N * bump.z);
  else if (abs(det) > 1e-20 && dot(t, t) > 1e-30 && dot(b, b) > 1e-30) n = normalize(normalize(t) * sign(det) * bump.x + normalize(b) * sign(det) * bump.y + n * bump.z);
}
// The browser's nativeEnvironmentSample for the authored cubes (cube0 = cube1, blend 1): rgb x alpha x 256 at the lod.
// environment_mapping per_pixel (flag 262144; H3EK environment_mapping_fx calc_environment_map_per_pixel_ps, pc): the material's own
// cube at the hardware lod, rgb x alpha, no x 256.
float3 environmentSample(float3 d, float lod) {
  if (((int)params.w & 262144) != 0) { float4 own = environmentOwn.SampleGrad(cubeSampler, d, ddx(d), ddy(d)); return own.rgb * own.a; }
  float4 e = environment0.SampleLevel(cubeSampler, d, lod); return e.rgb * e.a * 256.0; }
// H3EK cook_torrance_fx calc_material_analytic_specular_cook_torrance_ps (the object shader's cookAnalytic).
float3 cookAnalytic(float3 n, float3 v, float3 l, float3 intensity, float3 f0, float rough, float vertexNL) {
  float nl = dot(n, l), nv = dot(n, v), minimum = min(nl, nv); if (minimum <= 0.0) return float3(0.00001, 0.00001, 0.00001);
  float3 h = normalize(v + l); float nh = dot(n, h), vh = dot(v, h), geometry = 2.0 * nh * minimum / (saturate(vh) + 0.00001);
  float3 root = sqrt(min(f0, 0.999)), eta = (1.0 + root) / (1.0 - root), g = sqrt(eta * eta + vh * vh - 1.0), plus = g + vh, minus = g - vh, ratio = (vh * plus - 1.0) / (vh * minus + 1.0);
  float3 fresnel = 0.5 * (minus * minus / (plus * plus + 0.00001)) * (1.0 + ratio * ratio);
  float m = max(rough, 0.05); m *= m; float cos2 = nh * nh, distribution = exp((cos2 - 1.0) / (m * cos2)) / (m * cos2 * cos2 + 0.00001);
  return min(distribution * saturate(geometry) / (3.14159265 * nv + 0.00001) * fresnel, vertexNL + 1.0) * intensity;
}
// H3EK sh_glossy_ct_2 (bases 0, 2, 3 through the cc0236 / dd0236 lookups) and, for order3_area_specular on a single probe, the
// quadratic bands of sh_glossy_ct_3 (basis 6 from the lookups' w, bases 7 and 8 from c78d78); a lightmapped pixel has no quadratic
// terms. power = fresnel_power (rim model) or 1.
float3 probeQuadratic(float3 a, float3 b) { return float3(dot(a, probeLighting[4].xyz) + dot(b, probeLighting[7].xyz), dot(a, probeLighting[5].xyz) + dot(b, probeLighting[8].xyz), dot(a, probeLighting[6].xyz) + dot(b, probeLighting[9].xyz)); }
void cookAreaTerms(float3 n, float3 v, float3 c0, float3 c1, float3 c2, float3 c3, float rough, float rdotl, float power, bool quadratic, out float3 spec, out float3 schlick) {
  float3 projected = v - dot(v, n) * n; float len = length(projected); float3 x = len > 0.0 ? projected / len : float3(0, 0, 0), y = cross(n, x);
  float2 lookup = float2(pow(max(dot(v, x), 0.0), power) + 0.5 / 32.0, max(rough, 0.05));
  float4 c = cookLookupC.SampleLevel(cubeSampler, lookup, 0), d = cookLookupD.SampleLevel(cubeSampler, lookup, 0);
  float3 z = -(n.x * c3 + n.y * c1 - n.z * c2) * rdotl, t = (x.x * c3 + x.y * c1 - x.z * c2) * rdotl;
  spec = c.x * c0 + c.y * z + c.z * t; schlick = d.x * c0 + d.y * z + d.z * t;
  if (quadratic) {
    float3 q = -sqrt(3.0) * (probeQuadraticA(n) + 0.5 * probeQuadraticB(n)) * rdotl, q7 = probeQuadratic(x.xyz * n.yzx + x.yzx * n.xyz, x * n) * rdotl;
    float3 q8 = -probeQuadratic(x.xyz * x.yzx - y.yzx * y.xyz, 0.5 * (x * x - y * y)) * rdotl; float4 cd = cookLookup78.SampleLevel(cubeSampler, lookup, 0);
    spec += c.w * q + cd.x * q7 + cd.y * q8; schlick += d.w * q + cd.z * q7 + cd.w * q8;
  }
  schlick *= 0.01;
}
float3 decodeLight(float4 a, float4 b, float range) { return ((a.rgb + b.rgb) * 2.0 - 2.0) * (a.a * b.a * range); }
float3 srgbEncode(float3 c) { float3 lo = 12.92 * c, hi = 1.055 * pow(max(c, 0.0), 1.0 / 2.4) - 0.055; return float3(c.x <= 0.0031308 ? lo.x : hi.x, c.y <= 0.0031308 ? lo.y : hi.y, c.z <= 0.0031308 ? lo.z : hi.z); }
// sourceDiffuse (browser): the diffuse irradiance for the normal, and the specular of the material model (two-lobe
// phong: analytic lobe + SH area term, the anti-shadow control; single-lobe phong: Beckmann lobe + area term).
float3 sourceDiffuse(float3 n, float3 P, float3 LM, float3 C0, float3 C1, float3 C2, float3 C3, float3 DI, float3 albedo, float mask, int phongMode, bool hasEnvironment, float4 terrainAlbedo, float4 terrainSpec, bool probe, bool noDynamicLights, float2 uv, float3 vertexN, out float3 specular, inout float materialOpacity, inout float diffuseScale, inout float diffuseCoefficient) {
  float3 c0 = C0, c1 = C1, c2 = C2, c3 = C3, intensity = DI; specular = float3(0, 0, 0);
  if (LM.z > 2.5 && LM.z < 3.5) return C0;
  if (LM.z < 1.5) {
    c0 = decodeLight(lightCoefficients.Sample(atlasSampler, float3(LM.xy, 0)), lightCoefficients.Sample(atlasSampler, float3(LM.xy, 1)), lightRanges.x);
    c1 = decodeLight(lightCoefficients.Sample(atlasSampler, float3(LM.xy, 2)), lightCoefficients.Sample(atlasSampler, float3(LM.xy, 3)), lightRanges.y);
    c2 = decodeLight(lightCoefficients.Sample(atlasSampler, float3(LM.xy, 4)), lightCoefficients.Sample(atlasSampler, float3(LM.xy, 5)), lightRanges.z);
    c3 = decodeLight(lightCoefficients.Sample(atlasSampler, float3(LM.xy, 6)), lightCoefficients.Sample(atlasSampler, float3(LM.xy, 7)), lightRanges.w);
    intensity = decodeLight(lightIntensity.Sample(atlasSampler, float3(LM.xy, 0)), lightIntensity.Sample(atlasSampler, float3(LM.xy, 1)), lighting.x);
  }
  float3 luma = float3(0.212656, 0.715158, 0.0721856);
  float3 direction = float3(-dot(c3, luma), -dot(c1, luma), dot(c2, luma)); direction = length(direction) > 1e-8 ? normalize(direction) : float3(0, 0, 0);
  // Single probe (browser singleProbeEnabled): the packet's SH terms, dominant direction and intensity replace the lightmap's.
  if (probe) { c0 = probeLighting[0].rgb; c1 = float3(probeLighting[1].y, probeLighting[2].y, probeLighting[3].y); c2 = -float3(probeLighting[1].z, probeLighting[2].z, probeLighting[3].z); c3 = float3(probeLighting[1].x, probeLighting[2].x, probeLighting[3].x); direction = probeDirection.xyz; intensity = probeIntensity.xyz; }
  // GPU simple lights (not for glass or no_dynamic_lights materials): the model's specular power. Terrain (H3EK terrain_fx
  // static_lighting_shared_ps) runs calc_simple_lights_analytical at the blended specular.power: its diffuse joins the SH diffuse
  // before albedo x diffuse_coefficient, its specular joins the analytic lobe x specular.analytical.
  float3 simpleDiffuse = float3(0, 0, 0), simpleSpecular = float3(0, 0, 0);
  if (simpleLightCount.x > 0 && !noDynamicLights && phongMode != 4) { float3 sv = normalize(eyeExposure.xyz - P); float power = 1.0;
    if (phongMode == 3) power = terrainSpec.w;
    else if (phongMode == 1) power = lerp(phongPower.x, phongPower.y, pow(saturate(1.0 - dot(n, sv)), phongPower.z));
    else if (phongMode == 2) power = normalTint.w == 0.0 ? 0.0 : 0.27291 * pow(normalTint.w, -2.1973);
    else if (phongMode == 5) power = cookParameters.w == 0.0 ? 0.0 : 0.27291 * pow(cookParameters.w, -2.1973);
    simpleLightTerms(P, n, reflect(-sv, n), power, simpleDiffuse, simpleSpecular); }
  if (phongMode == 3) {
    // Terrain (browser nativeTerrain block): the blended tint, the analytic lobe gated on the light and eye hemispheres, the SH
    // area term, the blended contributions; mask carries the terrain alpha (albedoAlpha).
    float3 v = normalize(eyeExposure.xyz - P), r = reflect(-v, n), tint = terrainAlbedo.rgb + albedo * terrainAlbedo.a;
    float lr = max(dot(direction, r), 0.0); float3 analytic = dot(n, direction) > 0.0 && dot(n, v) > 0.0 ? pow(lr, terrainSpec.w) * ((terrainSpec.w + 1.0) / 6.2832) * intensity : float3(0, 0, 0);
    float3 area = float3(c0.r * 0.4231425, c0.r * 0.4231425, c0.r * 0.4231425) - 0.3805236 * (c3 * r.x + c1 * r.y - c2 * r.z);
    if (probe) area -= 0.4018891 * probeQuadraticA(r) + 0.2009446 * probeQuadraticB(r);
    if (((int)ablate.x & 128) != 0) analytic = float3(0, 0, 0); if (((int)ablate.x & 256) != 0) area = float3(0, 0, 0);
    specular = mask * tint * ((max(analytic, 0.0) + simpleSpecular) * terrainSpec.x + max(area, 0.0) * terrainSpec.y);
    if (hasEnvironment) { float3 d = float3(r.x, -r.y, r.z); float lod = max(1.0, sqrt(max(length(ddx(d)), length(ddy(d)))) * 6.0 - 0.6); specular += environmentSample(d, lod) * environmentTint.rgb * max(c0, 0.001) * mask * tint * terrainSpec.z; }
  } else if (phongMode == 1) {
    float3 v = normalize(eyeExposure.xyz - P), r = reflect(-v, n); float f = pow(saturate(1.0 - dot(n, v)), phongPower.z), power = lerp(phongPower.x, phongPower.y, f);
    float3 tint = lerp(lerp(normalTint.xyz, glancingTint.xyz, f), albedo, phongPower.w);
    float lr = dot(direction, r); float3 analytic = lr > 0.0 ? pow(lr, power) * ((power + 1.0) / 6.2832) * tint * intensity : float3(0, 0, 0);
    if (phongScale.w > 0.0) { float3 green = float3(c3.g, c1.g, -c2.g), removed = green + 0.4886025 * direction * intensity.g; float dc = c0.g - 0.2820948 * intensity.g, num = dot(removed, removed) + dc * dc, den = dot(green, green) + c0.g * c0.g; float ambient = num > 0.0 ? min(num / max(den, 1e-30), 1.0) : 0.0; analytic *= pow(1.0 - ambient, phongScale.w * 100.0); }
    float3 area = (float3(c0.r * 0.4231425, c0.r * 0.4231425, c0.r * 0.4231425) - 0.3805236 * (c3 * r.x + c1 * r.y - c2 * r.z)) * tint;
    if (probe) area -= tint * (0.4018891 * probeQuadraticA(r) + 0.2009446 * probeQuadraticB(r));
    if (((int)ablate.x & 128) != 0) analytic = float3(0, 0, 0); if (((int)ablate.x & 256) != 0) area = float3(0, 0, 0);
    specular = mask * phongScale.x * (max(analytic, 0.0) * phongScale.y + max(area * phongScale.z, 0.0)); specular += mask * phongScale.x * simpleSpecular * phongScale.y;
    if (hasEnvironment) { float3 d = float3(r.x, -r.y, r.z); float footprint = max(length(ddx(d)), length(ddy(d))); float lod = max(max(1.01 - power * 0.005, 0.01) * environmentParams.x * 4.0, sqrt(footprint) * 6.0 - 0.6); specular += environmentSample(d, lod) * environmentTint.rgb * max(area, 0.001) * mask * phongScale.x * environmentTint.w; }
  } else if (phongMode == 2) {
    float3 v = normalize(eyeExposure.xyz - P), r = reflect(-v, n); float rough = normalTint.w, r2 = rough * rough;
    float lin1 = -0.6 * (0.5128945834 - 0.1407369526 * rough - 0.002660066620 * r2);
    float quad1 = -0.5 * (0.7212524717 - 0.5541015389 * rough + 0.07960539966 * r2);
    float3 area = c0 * 0.282095 + (c3 * r.x + c1 * r.y - c2 * r.z) * lin1; if (phongPower.w > 0.5 && probe) area += (probeQuadraticA(r) + probeQuadraticB(r)) * quad1; area = max(area, 0.0);
    float cosine = max(dot(direction, r), 0.0); float3 analytic = float3(0, 0, 0);
    if (cosine > 0.0 && r2 > 0.0) { float cc = cosine * cosine; analytic = 3.1415926 * r2 * cosine * cc * exp(-(1.0 - cc) / (cc * r2)) * intensity; }
    if (((int)ablate.x & 128) != 0) analytic = float3(0, 0, 0); if (((int)ablate.x & 256) != 0) area = float3(0, 0, 0);
    specular = mask * phongScale.x * glancingTint.xyz * (area * phongScale.z + analytic * phongScale.y + simpleSpecular);
    if (hasEnvironment) { float3 d = float3(r.x, -r.y, r.z); float lod = max(rough * environmentParams.x * 4.0, sqrt(max(length(ddx(d)), length(ddy(d)))) * 6.0 - 0.6); specular += environmentSample(d, lod) * environmentTint.rgb * max(area, 0.001) * mask * phongScale.x * environmentTint.w; }
  } else if (phongMode == 4) {
    // Glass (browser nativeGlass): fresnel from the view angle (coefficient, curve steepness, bias), the roughness lobe on the dominant
    // light, the SH area term, the environment at the roughness lod scaled by the fresnel; the diffuse is scaled by the alpha and the
    // opacity becomes alpha + fresnel (the blended outputs take it; opaque and additive ignore it, as blend_fx does).
    float3 v = normalize(eyeExposure.xyz - P), r = reflect(-v, n); float nv = max(dot(n, v), 0.0), rough = phongPower.x, rough2 = rough * rough;
    float fresnel = (1.0 - phongPower.y) * pow(1.0 - nv, phongPower.z) + phongPower.y + phongPower.w;
    float lr = max(dot(direction, r), 0.0); float3 analytic = float3(0, 0, 0);
    if (rough2 > 0.0 && lr > 0.0) analytic = intensity * (3.14159265 * rough2 * lr * lr * lr * exp2(-1.442695 * (1.0 - lr * lr) / (lr * lr * rough2)));
    float areaScale = -0.6 * (0.512895 - 0.140737 * rough - 0.002660 * rough2);
    float3 area = max(c0 * 0.282095 + areaScale * (c3 * r.x + c1 * r.y - c2 * r.z), 0.0);
    if (((int)ablate.x & 128) != 0) analytic = float3(0, 0, 0); if (((int)ablate.x & 256) != 0) area = float3(0, 0, 0);
    specular = mask * phongScale.x * (analytic * phongScale.y + area * phongScale.z);
    if (hasEnvironment) { float3 d = float3(r.x, -r.y, r.z); float footprint = max(length(ddx(d)), length(ddy(d))); float lod = max(rough * environmentParams.x * 4.0, sqrt(footprint) * 6.0 - 0.6); specular += environmentSample(d, lod) * environmentTint.rgb * max(c0, 0.001) * mask * fresnel * phongScale.x; }
    diffuseScale *= materialOpacity; materialOpacity = saturate(materialOpacity + fresnel);
  } else if (phongMode == 5) {
    // Cook-Torrance (12-03; H3EK cook_torrance_fx calc_material_cook_torrance_base and calc_material_cook_torrance_rim_fresnel_ps): the
    // material parameters (the material texture replaces them, the rim model multiplies them), f0 = fresnel_color blended to the albedo,
    // the analytic lobe with the anti-shadow control, the simple lights x f0, the SH area term through the lookups, the environment
    // (x area x tint x mask x coefficient x environment contribution) and the rim term. albedo_blend_with_specular_tint and
    // fresnel_color_environment exist in the rim model only. Diffuse coefficient = 1 - specular coefficient under the material texture
    // (base model).
    int cf = (int)cookEnvFresnel.w; bool rim = (cf & 1) != 0, useTexture = (cf & 2) != 0, tintAlbedo = rim && (cf & 4) != 0;
    float3 v = normalize(eyeExposure.xyz - P), r = reflect(-v, n); float4 parameters = cookParameters;
    if (useTexture) { float4 tex = cookMaterialMap.Sample(baseSampler, uv * cookMaterialTransform.xy + cookMaterialTransform.zw); if (rim) parameters *= tex; else parameters = tex; }
    float3 f0 = tintAlbedo ? cookFresnel.xyz : lerp(cookFresnel.xyz, albedo, parameters.g), tint = tintAlbedo ? lerp(cookTint.xyz, albedo, parameters.g) : cookTint.xyz;
    float3 analytic = cookAnalytic(n, v, direction, intensity, f0, parameters.a, dot(vertexN, direction));
    if (cookTint.w > 0.0) { float3 green = float3(c3.g, c1.g, -c2.g), removed = green + 0.4886025 * direction * intensity.g; float dc = c0.g - 0.2820948 * intensity.g, num = dot(removed, removed) + dc * dc, den = dot(green, green) + c0.g * c0.g; float ambient = num > 0.0 ? min(num / max(den, 1e-30), 1.0) : 0.0; analytic *= pow(1.0 - ambient, cookTint.w * 100.0); }
    float3 area = float3(0, 0, 0), schlick = float3(0, 0, 0); float alignment = max(dot(direction, r), 0.0) * 0.65 + 0.35; bool lookups = (cf & 16) != 0, quadratic = probe && (cf & 32) != 0;
    if (lookups) cookAreaTerms(n, v, c0, c1, c2, c3, parameters.a, alignment, rim ? cookArea.y : 1.0, quadratic, area, schlick);
    if (((int)ablate.x & 128) != 0) analytic = float3(0, 0, 0); if (((int)ablate.x & 256) != 0) { area = float3(0, 0, 0); schlick = float3(0, 0, 0); }
    float3 glossy = area * f0 + (1.0 - f0) * schlick;
    specular = mask * parameters.r * tint * ((simpleSpecular * f0 + analytic) * cookFresnel.w + max(glossy, 0.0) * cookArea.x);
    if (rim && cookArea.z > 0.0 && lookups) { float3 rimArea, rimSchlick; cookAreaTerms(n, v, c0, c1, c2, c3, parameters.a, alignment, cookArea.w, quadratic, rimArea, rimSchlick); if (((int)ablate.x & 256) != 0) rimSchlick = float3(0, 0, 0); specular += mask * parameters.r * cookArea.z * lerp(cookRim.xyz, albedo, cookRim.w) * rimSchlick; }
    if (hasEnvironment) {
      float3 envF0 = rim && (cf & 8) != 0 ? ((cf & 4) != 0 ? cookEnvFresnel.xyz : lerp(cookEnvFresnel.xyz, albedo, parameters.g)) : f0;
      float3 low = max((area * envF0 + (1.0 - envF0) * schlick) * tint, 0.001), d = float3(r.x, -r.y, r.z);
      float lod = max(parameters.a * environmentParams.x * 4.0, sqrt(max(length(ddx(d)), length(ddy(d)))) * 6.0 - 0.6);
      specular += environmentSample(d, lod) * environmentTint.rgb * low * mask * parameters.r * parameters.b;
    }
    if (!rim && useTexture) diffuseCoefficient = 1.0 - parameters.r;
  }
  if (probe) return max(float3(0, 0, 0), (0.886227 * c0 - 1.023328 * probeLinear(n) - 0.858086 * probeQuadraticA(n) - 0.429043 * probeQuadraticB(n)) / 3.1415926535) + simpleDiffuse;
  float3 lin = c3 * n.x + c1 * n.y - c2 * n.z; lin += 0.4886025 * dot(n, direction) * intensity; c0 -= 0.2820948 * intensity;
  return max(float3(0, 0, 0), (0.886227 * c0 - 1.023328 * lin) / 3.1415926535 + max(dot(direction, n), 0.0) * intensity * 0.281) + simpleDiffuse;
}
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; float4 nrm : SV_Target2; };
PSOut PS(VSOut i, bool front : SV_IsFrontFace) {
  float2 uv = i.uv;
  // DECORATOR_SHADED_LIGHT (decorators.hlsl default_ps): the per-vertex route's light x the sun-facing contrast.
  if (decContrast.w > 0.5 && i.LM.z > 2.5 && i.LM.z < 3.5) i.C0 *= saturate(i.DF.y) * decContrast.y + decContrast.x;
  int flags = (int)params.w; bool nativeAlbedo = (flags & 1) != 0, sky = (flags & 2) != 0;
  // A sky section with baked vertex radiance draws through entry_points_fx static_per_vertex_color_ps: no warp or parallax (an opaque
  // one keeps the parallax of its G-buffer albedo_ps), no overlays or edge fade, a zero view direction for the self illumination.
  // A section without the stream draws through static_sh_ps like any object and takes all of them.
  bool skyVertexColor = sky && i.LM.z > 2.5 && i.LM.z < 3.5;
  // Halogram warp_fx calc_warp_from_texture_ps (browser parallaxMode 3): every map read of the pixel takes the warped coordinate.
  if (!skyVertexColor && warpAmount.z > 0.5) uv = i.uv + warpMap.Sample(baseSampler, i.uv * warpTransform.xy + warpTransform.zw).xy * warpAmount.xy;
  // H3EK parallax_fx calc_parallax_simple_ps / calc_parallax_interpolated_ps (browser nativeParallax): every map read of the pixel takes the shifted coordinate.
  if (parallaxParams.y > 0.5 && (!skyVertexColor || parallaxParams.z > 0.5)) {
    float3 pv = normalize(eyeExposure.xyz - i.P), view = float3(dot(i.T, pv), dot(i.B, pv), dot(i.N, pv));
    float2 t = i.uv * heightTransform.xy + heightTransform.zw; float h1 = (heightMap.Sample(baseSampler, t).g - 0.5) * parallaxParams.x; float2 shift = h1 * view.xy, result = t + shift;
    if (parallaxParams.y > 1.5) { float current = h1 * view.z, h2 = (heightMap.Sample(baseSampler, result).g - 0.5) * parallaxParams.x, difference = h2 - current; if (sign(difference) != sign(h1 - current)) result = t + h1 / (current - h2 + h1) * shift; else result += difference * view.xy; }
    uv = (result - heightTransform.zw) / heightTransform.xy;
  }
  int phongMode = (flags & 131072) != 0 ? 5 : (flags & 12) == 12 ? 4 : (flags & 4) != 0 ? 1 : (flags & 8) != 0 ? 2 : 0;
  bool hasNormal = (flags & 16) != 0, hasNormalDetail = (flags & 32) != 0, hasEnvironment = (flags & 64) != 0;
  int ablateMask = (int)ablate.x; if ((ablateMask & 1) != 0) hasEnvironment = false; if ((ablateMask & 2) != 0) phongMode = 0; if ((ablateMask & 4) != 0) hasNormal = false;
  float3 n = length(i.N) > 0.01 ? normalize(i.N) : normalize(cross(ddx(i.P), ddy(i.P))); if (!front) n = -n;
  if (hasNormal) {
    float3 dp1 = ddx(i.P), dp2 = ddy(i.P); float2 duv1 = ddx(uv * normalTileOffset.xy), duv2 = ddy(uv * normalTileOffset.xy);
    float3 t = dp1 * duv2.y - dp2 * duv1.y, b = dp2 * duv1.x - dp1 * duv2.x; float det = duv1.x * duv2.y - duv1.y * duv2.x;
    bool validFrame = det * det > 1e-12 * max(dot(duv1, duv1) * dot(duv2, duv2), 1e-30) && dot(t, t) > 1e-30 && dot(b, b) > 1e-30;
    bool authoredFrame = dot(i.T, i.T) > 1e-12 && dot(i.B, i.B) > 1e-12;
    if (validFrame || authoredFrame) {
      float2 xy = normalMap.Sample(baseSampler, uv * normalTileOffset.xy + normalTileOffset.zw).rg * 2.0 - 1.0; float3 bump = normalize(float3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy)))));
      if (hasNormalDetail) { float2 detailXY = normalDetailMap.Sample(baseSampler, uv * normalDetailTransform.xy + normalDetailTransform.zw).rg * 2.0 - 1.0; float3 detailNormal = normalize(float3(detailXY, sqrt(max(0.0, 1.0 - dot(detailXY, detailXY))))); bump.xy += detailNormal.xy * environmentParams.y; bump = normalize(bump); }
      // mat3(T, B, N) * bump in GLSL = T * bump.x + B * bump.y + N * bump.z (column vectors).
      float3 tt = authoredFrame ? i.T : normalize(t) * sign(det), bb = authoredFrame ? i.B : normalize(b) * sign(det), nn = authoredFrame ? i.N : n;
      n = normalize(tt * bump.x + bb * bump.y + nn * bump.z);
    }
  }
  // Clip (browser: texture(opacityMap, UV * opacityTile).a < alphaCutoff discards).
  if ((flags & 8192) != 0 && opacityMap.Sample(baseSampler, uv * opacityTileCutoff.xy + opacityOffset.xy).a * i.DF.x < opacityTileCutoff.z) discard;
  float4 base = baseMap.Sample(baseSampler, uv * baseTileOffset.xy + baseTileOffset.zw);
  float3 albedo = pow(max(base.rgb, 0.0), params.x); float specularMask = base.a;
  if ((flags & 65536) != 0) { albedo = albedoTint.rgb; specularMask = albedoTint.a; } // constant_color albedo (browser constantAlbedo)
  bool terrain = (flags & 128) != 0, probe = (flags & 512) != 0; if ((ablateMask & 8) != 0) probe = false; float terrainDiffuse = 1.0; float4 terrainAlbedo = float4(0, 0, 0, 0), terrainSpec = float4(0, 0, 0, 0);
  int detailMode = (int)detail2Params.x;
  if (nativeAlbedo && detailMode == 6)
  { // color_mask (H3EK albedo_fx calc_albedo_color_mask_ps, browser nativeColorMask): the mask map (detail2 slot) weights the three albedo colours over neutral_gray.
    float3 weights = detail2Map.Sample(baseSampler, uv * detail2Transform.xy + detail2Transform.zw).rgb; float4 gray = float4(neutralGray.xyz, 1.0);
    float4 maskTint = (weights.r * albedoTint / gray + 1.0 - weights.r) * (weights.g * albedoTint2 / gray + 1.0 - weights.g) * (weights.b * albedoTint3 / gray + 1.0 - weights.b);
    float4 detail = detailMap.Sample(baseSampler, uv * detailTransform.xy + detailTransform.zw); albedo *= pow(max(detail.rgb, 0.0), params.y) * maskTint.rgb * 4.59479; specularMask *= detail.a * maskTint.a;
  }
  else if (nativeAlbedo && detailMode > 0)
  { // browser detailAlbedoMode 1-5 (H3EK albedo_fx): two_detail, detail_blend, two_detail_black_point, two_detail_overlay, three_detail_blend.
    float4 detail = detailMap.Sample(baseSampler, uv * detailTransform.xy + detailTransform.zw); detail.rgb = pow(max(detail.rgb, 0.0), params.y);
    float4 detail2 = detail2Map.Sample(baseSampler, uv * detail2Transform.xy + detail2Transform.zw); detail2.rgb = pow(max(detail2.rgb, 0.0), detail2Params.y);
    float4 detail3 = float4(1, 1, 1, 1); if (detailMode >= 4) { detail3 = detail3Map.Sample(baseSampler, uv * detail3Transform.xy + detail3Transform.zw); detail3.rgb = pow(max(detail3.rgb, 0.0), detail2Params.z); }
    if (detailMode == 2) { albedo *= lerp(detail.rgb, detail2.rgb, base.a) * 4.59479; specularMask = lerp(detail.a, detail2.a, base.a); }
    else if (detailMode == 4) { float4 blend = lerp(detail, detail2, base.a); albedo *= blend.rgb * detail3.rgb * (4.59479 * 4.59479); specularMask = blend.a * detail3.a; }
    else if (detailMode == 5) { float4 blend = lerp(lerp(detail, detail2, saturate(2.0 * base.a)), detail3, saturate(2.0 * base.a - 1.0)); albedo *= blend.rgb * 4.59479; specularMask = blend.a; }
    else
    {
      albedo *= detail.rgb * detail2.rgb * (4.59479 * 4.59479);
      if (detailMode == 3) { float blackPoint = base.a, midPoint = (blackPoint + 1.0) * 0.5, alpha = detail.a * detail2.a; specularMask = midPoint * saturate((alpha - blackPoint) / max(midPoint - blackPoint, 1e-6)) + saturate(alpha - midPoint); }
      else specularMask *= detail.a * detail2.a;
    }
  }
  else if (nativeAlbedo) { float4 detail = detailMap.Sample(baseSampler, uv * detailTransform.xy + detailTransform.zw); albedo *= pow(max(detail.rgb, 0.0), params.y) * 4.59479 * albedoTint.rgb; specularMask *= detail.a * albedoTint.a; }
  float materialOpacity = specularMask; // browser materialOpacity: the base x detail x tint alpha before the mask mode
  if ((flags & 256) != 0) specularMask = 1.0; // browser specularMaskMode 0 (no_specular_mask)
  // specular_mask_from_texture (H3EK specular_mask_fx calc_specular_mask_texture_ps, browser specularMaskMode 2-4): the mask texture's alpha.
  else if ((flags & 524288) != 0) specularMask = specularMaskMap.Sample(baseSampler, uv * specularTransform.xy + specularTransform.zw).a;
  float3 lightDir = normalize(float3(0.3, -0.45, 0.84));
  float3 hemi = lerp(float3(0.16, 0.13, 0.1), float3(0.42, 0.48, 0.58), n.z * 0.5 + 0.5);
  float3 radiance = albedo * (hemi + float3(1.15, 1.04, 0.9) * max(dot(n, lightDir), 0.0));
  bool baked = lighting.y > 0.5;
  if (terrain) { terrainSurface(n, i.N, i.T, i.B, i.P, uv, albedo, specularMask, terrainDiffuse, terrainAlbedo, terrainSpec); phongMode = 3; radiance = albedo * (hemi + float3(1.15, 1.04, 0.9) * max(dot(n, lightDir), 0.0)); }
  // Sky parts (browser nativeSky): the sky model's per-vertex radiance (route 3, mcc-native-sky/v1 float32-rgb) x albedo with
  // diffuse coefficient 1, no specular / environment / dynamic lights. A section without that stream is a single-probe surface lit
  // by the sky model's own SH (ReadScene skyProbes) and takes the ordinary branch; without that light it keeps the bare albedo.
  if (sky && !probe) radiance = skyVertexColor ? albedo * i.C0 : albedo;
  else if ((baked || (i.LM.z > 2.5 && i.LM.z < 3.5)) && ((i.LM.z > 0.5 && i.LM.z < 3.5) || probe)) { float3 specular; float diffuseScale = 1.0, diffuseCoefficient = params.z; float3 diffuse = sourceDiffuse(n, i.P, i.LM, i.C0, i.C1, i.C2, i.C3, i.DI, albedo, specularMask, phongMode, hasEnvironment, terrainAlbedo, terrainSpec, probe, (flags & 16384) != 0, uv, length(i.N) > 0.01 ? normalize(i.N) : n, specular, materialOpacity, diffuseScale, diffuseCoefficient); radiance = ((ablateMask & 512) != 0 ? float3(0, 0, 0) : albedo * diffuse * diffuseCoefficient * terrainDiffuse * diffuseScale) + ((ablateMask & 2) != 0 ? float3(0, 0, 0) : specular); }
  // rmfl static_common_ps: out = vertex lighting x albedo (then fog and exposure).
  if ((flags & 32768) != 0 && baked && ((i.LM.z > 1.5 && i.LM.z < 2.5) || probe)) radiance = i.FL * albedo;
  // Self illumination and the halogram rules, in the browser surface shader's order (local-scene.js after the lit sum): materialUnlit
  // (halogram, material_model none) drops the lit sum; simple / simple_with_alpha_mask / illum_detail / self_illum_times_diffuse /
  // 3_channel_self_illum (self_illumination_fx.hlsl_include) add map x colour x intensity x the alternate exposure (lighting.w);
  // plasma; multilayer_additive replaces the sum; overlays_fx; calc_edge_fade_simple_ps. Sky parts take the unlit rule, from_diffuse
  // and the self illumination modes; overlays and edge fade by skyVertexColor above (until 12-13 no sky part took them, and
  // Blackout's aurora lost its teal overlay map).
  {
    int illumMode = (int)emissionParams.x; float illumScale = emissionParams.y * lighting.w;
    float2 euv = uv * emissionTransform.xy + emissionTransform.zw;
    if (halogramMisc.y > 0.5) radiance = float3(0, 0, 0);
    if (illumMode == 7 || (illumMode == 8 && sky)) radiance = albedo * emissionTint.rgb * illumScale;
    if (illumMode >= 1 && illumMode <= 5) {
      float4 e = emissiveMap.Sample(baseSampler, euv); float3 value = pow(max(e.rgb, 0.0), emissionParams.z);
      if (illumMode == 4) { float albedoBlend = max(value.g * 10.0 - 9.0, 0.0); float3 albedoPart = albedoBlend + (1.0 - albedoBlend) * albedo; radiance += albedoPart * emissionTint.rgb * illumScale * value; }
      else if (illumMode == 3) { float3 detail = pow(max(emissiveDetailMap.Sample(baseSampler, uv * emissionDetailTransform.xy + emissionDetailTransform.zw).rgb, 0.0), emissionParams.w); radiance += value * detail * emissionTint.rgb * (illumScale * 4.59479); }
      else if (illumMode == 5) radiance += (value.r * illumChannelA.a * illumChannelA.rgb + value.g * illumChannelB.a * illumChannelB.rgb + value.b * illumChannelC.a * illumChannelC.rgb) * illumScale;
      else radiance += value * emissionTint.rgb * ((illumMode == 2 ? e.a * emissionTint.a : 1.0) * illumScale);
    }
    if (warpAmount.w > 0.5) {
      float a = noiseAMap.Sample(baseSampler, uv * noiseATransform.xy + noiseATransform.zw).r, b = noiseBMap.Sample(baseSampler, uv * noiseBTransform.xy + noiseBTransform.zw).r;
      float3 bands = pow(max(1.0 - abs(a - b), 0.0).xxx, plasmaThinness.xyz);
      float3 plasma = plasmaSharp.rgb * plasmaSharp.a * bands.z + plasmaMedium.rgb * plasmaMedium.a * (bands.x - bands.z) + plasmaWide.rgb * plasmaWide.a * (bands.y - bands.x);
      radiance += plasma * plasmaMaskMap.Sample(baseSampler, uv * plasmaMaskTransform.xy + plasmaMaskTransform.zw).a * illumScale;
    }
    if (illumMode == 6) {
      // calc_self_illumination_multilayer_ps: layers of the map stepped along the view's tangent-space direction, each darkened by depth_darken.
      float3 viewDir = normalize(eyeExposure.xyz - i.P);
      float2 viewTangent = float2(dot(viewDir, i.T / max(length(i.T), 0.00001)), dot(viewDir, i.B / max(length(i.B), 0.00001))); if (skyVertexColor) viewTangent = float2(0, 0);
      float count = max(4.0, halogramLayers.z * 4.0); float2 luv = euv, offset = viewTangent * emissionTransform.xy * float2(halogramLayers.w, 1.0) * halogramLayers.x / count;
      float2 gx = ddx(euv), gy = ddy(euv); float3 accum = float3(0, 0, 0); float weight = 1.0;
      [loop] for (int layer = 0; layer < 64; layer++) { if ((float)layer >= count) break; accum += pow(max(emissiveMap.SampleGrad(baseSampler, luv, gx, gy).rgb, 0.0), emissionParams.z) * weight; luv -= offset; weight *= halogramMisc.x; }
      radiance = pow(max(accum / count, 0.0), halogramLayers.y) * emissionTint.rgb * illumScale;
    }
    int overlayMode = skyVertexColor ? 0 : (int)overlayParams.x;
    if (overlayMode > 0) {
      float3 ov = pow(max(overlayMap.Sample(baseSampler, uv * overlayTransform.xy + overlayTransform.zw).rgb, 0.0), overlayParams.y);
      if (overlayMode == 1) radiance += overlayTint.rgb * ov;
      else if (overlayMode == 3) radiance = radiance * ov * overlayTint.rgb;
      else {
        if (overlayMode == 4) radiance *= pow(max(overlayMultiplyMap.Sample(baseSampler, uv * overlayMultiplyTransform.xy + overlayMultiplyTransform.zw).rgb, 0.0), overlayParams.w);
        radiance += ov * pow(max(overlayDetailMap.Sample(baseSampler, uv * overlayDetailTransform.xy + overlayDetailTransform.zw).rgb, 0.0), overlayParams.z) * 4.59479 * overlayTint.rgb;
      }
    }
    if (!skyVertexColor && halogramMisc.z > 0.5) { float angle = abs(dot(normalize(i.N), normalize(eyeExposure.xyz - i.P))); float fade = pow(max(angle, 0.000001), halogramMisc.w); radiance *= lerp(edgeEdge.rgb, edgeCenter.rgb, fade); }
  }
  // Browser: radiance = radiance * extinction + (additive ? 0 : inscatter), after emission and overlays, before the outputs.
  radiance = radiance * i.EXT + ((flags & 4096) != 0 ? float3(0, 0, 0) : i.INS);
  // Browser diagnosticOutput 1/2/3 mirrored: the value sRGB-encoded into the LDR target (which re-encodes it), no HDR write.
  PSOut diag; diag.hdr = float4(0, 0, 0, 1); diag.nrm = float4(n * 0.5 + 0.5, 1.0);
  if ((ablateMask & 16) != 0) { diag.ldr = float4(srgbEncode(albedo), specularMask); return diag; }
  if ((ablateMask & 32) != 0) { diag.ldr = float4(n * 0.5 + 0.5, 1.0); return diag; }
  if ((ablateMask & 64) != 0) { diag.ldr = float4(srgbEncode(saturate(radiance * eyeExposure.w)), 1.0); return diag; }
  // nativeSceneOutput: LDR = radiance x exposure, HDR = LDR / hdrScale (both sRGB8 targets, as the browser's).
  // Blend modes (browser nativeSceneOutput): pre_multiplied scales the colour by the opacity; blend and pre_multiplied write the opacity as
  // alpha, additive writes 0, opaque 1 (both ranges).
  // multiply / double_multiply (flags 1048576; entry_points_fx BLEND_MULTIPLICATIVE, decal_fx multiply): the albedo is the blend factor,
  // unlit, unfogged and unexposed in both ranges; alpha 0 keeps the target's alpha. A world shader's self illumination is not added here.
  if ((flags & 1048576) != 0) { PSOut factor; factor.nrm = float4(n * 0.5 + 0.5, 1.0); factor.ldr = float4(max(albedo, 0.0), 0.0); factor.hdr = factor.ldr; return factor; }
  bool premultiplied = (flags & 1024) != 0, alphaBlend = (flags & 2048) != 0, additive = (flags & 4096) != 0;
  float outAlpha = (alphaBlend || premultiplied) ? materialOpacity : (additive ? 0.0 : 1.0);
  PSOut o; o.nrm = float4(n * 0.5 + 0.5, 1.0); o.ldr = float4(max(radiance * eyeExposure.w * (premultiplied ? materialOpacity : 1.0), 0.0), outAlpha); o.hdr = float4(o.ldr.rgb / lighting.z, outAlpha); return o;
}";
    // The browser's post passes (halo3-postprocess.js fragment, passes 0-7) and final composite (halo3-final-composite.js),
    // ported literally; targets are top-down here, so yDirection is +1.
    private const string PostSource = @"
cbuffer PassParams : register(b0) { float4 pixelSizeOutput; float4 scale; float4 hdrPass; float4 kernel[5]; }
Texture2D input0 : register(t0); Texture2D input1 : register(t1); SamplerState linearClamp : register(s0);
struct VSOut { float4 position : SV_Position; float2 uv : TEXCOORD0; };
VSOut VS(uint id : SV_VertexID) { VSOut o; float2 p = float2((id << 1) & 2, id & 2); o.uv = float2(p.x, 1.0 - p.y); o.position = float4(p * 2.0 - 1.0, 0.0, 1.0); return o; }
float4 sample0(float2 uv, float2 offset) { return input0.Sample(linearClamp, uv + offset * pixelSizeOutput.xy * float2(1.0, hdrPass.y)); }
float4 bloomCurve(float3 c) { float l = dot(c, float3(0.299, 0.587, 0.114)); return float4(l > 0.0 ? c * (max(l * scale.y, l - scale.x) / l) : float3(0, 0, 0), l); }
float4 PS(VSOut i) : SV_Target {
  float2 uv = i.uv; int stage = (int)hdrPass.z; float hdrScale = hdrPass.x; float yDirection = hdrPass.y; float2 pixelSize = pixelSizeOutput.xy, outputSize = pixelSizeOutput.zw;
  // Stage 0 reads one view's rect of the scene (kernel[0] = its UV rect; the whole window = 0,0,1,1): the taps are clamped half a texel
  // inside it, as a clamp sampler at the edges of a target the size of that view (the engine's per-view post chain).
  if (stage == 0) { float2 d = pixelSize * float2(1.0, yDirection), lo = kernel[0].xy + 0.5 * pixelSize, hi = kernel[0].xy + kernel[0].zw - 0.5 * pixelSize, c = kernel[0].xy + uv * kernel[0].zw;
    float4 a = input0.Sample(linearClamp, clamp(c - d, lo, hi)); a += input0.Sample(linearClamp, clamp(c + float2(d.x, -d.y), lo, hi)); a += input0.Sample(linearClamp, clamp(c + float2(-d.x, d.y), lo, hi)); a += input0.Sample(linearClamp, clamp(c + d, lo, hi)); return a * 0.25; }
  if (stage == 1) { float3 c = sample0(uv, float2(-1, -1)).rgb + 0.00000001; c += sample0(uv, float2(1, -1)).rgb; c += sample0(uv, float2(-1, 1)).rgb; c += sample0(uv, float2(1, 1)).rgb; return bloomCurve(c * hdrScale * 0.25); }
  if (stage == 2) { float2 d = pixelSize * float2(1.0, yDirection); float3 c = input1.Sample(linearClamp, uv - d).rgb + 0.00000001; c += input1.Sample(linearClamp, uv + float2(d.x, -d.y)).rgb; c += input1.Sample(linearClamp, uv + float2(-d.x, d.y)).rgb; c += input1.Sample(linearClamp, uv + d).rgb; float2 q = uv + 0.5 / outputSize * float2(1.0, yDirection); return max(input0.Sample(linearClamp, q), bloomCurve(c * 0.25)); }
  if (stage == 3) { float4 c = 0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0) / 16.0; c += sample0(uv, float2(x, y) * 2.0) * w; } return c; }
  if (stage == 4) { float4 c = sample0(uv, float2(-2.3, 0.5)) * 120.0; c = sample0(uv, float2(-4.1, 0.5)) * 10.0 + c; c += sample0(uv, float2(-0.5, 0.5)) * 252.0; c += sample0(uv, float2(1.3, 0.5)) * 120.0; c += sample0(uv, float2(3.1, 0.5)) * 10.0; return c / 512.0; }
  if (stage == 5) { float4 c = sample0(uv, kernel[1].xy) * kernel[1].z; c = sample0(uv, kernel[0].xy) * kernel[0].z + c; for (int k = 2; k < 5; k++) c += sample0(uv, kernel[k].xy) * kernel[k].z; return c * scale; }
  // Exposure meter (halo3-postprocess.js pass 8, native exposure_downsample): 4 x 8 weighted taps of the reduction's luminance (alpha).
  if (stage == 8) { float3 sum = 0; for (int x = -3; x <= 3; x += 2) for (int y = -7; y <= 7; y += 2) { float2 l = uv + float2(x, y) * pixelSize * float2(1.0, yDirection); float2 q = kernel[0].xy + l * kernel[0].zw; float weight = input1.Sample(linearClamp, yDirection < 0.0 ? float2(l.x, 1.0 - l.y) : l).g, intensity = input0.Sample(linearClamp, q).a; sum += weight * float3(log2(0.00001 + intensity), intensity, 1.0); } float2 average = sum.xy / sum.z; float m = log2(0.00001 + average.y) * scale.x + average.x * (1.0 - scale.x); return float4(m, m, m, m); }
  float4 a = input0.Sample(linearClamp, uv), b = input1.Sample(linearClamp, uv);
  return stage == 6 ? float4(a.rgb * scale.rgb + b.rgb, 1.0) : float4(a.rgb * scale.rgb * b.a + b.rgb, b.a);
}
cbuffer CompositeParams : register(b1) { float4 hue0; float4 hue1; float4 hue2; float4 toneCurve; float4 bloomTransform; float4 contrastBlend; }
Texture2D sceneTexture : register(t2); Texture2D bloomTexture : register(t3); Texture3D grading0 : register(t4); Texture3D grading1 : register(t5); SamplerState pointClamp : register(s1);
float3 toSrgb(float3 c) { float3 lo = 12.92 * c, hi = 1.055 * pow(max(c, 0.0), 1.0 / 2.4) - 0.055; return float3(c.x <= 0.0031308 ? lo.x : hi.x, c.y <= 0.0031308 ? lo.y : hi.y, c.z <= 0.0031308 ? lo.z : hi.z); }
float4 Composite(VSOut i) : SV_Target {
  float3 c = sceneTexture.Sample(pointClamp, i.uv).rgb + bloomTexture.Sample(linearClamp, i.uv * bloomTransform.xy + bloomTransform.zw).rgb;
  c = float3(dot(float4(c, 1.0), hue0), dot(float4(c, 1.0), hue1), dot(float4(c, 1.0), hue2));
  float l = dot(c, float3(0.333, 0.333, 0.333)); if (l > 0.0) c *= pow(l, contrastBlend.x) / l;
  c = min(c, toneCurve.x); c = ((c * toneCurve.w + toneCurve.z) * c + toneCurve.y) * c;
  float3 coord = c * 0.9375 + 0.03125;
  c = lerp(grading0.Sample(linearClamp, coord).rgb, grading1.Sample(linearClamp, coord).rgb, contrastBlend.y);
  return float4(toSrgb(c), contrastBlend.z > 0.5 ? sqrt(dot(c, float3(0.299, 0.587, 0.114))) : 1.0);
}
// MCC Halo 3 rasterizer\shaders\fxaa (the browser's fxaaFragment, halo3-postprocess.js): FXAA 3.11 quality preset 12 (search steps 1.0,
// 1.5, 2.0, 4.0, 12.0), luma from the composite's alpha (sqrt luma), edge threshold 0.166, threshold min 0.0833, subpix 0.25. D3D
// orientation (y down) as the native shader: neighbours are exact texel loads, span samples bilinear. Output alpha 1 (presented).
Texture2D fxaaSource : register(t0);
float fxaaLuma(int2 p, int2 d) { uint w, h; fxaaSource.GetDimensions(w, h); return fxaaSource.Load(int3(clamp(p + d, int2(0, 0), int2(w, h) - 1), 0)).a; }
float4 fxaaTex(float2 p) { return fxaaSource.SampleLevel(linearClamp, p, 0); }
float4 Fxaa(VSOut i) : SV_Target {
  int2 pix = int2(i.position.xy); float2 rcpFrame = pixelSizeOutput.xy; float2 posM = i.uv; float4 rgbyM = fxaaSource.Load(int3(pix, 0));
  float lumaM = rgbyM.a, lumaS = fxaaLuma(pix, int2(0, 1)), lumaE = fxaaLuma(pix, int2(1, 0)), lumaSE = fxaaLuma(pix, int2(1, 1)), lumaN = fxaaLuma(pix, int2(0, -1)), lumaW = fxaaLuma(pix, int2(-1, 0)), lumaNW = fxaaLuma(pix, int2(-1, -1));
  float maxSM = max(lumaS, lumaM), minSM = min(lumaS, lumaM), maxESM = max(lumaE, maxSM), minESM = min(lumaE, minSM), maxWN = max(lumaN, lumaW), minWN = min(lumaN, lumaW);
  float rangeMax = max(maxWN, maxESM), rangeMin = min(minWN, minESM), range = rangeMax - rangeMin;
  if (range < max(0.0833, rangeMax * 0.166)) return float4(rgbyM.rgb, 1.0);
  float lumaNE = fxaaLuma(pix, int2(1, -1)), lumaSW = fxaaLuma(pix, int2(-1, 1));
  float lumaNS = lumaN + lumaS, lumaWE = lumaW + lumaE, subpixRcpRange = 1.0 / range, subpixNSWE = lumaNS + lumaWE;
  float edgeHorz1 = -2.0 * lumaM + lumaNS, edgeVert1 = -2.0 * lumaM + lumaWE, lumaNESE = lumaNE + lumaSE, lumaNWNE = lumaNW + lumaNE;
  float edgeHorz2 = -2.0 * lumaE + lumaNESE, edgeVert2 = -2.0 * lumaN + lumaNWNE, lumaNWSW = lumaNW + lumaSW, lumaSWSE = lumaSW + lumaSE;
  float edgeHorz4 = abs(edgeHorz1) * 2.0 + abs(edgeHorz2), edgeVert4 = abs(edgeVert1) * 2.0 + abs(edgeVert2);
  float edgeHorz3 = -2.0 * lumaW + lumaNWSW, edgeVert3 = -2.0 * lumaS + lumaSWSE;
  float edgeHorz = abs(edgeHorz3) + edgeHorz4, edgeVert = abs(edgeVert3) + edgeVert4;
  float subpixNWSWNESE = lumaNWSW + lumaNESE, lengthSign = rcpFrame.x; bool horzSpan = edgeHorz >= edgeVert;
  float subpixA = subpixNSWE * 2.0 + subpixNWSWNESE;
  if (!horzSpan) { lumaN = lumaW; lumaS = lumaE; } else lengthSign = rcpFrame.y;
  float subpixB = subpixA * (1.0 / 12.0) - lumaM, gradientN = lumaN - lumaM, gradientS = lumaS - lumaM, lumaNN = lumaN + lumaM, lumaSS = lumaS + lumaM;
  bool pairN = abs(gradientN) >= abs(gradientS); float gradient = max(abs(gradientN), abs(gradientS)); if (pairN) lengthSign = -lengthSign;
  float subpixC = saturate(abs(subpixB) * subpixRcpRange);
  float2 posB = posM, offNP = float2(horzSpan ? rcpFrame.x : 0.0, horzSpan ? 0.0 : rcpFrame.y);
  if (!horzSpan) posB.x += lengthSign * 0.5; else posB.y += lengthSign * 0.5;
  float2 posN = posB - offNP, posP = posB + offNP;
  float subpixD = -2.0 * subpixC + 3.0, lumaEndN = fxaaTex(posN).a, subpixE = subpixC * subpixC, lumaEndP = fxaaTex(posP).a;
  if (!pairN) lumaNN = lumaSS;
  float gradientScaled = gradient * 0.25, lumaMM = lumaM - lumaNN * 0.5, subpixF = subpixD * subpixE; bool lumaMLTZero = lumaMM < 0.0;
  lumaEndN -= lumaNN * 0.5; lumaEndP -= lumaNN * 0.5;
  bool doneN = abs(lumaEndN) >= gradientScaled, doneP = abs(lumaEndP) >= gradientScaled;
  const float steps[4] = { 1.5, 2.0, 4.0, 12.0 };
  if (!doneN) posN -= offNP * steps[0]; if (!doneP) posP += offNP * steps[0];
  [unroll] for (int k = 1; k < 4; k++) {
    if (doneN && doneP) break;
    if (!doneN) lumaEndN = fxaaTex(posN).a - lumaNN * 0.5; if (!doneP) lumaEndP = fxaaTex(posP).a - lumaNN * 0.5;
    doneN = abs(lumaEndN) >= gradientScaled; doneP = abs(lumaEndP) >= gradientScaled;
    if (!doneN) posN -= offNP * steps[k]; if (!doneP) posP += offNP * steps[k];
  }
  float dstN = horzSpan ? posM.x - posN.x : posM.y - posN.y, dstP = horzSpan ? posP.x - posM.x : posP.y - posM.y;
  bool goodSpanN = (lumaEndN < 0.0) != lumaMLTZero, goodSpanP = (lumaEndP < 0.0) != lumaMLTZero;
  float spanLengthRcp = 1.0 / (dstP + dstN); bool directionN = dstN < dstP; float dst = min(dstN, dstP); bool goodSpan = directionN ? goodSpanN : goodSpanP;
  float subpixH = subpixF * subpixF * 0.25, pixelOffset = dst * (-spanLengthRcp) + 0.5, pixelOffsetSubpix = max(goodSpan ? pixelOffset : 0.0, subpixH);
  if (!horzSpan) posM.x += pixelOffsetSubpix * lengthSign; else posM.y += pixelOffsetSubpix * lengthSign;
  return float4(fxaaTex(posM).rgb, 1.0);
}";
    // ---- objects (phase 3) ----------------------------------------------------------------------------------------
    // The frame's object packet from the shared buffer (App.cs "renderer-objects"; format in slice/native-view-objects.js):
    // geometries and materials are kept by id across ticks, the draw and bone sections replace the current tick's.
    private double applyMs, applyMaxMs;
    // storeKey: null = the presentation's objects; a player id = that player's first-person picture store (renderer-fp).
    public object ApplyObjects(IntPtr buffer, long capacity, JsonElement root, string? storeKey = null)
    {
        var applyStarted = System.Diagnostics.Stopwatch.StartNew(); long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        ObjectStore store; ObjectFrame frame, previous; Device dev; UiPhase = "objects.acquire";
        // The state lock is held only to take a frame of the pool and to publish it: the packet is parsed and lit while the frame
        // thread draws the previous frame (11-22: holding the lock through the parse, and the draw holding it through the frame,
        // made every presentation message wait ~8 ms).
        lock (gate)
        {
            NoteBridge("objects.lockWait", Ms(t0));
            dev = device ?? throw new InvalidOperationException("Native view is not attached");
            bool resetStore = root.TryGetProperty("reset", out var rs) && rs.ValueKind == JsonValueKind.True;
            if (storeKey == null) { if (resetStore) { retiredStores.Add(objects); objects = new ObjectStore(); } store = objects; }
            else { if (!fpStores.TryGetValue(storeKey, out var fp) || resetStore) { if (fp != null) retiredStores.Add(fp); fpStores[storeKey] = fp = new ObjectStore(); if (storeKey == "fp") { foreach (var pf in fpPictures.Values) pf.Pinned = false; fpPictures.Clear(); ClearPicturePriors(); /* 12-08: the pinned per-player frames belong to the retired store (its Dispose empties them), so a tile would draw no arms until a new pin */ foreach (var old in fpFrames.Values) old.Pinned = false; fpFrames.Clear(); } } store = fp; }
            previous = store.Current; frame = store.Acquire(); frame.Begin();
        }
        // Rig pictures: a picture packet is pinned by its track instead of published; a pose packet composes the frame from the pictures.
        bool picture = storeKey == "fp" && root.TryGetProperty("picture", out var pic) && pic.ValueKind == JsonValueKind.True;
        int pictureTrack = picture && root.TryGetProperty("track", out var pt) && pt.ValueKind == JsonValueKind.Number ? pt.GetInt32() : -1;
        bool compose = storeKey == "fp" && !picture && root.TryGetProperty("rigPoses", out var rp) && rp.ValueKind == JsonValueKind.True;
        var composeList = new List<ComposeTrack>(); var composeByTrack = new Dictionary<int, ComposeTrack>(); var rootWorlds = new Dictionary<(int track, int rig), float[]>(); int composeMissing = 0;
        var composeBonesWritten = new Dictionary<int, int>(); int composeRecordsSkipped = 0; var composeDegenerate = new Dictionary<int, int>(); var composeDegenerateSample = new Dictionary<int, object>();
        if (compose && root.TryGetProperty("tracks", out var tracksElement) && tracksElement.ValueKind == JsonValueKind.Array)
        {
            var generations = root.TryGetProperty("generations", out var generationsElement) && generationsElement.ValueKind == JsonValueKind.Array ? generationsElement.EnumerateArray().Select(g => g.ValueKind == JsonValueKind.Number ? g.GetInt32() : -1).ToList() : null;
            // Per track active camouflage ([alpha, distortion] or null; preview.js nativeTileArmsHostPose).
            var camoList = root.TryGetProperty("camo", out var camoElement) && camoElement.ValueKind == JsonValueKind.Array ? camoElement.EnumerateArray().Select(g => { if (g.ValueKind != JsonValueKind.Array) return (0f, 0f); var f = g.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.Number ? (float)x.GetDouble() : 0f).ToArray(); return f.Length >= 2 ? (f[0], f[1]) : (0f, 0f); }).ToList() : null;
            int boneOffset = 0, rootOffset = 0, index = 0;
            foreach (var te in tracksElement.EnumerateArray())
            {
                if (te.ValueKind != JsonValueKind.Number) continue; int track = te.GetInt32();
                // The picture the page posed this track's records for (its generation, when the packet names one): the newest picture,
                // else one kept from before it. A new picture is pinned when it arrives, but the page poses the previous one until the
                // picture's reply lands; composing the new rows with the old picture's records drew nothing (11-25: a tile's weapon
                // vanished during playback whenever its picture was captured again).
                int generation = generations != null && index < generations.Count ? generations[index] : -1;
                // A new life is a new track: until its own picture lands the page poses the same player's last picture and names that
                // picture's generation (generations are unique across tracks), so the tile is not without arms at a respawn (12-08).
                if (!fpPictures.TryGetValue(track, out var pf)) { ObjectFrame? other = null; if (generation >= 0) { foreach (var f in fpPictures.Values) if (f.PictureGeneration == generation) other = f; if (other == null) foreach (var list in fpPicturesPrior.Values) foreach (var f in list) if (f.PictureGeneration == generation) other = f; } if (other == null) { composeMissing++; index++; continue; } pf = other; }
                if (generation >= 0 && pf.PictureGeneration != generation) { ObjectFrame? kept = null; if (fpPicturesPrior.TryGetValue(track, out var priors)) foreach (var f in priors) if (f.PictureGeneration == generation) kept = f; if (kept == null) { composeMissing++; index++; continue; } pf = kept; }
                var ct = new ComposeTrack { Track = track, Index = index++, Picture = pf, BoneOffset = boneOffset, RootOffset = rootOffset };
                if (camoList != null && ct.Index < camoList.Count) { ct.CamoAlpha = camoList[ct.Index].Item1; ct.CamoDistortion = camoList[ct.Index].Item2; }
                composeList.Add(ct); composeByTrack[track] = ct; boneOffset += pf.BoneCount; rootOffset += pf.Roots.Count;
            }
        }
        {
            UiPhase = "objects.parse"; Dictionary<int, float[]>? materials = null;
            store.PosesAuthoritative = compose || root.TryGetProperty("posesAuthoritative", out var pa) && pa.ValueKind == JsonValueKind.True;
            if (capacity < 32 + 20 * 16) throw new IOException("Shared buffer too small");
            int magic = Marshal.ReadInt32(buffer, 0), version = Marshal.ReadInt32(buffer, 4), sectionCount = Marshal.ReadInt32(buffer, 8), totalBytes = Marshal.ReadInt32(buffer, 12);
            if (magic != 0x314F564E || version != 8) throw new IOException("Not an object packet (version " + version + ")");
            if (totalBytes < 0 || totalBytes > capacity) throw new IOException("Object packet exceeds the shared buffer");
            frame.View = null; frame.Roots.Clear(); store.ParseEpoch++; long sectionAt = 0; string sectionNote = "";
            for (int k = 0; k < Math.Min(sectionCount, 20); k++)
            {
                int type = Marshal.ReadInt32(buffer, 32 + k * 16), offset = Marshal.ReadInt32(buffer, 36 + k * 16), bytes = Marshal.ReadInt32(buffer, 40 + k * 16), count = Marshal.ReadInt32(buffer, 44 + k * 16);
                if (offset < 0 || bytes < 0 || count < 0 || offset + bytes > totalBytes) throw new IOException("Object packet section out of range");
                if (k > 0) HostStalls.Note("section", Ms(sectionAt), sectionNote); sectionAt = System.Diagnostics.Stopwatch.GetTimestamp(); sectionNote = type + " x" + count + " " + bytes;
                switch (type)
                {
                    case 1: ReadGeometries(dev, buffer, offset, bytes, count, store); break;
                    case 2:
                        if (count * ObjectMaterialBytes > bytes) throw new IOException("Material section short");
                        for (int i = 0; i < count; i++) { var record = new float[ObjectMaterialBytes / 4]; Marshal.Copy(buffer + offset + i * ObjectMaterialBytes, record, 0, ObjectMaterialBytes / 4); (materials ??= new Dictionary<int, float[]>(store.Materials))[(int)record[0]] = record; }
                        break;
                    case 3:
                    {
                        int needed = count * ObjectDrawBytes; if (needed > bytes) throw new IOException("Draw section short");
                        if (frame.Draws.Length < needed) frame.Draws = new byte[Math.Max(needed, frame.Draws.Length * 2)];
                        Marshal.Copy(buffer + offset, frame.Draws, 0, needed); frame.DrawCount = count; frame.DrawsSet = true; break;
                    }
                    case 17:
                    {
                        // Retained rows (Stage 3c): the store keeps them until the next retained section (count 0 clears).
                        int needed = count * ObjectDrawBytes; if (needed > bytes) throw new IOException("Retained section short");
                        if (store.RetainedDraws.Length < needed) store.RetainedDraws = new byte[needed];
                        if (needed > 0) Marshal.Copy(buffer + offset, store.RetainedDraws, 0, needed); store.RetainedCount = count; store.RetainedPackets++; break;
                    }
                    case 4:
                    {
                        int needed = count * 64; if (needed > bytes) throw new IOException("Bone section short");
                        if (frame.Bones.Length < needed) frame.Bones = new byte[Math.Max(needed, frame.Bones.Length * 2)];
                        Marshal.Copy(buffer + offset, frame.Bones, 0, needed); frame.BoneCount = count; frame.BonesSet = true; break;
                    }
                    case 6:
                    {
                        // Rig records: 4 words (id, boneCount, bytes, 0) then 20 words a bone (parent, 0, 0, 0, inverse bind 16).
                        int at = offset, end = offset + bytes;
                        for (int i = 0; i < count; i++)
                        {
                            if (at + 16 > end) throw new IOException("Rig record header out of range");
                            var head = new float[4]; Marshal.Copy(buffer + at, head, 0, 4); int id = (int)head[0], n = (int)head[1], recordBytes = (int)head[2];
                            if (n < 0 || recordBytes != 16 + n * 80 || at + recordBytes > end) throw new IOException("Rig record " + id + " malformed");
                            var words = new float[n * 20]; Marshal.Copy(buffer + at + 16, words, 0, n * 20);
                            var parents = new int[n]; var inverses = new float[n * 16];
                            for (int b = 0; b < n; b++) { parents[b] = (int)words[b * 20]; Array.Copy(words, b * 20 + 4, inverses, b * 16, 16); }
                            store.Rigs[id] = (parents, inverses); at += recordBytes;
                        }
                        break;
                    }
                    case 7:
                    {
                        // Pose records: 4 words (rigId, boneBase, boneCount, 0), the root world matrix, each bone's local matrix.
                        int at = offset, end = offset + bytes; float maxDiff = 0; int checkedBones = 0, applied = 0; var world = new List<float[]>(); var bone = new float[16]; object? worst = null;
                        for (int i = 0; i < count; i++)
                        {
                            if (at + 80 > end) throw new IOException("Pose record header out of range");
                            var head = new float[4]; Marshal.Copy(buffer + at, head, 0, 4); int id = (int)head[0], bbase = (int)head[1], n = (int)head[2];
                            int recordBytes = 16 + 64 + n * 64; if (n < 0 || at + recordBytes > end) throw new IOException("Pose record " + id + " malformed");
                            var rigRoot = new float[16]; Marshal.Copy(buffer + at + 16, rigRoot, 0, 16);
                            var locals = new float[n * 16]; Marshal.Copy(buffer + at + 80, locals, 0, n * 16);
                            at += recordBytes;
                            if (!store.Rigs.TryGetValue(id, out var rig) || rig.parents.Length != n) continue;
                            world.Clear(); for (int b = 0; b < n; b++) world.Add(null!);
                            for (int pass = 0; pass < 2; pass++) for (int b = 0; b < n; b++) { int parent = rig.parents[b]; var p = parent < 0 ? rigRoot : (parent < n ? world[parent] : null); if (p == null) continue; var w = world[b] ?? new float[16]; MulColumnMajor(p, locals, b * 16, w); world[b] = w; }
                            for (int b = 0; b < n; b++)
                            {
                                MulColumnMajor(world[b] ?? rigRoot, rig.inverses, b * 16, bone);
                                int boneAt = (bbase + b) * 64;
                                if (store.PosesAuthoritative) { if (frame.Bones.Length < boneAt + 64) GrowBones(frame, boneAt + 64); System.Buffer.BlockCopy(bone, 0, frame.Bones, boneAt, 64); if (frame.BoneCount < bbase + b + 1) frame.BoneCount = bbase + b + 1; frame.BonesSet = true; applied++; }
                                else if (boneAt + 64 <= frame.BoneCount * 64) { for (int q = 0; q < 16; q++) { float v = BitConverter.ToSingle(frame.Bones, boneAt + q * 4); float d = Math.Abs(v - bone[q]); if (d > maxDiff) { maxDiff = d; worst = new { rig = id, bone = b, word = q, host = bone[q], table = v, bbase, n, parent = rig.parents[b] }; } } checkedBones++; }
                            }
                        }
                        store.PoseCheck = new { rigs = count, checkedBones, maxDiff, applied, authoritative = store.PosesAuthoritative, worst, rigsHeld = store.Rigs.Count }; store.PosesApplied += applied;
                        break;
                    }
                    case 8:
                    {
                        // TRS pose records (step 2): 4 words (rigId, boneBase, boneCount, 0), the rig root's parent world matrix, then
                        // (boneCount + 1) x 10 floats: the root's TRS and each bone's local TRS, composed as three's Matrix4.compose.
                        int at = offset, end = offset + bytes; float maxDiff = 0; int checkedBones = 0, applied = 0; var world = new List<float[]>(); var bone = new float[16]; var local = new float[16]; var rootWorld = new float[16]; object? worst = null;
                        for (int i = 0; i < count; i++)
                        {
                            if (at + 80 > end) throw new IOException("TRS pose record header out of range");
                            var head = new float[4]; Marshal.Copy(buffer + at, head, 0, 4); int id = (int)head[0], bbase = (int)head[1], n = (int)head[2];
                            int recordBytes = 16 + 64 + (n + 1) * 40; if (n < 0 || at + recordBytes > end) throw new IOException("TRS pose record " + id + " malformed");
                            var rootParent = new float[16]; Marshal.Copy(buffer + at + 16, rootParent, 0, 16);
                            var trs = new float[(n + 1) * 10]; Marshal.Copy(buffer + at + 80, trs, 0, (n + 1) * 10);
                            at += recordBytes;
                            if (!store.Rigs.TryGetValue(id, out var rig) || rig.parents.Length != n) continue;
                            // Rig pictures: the record's track (header word 3) offsets its bone base by the preceding tracks' bones; its root world places the rows.
                            if (compose) { int track = (int)head[3]; if (!composeByTrack.TryGetValue(track, out var ct)) { composeRecordsSkipped++; continue; } bbase += ct.BoneOffset; composeBonesWritten[track] = (composeBonesWritten.TryGetValue(track, out var bw) ? bw : 0) + n;
                                // Degenerate TRS entries (rotation or scale near zero) of this record: the arms collapse to a point.
                                int degenerate = 0; for (int e = 0; e <= n; e++) { int q = e * 10; float ql = trs[q + 3] * trs[q + 3] + trs[q + 4] * trs[q + 4] + trs[q + 5] * trs[q + 5] + trs[q + 6] * trs[q + 6], sl = Math.Abs(trs[q + 7]) + Math.Abs(trs[q + 8]) + Math.Abs(trs[q + 9]); if (ql < 0.25f || sl < 0.01f) degenerate++; }
                                if (degenerate > 0) { composeDegenerate[track] = (composeDegenerate.TryGetValue(track, out var dg) ? dg : 0) + degenerate; if (!composeDegenerateSample.ContainsKey(track)) composeDegenerateSample[track] = new { rig = id, n, root = trs.Take(10).Select(x => (float)Math.Round(x, 4)).ToArray(), bone0 = trs.Skip(10).Take(10).Select(x => (float)Math.Round(x, 4)).ToArray(), parentT = new[] { rootParent[12], rootParent[13], rootParent[14] }, at = at - recordBytes - offset }; } }
                            ComposeTrs(trs, 0, local); MulColumnMajor(rootParent, local, 0, rootWorld);
                            if (compose) rootWorlds[((int)head[3], id)] = (float[])rootWorld.Clone();
                            world.Clear(); for (int b = 0; b < n; b++) world.Add(null!);
                            for (int pass = 0; pass < 2; pass++) for (int b = 0; b < n; b++) { int parent = rig.parents[b]; var p = parent < 0 ? rootWorld : (parent < n ? world[parent] : null); if (p == null) continue; ComposeTrs(trs, (b + 1) * 10, local); var w = world[b] ?? new float[16]; MulColumnMajor(p, local, 0, w); world[b] = w; }
                            for (int b = 0; b < n; b++)
                            {
                                MulColumnMajor(world[b] ?? rootWorld, rig.inverses, b * 16, bone);
                                int boneAt = (bbase + b) * 64;
                                if (store.PosesAuthoritative) { if (frame.Bones.Length < boneAt + 64) GrowBones(frame, boneAt + 64); System.Buffer.BlockCopy(bone, 0, frame.Bones, boneAt, 64); if (frame.BoneCount < bbase + b + 1) frame.BoneCount = bbase + b + 1; frame.BonesSet = true; applied++; }
                                else if (boneAt + 64 <= frame.BoneCount * 64) { for (int q = 0; q < 16; q++) { float v = BitConverter.ToSingle(frame.Bones, boneAt + q * 4); float d = Math.Abs(v - bone[q]); if (d > maxDiff) { maxDiff = d; worst = new { rig = id, bone = b, word = q, host = bone[q], table = v, bbase, n, parent = rig.parents[b] }; } } checkedBones++; }
                            }
                        }
                        store.TrsPoseCheck = new { rigs = count, checkedBones, maxDiff, applied, authoritative = store.PosesAuthoritative, worst }; store.PosesApplied += applied;
                        break;
                    }
                    case 16:
                    {
                        // Effect meshes (slice/native-view-objects.js EFFECT_*): per mesh a 32-float header then, when word 2 is set, count x 20 floats.
                        // The listed meshes are the held set (a listed id without data reuses its vertices; an id not listed is freed); ids the
                        // store lacks go back in the reply (effectsMissing) and are resent.
                        int at = offset, end = offset + bytes; var held = new Dictionary<int, float[]>();
                        for (int i = 0; i < count; i++)
                        {
                            if (at + 128 > end) throw new IOException("Effect header out of range");
                            var rec = new EffectMeshRecord(); Marshal.Copy(buffer + at, rec.Header, 0, 32); at += 128;
                            int id = (int)rec.Header[0], n = (int)rec.Header[1]; if (n < 0) throw new IOException("Effect mesh " + id + " malformed");
                            // Word 2: 1 vertices, 2 a contrail record the host expands (NlContrails, word 29 its f64 count), 3 both (check: the
                            // browser's vertices are kept and compared with the expansion).
                            int mode = (int)rec.Header[2];
                            if (mode == 1 || mode == 3) { if (at + n * 80 > end) throw new IOException("Effect vertices out of range"); var v = new float[n * 20]; Marshal.Copy(buffer + at, v, 0, n * 20); at += n * 80; rec.Vertices = v; }
                            if (mode == 2 || mode == 3)
                            {
                                int words = (int)rec.Header[29]; if (words < 0 || at + words * 8 > end) throw new IOException("Contrail record out of range");
                                var cp = new double[words]; Marshal.Copy(buffer + at, cp, 0, words); at += words * 8;
                                long c0 = System.Diagnostics.Stopwatch.GetTimestamp();
                                if (NlContrails.VertexCount(cp, words) != n) { contrailErrors++; if (mode == 2) { frame.EffectsMissing.Add(id); continue; } }
                                else if (mode == 2) { var v = new float[n * 20]; NlContrails.Expand(cp, n, v); rec.Vertices = v; contrailMeshes++; contrailVertices += n; }
                                else
                                {
                                    if (contrailCheckScratch.Length < n * 20) contrailCheckScratch = new float[n * 20];
                                    NlContrails.Expand(cp, n, contrailCheckScratch); contrailCheckMeshes++; contrailCheckVertices += n; bool differ = false;
                                    for (int kk = 0; kk < n * 20; kk++)
                                    {
                                        float js = rec.Vertices[kk], host = contrailCheckScratch[kk]; if (BitConverter.ToInt32(BitConverter.GetBytes(js), 0) == BitConverter.ToInt32(BitConverter.GetBytes(host), 0)) continue;
                                        differ = true; contrailCheckFields[kk % 20]++; double d = Math.Abs((double)js - host); if (double.IsNaN(d)) d = double.PositiveInfinity;
                                        if (d > contrailCheckMaxDiff) { contrailCheckMaxDiff = d; contrailCheckWorst = "field " + (kk % 20) + " js " + js.ToString("R") + " host " + host.ToString("R") + " shape " + cp[22]; }
                                    }
                                    if (differ) contrailCheckDiffer++;
                                }
                                contrailMs += (System.Diagnostics.Stopwatch.GetTimestamp() - c0) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
                            }
                            else if (mode == 1) { } // the vertices that came with the packet (never the held ones: the mesh was resent because it changed)
                            else if (store.EffectVertices.TryGetValue(id, out var known) && known.Length >= n * 20) rec.Vertices = known;
                            else { frame.EffectsMissing.Add(id); continue; }
                            held[id] = rec.Vertices; rec.Count = n; frame.Effects.Add(rec);
                        }
                        store.EffectVertices = held; frame.EffectsSet = true; break;
                    }
                    case 15:
                    {
                        // Shadow inputs (slice/native-view-objects.js SHADOW_*): a 64-word header, then per root 12 words + 8 per hierarchy sphere.
                        var data = new byte[bytes]; Marshal.Copy(buffer + offset, data, 0, bytes); if (bytes < 256) throw new IOException("Shadow section short");
                        int I(int k) => BitConverter.ToInt32(data, k * 4); float Fl(int k) => BitConverter.ToSingle(data, k * 4);
                        var si = new ShadowFrameInput(); int sflags = I(1); si.Special = (sflags & 1) != 0; si.FpDraw = (sflags & 2) != 0; si.FpExcluded = (sflags & 4) != 0; si.HasFadeModifier = (sflags & 8) != 0;
                        si.Budget = I(2); si.SizeScale = Fl(3); si.FadeModifier = Fl(4); si.ViewScale = Fl(5); si.FpRootIndex = I(6); si.FpAlpha = Fl(7); si.Forward = new[] { Fl(8), Fl(9), Fl(10) }; for (int q = 0; q < 28; q++) si.Atmosphere[q] = Fl(16 + q);
                        int at = 64, n = I(0), words = bytes / 4;
                        for (int i = 0; i < n; i++)
                        {
                            if (at + 12 > words) throw new IOException("Shadow root record out of range");
                            var shadowRoot = new ShadowRootInput { Index = I(at), Type = I(at + 2), Camo = Fl(at + 3), Scale = Fl(at + 4) }; int rf = I(at + 1); shadowRoot.Eligible = (rf & 1) != 0; shadowRoot.HasLod = (rf & 2) != 0; shadowRoot.LodExport = (rf & 4) != 0;
                            for (int q = 0; q < 4; q++) shadowRoot.Lod[q] = Fl(at + 5 + q); int spheres = I(at + 9); at += 12;
                            if (spheres < 0 || at + spheres * 8 > words) throw new IOException("Shadow spheres out of range");
                            for (int q = 0; q < spheres; q++) { shadowRoot.Spheres.Add(new ShadowSphere { Center = new[] { Fl(at), Fl(at + 1), Fl(at + 2) }, Radius = Fl(at + 3), FirstChild = I(at + 4), NextSibling = I(at + 5) }); at += 8; }
                            si.Roots.Add(shadowRoot);
                        }
                        frame.ShadowInput = si; break;
                    }
                    case 14:
                    {
                        if (bytes < 164 * 4) throw new IOException("Simple light section short");
                        Marshal.Copy(buffer + offset, frame.SimpleLights, 0, 164); frame.SimpleLightsSet = true;
                        int candidates = Marshal.ReadInt32(buffer, offset + 4) - 1; frame.LightCandidateCount = -1;
                        if (candidates >= 0 && candidates <= 32 && bytes >= (164 + 4 + candidates * 20) * 4)
                        {
                            frame.LightBudget = Marshal.ReadInt32(buffer, offset + 8); frame.LightMainFirstPerson = Marshal.ReadInt32(buffer, offset + 12);
                            var scale = new float[1]; Marshal.Copy(buffer + offset + 164 * 4, scale, 0, 1); frame.LightScale = scale[0];
                            if (frame.LightCandidates.Length < candidates * 20) frame.LightCandidates = new float[Math.Max(candidates * 20, 160)];
                            if (candidates > 0) Marshal.Copy(buffer + offset + 168 * 4, frame.LightCandidates, 0, candidates * 20);
                            frame.LightCandidateCount = candidates;
                        }
                        break;
                    }
                    case 18: ReadParticlePrograms(buffer, offset, bytes, frame); break;
                    case 13:
                    {
                        // Particle rows: per system an 80-float header (count first) then count x 36 floats (slice/native-view-objects.js PARTICLE_*).
                        int at = offset, end = offset + bytes; frame.ParticleCount = 0;
                        for (int i = 0; i < count; i++)
                        {
                            if (at + 320 > end) throw new IOException("Particle header out of range");
                            var rec = frame.ParticleAt(frame.ParticleCount); Marshal.Copy(buffer + at, rec.Header, 0, 80); int n = (int)rec.Header[0];
                            if (n < 0 || at + 320 + n * 144 > end) throw new IOException("Particle rows out of range");
                            if (rec.Rows.Length < n * 36) rec.Rows = new float[Math.Max(n * 36, rec.Rows.Length * 2)];
                            Marshal.Copy(buffer + at + 320, rec.Rows, 0, n * 36); rec.Count = n; at += 320 + n * 144; frame.ParticleCount++;
                        }
                        break;
                    }
                    case 12: { var data = new byte[bytes]; Marshal.Copy(buffer + offset, data, 0, bytes); ReadStrings(store, data, count); break; }
                    case 11: { var data = new byte[bytes]; Marshal.Copy(buffer + offset, data, 0, bytes); ReadBlobs(store, data, count); break; }
                    case 10: { var data = new byte[bytes]; Marshal.Copy(buffer + offset, data, 0, bytes); ReadMaterialLighting(store, data, count); break; }
                    case 9: { var data = new byte[bytes]; Marshal.Copy(buffer + offset, data, 0, bytes); ReadRoots(store, frame, data, count); break; }
                    case 5:
                    {
                        if (count * 128 > bytes) throw new IOException("Camera section short");
                        if (frame.Cameras.Length < count) frame.Cameras = new float[count][];
                        for (int i = 0; i < count; i++) { var c = frame.Cameras[i] ??= new float[32]; Marshal.Copy(buffer + offset + i * 128, c, 0, 32); }
                        frame.CameraCount = count; frame.CamerasSet = true; break;
                    }
                }
            }
            HostStalls.Note("section", Ms(sectionAt), sectionNote);
            if (materials != null) store.Materials = materials; frame.Materials = store.Materials;
            // Stage 3c: the store's retained rows go first, then the packet's own (the page builds only the latter each tick).
            if (frame.DrawsSet && store.RetainedCount > 0)
            {
                int kept = store.RetainedCount * ObjectDrawBytes, own = frame.DrawCount * ObjectDrawBytes, total = kept + own;
                // In place (the pooled frame's array grows once; BlockCopy within one array is overlap-safe): no per-packet garbage.
                if (frame.Draws.Length < total) { var grown = new byte[Math.Max(total, frame.Draws.Length * 2)]; if (own > 0) System.Buffer.BlockCopy(frame.Draws, 0, grown, 0, own); frame.Draws = grown; }
                if (own > 0) System.Buffer.BlockCopy(frame.Draws, 0, frame.Draws, kept, own);
                System.Buffer.BlockCopy(store.RetainedDraws, 0, frame.Draws, 0, kept); frame.DrawCount += store.RetainedCount;
            }
            if (picture)
            {
                // Pinned by track for the pose packets; lit when composed (its own roots only size the root id offsets).
                lock (gate)
                {
                    frame.Sequence = ++packetSequence; store.Packets++;
                    frame.PictureGeneration = root.TryGetProperty("generation", out var ge) && ge.ValueKind == JsonValueKind.Number ? ge.GetInt32() : -1;
                    // The replaced picture stays pinned among the track's last PicturePriorKeep, for pose packets still naming it.
                    if (fpPictures.TryGetValue(pictureTrack, out var oldPicture) && oldPicture != frame)
                    {
                        if (!fpPicturesPrior.TryGetValue(pictureTrack, out var priors)) fpPicturesPrior[pictureTrack] = priors = new List<ObjectFrame>();
                        priors.Remove(frame); priors.Add(oldPicture); while (priors.Count > PicturePriorKeep) { priors[0].Pinned = false; priors.RemoveAt(0); }
                    }
                    frame.Pinned = true; fpPictures[pictureTrack] = frame;
                }
                applyMs = applyStarted.Elapsed.TotalMilliseconds; NoteBridge("objects", applyMs); UiPhase = "objects.done";
                return new { picture = pictureTrack, draws = frame.DrawCount, bones = frame.BoneCount, roots = frame.Roots.Count, cameras = frame.CameraCount, packets = store.Packets, missingGeometries = store.MissingGeometries, missingMaterials = store.MissingMaterials, texturesFailed = store.TexturesFailed };
            }
            if (compose) { var composeStarted = System.Diagnostics.Stopwatch.StartNew(); ComposeRigPictures(frame, composeList, rootWorlds); fpComposeMs = composeStarted.Elapsed.TotalMilliseconds; fpComposedTracks = composeList.Count; fpComposedRows = frame.DrawCount; fpComposeMissing = composeMissing; }
            UiPhase = "objects.lighting"; ApplyLighting(store, frame); UiPhase = "objects.publish";
            lock (gate)
            {
                frame.Complete(previous); frame.Sequence = ++packetSequence; frame.Arrived = System.Diagnostics.Stopwatch.GetTimestamp(); store.Current = frame; store.PublishedEpoch = store.ParseEpoch; store.Packets++;
                if (compose && FpDiagnostics) NoteCompose(frame, composeList, composeBonesWritten, composeRecordsSkipped, composeMissing, root, composeDegenerate, composeDegenerateSample);
                if (storeKey != null && !compose && root.TryGetProperty("player", out var pe) && pe.ValueKind == JsonValueKind.String && !string.IsNullOrEmpty(pe.GetString()))
                { var player = pe.GetString()!; if (fpFrames.TryGetValue(player, out var oldFrame) && oldFrame != frame) oldFrame.Pinned = false; frame.Pinned = true; fpFrames[player] = frame; }
            }
            applyMs = applyStarted.Elapsed.TotalMilliseconds; if (applyMs > applyMaxMs) applyMaxMs = applyMs; NoteBridge("objects", applyMs); UiPhase = "objects.done";
            if (compose) return new { composed = composeList.Count, rows = frame.DrawCount, bones = frame.BoneCount, cameras = frame.CameraCount, missingPictures = composeMissing, composeMs = Math.Round(fpComposeMs, 3), lighting = new { state = LightingState, error = lightingError, litDraws = frame.LitDraws, roots = frame.Roots.Count }, packets = store.Packets, missingGeometries = store.MissingGeometries, missingMaterials = store.MissingMaterials, texturesFailed = store.TexturesFailed };
            // The per-present reply is slim (the full snapshot with the geometry list and the lighting diagnostics travels with renderer-status).
            return new { lighting = new { state = LightingState, error = lightingError, applyMs, applyMaxMs, tickMs = lightingTickMs, litDraws = frame.LitDraws, overriddenDraws = frame.OverriddenDraws, roots = frame.Roots.Count, frames = lighting?.Frames ?? 0 }, draws = frame.DrawCount, drawn = ObjectDrawsPerFrame, shadows = shadowStatus, shadowInputRoots = frame.ShadowInput?.Roots.Count ?? -1, particles = frame.ParticleCount, particlesDrawn = ParticleSystemsDrawn, particleRows = ParticleRowsDrawn, distortionRows = DistortionRowsDrawn, spriteDistortionRows = SpriteDistortionRows, distortionApplied = DistortionApplied, effects = frame.Effects.Count, effectsDrawn = EffectMeshesDrawn, shieldsDrawn = ShieldDrawsDrawn, effectVertices = EffectVerticesDrawn, effectsHeld = store.EffectVertices.Count, particlePrograms = ParticleProgramSnapshot(), contrails = ContrailSnapshot(), programsMissing = TakeProgramsMissing(), birthsMissing = TakeBirthsMissing(), effectsMissing = frame.EffectsMissing.Count > 0 ? frame.EffectsMissing.ToArray() : null, packets = store.Packets, missingGeometries = store.MissingGeometries, missingMaterials = store.MissingMaterials, texturesFailed = store.TexturesFailed };
        }
    }
    // A pose record past the end of the frame's bone array grows it KEEPING the bones already written: a pooled frame last used for
    // a smaller packet (a rig picture) used to get a fresh zeroed array mid-parse, so every track posed before the growth lost its
    // bones and its arms collapsed to the world origin (11-26: all tiles but the last lost their weapons for one pose packet).
    private static void GrowBones(ObjectFrame frame, int needed)
    {
        var grown = new byte[Math.Max(needed, frame.Bones.Length * 2)];
        System.Buffer.BlockCopy(frame.Bones, 0, grown, 0, Math.Min(frame.Bones.Length, frame.BoneCount * 64));
        frame.Bones = grown;
    }
    // ---- rig pictures (host-posed tile arms; slice/native-view-objects.js composeRigPictures is the reference) ----
    // The per-view light selection: slice/native-dynamic-lights.js packSimpleLights + simpleLightHidden + lightPriority +
    // simpleLightBlock, with the same constants. The view shows a track in first person when it hides that track's body
    // (a tile's HideActors); the main view takes the page's first-person track (0 unknown, 1 none, track + 2).
    private readonly float[] viewLights = new float[164]; private readonly List<(float priority, float fade, int index)> lightRanked = new(); private readonly List<(float fade, int index)> lightUsed = new();
    private static readonly float[] LightNear = { 5, 20, 9, 8, 7, 6, 5, 4, 3, 2, 1, -5 }, LightFar = { 0, 10, 3, 2, 1, .5f, 0, -.5f, -1, -2, -3, -10 }, LightTransition = { 1, 3, 1.7f, 1, .6f, .3f };
    private void PackViewLights(ObjectFrame frame, ViewParams vp)
    {
        Array.Clear(viewLights, 0, 164); lightRanked.Clear(); lightUsed.Clear(); var c = frame.LightCandidates; int remaining = frame.LightBudget;
        float m11 = Math.Abs(vp.Projection.M11); double horizontal = m11 > 1e-6f ? 2 * Math.Atan(1 / m11) : 1.2217304706573486; float viewScale = (float)Math.Max(horizontal / 1.2217304706573486, .001);
        bool viewKnown = !vp.Main || frame.LightMainFirstPerson != 0; int mainTrack = frame.LightMainFirstPerson - 2;
        for (int i = 0; i < frame.LightCandidateCount; i++)
        {
            int o = i * 20; float radius = c[o + 3]; int flags = (int)c[o + 7], parent = (int)c[o + 8];
            if (!(c[o + 4] > 0.08f || c[o + 5] > 0.08f || c[o + 6] > 0.08f) || !(radius > 1e-4f)) continue;
            if ((flags & 12) != 0 && parent != -2 && viewKnown)
            {
                bool own = parent >= 0 && (vp.Main ? parent == mainTrack : vp.HideActors != null && vp.HideActors.Contains(parent));
                if (((flags & 4) != 0 && !own) || ((flags & 8) != 0 && own)) continue;
            }
            float dx = c[o] - vp.Eye.X, dy = c[o + 1] - vp.Eye.Y, dz = c[o + 2] - vp.Eye.Z, distance = (float)Math.Sqrt(dx * dx + dy * dy + dz * dz);
            int near = (int)c[o + 9], far = (int)c[o + 10], transition = (int)c[o + 11];
            float size = Math.Min(1f, Math.Max(0f, radius / (Math.Max(distance, .1f) * (2 * viewScale)))), t = (float)Math.Pow(size, transition >= 0 && transition < LightTransition.Length ? LightTransition[transition] : 1);
            float priority = (1 - t) * (far >= 0 && far < LightFar.Length ? LightFar[far] : 0) + t * (near >= 0 && near < LightNear.Length ? LightNear[near] : 5), fade = Math.Min(1f, Math.Max(0f, (priority - .3f) / .2f));
            if (!(fade > 0)) continue;
            if ((flags & 0x100) != 0) { lightUsed.Add((fade, i)); remaining--; }
            else { int at = lightRanked.Count; while (at > 0 && lightRanked[at - 1].priority < priority) at--; if (at < 16) lightRanked.Insert(at, (priority, fade, i)); if (lightRanked.Count > 16) lightRanked.RemoveAt(16); }
        }
        if (remaining > 0) { float threshold = lightRanked.Count > remaining ? lightRanked[Math.Min(remaining, lightRanked.Count - 1)].priority + .01f : 0; foreach (var r in lightRanked) if (!(threshold > r.priority)) lightUsed.Add((r.fade, r.index)); }
        // The light colour scale is the view's self-illumination factor = alternate exposure x script gain (halo3-exposure.js frameFactors;
        // dll 1802847A8). The page sends the MAIN view's factor; a tile has its own alternate exposure, so its factor is the main one
        // times the ratio of the two alternate exposures (the script gain is common). Before, tiles used the main view's factor (12-08).
        float mainAlternate = post.AlternateExposure, viewIntensity = !vp.Main && mainAlternate > 0 && !float.IsNaN(mainAlternate) ? ViewAlternate(vp) / mainAlternate : 1f; if (!(viewIntensity > 0) || float.IsInfinity(viewIntensity)) viewIntensity = 1f;
        int count = 0;
        foreach (var (fade, index) in lightUsed)
        {
            if (count >= 8) break; float scale = fade * fade * frame.LightScale * viewIntensity; if (!(scale > 0)) continue;
            int o = index * 20, w = 4 + count * 20; float d = c[o + 15], maximum = c[o + 16], fov = c[o + 17], smoothness = c[o + 18], spherical = c[o + 19], a2 = maximum * maximum, inverse = 1 / Math.Max(d, 1e-6f);
            viewLights[w] = c[o]; viewLights[w + 1] = c[o + 1]; viewLights[w + 2] = c[o + 2]; viewLights[w + 3] = d;
            viewLights[w + 4] = -c[o + 12]; viewLights[w + 5] = -c[o + 13]; viewLights[w + 6] = -c[o + 14]; viewLights[w + 7] = spherical;
            viewLights[w + 8] = c[o + 4] * scale * inverse; viewLights[w + 9] = c[o + 5] * scale * inverse; viewLights[w + 10] = c[o + 6] * scale * inverse; viewLights[w + 11] = smoothness;
            float coneScale = 0, coneOffset = 1; if (!(1e-4f > fov)) { float cos = (float)Math.Cos(fov * .5f); coneScale = (float)Math.Pow(1 - spherical, 1 / smoothness) / (1 - cos); coneOffset = -(coneScale * cos); }
            viewLights[w + 12] = (a2 + d) * d / a2; viewLights[w + 13] = coneScale; viewLights[w + 14] = -(d / a2); viewLights[w + 15] = coneOffset; viewLights[w + 16] = a2;
            count++;
        }
        viewLights[0] = BitConverter.ToSingle(BitConverter.GetBytes(count), 0);
    }
    private sealed class ComposeTrack { public int Track, Index, BoneOffset, RootOffset; public float CamoAlpha, CamoDistortion; public ObjectFrame Picture = null!; }
    // The frame's rows from the pictures in track order: a row's bone base is offset by the preceding tracks' bones, its camera
    // c > 0 by two per preceding track (the pose packet's cameras: the world, then a squished / unsquished pair per track), its
    // root id by the preceding pictures' root counts. A row placed by a rig (word 118; word 119 = 0) takes model = rootWorld x
    // model, the normal columns of that and bindInverse = bindInverse x rootWorld^-1 from the rig's record this tick (its parent
    // world x compose(root TRS)); a fixed placement (word 119 = 1: the bones carry the world) needs the record only; a placed row
    // whose rig has no record is left out. The bones were evaluated into the frame at the offset bases by the record parse.
    private void ComposeRigPictures(ObjectFrame frame, List<ComposeTrack> tracks, Dictionary<(int track, int rig), float[]> rootWorlds)
    {
        int rows = 0; foreach (var c in tracks) rows += c.Picture.DrawCount;
        int needed = rows * ObjectDrawBytes; if (frame.Draws.Length < needed) frame.Draws = new byte[Math.Max(needed, frame.Draws.Length * 2)];
        var model = new float[16]; var patched = new float[16]; var inverse = new float[16]; var bind = new float[16]; var normal = new float[12]; int n = 0;
        foreach (var c in tracks)
        {
            var src = c.Picture.Draws;
            for (int i = 0; i < c.Picture.DrawCount; i++)
            {
                int sat = i * ObjectDrawBytes, dat = n * ObjectDrawBytes;
                int placement = BitConverter.ToInt32(src, sat + 118 * 4), fixedPlacement = BitConverter.ToInt32(src, sat + 119 * 4); float[]? rootWorld = null;
                if (placement >= 0 && !rootWorlds.TryGetValue((c.Track, placement), out rootWorld)) continue;
                System.Buffer.BlockCopy(src, sat, frame.Draws, dat, ObjectDrawBytes);
                int flags = BitConverter.ToInt32(src, sat + 24); bool skinned = (flags & 1) != 0;
                if (rootWorld != null && fixedPlacement == 0)
                {
                    System.Buffer.BlockCopy(src, sat + 8 * 4, model, 0, 64); MulColumnMajor(rootWorld, model, 0, patched); System.Buffer.BlockCopy(patched, 0, frame.Draws, dat + 8 * 4, 64);
                    NormalColumns(patched, normal); System.Buffer.BlockCopy(normal, 0, frame.Draws, dat + 24 * 4, 48);
                    if (skinned) { Invert4(rootWorld, inverse); System.Buffer.BlockCopy(src, sat + 52 * 4, model, 0, 64); MulColumnMajor(model, inverse, 0, bind); System.Buffer.BlockCopy(bind, 0, frame.Draws, dat + 52 * 4, 64); }
                }
                if (skinned) System.Buffer.BlockCopy(BitConverter.GetBytes(BitConverter.ToInt32(src, sat + 16) + c.BoneOffset), 0, frame.Draws, dat + 16, 4);
                int camera = BitConverter.ToInt32(src, sat + 28); if (camera > 0) System.Buffer.BlockCopy(BitConverter.GetBytes(camera + 2 * c.Index), 0, frame.Draws, dat + 28, 4);
                int rootId = BitConverter.ToInt32(src, sat + 116 * 4); if (rootId >= 0) System.Buffer.BlockCopy(BitConverter.GetBytes(rootId + c.RootOffset), 0, frame.Draws, dat + 116 * 4, 4);
                // The row belongs to the track that poses it (a picture borrowed from the player's last life carries that life's track).
                System.Buffer.BlockCopy(BitConverter.GetBytes(c.Track), 0, frame.Draws, dat + 117 * 4, 4);
                // Active camouflage of the posing player this tick, on the skinned rows that are not shield shells (DRAW_FLAG.camouflaged,
                // alpha in word 111, distortion in word 115); the picture's own state at capture time does not count.
                if (skinned && (flags & DrawFlagShield) == 0)
                {
                    bool camo = c.CamoAlpha > 0; int newFlags = camo ? flags | DrawFlagCamouflaged : flags & ~DrawFlagCamouflaged;
                    if (newFlags != flags) System.Buffer.BlockCopy(BitConverter.GetBytes(newFlags), 0, frame.Draws, dat + 24, 4);
                    if (camo) { System.Buffer.BlockCopy(BitConverter.GetBytes(c.CamoAlpha), 0, frame.Draws, dat + 111 * 4, 4); System.Buffer.BlockCopy(BitConverter.GetBytes(c.CamoDistortion), 0, frame.Draws, dat + 115 * 4, 4); }
                }
                n++;
            }
        }
        frame.DrawCount = n; frame.DrawsSet = true; frame.BonesSet = true; frame.CamerasSet = true;
    }
    // Diagnostics (DrawDump): the largest distance between a row's bone translations (the skinning matrices' last column) and its first
    // bone's: a posed body stays within a couple of metres; an exploded rig (a stale rig record, a record for another hierarchy) runs to tens.
    // Diagnostics (DrawDump): the lengths of the model matrix's three columns (the draw's scale per axis).
    private static float[] ModelScale(byte[] d, int at) { var o = new float[3]; for (int c = 0; c < 3; c++) { float x = BitConverter.ToSingle(d, at + c * 16), y = BitConverter.ToSingle(d, at + c * 16 + 4), z = BitConverter.ToSingle(d, at + c * 16 + 8); o[c] = (float)Math.Sqrt(x * x + y * y + z * z); } return o; }
    private static float BoneSpread(byte[] bones, int baseIndex, int count)
    {
        if (count <= 0 || baseIndex < 0 || (baseIndex + count) * 64 > bones.Length) return -1;
        float x0 = BitConverter.ToSingle(bones, baseIndex * 64 + 48), y0 = BitConverter.ToSingle(bones, baseIndex * 64 + 52), z0 = BitConverter.ToSingle(bones, baseIndex * 64 + 56), worst = 0;
        for (int b = 1; b < count; b++) { int o = (baseIndex + b) * 64; float dx = BitConverter.ToSingle(bones, o + 48) - x0, dy = BitConverter.ToSingle(bones, o + 52) - y0, dz = BitConverter.ToSingle(bones, o + 56) - z0; float dd = dx * dx + dy * dy + dz * dz; if (dd > worst) worst = dd; }
        return (float)Math.Sqrt(worst);
    }
    // The normal matrix columns (slice/native-view-objects.js normalColumns): the inverse-transpose of the model's upper 3x3 as three
    // float4 columns (12 floats, w = 0); the identity for a singular matrix.
    private static void NormalColumns(float[] m, float[] o)
    {
        float a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
        float A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
        Array.Clear(o, 0, 12);
        if (det == 0) { o[0] = o[5] = o[10] = 1; return; }
        float r = 1 / det;
        o[0] = A * r; o[1] = (c * h - b * i) * r; o[2] = (b * f - c * e) * r;
        o[4] = B * r; o[5] = (a * i - c * g) * r; o[6] = (c * d - a * f) * r;
        o[8] = C * r; o[9] = (b * g - a * h) * r; o[10] = (a * e - b * d) * r;
    }
    // three's Matrix4.invert for a column-major array (slice/native-view-objects.js invert4); the identity for a singular matrix.
    private static void Invert4(float[] m, float[] o)
    {
        float n11 = m[0], n21 = m[1], n31 = m[2], n41 = m[3], n12 = m[4], n22 = m[5], n32 = m[6], n42 = m[7], n13 = m[8], n23 = m[9], n33 = m[10], n43 = m[11], n14 = m[12], n24 = m[13], n34 = m[14], n44 = m[15];
        float t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
        float t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
        float t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
        float t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
        float det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
        if (det == 0) { Array.Clear(o, 0, 16); o[0] = o[5] = o[10] = o[15] = 1; return; }
        float d = 1 / det;
        o[0] = t11 * d; o[1] = (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * d; o[2] = (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * d; o[3] = (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * d;
        o[4] = t12 * d; o[5] = (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * d; o[6] = (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * d; o[7] = (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * d;
        o[8] = t13 * d; o[9] = (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * d; o[10] = (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * d; o[11] = (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * d;
        o[12] = t14 * d; o[13] = (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * d; o[14] = (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * d; o[15] = (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * d;
    }
    // ---- host-owned object lighting (sections 9-12; layouts in slice/native-view-objects.js) ----
    private static void ReadStrings(ObjectStore store, byte[] data, int count)
    {
        int at = 0;
        for (int i = 0; i < count && at + 8 <= data.Length; i++)
        {
            int id = BitConverter.ToInt32(data, at), length = BitConverter.ToInt32(data, at + 4); if (length < 0 || at + 8 + length > data.Length) throw new IOException("String record out of range");
            store.Strings[id] = System.Text.Encoding.UTF8.GetString(data, at + 8, length); at += 8 + ((length + 3) & ~3);
        }
    }
    private void ReadBlobs(ObjectStore store, byte[] data, int count)
    {
        int at = 0;
        for (int i = 0; i < count && at + 16 <= data.Length; i++)
        {
            int id = BitConverter.ToInt32(data, at), kind = BitConverter.ToInt32(data, at + 4), length = BitConverter.ToInt32(data, at + 8); if (length < 0 || at + 16 + length > data.Length) throw new IOException("Blob record out of range");
            var bytes = new byte[length]; System.Buffer.BlockCopy(data, at + 16, bytes, 0, length); at += 16 + ((length + 15) & ~15);
            if (kind == 1 && length == 12 * 1024) lightingTables.Periodic = bytes; else if (kind == 2 && length == 8 * 1024) lightingTables.Transition = bytes; else store.Curves[id] = bytes;
        }
    }
    private static void ReadMaterialLighting(ObjectStore store, byte[] data, int count)
    {
        int at = 0;
        float F(int o) => BitConverter.ToSingle(data, o); int I(int o) => BitConverter.ToInt32(data, o);
        for (int i = 0; i < count && at + 32 <= data.Length; i++)
        {
            var m = new MaterialLighting { MaterialId = I(at), StaticIllumIntensity = F(at + 8), MaterialColor = new[] { F(at + 16), F(at + 20), F(at + 24) } };
            int flags = I(at + 4), curve = I(at + 12), animCount = I(at + 28); at += 32;
            m.ChangeColors = (flags & 1) != 0; m.Emission = (flags & 2) != 0; m.DynamicEnvironment = (flags & 4) != 0; m.PerPixelEnvironment = (flags & 8) != 0;
            if (curve != 0 && store.Curves.TryGetValue(curve, out var curveBytes)) m.EmissionCurve = curveBytes;
            for (int a = 0; a < animCount; a++)
            {
                if (at + 48 > data.Length) throw new IOException("Material lighting record out of range");
                var anim = new AnimationTarget { Name = store.Strings.TryGetValue(I(at), out var name) ? name : "", Word = I(at + 4), Count = I(at + 8), Component = I(at + 12), FlipY = I(at + 16) != 0, Source = new double[] { F(at + 32), F(at + 36), F(at + 40), F(at + 44) } };
                int fnCount = I(at + 20); at += 48;
                for (int f = 0; f < fnCount; f++)
                {
                    if (at + 32 > data.Length) throw new IOException("Material lighting function out of range");
                    anim.Functions.Add(new MaterialAnimationFunction { Type = I(at), Period = F(at + 4), Input = store.Strings.TryGetValue(I(at + 8), out var input) ? input : "", Range = store.Strings.TryGetValue(I(at + 12), out var range) ? range : "", Data = store.Curves.TryGetValue(I(at + 16), out var fnData) ? fnData : Array.Empty<byte>() });
                    at += 32;
                }
                m.Animations.Add(anim);
            }
            at = (at + 15) & ~15;
            store.MaterialLighting[m.MaterialId] = m;
        }
    }
    private static void ReadRoots(ObjectStore store, ObjectFrame frame, byte[] data, int count)
    {
        if (data.Length < 96) throw new IOException("Roots header short");
        int I(int o) => BitConverter.ToInt32(data, o); double D(int o) => BitConverter.ToDouble(data, o); float F(int o) => BitConverter.ToSingle(data, o);
        int flags = I(4);
        frame.View = new ViewInput { Ortho = (flags & 1) != 0, EldoLike = (flags & 2) != 0, SeekEpoch = (flags & 4) != 0 ? I(8) : (int?)null, ZoneSetIndex = I(12), Height = I(16), Exposure = F(20), Clock = D(32), Eye = new[] { D(40), D(48), D(56) }, TanFactor = D(64), Projection5 = D(72) };
        store.EldoLike = frame.View.EldoLike; store.RootsSeen = true;
        int at = 96;
        for (int i = 0; i < count; i++)
        {
            if (at + 288 > data.Length) throw new IOException("Root record out of range");
            var root = new RootInput { Index = I(at), Kind = I(at + 16), FunctionTagId = I(at + 24) }; int rank = I(at + 4), rootFlags = I(at + 20), importCount = I(at + 28);
            var subject = root.Subject; subject.Id = store.Strings.TryGetValue(I(at + 8), out var sid) ? sid : "root:" + root.Index; subject.Tag = store.Strings.TryGetValue(I(at + 12), out var tag) ? tag : "";
            root.Vehicle = (rootFlags & 1) != 0; root.HasVitality = (rootFlags & 4) != 0;
            int d = at + 32; for (int k = 0; k < 3; k++) { subject.Position[k] = D(d + k * 8); subject.Up[k] = D(d + 24 + k * 8); } for (int k = 0; k < 9; k++) subject.Basis[k] = D(d + 48 + k * 8); subject.Scale = D(d + 120);
            if ((rootFlags & 2) != 0) subject.Motion = new[] { D(d + 128), D(d + 136), D(d + 144) }; root.Vitality = D(d + 152);
            int c = at + 192;
            if ((rootFlags & 8) != 0) { root.ChangeColors = new float[]?[4]; for (int k = 0; k < 4; k++) root.ChangeColors[k] = F(c + k * 16 + 12) != 0 ? new[] { F(c + k * 16), F(c + k * 16 + 4), F(c + k * 16 + 8) } : null; }
            int id = at + 256;
            if ((rootFlags & 16) != 0) { int modelFlags = I(id + 16); root.Identity = new SceneryIdentity { UniqueId = unchecked((uint)I(id)), ObjectType = I(id + 4), Source = I(id + 8), OriginBsp = I(id + 12), HasModelFlags = modelFlags != int.MinValue, ModelFlags = modelFlags, LightAirprobe = I(id + 20), Tag = store.Strings.TryGetValue(I(id + 24), out var itag) ? itag : "" }; }
            at += 288;
            for (int k = 0; k < importCount; k++) { if (at + 16 > data.Length) throw new IOException("Root import out of range"); root.Imports.Add(new KeyValuePair<string, double>(store.Strings.TryGetValue(I(at), out var iname) ? iname : "", D(at + 8))); at += 16; }
            // Roots are listed by id; the registry rank orders the visit (VisitRoot in that order, as the JS walk visited them).
            root.Rank = rank;
            while (frame.Roots.Count <= root.Index) frame.Roots.Add(null!); frame.Roots[root.Index] = root;
        }
    }
    private void EnsureLightingLoaded(bool eldoLike)
    {
        // Started with the scene, so that the load (1-2 s of reading) is over before playback begins.
        lock (gate)
        {
        var s = scene; if (s == null || lightingLoad != null || loadingDirectory != s.Directory) return;
        string directory = s.Directory; lightingDirectory = directory; LightingState = "loading"; lightingError = null;
        lightingLoad = Task.Run(() =>
        {
            try
            {
                var started = System.Diagnostics.Stopwatch.StartNew();
                var resources = SceneLightingResources.Load(directory, eldoLike, lightingTables);
                lock (gate) { if (lightingDirectory == directory) { lightingResources = resources; lighting = new HostObjectLighting(resources); LightingState = "ready"; lightingLoadMs = started.Elapsed.TotalMilliseconds; } }
            }
            catch (Exception e) { lock (gate) { LightingState = "error"; lightingError = e.Message; } }
            Invalidate();
        });
        }
    }
    // The per-tick pass: the roots in registry order, then every draw with a root takes its probe (DRAW_FLAG 32, the packet SH, the
    // dominant light) and its (material, root) record override. Without a ready host the draws stay as the browser wrote them.
    private void ApplyLighting(ObjectStore store, ObjectFrame frame)
    {
        if (frame.DrawMaterial.Length < frame.DrawCount) frame.DrawMaterial = new float[]?[Math.Max(frame.DrawCount, frame.DrawMaterial.Length * 2)];
        Array.Clear(frame.DrawMaterial, 0, frame.DrawMaterial.Length); frame.LitDraws = 0; frame.OverriddenDraws = 0;
        if (frame.View == null || !sceneClaimed) return;
        if (lighting == null) { EnsureLightingLoaded(store.EldoLike); return; }
        if (lightingResources != null) lightingResources.Query.EldoLike = store.EldoLike;
        var started = System.Diagnostics.Stopwatch.StartNew(); var L = lighting;
        try
        {
            LightingHistory? historyPost; lock (gate) { historyPost = lightingHistoryPending; lightingHistoryPending = null; }
            if (historyPost != null) L.SetHistory(historyPost);
            L.BeginTick(frame.View);
            var ordered = new List<RootInput>(); foreach (var r in frame.Roots) if (r != null) ordered.Add(r);
            ordered.Sort((a, b) => a.Rank != b.Rank ? a.Rank.CompareTo(b.Rank) : a.Index.CompareTo(b.Index));
            // VisitRoot indexes roots by their list position: visit in rank order but keep the id as the index the draws name.
            foreach (var r in ordered) L.VisitRoot(r);
            var d = frame.Draws;
            for (int i = 0; i < frame.DrawCount; i++)
            {
                int at = i * ObjectDrawBytes, rootId = BitConverter.ToInt32(d, at + 116 * 4); if (rootId < 0 || rootId >= frame.Roots.Count || frame.Roots[rootId] == null) continue;
                int visitIndex = ordered.IndexOf(frame.Roots[rootId]); if (visitIndex < 0) continue;
                if (L.DrawLighting(visitIndex, out var packet, out var direction, out var intensity))
                {
                    System.Buffer.BlockCopy(packet!, 0, d, at + 68 * 4, 160); System.Buffer.BlockCopy(direction!, 0, d, at + 108 * 4, 12); System.Buffer.BlockCopy(intensity!, 0, d, at + 112 * 4, 12);
                    int flags = BitConverter.ToInt32(d, at + 24) | HostObjectLighting.DrawFlagProbe; System.Buffer.BlockCopy(BitConverter.GetBytes(flags), 0, d, at + 24, 4); frame.LitDraws++;
                }
                int materialId = BitConverter.ToInt32(d, at + 4);
                if (store.MaterialLighting.TryGetValue(materialId, out var facts) && store.Materials.TryGetValue(materialId, out var record)) { frame.DrawMaterial[i] = frame.Override(((long)materialId << 32) | (uint)visitIndex, L.MaterialOverride(visitIndex, record, facts)); frame.OverriddenDraws++; }
            }
            L.EndTick();
            if (frame.ShadowInput != null) BuildShadowJobs(frame, L, ordered);
        }
        catch (Exception e) { lightingError = e.Message; }
        lightingTickMs = started.Elapsed.TotalMilliseconds; L.LastTickMs = lightingTickMs;
    }
    // Host-owned projected shadows: the 2a05f4 selection over the page's per-root facts and the lighting cache (NativeShadows.Build),
    // then each job's caster draws = this tick's rows under the job's subject (camera 0, no blended parts: no shadow_generate entry).
    private float shadowThreshold = 1; private object? shadowStatus;
    private void BuildShadowJobs(ObjectFrame frame, HostObjectLighting L, List<RootInput> ordered)
    {
        var input = frame.ShadowInput!; var view = frame.View!; var dropped = new List<string>();
        bool State(int rootIndex, out string subjectId, out float[]? dir, out float? scalar, out double[]? position, out double radius, out int type)
        {
            subjectId = ""; dir = null; scalar = null; position = null; radius = 0; type = 0;
            if (rootIndex < 0 || rootIndex >= frame.Roots.Count || frame.Roots[rootIndex] == null) return false;
            int visit = ordered.IndexOf(frame.Roots[rootIndex]); if (visit < 0) return false;
            subjectId = frame.Roots[rootIndex].Subject.Id;
            return L.ShadowRootState(visit, out dir, out scalar, out position, out radius, out type);
        }
        var jobs = NativeShadows.Build(input, State, view.Eye, view.Height, view.TanFactor, ref shadowThreshold, out int count, out int controlled, out int defaulted, dropped);
        var bySubject = new Dictionary<string, ShadowJob>(); foreach (var j in jobs) bySubject[j.SubjectId] = j;
        var d = frame.Draws;
        for (int i = 0; i < frame.DrawCount; i++)
        {
            int at = i * ObjectDrawBytes, rootId = BitConverter.ToInt32(d, at + 116 * 4), flags = BitConverter.ToInt32(d, at + 24), camera = BitConverter.ToInt32(d, at + 28);
            if (rootId < 0 || rootId >= frame.Roots.Count || frame.Roots[rootId] == null || camera != 0 || (flags & 16) != 0) continue;
            if (bySubject.TryGetValue(frame.Roots[rootId].Subject.Id, out var job)) job.Draws.Add(i);
        }
        frame.ShadowJobs.Clear(); foreach (var j in jobs) if (j.Draws.Count > 0) frame.ShadowJobs.Add(j);
        shadowStatus = new { jobs = frame.ShadowJobs.Count, built = jobs.Count, count, controlled, defaulted, threshold = shadowThreshold, roots = input.Roots.Count, budget = input.Budget, sizeScale = input.SizeScale, fp = input.FpDraw, dropped = dropped.Take(8).ToArray(), sizes = frame.ShadowJobs.Take(6).Select(j => new { j.SubjectId, j.TargetSize, j.Filter, j.Alpha, draws = j.Draws.Count }).ToArray() };
    }
    // Diagnostics (renderer-draws): the current draw records by index (root id, flags, material, camera, SH0) and the roots table.
    // storeKey: null = the presentation' s objects; "fp" = the shared first-person store (player: that player' s pinned frame, else the latest).
    public object DrawDump(int max, string? storeKey = null, string? player = null)
    {
        lock (gate)
        {
            var store = storeKey == null ? objects : fpStores.TryGetValue(storeKey, out var fs) ? fs : objects; var frame = player != null && fpFrames.TryGetValue(player, out var pf) ? pf : store.Current; var d = frame.Draws; var draws = new List<object>();
            float[] Words(float[]? rec, int from, int count) { var w = new float[count]; if (rec != null) Array.Copy(rec, from, w, 0, count); return w; }
            for (int i = 0; i < frame.DrawCount; i++)
            {
                int at = i * ObjectDrawBytes; int camera = BitConverter.ToInt32(d, at + 28), materialId = BitConverter.ToInt32(d, at + 4); if (camera == 0 && draws.Count >= max) continue;
                var over = i < frame.DrawMaterial.Length ? frame.DrawMaterial[i] : null; store.Materials.TryGetValue(materialId, out var baseRecord);
                draws.Add(new { i, geometry = BitConverter.ToInt32(d, at), material = materialId, flags = BitConverter.ToInt32(d, at + 24), camera, root = BitConverter.ToInt32(d, at + 116 * 4), boneBase = BitConverter.ToInt32(d, at + 16), boneCount = BitConverter.ToInt32(d, at + 20), firstIndex = BitConverter.ToInt32(d, at + 8), indexCount = BitConverter.ToInt32(d, at + 12), geometryIndexCount = store.Geometries.TryGetValue(BitConverter.ToInt32(d, at), out var gg) ? gg.IndexCount : -1, geometryVertexCount = gg?.VertexCount ?? -1, pos0 = gg?.DebugPos, index0 = gg?.DebugIndex, bind = new[] { BitConverter.ToSingle(d, at + (36 + 12) * 4), BitConverter.ToSingle(d, at + (36 + 13) * 4), BitConverter.ToSingle(d, at + (36 + 14) * 4) }, bindInv = new[] { BitConverter.ToSingle(d, at + (52 + 12) * 4), BitConverter.ToSingle(d, at + (52 + 13) * 4), BitConverter.ToSingle(d, at + (52 + 14) * 4) }, map = (over ?? baseRecord) is float[] mm ? (int)mm[1] : 0, mapLoaded = (over ?? baseRecord) is float[] ml && store.Textures.ContainsKey((int)ml[1]), diffuse = Words(over ?? baseRecord, 48, 4), opacity = (over ?? baseRecord) is float[] mo ? mo[60] : 1f, matrec = (over ?? baseRecord) is float[] mr ? new[] { mr[5], mr[52], mr[56], mr[61], mr[62], mr[63], mr[160], mr[163] } : null, model = new[] { BitConverter.ToSingle(d, at + (8 + 12) * 4), BitConverter.ToSingle(d, at + (8 + 13) * 4), BitConverter.ToSingle(d, at + (8 + 14) * 4) }, boneSpread = BoneSpread(frame.Bones, BitConverter.ToInt32(d, at + 16), BitConverter.ToInt32(d, at + 20)), modelScale = ModelScale(d, at + 8 * 4), bone0 = BitConverter.ToInt32(d, at + 16) * 64 + 64 <= frame.Bones.Length ? new[] { BitConverter.ToSingle(frame.Bones, BitConverter.ToInt32(d, at + 16) * 64 + 48), BitConverter.ToSingle(frame.Bones, BitConverter.ToInt32(d, at + 16) * 64 + 52), BitConverter.ToSingle(frame.Bones, BitConverter.ToInt32(d, at + 16) * 64 + 56) } : null, bone0m = camera >= 1 && BitConverter.ToInt32(d, at + 16) * 64 + 64 <= frame.Bones.Length ? Enumerable.Range(0, 16).Select(k => BitConverter.ToSingle(frame.Bones, BitConverter.ToInt32(d, at + 16) * 64 + k * 4)).ToArray() : null, sh = Words(null, 0, 0), sh0 = new[] { BitConverter.ToSingle(d, at + 68 * 4), BitConverter.ToSingle(d, at + 69 * 4), BitConverter.ToSingle(d, at + 70 * 4), BitConverter.ToSingle(d, at + 72 * 4) }, light = new[] { BitConverter.ToSingle(d, at + 108 * 4), BitConverter.ToSingle(d, at + 109 * 4), BitConverter.ToSingle(d, at + 110 * 4), BitConverter.ToSingle(d, at + 112 * 4), BitConverter.ToSingle(d, at + 113 * 4), BitConverter.ToSingle(d, at + 114 * 4) }, overridden = over != null, baseFlags = baseRecord == null ? -1 : (int)baseRecord[5], baseFlags2 = baseRecord == null ? -1 : (int)baseRecord[163], baseModel = baseRecord == null ? -1 : (int)baseRecord[61], baseEnv = Words(baseRecord, 108, 8), baseIllum = Words(baseRecord, 117, 7), overFlags2 = over == null ? -1 : (int)over[163], overEnv = Words(over, 108, 8), overIllum = Words(over, 117, 7), overColors = Words(over, 28, 16) });
            }
            var roots = new List<object>(); foreach (var r in frame.Roots) if (r != null) { var e = lighting?.Entry(r.Subject.Id); roots.Add(new { r.Index, r.Rank, r.Subject.Id, r.Subject.Tag, r.Kind, position = r.Subject.Position, up = r.Subject.Up, basis = r.Subject.Basis, scale = r.Subject.Scale, error = e?.Error, probe = e?.Probe != null, packet = e?.Packet != null, route = e?.Probe?.Route, shadowCurrent = e?.State?.ShadowCurrent, shadowTarget = e?.State?.ShadowTarget, shadowCurrentValid = e?.State?.CurrentValid, seekEpoch = e?.SeekEpoch, reset = e?.Reset }); }
            var cameras = new List<object>(); for (int c = 0; c < frame.CameraCount; c++) { var cm = frame.Cameras[c]; cameras.Add(new { index = c, view = new[] { cm[12], cm[13], cm[14] }, viewFull = cm.Take(16).ToArray(), proj = new[] { cm[16], cm[21], cm[26], cm[30] }, projFull = cm.Skip(16).Take(16).ToArray() }); }
            return new { draws, roots, drawCount = frame.DrawCount, boneCount = frame.BoneCount, cameras, players = fpFrames.Keys.ToArray(), view = frame.View == null ? null : new { frame.View.Clock, frame.View.Height, frame.View.Exposure, frame.View.TanFactor, eye = frame.View.Eye } };
        }
    }
    private object LightingSnapshot() => new { state = LightingState, error = lightingError, loadMs = lightingLoadMs, tickMs = lightingTickMs, history = lighting == null ? null : new { subject = lighting.HistorySubject, epoch = lighting.HistoryEpoch, ticks = lighting.HistoryTicks, fullTicks = lighting.HistoryFullTicks, replays = lighting.HistoryReplays, log = lighting.HistoryLog.ToArray(), ms = lighting.HistoryMs }, tables = new { periodic = lightingTables.Periodic != null, transition = lightingTables.Transition != null }, driver = lighting?.Snapshot(), litDraws = objects.Current.LitDraws, overriddenDraws = objects.Current.OverriddenDraws, roots = objects.Current.Roots.Count };
    private static int Pad16(int n) => (n + 15) & ~15;
    // three's Matrix4.compose: position xyz, quaternion xyzw, scale xyz (10 floats at offset) into a column-major 16-float matrix.
    private static void ComposeTrs(float[] t, int k, float[] m)
    {
        float x = t[k + 3], y = t[k + 4], z = t[k + 5], w = t[k + 6], sx = t[k + 7], sy = t[k + 8], sz = t[k + 9];
        float x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
        m[0] = (1 - (yy + zz)) * sx; m[1] = (xy + wz) * sx; m[2] = (xz - wy) * sx; m[3] = 0;
        m[4] = (xy - wz) * sy; m[5] = (1 - (xx + zz)) * sy; m[6] = (yz + wx) * sy; m[7] = 0;
        m[8] = (xz + wy) * sz; m[9] = (yz - wx) * sz; m[10] = (1 - (xx + yy)) * sz; m[11] = 0;
        m[12] = t[k]; m[13] = t[k + 1]; m[14] = t[k + 2]; m[15] = 1;
    }
    // c = a x b for column-major 4x4 matrices (three's layout: element [col * 4 + row]); b is read at bOffset.
    private static void MulColumnMajor(float[] a, float[] b, int bOffset, float[] c)
    {
        for (int col = 0; col < 4; col++) for (int row = 0; row < 4; row++) { float s = 0; for (int k = 0; k < 4; k++) s += a[k * 4 + row] * b[bOffset + col * 4 + k]; c[col * 4 + row] = s; }
    }
    // Frame thread, at the intake (state lock held): the re-posed geometries of every frame published so far replace the stored ones;
    // a replaced geometry is retired (its static streams live on in the new one) and disposed at the next intake.
    private void ApplyGeometryUpdates(ObjectStore store)
    {
        lock (store.PendingGeometryUpdates)
        {
            var list = store.PendingGeometryUpdates; int n = 0;
            for (; n < list.Count && list[n].epoch <= store.PublishedEpoch; n++)
            {
                var id = list[n].id; var g = list[n].geometry;
                if (store.Geometries.TryGetValue(id, out var old) && !ReferenceEquals(old, g)) { old.StaticHandedOn = true; lock (store.Retired) store.Retired.Add(old); }
                store.Geometries[id] = g;
            }
            if (n > 0) list.RemoveRange(0, n);
        }
    }
    private void ReadGeometries(Device dev, IntPtr buffer, int offset, int bytes, int count, ObjectStore store)
    {
        int end = offset + bytes, at = offset;
        for (int i = 0; i < count; i++)
        {
            if (at + 32 > end) throw new IOException("Geometry record header out of range");
            int id = Marshal.ReadInt32(buffer, at), vertexCount = Marshal.ReadInt32(buffer, at + 4), indexCount = Marshal.ReadInt32(buffer, at + 8), recordBytes = Marshal.ReadInt32(buffer, at + 16);
            // Flag 16 (native-view-objects.js GEOMETRY_FLAG.update): a geometry the page re-posed on the CPU (vehicle wheels, steering,
            // suspension, turrets, seat clips); the record carries the position, normal and PRT streams, the rest stays the host's.
            bool update = (Marshal.ReadInt32(buffer, at + 12) & 16) != 0;
            int expected = update ? 32 + Pad16(vertexCount * 12) * 2 + Pad16(vertexCount * 16) * 3 : 32 + Pad16(vertexCount * 12) * 2 + Pad16(vertexCount * 8) * 2 + Pad16(vertexCount * 16) + Pad16(vertexCount * 12) * 2 + Pad16(vertexCount * 16) * 3 + Pad16(indexCount * 4);
            if (vertexCount <= 0 || indexCount <= 0 || recordBytes != expected || at + recordBytes > end) throw new IOException("Geometry record " + id + " malformed");
            ObjectGeometry? prior = null;
            if (update && (!store.Geometries.TryGetValue(id, out prior) || prior.VertexCount != vertexCount || prior.IndexCount != indexCount || prior.Index == null)) { store.GeometryUpdateMisses++; at += recordBytes; continue; }
            var g = new ObjectGeometry { VertexCount = vertexCount, IndexCount = indexCount }; int p = at + 32;
            Buffer ReadStream<T>(int length, int bytesPer, BindFlags flags) where T : struct
            {
                // Created IMMUTABLE straight from the shared buffer (D3D copies the initial data at creation): no managed copy of the
                // stream on the UI thread (large-object-heap garbage per geometry and per re-posed update record), same bytes on the GPU.
                // Geometry streams are never written after creation (an update record makes new streams and retires the old geometry).
                var stream = new Buffer(dev, buffer + p, new BufferDescription(length * bytesPer, ResourceUsage.Immutable, flags, CpuAccessFlags.None, ResourceOptionFlags.None, 0));
                p += Pad16(length * bytesPer); return stream;
            }
            { var dbg = new float[6]; Marshal.Copy(buffer + p, dbg, 0, 6); g.DebugPos = dbg; }
            if (update && prior != null)
            {
                g.Position = ReadStream<float>(vertexCount * 3, 4, BindFlags.VertexBuffer); g.Normal = ReadStream<float>(vertexCount * 3, 4, BindFlags.VertexBuffer);
                g.PrtA = ReadStream<float>(vertexCount * 4, 4, BindFlags.VertexBuffer); g.PrtB = ReadStream<float>(vertexCount * 4, 4, BindFlags.VertexBuffer); g.PrtC = ReadStream<float>(vertexCount * 4, 4, BindFlags.VertexBuffer);
                g.Uv = prior.Uv; g.SkinIndex = prior.SkinIndex; g.SkinWeight = prior.SkinWeight; g.Tangent = prior.Tangent; g.Binormal = prior.Binormal; g.Index = prior.Index; g.DebugIndex = prior.DebugIndex;
                if (ReferenceEquals(store, objects)) { lock (store.PendingGeometryUpdates) store.PendingGeometryUpdates.Add((store.ParseEpoch, id, g)); store.GeometryUpdates++; at += recordBytes; continue; }
                prior.StaticHandedOn = true; lock (store.Retired) store.Retired.Add(prior);
                store.Geometries[id] = g; store.GeometryUpdates++; at += recordBytes; continue;
            }
            g.Position = ReadStream<float>(vertexCount * 3, 4, BindFlags.VertexBuffer); g.Normal = ReadStream<float>(vertexCount * 3, 4, BindFlags.VertexBuffer); g.Uv = ReadStream<float>(vertexCount * 2, 4, BindFlags.VertexBuffer);
            g.SkinIndex = ReadStream<short>(vertexCount * 4, 2, BindFlags.VertexBuffer); g.SkinWeight = ReadStream<float>(vertexCount * 4, 4, BindFlags.VertexBuffer);
            g.Tangent = ReadStream<float>(vertexCount * 3, 4, BindFlags.VertexBuffer); g.Binormal = ReadStream<float>(vertexCount * 3, 4, BindFlags.VertexBuffer);
            g.PrtA = ReadStream<float>(vertexCount * 4, 4, BindFlags.VertexBuffer); g.PrtB = ReadStream<float>(vertexCount * 4, 4, BindFlags.VertexBuffer); g.PrtC = ReadStream<float>(vertexCount * 4, 4, BindFlags.VertexBuffer);
            { var dbi = new int[3]; Marshal.Copy(buffer + p, dbi, 0, 3); g.DebugIndex = dbi; }
            g.Index = ReadStream<int>(indexCount, 4, BindFlags.IndexBuffer);
            if (store.Geometries.TryGetValue(id, out var old)) lock (store.Retired) store.Retired.Add(old);
            store.Geometries[id] = g; store.GeometryBytes += recordBytes - 32; at += recordBytes;
        }
    }
    // A texture the packet named (id -> page-relative file, resolved by the host): loaded off the UI thread like the map's.
    // A named store that no longer exists (tiles released while a load was in flight) takes nothing: its texture ids are that
    // store's own counter, so writing them into the main store replaced an unrelated main-view texture (12-08).
    public void ObjectTexturePending(int id, string? storeKey = null) { lock (gate) { var target = StoreFor(storeKey); if (target != null && !target.Textures.ContainsKey(id)) target.TexturesPending[id] = System.Diagnostics.Stopwatch.GetTimestamp(); } }
    private ObjectStore? StoreFor(string? storeKey) => storeKey == null ? objects : fpStores.TryGetValue(storeKey, out var s) ? s : null;
    public void LoadObjectTexture(int id, string? file, bool srgb, string relative, string? storeKey = null)
    {
        try
        {
            var dev = device ?? throw new InvalidOperationException("Native view is not attached");
            var resources = new List<IDisposable>();
            var view = file != null ? LoadTexture(dev, file, resources, srgb) : null;
            lock (gate)
            {
                var target = StoreFor(storeKey); if (target == null) { foreach (var r in resources) r.Dispose(); return; }
                target.TexturesPending.Remove(id); if (view == null) { target.TexturesFailed++; if (target.TextureErrors.Count < 12) target.TextureErrors.Add(relative + ": missing"); foreach (var r in resources) r.Dispose(); return; }
                target.Textures[id] = view; target.TextureResources.AddRange(resources);
            }
            // A loaded texture changes the picture (a waiting particle system or effect mesh, a row drawn with the stand-in): with a
            // stopped transport no presentation follows, so the frame must be marked (soft: playback draws it with the next picture).
            InvalidateSoft();
        }
        catch (Exception e) { ObjectTextureFailed(id, relative + ": " + e.Message, storeKey); }
    }
    // An authored environment cube block (native-material-resources.js cubeTexture, encoding mcc-source-cube/v1): raw faces x mips at
    // the layout's offsets, BC1/2/3 or B8G8R8A8/X8 (+ sRGB), uploaded as a TextureCube for per_pixel environment_mapping.
    public sealed class CubeLayout { public string View = ""; public int Width, Height, Mips = 1; public readonly List<(int face, int mip, int offset, int length)> Parts = new(); }
    public void LoadObjectCube(int id, string? file, CubeLayout layout, string relative, string? storeKey = null)
    {
        try
        {
            var dev = device ?? throw new InvalidOperationException("Native view is not attached");
            if (file == null || !File.Exists(file)) { ObjectTextureFailed(id, relative + ": missing", storeKey); return; }
            var bytes = File.ReadAllBytes(file); string view = layout.View; int w = layout.Width, h = layout.Height, mips = Math.Max(1, layout.Mips);
            Format format = view switch { "BC1_UNORM" => Format.BC1_UNorm, "BC1_UNORM_SRGB" => Format.BC1_UNorm_SRgb, "BC2_UNORM" => Format.BC2_UNorm, "BC2_UNORM_SRGB" => Format.BC2_UNorm_SRgb, "BC3_UNORM" => Format.BC3_UNorm, "BC3_UNORM_SRGB" => Format.BC3_UNorm_SRgb, "B8G8R8A8_UNORM" => Format.B8G8R8A8_UNorm, "B8G8R8A8_UNORM_SRGB" => Format.B8G8R8A8_UNorm_SRgb, "B8G8R8X8_UNORM" => Format.B8G8R8X8_UNorm, "B8G8R8X8_UNORM_SRGB" => Format.B8G8R8X8_UNorm_SRgb, _ => Format.Unknown };
            if (format == Format.Unknown) { ObjectTextureFailed(id, relative + ": cube view " + view + " unsupported", storeKey); return; }
            int blockBytes = format switch { Format.BC1_UNorm or Format.BC1_UNorm_SRgb => 8, Format.BC2_UNorm or Format.BC2_UNorm_SRgb or Format.BC3_UNorm or Format.BC3_UNorm_SRgb => 16, _ => 0 };
            var parts = new Dictionary<(int face, int mip), (int offset, int length)>();
            foreach (var p in layout.Parts) parts[(p.face, p.mip)] = (p.offset, p.length);
            var handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
            try
            {
                var boxes = new DataBox[6 * mips];
                for (int face = 0; face < 6; face++) for (int mip = 0; mip < mips; mip++)
                {
                    int mw = Math.Max(1, w >> mip), mh = Math.Max(1, h >> mip); int pitch = blockBytes > 0 ? Math.Max(1, (mw + 3) / 4) * blockBytes : mw * 4, rows = blockBytes > 0 ? Math.Max(1, (mh + 3) / 4) : mh;
                    if (!parts.TryGetValue((face, mip), out var part) || part.offset < 0 || part.offset + part.length > bytes.Length || part.length < pitch * rows) throw new IOException("cube face " + face + " mip " + mip + " range");
                    boxes[face * mips + mip] = new DataBox(handle.AddrOfPinnedObject() + part.offset, pitch, pitch * rows);
                }
                var texture = new Texture2D(dev, new Texture2DDescription { Width = w, Height = h, MipLevels = mips, ArraySize = 6, Format = format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource, OptionFlags = ResourceOptionFlags.TextureCube }, boxes);
                var srv = new ShaderResourceView(dev, texture);
                lock (gate) { var target = StoreFor(storeKey); if (target == null) { srv.Dispose(); texture.Dispose(); return; } target.TexturesPending.Remove(id); target.Textures[id] = srv; target.TextureResources.Add(texture); target.TextureResources.Add(srv); }
                InvalidateSoft();
            }
            finally { handle.Free(); }
        }
        catch (Exception e) { ObjectTextureFailed(id, relative + ": cube " + e.Message, storeKey); }
    }
    public void ObjectTextureFailed(int id, string why, string? storeKey = null) { lock (gate) { var target = StoreFor(storeKey); if (target == null) return; target.TexturesPending.Remove(id); target.TexturesFailed++; if (target.TextureErrors.Count < 12) target.TextureErrors.Add(why); } }
    private object ObjectsSnapshot()
    {
        var store = objects;
        return new { lighting = LightingSnapshot(), applyMs, applyMaxMs, geometries = store.Geometries.Count, materials = store.Materials.Count, textures = store.Textures.Count, texturesFailed = store.TexturesFailed, textureErrors = store.TextureErrors.Take(6).ToArray(), draws = store.Current.DrawCount, bones = store.Current.BoneCount, cameras = store.Current.CameraCount, packets = store.Packets, drawn = ObjectDrawsPerFrame, missingGeometries = store.MissingGeometries, missingMaterials = store.MissingMaterials, geometryBytes = store.GeometryBytes, geometryUpdates = store.GeometryUpdates, geometryUpdateMisses = store.GeometryUpdateMisses, geometryList = store.Geometries.OrderBy(g => g.Key).Select(g => new[] { g.Key, g.Value.VertexCount, g.Value.IndexCount }).ToArray(), cookLookups = scene?.CookLookups?.Count(l => l != null) ?? 0, sceneCubes = scene?.ReflectionCubes.Count ?? 0, rigs = store.Rigs.Count, poseCheck = store.PoseCheck, trsPoseCheck = store.TrsPoseCheck, posesApplied = store.PosesApplied };
    }
    private void UploadBones(DeviceContext ctx, ObjectFrame frame)
    {
        var dev = device!;
        if (frame.BoneCount > boneCapacity)
        {
            boneView?.Dispose(); boneBuffer?.Dispose(); boneCapacity = Math.Max(frame.BoneCount, Math.Max(256, boneCapacity * 2));
            boneBuffer = new Buffer(dev, new BufferDescription { SizeInBytes = boneCapacity * 64, Usage = ResourceUsage.Dynamic, BindFlags = BindFlags.ShaderResource, CpuAccessFlags = CpuAccessFlags.Write, OptionFlags = ResourceOptionFlags.BufferStructured, StructureByteStride = 64 });
            boneView = new ShaderResourceView(dev, boneBuffer, new ShaderResourceViewDescription { Format = Format.Unknown, Dimension = ShaderResourceViewDimension.ExtendedBuffer, BufferEx = new ShaderResourceViewDescription.ExtendedBufferResource { FirstElement = 0, ElementCount = boneCapacity, Flags = ShaderResourceViewExtendedBufferFlags.None } });
        }
        var box = ctx.MapSubresource(boneBuffer, 0, MapMode.WriteDiscard, MapFlags.None);
        try { Marshal.Copy(frame.Bones, 0, box.DataPointer, frame.BoneCount * 64); } finally { ctx.UnmapSubresource(boneBuffer, 0); }
    }
    // The tick's object draws after the map parts: same targets and depth, no depth clear between the picture's phases
    // (world opaque, world transparents, first-person foreground: the packet's order, as native). Per draw: its camera slot
    // (0 the frame's world camera; the first-person cameras from the packet; frame constants rewritten on a change), its
    // geometry streams; on a material change the material record and textures, the blend state (three's blending inputs,
    // transparent draws only), the depth state (depthWrite / depthFunc) and polygon offset; the draw record into its
    // constant buffer; the rasterizer state from three's side and winding (frontFaceCW = the object's world matrix mirrors).
    // The map parts of one phase of the engine frame (H3EK halo3_tag_test c_player_view::render 0x1408DA3D0, docs:
    // desktop/diagnostics/engine-subsystem-audit-2026-11-24.md row 0): blended = false draws the opaque and clip parts ("albedo" /
    // "static_lighting"); blended = true draws the blend / pre_multiplied / additive parts in the transparent phase, after the
    // projected shadows and the first-person opaque rows ("transparents" 0x1408DD320). Until 12-04 they were drawn with the opaque
    // parts, before any object, so every object behind structure glass covered it (the blended parts write no depth).
    // only: the parts to draw, in that order (indices into s.Parts; DrawTransparents' runs), instead of every part of the phase.
    private int DrawMap(DeviceContext ctx, Scene s, ViewParams vp, bool blended, IReadOnlyList<int>? only = null)
    {
        if ((SkipMask & 1) != 0 || s.Vertices == null || s.Indices == null) return 0;
        int draws = 0;
            ctx.InputAssembler.InputLayout = layout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
            ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(s.Vertices, 32, 0));
            // Without a lighting stream the slot reads the vertex stream (route 0 = the fallback light).
            ctx.InputAssembler.SetVertexBuffers(1, new VertexBufferBinding(s.Lighting ?? s.Vertices, s.HasLighting ? 72 : 32, 0));
            ctx.InputAssembler.SetVertexBuffers(2, new VertexBufferBinding(s.Tangents ?? s.Vertices, s.Tangents != null ? 24 : 32, 0));
            ctx.PixelShader.SetSampler(2, linearClamp);
            ctx.InputAssembler.SetIndexBuffer(s.Indices, Format.R32_UInt, 0);
            ctx.VertexShader.Set(vertexShader); ctx.PixelShader.Set(pixelShader);
            ctx.VertexShader.SetConstantBuffer(0, frameConstants); ctx.VertexShader.SetConstantBuffer(1, materialConstants); ctx.VertexShader.SetConstantBuffer(3, probeConstants); ctx.PixelShader.SetConstantBuffer(0, frameConstants); ctx.PixelShader.SetConstantBuffer(1, materialConstants); ctx.PixelShader.SetConstantBuffer(2, terrainConstants); ctx.PixelShader.SetConstantBuffer(3, probeConstants); ctx.PixelShader.SetConstantBuffer(4, simpleLightConstants);
            ctx.PixelShader.SetSampler(0, sampler); ctx.PixelShader.SetSampler(1, atlasSampler);
            // Cook-Torrance area lookups (ShaderSource t42-t44: cc0236, dd0236, c78d78), through the linear clamp sampler (s2).
            for (int k = 0; k < 3; k++) ctx.PixelShader.SetShaderResource(42 + k, s.CookLookups != null && k < s.CookLookups.Length ? s.CookLookups[k] ?? white : white);
            ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
            // lighting.w = the view's alternate (self-illumination) exposure: the browser's emissionScale.y (nativeEmissiveExposure).
            var fc = new FrameConstants { View = view, Projection = projection, EyeExposure = new Vector4(eye, ViewExposure(vp)), LightRanges = s.LightRanges, Lighting = new Vector4(s.IntensityRange, s.HasLighting ? 1 : 0, post.HdrScale, ViewAlternate(vp)), Ablate = new Vector4(AblateMask, 0, 0, 0) };
            ctx.UpdateSubresource(ref fc, frameConstants);
            float[]? lastAtmosphere = null; if (atmosphereConstants != null) ctx.VertexShader.SetConstantBuffer(6, atmosphereConstants); BindFogEye(ctx, vp);
            int lastMaterial = int.MinValue, lastAtlas = int.MinValue, lastCube = int.MinValue, lastCubeFlag = -1, lastProbe = int.MinValue, lastMode = 0; bool twoSided = false, lastSky = false; ctx.Rasterizer.State = cullBack;
            // Decorators: the scene's streams on the vertex stage; the set's constants per material (the static pose without the streams).
            int lastDecorator = int.MinValue; var skipMapMaterials = SkipMapMaterials;
            if (decoratorConstants != null) { ctx.VertexShader.SetConstantBuffer(5, decoratorConstants); ctx.PixelShader.SetConstantBuffer(5, decoratorConstants); ctx.VertexShader.SetShaderResource(25, s.DecoratorVertices); ctx.VertexShader.SetShaderResource(26, s.DecoratorInstances); ctx.VertexShader.SetShaderResource(27, s.DecoratorWind); ctx.VertexShader.SetSampler(3, effectWrap); }
            int hiddenParts = 0;
            for (int pi = 0, pn = only?.Count ?? s.Parts.Length; pi < pn; pi++)
            {
                var part = s.Parts[only != null ? only[pi] : pi];
                if (mapHidden.Count > 0 && mapHidden.Contains(part.SourceIndex)) { hiddenParts++; continue; }
                if (skipMapMaterials != null && skipMapMaterials.Contains(part.Material)) continue;
                // The part belongs to this phase: blend / pre_multiplied / additive parts (alpha mode >= 2) only in the transparent phase.
                { var am = part.Material >= 0 && part.Material < s.Materials.Length ? s.Materials[part.Material].AlphaMode : 0; if ((am >= 2) != blended) continue; }
                // The environment term: the material's own cube (per_pixel) or the part's reflection cube (dynamic).
                var cubeFlag = (part.Material >= 0 && part.Material < s.Materials.Length && s.Materials[part.Material].HasEnvironment && (s.Materials[part.Material].OwnCube != null || s.ReflectionCubes.ContainsKey(part.ReflectionCube)) ? 64 : 0)
                    + (part.SingleProbe >= 0 && s.Probes.ContainsKey(part.SingleProbe) ? 512 : 0);
                if (part.Material != lastMaterial || part.Sky != lastSky || cubeFlag != lastCubeFlag)
                {
                    lastMaterial = part.Material; lastSky = part.Sky;
                    var material = part.Material >= 0 && part.Material < s.Materials.Length ? s.Materials[part.Material] : null;
                    int decoratorSet = material?.DecoratorSet ?? -1; if (decoratorSet < 0) decoratorSet = -1;
                    var atmosphereVectors = AtmosphereFor(material?.FogFlags ?? 0, material?.FogIndex ?? -1);
                    if (atmosphereConstants != null && !ReferenceEquals(atmosphereVectors, lastAtmosphere)) { lastAtmosphere = atmosphereVectors; ctx.UpdateSubresource(atmosphereVectors, atmosphereConstants); }
                    if (decoratorConstants != null && decoratorSet != lastDecorator) { lastDecorator = decoratorSet; var dc = DecoratorConstantsFor(s, decoratorSet, vp, projection); ctx.UpdateSubresource(ref dc, decoratorConstants); if (decoratorSet >= 0 && dc.Head.X > 0) decoratorDraws++; }
                    ctx.PixelShader.SetShaderResource(0, material?.Base ?? white); ctx.PixelShader.SetShaderResource(1, material?.Detail ?? white);
                    ctx.PixelShader.SetShaderResource(4, material?.Normal ?? white); ctx.PixelShader.SetShaderResource(5, material?.NormalDetail ?? white); ctx.PixelShader.SetShaderResource(7, material?.Opacity ?? material?.Base ?? white);
                    if (material?.HasTerrain == true && material.TerrainConstants != null) { for (int t = 0; t < 17; t++) ctx.PixelShader.SetShaderResource(8 + t, material.TerrainMaps[t]); ctx.UpdateSubresource(material.TerrainConstants, terrainConstants); }
                    var flags = (material?.NativeAlbedo == true ? 1 : 0) + (part.Sky ? 2 : 0) + (material?.PhongMode == 1 ? 4 : material?.PhongMode == 2 ? 8 : material?.PhongMode == 4 ? 12 : 0) + (material?.PhongMode == 5 ? 131072 : 0) + (material?.OwnCube != null && material.HasEnvironment ? 262144 : 0) + (material?.SpecularMap != null && !material.NoSpecularMask ? 524288 : 0)
                        + (material?.Normal != null ? 16 : 0) + (material?.HasNormalDetail == true ? 32 : 0) + (material?.HasTerrain == true ? 128 : 0) + (material?.NoSpecularMask == true ? 256 : 0) + (cubeFlag & (64 | 512))
                        + (material?.AlphaMode == 3 ? 1024 : material?.AlphaMode == 2 ? 2048 : material?.AlphaMode == 4 ? 4096 : material?.AlphaMode >= 5 ? 1048576 : 0) + (material?.AlphaMode == 1 ? 8192 : 0) + (material?.NoDynamicLights == true ? 16384 : 0) + (material?.Foliage == true ? 32768 : 0) + (material?.ConstantAlbedo == true ? 65536 : 0);
                    lastCubeFlag = flags & (64 | 512);
                    var constants = new MaterialConstants
                    {
                        BaseTileOffset = new Vector4(material?.Tiling.X ?? 1, material?.Tiling.Y ?? 1, material?.BaseOffset.X ?? 0, material?.BaseOffset.Y ?? 0),
                        AlbedoTint = material?.AlbedoTint ?? Vector4.One, DetailTransform = material?.DetailTransform ?? new Vector4(1, 1, 0, 0),
                        Params = new Vector4(material?.BaseGamma ?? 1, material?.DetailGamma ?? 2.2f, material?.DiffuseCoefficient ?? 1, flags),
                        Detail2Transform = material?.Detail2Transform ?? new Vector4(1, 1, 0, 0), Detail2Params = new Vector4(material?.DetailMode ?? 0, material?.Detail2Gamma ?? 2.2f, material?.Detail3Gamma ?? 2.2f, 0), Detail3Transform = material?.Detail3Transform ?? new Vector4(1, 1, 0, 0),
                        PhongPower = material?.PhongMode == 2 ? new Vector4(1, 1, 1, material.PhongOrder3 ? 1 : 0) : material?.PhongPower ?? new Vector4(1, 1, 1, 0), PhongScale = material?.PhongScale ?? Vector4.Zero,
                        NormalTint = new Vector4(material?.NormalTint ?? Vector3.Zero, material?.Roughness ?? 1), GlancingTint = new Vector4(material?.PhongMode == 2 ? material.SingleTint : material?.GlancingTint ?? Vector3.Zero, 0),
                        NormalTileOffset = new Vector4(material?.NormalTile.X ?? 1, material?.NormalTile.Y ?? 1, material?.NormalOffset.X ?? 0, material?.NormalOffset.Y ?? 0),
                        NormalDetailTransform = material?.NormalDetailTransform ?? new Vector4(1, 1, 0, 0),
                        EnvironmentTint = new Vector4(material?.EnvironmentTint ?? Vector3.Zero, material?.EnvironmentScale.X ?? 0),
                        EnvironmentParams = new Vector4(material?.EnvironmentScale.Y ?? 1, material?.NormalDetailCoefficient ?? 1, 0, 0),
                        OpacityTileCutoff = new Vector4(material?.OpacityTile.X ?? 1, material?.OpacityTile.Y ?? 1, material?.AlphaMode == 1 ? material.AlphaCutoff : 0, 0),
                        CookParameters = material?.CookParameters ?? Vector4.Zero, CookFresnel = new Vector4(material?.CookFresnel ?? Vector3.Zero, material?.CookAnalytic ?? 0), CookTint = new Vector4(material?.CookTint ?? Vector3.Zero, material?.CookAntiShadow ?? 0),
                        CookArea = material?.CookArea ?? Vector4.Zero, CookRim = new Vector4(material?.CookRimColor ?? Vector3.Zero, material?.CookRimAlbedoBlend ?? 0), CookEnvFresnel = new Vector4(material?.CookEnvFresnel ?? Vector3.Zero, material?.CookFlags ?? 0),
                        CookMaterialTransform = material?.CookMaterialTransform ?? new Vector4(1, 1, 0, 0), SpecularTransform = material?.SpecularTransform ?? new Vector4(1, 1, 0, 0),
                        AlbedoTint2 = material?.AlbedoTint2 ?? Vector4.One, AlbedoTint3 = material?.AlbedoTint3 ?? Vector4.One, NeutralGray = new Vector4(material?.NeutralGray ?? Vector3.One, 1), HeightTransform = material?.HeightTransform ?? new Vector4(1, 1, 0, 0), ParallaxParams = new Vector4(material?.HeightScale ?? 0, material?.ParallaxMode ?? 0, material?.AlphaMode == 0 ? 1 : 0, 0),
                        OpacityOffset = new Vector4(material?.OpacityOffset.X ?? 0, material?.OpacityOffset.Y ?? 0, 0, 0),
                    };
                    FillMapEmission(ref constants, material);
                    ctx.UpdateSubresource(ref constants, materialConstants);
                    // Self illumination / halogram maps (ShaderSource t28-t36), white where the material's route does not read them.
                    ctx.PixelShader.SetShaderResource(28, material?.Emissive ?? white); ctx.PixelShader.SetShaderResource(29, material?.EmissiveDetail ?? white); ctx.PixelShader.SetShaderResource(30, material?.OverlayMap ?? white);
                    ctx.PixelShader.SetShaderResource(31, material?.OverlayDetail ?? white); ctx.PixelShader.SetShaderResource(32, material?.OverlayMultiply ?? white); ctx.PixelShader.SetShaderResource(33, material?.WarpMap ?? white);
                    ctx.PixelShader.SetShaderResource(34, material?.NoiseA ?? white); ctx.PixelShader.SetShaderResource(35, material?.NoiseB ?? white); ctx.PixelShader.SetShaderResource(36, material?.PlasmaMask ?? white); ctx.PixelShader.SetShaderResource(37, material?.Detail2 ?? white); ctx.PixelShader.SetShaderResource(38, material?.Detail3 ?? white);
                    // Own environment cube, cook material texture, texture specular mask (ShaderSource t39-t41).
                    ctx.PixelShader.SetShaderResource(39, material?.OwnCube); ctx.PixelShader.SetShaderResource(40, material?.CookMaterial ?? white); ctx.PixelShader.SetShaderResource(41, material?.SpecularMap ?? white); if (material?.HeightMap != null) ctx.PixelShader.SetShaderResource(45, material.HeightMap);
                }
                if (part.LightAtlas != lastAtlas)
                {
                    lastAtlas = part.LightAtlas;
                    var atlas = part.LightAtlas >= 0 && s.Atlases.TryGetValue(part.LightAtlas, out var found) ? found : null;
                    ctx.PixelShader.SetShaderResource(2, atlas?.Coefficients ?? blackArray); ctx.PixelShader.SetShaderResource(3, atlas?.Intensity ?? blackArray);
                }
                if (part.SingleProbe != lastProbe) { lastProbe = part.SingleProbe; if (part.SingleProbe >= 0 && s.Probes.TryGetValue(part.SingleProbe, out var packet)) ctx.UpdateSubresource(packet, probeConstants); }
                if (part.ReflectionCube != lastCube) { lastCube = part.ReflectionCube; ctx.PixelShader.SetShaderResource(6, s.ReflectionCubes.TryGetValue(part.ReflectionCube, out var cube) ? cube : null); }
                if (part.TwoSided != twoSided) { twoSided = part.TwoSided; ctx.Rasterizer.State = twoSided ? cullNone : cullBack; }
                // Alpha mode: opaque and clip parts write depth without blending; blend / pre_multiplied / additive blend without depth writes (the browser's modeParts order).
                { var pm = part.Material >= 0 && part.Material < s.Materials.Length ? s.Materials[part.Material].AlphaMode : 0; int mode = pm >= 2 ? pm : 0; if (mode != lastMode) { lastMode = mode; ctx.OutputMerger.SetBlendState(mode == 2 ? mapBlendAlpha : mode == 3 ? mapBlendPremultiplied : mode == 4 ? mapBlendAdditive : mode == 5 ? mapBlendMultiply : mode == 6 ? mapBlendDoubleMultiply : blendOpaque); ctx.OutputMerger.SetDepthStencilState(mode == 0 ? depthState : depthReadOnly); } }
                ctx.DrawIndexed(part.Count, part.Start, 0); draws++;
            }
            if (!blended && only == null) MapPartsHidden = hiddenParts;
        ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState);
        return draws;
    }
    // The world's transparents as ONE list sorted once (H3EK "transparents" 0x1408DD320: the sky's group, then everything the misc,
    // effects and other phases submit sorted together in "transparents: other" 0x1408DD52B; comparator 0x1409195F0 = sort layer
    // ascending, then key ascending with key = -(view depth + 0.05 x sort bias), i.e. far to near; docs/threading-plan.md "Native
    // transparent ordering"). Entries: the structure's blended parts (sky parts first, as the sky phase), the world's transparent object
    // rows, the beams / contrails (effect meshes past the decals) and the world particle systems. Sort positions: a structure part's
    // bounds centre, an object row's model origin, an effect mesh's vertex bounds centre, a particle system's origin moved by its bias
    // (header 20-23, as DrawParticleSystems). Ties keep the old block order (structure, rows, effects, particles) and index order. Drawn
    // in runs of one kind through the kinds' own draw functions (their subset parameter), so states are set once per run.
    private struct TransparentEntry { public float Layer, Depth; public int Kind, Index; }
    private readonly List<TransparentEntry> transparentEntries = new(); private readonly List<int> transparentRun = new();
    private static readonly Comparison<TransparentEntry> TransparentOrder = (a, b) => a.Layer != b.Layer ? a.Layer.CompareTo(b.Layer) : a.Depth != b.Depth ? b.Depth.CompareTo(a.Depth) : a.Kind != b.Kind ? a.Kind.CompareTo(b.Kind) : a.Index.CompareTo(b.Index);
    public int TransparentEntriesLast, TransparentRunsLast, TransparentObjectNativeLast;
    // Each effect mesh's vertex bounds centre (NaN: no vertex), once per packet: the same for every view of the frame (12-04 latency
    // fix: it was a walk over every beam / contrail vertex in every view on every draw).
    private Vector3[] effectCentres = Array.Empty<Vector3>(); private long effectCentresSequence = -1; private ObjectFrame? effectCentresFrame;
    private Vector3[] EffectCentres(ObjectFrame frame)
    {
        int count = frame.Effects.Count;
        if (effectCentresSequence == frame.Sequence && ReferenceEquals(effectCentresFrame, frame) && effectCentres.Length >= count) return effectCentres;
        if (effectCentres.Length < count) effectCentres = new Vector3[Math.Max(count, effectCentres.Length * 2)];
        for (int i = 0; i < count; i++)
        {
            var e = frame.Effects[i]; var v = e.Vertices; var lo = new Vector3(float.MaxValue); var hi = new Vector3(float.MinValue);
            for (int k = 0, n = Math.Min(e.Count, v.Length / 20); k < n; k++) { var q = new Vector3(v[k * 20], v[k * 20 + 1], v[k * 20 + 2]); lo = Vector3.Min(lo, q); hi = Vector3.Max(hi, q); }
            effectCentres[i] = lo.X <= hi.X ? (lo + hi) * 0.5f : new Vector3(float.NaN);
        }
        effectCentresSequence = frame.Sequence; effectCentresFrame = frame; return effectCentres;
    }
    private void DrawTransparents(DeviceContext ctx, ObjectStore store, ObjectFrame frame, Scene? s, ViewParams vp, ref int mapDraws, ref int objectDraws, ref int effectMeshes, ref int effectVertices, ref int particleSystems, ref int particleRows)
    {
        var list = transparentEntries; list.Clear(); int objectNative = 0;
        var eyeAt = vp.Eye; var forward = -Vector3.Normalize(new Vector3(vp.View.M13, vp.View.M23, vp.View.M33));
        float DepthOf(Vector3 p) => Vector3.Dot(p - eyeAt, forward);
        if (s != null && (SkipMask & 1) == 0 && s.Vertices != null)
        {
            // The structure's blended parts (alpha mode >= 2), listed once per scene (12-04 latency fix: every view walked every part).
            var blended = s.BlendedParts;
            if (blended == null)
            {
                var found = new List<int>();
                for (int i = 0; i < s.Parts.Length; i++) { var part = s.Parts[i]; var am = part.Material >= 0 && part.Material < s.Materials.Length ? s.Materials[part.Material].AlphaMode : 0; if (am >= 2) found.Add(i); }
                s.BlendedParts = blended = found.ToArray();
            }
            foreach (int i in blended) { var part = s.Parts[i]; list.Add(new TransparentEntry { Layer = part.Sky ? float.MinValue : 0, Depth = DepthOf(part.Centre) + part.SortBias, Kind = 0, Index = i }); }
        }
        if ((SkipMask & 2) == 0)
        {
            var d = frame.Draws;
            for (int i = 0; i < frame.DrawCount; i++)
            {
                int at = i * ObjectDrawBytes; if ((BitConverter.ToInt32(d, at + 24) & 16) == 0 || BitConverter.ToInt32(d, at + 28) != 0) continue;
                // The engine's point and key bias (words 120-123, render-model-sorting.js: the part's sort entry or zero point
                // through its region's matrix, bias 0.1 x region; 0x140931AC0 key = -(depth + bias)); else the model origin.
                float bias = BitConverter.ToSingle(d, at + 123 * 4);
                if (!float.IsNaN(bias) && !float.IsInfinity(bias)) { list.Add(new TransparentEntry { Depth = DepthOf(new Vector3(BitConverter.ToSingle(d, at + 120 * 4), BitConverter.ToSingle(d, at + 121 * 4), BitConverter.ToSingle(d, at + 122 * 4))) + bias, Kind = 1, Index = i }); objectNative++; continue; }
                list.Add(new TransparentEntry { Depth = DepthOf(new Vector3(BitConverter.ToSingle(d, at + 80), BitConverter.ToSingle(d, at + 84), BitConverter.ToSingle(d, at + 88))), Kind = 1, Index = i });
            }
        }
        if ((SkipMask & 8) == 0 && !steadyDraw)
            for (int i = 0; i < frame.Effects.Count; i++)
            {
                var e = frame.Effects[i]; if (e.Header[23] < 0 || e.Count == 0) continue;
                var c = EffectCentres(frame)[i];
                list.Add(new TransparentEntry { Depth = float.IsNaN(c.X) ? 0 : DepthOf(c), Kind = 2, Index = i });
            }
        if ((SkipMask & 16) == 0)
            for (int i = 0; i < frame.ParticleCount; i++)
            {
                var rec = frame.Particles[i]; var h = rec.Header; if (rec.Count == 0 || h[27] > 0 || ((int)h[6] & 4096) != 0) continue;
                list.Add(new TransparentEntry { Layer = h[24], Depth = DepthOf(new Vector3(h[20], h[21], h[22]) + forward * h[23]), Kind = 3, Index = i });
            }
        list.Sort(TransparentOrder);
        int runs = 0; var run = transparentRun; run.Clear(); int kind = -1;
        foreach (var entry in list)
        {
            if (entry.Kind != kind) { FlushTransparentRun(ctx, store, frame, s, vp, kind, ref runs, ref mapDraws, ref objectDraws, ref effectMeshes, ref effectVertices, ref particleSystems, ref particleRows); kind = entry.Kind; }
            run.Add(entry.Index);
        }
        FlushTransparentRun(ctx, store, frame, s, vp, kind, ref runs, ref mapDraws, ref objectDraws, ref effectMeshes, ref effectVertices, ref particleSystems, ref particleRows);
        if (vp.Main) { TransparentEntriesLast = list.Count; TransparentRunsLast = runs; TransparentObjectNativeLast = objectNative; }
    }
    private void FlushTransparentRun(DeviceContext ctx, ObjectStore store, ObjectFrame frame, Scene? s, ViewParams vp, int kind, ref int runs, ref int mapDraws, ref int objectDraws, ref int effectMeshes, ref int effectVertices, ref int particleSystems, ref int particleRows)
    {
        var run = transparentRun; if (run.Count == 0) return; runs++;
        switch (kind)
        {
            case 0: mapDraws += DrawMap(ctx, s!, vp, true, run); break;
            case 1: objectDraws += DrawObjects(ctx, store, frame, s, s == null, vp, 4, run); break;
            case 2: DrawEffects(ctx, store, frame, s, vp, false, ref effectMeshes, ref effectVertices, run); break;
            case 3: DrawParticles(ctx, store, frame, s, vp, ref particleSystems, ref particleRows, 0, run); break;
        }
        run.Clear();
    }
    // rowMask: the phases drawn (bit 1 world opaque, 2 first-person opaque, 4 world transparent, 8 first-person transparent; 15 all).
    // Per-view object culling (12-11 Stage 3b): a world-camera row carries its world bounding sphere (draw words 124-127, three's own
    // frustum input; radius 0 = never culled); each view drops the rows outside its own frustum. The page culls only the main view's
    // list, and with multi-view tiles open it sends the whole scene unculled (every tile drew every object of the map). CullObjects
    // false (renderer-pacing {cullObjects:false}) draws every row as before. ObjectCpuTicks: the object pass's CPU time (pacing).
    public bool CullObjects = true; public long CulledRows, CullTestedRows, ObjectCpuTicks, ObjectPassCalls;
    private int DrawObjects(DeviceContext ctx, ObjectStore store, ObjectFrame frame, Scene? s, bool noScene, ViewParams vp, int rowMask = 15, IReadOnlyList<int>? only = null)
    {
        long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        try { return DrawObjectsCore(ctx, store, frame, s, noScene, vp, rowMask, only); }
        finally { ObjectCpuTicks += System.Diagnostics.Stopwatch.GetTimestamp() - t0; ObjectPassCalls++; }
    }
    // Six normalised planes (a, b, c, d: inside when a x + b y + c z + d >= 0) of clip = projection x view, from the GL column-major
    // matrices (SharpDX Matrix built from three's arrays: ToArray gives the column-major elements back).
    private static float[] FrustumPlanes(Matrix viewMatrix, Matrix projectionMatrix)
    {
        var v = viewMatrix.ToArray(); var p = projectionMatrix.ToArray(); var c = new double[16];
        for (int r = 0; r < 4; r++) for (int col = 0; col < 4; col++) { double sum = 0; for (int k = 0; k < 4; k++) sum += (double)p[k * 4 + r] * v[col * 4 + k]; c[r * 4 + col] = sum; }
        var planes = new float[24];
        for (int i = 0; i < 6; i++)
        {
            int row = i / 2; double sign = (i % 2 == 0) ? 1 : -1;
            double a = c[12] + sign * c[row * 4], b = c[13] + sign * c[row * 4 + 1], cc = c[14] + sign * c[row * 4 + 2], d = c[15] + sign * c[row * 4 + 3];
            double len = Math.Sqrt(a * a + b * b + cc * cc); if (!(len > 0)) len = 1;
            planes[i * 4] = (float)(a / len); planes[i * 4 + 1] = (float)(b / len); planes[i * 4 + 2] = (float)(cc / len); planes[i * 4 + 3] = (float)(d / len);
        }
        return planes;
    }
    private static bool OutsideFrustum(byte[] d, int at, float[] planes)
    {
        float r = BitConverter.ToSingle(d, at + 127 * 4); if (!(r > 0) || float.IsInfinity(r)) return false;
        float x = BitConverter.ToSingle(d, at + 124 * 4), y = BitConverter.ToSingle(d, at + 125 * 4), z = BitConverter.ToSingle(d, at + 126 * 4);
        if (float.IsNaN(x) || float.IsNaN(y) || float.IsNaN(z)) return false;
        for (int i = 0; i < 6; i++) if (planes[i * 4] * x + planes[i * 4 + 1] * y + planes[i * 4 + 2] * z + planes[i * 4 + 3] < -r) return true;
        return false;
    }
    private int DrawObjectsCore(DeviceContext ctx, ObjectStore store, ObjectFrame frame, Scene? s, bool noScene, ViewParams vp, int rowMask = 15, IReadOnlyList<int>? only = null)
    {
        if (frame.DrawCount == 0 || objectVertexShader == null || objectLayout == null || device == null || (SkipMask & 2) != 0) return 0;
        var skipMaterials = SkipMaterials; int skipMask = SkipMask;
        var dev = device; if (frame.BoneCount > 0 && (bonesUploadedSequence != frame.Sequence || bonesUploadedStore != store)) { UploadBones(ctx, frame); bonesUploadedSequence = frame.Sequence; bonesUploadedStore = store; }
        bool camoShellPass = false; // the camouflage shell pass (frame ablate.y) while the collected rows draw as shells
        FrameConstants FrameFor(int cameraIndex)
        {
            Matrix v = view, pr = projection;
            if (cameraIndex > 0 && cameraIndex < frame.CameraCount) { var c = frame.Cameras[cameraIndex]; var vf = new float[16]; var pf = new float[16]; Array.Copy(c, 0, vf, 0, 16); Array.Copy(c, 16, pf, 0, 16); v = new Matrix(vf); pr = new Matrix(pf);
                // A tile's first-person picture was composed for the stage's aspect: keep its horizontal field of view and fit the
                // vertical one to the cell (the authored FOV is horizontal, first-person-fov.mjs nativeWorldProjection).
                if (vp.FirstPerson && vp.H > 0 && vp.W > 0) pr.M22 = pr.M11 * ((float)vp.W / vp.H); }
            return new FrameConstants { View = v, Projection = pr, EyeExposure = new Vector4(eye, ViewExposure(vp)), LightRanges = s?.LightRanges ?? Vector4.Zero, Lighting = new Vector4(s?.IntensityRange ?? 0, s?.HasLighting == true ? 1 : 0, post.HdrScale, ViewAlternate(vp)), Ablate = new Vector4(AblateMask, camoShellPass ? 1 : 0, 1f / Math.Max(1, width), 1f / Math.Max(1, height)) };
        }
        int currentCamera = -1;
        if (noScene) { currentCamera = 0; var fc = FrameFor(0); ctx.UpdateSubresource(ref fc, frameConstants); }
        ctx.InputAssembler.InputLayout = objectLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(objectVertexShader); ctx.PixelShader.Set(objectPixelShader);
        ctx.VertexShader.SetConstantBuffer(0, frameConstants); ctx.VertexShader.SetConstantBuffer(1, objectDrawConstants); ctx.VertexShader.SetConstantBuffer(2, objectMaterialConstants);
        float[]? objectAtmosphere = null; if (atmosphereConstants != null) ctx.VertexShader.SetConstantBuffer(6, atmosphereConstants); BindFogEye(ctx, vp);
        ctx.PixelShader.SetConstantBuffer(0, frameConstants); ctx.PixelShader.SetConstantBuffer(1, objectDrawConstants); ctx.PixelShader.SetConstantBuffer(2, objectMaterialConstants); ctx.PixelShader.SetConstantBuffer(4, simpleLightConstants); ctx.PixelShader.SetConstantBuffer(5, objectTerrainConstants); Material? objectTerrain = null;
        ctx.VertexShader.SetShaderResource(0, boneView); ctx.PixelShader.SetSampler(0, sampler); ctx.PixelShader.SetSampler(1, linearClamp);
        var lookups = s?.CookLookups; for (int k = 0; k < 3; k++) ctx.PixelShader.SetShaderResource(12 + k, lookups != null && k < lookups.Length ? lookups[k] : white);
        ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
        int drawn = 0; RasterizerState? lastState = null; var d = frame.Draws; float[]? current = null; bool cameraChanged = false; var overrides = frame.DrawMaterial;
        if (vp.FirstPerson) fpDrawDiag = default;
        float[]? cullPlanes = CullObjects && !vp.FirstPerson ? FrustumPlanes(view, projection) : null;
        // Pass 0: every row but the camouflaged ones (collected); pass 1: the scene LDR copied, the camouflaged rows drawn as they are
        // (the browser draws the rig after its snapshot); pass 2: the same rows as shells (the frame's ablate.y, the copy, blend / depth
        // states of the shell material). Camouflage is a per-view effect: the copy and the passes run inside this view.
        List<int>? camoRows = null, shieldRows = null;
        for (int pass = 0; pass < 3; pass++)
        {
        if (pass > 0 && (fpProbeNoDepth || camoRows == null || camoScene == null || sceneLdr == null)) break;
        if (pass == 1) { ctx.CopyResource(sceneLdr, camoScene); }
        if (pass == 2) { camoShellPass = true; var fcShell = FrameFor(currentCamera < 0 ? 0 : currentCamera); ctx.UpdateSubresource(ref fcShell, frameConstants); ctx.PixelShader.SetShaderResource(17, camoSceneResource); }
        int rows = pass == 0 ? only?.Count ?? frame.DrawCount : camoRows!.Count;
        for (int k = 0; k < rows; k++)
        {
            int i = pass == 0 ? (only != null ? only[k] : k) : camoRows![k]; int at = i * ObjectDrawBytes;
            int geometryId = BitConverter.ToInt32(d, at), materialId = BitConverter.ToInt32(d, at + 4), firstIndex = BitConverter.ToInt32(d, at + 8), indexCount = BitConverter.ToInt32(d, at + 12), flags = BitConverter.ToInt32(d, at + 24), cameraIndex = BitConverter.ToInt32(d, at + 28);
            if (skipMask != 0 || skipMaterials != null) { if (skipMaterials != null && skipMaterials.Contains(materialId)) continue; if ((skipMask & 256) != 0 && (flags & 512) != 0) continue; if ((skipMask & 512) != 0 && (flags & 16) != 0) continue; if ((skipMask & 1024) != 0 && cameraIndex > 0) continue; }
            // Per view: the main view skips the draws hidden in it (the owner's body); a tile skips the first-person draws (its
            // foreground cameras and the FP-only rigs) and its own player's draws.
            // A first-person picture shared by every tile (per-tick tile arms): a tile draws the rigs tagged with its player's track (word 117).
            if (vp.FirstPerson) { if (cameraIndex == 0) continue; if (vp.Track >= 0 && BitConverter.ToInt32(d, at + 117 * 4) != vp.Track) continue; if (pass == 0) { fpDrawDiag.TrackRows++; if (fpDrawDiag.Camera == 0) fpDrawDiag.Camera = cameraIndex; } }
            else if (vp.Main) { if ((flags & DrawFlagHiddenMain) != 0) continue; }
            else { if (cameraIndex != 0 || (flags & DrawFlagFirstPersonOnly) != 0) continue; if (vp.HideActors != null && vp.HideActors.Contains(BitConverter.ToInt32(d, at + 117 * 4))) continue; }
            if (rowMask != 15 && (rowMask & (1 << ((cameraIndex > 0 ? 1 : 0) + ((flags & 16) != 0 ? 2 : 0)))) == 0) continue;
            if (pass == 0 && cullPlanes != null && cameraIndex == 0) { CullTestedRows++; if (OutsideFrustum(d, at, cullPlanes)) { CulledRows++; continue; } }
            if (pass == 0 && (flags & DrawFlagShield) != 0) { (shieldRows ??= new()).Add(i); if (vp.FirstPerson) fpDrawDiag.Shield++; continue; }
            if (pass == 0 && (flags & DrawFlagCamouflaged) != 0) { (camoRows ??= new()).Add(i); if (vp.FirstPerson) fpDrawDiag.Camo++; continue; }
            // Full camouflage (alpha byte 255) draws through the camo pass only: halo3.dll 1802B4180 sends alpha > 0 to the camo
            // callback instead of the normal pass 1802B37CC, and 1802B5234 draws its pass 8 only below 255 (native-camo.js).
            if (pass == 1 && BitConverter.ToSingle(d, at + 111 * 4) >= 1f) continue;
            if (!store.Geometries.TryGetValue(geometryId, out var g) || g.Index == null) { store.MissingGeometries++; if (vp.FirstPerson) fpDrawDiag.Geometry++; continue; }
            if (firstIndex < 0 || indexCount <= 0 || firstIndex + indexCount > g.IndexCount) { RangeSkips++; if (vp.FirstPerson) fpDrawDiag.Range++; continue; }
            if (cameraIndex != currentCamera || (pass == 2 && k == 0)) { currentCamera = cameraIndex; cameraChanged = true; var fc = FrameFor(cameraIndex); ctx.UpdateSubresource(ref fc, frameConstants); }
            var record = (i < overrides.Length ? overrides[i] : null) ?? (frame.Materials.TryGetValue(materialId, out var baseRecord) ? baseRecord : null);
            if (record == null) { store.MissingMaterials++; current = null; if (vp.FirstPerson) fpDrawDiag.Material++; continue; }
            // The base texture is still loading (first draw of a weapon, vehicle or armour part; a tile store loads its own copy): the row
            // waits, at most half a second, as particle systems and effect meshes do. A white stand-in drew a bright flash.
            if (store.TexturesPending.Count > 0 && store.TexturesPending.TryGetValue((int)record[1], out var pendingSince) && (System.Diagnostics.Stopwatch.GetTimestamp() - pendingSince) < System.Diagnostics.Stopwatch.Frequency / 2) { TexturePendingSkips++; continue; }
            if (!ReferenceEquals(record, current))
            {
                current = record;
                var box = ctx.MapSubresource(objectMaterialConstants, 0, MapMode.WriteDiscard, MapFlags.None);
                try { Marshal.Copy(record, 0, box.DataPointer, ObjectMaterialBytes / 4); } finally { ctx.UnmapSubresource(objectMaterialConstants, 0); }
                // Fog word 191 (native-view-objects.js materialRecord): 1 enabled, 2 inscatter, 4 custom setting (index in word 207).
                int fogWord = record.Length > 207 ? (int)record[191] : 0;
                if ((fogWord & 1) != 0 && atmosphereConstants != null) { var av = AtmosphereFor((fogWord & 4) != 0 ? 2 : 0, (fogWord & 4) != 0 ? (int)record[207] : -1); if (!ReferenceEquals(av, objectAtmosphere)) { objectAtmosphere = av; ctx.UpdateSubresource(av, atmosphereConstants); } }
                ctx.PixelShader.SetShaderResource(0, store.Textures.TryGetValue((int)record[1], out var t0) ? t0 : white);
                ctx.PixelShader.SetShaderResource(1, store.Textures.TryGetValue((int)record[2], out var t1) ? t1 : white);
                ctx.PixelShader.SetShaderResource(2, store.Textures.TryGetValue((int)record[3], out var t2) ? t2 : white);
                ctx.PixelShader.SetShaderResource(3, store.Textures.TryGetValue((int)record[52], out var t3) ? t3 : white);
                ctx.PixelShader.SetShaderResource(4, store.Textures.TryGetValue((int)record[104], out var t4) ? t4 : white); ctx.PixelShader.SetShaderResource(5, store.Textures.TryGetValue((int)record[105], out var t5) ? t5 : white);
                ctx.PixelShader.SetShaderResource(6, store.Textures.TryGetValue((int)record[106], out var t6) ? t6 : white); ctx.PixelShader.SetShaderResource(7, store.Textures.TryGetValue((int)record[107], out var t7) ? t7 : white);
                // scope_blur (illum mode 10, the weapon viewfinder): the view's scope image from ScopePass in place of the extern map.
                ctx.PixelShader.SetShaderResource(8, (int)record[117] == 10 && scopeImage != null ? scopeImage : store.Textures.TryGetValue((int)record[128], out var t8) ? t8 : white); ctx.PixelShader.SetShaderResource(9, store.Textures.TryGetValue((int)record[130], out var t9) ? t9 : white);
                var sceneCubes = s?.ReflectionCubes; ShaderResourceView? cube0 = null, cube1 = null; bool perPixel = ((int)record[163] & 128) != 0;
                if (sceneCubes != null && !perPixel) { sceneCubes.TryGetValue((int)record[112], out cube0); sceneCubes.TryGetValue((int)record[113], out cube1); }
                ctx.PixelShader.SetShaderResource(15, perPixel && store.Textures.TryGetValue((int)record[112], out var ownCube) ? ownCube : null);
                ctx.PixelShader.SetShaderResource(16, (int)record[117] == 9 && store.Textures.TryGetValue((int)record[152], out var noiseB) ? noiseB : white);
                ctx.PixelShader.SetShaderResource(10, cube0 ?? cube1); ctx.PixelShader.SetShaderResource(11, cube1 ?? cube0);
                ctx.PixelShader.SetShaderResource(18, store.Textures.TryGetValue((int)record[195], out var t18) ? t18 : white); ctx.PixelShader.SetShaderResource(19, store.Textures.TryGetValue((int)record[199], out var t19) ? t19 : white);
                ctx.PixelShader.SetShaderResource(20, store.Textures.TryGetValue((int)record[206], out var t20) ? t20 : white); ctx.PixelShader.SetShaderResource(21, store.Textures.TryGetValue((int)record[187], out var t21) ? t21 : white);
                // Terrain shader on an object (MATERIAL_FLAG2 65536, word 200 = shader tag id): the scene's object terrain (query-object-bindings.json
                // rmtr) supplies the 17 maps (t22-t38) and the terrain constants (b5). The page sets the flag only for a bound rmtr material.
                if (((int)record[163] & 65536) != 0 && s != null && s.ObjectTerrains.TryGetValue((int)record[200], out var terrainMaterial) && terrainMaterial.TerrainConstants != null)
                {
                    if (!ReferenceEquals(terrainMaterial, objectTerrain)) { objectTerrain = terrainMaterial; ctx.UpdateSubresource(terrainMaterial.TerrainConstants, objectTerrainConstants!); for (int t = 0; t < 17; t++) ctx.PixelShader.SetShaderResource(22 + t, terrainMaterial.TerrainMaps[t] ?? white); }
                    if (perPixel && terrainMaterial.OwnCube != null) ctx.PixelShader.SetShaderResource(15, terrainMaterial.OwnCube);
                }
                // Pipeline states: three blends only transparent materials (WebGLRenderer: NoBlending unless material.transparent).
                ctx.OutputMerger.SetBlendState((flags & 16) != 0 ? ObjectBlendState(dev, record) : blendOpaque);
                ctx.OutputMerger.SetDepthStencilState(ObjectDepthState(dev, record));
                if (fpProbeNoDepth) { ctx.OutputMerger.SetBlendState(colorMaskNone); ctx.OutputMerger.SetDepthStencilState(flareNoDepth); }
                lastState = null;
            }
            if (current == null) continue;
            bool cw = (flags & 2) != 0, back = (flags & 4) != 0, both = (flags & 8) != 0;
            var state = both ? cullNone : back ? (cw ? cullFrontCW : cullFrontCCW) : (cw ? cullBackCW : cullBack);
            if (((int)current[5] & 4096) != 0) state = ObjectRasterState(dev, both ? 0 : back ? (cw ? 4 : 3) : (cw ? 2 : 1), current[62], current[63]);
            if (state != lastState) { lastState = state; ctx.Rasterizer.State = state; }
            if (pass == 2) { ctx.OutputMerger.SetBlendState(camoBlend ??= CamoBlendState(dev)); ctx.OutputMerger.SetDepthStencilState(camoDepth ??= CamoDepthState(dev)); current = null; if (fpProbeNoDepth) { ctx.OutputMerger.SetBlendState(colorMaskNone); ctx.OutputMerger.SetDepthStencilState(flareNoDepth); } }
            var drawBox = ctx.MapSubresource(objectDrawConstants, 0, MapMode.WriteDiscard, MapFlags.None);
            try { Marshal.Copy(d, at, drawBox.DataPointer, ObjectDrawBytes); } finally { ctx.UnmapSubresource(objectDrawConstants, 0); }
            ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(g.Position!, 12, 0), new VertexBufferBinding(g.Normal!, 12, 0), new VertexBufferBinding(g.Uv!, 8, 0), new VertexBufferBinding(g.SkinIndex!, 8, 0), new VertexBufferBinding(g.SkinWeight!, 16, 0),
                new VertexBufferBinding(g.Tangent!, 12, 0), new VertexBufferBinding(g.Binormal!, 12, 0), new VertexBufferBinding(g.PrtA!, 16, 0), new VertexBufferBinding(g.PrtB!, 16, 0), new VertexBufferBinding(g.PrtC!, 16, 0));
            ctx.InputAssembler.SetIndexBuffer(g.Index, Format.R32_UInt, 0);
            ctx.DrawIndexed(indexCount, firstIndex, 0); drawn++;
        }
        }
        // Energy shield shells (DRAW_FLAG.shield rows, collected in pass 0): after the view's other rows, additive (three's AdditiveBlending:
        // SRC_ALPHA / ONE, the receiver normal masked), depth tested without writes, the shield record as constants (the base record: the
        // host lighting never overrides a shell), the body streams.
        if (shieldRows != null && shieldVertexShader != null && shieldLayout != null && shieldBlend != null)
        {
            ctx.InputAssembler.InputLayout = shieldLayout; ctx.VertexShader.Set(shieldVertexShader); ctx.PixelShader.Set(shieldPixelShader);
            ctx.VertexShader.SetConstantBuffer(2, objectMaterialConstants); ctx.VertexShader.SetShaderResource(0, boneView);
            ctx.OutputMerger.SetBlendState(shieldBlend); ctx.OutputMerger.SetDepthStencilState(camoDepth ??= CamoDepthState(dev)); ctx.PixelShader.SetSampler(2, effectWrap ?? sampler);
            if (fpProbeNoDepth) { ctx.OutputMerger.SetBlendState(colorMaskNone); ctx.OutputMerger.SetDepthStencilState(flareNoDepth); }
            float[]? shieldRecord = null;
            foreach (int i in shieldRows)
            {
                int at = i * ObjectDrawBytes, geometryId = BitConverter.ToInt32(d, at), materialId = BitConverter.ToInt32(d, at + 4), firstIndex = BitConverter.ToInt32(d, at + 8), indexCount = BitConverter.ToInt32(d, at + 12), flags = BitConverter.ToInt32(d, at + 24), cameraIndex = BitConverter.ToInt32(d, at + 28);
                if (!store.Geometries.TryGetValue(geometryId, out var g) || g.Index == null || g.Normal == null || firstIndex < 0 || indexCount <= 0 || firstIndex + indexCount > g.IndexCount) continue;
                if (!frame.Materials.TryGetValue(materialId, out var record)) continue;
                if (!store.Textures.TryGetValue((int)record[1], out var n1) || !store.Textures.TryGetValue((int)record[2], out var n2)) continue;
                if (cameraIndex != currentCamera) { currentCamera = cameraIndex; cameraChanged = true; var fc = FrameFor(cameraIndex); ctx.UpdateSubresource(ref fc, frameConstants); }
                if (!ReferenceEquals(record, shieldRecord)) { shieldRecord = record; var box = ctx.MapSubresource(objectMaterialConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(record, 0, box.DataPointer, ObjectMaterialBytes / 4); } finally { ctx.UnmapSubresource(objectMaterialConstants, 0); } ctx.PixelShader.SetShaderResource(20, n1); ctx.PixelShader.SetShaderResource(21, n2); }
                bool cw = (flags & 2) != 0, back = (flags & 4) != 0, both = (flags & 8) != 0;
                ctx.Rasterizer.State = both ? cullNone : back ? (cw ? cullFrontCW : cullFrontCCW) : (cw ? cullBackCW : cullBack);
                var drawBox = ctx.MapSubresource(objectDrawConstants, 0, MapMode.WriteDiscard, MapFlags.None);
                try { Marshal.Copy(d, at, drawBox.DataPointer, ObjectDrawBytes); } finally { ctx.UnmapSubresource(objectDrawConstants, 0); }
                ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(g.Position!, 12, 0), new VertexBufferBinding(g.Normal!, 12, 0), new VertexBufferBinding(g.Uv!, 8, 0), new VertexBufferBinding(g.SkinIndex!, 8, 0), new VertexBufferBinding(g.SkinWeight!, 16, 0));
                ctx.InputAssembler.SetIndexBuffer(g.Index, Format.R32_UInt, 0);
                ctx.DrawIndexed(indexCount, firstIndex, 0); drawn++; ShieldDrawsPerFrame++;
            }
            ctx.PixelShader.SetShaderResource(20, null); ctx.PixelShader.SetShaderResource(21, null);
            ctx.InputAssembler.InputLayout = objectLayout; ctx.VertexShader.Set(objectVertexShader); ctx.PixelShader.Set(objectPixelShader);
        }
        if (camoShellPass) { camoShellPass = false; ctx.PixelShader.SetShaderResource(17, null); var fcBack = FrameFor(currentCamera < 0 ? 0 : currentCamera); ctx.UpdateSubresource(ref fcBack, frameConstants); }
        ctx.VertexShader.SetShaderResource(0, null); ctx.Rasterizer.State = cullBack; ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
        if (cameraChanged && currentCamera != 0) { var fc = FrameFor(0); ctx.UpdateSubresource(ref fc, frameConstants); }
        return drawn;
    }
    // three's WebGLState.setBlending for the material's blending / premultipliedAlpha / custom factors (constants 200-214,
    // equations 100-104), one D3D blend state per distinct input set (applied to both targets, as WebGL does).
    // The camouflage shell material (native-camo.js: transparent, NormalBlending, depth test without write).
    private static BlendState CamoBlendState(Device dev) { var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.IsBlendEnabled = true; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add; t.SourceBlend = BlendOption.SourceAlpha; t.DestinationBlend = BlendOption.InverseSourceAlpha; t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.InverseSourceAlpha; desc.RenderTarget[1] = desc.RenderTarget[0]; desc.IndependentBlendEnable = true; return new BlendState(dev, desc); }
    // A blended draw writes no receiver normal (MRT2 masked; MRT1 blends as MRT0): native surface 20 holds opaque entries only.
    private static void MaskNormalTarget(ref BlendStateDescription d) { d.IndependentBlendEnable = true; d.RenderTarget[1] = d.RenderTarget[0]; d.RenderTarget[2].IsBlendEnabled = false; d.RenderTarget[2].RenderTargetWriteMask = 0; }
    private static DepthStencilState CamoDepthState(Device dev) => new DepthStencilState(dev, new DepthStencilStateDescription { IsDepthEnabled = true, DepthWriteMask = DepthWriteMask.Zero, DepthComparison = Comparison.LessEqual, IsStencilEnabled = false });
    // Particle rows (packet section 13, slice/native-view-objects.js setParticleSystems): the browser's particle-rows systems drawn as instanced
    // quads after the view's objects, with three's sprite vertex math and the native particle fragment (native-particle-material.js), the
    // systems ordered as three's transparent sort orders the row objects (renderOrder, then the native key: far to near by the origin moved
    // along the camera forward by the sort bias; particle-rows.js particleRowSortDepth). Depth is tested without writes against the view's
    // depth through its read-only view so the soft-depth option can read the same depth. Output: the 'emissive' scene-radiance contract
    // (ldr = rgb x alternate exposure x exposure, hdr = ldr / range); multiply (blend 2) writes its factor to both targets.
    // phase 0: the world systems; 1: the first-person ones (header word 27), drawn after the world transparents and the patchy fog.
    private void DrawParticles(DeviceContext ctx, ObjectStore store, ObjectFrame frame, Scene? s, ViewParams vp, ref int systemsDrawn, ref int rowsDrawn, int phase, IReadOnlyList<int>? only = null)
    {
        if (frame.ParticleCount == 0 || particleVertexShader == null || particleLayout == null || device == null || depthReadView == null) return;
        if (phase == 1) { bool any = false; for (int i = 0; i < frame.ParticleCount && !any; i++) any = frame.Particles[i].Header[27] > 0 && frame.Particles[i].Count > 0; if (!any) return; }
        UploadParticleRows(ctx, store, frame); DrawParticleSystems(ctx, store, frame, s, vp, ref systemsDrawn, ref rowsDrawn, phase, only);
    }
    // The frame's rows, uploaded once per packet (every view reads the same instance buffer; the view transform is applied in the shader).
    private void UploadParticleRows(DeviceContext ctx, ObjectStore store, ObjectFrame frame)
    {
        var dev = device!;
        if (particleUploadedSequence != frame.Sequence || particleUploadedStore != store)
        {
            int total = 0; for (int i = 0; i < frame.ParticleCount; i++) total += frame.Particles[i].Count;
            if (total > particleInstanceCapacity || particleInstances == null) { particleInstances?.Dispose(); particleInstanceCapacity = Math.Max(total, Math.Max(1024, particleInstanceCapacity * 2)); particleInstances = new Buffer(dev, particleInstanceCapacity * 144, ResourceUsage.Dynamic, BindFlags.VertexBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0); }
            var box = ctx.MapSubresource(particleInstances, 0, MapMode.WriteDiscard, MapFlags.None);
            try { int at = 0; for (int i = 0; i < frame.ParticleCount; i++) { var rec = frame.Particles[i]; if (rec.Count > 0) Marshal.Copy(rec.Rows, 0, box.DataPointer + at * 144, rec.Count * 36); at += rec.Count; } } finally { ctx.UnmapSubresource(particleInstances, 0); }
            particleUploadedSequence = frame.Sequence; particleUploadedStore = store;
        }
    }
    // Reused per call (the draw thread only): the systems' draw order, and each system's first row in the packet's instance buffer.
    private readonly List<(float renderOrder, float z, int index, int first)> particleOrder = new();
    private int[] particleFirsts = Array.Empty<int>(); private long particleFirstsSequence = -1; private ObjectFrame? particleFirstsFrame;
    private int[] ParticleFirsts(ObjectFrame frame)
    {
        if (particleFirstsSequence == frame.Sequence && ReferenceEquals(particleFirstsFrame, frame) && particleFirsts.Length >= frame.ParticleCount) return particleFirsts;
        if (particleFirsts.Length < frame.ParticleCount) particleFirsts = new int[Math.Max(frame.ParticleCount, particleFirsts.Length * 2)];
        for (int i = 0, first = 0; i < frame.ParticleCount; i++) { particleFirsts[i] = first; first += frame.Particles[i].Count; }
        particleFirstsSequence = frame.Sequence; particleFirstsFrame = frame; return particleFirsts;
    }
    private void DrawParticleSystems(DeviceContext ctx, ObjectStore store, ObjectFrame frame, Scene? s, ViewParams vp, ref int systemsDrawn, ref int rowsDrawn, int phase, IReadOnlyList<int>? only = null)
    {
        var dev = device!;
        // Order: renderOrder, then far to near by the native sort key (NDC z of origin + forward x bias), index last (three's stable sort).
        var viewProjection = vp.View * vp.Projection; var forward = -Vector3.Normalize(new Vector3(vp.View.M13, vp.View.M23, vp.View.M33));
        // only (DrawTransparents' run): those systems in the given order, built for the run's systems alone (12-04 latency fix: a
        // sorted transparent list splits the particles into many runs, and building every system's entry per run made the
        // particle cost runs x systems per view). The row offsets come from one prefix per packet.
        var order = particleOrder; order.Clear();
        if (only != null)
        {
            var firsts = ParticleFirsts(frame);
            foreach (int i in only) { if (i < 0 || i >= frame.ParticleCount) continue; var h = frame.Particles[i].Header; var p = new Vector3(h[20], h[21], h[22]) + forward * h[23]; var clip = Vector4.Transform(new Vector4(p, 1), viewProjection); order.Add((h[24], clip.W != 0 ? clip.Z / clip.W : 0, i, firsts[i])); }
        }
        else for (int i = 0, first = 0; i < frame.ParticleCount; i++) { var h = frame.Particles[i].Header; var p = new Vector3(h[20], h[21], h[22]) + forward * h[23]; var clip = Vector4.Transform(new Vector4(p, 1), viewProjection); order.Add((h[24], clip.W != 0 ? clip.Z / clip.W : 0, i, first)); first += frame.Particles[i].Count; }
        // First-person systems after every world system (the foreground pass follows the world pass, first-person-foreground-pass.js).
        if (only == null) order.Sort((a, b) => (frame.Particles[a.index].Header[27] > 0) != (frame.Particles[b.index].Header[27] > 0) ? (frame.Particles[a.index].Header[27] > 0 ? 1 : -1) : a.renderOrder != b.renderOrder ? a.renderOrder.CompareTo(b.renderOrder) : b.z != a.z ? b.z.CompareTo(a.z) : a.index.CompareTo(b.index));
        var fc = new FrameConstants { View = vp.View, Projection = vp.Projection, EyeExposure = new Vector4(vp.Eye, ViewExposure(vp)), LightRanges = s?.LightRanges ?? Vector4.Zero, Lighting = new Vector4(s?.IntensityRange ?? 0, s?.HasLighting == true ? 1 : 0, post.HdrScale, ViewAlternate(vp)), Ablate = new Vector4(AblateMask, 0, 1f / Math.Max(1, width), 1f / Math.Max(1, height)) };
        ctx.UpdateSubresource(ref fc, frameConstants);
        ctx.OutputMerger.SetRenderTargets(depthReadView, sceneLdrView, sceneHdrView);
        ctx.InputAssembler.InputLayout = particleLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(particleQuad, 20, 0), new VertexBufferBinding(particleInstances, 144, 0));
        ctx.InputAssembler.SetIndexBuffer(particleQuadIndex, Format.R16_UInt, 0);
        ctx.VertexShader.Set(particleVertexShader); ctx.PixelShader.Set(particlePixelShader);
        ctx.VertexShader.SetConstantBuffer(0, frameConstants); ctx.PixelShader.SetConstantBuffer(0, frameConstants); ctx.VertexShader.SetConstantBuffer(1, particleConstants); ctx.PixelShader.SetConstantBuffer(1, particleConstants);
        ctx.PixelShader.SetSampler(0, linearClamp); ctx.PixelShader.SetSampler(1, effectWrap); ctx.PixelShader.SetShaderResource(3, depthResource);
        ctx.Rasterizer.State = cullNone; ctx.OutputMerger.SetDepthStencilState(depthReadOnly);
        var constants = new float[72]; int boundCamera = 0; bool modelBound = false, particleDepthWrites = false;
        foreach (var o in order)
        {
            var rec = frame.Particles[o.index]; var h = rec.Header; if (rec.Count == 0) continue;
            // Distortion rows (flag 4096) write the distortion buffer instead (DrawDistortion), never colour.
            if (((int)h[6] & 4096) != 0) continue;
            if (steadyDraw && ((int)h[6] & 131072) == 0) continue;
            // First-person systems (header word 27: the packet's foreground camera slot, native-view-objects.js setParticleSystems cameraFor):
            // the main view only, under that camera (the browser draws them in its foreground pass with the squished projection).
            int cam = (int)h[27]; if ((cam > 0) != (phase == 1) || (cam > 0 && (!vp.Main || cam >= frame.CameraCount))) continue;
            // Header word 79 (native-view-objects.js setParticleSystems): the actor whose body the system belongs to (id + 1). A view
            // that hides that body (a tile's own player, HideActors) skips it; negative = the main view hides that body too.
            int bodyOwner = (int)h[79]; bool ownFirstPerson = false;
            // 1e6 + actor + 1: never skipped; the view in first person on that actor (the main view's first-person track, a tile's
            // HideActors) draws the system without the near-camera fade (particle_render_hlsl !m_first_person).
            if (bodyOwner >= 1000000) { int actor = bodyOwner - 1000001; ownFirstPerson = vp.Main ? actor == frame.LightMainFirstPerson - 2 : vp.HideActors != null && vp.HideActors.Contains(actor); bodyOwner = 0; }
            if (bodyOwner < 0) { if (vp.Main) continue; bodyOwner = -bodyOwner; }
            if (bodyOwner > 0 && vp.HideActors != null && vp.HideActors.Contains(bodyOwner - 1)) continue;
            if (cam != boundCamera)
            {
                boundCamera = cam; var pc = fc;
                if (cam > 0) { var c = frame.Cameras[cam]; var vf = new float[16]; var pf = new float[16]; Array.Copy(c, 0, vf, 0, 16); Array.Copy(c, 16, pf, 0, 16); pc.View = new Matrix(vf); pc.Projection = new Matrix(pf); }
                ctx.UpdateSubresource(ref pc, frameConstants);
            }
            // A system whose base texture has not loaded yet waits (a white stand-in quad would flash).
            if (!store.Textures.TryGetValue((int)h[1], out var t0)) continue;
            Array.Copy(h, 12, constants, 0, 8); constants[8] = h[9]; constants[9] = h[10]; constants[10] = h[11]; constants[11] = h[8]; constants[12] = h[5]; constants[13] = h[6]; constants[14] = h[7]; constants[15] = h[4]; constants[16] = h[25]; constants[17] = h[26]; constants[18] = ownFirstPerson ? 1 : 0; constants[19] = 0; Array.Copy(h, 28, constants, 20, 40); Array.Copy(h, 69, constants, 60, 4);
            // Model rows (header word 6 flag 512): the particle model's geometry (word 68, a section 1 object geometry) instead of the quad.
            bool model = ((int)h[6] & 512) != 0; ObjectGeometry? mg = null;
            if (model && (!store.Geometries.TryGetValue((int)h[68], out mg) || mg.Index == null || mg.Position == null || mg.Normal == null || mg.Uv == null || particleModelVertexShader == null || particleModelLayout == null)) { store.MissingGeometries++; continue; }
            var box = ctx.MapSubresource(particleConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(constants, 0, box.DataPointer, 72); } finally { ctx.UnmapSubresource(particleConstants, 0); }
            ctx.PixelShader.SetShaderResource(0, t0); ctx.PixelShader.SetShaderResource(1, store.Textures.TryGetValue((int)h[2], out var t1) ? t1 : t0); ctx.PixelShader.SetShaderResource(2, store.Textures.TryGetValue((int)h[3], out var t2) ? t2 : t0);
            ctx.OutputMerger.SetBlendState(ParticleBlendState(dev, (int)h[4], ((int)h[6] & 16) != 0));
            // Opaque particles (blend 0: shell casings) write depth, so the depth buffer cannot be read by the shader meanwhile.
            bool opaque = (int)h[4] == 0;
            if (opaque != particleDepthWrites)
            {
                particleDepthWrites = opaque; ctx.PixelShader.SetShaderResource(3, null);
                ctx.OutputMerger.SetRenderTargets(opaque ? depthView : depthReadView, sceneLdrView, sceneHdrView); ctx.OutputMerger.SetDepthStencilState(opaque ? depthState : depthReadOnly);
                if (!opaque) ctx.PixelShader.SetShaderResource(3, depthResource);
            }
            if (model)
            {
                ctx.InputAssembler.InputLayout = particleModelLayout; ctx.VertexShader.Set(particleModelVertexShader);
                ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(mg!.Position!, 12, 0), new VertexBufferBinding(mg.Normal!, 12, 0), new VertexBufferBinding(mg.Uv!, 8, 0), new VertexBufferBinding(particleInstances, 144, 0));
                ctx.InputAssembler.SetIndexBuffer(mg.Index, Format.R32_UInt, 0);
                // Single-sided models (row flag 2048: appearance flag 512 clear, three FrontSide) cull back faces as the object pass does.
                ctx.Rasterizer.State = ((int)h[6] & 2048) != 0 ? cullBack : cullNone; modelBound = true;
                ctx.DrawIndexedInstanced(mg.IndexCount, rec.Count, 0, 0, o.first); systemsDrawn++; rowsDrawn += rec.Count; ParticleModelRowsDrawn += rec.Count;
                continue;
            }
            if (modelBound)
            {
                modelBound = false; ctx.InputAssembler.InputLayout = particleLayout; ctx.VertexShader.Set(particleVertexShader); ctx.Rasterizer.State = cullNone;
                ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(particleQuad, 20, 0), new VertexBufferBinding(particleInstances, 144, 0));
                ctx.InputAssembler.SetIndexBuffer(particleQuadIndex, Format.R16_UInt, 0);
            }
            ctx.DrawIndexedInstanced(6, rec.Count, 0, 0, o.first); systemsDrawn++; rowsDrawn += rec.Count;
        }
        ctx.PixelShader.SetShaderResource(3, null); ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView);
        ctx.Rasterizer.State = cullBack; ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
    }
    // Effect meshes of the tick (section 16) in this view: decals (renderOrder < 0) after the shadows, the rest before the particles. One
    // vertex buffer per packet; per mesh its header as the cbuffer, its textures and samplers (repeat for wrapping textures), its blend and
    // raster state (three's two-pass double-sided transparent: back faces, then front faces; the decals' polygon offset -1 / -4).
    // Lens flares (tag_test 1408FB510, the browser's lens-flares.js draw) from the page's plan (lens-flares.js plan, post.lensFlares): per
    // reflection a fan quad, ONE / ONE into the scene LDR only (drawBuffers [LDR, NONE]), no depth, no cull; then, once per plan, the
    // occlusion boxes (1408FB760) against the view's depth (LEQUAL, no writes, no colour), one D3D11 occlusion query per box. The
    // queries are read on later frames without flushing and their pixel counts go back to the page (Snapshot lensFlares), which
    // applies them to the next frame's flare opacity as native reads the previous frame's query (1408FB648).
    // Motion blur (distortion_apply with use_motion_blur, tag_test 1408D5890 / halo3.dll 18028D724; the browser's halo3-postprocess.js
    // motionBlur). The page decides the gate and the constants per frame (local-scene.js applyMotionBlur planOnly: MCC MotionBlur flag,
    // camera gate, rasg taps / max / scale / falloff, dt ratio, damage response, crosshair). The matrices are this view's: the
    // view-projection with D3D depth (z = (z_gl + w) / 2, what its depth buffer holds) at each new page frame, the previous one's kept.
    private bool MotionBlurReady(ViewParams vp)
    {
        var p = post; if (p.BlurSeq < 0) { blurHaveCurrent = blurHavePrevious = false; blurSeq = -1; return false; }
        if (p.BlurSeq != blurSeq) { blurSeq = p.BlurSeq; blurPrevious = blurCurrent; blurHavePrevious = blurHaveCurrent; blurCurrent = D3DViewProjection(vp); blurHaveCurrent = true; }
        return p.BlurActive && blurHavePrevious && blurVertexShader != null && blurPixelShader != null && staticAlphaShader != null && blurConstants != null && alphaOnlyBlend != null && depthResource != null && sceneLdr != null && sceneLdrView != null && vp.W > 0 && vp.H > 0;
    }
    private static Matrix D3DViewProjection(ViewParams vp) { var m = vp.View * vp.Projection; m.M13 = (m.M13 + m.M14) * 0.5f; m.M23 = (m.M23 + m.M24) * 0.5f; m.M33 = (m.M33 + m.M34) * 0.5f; m.M43 = (m.M43 + m.M44) * 0.5f; return m; }
    // motion_blur_static (blend mode 11: colour ONE / ZERO, alpha BLEND_FACTOR 0): every world-opaque pixel stores LDR alpha 0.
    private void MotionBlurStaticAlpha(DeviceContext ctx, ViewParams vp)
    {
        ctx.OutputMerger.SetRenderTargets(null, sceneLdrView); ctx.OutputMerger.SetBlendState(alphaOnlyBlend); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
        ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1); ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(blurVertexShader); ctx.PixelShader.Set(staticAlphaShader); ctx.Draw(3, 0);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.Rasterizer.State = cullBack;
    }
    // The blur: the scene LDR copied, then each view pixel resolved from the copy and the depth (alpha 0 out; the HDR range untouched).
    private void ApplyMotionBlur(DeviceContext ctx, ViewParams vp)
    {
        var dev = device; if (dev == null || sceneLdr == null || sceneLdrView == null || blurConstants == null || depthResource == null) return;
        var desc = CopySceneLdr(ctx, dev);
        var p = post; var c = new float[56];
        Matrix.Invert(D3DViewProjection(vp)).ToArray().CopyTo(c, 0); blurPrevious.ToArray().CopyTo(c, 16);
        c[32] = p.BlurMisc.X; c[33] = p.BlurMisc.Y; c[34] = p.BlurMisc.Z; c[35] = p.BlurMisc.W; c[36] = p.BlurMaxScale.X; c[37] = p.BlurMaxScale.Y; c[38] = p.BlurMaxScale.Z; c[39] = p.BlurMaxScale.W;
        c[40] = p.BlurCrosshair.X; c[41] = p.BlurCrosshair.Y; c[44] = vp.X; c[45] = vp.Y; c[46] = vp.W; c[47] = vp.H; c[48] = desc.Width; c[49] = desc.Height; c[50] = 1f / desc.Width; c[51] = 1f / desc.Height; c[52] = p.BlurTaps; c[53] = distortionDrawn ? 1 : 0;
        var box = ctx.MapSubresource(blurConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(c, 0, box.DataPointer, c.Length); } finally { ctx.UnmapSubresource(blurConstants, 0); }
        ctx.OutputMerger.SetRenderTargets(null, sceneLdrView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
        ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1); ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(blurVertexShader); ctx.PixelShader.Set(blurPixelShader); ctx.PixelShader.SetConstantBuffer(1, blurConstants);
        ctx.PixelShader.SetShaderResource(0, blurSourceView); ctx.PixelShader.SetShaderResource(1, depthResource); ctx.PixelShader.SetShaderResource(2, distortionDrawn ? distortResource : null); ctx.PixelShader.SetSampler(0, linearClamp);
        ctx.Draw(3, 0); MotionBlurApplied = 1; if (distortionDrawn) DistortionApplied++;
        ctx.PixelShader.SetShaderResource(0, null); ctx.PixelShader.SetShaderResource(1, null); ctx.PixelShader.SetShaderResource(2, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.Rasterizer.State = cullBack;
    }
    // The scene LDR copied into blurSource (the blur / displacement read the copy while writing the scene).
    private Texture2DDescription CopySceneLdr(DeviceContext ctx, Device dev)
    {
        var desc = sceneLdr!.Description;
        if (blurSource == null || blurSource.Description.Width != desc.Width || blurSource.Description.Height != desc.Height || blurSource.Description.Format != desc.Format)
        {
            blurSourceView?.Dispose(); blurSource?.Dispose();
            blurSource = new Texture2D(dev, new Texture2DDescription { Width = desc.Width, Height = desc.Height, MipLevels = 1, ArraySize = 1, Format = desc.Format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.ShaderResource, CpuAccessFlags = CpuAccessFlags.None, OptionFlags = ResourceOptionFlags.None });
            blurSourceView = new ShaderResourceView(dev, blurSource);
        }
        ctx.CopyResource(sceneLdr, blurSource); return desc;
    }
    // Distortion particles (halo3.dll: the distortion category drawn additively into the distortion buffer after the world transparents,
    // then distortion_apply / displacement_motion_blur before the first-person draws). Here the view's world distortion rows (flag 4096,
    // model rows: the bubble shield's shield_sphere shell) through DistortVS / DistortPS into an RG16F target cleared to 0 (native
    // biases its buffer by 128 / 255; the offset is the same), depth read-only. Returns whether any row was drawn (distortionDrawn).
    private bool DrawDistortion(DeviceContext ctx, ObjectStore store, ObjectFrame frame, ViewParams vp)
    {
        distortionDrawn = false;
        if (frame.ParticleCount == 0 || distortVertexShader == null || distortPixelShader == null || distortBlend == null || particleModelLayout == null || particleConstants == null || device == null || depthReadView == null || depthResource == null || sceneLdr == null || vp.W < 1 || vp.H < 1) return false;
        // Model rows (flag 512: the bubble shield shell) in the world only; sprite rows (impact effects' distortion rings) in the world and,
        // for the main view, under their first-person camera (header word 27).
        bool any = false; for (int i = 0; i < frame.ParticleCount && !any; i++) { var hh = frame.Particles[i].Header; int ff = (int)hh[6]; any = frame.Particles[i].Count > 0 && (ff & 4096) != 0 && ((ff & 512) != 0 ? hh[27] <= 0 : hh[27] <= 0 || (vp.Main && hh[27] < frame.CameraCount)); }
        if (!any) return false;
        var dev = device; UploadParticleRows(ctx, store, frame);
        var sd = sceneLdr.Description;
        if (distortTarget == null || distortTarget.Description.Width != sd.Width || distortTarget.Description.Height != sd.Height)
        {
            distortResource?.Dispose(); distortTargetView?.Dispose(); distortTarget?.Dispose();
            distortTarget = new Texture2D(dev, new Texture2DDescription { Width = sd.Width, Height = sd.Height, MipLevels = 1, ArraySize = 1, Format = Format.R16G16_Float, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.RenderTarget | BindFlags.ShaderResource });
            distortTargetView = new RenderTargetView(dev, distortTarget); distortResource = new ShaderResourceView(dev, distortTarget);
        }
        ctx.ClearRenderTargetView(distortTargetView, new Color4(0, 0, 0, 0));
        var fc = new FrameConstants { View = vp.View, Projection = vp.Projection, EyeExposure = new Vector4(vp.Eye, ViewExposure(vp)), Ablate = new Vector4(AblateMask, 0, 1f / Math.Max(1, width), 1f / Math.Max(1, height)) };
        ctx.UpdateSubresource(ref fc, frameConstants);
        ctx.OutputMerger.SetRenderTargets(depthReadView, distortTargetView); ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
        ctx.OutputMerger.SetBlendState(distortBlend); ctx.OutputMerger.SetDepthStencilState(depthReadOnly);
        ctx.InputAssembler.InputLayout = particleModelLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(distortVertexShader); ctx.PixelShader.Set(distortPixelShader);
        ctx.VertexShader.SetConstantBuffer(0, frameConstants); ctx.PixelShader.SetConstantBuffer(0, frameConstants); ctx.VertexShader.SetConstantBuffer(1, particleConstants); ctx.PixelShader.SetConstantBuffer(1, particleConstants);
        ctx.PixelShader.SetSampler(0, linearClamp); ctx.PixelShader.SetSampler(1, effectWrap); ctx.PixelShader.SetShaderResource(3, depthResource);
        var constants = new float[72]; int rows = 0;
        for (int i = 0, first = 0; i < frame.ParticleCount; first += frame.Particles[i].Count, i++)
        {
            var rec = frame.Particles[i]; var h = rec.Header;
            if (rec.Count == 0 || ((int)h[6] & 4096) == 0) continue;
            if (!store.Textures.TryGetValue((int)h[1], out var t0)) continue;
            if (((int)h[6] & 512) == 0)
            {
                // A sprite row system: the quad under the world camera, or under its first-person camera without the world depth.
                int cam = (int)h[27]; if (distortSpriteVertexShader == null || particleLayout == null || particleQuad == null || particleQuadIndex == null || (cam > 0 && (!vp.Main || cam >= frame.CameraCount))) continue;
                var sc = fc; if (cam > 0) { var c = frame.Cameras[cam]; var vf = new float[16]; var pf = new float[16]; Array.Copy(c, 0, vf, 0, 16); Array.Copy(c, 16, pf, 0, 16); sc.View = new Matrix(vf); sc.Projection = new Matrix(pf); }
                ctx.UpdateSubresource(ref sc, frameConstants);
                Array.Copy(h, 12, constants, 0, 8); constants[11] = h[8]; constants[12] = h[5]; constants[13] = h[6]; constants[14] = h[7]; constants[15] = h[4]; constants[16] = h[25]; constants[17] = h[26];
                Array.Copy(h, 69, constants, 60, 4); constants[18] = 0; constants[64] = h[73]; constants[65] = h[74]; constants[66] = h[75]; constants[67] = h[76];
                constants[68] = 1f / vp.W; constants[69] = 1f / vp.H; constants[70] = vp.H; constants[71] = (h[77] > 0 ? 1 : 0) + ((int)h[78] == 1 ? 2 : 0) + (cam > 0 ? 4 : 0);
                var sbox = ctx.MapSubresource(particleConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(constants, 0, sbox.DataPointer, 72); } finally { ctx.UnmapSubresource(particleConstants, 0); }
                ctx.PixelShader.SetShaderResource(0, t0);
                ctx.InputAssembler.InputLayout = particleLayout; ctx.VertexShader.Set(distortSpriteVertexShader);
                ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(particleQuad, 20, 0), new VertexBufferBinding(particleInstances, 144, 0));
                ctx.InputAssembler.SetIndexBuffer(particleQuadIndex, Format.R16_UInt, 0);
                ctx.Rasterizer.State = cullNone; ctx.OutputMerger.SetDepthStencilState(cam > 0 && flareNoDepth != null ? flareNoDepth : depthReadOnly);
                ctx.DrawIndexedInstanced(6, rec.Count, 0, 0, first); rows += rec.Count; SpriteDistortionRows += rec.Count;
                ctx.InputAssembler.InputLayout = particleModelLayout; ctx.VertexShader.Set(distortVertexShader); ctx.OutputMerger.SetDepthStencilState(depthReadOnly);
                if (cam > 0) ctx.UpdateSubresource(ref fc, frameConstants);
                continue;
            }
            if (h[27] > 0) continue;
            if (!store.Geometries.TryGetValue((int)h[68], out var mg) || mg.Index == null || mg.Position == null || mg.Normal == null || mg.Uv == null) { store.MissingGeometries++; continue; }
            Array.Copy(h, 12, constants, 0, 8); constants[11] = h[8]; constants[12] = h[5]; constants[13] = h[6]; constants[14] = h[7]; constants[15] = h[4]; constants[16] = h[25]; constants[17] = h[26];
            Array.Copy(h, 69, constants, 60, 4); constants[64] = h[73]; constants[65] = h[74]; constants[66] = h[75]; constants[67] = h[76];
            constants[68] = 1f / vp.W; constants[69] = 1f / vp.H; constants[70] = vp.H; constants[71] = 0;
            var box = ctx.MapSubresource(particleConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(constants, 0, box.DataPointer, 72); } finally { ctx.UnmapSubresource(particleConstants, 0); }
            ctx.PixelShader.SetShaderResource(0, t0);
            ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(mg.Position, 12, 0), new VertexBufferBinding(mg.Normal, 12, 0), new VertexBufferBinding(mg.Uv, 8, 0), new VertexBufferBinding(particleInstances, 144, 0));
            ctx.InputAssembler.SetIndexBuffer(mg.Index, Format.R32_UInt, 0);
            ctx.Rasterizer.State = ((int)h[6] & 2048) != 0 ? cullBack : cullNone;
            ctx.DrawIndexedInstanced(mg.IndexCount, rec.Count, 0, 0, first); rows += rec.Count;
        }
        ctx.PixelShader.SetShaderResource(3, null); ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView);
        ctx.Rasterizer.State = cullBack; ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
        DistortionRowsDrawn += rows; distortionDrawn = rows > 0; return distortionDrawn;
    }
    // distortion_apply without motion blur: the scene LDR copy displaced by the offsets over the view (Displace), untouched pixels kept.
    private void ApplyDistortion(DeviceContext ctx, ViewParams vp)
    {
        var dev = device; if (dev == null || !distortionDrawn || sceneLdr == null || sceneLdrView == null || blurConstants == null || blurVertexShader == null || displacePixelShader == null || distortResource == null) return;
        var desc = CopySceneLdr(ctx, dev); var c = new float[56];
        c[44] = vp.X; c[45] = vp.Y; c[46] = vp.W; c[47] = vp.H; c[48] = desc.Width; c[49] = desc.Height; c[50] = 1f / desc.Width; c[51] = 1f / desc.Height; c[53] = 1;
        var box = ctx.MapSubresource(blurConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(c, 0, box.DataPointer, c.Length); } finally { ctx.UnmapSubresource(blurConstants, 0); }
        ctx.OutputMerger.SetRenderTargets(null, sceneLdrView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
        ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1); ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(blurVertexShader); ctx.PixelShader.Set(displacePixelShader); ctx.PixelShader.SetConstantBuffer(1, blurConstants);
        ctx.PixelShader.SetShaderResource(0, blurSourceView); ctx.PixelShader.SetShaderResource(2, distortResource); ctx.PixelShader.SetSampler(0, linearClamp);
        ctx.Draw(3, 0); DistortionApplied++;
        ctx.PixelShader.SetShaderResource(0, null); ctx.PixelShader.SetShaderResource(2, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.Rasterizer.State = cullBack;
    }
    // Patchy fog (patchy_fog_hlsl default_ps, the browser's halo3-patchy-fog.js pass): a world transparent (layer 2) after the world's
    // transparents and before the first-person ones; full-view quad, ONE / ONE_MINUS_SRC_ALPHA into both scene targets, no depth test.
    // The page sends the frame's constants (local-scene.js drawPatchyFog planOnly, 23 float4: eye, forward, texcoord basis, attenuation,
    // fade 0/1, depths 0/1, 8 sheet transforms, the 7 atmosphere constants); the scene depth is this view's, unprojected with its matrices.
    private void DrawPatchyFog(DeviceContext ctx, Scene? s, ViewParams vp)
    {
        // The main view reads the frame's plan (post); a tile its own (vp.PatchyFog). The count covers every view of one frame.
        if (fogCountFrame != Frames) { fogCountFrame = Frames; PatchyFogDraws = 0; } var f = vp.Main ? post.PatchyFog : vp.PatchyFog ?? Array.Empty<float>(); if (f.Length < 92 || s?.PatchyFogNoise == null || fogVertexShader == null || fogPixelShader == null || fogConstants == null || depthResource == null || sceneLdrView == null || sceneHdrView == null || vp.W < 1 || vp.H < 1) return;
        var c = new float[116]; Matrix.Invert(vp.View * vp.Projection).ToArray().CopyTo(c, 0);
        c[16] = vp.X; c[17] = vp.Y; c[18] = vp.W; c[19] = vp.H; c[20] = ViewExposure(vp); c[21] = post.HdrScale; c[22] = 1; Array.Copy(f, 0, c, 24, 92);
        var box = ctx.MapSubresource(fogConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(c, 0, box.DataPointer, c.Length); } finally { ctx.UnmapSubresource(fogConstants, 0); }
        ctx.OutputMerger.SetRenderTargets(null, sceneLdrView, sceneHdrView); ctx.OutputMerger.SetBlendState(fogBlend); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
        ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
        ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(fogVertexShader); ctx.PixelShader.Set(fogPixelShader); ctx.VertexShader.SetConstantBuffer(1, fogConstants); ctx.PixelShader.SetConstantBuffer(1, fogConstants);
        ctx.PixelShader.SetShaderResource(0, s.PatchyFogNoise); ctx.PixelShader.SetShaderResource(1, depthResource); ctx.PixelShader.SetSampler(0, effectWrap);
        ctx.Draw(6, 0); PatchyFogDraws++;
        ctx.PixelShader.SetShaderResource(0, null); ctx.PixelShader.SetShaderResource(1, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.Rasterizer.State = cullBack;
    }
    // Presence heatmap ("renderer-heat"): the page sends the volume while its heatmap is on in the 3D orbit view and clears it otherwise.
    private sealed class HeatVolume { public int X, Y, Z; public byte[] Values = Array.Empty<byte>(); public float[] Origin = new float[3], Extent = new float[3]; public float[] Ramp = new float[20]; }
    private HeatVolume? heatPending, heatShown; private bool heatChanged; private Texture3D? heatTexture; private ShaderResourceView? heatView; private PixelShader? heatPixelShader; private Buffer? heatConstants; private BlendState? heatBlend;
    public int HeatDraws; public string? HeatError;
    public object SetHeat(int x, int y, int z, byte[] values, float[] origin, float[] extent, float[] ramp)
    {
        if (x < 1 || y < 1 || z < 1 || x > 512 || y > 512 || z > 512 || values.Length != (long)x * y * z) throw new ArgumentException("Heat volume size does not match its data");
        if (origin.Length != 3 || extent.Length != 3 || ramp.Length != 15 || extent.Any(v => !(v > 0))) throw new ArgumentException("Heat volume bounds or colours are not valid");
        var h = new HeatVolume { X = x, Y = y, Z = z, Values = values, Origin = origin, Extent = extent };
        // sRGB colours to the linear values the sRGB scene targets take.
        for (int i = 0; i < 5; i++) for (int c = 0; c < 3; c++) h.Ramp[i * 4 + c] = (float)Math.Pow(ramp[i * 3 + c] / 255.0, 2.2);
        lock (gate) { heatPending = h; heatChanged = true; } Invalidate(); return new { x, y, z };
    }
    public void ClearHeat() { lock (gate) { heatPending = null; heatChanged = true; } Invalidate(); }
    private void DrawHeat(DeviceContext ctx, ViewParams vp)
    {
        var dev = device; if (dev == null) return;
        lock (gate)
        {
            if (heatChanged)
            {
                heatChanged = false; heatShown = heatPending; heatView?.Dispose(); heatView = null; heatTexture?.Dispose(); heatTexture = null;
            }
        }
        var h = heatShown; if (h == null || heatPixelShader == null || heatConstants == null || heatBlend == null || fogVertexShader == null || flareNoDepth == null || depthResource == null || normalResource == null || camoScene == null || sceneLdr == null || sceneLdrView == null || sceneHdrView == null || vp.W < 1 || vp.H < 1) return;
        if (heatView == null)
        {
            var handle = GCHandle.Alloc(h.Values, GCHandleType.Pinned);
            try
            {
                heatTexture = new Texture3D(dev, new Texture3DDescription { Width = h.X, Height = h.Y, Depth = h.Z, MipLevels = 1, Format = Format.R8_UNorm, Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(handle.AddrOfPinnedObject(), h.X, h.X * h.Y) });
                heatView = new ShaderResourceView(dev, heatTexture);
            }
            finally { handle.Free(); }
        }
        var c = new float[48]; Matrix.Invert(vp.View * vp.Projection).ToArray().CopyTo(c, 0);
        c[16] = vp.X; c[17] = vp.Y; c[18] = vp.W; c[19] = vp.H; Array.Copy(h.Origin, 0, c, 20, 3); c[23] = post.HdrScale; Array.Copy(h.Extent, 0, c, 24, 3); c[27] = 0.72f; Array.Copy(h.Ramp, 0, c, 28, 20);
        var box = ctx.MapSubresource(heatConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(c, 0, box.DataPointer, c.Length); } finally { ctx.UnmapSubresource(heatConstants, 0); }
        ctx.OutputMerger.SetRenderTargets(null, sceneLdrView, sceneHdrView); ctx.CopyResource(sceneLdr, camoScene);
        ctx.OutputMerger.SetBlendState(heatBlend); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
        ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
        ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        // The patchy fog VS covers the viewport from SV_VertexID (its other outputs unused by this PS).
        ctx.VertexShader.Set(fogVertexShader); ctx.PixelShader.Set(heatPixelShader); ctx.VertexShader.SetConstantBuffer(1, heatConstants); ctx.PixelShader.SetConstantBuffer(1, heatConstants);
        ctx.PixelShader.SetShaderResource(0, depthResource); ctx.PixelShader.SetShaderResource(1, normalResource); ctx.PixelShader.SetShaderResource(2, camoSceneResource); ctx.PixelShader.SetShaderResource(3, heatView); ctx.PixelShader.SetSampler(0, linearClamp);
        ctx.Draw(6, 0); HeatDraws++;
        for (int k = 0; k < 4; k++) ctx.PixelShader.SetShaderResource(k, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.Rasterizer.State = cullBack;
    }
    // Spawn influence ("renderer-influence"): the page sends the zones around living players and recent deaths while the overlay is on in the
    // 3D orbit view, 8 floats each {x, y, z bottom, z top, full radius, falloff radius, kind, 0}, and clears them otherwise.
    public const int InfluenceMax = 96; private float[]? influencePending, influenceShown; private PixelShader? influencePixelShader; private Buffer? influenceConstants;
    public int InfluenceDraws; public string? InfluenceError;
    public object SetInfluence(float[] zones)
    {
        if (zones.Length % 8 != 0 || zones.Length > InfluenceMax * 8 || zones.Any(v => float.IsNaN(v) || float.IsInfinity(v))) throw new ArgumentException("Spawn influence zones are not valid");
        lock (gate) influencePending = zones.Length == 0 ? null : zones; Invalidate(); return new { zones = zones.Length / 8 };
    }
    private void DrawInfluence(DeviceContext ctx, ViewParams vp)
    {
        lock (gate) influenceShown = influencePending;
        var zones = influenceShown; if (zones == null || influencePixelShader == null || influenceConstants == null || heatBlend == null || fogVertexShader == null || flareNoDepth == null || depthResource == null || normalResource == null || camoScene == null || sceneLdr == null || sceneLdrView == null || sceneHdrView == null || vp.W < 1 || vp.H < 1) return;
        var c = new float[24 + InfluenceMax * 8]; Matrix.Invert(vp.View * vp.Projection).ToArray().CopyTo(c, 0);
        c[16] = vp.X; c[17] = vp.Y; c[18] = vp.W; c[19] = vp.H; c[20] = post.HdrScale; c[21] = zones.Length / 8; Array.Copy(zones, 0, c, 24, zones.Length);
        var box = ctx.MapSubresource(influenceConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(c, 0, box.DataPointer, c.Length); } finally { ctx.UnmapSubresource(influenceConstants, 0); }
        ctx.OutputMerger.SetRenderTargets(null, sceneLdrView, sceneHdrView); ctx.CopyResource(sceneLdr, camoScene);
        ctx.OutputMerger.SetBlendState(heatBlend); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
        ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
        ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(fogVertexShader); ctx.PixelShader.Set(influencePixelShader); ctx.VertexShader.SetConstantBuffer(1, influenceConstants); ctx.PixelShader.SetConstantBuffer(1, influenceConstants);
        ctx.PixelShader.SetShaderResource(0, depthResource); ctx.PixelShader.SetShaderResource(1, normalResource); ctx.PixelShader.SetShaderResource(2, camoSceneResource);
        ctx.Draw(6, 0); InfluenceDraws++;
        for (int k = 0; k < 3; k++) ctx.PixelShader.SetShaderResource(k, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.Rasterizer.State = cullBack;
    }
    private void DrawLensFlares(DeviceContext ctx, Scene? s, ViewParams vp)
    {
        // Every view of a frame adds to the counts. The main view reads the frame's plan (post) under key -1; a tile its own plan
        // (vp.Flare*) under its track, with its own queried sequence and result (tileLensFlares in the reply).
        if (flareCountFrame != Frames) { flareCountFrame = Frames; LensFlareDraws = 0; LensFlareTests = 0; }
        if (!ReferenceEquals(s, flareScene)) { flareScene = s; foreach (var b in flareBatches) foreach (var q in b.Queries) flareQueryPool.Push(q); flareBatches.Clear(); flareQueriedSeq = -1; lensFlareResult = null; tileFlareQueried.Clear(); lock (tileFlareResults) tileFlareResults.Clear(); }
        var dev = device; if (dev == null || s == null || flareVertexShader == null || flarePixelShader == null || flareBoxVertexShader == null || flareBoxLayout == null || flareConstants == null || depthReadView == null || sceneLdrView == null) return;
        CollectLensFlareQueries(ctx);
        int key = vp.Main ? -1 : vp.Track; if (!vp.Main && key < 0) return;
        int seq = vp.Main ? post.LensFlareSeq : vp.FlareSeq; float illum = vp.Main ? post.LensFlareIllum : vp.FlareIllum;
        var d = vp.Main ? post.LensFlareDraws : vp.FlareDraws ?? Array.Empty<float>(); var boxes = vp.Main ? post.LensFlareBoxes : vp.FlareBoxes ?? Array.Empty<float>();
        int queried = key == -1 ? flareQueriedSeq : tileFlareQueried.TryGetValue(key, out var tq) ? tq : -1;
        if (d.Length < 22 && (boxes.Length < 14 || seq == queried)) return;
        ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList; ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
        ctx.VertexShader.SetConstantBuffer(1, flareConstants); ctx.PixelShader.SetConstantBuffer(1, flareConstants);
        if (d.Length >= 22)
        {
            ctx.OutputMerger.SetRenderTargets(null, sceneLdrView); ctx.OutputMerger.SetBlendState(flareBlend); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
            ctx.InputAssembler.InputLayout = null; ctx.VertexShader.Set(flareVertexShader); ctx.PixelShader.Set(flarePixelShader); ctx.PixelShader.SetSampler(0, sampler);
            for (int at = 0; at + 22 <= d.Length; at += 22)
            {
                int fi = (int)d[at], ri = (int)d[at + 1];
                if (steadyDraw && fi >= s.StaticLensFlares) continue;
                if (fi < 0 || fi >= s.LensFlareTextures.Length || ri < 0 || ri >= s.LensFlareTextures[fi].Length) continue;
                var srv = s.LensFlareTextures[fi][ri]; if (srv == null) continue;
                // The browser's uniforms: centerRotation, flareScale, originAndOffsetBounds, tintColor (a = 1), modulationFactor
                // (1 - modulation, tint power, brightness, 1 - modulation), legacyFlares, srgbView, illumExposure.
                var fc = new FlareConstants { View = vp.View, Projection = vp.Projection, CenterRotation = new Vector4(d[at + 2], d[at + 3], d[at + 4], 0), FlareScale = new Vector4(d[at + 5], d[at + 6], d[at + 7], d[at + 8]), OriginBounds = new Vector4(d[at + 9], d[at + 10], d[at + 11], d[at + 12]), Tint = new Vector4(d[at + 13], d[at + 14], d[at + 15], 1), Modulation = new Vector4(d[at + 16], d[at + 17], d[at + 18], d[at + 16]), Options = new Vector4(d[at + 19], s.LensFlareSrgb[fi][ri] ? 1 : 0, illum, 0) };
                ctx.UpdateSubresource(ref fc, flareConstants); ctx.PixelShader.SetShaderResource(0, srv);
                ctx.Draw(6, 0); LensFlareDraws++;
                // "Mirror across flare" (1408F9ACC): a second draw of the same quad (the mirror code is commented out in the H3EK HLSL).
                if (d[at + 20] > 0.5f) { ctx.Draw(6, 0); LensFlareDraws++; }
            }
            ctx.PixelShader.SetShaderResource(0, null);
        }
        int keyBatches = 0; foreach (var fb in flareBatches) if (fb.Key == key) keyBatches++;
        if (boxes.Length >= 14 && seq >= 0 && seq != queried && keyBatches < 4)
        {
            if (key == -1) flareQueriedSeq = seq; else tileFlareQueried[key] = seq; int count = boxes.Length / 14;
            if (flareBoxVertices == null || lensFlareBoxCapacity < count) { flareBoxVertices?.Dispose(); lensFlareBoxCapacity = Math.Max(count, Math.Max(32, lensFlareBoxCapacity * 2)); flareBoxVertices = new Buffer(dev, lensFlareBoxCapacity * 6 * 12, ResourceUsage.Dynamic, BindFlags.VertexBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0); }
            // The box's four corners as a fan (0 1 2, 0 2 3), the browser's TRIANGLE_FAN.
            var verts = new float[count * 18]; int[] fan = { 0, 1, 2, 0, 2, 3 };
            for (int b = 0; b < count; b++) for (int k = 0; k < 6; k++) for (int j = 0; j < 3; j++) verts[b * 18 + k * 3 + j] = boxes[b * 14 + 2 + fan[k] * 3 + j];
            var mapped = ctx.MapSubresource(flareBoxVertices, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(verts, 0, mapped.DataPointer, verts.Length); } finally { ctx.UnmapSubresource(flareBoxVertices, 0); }
            var fc = new FlareConstants { View = vp.View, Projection = vp.Projection }; ctx.UpdateSubresource(ref fc, flareConstants);
            ctx.OutputMerger.SetRenderTargets(depthReadView, sceneLdrView); ctx.OutputMerger.SetBlendState(colorMaskNone); ctx.OutputMerger.SetDepthStencilState(depthReadOnly);
            ctx.InputAssembler.InputLayout = flareBoxLayout; ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(flareBoxVertices, 12, 0));
            ctx.VertexShader.Set(flareBoxVertexShader); ctx.PixelShader.Set(null as PixelShader);
            var batch = new FlareBatch { Seq = seq, Key = key };
            for (int b = 0; b < count; b++)
            {
                var q = flareQueryPool.Count > 0 ? flareQueryPool.Pop() : new Query(dev, new QueryDescription { Type = QueryType.Occlusion, Flags = QueryFlags.None });
                ctx.Begin(q); ctx.Draw(6, b * 6); ctx.End(q); batch.Index.Add((int)boxes[b * 14]); batch.Queries.Add(q); LensFlareTests++;
            }
            flareBatches.Add(batch);
        }
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.InputAssembler.InputLayout = null;
    }
    // The tiles' latest occlusion results by track (the reply's tileLensFlares; key = the view's track id), null when none.
    private Dictionary<string, object>? TileFlareResults() { lock (tileFlareResults) { if (tileFlareResults.Count == 0) return null; var copy = new Dictionary<string, object>(); foreach (var kv in tileFlareResults) copy[kv.Key.ToString(System.Globalization.CultureInfo.InvariantCulture)] = kv.Value; return copy; } }
    // The oldest plans' occlusion counts, in order, once every query of a plan is ready ({seq, passed: [state index, pixels, ...]}).
    private void CollectLensFlareQueries(DeviceContext ctx)
    {
        while (flareBatches.Count > 0)
        {
            var b = flareBatches[0]; var passed = new long[b.Queries.Count * 2];
            for (int i = 0; i < b.Queries.Count; i++) { if (!ctx.GetData(b.Queries[i], AsynchronousFlags.DoNotFlush, out long pixels)) return; passed[i * 2] = b.Index[i]; passed[i * 2 + 1] = pixels; }
            if (b.Key == -1) lensFlareResult = new { seq = b.Seq, passed }; else lock (tileFlareResults) tileFlareResults[b.Key] = new { seq = b.Seq, passed }; LensFlareResults++;
            foreach (var q in b.Queries) flareQueryPool.Push(q); flareBatches.RemoveAt(0);
        }
    }
    private sealed class FlareBatch { public int Seq, Key = -1; public readonly List<int> Index = new(); public readonly List<Query> Queries = new(); }
    private void DrawEffects(DeviceContext ctx, ObjectStore store, ObjectFrame frame, Scene? s, ViewParams vp, bool decals, ref int meshesDrawn, ref int verticesDrawn, IReadOnlyList<int>? only = null)
    {
        if (frame.Effects.Count == 0 || effectVertexShader == null || effectLayout == null || effectConstants == null || device == null || depthReadView == null) return;
        var dev = device;
        if (effectUploadedSequence != frame.Sequence || effectUploadedStore != store)
        {
            int total = 0; foreach (var e in frame.Effects) total += e.Count; if (total == 0) return;
            if (total > effectVertexCapacity || effectVertices == null) { effectVertices?.Dispose(); effectVertexCapacity = Math.Max(total, Math.Max(4096, effectVertexCapacity * 2)); effectVertices = new Buffer(dev, effectVertexCapacity * 80, ResourceUsage.Dynamic, BindFlags.VertexBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0); }
            var box = ctx.MapSubresource(effectVertices, 0, MapMode.WriteDiscard, MapFlags.None);
            try { int at = 0; foreach (var e in frame.Effects) { Marshal.Copy(e.Vertices, 0, box.DataPointer + at * 80, e.Count * 20); e.First = at; at += e.Count; } } finally { ctx.UnmapSubresource(effectVertices, 0); }
            effectUploadedSequence = frame.Sequence; effectUploadedStore = store;
        }
        bool any = false; foreach (var e in frame.Effects) if ((e.Header[23] < 0) == decals && e.Count > 0) { any = true; break; } if (!any) return;
        var fc = new FrameConstants { View = vp.View, Projection = vp.Projection, EyeExposure = new Vector4(vp.Eye, ViewExposure(vp)), LightRanges = s?.LightRanges ?? Vector4.Zero, Lighting = new Vector4(s?.IntensityRange ?? 0, s?.HasLighting == true ? 1 : 0, post.HdrScale, ViewAlternate(vp)), Ablate = new Vector4(AblateMask, 0, 1f / Math.Max(1, width), 1f / Math.Max(1, height)) };
        ctx.UpdateSubresource(ref fc, frameConstants);
        ctx.OutputMerger.SetRenderTargets(depthReadView, sceneLdrView, sceneHdrView);
        ctx.InputAssembler.InputLayout = effectLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList; ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(effectVertices, 80, 0));
        ctx.VertexShader.Set(effectVertexShader); ctx.PixelShader.Set(effectPixelShader);
        ctx.VertexShader.SetConstantBuffer(0, frameConstants); ctx.PixelShader.SetConstantBuffer(0, frameConstants); ctx.VertexShader.SetConstantBuffer(1, effectConstants); ctx.PixelShader.SetConstantBuffer(1, effectConstants);
        ctx.OutputMerger.SetDepthStencilState(depthReadOnly); ctx.PixelShader.SetSampler(2, linearClamp);
        for (int ei = 0, en = only?.Count ?? frame.Effects.Count; ei < en; ei++)
        {
            var e = frame.Effects[only != null ? only[ei] : ei];
            var h = e.Header; if ((h[23] < 0) != decals || e.Count == 0) continue;
            // A mesh whose base texture has not loaded yet waits (a white stand-in would flash).
            if (!store.Textures.TryGetValue((int)h[4], out var t0)) continue;
            var cb = ctx.MapSubresource(effectConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(h, 0, cb.DataPointer, 32); } finally { ctx.UnmapSubresource(effectConstants, 0); }
            ctx.PixelShader.SetShaderResource(0, t0); ctx.PixelShader.SetShaderResource(1, store.Textures.TryGetValue((int)h[5], out var t1) ? t1 : t0); ctx.PixelShader.SetShaderResource(2, store.Textures.TryGetValue((int)h[6], out var t2) ? t2 : t0);
            int flags = (int)h[8], side = (int)h[11]; bool offset = (flags & 512) != 0;
            ctx.PixelShader.SetSampler(0, (flags & 128) != 0 ? effectWrap : linearClamp); ctx.PixelShader.SetSampler(1, (flags & 256) != 0 ? effectWrap : linearClamp);
            ctx.OutputMerger.SetBlendState(EffectBlendState(dev, (int)h[12], (int)h[13], (int)h[14], (int)h[15]));
            if ((flags & 1024) != 0 && side == 2) { ctx.Rasterizer.State = offset ? effectOffsetFront : effectCullFront; ctx.Draw(e.Count, e.First); ctx.Rasterizer.State = offset ? effectOffsetBack : effectCullBack; ctx.Draw(e.Count, e.First); }
            else { ctx.Rasterizer.State = side == 2 ? (offset ? effectOffsetNone : effectCullNone) : side == 1 ? (offset ? effectOffsetFront : effectCullFront) : (offset ? effectOffsetBack : effectCullBack); ctx.Draw(e.Count, e.First); }
            meshesDrawn++; verticesDrawn += e.Count;
        }
        for (int k = 0; k < 3; k++) ctx.PixelShader.SetShaderResource(k, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.PixelShader.SetSampler(0, sampler); ctx.PixelShader.SetSampler(1, linearClamp);
        ctx.Rasterizer.State = cullBack; ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
    }
    // three blend factors as D3D11 enums (the page sends factor - 199: ZERO 1 ... ONE_MINUS_DST_COLOR 10); the alpha slots take the alpha
    // forms of colour factors (three's DST_COLOR on the alpha channel reads destination alpha), an unknown factor keeps ONE / ZERO.
    private BlendState EffectBlendState(Device dev, int src, int dst, int srcAlpha, int dstAlpha)
    {
        int key = src | dst << 4 | srcAlpha << 8 | dstAlpha << 12; if (effectBlendStates.TryGetValue(key, out var known)) return known;
        BlendOption Color(int f, BlendOption fallback) => f >= 1 && f <= 10 ? (BlendOption)f : fallback;
        BlendOption Alpha(int f, BlendOption fallback) => f == 3 ? BlendOption.SourceAlpha : f == 4 ? BlendOption.InverseSourceAlpha : f == 9 ? BlendOption.DestinationAlpha : f == 10 ? BlendOption.InverseDestinationAlpha : Color(f, fallback);
        var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add;
        t.SourceBlend = Color(src, BlendOption.One); t.DestinationBlend = Color(dst, BlendOption.Zero); t.SourceAlphaBlend = Alpha(srcAlpha, BlendOption.One); t.DestinationAlphaBlend = Alpha(dstAlpha, BlendOption.Zero);
        var state = new BlendState(dev, desc); effectBlendStates[key] = state; return state;
    }
    // Particle blend states (native-particle-material.js nativeParticleMaterial): colour factors from the blend mode (1 additive and 5
    // pre-multiplied: ONE; 2 multiply: DST_COLOR / ZERO; 9: SRC_ALPHA / ONE; else SRC_ALPHA / INV_SRC_ALPHA); alpha factors from the native
    // alpha-channel table (nativeAlphaBlend, halo3.dll 180277D38) while the browser's motion blur is on, else ZERO / ONE (coverage kept).
    private BlendState ParticleBlendState(Device dev, int blend, bool motionAlpha)
    {
        int key = blend * 2 + (motionAlpha ? 1 : 0); if (particleBlendStates.TryGetValue(key, out var known)) return known;
        var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add;
        t.SourceBlend = blend == 2 ? BlendOption.DestinationColor : blend == 8 ? BlendOption.DestinationAlpha : blend == 1 || blend == 5 ? BlendOption.One : BlendOption.SourceAlpha;
        t.DestinationBlend = blend == 1 || blend == 8 || blend == 9 ? BlendOption.One : blend == 2 ? BlendOption.Zero : BlendOption.InverseSourceAlpha;
        // three's defaults (alpha factors = colour factors; DST_COLOR reads as DST_ALPHA in the alpha channel) unless a table entry replaces them.
        t.SourceAlphaBlend = blend == 2 ? BlendOption.DestinationAlpha : t.SourceBlend; t.DestinationAlphaBlend = t.DestinationBlend;
        if (!motionAlpha) { t.SourceAlphaBlend = BlendOption.Zero; t.DestinationAlphaBlend = BlendOption.One; }
        else if (blend == 1) { t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.One; }
        else if (blend == 2) { t.SourceAlphaBlend = BlendOption.DestinationAlpha; t.DestinationAlphaBlend = BlendOption.Zero; }
        else if (blend == 3) { t.SourceAlphaBlend = BlendOption.SourceAlpha; t.DestinationAlphaBlend = BlendOption.InverseSourceAlpha; }
        else if (blend == 4) { t.SourceAlphaBlend = BlendOption.DestinationAlpha; t.DestinationAlphaBlend = BlendOption.SourceAlpha; }
        else if (blend == 5 || blend == 7) { t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.InverseSourceAlpha; }
        else if (blend == 6) { t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.One; t.AlphaBlendOperation = BlendOperation.Maximum; }
        else if (blend == 8) { t.SourceAlphaBlend = BlendOption.DestinationAlpha; t.DestinationAlphaBlend = BlendOption.One; }
        else if (blend == 9) { t.SourceAlphaBlend = BlendOption.SourceAlpha; t.DestinationAlphaBlend = BlendOption.One; }
        else if (blend == 10) { t.SourceAlphaBlend = BlendOption.InverseSourceAlpha; t.DestinationAlphaBlend = BlendOption.SourceAlpha; }
        if (blend == 0) t.IsBlendEnabled = false; // opaque
        var state = new BlendState(dev, desc); particleBlendStates[key] = state; return state;
    }
    // Effect meshes (packet section 16, slice/native-effect-meshes.js): shot contrails, beams, decals as world-space triangle lists with the
    // browser's MeshBasicMaterial fragments (native-shot-effects.js createMaterial, native-beam-effects.js materialFor, native-decals.js
    // decalMaterial) and their scene radiance contracts (scene-radiance.js: emissive x alternate x exposure, surface x exposure, multiplicative
    // unscaled into both targets).
    // Motion blur: a full-view triangle; motion_blur_static's alpha-only clear and the browser's motionBlurFragment. Texcoords are
    // the native top-down ones (the browser's ldr() flip is the GL texture origin), local to the view and clamped to it.
    private const string MotionBlurSource = @"
cbuffer Blur : register(b1) { float4x4 screenToWorld; float4x4 previousViewProjection; float4 misc; float4 blurMaxAndScale; float4 crosshairCenter; float4 viewRect; float4 target; float4 taps; }
Texture2D ldrBuffer : register(t0); Texture2D<float> depthBuffer : register(t1); Texture2D distortionBuffer : register(t2); SamplerState ldrSampler : register(s0);
// The view's distortion offset (DrawDistortion, a UV offset; halo3.dll displacement stores it biased by 128 / 255): taps.y = 1 when drawn.
float2 distortionAt(float4 position) { return taps.y > 0.5 ? distortionBuffer.Load(int3(int2(position.xy), 0)).xy : float2(0.0, 0.0); }
float4 VS(uint vid : SV_VertexID) : SV_Position { return float4(vid == 1 ? 3.0 : -1.0, vid == 2 ? 3.0 : -1.0, 0.0, 1.0); }
float4 StaticAlpha(float4 position : SV_Position) : SV_Target { return float4(0.0, 0.0, 0.0, 0.0); }
float4 ldrAt(float2 tc) { tc = clamp(tc, 0.5 / viewRect.zw, 1.0 - 0.5 / viewRect.zw); return ldrBuffer.SampleLevel(ldrSampler, (viewRect.xy + tc * viewRect.zw) * target.zw, 0); }
float4 Blur(float4 position : SV_Position) : SV_Target {
  float depth = depthBuffer.Load(int3(int2(position.xy), 0));
  float2 tc = (position.xy - viewRect.xy) / viewRect.zw; float2 screenPosition = float2(tc.x * 2.0 - 1.0, 1.0 - tc.y * 2.0);
  float4 world = mul(screenToWorld, float4(screenPosition, depth, 1.0)); float4 previous = mul(previousViewProjection, world); previous /= previous.w;
  float2 maxBlur = blurMaxAndScale.xy, scale = blurMaxAndScale.zw, relative = screenPosition - crosshairCenter.xy;
  float falloff = min(1.0, dot(relative, relative) * misc.w); float2 delta = (screenPosition - previous.xy) * scale;
  float inverseTaps = 1.0 / misc.x; float2 uvDelta = inverseTaps * max(min(delta, maxBlur), -maxBlur);
  // displacement_motion_blur ps_displacement_do_distortion: the centre and every tap start from the displaced coordinates.
  float2 current = tc + distortionAt(position); float4 center = ldrAt(current); center.a = 1.0 - center.a;
  float4 accum = float4(0.0, 0.0, 0.0, 0.0); float weight = center.a * falloff; int numTaps = (int)taps.x;
  if (weight > 0.01) { [loop] for (int k = 0; k < 20; k++) { if (k >= numTaps) break; current += uvDelta; float4 v = ldrAt(current); v.a = 1.0 - v.a; accum.rgb += v.rgb * v.a; accum.a += v.a; } }
  if (accum.a > 0.0) accum.rgb /= accum.a;
  return float4(lerp(center.rgb, accum.rgb, weight * accum.a * inverseTaps), 0.0);
}
// distortion_apply without motion blur (displacement.pixel_shader): the scene copy at uv + offset, clamped to the view; untouched pixels discarded.
float4 Displace(float4 position : SV_Position) : SV_Target {
  float2 off = distortionAt(position); if (dot(off, off) <= 0.0) discard;
  return ldrAt((position.xy - viewRect.xy) / viewRect.zw + off);
}
";
    // Weapon viewfinder (ZCamera) image: the browser's WeaponViewfinder.capture (weapon-viewfinder.js) from the host's own view. The browser
    // renders the opaque world and posed characters' eye depth (cleared to far, first-person rigs hidden) with heat 1 on living players
    // at a bounded size (scale min(1, 1152 / w, 640 / h), nearest), then H3EK sniper_scope.hlsl: four squared XY gradients of that depth,
    // each saturated after the square root, summed into R; the heat mask in G. Here the view's depth buffer (before its first-person
    // draws: the same opaque world) is read at the bounded grid's cell centres, eye depth through the inverse projection (the stored
    // depth is the GL remap (z + 1) / 2), and the heat mask is the receiver normal's alpha 0.75 (DRAW_FLAG.heat rows). Top-down rows:
    // the browser's z(x, y) samples (x, -y) texels in its bottom-up target, i.e. y rows down the screen.
    private const string ScopeSource = @"
cbuffer Scope : register(b1) { float4x4 inverseProjection; float4 viewRect; float4 grid; }
Texture2D<float> sceneDepth : register(t0); Texture2D sceneNormal : register(t1);
int2 cellPixel(int2 cell) { int2 c = clamp(cell, int2(0, 0), int2(grid.xy) - 1); int2 p = int2(viewRect.xy) + int2((float2(c) + 0.5) * viewRect.zw / grid.xy); return clamp(p, int2(viewRect.xy), int2(viewRect.xy + viewRect.zw) - 1); }
float eyeDepth(int2 cell) { float d = sceneDepth.Load(int3(cellPixel(cell), 0)); float4 v = mul(inverseProjection, float4(0.0, 0.0, d * 2.0 - 1.0, 1.0)); return -v.z / v.w; }
float4 PS(float4 position : SV_Position) : SV_Target0 {
  int2 c = int2(position.xy);
  float3 a = float3(eyeDepth(c + int2(-1, -1)), eyeDepth(c + int2(0, -1)), eyeDepth(c + int2(1, -1)));
  float3 b = float3(eyeDepth(c + int2(-1, 0)), eyeDepth(c), eyeDepth(c + int2(1, 0)));
  float2 e = float2(eyeDepth(c + int2(-1, 1)), eyeDepth(c + int2(0, 1)));
  float4 dx = float4(a.yz - a.xy, b.yz - b.xy), dy = float4(b.xy - a.xy, e - b.xy);
  float edge = dot(saturate(sqrt(dx * dx + dy * dy)), float4(1, 1, 1, 1));
  float heat = abs(sceneNormal.Load(int3(cellPixel(c), 0)).a - 0.75) < 0.1 ? 1.0 : 0.0;
  return float4(saturate(edge), heat, 0.0, 1.0);
}
";
    // The view's scope image (ScopeSource) into the bounded-size target of its size; scopeImage names it for the view's first-person draws.
    private void ScopePass(DeviceContext ctx, ViewParams vp)
    {
        scopeImage = null; var dev = device;
        if (dev == null || fogVertexShader == null || scopePixelShader == null || scopeConstants == null || depthResource == null || normalResource == null || flareNoDepth == null || vp.W < 1 || vp.H < 1) return;
        float scale = Math.Min(1f, Math.Min(1152f / vp.W, 640f / vp.H)); int gw = Math.Max(1, (int)Math.Round(vp.W * scale)), gh = Math.Max(1, (int)Math.Round(vp.H * scale));
        long key = (long)gw << 32 | (uint)gh;
        if (!scopeTargets.TryGetValue(key, out var t))
        {
            var texture = new Texture2D(dev, new Texture2DDescription { Width = gw, Height = gh, MipLevels = 1, ArraySize = 1, Format = Format.R8G8B8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.RenderTarget | BindFlags.ShaderResource });
            t = (texture, new RenderTargetView(dev, texture), new ShaderResourceView(dev, texture)); scopeTargets[key] = t;
        }
        var c = new float[24]; Matrix.Invert(vp.Projection).ToArray().CopyTo(c, 0); c[16] = vp.X; c[17] = vp.Y; c[18] = vp.W; c[19] = vp.H; c[20] = gw; c[21] = gh;
        var box = ctx.MapSubresource(scopeConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(c, 0, box.DataPointer, c.Length); } finally { ctx.UnmapSubresource(scopeConstants, 0); }
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, t.view); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(flareNoDepth);
        ctx.Rasterizer.State = cullNone; ctx.Rasterizer.SetViewport(0, 0, gw, gh, 0, 1);
        ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        // The patchy fog VS covers the viewport from SV_VertexID (its constants unused by this PS).
        ctx.VertexShader.Set(fogVertexShader); ctx.PixelShader.Set(scopePixelShader); ctx.VertexShader.SetConstantBuffer(1, scopeConstants); ctx.PixelShader.SetConstantBuffer(1, scopeConstants);
        ctx.PixelShader.SetShaderResource(0, depthResource); ctx.PixelShader.SetShaderResource(1, normalResource);
        ctx.Draw(6, 0); ScopePasses++;
        ctx.PixelShader.SetShaderResource(0, null); ctx.PixelShader.SetShaderResource(1, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState); ctx.Rasterizer.State = cullBack;
        ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
        scopeImage = t.resource;
    }
    // Whether a frame's material records hold a scope_blur material (illum mode 10): the scope pass runs only for views that draw one.
    private static bool HasScopeMaterial(ObjectFrame? frame)
    {
        if (frame == null || frame.DrawCount == 0) return false;
        foreach (var r in frame.Materials.Values) if (r != null && r.Length > 117 && (int)r[117] == 10) return true;
        return false;
    }
    // Patchy fog: the browser's halo3-patchy-fog.js VS / FS (patchy_fog_hlsl default_ps), the quad from SV_VertexID.
    private const string PatchyFogSource = @"
cbuffer Fog : register(b1) { float4x4 inverseViewProjection; float4 viewRect; float4 fogParams; float4 eye; float4 forward; float4 basis; float4 attenuation; float4 fade0; float4 fade1; float4 depths0; float4 depths1; float4 xf[8]; float4 atmosphere[7]; }
Texture2D noiseMap : register(t0); Texture2D<float> sceneDepth : register(t1); SamplerState noiseSampler : register(s0);
struct VSOut { float4 position : SV_Position; float2 tc : TEXCOORD0; float3 viewRay : TEXCOORD1; };
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; };
static const uint fogFan[6] = { 0, 1, 2, 0, 2, 3 };
static const float2 fogCorners[4] = { float2(-1, 1), float2(-1, -1), float2(1, -1), float2(1, 1) };
VSOut VS(uint vid : SV_VertexID) {
  float2 p = fogCorners[fogFan[vid % 6]]; VSOut o; o.tc = p;
  float4 w = mul(inverseViewProjection, float4(p, 0.0, 1.0)); o.viewRay = w.xyz / w.w - eye.xyz; o.position = float4(p, 0.0, 1.0); return o;
}
// window_pixel_bounds: point-filtered depth at the next texel (+1, +1 top-down), clamped to the view; view depth along forward.
float sceneViewDepth(float4 position) {
  int2 lo = int2(viewRect.xy), hi = int2(viewRect.xy + viewRect.zw) - 1, px = int2(position.xy);
  if (fogParams.z > 0.5) px = clamp(px + int2(1, 1), lo, hi);
  float d = sceneDepth.Load(int3(px, 0)); float2 rel = (float2(px - lo) + 0.5) / viewRect.zw; float2 ndc = float2(rel.x * 2.0 - 1.0, 1.0 - rel.y * 2.0);
  float4 w = mul(inverseViewProjection, float4(ndc, d * 2.0 - 1.0, 1.0)); return dot(w.xyz / w.w - eye.xyz, forward.xyz);
}
float noiseAt(int k, float2 bu, float2 bv) { return noiseMap.SampleLevel(noiseSampler, xf[k].xy + bu * xf[k].z + bv * xf[k].w, 0).x; }
PSOut PS(VSOut i) {
  float scene = sceneViewDepth(i.position);
  float4 f0 = saturate(1.0 - exp(-(scene - depths0) * attenuation.z)) * fade0, f1 = saturate(1.0 - exp(-(scene - depths1) * attenuation.z)) * fade1;
  float2 bu = basis.xy * i.tc.x, bv = basis.zw * i.tc.y;
  float4 n0 = float4(noiseAt(0, bu, bv), noiseAt(1, bu, bv), noiseAt(2, bu, bv), noiseAt(3, bu, bv)), n1 = float4(noiseAt(4, bu, bv), noiseAt(5, bu, bv), noiseAt(6, bu, bv), noiseAt(7, bu, bv));
  n0 *= n0; n1 *= n1; float3 v = normalize(i.viewRay);
  f0 *= min(1.0, exp(attenuation.y * (attenuation.x - (v.z * depths0 + eye.z)))); f1 *= min(1.0, exp(attenuation.y * (attenuation.x - (v.z * depths1 + eye.z))));
  float depth = dot(f0, n0) + dot(f1, n1), c = dot(v, atmosphere[0].xyz), extinction = 1.0 - exp2(-atmosphere[3].x * depth);
  float3 inscatter = atmosphere[1].xyz * atmosphere[5].xyz * pow(atmosphere[2].w - atmosphere[6].x * c, -1.5) * extinction;
  inscatter *= smoothstep(0.03, 0.3, scene - 1.0);
  PSOut o; o.ldr = float4(inscatter * fogParams.x, extinction); o.hdr = float4(inscatter * fogParams.x / fogParams.y, extinction); return o;
}
";
    // Presence heatmap over the 3D orbit view (viewer feature, no engine source): the scene depth unprojected to world positions, the
    // page's heat volume (heatmap.js, floors kept apart) sampled there, and the colour mixed over the lit surface with its shading kept.
    // Only upward faces take it. The receiver normal's alpha says whose pixel it is: 1 map and scenery (tinted), 0.75 a living player's
    // rows, 0.875 any other row of a player's rig (a body): those stay as drawn.
    private const string HeatSource = @"
cbuffer Heat : register(b1) { float4x4 inverseViewProjection; float4 viewRect; float4 originScale; float4 extentStrength; float4 ramp[5]; }
Texture2D<float> sceneDepth : register(t0); Texture2D sceneNormal : register(t1); Texture2D sceneColor : register(t2); Texture3D heatVolume : register(t3); SamplerState linearClamp : register(s0);
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; };
PSOut PS(float4 position : SV_Position) {
  int3 px = int3(int2(position.xy), 0); float4 normal = sceneNormal.Load(px); float d = sceneDepth.Load(px);
  if (normal.a < 0.95 || d >= 1.0) discard;
  float2 rel = (position.xy - viewRect.xy) / viewRect.zw;
  float4 w = mul(inverseViewProjection, float4(rel.x * 2.0 - 1.0, 1.0 - rel.y * 2.0, d * 2.0 - 1.0, 1.0));
  float3 uv = (w.xyz / w.w - originScale.xyz) / extentStrength.xyz;
  if (any(uv < 0.0) || any(uv > 1.0)) discard;
  float density = heatVolume.SampleLevel(linearClamp, uv, 0).r;
  float weight = extentStrength.w * min(1.0, density * 8.0) * smoothstep(0.15, 0.55, normal.z * 2.0 - 1.0);
  if (density < 0.005 || weight <= 0.0) discard;
  float t = saturate(density) * 4.0; int k = min((int)t, 3); float3 heat = lerp(ramp[k].rgb, ramp[k + 1].rgb, t - k);
  float shade = dot(sceneColor.Load(px).rgb, float3(0.2126, 0.7152, 0.0722));
  float3 c = saturate(heat * (0.3 + 1.4 * shade));
  PSOut o; o.ldr = float4(c, weight); o.hdr = float4(c / originScale.w, weight); return o;
}
";
    // Spawn influence over the 3D orbit view (viewer feature, no engine source; the zones are the map's own spawn settings). Each zone is an
    // upright cylinder. Where a surface lies inside it the ground is tinted by the zone's strength there (full inside the full radius,
    // linear to 0 at the falloff radius) and outlined at the falloff radius; its side is a faint sheet, brightest at the bottom, that the
    // scene hides where something stands in front. Zones of one kind merge: strongest tint, outline of the union.
    // Kinds: 0 ally, 1 enemy, 2 exclusion, 3 recent death (dashed outline). Players keep their own pixels but take the sheets in front.
    private const string InfluenceSource = @"
cbuffer Influence : register(b1) { float4x4 inverseViewProjection; float4 viewRect; float4 options; float4 zones[192]; }
Texture2D<float> sceneDepth : register(t0); Texture2D sceneNormal : register(t1); Texture2D sceneColor : register(t2);
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; };
static const float3 kindColor[4] = { float3(0.10, 0.80, 0.22), float3(1.00, 0.46, 0.05), float3(1.00, 0.06, 0.08), float3(0.52, 0.20, 1.00) };
static const float kindFill[4] = { 0.42, 0.40, 0.46, 0.30 };
float3 unproject(float2 pixel, float z) {
  float2 rel = (pixel - viewRect.xy) / viewRect.zw; float4 w = mul(inverseViewProjection, float4(rel.x * 2.0 - 1.0, 1.0 - rel.y * 2.0, z, 1.0)); return w.xyz / w.w;
}
void under(inout float4 sum, float3 color, float alpha) { float a = alpha * (1.0 - sum.a); sum += float4(color * a, a); }
PSOut PS(float4 position : SV_Position) {
  int3 px = int3(int2(position.xy), 0); float d = sceneDepth.Load(px); float4 normal = sceneNormal.Load(px); int count = (int)options.y;
  bool sky = d >= 1.0, ground = !sky && normal.a > 0.95;
  float zEnd = sky ? 0.9999 : d * 2.0 - 1.0;
  float3 start = unproject(position.xy, -1.0), hit = unproject(position.xy, zEnd), ray = hit - start;
  float pixelSize = length(unproject(position.xy + float2(1, 0), zEnd) - hit);
  float up = smoothstep(0.15, 0.55, normal.z * 2.0 - 1.0), a = dot(ray.xy, ray.xy);
  float4 tint = 0, edge = 1e9, sheet = 0, dash = 1;
  [loop] for (int i = 0; i < count; i++) {
    float4 z0 = zones[i * 2], z1 = zones[i * 2 + 1]; int kind = (int)z1.z; float4 mask = float4(kind == 0, kind == 1, kind == 2, kind == 3);
    float height = max(z0.w - z0.z, 1e-3);
    if (ground && hit.z >= z0.z && hit.z <= z0.w) {
      float2 rel = hit.xy - z0.xy; float r = length(rel);
      float w = r <= z1.x ? 1.0 : saturate((z1.y - r) / max(z1.y - z1.x, 1e-4)); if (r > z1.y) w = 0.0;
      tint = max(tint, mask * w);
      float sd = r - z1.y; if (kind == 3 && sd < edge.w) dash.w = frac(atan2(rel.y, rel.x) * 3.8197186) < 0.55 ? 1.0 : 0.0; // 24 dashes a turn
      edge = min(edge, mask > 0.5 ? sd.xxxx : (float4)1e9);
    }
    // The side: |start.xy + t ray.xy - centre| = radius, the crossings in front of the surface (t < 1) and between bottom and top.
    if (a > 1e-10) {
      float2 o = start.xy - z0.xy; float b = dot(o, ray.xy), c = dot(o, o) - z1.y * z1.y, disc = b * b - a * c;
      if (disc > 0.0) {
        float root = sqrt(disc);
        [unroll] for (int side = -1; side <= 1; side += 2) {
          float t = (-b + side * root) / a; float level = (start.z + t * ray.z - z0.z) / height;
          if (t > 0.0 && t < 0.99995 && level >= 0.0 && level <= 1.0) sheet = max(sheet, mask * (0.05 + 0.15 * (1.0 - level) * (1.0 - level)));
        }
      }
    }
  }
  float lineWidth = max(0.035, pixelSize * 1.25); float4 sum = 0;
  float shade = 0.3 + 1.4 * dot(sceneColor.Load(px).rgb, float3(0.2126, 0.7152, 0.0722));
  static const int order[4] = { 2, 1, 0, 3 }; int k;
  [unroll] for (k = 0; k < 4; k++) under(sum, kindColor[order[k]], sheet[order[k]]);
  [unroll] for (k = 0; k < 4; k++) under(sum, kindColor[order[k]], 0.85 * dash[order[k]] * (1.0 - smoothstep(lineWidth, lineWidth + max(pixelSize, 1e-4), abs(edge[order[k]]))));
  [unroll] for (k = 0; k < 4; k++) under(sum, saturate(kindColor[order[k]] * shade), kindFill[order[k]] * tint[order[k]] * up);
  if (sum.a < 0.004) discard;
  float3 color = sum.rgb / sum.a; PSOut o; o.ldr = float4(color, sum.a); o.hdr = float4(color / options.x, sum.a); return o;
}
";
    // Lens flares: lens_flare_hlsl default_vs / default_ps as the browser's lens-flares.js VS / FS (transformedAxes identity, 141248670),
    // the quad's corners from SV_VertexID (the browser's quad / legacyQuad fans), and the occlusion box VS (1408F9BCD..1408F9F74).
    private const string LensFlareSource = @"
cbuffer Flare : register(b1) { float4x4 boxView; float4x4 boxProjection; float4 centerRotation; float4 flareScale; float4 originBounds; float4 tintColor; float4 modulationFactor; float4 options; }
Texture2D source : register(t0); SamplerState sourceSampler : register(s0);
struct VSOut { float4 position : SV_Position; float2 uv : TEXCOORD0; };
static const uint fanIndex[6] = { 0, 1, 2, 0, 2, 3 };
static const float4 quadCorners[4] = { float4(-1, -1, 0, 1), float4(1, -1, 1, 1), float4(1, 1, 1, 0), float4(-1, 1, 0, 0) };
static const float4 legacyCorners[4] = { float4(-1, -1, 0, 0), float4(-1, 1, 1, 0), float4(1, 1, 1, 1), float4(1, -1, 0, 1) };
VSOut VS(uint vid : SV_VertexID) {
  uint k = fanIndex[vid % 6]; float4 q = options.x > 0.5 ? legacyCorners[k] : quadCorners[k];
  float s = sin(centerRotation.z), c = cos(centerRotation.z); float2 scaled = q.xy * flareScale.xy;
  float2 p = float2(dot(float2(c, s), scaled), dot(float2(-s, c), scaled)) * flareScale.zw; float2 center = centerRotation.xy;
  if (originBounds.z > 0 || originBounds.w > 0) { float2 d = center - originBounds.xy; float l = length(d); d *= clamp(l, originBounds.z, originBounds.w) / l; center = originBounds.xy + d; }
  VSOut o; o.position = float4(p + center, 1, 1); o.uv = q.zw; return o;
}
float4 PS(VSOut i) : SV_Target {
  float4 c = source.Sample(sourceSampler, i.uv);
  if (options.y > 0.5) { float3 lo = c.rgb / 12.92, hi = pow((c.rgb + 0.055) / 1.055, 2.4); c.rgb = lerp(hi, lo, step(c.rgb, 0.04045)); }
  float4 nth = options.x > 0.5 ? pow(c, modulationFactor.y) * c : pow(c.gggg, modulationFactor.y);
  float4 o = nth * modulationFactor.x + c * tintColor; return o * (tintColor.a * options.z * modulationFactor.z);
}
float4 BoxVS(float3 position : POSITION) : SV_Position { float4 p = mul(boxProjection, mul(boxView, float4(position, 1.0))); p.z = (p.z + p.w) * 0.5; return p; }
";
    private const string EffectSource = @"
cbuffer Frame : register(b0) { float4x4 view; float4x4 projection; float4 eyeExposure; float4 lightRanges; float4 lighting; float4 ablate; }
// The mesh header (slice/native-view-objects.js EFFECT_*): e0 {id, count, data, kind}, e1 {base, palette, alpha, albedo}, e2 {flags, fadeMode,
// contract, side}, e3 blend factors, e4 {paletteV, blackPoint, intensity, modulation}, e5 {tint rgb, renderOrder}, e6 {distanceFade xy}.
cbuffer Effect : register(b1) { float4 e0; float4 e1; float4 e2; float4 e3; float4 e4; float4 e5; float4 e6; float4 e7; }
Texture2D baseMap : register(t0); Texture2D paletteMap : register(t1); Texture2D alphaMap : register(t2);
SamplerState baseSampler : register(s0); SamplerState alphaSampler : register(s1); SamplerState paletteSampler : register(s2);
// The vertex (EFFECT_VERTEX_FLOATS 20): position, colour, uv, {palette v, black point, fade}, decal centre, decal light, 2 unused.
struct VSIn { float3 position : POSITION; float4 color : COLOR0; float2 uv : TEXCOORD0; float3 pbf : TEXCOORD1; float3 center : TEXCOORD2; float3 light : TEXCOORD3; float2 rk : TEXCOORD4; };
struct VSOut { float4 position : SV_Position; float4 color : COLOR0; float2 uv : TEXCOORD0; float3 pbf : TEXCOORD1; float3 light : TEXCOORD2; };
VSOut VS(VSIn i) {
  // Per-view ribbon (flag 2048, native-effect-meshes.js viewEffects): centre = the centre line point, light = the ribbon direction, rk =
  // the offsets along the view axes (centre - eye) x direction and that x direction (native-contrail-geometry.js contrailBasis), built
  // from THIS view's eye. Before, the page built them for the main camera and every tile drew the same triangles (12-08).
  VSOut o; float3 wp = i.position;
  if (((int)e2.x & 2048) != 0) { float3 a0 = cross(i.center - eyeExposure.xyz, i.light); float l0 = dot(a0, a0); if (l0 > 1e-12) { a0 *= rsqrt(l0); float3 a1 = normalize(cross(a0, i.light)); wp = i.center + a0 * i.rk.x + a1 * i.rk.y; } }
  // Per-view light volume profile (flag 4096, projectile-light-volumes.js): centre = the profile point, light = the volume direction,
  // rk = {thickness, profile count}, pbf = {profile length, brightness ratio, spacing}, uv = the corner; colour alpha = the profile
  // alpha before the view terms. Billboard, width and alpha as the page computed them for the main camera, from THIS view's eye.
  float4 vcolor = i.color; float3 pbfOut = i.pbf;
  if (((int)e2.x & 4096) != 0) {
    float3 toPoint = i.center - eyeExposure.xyz; float cl = length(toPoint); wp = i.center; vcolor.a = 0.0; pbfOut = float3(0.0, 0.0, 1.0);
    if (cl > 0.0) { float3 v = toPoint / cl; float sinView = length(cross(i.light, v));
      if (sinView > 1e-6) { float thickness = i.rk.x, width = thickness + (i.pbf.x - thickness) * sinView; float3 b1 = cross(v, i.light) / sinView, b0 = cross(v, b1);
        float overdraw = min(i.rk.y, width / (i.pbf.z * sinView)); vcolor.a = i.color.a * (i.pbf.y + (1.0 - i.pbf.y) * sinView) / overdraw;
        wp = i.center + (i.uv.x - 0.5) * width * b0 + ((1.0 - i.uv.y) - 0.5) * thickness * b1; } }
  }
  float4 mv = mul(view, float4(wp, 1.0)); o.position = mul(projection, mv); o.position.z = (o.position.z + o.position.w) * 0.5;
  // Edge fade per view (e6.zw = cutoff, range in degrees; e7.x = 1: angle between the camera forward and the ribbon direction, the
  // contrail rule; 2: between the eye ray to the vertex and the direction, the beam rule).
  if (e7.x > 0.5) { float3 ray = e7.x > 1.5 ? normalize(wp - eyeExposure.xyz) : normalize(view[2].xyz); float angle = degrees(acos(min(1.0, abs(dot(ray, normalize(i.light)))))); vcolor.a *= saturate((angle - e6.z) / max(e6.w, 1e-5)); }
  // Decal distance fade (decalMaterial vertex: 1 - clamp((|centre - camera| - near) / (far - near)) when far > near) times the age fade.
  float fade = pbfOut.z; if (e6.y > e6.x) fade *= 1.0 - saturate((distance(i.center, eyeExposure.xyz) - e6.x) / (e6.y - e6.x));
  o.color = vcolor; o.uv = i.uv; o.pbf = float3(pbfOut.xy, fade); o.light = i.light; return o;
}
// Textures three loaded with flipY are stored top-down here: their v is mirrored (flags 16 base, 32 palette, 64 alpha).
float2 flipUv(float2 uv, int flags, int bit) { return (flags & bit) != 0 ? float2(uv.x, 1.0 - uv.y) : uv; }
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; };
PSOut PS(VSOut i) {
  int kind = (int)e0.w, albedo = (int)e1.w, flags = (int)e2.x, fadeMode = (int)e2.y, contract = (int)e2.z;
  float4 tex = baseMap.Sample(baseSampler, flipUv(i.uv, flags, 16)); float4 diffuse;
  if (kind == 3) {
    // decal_fx sample_diffuse (diffuse_only, palettized, palettized_plus_alpha, diffuse_plus_alpha), tint_and_modulate, the surface light, fade_out.
    float4 t = tex;
    if (albedo == 1) t = paletteMap.Sample(paletteSampler, flipUv(float2(tex.x, 0.0), flags, 32));
    else if (albedo == 2) t = float4(paletteMap.Sample(paletteSampler, flipUv(float2(tex.x, 0.0), flags, 32)).rgb, alphaMap.Sample(alphaSampler, flipUv(i.uv, flags, 64)).a);
    else if (albedo == 3) t = float4(tex.rgb, alphaMap.Sample(alphaSampler, flipUv(i.uv, flags, 64)).a);
    diffuse = t;
    if ((flags & 2) != 0) { float Y = 0.57735026 * length(diffuse.rgb); diffuse.rgb *= lerp(e5.rgb, float3(1.0, 1.0, 1.0), e4.w * Y) * e4.z; }
    if ((flags & 4) != 0) diffuse.rgb *= i.light;
    float f = i.pbf.z;
    if (fadeMode == 1) diffuse.rgb = lerp(float3(1.0, 1.0, 1.0), diffuse.rgb, f);
    else if (fadeMode == 2) diffuse.rgb = lerp(float3(0.5, 0.5, 0.5), diffuse.rgb, f);
    else if (fadeMode == 3) diffuse.rgb *= f;
    else if (fadeMode == 4) diffuse.a *= f;
    else if (fadeMode == 5) { diffuse.a *= f; diffuse.rgb *= diffuse.a; diffuse.rgb *= f; }
  } else {
    // Contrail (palette v / black point uniforms) or beam (per vertex): palette for albedo 1 and 2, the alpha map for 2, the black point remap.
    float pv = kind == 2 ? i.pbf.x : e4.x, bp0 = kind == 2 ? i.pbf.y : e4.y;
    if (albedo == 1 || albedo == 2) tex = paletteMap.Sample(paletteSampler, flipUv(float2(tex.r, pv), flags, 32));
    if (albedo == 2) tex.a = alphaMap.Sample(alphaSampler, flipUv(i.uv, flags, 64)).a;
    if ((flags & 1) != 0) { float bp = min(0.99999, max(0.0, bp0)), mp = (bp + 1.0) * 0.5; tex.a = mp * saturate((tex.a - bp) / (mp - bp)) + saturate(tex.a - mp); }
    diffuse = kind == 4 ? i.color : tex * i.color; // kind 4 (solid, weapon range overlay): the vertex colour alone
    if ((flags & 8) != 0) diffuse.rgb *= diffuse.a;
  }
  PSOut o;
  // Kind 4 writes the same radiance to both ranges (hdr holds colour / range); a raw hdr write read as range x brighter and bloomed.
  if (kind == 4) { o.ldr = diffuse; o.hdr = float4(diffuse.rgb / lighting.z, diffuse.a); }
  else if (contract == 2) { o.ldr = diffuse; o.hdr = diffuse; }
  else { float3 c = max(diffuse.rgb * (contract == 0 ? lighting.w : 1.0) * eyeExposure.w, 0.0); o.ldr = float4(c, diffuse.a); o.hdr = float4(c / lighting.z, diffuse.a); }
  return o;
}
";
    // Energy shield shells (DRAW_FLAG.shield rows; slice/native-shields.js nativeShieldMaterial, H3EK shield_impact): the body's skinning, the
    // world-normal extrusion, the two scrolling noise reads and the plasma bands; 'already-exposed' output (the record's exposure, hdr = ldr /
    // range), additive.
    private const string ShieldSource = @"
cbuffer Frame : register(b0) { float4x4 view; float4x4 projection; float4 eyeExposure; float4 lightRanges; float4 lighting; float4 ablate; }
cbuffer Draw : register(b1) { int4 head0; int4 head1; float4x4 model; float4 normal0; float4 normal1; float4 normal2; float4x4 bind; float4x4 bindInverse; float4 sh[10]; float4 lightDirection; float4 lightIntensity; float4 drawPad; }
// The shield record (slice/native-view-objects.js shieldRecord): s0 {id, noise1, noise2, flip flags}, s1 {extrusion, flags, texture scale,
// scroll speed}, s2 {time, damage, overshield, exposure}, then the plasma and colour terms.
cbuffer Shield : register(b2) { float4 s0; float4 s1; float4 s2; float4 plasma1; float4 plasma2; float4 impact1; float4 impact2; float4 impactAmbient; float4 over1; float4 over2; float4 overAmbient; }
StructuredBuffer<float4x4> bones : register(t0);
Texture2D noise1 : register(t20); Texture2D noise2 : register(t21); SamplerState wrapSampler : register(s2);
struct ShieldIn { float3 position : POSITION; float3 normal : NORMAL; float2 uv : TEXCOORD0; uint4 skinIndex : TEXCOORD1; float4 skinWeight : TEXCOORD2; };
struct ShieldOut { float4 position : SV_Position; float2 uv : TEXCOORD0; };
ShieldOut VS(ShieldIn i) {
  float4 p = float4(i.position, 1.0); float3 n = i.normal;
  if ((head1.z & 1) != 0) {
    int bb = head1.x;
    float4x4 skin = i.skinWeight.x * bones[bb + i.skinIndex.x] + i.skinWeight.y * bones[bb + i.skinIndex.y] + i.skinWeight.z * bones[bb + i.skinIndex.z] + i.skinWeight.w * bones[bb + i.skinIndex.w];
    skin = mul(bindInverse, mul(skin, bind)); p = mul(skin, p); n = mul((float3x3)skin, n);
  }
  float4 world = mul(model, p); world /= world.w; world.xyz += normalize(mul((float3x3)model, n)) * s1.x;
  ShieldOut o; o.position = mul(projection, mul(view, world)); o.position.z = (o.position.z + o.position.w) * 0.5; o.uv = i.uv; return o;
}
float2 flipV(float2 uv, int bit) { return ((int)s0.w & bit) != 0 ? float2(uv.x, 1.0 - uv.y) : uv; }
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; };
PSOut PS(ShieldOut i) {
  float t = s1.w * s2.x;
  float n1 = noise1.Sample(wrapSampler, flipV((i.uv + float2(t / 12.0, t / 13.0)) * s1.z, 1)).r;
  float n2 = noise2.Sample(wrapSampler, flipV((i.uv - float2(t / 11.0, t / 17.0)) * s1.z, 2)).r;
  float base = max(1.0 - abs(n1 - n2), 0.0);
  float p1 = max(0.0, (pow(base, plasma1.x) - plasma1.z) * plasma1.y), p2 = max(0.0, (pow(base, plasma2.x) - plasma2.z) * plasma2.y);
  float ambient = 1.0 - min(1.0, p1 + p2);
  float3 impact = s2.y * (p1 * impact1.rgb + p2 * impact2.rgb + ambient * impactAmbient.rgb);
  float3 over = s2.z * (p1 * over1.rgb + p2 * over2.rgb + ambient * overAmbient.rgb);
  float3 c = max((impact + over) * s2.w, 0.0);
  PSOut o; o.ldr = float4(c, 1.0); o.hdr = float4(c / lighting.z, 1.0); return o;
}
";
    private const string ParticleSource = @"
cbuffer Frame : register(b0) { float4x4 view; float4x4 projection; float4 eyeExposure; float4 lightRanges; float4 lighting; float4 ablate; }
// The system record (slice/native-view-objects.js setParticleSystems header): base / alpha texture transforms, colour add + depth fade range,
// options {albedo, flags, lightingMode, blend}, camera range {near, far}, the system's packed lighting constants.
// modelFade (model rows, flag 512): {1 / near range, near cutoff, 180 / (pi edge range), edge cutoff radians} (equipment-scene.js equipmentFade).
// distort (distortion rows, flag 4096): {distortion_scale, sprite corner z, corner w, base texture sRGB}; distortView: {1 / view W, 1 / view H,
// view H, 0} (the ___screen_constants extern 44 of halo3.dll 0x1802890CF is (1 / W, 1 / H, H / (2 tan(fovY / 2)))).
cbuffer ParticleSystem : register(b1) { float4 baseT; float4 alphaT; float4 colorAddFade; float4 options; float4 cameraRange; float4 sh[10]; float4 modelFade; float4 distort; float4 distortView; }
Texture2D baseMap : register(t0); Texture2D alphaMap : register(t1); Texture2D paletteMap : register(t2); Texture2D<float> sceneDepth : register(t3);
SamplerState linearClamp : register(s0); SamplerState linearWrap : register(s1);
// One row (particle-row-layout.js rowFields, 36 floats): view 0-2 (unused), column 0 + rotation 3-6, column 1 7-9, centre 10-11, colour 12-15,
// frame 16-19, next frame 20-23, uv scales 24-25, mirror 26-27, scroll 28-29, palette v 30, black point 31, frame blend 32, world point 33-35.
struct VSIn { float3 position : POSITION; float2 uv : TEXCOORD0; float4 r0 : TEXCOORD1; float4 r1 : TEXCOORD2; float4 r2 : TEXCOORD3; float4 r3 : TEXCOORD4; float4 r4 : TEXCOORD5; float4 r5 : TEXCOORD6; float4 r6 : TEXCOORD7; float4 r7 : TEXCOORD8; float4 r8 : TEXCOORD9; };
struct VSOut { float4 position : SV_Position; float2 uv : TEXCOORD0; float viewDepth : TEXCOORD1; nointerpolation float4 color : TEXCOORD2; nointerpolation float4 frame : TEXCOORD3; nointerpolation float4 next : TEXCOORD4; nointerpolation float4 scalesMirror : TEXCOORD5; nointerpolation float4 scrollProps : TEXCOORD6; nointerpolation float frameBlend : TEXCOORD7; float fade : TEXCOORD8; float3 normal : TEXCOORD9; };
// The plane of a sprite row (H3EK particle_render_hlsl billboard_basis) for billboard type modelFade.x: 2 x = the axis (velocity), y =
// normalize(cross(x, position - camera)); 3 the plane across the axis; 4 x = world up, y as 2; else the screen's axes. n = cross(x, y).
float3 eyePoint() { return -mul(float3(view[0][3], view[1][3], view[2][3]), (float3x3)view); }
void spritePlane(float3 col0, float3 world, out float3 x, out float3 y) {
  int type = (int)modelFade.x; float l = length(col0);
  if (type == 0 || !(l > 0.0)) { x = view[0].xyz; y = view[1].xyz; return; }
  float3 a = col0 / l;
  if (type == 3) { float3 p = abs(a.z) < 0.99 ? float3(0, 0, 1) : float3(1, 0, 0); x = normalize(cross(a, p)); y = cross(a, x); }
  else { x = a; float3 c = cross(a, world - eyePoint()); float cl = length(c); y = cl > 1e-9 ? c / cl : view[1].xyz; }
}
// three sprite_vert with the row fields (particle-batches.js materialFor): the world point through the view, the quad corner scaled by the
// object columns' lengths about the centre, rotated, in view space; size attenuation on (no perspective scaling of the offset).
VSOut VS(VSIn i) {
  float edge = 1.0; VSOut o; float3 col0 = float3(i.r0.w, i.r1.x, i.r1.y); float rotation = i.r1.z; float3 col1 = float3(i.r1.w, i.r2.x, i.r2.y); float2 center = i.r2.zw; float3 world = i.r8.yzw;
  // normal: the per-pixel lighting normal (particle_render_hlsl surface_basis): the plane's cross(x, y); curved particles (flag 8192) add
  // the unit direction from the centre to the corner (any curvature above 0: the shader normalizes tan(curvature) away).
  float4 mv; float3 nrm;
  // Oriented rows (flag 256, mesh particles: grenade-effects.js Vertical / ParallelToDirection quads): the columns are the quad's world
  // axes, the vertex = world + col0 (uv.x - centre.x) + col1 (uv.y - centre.y), as three draws the oriented PlaneGeometry.
  if (((int)options.y & 256) != 0) { float2 q = i.position.xy + 0.5 - center; mv = mul(view, float4(world + col0 * q.x + col1 * q.y, 1.0)); nrm = normalize(cross(col0, col1)); if (((int)options.y & 8192) != 0) { float3 r = col0 * q.x + col1 * q.y; float rl = length(r); if (rl > 1e-9) nrm += r / rl; } }
  else {
  mv = mul(view, float4(world, 1.0)); float2 scale = float2(length(col0), length(col1));
  float2 aligned = (i.position.xy - (center - 0.5)) * scale; float c = cos(rotation), s = sin(rotation);
  float2 planar = float2(c * aligned.x - s * aligned.y, s * aligned.x + c * aligned.y);
  float3 nx, ny; spritePlane(col0, world, nx, ny); nrm = cross(nx, ny);
  if (((int)options.y & 8192) != 0) { float pl = length(planar); if (pl > 1e-9) nrm += (nx * planar.x + ny * planar.y) / pl; }
  bool edged = ((int)options.y & 1024) != 0;
  if ((int)modelFade.x == 0 && !edged) mv.xy += planar;
  else {
    float3 x, y; spritePlane(col0, world, x, y); float3 wp = world + x * planar.x + y * planar.y; mv = mul(view, float4(wp, 1.0));
    if (edged) { float angle = asin(saturate(abs(dot(normalize(wp - eyePoint()), cross(x, y))))); edge = saturate(modelFade.z * (angle - modelFade.w)); } } }
  o.position = mul(projection, mv); o.position.z = (o.position.z + o.position.w) * 0.5; o.viewDepth = -mv.z; o.uv = i.uv;
  o.color = i.r3; o.frame = i.r4; o.next = i.r5; o.scalesMirror = i.r6; o.scrollProps = i.r7; o.frameBlend = i.r8.x;
  // particle_render_hlsl: alpha *= saturate(near_range * (depth - near_cutoff)) for every particle that is not first person; row fields
  // 0-1 = {1 / near range, near cutoff} (0 = none: first-person systems, rows with no fade data).
  // cameraRange.z = 1: this view is in first person on the actor the system sits on (header word 79 >= 1e6).
  o.fade = edge * (i.r0.x > 0.0 && cameraRange.z == 0.0 ? saturate(i.r0.x * (o.viewDepth - i.r0.y)) : 1.0); o.normal = nrm; return o;
}
// Model rows (flag 512: equipment mesh particles, equipment-scene.js nativeEquipmentParticle with a model): the particle model's own
// geometry, placed by the row's three object columns (fields 3-5, 7-9 and 0-2: the particle mesh's matrixWorld, rotation and size
// included) at its world point; the browser's equipmentModelFade per vertex (near fade from the view depth, the edge fade from the
// view-space normal for appearance flag 128 = row flag 1024).
struct ModelIn { float3 position : POSITION; float3 normal : NORMAL; float2 uv : TEXCOORD0; float4 r0 : TEXCOORD1; float4 r1 : TEXCOORD2; float4 r2 : TEXCOORD3; float4 r3 : TEXCOORD4; float4 r4 : TEXCOORD5; float4 r5 : TEXCOORD6; float4 r6 : TEXCOORD7; float4 r7 : TEXCOORD8; float4 r8 : TEXCOORD9; };
VSOut ModelVS(ModelIn i) {
  VSOut o; float3 col0 = float3(i.r0.w, i.r1.x, i.r1.y), col1 = float3(i.r1.w, i.r2.x, i.r2.y), col2 = i.r0.xyz, world = i.r8.yzw;
  float4 mv = mul(view, float4(world + col0 * i.position.x + col1 * i.position.y + col2 * i.position.z, 1.0));
  float3 n = col0 * (i.normal.x / max(dot(col0, col0), 1e-12)) + col1 * (i.normal.y / max(dot(col1, col1), 1e-12)) + col2 * (i.normal.z / max(dot(col2, col2), 1e-12));
  o.position = mul(projection, mv); o.position.z = (o.position.z + o.position.w) * 0.5; o.viewDepth = -mv.z; o.uv = i.uv;
  float fade = modelFade.x > 0.0 ? saturate(modelFade.x * (o.viewDepth - modelFade.y)) : 1.0;
  if (((int)options.y & 1024) != 0) { float3 nv = normalize(mul(view, float4(n, 0.0)).xyz); float angle = asin(saturate(abs(dot(nv, normalize(-mv.xyz))))); fade *= saturate(modelFade.z * (angle - modelFade.w)); }
  o.color = i.r3; o.frame = i.r4; o.next = i.r5; o.scalesMirror = i.r6; o.scrollProps = i.r7; o.frameBlend = i.r8.x; o.fade = fade; o.normal = n; return o;
}
// H3EK spherical_harmonics_fx ravi_order_0 / ravi_order_3 on the packed lighting constants (native-particle-material.js).
float3 ravi0() { return 0.886227 * sh[0].rgb / 3.1415926535; }
float3 ravi3(float3 n) { float3 x1 = float3(dot(n, sh[1].rgb), dot(n, sh[2].rgb), dot(n, sh[3].rgb)); float3 a = n.xyz * n.yzx; float3 x2 = float3(dot(a, sh[4].rgb), dot(a, sh[5].rgb), dot(a, sh[6].rgb)); float4 b = float4(n * n, 1.0 / 3.0); float3 x3 = float3(dot(b, sh[7]), dot(b, sh[8]), dot(b, sh[9])); return (0.886227 * sh[0].rgb - 1.023328 * x1 - 0.858086 * x2 - 0.429043 * x3) / 3.1415926535; }
// Textures three loaded with flipY (TextureLoader images) are stored top-down here: their v is mirrored (flags 32 base, 64 alpha, 128 palette).
float2 flipUv(float2 uv, int bit) { return ((int)options.y & bit) != 0 ? float2(uv.x, 1.0 - uv.y) : uv; }
// Address modes of the particle tag's textures (flags 16384 base, 32768 alpha, 65536 palette wrap; particle-rows.js particleWrap), else clamp.
float4 sampleAddressed(Texture2D map, float2 uv, int bit) { float4 s; if (((int)options.y & bit) != 0) s = map.Sample(linearWrap, uv); else s = map.Sample(linearClamp, uv); return s; }
float4 sampleParticle(float2 billboard, float4 frame, float scale, float2 scroll, float paletteV) {
  int albedo = (int)options.x;
  float2 sprite = billboard * frame.zw * scale + frame.xy + 0.5 * (1.0 - scale) * frame.zw + scroll * abs(frame.zw);
  float4 s = sampleAddressed(baseMap, flipUv(sprite * baseT.xy + baseT.zw, 32), 16384);
  if (albedo == 2 || albedo == 3 || albedo == 5) s = sampleAddressed(paletteMap, flipUv(float2(s.r, paletteV), 128), 65536);
  if (albedo == 1 || albedo == 3 || albedo == 4 || albedo == 5) s.a = sampleAddressed(alphaMap, flipUv((albedo == 1 || albedo == 3 ? billboard : sprite) * alphaT.xy + alphaT.zw, 64), 32768).a;
  return s;
}
// Distortion model rows (flag 4096 | 512; particle_templates _0_1_2_0_0_1_0_0_0_0 with particle_shared_vertex_shaders mesh_vertices,
// ___category_specialized_rendering): the vertex placed as ModelVS; COLOR1 = the particle's first frame axis in view (right, up) times
// sprite corner z, w = the vertex's view depth; TEXCOORD2 = the second axis times corner w; COLOR0.w = alpha with the near / edge fades.
struct DistortOut { float4 position : SV_Position; float2 uv : TEXCOORD0; float4 axis0 : TEXCOORD1; float2 axis1 : TEXCOORD2; float alpha : TEXCOORD3; nointerpolation float4 frame : TEXCOORD4; nointerpolation float4 scalesMirror : TEXCOORD5; nointerpolation float4 scrollProps : TEXCOORD6; };
DistortOut DistortVS(ModelIn i) {
  VSOut m = ModelVS(i); DistortOut o; float3 col0 = float3(i.r0.w, i.r1.x, i.r1.y), col1 = float3(i.r1.w, i.r2.x, i.r2.y);
  float3 a0 = mul(view, float4(col0, 0.0)).xyz, a1 = mul(view, float4(col1, 0.0)).xyz;
  o.position = m.position; o.uv = m.uv; o.axis0 = float4(a0.xy * distort.y, 0.0, m.viewDepth); o.axis1 = a1.xy * distort.z; o.alpha = i.r3.w * m.fade;
  o.frame = m.frame; o.scalesMirror = m.scalesMirror; o.scrollProps = m.scrollProps; return o;
}
// Distortion sprite rows (flag 4096 without 512; particle_templates _0_8_1_.. distortion_ring and the like, 12-01): the billboard placed
// as VS; its two axes in view space are the sprite's right and up, rotated, with the quad's full extent (the row columns' lengths already
// hold size x sprite corner z / w, so the corner factor is not applied again). Oriented rows (flag 256) use their world columns in view.
DistortOut DistortSpriteVS(VSIn i) {
  VSOut m = VS(i); DistortOut o; float3 col0 = float3(i.r0.w, i.r1.x, i.r1.y), col1 = float3(i.r1.w, i.r2.x, i.r2.y); float rotation = i.r1.z;
  float2 a0, a1;
  if (((int)options.y & 256) != 0) { a0 = mul(view, float4(col0, 0.0)).xy; a1 = mul(view, float4(col1, 0.0)).xy; }
  else { float c = cos(rotation), s = sin(rotation); float3 x, y; spritePlane(col0, i.r8.yzw, x, y); a0 = mul((float3x3)view, c * x + s * y).xy * length(col0); a1 = mul((float3x3)view, c * y - s * x).xy * length(col1); }
  o.position = m.position; o.uv = m.uv; o.axis0 = float4(a0, 0.0, m.viewDepth); o.axis1 = a1; o.alpha = i.r3.w * m.fade;
  o.frame = m.frame; o.scalesMirror = m.scalesMirror; o.scrollProps = m.scrollProps; return o;
}
// The view's opaque depth at a pixel as view distance, inverted through the projection this pass draws with (the VS stores
// (z_clip / w_clip + 1) / 2, so z_ndc = 2 depth - 1 and distance = B / (z_ndc + A) with A = P[2][2], B = P[2][3]). The page's
// cameraRange (nativeCameraRange) is only refreshed by the browser's depth capture, which native-only mode skips: it stayed at the
// material default (0.025, 180) under a 0.025 / 10240 camera, reading walls ~10% too near and fading soft particles there to zero.
float sceneDepthAt(float2 pixel) { float z = sceneDepth.Load(int3(int2(pixel), 0)); return projection[2][3] / ((2.0 * z - 1.0) + projection[2][2]); }
float3 srgbEncode(float3 c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(max(c, 0.0031308), 1.0 / 2.4) - 0.055; }
// The native distortion PS: t = base.xy (1, -1) screen_constants.z alpha depth-fade, projected on the two axes over the view depth, times
// distortion_scale (pixels); discarded when zero or when the scene at the pixel moved by r / 2048 is in front; out r / (W, H) / 32 (UV).
float4 DistortPS(DistortOut i) : SV_Target0 {
  float2 uv = lerp(i.uv, 1.0 - i.uv, i.scalesMirror.zw);
  float4 texel = sampleParticle(uv, i.frame, i.scalesMirror.x, i.scrollProps.xy, i.scrollProps.z); if (distort.w > 0.5) texel.rgb = srgbEncode(texel.rgb);
  // distortView.w (sprite rows): 1 = the warp map is a signed format (dxn = BC5_SNORM, read as [-1, 1]) that the scene export stored
  // biased (byte = value x 127 + 128); 2 = the plain distortion option, without the expensive option's second depth test; 4 = a
  // first-person system drawn under its own camera, where the world depth buffer does not apply.
  int mode = (int)distortView.w; if ((mode & 1) != 0) texel.xy = (texel.xy * 255.0 - 128.0) / 127.0;
  float depth = i.axis0.w, fade = (mode & 4) != 0 ? 1.0 : saturate((sceneDepthAt(i.position.xy) - depth) / max(colorAddFade.w, 0.00001));
  float screenZ = distortView.z * projection[1][1] * 0.5;
  float2 t = texel.xy * float2(1.0, -1.0) * screenZ * i.alpha * fade;
  float2 r = float2(dot(i.axis0.xy, t), dot(i.axis1, t)) / depth; r *= distort.x;
  if (dot(r, r) == 0.0) discard;
  if ((mode & 6) == 0 && saturate(sceneDepthAt(i.position.xy + r * 0.000488) - depth) == 0.0) discard;
  return float4(r * distortView.xy * 0.031251, 0.0, 1.0);
}
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; };
PSOut PS(VSOut i) {
  int flags = (int)options.y, lightingMode = (int)options.z, blend = (int)options.w;
  float2 uv = lerp(i.uv, 1.0 - i.uv, i.scalesMirror.zw);
  float4 texel = lerp(sampleParticle(uv, i.frame, i.scalesMirror.x, i.scrollProps.xy, i.scrollProps.z), sampleParticle(uv, i.next, i.scalesMirror.y, i.scrollProps.xy, i.scrollProps.z), i.frameBlend);
  // Soft depth (particle_render depth_fade): the view's opaque depth linearized with the GL window mapping the depth was written with.
  if ((flags & 1) != 0) { float sceneZ = sceneDepthAt(i.position.xy); texel.a *=saturate((sceneZ - i.viewDepth) / max(colorAddFade.w, 0.00001)); }
  if ((flags & 2) != 0) { float bp = min(0.99999, max(0.0, i.scrollProps.w)); float midpoint = (bp + 1.0) * 0.5; texel.a = midpoint * saturate((texel.a - bp) / (midpoint - bp)) + saturate(texel.a - midpoint); }
  float4 diffuse = i.color * texel; diffuse.a *= i.fade;
  // Lighting: per-pixel ravi (the vertex normal, lerp by alpha) or per-vertex ravi order 0.
  if ((flags & 4) != 0) { if (lightingMode == 1) { float3 nN = normalize(i.normal); diffuse.rgb *= lerp(ravi0(), ravi3(nN), diffuse.a); } else if (lightingMode == 2) diffuse.rgb *= ravi0(); }
  // particle_render_hlsl BLEND_MODE_SELF_ILLUM: only additive and add_src_times_srcalpha particles take the self-illumination exposure
  // (lighting.w, relative to the frame's); other blends (smoke, dust) take the frame exposure alone. The constant colour always takes it.
  float illum = blend == 1 || blend == 9 ? lighting.w : 1.0;
  if (blend == 2) diffuse.rgb = lerp(float3(1.0, 1.0, 1.0), diffuse.rgb, diffuse.a); else diffuse.rgb = diffuse.rgb * illum + colorAddFade.xyz * lighting.w;
  if (blend == 5) diffuse.rgb *= diffuse.a;
  PSOut o;
  if (blend == 2) { o.ldr = diffuse; o.hdr = diffuse; }
  else { float3 c = max(diffuse.rgb * eyeExposure.w, 0.0); o.ldr = float4(c, diffuse.a); o.hdr = float4(c / lighting.z, diffuse.a); }
  return o;
}
";
    // Host-owned projected shadows (docs/native-renderer.md): per job of the tick, in this view: the caster pass into the 512^2 depth
    // (the job's draws through CasterVS with the object pass's skinning, CULL_FRONT + bias), the volume pass (two stencil draws of the
    // 801310 quads through the 28e74c packet: z-fail marks 64), the receiver pass (the same quads, stencil EQUAL 64 then cleared, the
    // receiver shader over the scene depth / normals / structure depth, blended INV_SRC_ALPHA / SRC_ALPHA on both ranges).
    private void DrawShadows(DeviceContext ctx, ObjectStore store, ObjectFrame frame, ViewParams vp, ref int jobsDrawn, ref int casterDraws)
    {
        if (device == null || casterVertexShader == null || casterView == null || depthReadView == null || normalResource == null || structureResource == null || shadowConstants == null || volumeVertices == null) return;
        var dev = device; var constants = new float[84]; var viewGl = vp.View.ToArray(); var projGl = vp.Projection.ToArray(); int[] viewport = { vp.X, vp.Y, vp.W, vp.H };
        var atmosphere = frame.ShadowInput?.Atmosphere ?? new float[28]; var d = frame.Draws;
        void Upload() { var box = ctx.MapSubresource(shadowConstants, 0, MapMode.WriteDiscard, MapFlags.None); try { Marshal.Copy(constants, 0, box.DataPointer, 84); } finally { ctx.UnmapSubresource(shadowConstants, 0); } }
        if (frame.BoneCount > 0 && (bonesUploadedSequence != frame.Sequence || bonesUploadedStore != store)) { UploadBones(ctx, frame); bonesUploadedSequence = frame.Sequence; bonesUploadedStore = store; }
        foreach (var job in frame.ShadowJobs)
        {
            if (job.Draws.Count == 0 || job.TargetSize < 16) continue;
            ShadowViewConstants vc; try { var shadowFogEye = FogEyeFor(vp); vc = NativeShadows.ViewConstants(job, viewGl, projGl, viewport, ViewExposure(vp), atmosphere, new[] { shadowFogEye.X, shadowFogEye.Y, shadowFogEye.Z }); } catch { continue; }
            // (1) caster
            ctx.PixelShader.SetShaderResource(4, null); ctx.PixelShader.SetShaderResource(5, null);
            ctx.OutputMerger.SetRenderTargets(casterView, (RenderTargetView?)null); ctx.Rasterizer.SetViewport(0, 0, job.TargetSize, job.TargetSize, 0, 1);
            ctx.ClearDepthStencilView(casterView, DepthStencilClearFlags.Depth | DepthStencilClearFlags.Stencil, 1, 0);
            ctx.InputAssembler.InputLayout = casterLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
            ctx.VertexShader.Set(casterVertexShader); ctx.PixelShader.Set(casterPixelShader);
            ctx.VertexShader.SetConstantBuffer(1, objectDrawConstants); ctx.VertexShader.SetConstantBuffer(3, shadowConstants); ctx.PixelShader.SetConstantBuffer(2, objectMaterialConstants); ctx.PixelShader.SetConstantBuffer(3, shadowConstants);
            ctx.VertexShader.SetShaderResource(0, boneView); ctx.PixelShader.SetSampler(0, sampler);
            ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
            Array.Clear(constants, 0, constants.Length); Array.Copy(job.CasterViewRows, 0, constants, 0, 16); constants[28] = constants[29] = constants[30] = 1; Upload();
            float[]? current = null;
            foreach (int i in job.Draws)
            {
                int at = i * ObjectDrawBytes, geometryId = BitConverter.ToInt32(d, at), materialId = BitConverter.ToInt32(d, at + 4), firstIndex = BitConverter.ToInt32(d, at + 8), indexCount = BitConverter.ToInt32(d, at + 12), flags = BitConverter.ToInt32(d, at + 24);
                if (!store.Geometries.TryGetValue(geometryId, out var g) || g.Index == null || firstIndex < 0 || indexCount <= 0 || firstIndex + indexCount > g.IndexCount) continue;
                var record = (i < frame.DrawMaterial.Length ? frame.DrawMaterial[i] : null) ?? (frame.Materials.TryGetValue(materialId, out var baseRecord) ? baseRecord : null); if (record == null) continue;
                if (!ReferenceEquals(record, current))
                {
                    current = record; var mb = ctx.MapSubresource(objectMaterialConstants, 0, MapMode.WriteDiscard, MapFlags.None);
                    try { Marshal.Copy(record, 0, mb.DataPointer, ObjectMaterialBytes / 4); } finally { ctx.UnmapSubresource(objectMaterialConstants, 0); }
                    ctx.PixelShader.SetShaderResource(3, ((int)record[5] & 32) != 0 && store.Textures.TryGetValue((int)record[52], out var am) ? am : white);
                }
                bool cw = (flags & 2) != 0, both = (flags & 8) != 0; ctx.Rasterizer.State = both ? casterRasterNone : cw ? casterRasterCW : casterRasterCCW;
                var drawBox = ctx.MapSubresource(objectDrawConstants, 0, MapMode.WriteDiscard, MapFlags.None);
                try { Marshal.Copy(d, at, drawBox.DataPointer, ObjectDrawBytes); } finally { ctx.UnmapSubresource(objectDrawConstants, 0); }
                ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(g.Position!, 12, 0), new VertexBufferBinding(g.Uv!, 8, 0), new VertexBufferBinding(g.SkinIndex!, 8, 0), new VertexBufferBinding(g.SkinWeight!, 16, 0));
                ctx.InputAssembler.SetIndexBuffer(g.Index, Format.R32_UInt, 0);
                ctx.DrawIndexed(indexCount, firstIndex, 0); casterDraws++;
            }
            // (2) volume: stencil 64 where the box's back faces pass behind the scene and its front faces do not (z-fail).
            ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView); ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
            ctx.InputAssembler.InputLayout = volumeLayout; ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(volumeVertices, 8, 0));
            ctx.VertexShader.Set(volumeVertexShader); ctx.PixelShader.Set(null);
            Array.Copy(vc.VolumeViewRows, 0, constants, 0, 16); Array.Copy(vc.VolumeNodeRows, 0, constants, 16, 12); Array.Copy(vc.Compression, 0, constants, 28, 8); Array.Copy(vc.Lighting, 0, constants, 36, 40); Array.Copy(vc.Exposure, 0, constants, 76, 4);
            constants[80] = job.Alpha; constants[81] = job.Filter; constants[82] = 1; constants[83] = 1; Upload();
            ctx.OutputMerger.SetBlendState(colorMaskNone); ctx.OutputMerger.SetDepthStencilState(volumeStencilA, 64); ctx.Rasterizer.State = shadowCullBack; ctx.Draw(84, 0);
            ctx.OutputMerger.SetDepthStencilState(volumeStencilB, 64); ctx.Rasterizer.State = shadowCullFront; ctx.Draw(84, 0);
            // (3) receiver over the marked pixels (the depth plane read-only so it can be sampled; the stencil is cleared on pass).
            ctx.OutputMerger.SetRenderTargets(depthReadView, sceneLdrView, sceneHdrView);
            ctx.PixelShader.Set(receiverPixelShader); ctx.PixelShader.SetShaderResource(4, casterResource); ctx.PixelShader.SetShaderResource(5, depthResource); ctx.PixelShader.SetShaderResource(6, normalResource); ctx.PixelShader.SetShaderResource(7, structureResource); ctx.PixelShader.SetSampler(1, pointClamp);
            ctx.OutputMerger.SetBlendState(receiverBlend); ctx.OutputMerger.SetDepthStencilState(receiverStencil, 64); ctx.Rasterizer.State = shadowCullBack; ctx.Draw(84, 0);
            jobsDrawn++;
        }
        for (int k = 4; k <= 7; k++) ctx.PixelShader.SetShaderResource(k, null); ctx.VertexShader.SetShaderResource(0, null);
        ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView); ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
        ctx.Rasterizer.State = cullBack; ctx.OutputMerger.SetDepthStencilState(depthState); ctx.OutputMerger.SetBlendState(blendOpaque);
    }
    // 801310 packed volume quads expanded by 2a337a ((0,1,2),(0,2,3)): 84 vertices of int16x4 (halo3-shadow-volume.js vertices()).
    private static readonly short[] VolumeQuadVertices = { 32767, 32767, 13573, 0, 32767, 13573, 32767, 0, 32767, 13573, -32767, 0, 32767, 32767, 13573, 0, 32767, 13573, -32767, 0, 32767, 32767, -13573, 0, 32767, 13573, 32767, 0, 32767, -13573, 32767, 0, 32767, -13573, -32767, 0, 32767, 13573, 32767, 0, 32767, -13573, -32767, 0, 32767, 13573, -32767, 0, 32767, -13573, 32767, 0, 32767, -32767, 13573, 0, 32767, -32767, -13573, 0, 32767, -13573, 32767, 0, 32767, -32767, -13573, 0, 32767, -13573, -32767, 0, -21845, 32767, 13573, 0, -21845, 32767, -13573, 0, -32767, 13573, -32767, 0, -21845, 32767, 13573, 0, -32767, 13573, -32767, 0, -32767, 13573, 32767, 0, -32767, 13573, 32767, 0, -32767, 13573, -32767, 0, -32767, -13573, -32767, 0, -32767, 13573, 32767, 0, -32767, -13573, -32767, 0, -32767, -13573, 32767, 0, -32767, -13573, 32767, 0, -32767, -13573, -32767, 0, -21845, -32767, -13573, 0, -32767, -13573, 32767, 0, -21845, -32767, -13573, 0, -21845, -32767, 13573, 0, 32767, 32767, 13573, 0, 32767, 32767, -13573, 0, -21845, 32767, -13573, 0, 32767, 32767, 13573, 0, -21845, 32767, -13573, 0, -21845, 32767, 13573, 0, 32767, -32767, 13573, 0, -21845, -32767, 13573, 0, -21845, -32767, -13573, 0, 32767, -32767, 13573, 0, -21845, -32767, -13573, 0, 32767, -32767, -13573, 0, 32767, 13573, 32767, 0, -32767, 13573, 32767, 0, -32767, -13573, 32767, 0, 32767, 13573, 32767, 0, -32767, -13573, 32767, 0, 32767, -13573, 32767, 0, 32767, 13573, -32767, 0, 32767, -13573, -32767, 0, -32767, -13573, -32767, 0, 32767, 13573, -32767, 0, -32767, -13573, -32767, 0, -32767, 13573, -32767, 0, 32767, 13573, 32767, 0, 32767, 32767, 13573, 0, -21845, 32767, 13573, 0, 32767, 13573, 32767, 0, -21845, 32767, 13573, 0, -32767, 13573, 32767, 0, 32767, -13573, -32767, 0, 32767, -32767, -13573, 0, -21845, -32767, -13573, 0, 32767, -13573, -32767, 0, -21845, -32767, -13573, 0, -32767, -13573, -32767, 0, 32767, 32767, -13573, 0, 32767, 13573, -32767, 0, -32767, 13573, -32767, 0, 32767, 32767, -13573, 0, -32767, 13573, -32767, 0, -21845, 32767, -13573, 0, 32767, -13573, 32767, 0, -32767, -13573, 32767, 0, -21845, -32767, 13573, 0, 32767, -13573, 32767, 0, -21845, -32767, 13573, 0, 32767, -32767, 13573, 0 };
    private const string ShadowSource = @"
// Host-owned projected shadows (docs/native-renderer.md): the native caster vertex shader 25454/25428 on this tick's object draws
// (the object pass's skinning, then the job's View_Projection rows), the 801310 volume quads through the 28e74c packet rows for the
// stencil marking, and the captured receiver 28356/28358/28362 (halo3-shadow-receiver.js) over the marked pixels.
cbuffer Draw : register(b1) { int4 head0; int4 head1; float4x4 model; float4 normal0; float4 normal1; float4 normal2; float4x4 bind; float4x4 bindInverse; float4 sh[10]; float4 lightDirection; float4 lightIntensity; float4 drawPad; }
cbuffer ObjectMaterial : register(b2) { float4 m0; float4 m1; float4 m2; float4 albedoSide; float4 baseT; float4 detailT; float4 changeT; float4 c0; float4 c1; float4 c2; float4 c3; float4 mapT; float4 diffuseColor; float4 alphaTest; float4 alphaT; }
// viewRows: the pass's View_Projection rows (caster: the job's; volume/receiver: the view's d3dViewRows); nodeRows / scale / offset: the
// volume packet; lightingC c0-c9, exposureC and params {alpha, filter, structureOnly, objectCoverage}: the receiver constants.
cbuffer Shadow : register(b3) { float4 viewRows[4]; float4 nodeRows[3]; float4 positionScale; float4 positionOffset; float4 lightingC[10]; float4 exposureC; float4 params; }
StructuredBuffer<float4x4> bones : register(t0);
Texture2D alphaMap : register(t3); SamplerState baseSampler : register(s0);
Texture2D<float> shadowMap : register(t4); Texture2D<float> sceneDepth : register(t5); Texture2D sceneNormal : register(t6); Texture2D<float> structureDepth : register(t7); SamplerState pointClamp : register(s1);
struct CasterIn { float3 position : POSITION; float2 uv : TEXCOORD0; uint4 skinIndex : TEXCOORD1; float4 skinWeight : TEXCOORD2; };
struct CasterOut { float4 position : SV_Position; float2 uv : TEXCOORD0; };
CasterOut CasterVS(CasterIn i) {
  float4 p = float4(i.position, 1.0);
  if ((head1.z & 1) != 0) {
    int bb = head1.x;
    float4x4 skin = i.skinWeight.x * bones[bb + i.skinIndex.x] + i.skinWeight.y * bones[bb + i.skinIndex.y] + i.skinWeight.z * bones[bb + i.skinIndex.z] + i.skinWeight.w * bones[bb + i.skinIndex.w];
    skin = mul(bindInverse, mul(skin, bind)); p = mul(skin, p);
  }
  float4 world = mul(model, p); world /= world.w;
  CasterOut o; o.position = float4(dot(world, viewRows[0]), dot(world, viewRows[1]), dot(world, viewRows[2]), dot(world, viewRows[3])); o.uv = i.uv; return o;
}
// shadow_generate with alpha_test (H3EK alpha_test_fx): the material's alpha map clipped at 0.5, as the object pass clips.
void CasterPS(CasterOut i) { if (((int)m1.y & 32) != 0 && alphaMap.Sample(baseSampler, i.uv * alphaT.xy + alphaT.zw).a < 0.5) discard; }
struct VolumeIn { float4 position : POSITION; };
struct VolumeOut { float4 position : SV_Position; };
VolumeOut VolumeVS(VolumeIn i) {
  float4 p = float4(i.position.xyz * positionScale.xyz + positionOffset.xyz, 1.0);
  float4 w = float4(dot(p, nodeRows[0]), dot(p, nodeRows[1]), dot(p, nodeRows[2]), 1.0);
  VolumeOut o; o.position = float4(dot(w, viewRows[0]), dot(w, viewRows[1]), dot(w, viewRows[2]), dot(w, viewRows[3])); return o;
}
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; };
float shadowTap(float2 uv, float reference) { return shadowMap.Sample(pointClamp, uv) >= reference ? 1.0 : 0.0; }
PSOut ReceiverPS(VolumeOut i) {
  int3 p = int3(int2(i.position.xy), 0); float depth = sceneDepth.Load(p); float4 normal = sceneNormal.Load(p);
  PSOut o;
  // Structure-only receivers: a pixel written after the structure depth copy receives only when the object pass marked it (normal alpha 1).
  if (params.z > 0.5 && depth != structureDepth.Load(p) && !(params.w > 0.5 && normal.a > 0.5)) { o.ldr = float4(0, 0, 0, 1); o.hdr = float4(0, 0, 0, 1); return o; }
  float2 nativePixel = i.position.xy;
  float z = 1.0 / (depth * lightingC[8].x + lightingC[8].y);
  float4 q = float4(z * (nativePixel * lightingC[7].xy + lightingC[7].zw), z, 1.0);
  float projected = dot(q, lightingC[2]);
  float cosine = saturate(dot(normal.rgb * 2.0 - 1.0, lightingC[9].xyz));
  float fade = saturate(projected * 2.0 - 1.0); fade *= fade; fade = (1.0 - fade * fade) * params.x;
  float strength = cosine * fade, attenuation = 1.0; int filter = (int)params.y;
  if (strength > 0.001) {
    float2 uv = float2(dot(q, lightingC[0]), dot(q, lightingC[1])); float visibility;
    if (filter == 0) visibility = shadowTap(uv, projected);
    else {
      float2 xy = frac(uv * 512.0 + (filter == 1 ? 0.5 : 0.0)), inv = 1.0 - xy;
      if (filter == 1) {
        float h = 1.0 / 1024.0;
        visibility = inv.x * inv.y * shadowTap(uv + float2(-h, -h), projected) + xy.x * inv.y * shadowTap(uv + float2(h, -h), projected);
        visibility += xy.y * inv.x * shadowTap(uv + float2(-h, h), projected);
        visibility += xy.y * xy.x * shadowTap(uv + float2(h, h), projected);
      } else {
        float h = 1.0 / 512.0;
        visibility = inv.y * inv.x * shadowTap(uv + float2(-h, -h), projected) + inv.y * shadowTap(uv + float2(0.0, -h), projected);
        visibility += xy.x * inv.y * shadowTap(uv + float2(h, -h), projected);
        visibility += inv.x * shadowTap(uv + float2(-h, 0.0), projected);
        visibility += shadowTap(uv, projected);
        visibility += xy.x * shadowTap(uv + float2(h, 0.0), projected);
        visibility += xy.y * inv.x * shadowTap(uv + float2(-h, h), projected);
        visibility += xy.y * shadowTap(uv + float2(0.0, h), projected);
        visibility += xy.y * xy.x * shadowTap(uv + float2(h, h), projected);
      }
    }
    float base = 1.01 - fade * cosine;
    attenuation = saturate((filter == 2 ? strength * visibility * 0.25 : visibility * strength) + base); attenuation *= attenuation;
  }
  float3 radiance = (-z * lightingC[3].xyz + lightingC[4].xyz) * exposureC.x; float3 high = radiance / exposureC.y;
  o.ldr = float4(radiance, attenuation * exposureC.w); o.hdr = float4(high, attenuation * exposureC.z); return o;
}
";
    private BlendState ObjectBlendState(Device dev, float[] r)
    {
        int blending = (int)r[160], src = (int)r[161], dst = (int)r[162], eq = (int)r[164], srcA = (int)r[166], dstA = (int)r[167]; bool premultiplied = r[165] != 0;
        var key = (blending, src, dst, eq, srcA, dstA, premultiplied);
        if (objectBlendStates.TryGetValue(key, out var known)) return known;
        var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add; t.IsBlendEnabled = true;
        switch (blending)
        {
            case 1: t.SourceBlend = premultiplied ? BlendOption.One : BlendOption.SourceAlpha; t.DestinationBlend = BlendOption.InverseSourceAlpha; t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.InverseSourceAlpha; break;
            case 2: t.SourceBlend = premultiplied ? BlendOption.One : BlendOption.SourceAlpha; t.DestinationBlend = BlendOption.One; t.SourceAlphaBlend = premultiplied ? BlendOption.One : BlendOption.SourceAlpha; t.DestinationAlphaBlend = BlendOption.One; break;
            case 3: t.SourceBlend = BlendOption.Zero; t.DestinationBlend = BlendOption.InverseSourceColor; t.SourceAlphaBlend = BlendOption.Zero; t.DestinationAlphaBlend = BlendOption.One; break;
            case 4: t.SourceBlend = BlendOption.Zero; t.DestinationBlend = BlendOption.SourceColor; t.SourceAlphaBlend = BlendOption.Zero; t.DestinationAlphaBlend = BlendOption.SourceAlpha; break;
            case 5: t.SourceBlend = BlendFactorOf(src, false); t.DestinationBlend = BlendFactorOf(dst, false); t.SourceAlphaBlend = BlendFactorOf(srcA >= 0 ? srcA : src, true); t.DestinationAlphaBlend = BlendFactorOf(dstA >= 0 ? dstA : dst, true); t.BlendOperation = t.AlphaBlendOperation = BlendEquationOf(eq); break;
            default: t.IsBlendEnabled = false; break;
        }
        MaskNormalTarget(ref desc); var state = new BlendState(dev, desc); objectBlendStates[key] = state; return state;
    }
    private static BlendOption BlendFactorOf(int f, bool alpha) => f switch
    {
        200 => BlendOption.Zero, 201 => BlendOption.One, 202 => alpha ? BlendOption.SourceAlpha : BlendOption.SourceColor, 203 => alpha ? BlendOption.InverseSourceAlpha : BlendOption.InverseSourceColor,
        204 => BlendOption.SourceAlpha, 205 => BlendOption.InverseSourceAlpha, 206 => BlendOption.DestinationAlpha, 207 => BlendOption.InverseDestinationAlpha,
        208 => alpha ? BlendOption.DestinationAlpha : BlendOption.DestinationColor, 209 => alpha ? BlendOption.InverseDestinationAlpha : BlendOption.InverseDestinationColor, 210 => BlendOption.SourceAlphaSaturate,
        211 or 213 => BlendOption.BlendFactor, 212 or 214 => BlendOption.InverseBlendFactor, _ => BlendOption.One,
    };
    private static BlendOperation BlendEquationOf(int e) => e switch { 101 => BlendOperation.Subtract, 102 => BlendOperation.ReverseSubtract, 103 => BlendOperation.Minimum, 104 => BlendOperation.Maximum, _ => BlendOperation.Add };
    // three's depthWrite and depthFunc (0 never, 1 always, 2 less, 3 less-equal, 4 equal, 5 greater-equal, 6 greater, 7 not-equal).
    private DepthStencilState ObjectDepthState(Device dev, float[] r)
    {
        bool write = r[55] != 0; int func = (int)r[54]; if (write && func == 3) return depthState!;
        var key = (write, func); if (objectDepthStates.TryGetValue(key, out var known)) return known;
        var comparison = func switch { 0 => Comparison.Never, 1 => Comparison.Always, 2 => Comparison.Less, 4 => Comparison.Equal, 5 => Comparison.GreaterEqual, 6 => Comparison.Greater, 7 => Comparison.NotEqual, _ => Comparison.LessEqual };
        var state = new DepthStencilState(dev, new DepthStencilStateDescription { IsDepthEnabled = true, DepthWriteMask = write ? DepthWriteMask.All : DepthWriteMask.Zero, DepthComparison = comparison, IsStencilEnabled = false });
        objectDepthStates[key] = state; return state;
    }
    // The cull state (0 none, 1 back CCW, 2 back CW, 3 front CCW, 4 front CW) with three's polygonOffset (factor -> slope
    // scaled bias, units -> depth bias, as ANGLE maps them).
    private RasterizerState ObjectRasterState(Device dev, int cull, float factor, float units)
    {
        var key = (cull, factor, units); if (objectRasterStates.TryGetValue(key, out var known)) return known;
        var state = new RasterizerState(dev, new RasterizerStateDescription { CullMode = cull == 0 ? CullMode.None : cull <= 2 ? CullMode.Back : CullMode.Front, FillMode = FillMode.Solid, IsFrontCounterClockwise = cull == 0 || cull == 1 || cull == 3, IsDepthClipEnabled = true, SlopeScaledDepthBias = factor, DepthBias = (int)units, DepthBiasClamp = 0 });
        objectRasterStates[key] = state; return state;
    }
    // Object shader (phase 3 step 1): three's skinning (bindMatrixInverse x sum(w bone) x bindMatrix), the browser's
    // object albedo chain (native-object-lighting.js albedoShade: base/detail/change maps with gammas, albedo colour,
    // change colours; three's map path for unbound materials) and the SH diffuse of the lighting packet (objectSH:
    // ravi order 3, as the shade block's `lighting`), with the diffuse coefficient; writes the map's LDR/HDR ranges.
    // Not yet: PRT, specular models, emission, bump, alpha test, fog, simple lights, transparents.
    // Object shader (phase 3 step 2): three's skinning, the browser's object albedo chain, bump mapping (authored or
    // derivative frame), the probe-lit shade block of native-object-lighting.js (two-lobe phong, cook-torrance with the
    // lookup tables and the order-3 quadratic bands, single-lobe phong; anti-shadow; PRT from the vertex streams; the
    // dynamic environment cube pair; self illumination modes 1-7). Step 3: transparent draws (three's blend state, the
    // chain's alpha, premultiplied alpha, the scene radiance contracts) and three's unlit MeshBasicMaterial on the fallback
    // path. Not yet: simple lights, fog, per-pixel environment cubes, meter/plasma/halogram emission, overlays, warp.
    private const string ObjectSource = @"
cbuffer Frame : register(b0) { float4x4 view; float4x4 projection; float4 eyeExposure; float4 lightRanges; float4 lighting; float4 ablate; }
cbuffer Draw : register(b1) { int4 head0; int4 head1; float4x4 model; float4 normal0; float4 normal1; float4 normal2; float4x4 bind; float4x4 bindInverse; float4 sh[10]; float4 lightDirection; float4 lightIntensity; float4 drawPad; }
// Dynamic simple lights (packet section 14, slice/native-dynamic-lights.js): the presented view's list, five float4 a light.
cbuffer SimpleLights : register(b4) { int4 simpleLightCount; float4 simpleLights[40]; }
// H3EK simple_lights_fx calculate_simple_light / calc_simple_lights_analytical over the GPU light list. safe_pow(x, 0) = 1 (DX11).
void simpleLightTerms(float3 p, float3 n, float3 r, float power, out float3 diffuse, out float3 specular) {
  diffuse = float3(0, 0, 0); specular = float3(0, 0, 0);
  for (int i = 0; i < 8; i++) { if (i >= simpleLightCount.x) break;
    float4 a = simpleLights[i * 5], b = simpleLights[i * 5 + 1], c = simpleLights[i * 5 + 2], f = simpleLights[i * 5 + 3];
    float3 l = a.xyz - p; float d2 = dot(l, l); if (d2 >= simpleLights[i * 5 + 4].x) continue; l *= rsqrt(d2);
    float2 fall = max(float2(0.0001, 0.0001), float2(1.0 / (a.w + d2), dot(l, b.xyz)) * f.xy + f.zw); fall.y = pow(fall.y, c.w) + b.w;
    float3 radiance = c.xyz * (saturate(fall.x) * saturate(fall.y));
    diffuse += radiance * max(0.05, dot(n, l)); specular += radiance * (power == 0.0 ? 1.0 : pow(max(0.0, dot(l, r)), power));
  }
  specular *= power;
}
// The material record (slice/native-view-objects.js materialRecord): 52 float4, named by their first use.
cbuffer ObjectMaterial : register(b2) {
  float4 m0; float4 m1; float4 m2; float4 albedoSide; float4 baseT; float4 detailT; float4 changeT; float4 c0; float4 c1; float4 c2; float4 c3; float4 mapT; float4 diffuseColor; float4 alphaTest; float4 alphaT;
  float4 opacityModel;      // opacity, material model, polygon offset factor, units
  float4 specT;             // specular map transform
  float4 phongPower;        // normal power, glancing power, fresnel steepness, albedo tint blend
  float4 phongScale;        // specular coefficient, analytical, area, anti-shadow
  float4 normalTintRough;   // normal tint xyz, single-lobe roughness
  float4 glancingTintBump;  // glancing tint xyz, bump detail coefficient
  float4 cookParameters;    // specular coefficient, albedo blend, env contribution, roughness
  float4 cookFresnelEnv;    // fresnel xyz, env roughness scale
  float4 cookTintEnv;       // tint xyz, env contribution
  float4 bumpT; float4 bumpDetailT;
  float4 mapIds;            // bump, bump detail, specular, material texture ids
  float4 envTintBlend;      // env tint xyz, cube blend
  float4 cubesSingle;       // cube 0, cube 1, single tint x, single tint y
  float4 singleIllum;       // single tint z, illum mode, illum alpha, illum primary blend
  float4 illumColorIntensity; float4 illumT;
  float4 illumIds;          // illum texture, illum gamma, illum detail texture, illum detail gamma
  float4 illumDetailT; float4 illumChannel0; float4 illumChannel1; float4 illumChannel2;
  float4 meterOn;           // meter colour on xyz, meter value
  float4 meterOff; float4 materialT;
  float4 flags2;            // three blending, blendSrc, blendDst, MATERIAL_FLAG2
  float4 blendExtra;        // blendEquation, premultipliedAlpha, blendSrcAlpha, blendDstAlpha
  // Halogram overlays_fx / warp_fx (record words 168-207, 11-24).
  float4 overlayEdge;       // overlay mode, edge fade, edge fade power, overlay intensity
  float4 overlayT; float4 overlayDetailT; float4 overlayMultiplyT;
  float4 overlayTintWarp;   // overlay tint xyz, warp texture id
  float4 overlayGammas;     // overlay, detail, multiply gamma
  float4 edgeCenter; float4 edgeEdge; float4 warpT; float4 warpAmount;
}
StructuredBuffer<float4x4> bones : register(t0);
Texture2D baseMap : register(t0); Texture2D detailMap : register(t1); Texture2D changeMap : register(t2); Texture2D alphaMap : register(t3);
Texture2D bumpMap : register(t4); Texture2D bumpDetailMap : register(t5); Texture2D specularMap : register(t6); Texture2D materialMap : register(t7);
Texture2D illumMap : register(t8); Texture2D illumDetailMap : register(t9);
TextureCube cube0 : register(t10); TextureCube cube1 : register(t11);
Texture2D noiseAMap : register(t12); Texture2D noiseBMap : register(t13); Texture2D area7Map : register(t14);
// per_pixel environment_mapping: the material's own authored cube (record word 112 as an object texture, MATERIAL_FLAG2 128); plasma noise B
// (record words 152-153, transform 44-47); the scene LDR copy the camouflage shell samples.
TextureCube perPixelCube : register(t15); Texture2D plasmaNoiseMap : register(t16); Texture2D camoScene : register(t17);
// Halogram overlay, overlay detail, overlay multiply and warp maps (record words 195, 199, 206, 187).
Texture2D overlayMap : register(t18); Texture2D overlayDetailMap : register(t19); Texture2D overlayMultiplyMap : register(t20); Texture2D warpMap : register(t21);
// Terrain shaders on objects (rmtr, MATERIAL_FLAG2 65536; record word 200 = the shader tag id): the map pass's terrain constants
// (TerrainConstantsFrom) for the draw's material and its 17 maps (blend map, then base / detail / bump / detail bump per layer).
cbuffer ObjectTerrain : register(b5) { float4 otTransform[17]; float4 otAddress[17]; float4 otLayers[4]; float4 otLighting[4]; float4 otSpecular[4]; float4 otSpecTint[4]; float4 otActive; float4 otMisc; float4 otDynamicMaterial; float4 otTransition; }
Texture2D objectTerrainMap0 : register(t22); Texture2D objectTerrainMap1 : register(t23); Texture2D objectTerrainMap2 : register(t24); Texture2D objectTerrainMap3 : register(t25); Texture2D objectTerrainMap4 : register(t26); Texture2D objectTerrainMap5 : register(t27); Texture2D objectTerrainMap6 : register(t28); Texture2D objectTerrainMap7 : register(t29); Texture2D objectTerrainMap8 : register(t30); Texture2D objectTerrainMap9 : register(t31); Texture2D objectTerrainMap10 : register(t32); Texture2D objectTerrainMap11 : register(t33); Texture2D objectTerrainMap12 : register(t34); Texture2D objectTerrainMap13 : register(t35); Texture2D objectTerrainMap14 : register(t36); Texture2D objectTerrainMap15 : register(t37); Texture2D objectTerrainMap16 : register(t38);
SamplerState baseSampler : register(s0); SamplerState lookupSampler : register(s1);
struct VSIn { float3 position : POSITION; float3 normal : NORMAL; float2 uv : TEXCOORD0; uint4 skinIndex : TEXCOORD1; float4 skinWeight : TEXCOORD2; float3 tangent : TEXCOORD3; float3 binormal : TEXCOORD4; float4 prtA : TEXCOORD5; float4 prtB : TEXCOORD6; float4 prtC : TEXCOORD7; };
cbuffer Atmosphere : register(b6) { float4 atmosphere[7]; }
cbuffer FogEye : register(b7) { float4 fogEye; } // the scattering eye (NativeRenderer.FogEyeFor): orbit = the target, not the parked camera
// local-scene.js nativeScattering (BEGIN NATIVE ATMOSPHERE), per vertex: the halo3 skya scattering of the selected atmosphere vectors
// (render flag 1 = disabled vectors, flag 2 = the custom setting's, else the frame blend; atmosphere[1].w < 0 = disabled).
void nativeScattering(float3 eye, float3 p, out float3 ext, out float3 scatter) {
  ext = float3(1, 1, 1); scatter = float3(0, 0, 0); if (atmosphere[1].w < 0.0) return;
  float3 delta = eye - p; float distanceToPoint = length(delta), cosTheta = -dot(delta / max(distanceToPoint, 1e-6), atmosphere[0].xyz);
  float dist = min(max(distanceToPoint + atmosphere[0].w, 0.0), atmosphere[1].w);
  float h0 = max(eye.z - atmosphere[3].w, 0.0), h1 = max(p.z - atmosphere[3].w, 0.0), diff = h0 - h1;
  float2 heights = float2(atmosphere[4].w, atmosphere[5].w), density;
  if (diff * diff > 0.001) density = -(exp2(-h0 * 1.4426950408889634 / heights) - exp2(-h1 * 1.4426950408889634 / heights)) * dist * heights / diff;
  else density = exp2(-h0 * 1.4426950408889634 / heights) * dist;
  ext = exp2(-(atmosphere[2].xyz * density.y + atmosphere[3].xyz * density.x));
  float3 phase = atmosphere[4].xyz * (1.0 + cosTheta * cosTheta) + atmosphere[5].xyz * pow(atmosphere[2].w - atmosphere[6].x * cosTheta, -1.5);
  scatter = atmosphere[1].xyz * phase * (1.0 - ext);
}
struct VSOut { float4 position : SV_Position; float3 P : TEXCOORD0; float3 N : TEXCOORD1; float2 uv : TEXCOORD2; float3 T : TEXCOORD3; float3 B : TEXCOORD4; float4 prt : TEXCOORD5; float prtType : TEXCOORD6; float3 EXT : TEXCOORD7; float3 INS : TEXCOORD8; };
// MCC entry_points.fx static_prt_* (native-object-lighting.js prtVertex): M = the local-to-world rotation, n = the
// deformed world vertex normal. Returns (prtMono / raviMono, prtMono, c0 * pi / .886227, min(n . -L, prtMono)).
float4 objectPrtTerms(float3x3 M, float3 n, float4 prtA, float4 prtB, float4 prtC, out float prtType) {
  prtType = prtC.w; float4 prt = float4(1, 0, 1, 0); if (prtType < 0.5) return prt;
  float3 shLinear = sh[1].xyz + sh[2].xyz + sh[3].xyz; float4 sh3120 = float4(shLinear / 3.0, dot(sh[0].xyz, float3(1, 1, 1) / 3.0));
  float prtMono, raviMono, cz;
  if (prtType < 1.5) { cz = prtA.x; raviMono = (0.886227 * sh3120.w) / 3.1415926535; prtMono = cz * sh3120.w; }
  else {
    float4 coefficients = prtType < 2.5 ? 2.0 * prtA - 1.0 : prtA; cz = coefficients.x;
    float3 local = mul(transpose(M), sh3120.xyz); prtMono = dot(float4(sh3120.w, local.y, -local.z, local.x), coefficients);
    if (prtType < 2.5) raviMono = (0.886227 * sh3120.w - 1.023328 * dot(n, sh3120.xyz)) / 3.1415926535;
    else {
      float4 sh457 = (sh[4] + sh[5] + sh[6]) / 3.0, sh8866 = (sh[7] + sh[8] + sh[9]) / 3.0; float3x3 Mt = transpose(M); float3 rx = Mt[0], ry = Mt[1], rz = Mt[2]; float4 r4567; // GLSL M[k] = column k
      r4567.x = -dot(rx * ry.yzx + rx.yzx * ry, sh457.xyz) - dot(rx * ry, sh8866.xyz);
      r4567.y = dot(ry * rz.yzx + ry.yzx * rz, sh457.xyz) + dot(ry * rz, sh8866.xyz);
      r4567.z = dot(rz.yzx * rz * -1.73205080756, sh457.xyz) + dot(float4(rz * rz, 1.0 / 3.0) * (0.5 * -1.73205080756), sh8866);
      r4567.w = dot(rx * rz.yzx + rx.yzx * rz, sh457.xyz) + dot(rx * rz, sh8866.xyz);
      float r8 = -dot(rx * rx.yzx - ry.yzx * ry, sh457.xyz) - dot(0.5 * (rx * rx - ry * ry), sh8866.xyz);
      prtMono += dot(r4567, prtB) + r8 * prtC.x;
      raviMono = (0.886227 * sh3120.w - 1.023328 * dot(n, sh3120.xyz) - 0.858086 * dot(n * n.yzx, sh457.xyz) - 0.429043 * dot(float4(n * n, 1.0 / 3.0), sh8866)) / 3.1415926535;
    }
  }
  prtMono = max(prtMono, 0.01); raviMono = max(raviMono, 0.01);
  return float4(prtMono / raviMono, prtMono, cz * 3.1415926535 / 0.886227, min(dot(n, -normalize(shLinear)), prtMono));
}
VSOut VS(VSIn i) {
  float4 p = float4(i.position, 1.0); float3 n = i.normal, t = i.tangent, b = i.binormal;
  if ((head1.z & 1) != 0) {
    int bb = head1.x;
    float4x4 skin = i.skinWeight.x * bones[bb + i.skinIndex.x] + i.skinWeight.y * bones[bb + i.skinIndex.y] + i.skinWeight.z * bones[bb + i.skinIndex.z] + i.skinWeight.w * bones[bb + i.skinIndex.w];
    skin = mul(bindInverse, mul(skin, bind));
    p = mul(skin, p); n = mul((float3x3)skin, n); t = mul((float3x3)skin, t); b = mul((float3x3)skin, b);
  }
  float4 world = mul(model, p);
  float3x3 nm = transpose(float3x3(normal0.xyz, normal1.xyz, normal2.xyz));
  float3x3 M = (float3x3)model; // three's mat3(modelMatrix): columns = the model's rotate_x/y/z
  VSOut o; float4 v = mul(view, world); o.position = mul(projection, v); o.position.z = (o.position.z + o.position.w) * 0.5;
  o.P = world.xyz; o.N = mul(nm, n); o.uv = i.uv; o.T = mul(M, t); o.B = mul(M, b);
  float3 wn = normalize(o.N);
  int f2 = (int)flags2.w;
  if ((f2 & 16384) != 0) o.prt = objectPrtTerms(M, wn, i.prtA, i.prtB, i.prtC, o.prtType); else { o.prt = float4(1, 0, 1, 0); o.prtType = 0; }
  // native-object-lighting.js objectScattering from the view's eye (record word 191 bit 1 = objectFogEnabled; the vectors in b6).
  o.EXT = float3(1, 1, 1); o.INS = float3(0, 0, 0); if (((int)overlayGammas.w & 1) != 0 && ((int)ablate.x & 8192) == 0) nativeScattering(fogEye.xyz, o.P, o.EXT, o.INS);
  return o;
}
float3 pow3(float3 c, float g) { return pow(max(c, 0.0), g); }
// koth_shield (MATERIAL_FLAG2 131072): self_illum_map, warp_map and overlay_detail_map address V as mirror. The mirror is folded
// into the coordinate and the gradients stay those of the unfolded one, so the fold line keeps its mip level.
float4 sampleWall(Texture2D map, float2 uv) {
  float2 dx = ddx(uv), dy = ddy(uv);
  if (((int)flags2.w & 131072) != 0) { float width, height; map.GetDimensions(width, height); uv.y = clamp(1.0 - abs(1.0 - 2.0 * frac(uv.y * 0.5)), 0.5 / height, 1.0 - 0.5 / height); }
  return map.SampleGrad(baseSampler, uv, dx, dy);
}
// H3EK overlays_fx.hlsl_include (APPLY_OVERLAYS): calc_overlay_*_ps on the lit colour, then calc_edge_fade_simple_ps (the browser's
// objectApplyOverlays).
float3 applyOverlays(float3 color, float2 uv, float viewDotNormal) {
  int mode = (int)overlayEdge.x; float3 tint = overlayTintWarp.xyz * overlayEdge.w;
  if (mode == 1) color += tint * pow3(overlayMap.Sample(baseSampler, uv * overlayT.xy + overlayT.zw).rgb, overlayGammas.x);
  else if (mode == 2 || mode == 4) {
    if (mode == 4) color *= pow3(overlayMultiplyMap.Sample(baseSampler, uv * overlayMultiplyT.xy + overlayMultiplyT.zw).rgb, overlayGammas.z);
    color += pow3(overlayMap.Sample(baseSampler, uv * overlayT.xy + overlayT.zw).rgb, overlayGammas.x) * pow3(sampleWall(overlayDetailMap, uv * overlayDetailT.xy + overlayDetailT.zw).rgb, overlayGammas.y) * 4.59479 * tint;
  } else if (mode == 3) color *= pow3(overlayMap.Sample(baseSampler, uv * overlayT.xy + overlayT.zw).rgb, overlayGammas.x) * tint;
  if (overlayEdge.y > 0.5) color *= lerp(edgeEdge.xyz, edgeCenter.xyz, pow(abs(viewDotNormal), overlayEdge.z));
  return color;
}
float4 objectAlbedo(float2 uv) {
  int mode = (int)m1.x, flags = (int)m1.y, changeCount = (int)m1.z;
  if ((flags & 1) != 0) {
    if (mode == 1) return float4(albedoSide.xyz, m2.w);
    float4 base = baseMap.Sample(baseSampler, uv * baseT.xy + baseT.zw); base.rgb = pow3(base.rgb, m1.w);
    float4 d = base;
    if ((flags & 4) != 0) { float4 mask = changeMap.Sample(baseSampler, uv * changeT.xy + changeT.zw); mask.rgb = pow3(mask.rgb, m2.y); d = float4(lerp(1.0, c0.xyz, mask.r) * lerp(1.0, c1.xyz, mask.g) * lerp(1.0, c2.xyz, mask.b), mask.a); }
    if ((flags & 2) == 0) {
      float4 detail = detailMap.Sample(baseSampler, uv * detailT.xy + detailT.zw); detail.rgb = pow3(detail.rgb, m2.x); d *= detail; d.rgb *= 4.59479;
      if (changeCount > 0) {
        float4 mask = changeMap.Sample(baseSampler, uv * changeT.xy + changeT.zw); mask.rgb = pow3(mask.rgb, m2.y);
        d.rgb *= lerp(1.0, c0.xyz, mask.r) * lerp(1.0, c1.xyz, mask.g);
        if (changeCount == 4) d.rgb *= lerp(1.0, c2.xyz, mask.b) * lerp(1.0, c3.xyz, mask.a);
      } else if (mode == 0) { d.rgb *= albedoSide.xyz; d.a *= m2.w; }
    }
    return d;
  }
  float4 f = float4(diffuseColor.xyz, opacityModel.x);
  if ((flags & 16) != 0) f *= baseMap.Sample(baseSampler, uv * mapT.xy + mapT.zw);
  return f;
}
// SH helpers over the draw's lighting constants (objectLinear / objectQA / objectQB / objectQuadratic).
float3 shLinear(float3 n) { return float3(dot(n, sh[1].xyz), dot(n, sh[2].xyz), dot(n, sh[3].xyz)); }
float3 shQA(float3 n) { float3 a = n.xyz * n.yzx; return float3(dot(a, sh[4].xyz), dot(a, sh[5].xyz), dot(a, sh[6].xyz)); }
float3 shQB(float3 n) { float4 b = float4(n * n, 1.0 / 3.0); return float3(dot(b, sh[7]), dot(b, sh[8]), dot(b, sh[9])); }
float3 shQuadratic(float3 a, float3 b) { return float3(dot(a, sh[4].xyz) + dot(b, sh[7].xyz), dot(a, sh[5].xyz) + dot(b, sh[8].xyz), dot(a, sh[6].xyz) + dot(b, sh[9].xyz)); }
// H3EK cook_torrance_fx.hlsl_include, sh_glossy_ct_3 quadratic bands (browser objectCookQuadratic).
void cookQuadratic(float3 n, float3 v, float rough, float alignment, inout float3 area, inout float3 schlick) {
  float3 projected = v - dot(v, n) * n, x = length(projected) > 0.0 ? normalize(projected) : float3(0, 0, 0), y = cross(n, x); float2 uv = float2(max(dot(v, x), 0.0) + 0.5 / 32.0, max(rough, 0.05));
  float3 q = -sqrt(3.0) * (shQA(n) + 0.5 * shQB(n)) * alignment;
  float3 q7 = shQuadratic(x.xyz * n.yzx + x.yzx * n.xyz, x * n) * alignment;
  float3 q8 = -shQuadratic(x.xyz * x.yzx - y.yzx * y.xyz, 0.5 * (x * x - y * y)) * alignment; float4 cd = area7Map.Sample(lookupSampler, uv);
  area += noiseAMap.Sample(lookupSampler, uv).w * q + cd.x * q7 + cd.y * q8; schlick += (noiseBMap.Sample(lookupSampler, uv).w * q + cd.z * q7 + cd.w * q8) * 0.01;
}
// local-scene.js NATIVE COOK AREA / ANALYTIC (H3EK cook_torrance_fx).
void cookArea(float3 n, float3 v, float3 cc0, float3 cc1, float3 cc2, float3 cc3, float rough, float rdotl, float power, out float3 spec, out float3 schlick) {
  float3 projected = v - dot(v, n) * n; float len = length(projected); float3 x = len > 0.0 ? projected / len : float3(0, 0, 0);
  float2 lookup = float2(pow(max(dot(v, x), 0.0), power) + 0.5 / 32.0, max(rough, 0.05));
  float3 c = noiseAMap.Sample(lookupSampler, lookup).xyz, d = noiseBMap.Sample(lookupSampler, lookup).xyz;
  float3 z = -(n.x * cc3 + n.y * cc1 - n.z * cc2) * rdotl, t = (x.x * cc3 + x.y * cc1 - x.z * cc2) * rdotl;
  spec = c.x * cc0 + c.y * z + c.z * t; schlick = (d.x * cc0 + d.y * z + d.z * t) * 0.01;
}
float3 cookAnalytic(float3 n, float3 v, float3 l, float3 intensity, float3 f0, float rough, float vertexNL) {
  float nl = dot(n, l), nv = dot(n, v), minimum = min(nl, nv); if (minimum <= 0.0) return float3(0.00001, 0.00001, 0.00001);
  float3 h = normalize(v + l); float nh = dot(n, h), vh = dot(v, h), geometry = 2.0 * nh * minimum / (saturate(vh) + 0.00001);
  float3 root = sqrt(min(f0, 0.999)), eta = (1.0 + root) / (1.0 - root), g = sqrt(eta * eta + vh * vh - 1.0), plus = g + vh, minus = g - vh, ratio = (vh * plus - 1.0) / (vh * minus + 1.0);
  float3 fresnel = 0.5 * (minus * minus / (plus * plus + 0.00001)) * (1.0 + ratio * ratio);
  float m = max(rough, 0.05); m *= m; float cos2 = nh * nh, distribution = exp((cos2 - 1.0) / (m * cos2)) / (m * cos2 * cos2 + 0.00001);
  return min(distribution * saturate(geometry) / (3.14159265 * nv + 0.00001) * fresnel, vertexNL + 1.0) * intensity;
}
// H3EK spherical_harmonics_fx calculate_*_specular_new_phong_3 (browser objectSinglePhong).
void singlePhong(float3 r, float3 cc0, float rough, bool order3, out float3 area, out float3 analytic) {
  float r2 = rough * rough, linearTerm = -0.6 * (0.5128945834 - 0.1407369526 * rough - 0.002660066620 * r2), quadratic = -0.5 * (0.7212524717 - 0.5541015389 * rough + 0.07960539966 * r2);
  area = cc0 * 0.282095 + shLinear(r) * linearTerm;
  if (order3) area += (shQA(r) + shQB(r)) * quadratic;
  area = max(area, 0.0); float cosine = max(dot(lightDirection.xyz, r), 0.0); analytic = float3(0, 0, 0);
  if (cosine > 0.0 && r2 > 0.0) { float cs2 = cosine * cosine; analytic = 3.1415926 * r2 * cosine * cs2 * exp(-(1.0 - cs2) / (cs2 * r2)) * lightIntensity.xyz; }
}
// H3EK environment_mapping.fx dynamic (browser objectReflection): the probe cube pair at a roughness LOD, x alpha x 256.
float3 objectReflection(float3 r, float rough) {
  float3 d = float3(r.x, -r.y, r.z);
  // per_pixel: the material's own cube, no roughness LOD (browser objectReflection: texture(objectCube, d) x alpha x tint).
  if (((int)flags2.w & 128) != 0) { float4 own = perPixelCube.Sample(baseSampler, d); return own.rgb * own.a * envTintBlend.xyz; }
  float footprint = max(length(ddx(d)), length(ddy(d))), lod = max(rough * cookFresnelEnv.w * 4.0, sqrt(footprint) * 6.0 - 0.6);
  float4 env = cube0.SampleLevel(baseSampler, d, lod), env1 = cube1.SampleLevel(baseSampler, d, lod);
  return ((env.rgb * env.a * 256.0) * envTintBlend.w + (env1.rgb * env1.a * 256.0) * (1.0 - envTintBlend.w)) * envTintBlend.xyz;
}
// Plasma self-illumination bands (browser objectPlasmaBands): the thinness exponents ride meterOn.xyz, the three colours the
// illum channels (colour x alpha); noise A is the illum detail map, noise B the plasma noise map.
float3 objectPlasmaBands(float noiseA, float noiseB, float alpha) {
  // exp2 / log2 form: pow(0, 0) (a zero thinness, the authored default) is NaN on D3D and one NaN infects the whole bloom chain.
  float difference = max(1.0 - abs(noiseA - noiseB), 1e-6); float3 bands = exp2(meterOn.xyz * log2(difference));
  return (illumChannel0.rgb * illumChannel0.a * (bands.x - bands.y) + illumChannel1.rgb * illumChannel1.a * bands.y + illumChannel2.rgb * illumChannel2.a * (bands.z - bands.x)) * alpha;
}
// H3EK terrain_fx on objects. Sampling as the map pass's terrainRead (authored addressing on the coordinates, sRGB maps by format).
float4 objectTerrainSlot(int slot, float2 q, float2 dx, float2 dy) {
  switch (slot) { case 0: return objectTerrainMap0.SampleGrad(baseSampler, q, dx, dy); case 1: return objectTerrainMap1.SampleGrad(baseSampler, q, dx, dy); case 2: return objectTerrainMap2.SampleGrad(baseSampler, q, dx, dy); case 3: return objectTerrainMap3.SampleGrad(baseSampler, q, dx, dy); case 4: return objectTerrainMap4.SampleGrad(baseSampler, q, dx, dy); case 5: return objectTerrainMap5.SampleGrad(baseSampler, q, dx, dy); case 6: return objectTerrainMap6.SampleGrad(baseSampler, q, dx, dy); case 7: return objectTerrainMap7.SampleGrad(baseSampler, q, dx, dy); case 8: return objectTerrainMap8.SampleGrad(baseSampler, q, dx, dy); case 9: return objectTerrainMap9.SampleGrad(baseSampler, q, dx, dy); case 10: return objectTerrainMap10.SampleGrad(baseSampler, q, dx, dy); case 11: return objectTerrainMap11.SampleGrad(baseSampler, q, dx, dy); case 12: return objectTerrainMap12.SampleGrad(baseSampler, q, dx, dy); case 13: return objectTerrainMap13.SampleGrad(baseSampler, q, dx, dy); case 14: return objectTerrainMap14.SampleGrad(baseSampler, q, dx, dy); case 15: return objectTerrainMap15.SampleGrad(baseSampler, q, dx, dy); case 16: return objectTerrainMap16.SampleGrad(baseSampler, q, dx, dy); }
  return float4(0, 0, 0, 0);
}
float objectTerrainAddress(float q, float mode) { return mode == 1.0 ? saturate(q) : mode == 2.0 ? 1.0 - abs(frac(q * 0.5) * 2.0 - 1.0) : mode >= 4.0 ? saturate(abs(q)) : q; }
float4 objectTerrainRead(int slot, float2 uv, float2 uvDx, float2 uvDy) {
  if (slot < 0) return float4(0, 0, 0, 0);
  float4 transform = otTransform[slot]; float2 q = uv * transform.xy + transform.zw, dx = uvDx * transform.xy, dy = uvDy * transform.xy; float4 address = otAddress[slot];
  if ((address.x == 3.0 && (q.x < 0.0 || q.x >= 1.0)) || (address.y == 3.0 && (q.y < 0.0 || q.y >= 1.0))) return float4(0, 0, 0, 0);
  return objectTerrainSlot(slot, float2(objectTerrainAddress(q.x, address.x), objectTerrainAddress(q.y, address.y)), dx, dy);
}
float3 objectTerrainBump(float4 value) { float2 xy = value.rg * 2.0 - 1.0; return float3(xy, sqrt(1.0 - min(dot(xy, xy), 1.0))); }
// sample_blend_normalized + the albedo pass (8-bit target: saturated) + calc_bumpmap per layer (detail bump below four layers) +
// blend_surface_parameters: diffuse coefficient and the weighted specular parameters (initial weight 0.001, power 0.001, steepness 0.005).
void objectTerrainSurface(inout float3 n, float3 N, float3 T, float3 B, float3 P, float2 uv, out float4 albedo, out float diffuseCoefficient, out float4 normalAlbedo, out float4 specular, out float steepness) {
  float2 uvDx = ddx(uv), uvDy = ddy(uv); bool detailBump = otMisc.y > 0.5;
  float4 weights = objectTerrainRead((int)otMisc.z, uv, uvDx, uvDy);
  if (otMisc.w > 0.5) { float transition = saturate((weights.a - otTransition.y) * otTransition.x); weights.a = 0.0; weights = lerp(weights, otDynamicMaterial, transition); }
  weights = max(weights, 0.0) * otActive; float total = dot(weights, float4(1, 1, 1, 1));
  if (total > 0.0) weights /= total; else { weights = float4(0, 0, 0, 0); for (int k = 0; k < 4; k++) if (otActive[k] > 0.0) { weights[k] = 1.0; break; } }
  albedo = float4(0, 0, 0, 0); float3 bump = float3(0, 0, 0); diffuseCoefficient = 0.0; normalAlbedo = float4(0, 0, 0, 0); specular = float4(0, 0, 0, 0);
  float power = 0.001, weight = 0.001; steepness = 0.005;
  [unroll] for (int i = 0; i < 4; i++) {
    if (otActive[i] == 0.0) continue;
    float4 ids = otLayers[i]; float4 base = objectTerrainRead((int)ids.x, uv, uvDx, uvDy), detail = ids.y >= 0.0 ? objectTerrainRead((int)ids.y, uv, uvDx, uvDy) : float4(1, 1, 1, 1);
    albedo.rgb += weights[i] * base.rgb * detail.rgb * otMisc.x * 4.59479; albedo.a += weights[i] * base.a * detail.a;
    float3 normal = objectTerrainBump(objectTerrainRead((int)ids.z, uv, uvDx, uvDy)); if (detailBump && ids.w >= 0.0) normal = normalize(normal + objectTerrainBump(objectTerrainRead((int)ids.w, uv, uvDx, uvDy)));
    bump += normal * weights[i]; diffuseCoefficient += weights[i] * otLighting[i].x;
    if (otSpecular[i].w > 0.0) {
      normalAlbedo += weights[i] * float4(otSpecTint[i].rgb * (1.0 - otSpecTint[i].a), otSpecTint[i].a);
      specular.xyz += weights[i] * otLighting[i].y * otSpecular[i].xyz; power += weights[i] * otLighting[i].z; steepness += weights[i] * otLighting[i].w; weight += weights[i];
    }
  }
  float scale = 1.0 / max(weight, 0.001); specular.w = power * scale; steepness *= scale; albedo = saturate(albedo);
  bump = length(bump) > 1e-8 ? normalize(bump) : float3(0, 0, 1);
  float3 posDx = ddx(P), posDy = ddy(P); float det = uvDx.x * uvDy.y - uvDx.y * uvDy.x; float3 t = posDx * uvDy.y - posDy * uvDx.y, b = posDy * uvDx.x - posDx * uvDy.x;
  if (dot(T, T) > 1e-12 && dot(B, B) > 1e-12) n = normalize(normalize(T) * bump.x + normalize(B) * bump.y + N * bump.z);
  else if (abs(det) > 1e-20 && dot(t, t) > 1e-30 && dot(b, b) > 1e-30) n = normalize(normalize(t) * sign(det) * bump.x + normalize(b) * sign(det) * bump.y + N * bump.z);
}
struct PSOut { float4 ldr : SV_Target0; float4 hdr : SV_Target1; float4 nrm : SV_Target2; };
PSOut PS(VSOut i, bool front : SV_IsFrontFace) {
  int flags = (int)m1.y, drawFlags = head1.z, f2 = (int)flags2.w, model = (int)opacityModel.y;
  float2 uv = i.uv;
  // warp_fx calc_warp_from_texture_ps: every later sample reads the warped texcoord (warp_map.xy x warp amount).
  // koth_shield's bump bitmap is stored biased here (0..1), so its wall reads it as xy * 2 - 1.
  if (overlayTintWarp.w > 0.5) { float2 warp = sampleWall(warpMap, uv * warpT.xy + warpT.zw).xy; if ((f2 & 131072) != 0) warp = warp * 2.0 - 1.0; uv += warp * warpAmount.xy; }
  // Alpha test: the authored alpha_test_map (browser normalShade: objectAlphaClip, .a < 0.5 discards), then three's alphaTest on the albedo alpha.
  if ((flags & 32) != 0 && alphaMap.Sample(baseSampler, uv * alphaT.xy + alphaT.zw).a < 0.5) discard;
  float4 a = objectAlbedo(uv);
  if (alphaTest.y > 0.0 && a.a < alphaTest.y) discard;
  float3 vertexNormal = normalize(i.N); if ((drawFlags & 8) != 0 && !front) vertexNormal = -vertexNormal;
  float3 n = vertexNormal;
  // A draw's probe flag (DRAW_FLAG 32: its root has probe lighting) never lights an unlit material (flags 128, three's
  // MeshBasicMaterial, which three draws without lighting): the rifles' additive ammo digits (self_illumination simple, albedo
  // constant black) took the SH path, their colour x the dim probe light instead of colour x exposure (11-29, Standoff tick 60).
  bool probe = ((flags & 64) != 0 || (drawFlags & 32) != 0) && (flags & 128) == 0;
  // Bump mapping (browser normalShade): the authored tangent frame, else the screen-derivative frame with the stable test.
  if (probe && (f2 & 1) != 0) {
    float2 xy = bumpMap.Sample(baseSampler, uv * bumpT.xy + bumpT.zw).rg * 2.0 - 1.0; float3 bump = normalize(float3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy)))));
    if ((f2 & 2) != 0) { float2 dd = bumpDetailMap.Sample(baseSampler, uv * bumpDetailT.xy + bumpDetailT.zw).rg * 2.0 - 1.0; float3 detail = normalize(float3(dd, sqrt(max(0.0, 1.0 - dot(dd, dd))))); bump.xy += detail.xy * glancingTintBump.w; bump = normalize(bump); }
    float3 p0 = ddx(i.P), p1 = ddy(i.P); float2 u0 = ddx(uv), u1 = ddy(uv); float det = u0.x * u1.y - u0.y * u1.x; float3 t = p0 * u1.y - p1 * u0.y, b = p1 * u0.x - p0 * u1.x;
    if ((f2 & 4) != 0 && dot(i.T, i.T) > 1e-12 && dot(i.B, i.B) > 1e-12) n = normalize(mul(bump, float3x3(i.T, i.B, vertexNormal)));
    else if (det * det > 1e-12 * max(dot(u0, u0) * dot(u1, u1), 1e-30) && dot(t, t) > 1e-30 && dot(b, b) > 1e-30) n = normalize(mul(bump, float3x3(normalize(t) * sign(det), normalize(b) * sign(det), vertexNormal)));
  }
  float3 radiance;
  // Terrain shader (terrain_fx static_lighting_shared_ps with the object's probe): ravi_order_3 diffuse x the blended diffuse
  // coefficient; the dominant SH light (lightDirection / lightIntensity, the host's get_analytical_light_dir_and_tint) through
  // calc_phong_outgoing_light at the blended power; area = max(0, ravi_order_3(r)); specular tint = lerp(lerp(normal albedo,
  // albedo, blend), 1, pow(1 - n.v, steepness)); the environment term at roughness max(0.01, 1.01 - power / 200) x area.
  if (probe && (f2 & 65536) != 0) {
    float diffuseCoefficient, steepness; float4 normalAlbedo, specular;
    objectTerrainSurface(n, vertexNormal, (f2 & 4) != 0 ? i.T : float3(0, 0, 0), (f2 & 4) != 0 ? i.B : float3(0, 0, 0), i.P, uv, a, diffuseCoefficient, normalAlbedo, specular, steepness);
    float3 v = normalize(eyeExposure.xyz - i.P), r = reflect(-v, n);
    float3 diffuse = (0.886227 * sh[0].rgb - 1.023328 * shLinear(n) - 0.858086 * shQA(n) - 0.429043 * shQB(n)) / 3.1415926535;
    float3 simpleDiffuse = float3(0, 0, 0), simpleSpecular = float3(0, 0, 0);
    if (simpleLightCount.x > 0 && (f2 & 32768) == 0) simpleLightTerms(i.P, n, r, specular.w, simpleDiffuse, simpleSpecular);
    float nv = dot(n, v), nl = dot(n, lightDirection.xyz), lr = dot(lightDirection.xyz, r);
    float3 analytic = nl > 0.0 && nv > 0.0 ? lightIntensity.xyz * pow(max(lr, 0.0), specular.w) * ((specular.w + 1.0) / 6.2832) : float3(0, 0, 0);
    float3 area = max(0.0, (0.886227 * sh[0].rgb - 1.023328 * shLinear(r) - 0.858086 * shQA(r) - 0.429043 * shQB(r)) / 3.1415926535);
    float3 tint = lerp(lerp(normalAlbedo.rgb, a.rgb, normalAlbedo.w), float3(1, 1, 1), pow(1.0 - saturate(nv), steepness));
    float3 env = (f2 & 64) != 0 && ((int)ablate.x & 1) == 0 ? objectReflection(r, max(0.01, 1.01 - specular.w / 200.0)) * area : float3(0, 0, 0);
    radiance = ((int)ablate.x & 512) != 0 ? float3(0, 0, 0) : a.rgb * (diffuse + simpleDiffuse) * diffuseCoefficient;
    if (((int)ablate.x & 2) == 0) radiance += a.a * tint * (env * specular.z + area * specular.y + (simpleSpecular + analytic) * specular.x);
    radiance = radiance * i.EXT + i.INS * (((int)overlayGammas.w & 2) != 0 ? 1.0 : 0.0);
  } else if (probe) {
    float3 v = normalize(eyeExposure.xyz - i.P), r = reflect(-v, n), cc0 = sh[0].rgb;
    float3 cc1 = float3(sh[1].y, sh[2].y, sh[3].y), cc2 = -float3(sh[1].z, sh[2].z, sh[3].z), cc3 = float3(sh[1].x, sh[2].x, sh[3].x);
    float4 prt = (f2 & 16384) != 0 && i.prtType > 0.5 ? i.prt : float4(1, 0, 1, dot(vertexNormal, lightDirection.xyz));
    float3 light = (0.886227 * cc0 - 1.023328 * shLinear(n) - 0.858086 * shQA(n) - 0.429043 * shQB(n)) / 3.1415926535, spec = float3(0, 0, 0);
    float mask = (f2 & 8192) != 0 ? a.a : 1.0, diffuseMultiplier = m2.z;
    if ((f2 & 8) != 0) mask = specularMap.Sample(baseSampler, uv * specT.xy + specT.zw).a;
    float antiShadow = 1.0;
    if (phongScale.w > 0.0) { float3 green = float3(cc3.g, cc1.g, -cc2.g), removed = green + 0.4886025 * lightDirection.xyz * lightIntensity.g; float dc = cc0.g - 0.2820948 * lightIntensity.g, num = dot(removed, removed) + dc * dc, den = dot(green, green) + cc0.g * cc0.g; float ambient = num > 0.0 ? min(num / max(den, 1e-30), 1.0) : 0.0; antiShadow = pow(1.0 - ambient, phongScale.w * 100.0); }
    bool order3 = (f2 & 4096) != 0, environment = (f2 & 64) != 0 && ((int)ablate.x & 1) == 0;
    // GPU simple lights (native-object-lighting.js: GET_MATERIAL_SPECULAR_POWER per model; none for material_none / no_dynamic_lights).
    float3 simpleDiffuse = float3(0, 0, 0), simpleSpecular = float3(0, 0, 0);
    if (simpleLightCount.x > 0 && (f2 & 32768) == 0 && (f2 & 1024) == 0) { float simplePower = 1.0;
      if (model == 1) simplePower = lerp(phongPower.x, phongPower.y, pow(saturate(1.0 - dot(n, v)), phongPower.z));
      else if (model == 2 || model == 4) simplePower = cookParameters.w == 0.0 ? 0.0 : 0.27291 * pow(cookParameters.w, -2.1973);
      else if (model == 3) simplePower = normalTintRough.w == 0.0 ? 0.0 : 0.27291 * pow(normalTintRough.w, -2.1973);
      simpleLightTerms(i.P, n, r, simplePower, simpleDiffuse, simpleSpecular); }
    if (model == 1) {
      float f = pow(saturate(1.0 - dot(n, v)), phongPower.z), power = lerp(phongPower.x, phongPower.y, f); float3 tint = lerp(lerp(normalTintRough.xyz, glancingTintBump.xyz, f), a.rgb, phongPower.w); float lr = dot(lightDirection.xyz, r); float3 analytic = lr > 0.0 ? pow(lr, power) * ((power + 1.0) / 6.2832) * tint * lightIntensity.xyz : float3(0, 0, 0);
      float3 area = (cc0.r * 0.4231425 - 0.3805236 * shLinear(r)) * tint; if (order3) area += (-0.4018891 * shQA(r) - 0.2009446 * shQB(r)) * tint;
      spec = mask * phongScale.x * (max(analytic, 0.0) * antiShadow * phongScale.y + max(area * phongScale.z, 0.0)) * prt.z; spec += mask * phongScale.x * simpleSpecular * phongScale.y * prt.z;
      if (environment) spec += objectReflection(r, max(1.01 - power * 0.005, 0.01)) * max(area * prt.z, 0.001) * mask * phongScale.x * cookTintEnv.w;
    }
    if (model == 2 || model == 4) {
      float4 parameters = cookParameters;
      if ((f2 & 16) != 0) { parameters = materialMap.Sample(baseSampler, uv * materialT.xy + materialT.zw); diffuseMultiplier = 1.0 - parameters.r; }
      bool tintAlbedo = (f2 & 2048) != 0;
      float3 f0 = tintAlbedo ? cookFresnelEnv.xyz : lerp(cookFresnelEnv.xyz, a.rgb, parameters.g), tint = tintAlbedo ? lerp(cookTintEnv.xyz, a.rgb, parameters.g) : cookTintEnv.xyz;
      float3 analytic = cookAnalytic(n, v, lightDirection.xyz, lightIntensity.xyz, f0, parameters.a, prt.w), area, schlick; float alignment = max(dot(lightDirection.xyz, r), 0.0) * 0.65 + 0.35;
      cookArea(n, v, cc0, cc1, cc2, cc3, parameters.a, alignment, 1.0, area, schlick); if (order3) cookQuadratic(n, v, parameters.a, alignment, area, schlick);
      if (((int)ablate.x & 128) != 0) analytic = float3(0, 0, 0); if (((int)ablate.x & 256) != 0) { area = float3(0, 0, 0); schlick = float3(0, 0, 0); }
      spec = mask * parameters.r * tint * (analytic * antiShadow * phongScale.y + max(area * f0 + (1.0 - f0) * schlick, 0.0) * phongScale.z) * prt.z; spec += mask * parameters.r * tint * simpleSpecular * f0 * phongScale.y * prt.z;
      if (environment) spec += objectReflection(r, parameters.a) * max((area * f0 + (1.0 - f0) * schlick) * prt.z * tint, 0.001) * mask * parameters.r * parameters.b;
    }
    if (model == 3) {
      float3 area, analytic; singlePhong(r, cc0, normalTintRough.w, order3, area, analytic); float3 singleTint = float3(cubesSingle.z, cubesSingle.w, singleIllum.x);
      spec = mask * phongScale.x * singleTint * (area * phongScale.z + analytic * phongScale.y); spec += mask * phongScale.x * singleTint * simpleSpecular;
      if (environment) spec += objectReflection(r, normalTintRough.w) * max(area * prt.z, 0.001) * mask * phongScale.x * cookTintEnv.w;
    }
    // Self illumination (browser emission block, modes 1-7 and scope_blur 10; meter 8 and plasma 9; the halogram overlays follow the lit sum).
    float3 emission = float3(0, 0, 0); int illumMode = (int)singleIllum.y;
    if ((f2 & 256) != 0 && illumMode >= 1 && illumMode <= 11) {
      float4 sampleTexel = sampleWall(illumMap, uv * illumT.xy + illumT.zw); float3 sampleIllum = pow3(sampleTexel.rgb, illumIds.y); float blend = max(sampleIllum.g * 10.0 - 9.0, 0.0); float3 albedoPart = blend + (1.0 - blend) * a.rgb;
      float3 illum = float3(0, 0, 0);
      if (illumMode == 1) illum = illumColorIntensity.xyz * sampleIllum;
      else if (illumMode == 2) illum = illumColorIntensity.xyz * sampleIllum * (sampleTexel.a * singleIllum.z);
      else if (illumMode == 3) illum = albedoPart * lerp(illumColorIntensity.xyz, c0.xyz, singleIllum.w) * sampleIllum;
      else if (illumMode == 4) illum = sampleIllum.r * illumChannel0.a * illumChannel0.rgb + sampleIllum.g * illumChannel1.a * illumChannel1.rgb + sampleIllum.b * illumChannel2.a * illumChannel2.rgb;
      else if (illumMode == 5) illum = a.rgb * illumColorIntensity.xyz;
      else if (illumMode == 6) illum = c0.xyz * sampleIllum;
      else if (illumMode == 7) illum = illumColorIntensity.xyz * sampleIllum * (pow3(illumDetailMap.Sample(baseSampler, uv * illumDetailT.xy + illumDetailT.zw).rgb, illumIds.w) * 4.59479);
      // scope_blur (halogram self_illumination_halogram_fx, the browser's mode 10: the sniper scope's back): four taps of the illum
      // map's red / green about the transformed texcoord; colour x r + heat colour (meterOn.xyz) x (1 - r) x g. The browser binds the
      // extern ZCamera scope capture there; the host binds its own (ScopePass: this view's depth edges in red, living players in green,
      // top-down, so the browser's 1 - v flip of its GL target is not needed), sampled linear / clamped as the browser's target.
      else if (illumMode == 10) { float2 tc = uv * illumT.xy + illumT.zw, st = float2(0.000868, 0.0015625); float2 avg = (illumMap.Sample(lookupSampler, tc + st).rg + illumMap.Sample(lookupSampler, tc + float2(-st.x, st.y)).rg + illumMap.Sample(lookupSampler, tc - st).rg + illumMap.Sample(lookupSampler, tc + float2(st.x, -st.y)).rg) * 0.25; illum = avg.r * illumColorIntensity.xyz + (1.0 - avg.r) * avg.g * meterOn.xyz; }
      // meter (8): the meter map's red gates the texel, its alpha against meter_value picks the on / off colour; no intensity.
      else if (illumMode == 8) illum = sampleIllum.r >= 0.5 ? (meterOn.w >= sampleTexel.a ? meterOn.xyz : meterOff.xyz) : float3(0, 0, 0);
      // plasma (9): the plasma mask rides the illum map (its alpha), noise A the illum detail map, noise B its own map (gamma meterOff.y).
      else if (illumMode == 9) { float noiseA = pow(max(illumDetailMap.Sample(baseSampler, uv * illumDetailT.xy + illumDetailT.zw).r, 1e-6), illumIds.w), noiseB = pow(max(plasmaNoiseMap.Sample(baseSampler, uv * mapT.xy + mapT.zw).r, 1e-6), meterOff.y); illum = objectPlasmaBands(noiseA, noiseB, sampleTexel.a); }
      // multilayer_additive (11, halograms; calc_self_illumination_multilayer_ps): layers_of_4 x 4 taps of the illum map stepped back along
      // the tangent-space view direction (entry_points_fx mul(tangent_frame, view_dir)), each darkened by depth_darken; pow(mean,
      // layer_contrast) x colour. The page sends layer_depth, layer_contrast, layers_of_4, texcoord_aspect_ratio in channel 0, depth_darken in channel 1.x.
      else if (illumMode == 11) {
        float2 viewTangent = float2(dot(v, i.T / max(length(i.T), 0.00001)), dot(v, i.B / max(length(i.B), 0.00001))); float count = max(illumChannel0.z, 0.0) * 4.0;
        float2 tc = uv * illumT.xy + illumT.zw, offset = viewTangent * illumT.xy * float2(illumChannel0.w, 1.0) * illumChannel0.x / max(count, 1.0), gx = ddx(tc), gy = ddy(tc); float3 accum = float3(0, 0, 0); float weight = 1.0;
        [loop] for (int layer = 0; layer < 64; layer++) { if ((float)layer >= count) break; accum += weight * pow3(illumMap.SampleGrad(baseSampler, tc, gx, gy).rgb, illumIds.y); tc -= offset; weight *= illumChannel1.x; }
        illum = pow(max(accum / max(count, 1.0), 0.0), illumChannel0.y) * illumColorIntensity.xyz;
      }
      // The browser's lit object draws scale emission by the frame's alternate (self-illumination) exposure (object-bindless-pass.js
      // objectEmissionCompensation = profile.alternateExposure) before the frame exposure; lighting.w carries it here. Without it every
      // emissive part was brighter by 1 / alternateExposure (11-23 audit B4: the sniper scope screen saturating to white).
      emission = illum * (illumMode == 8 ? 1.0 : illumColorIntensity.w) * lighting.w;
    }
    bool materialNone = (f2 & 1024) != 0;
    float3 diffuseRadiance = (illumMode == 5 && (f2 & 256) != 0) || materialNone ? float3(0, 0, 0) : a.rgb * (light * (model == 3 ? 1.0 : prt.x) + simpleDiffuse) * diffuseMultiplier;
    radiance = ((int)ablate.x & 512) != 0 ? float3(0, 0, 0) : diffuseRadiance;
    radiance += ((int)ablate.x & 2) != 0 ? float3(0, 0, 0) : spec;
    radiance += emission;
    // Multiply blend modes (MATERIAL_FLAG.multiplicative on an object shader; entry_points_fx BLEND_MULTIPLICATIVE): albedo + self
    // illumination, unlit and unfogged, alpha 1 (the blend state supplies the double_multiply factor).
    // A decal shader (flags 2) with blend_mode multiply / double_multiply is the same case (decal_fx default_ps: the base map is the factor).
    bool multiplicative = (flags & 1024) != 0;
    if (multiplicative) { radiance = a.rgb + emission; a.a = 1.0; }
    if (overlayEdge.x > 0.5 || overlayEdge.y > 0.5) radiance = applyOverlays(radiance, uv, dot(n, normalize(eyeExposure.xyz - i.P)));
    // implicit_hill.hlsl: the wall fades out next to the camera, 1 - exp(-distance^2 * 0.1).
    if ((f2 & 131072) != 0) { float3 toEye = eyeExposure.xyz - i.P; radiance *= 1.0 - exp(-dot(toEye, toEye) * 0.1); }
    // outgoingLight * objectExtinction + objectInscatter * objectFogInscatterScale (word 191 bit 2: 1, additive blend: 0).
    if (!multiplicative) radiance = radiance * i.EXT + i.INS * (((int)overlayGammas.w & 2) != 0 ? 1.0 : 0.0);
  } else if ((flags & 128) != 0) {
    radiance = a.rgb; // three's MeshBasicMaterial: no lighting
  } else {
    float3 lightDir = normalize(float3(0.3, -0.45, 0.84));
    float3 light = lerp(float3(0.16, 0.13, 0.1), float3(0.42, 0.48, 0.58), n.z * 0.5 + 0.5) + float3(1.15, 1.04, 0.9) * max(dot(n, lightDir), 0.0);
    radiance = a.rgb * light * m2.z;
  }
  int ablateMask = (int)ablate.x;
  PSOut diag; diag.hdr = float4(0, 0, 0, 1); diag.nrm = float4(n * 0.5 + 0.5, 1.0);
  if ((ablateMask & 16) != 0) { diag.ldr = float4(a.rgb, 1.0); return diag; }
  if ((ablateMask & 32) != 0) { diag.ldr = float4(n * 0.5 + 0.5, 1.0); return diag; }
  if ((ablateMask & 4096) != 0) { float4 pm = materialMap.Sample(baseSampler, uv * materialT.xy + materialT.zw); diag.ldr = float4(pm.r, pm.a, (int)flags2.w & 16 ? 1.0 : 0.0, 1.0); return diag; }
  if ((ablateMask & 1024) != 0) { float3 vv = normalize(eyeExposure.xyz - i.P); diag.ldr = float4(saturate(objectReflection(reflect(-vv, n), cookParameters.w) * eyeExposure.w), 1.0); return diag; }
  if ((ablateMask & 2048) != 0) { float3 vv = normalize(eyeExposure.xyz - i.P); float3 dd = reflect(-vv, n); dd.y = -dd.y; diag.ldr = float4(cube0.SampleLevel(baseSampler, dd, 0).rgb, 1.0); return diag; }
  // Active camouflage shell (native-camo.js fragment): the scene behind the rig, sampled at the fragment's screen position shifted by
  // the view-space normal x the distortion factors (word 115, y and z alike) / range, with the shell alpha (word 111); already exposed.
  // Native perturb = (n.Camera_Left, n.Camera_Up) on this top-left screen uv (active_camo_fx; halo3.dll 1802B5234): (-view x, +view y).
  if (ablate.y > 0.5) {
    float2 screen = i.position.xy * ablate.zw; float3 nv = normalize(mul((float3x3)view, vertexNormal)); float range = length(i.P - eyeExposure.xyz);
    float2 delta = float2(lightIntensity.w, lightIntensity.w) * float2(-nv.x, nv.y) * 0.25 * float2(1.0 / 16.0, 1.0 / 9.0); screen += delta / max(0.5, range);
    // 'already-exposed' contract (scene-radiance.js): the HDR range gets the same colour over the range scale, not the LDR value
    // (an LDR value in the HDR target is hdrScale times too bright: run 25, a white bloom over the camouflaged rig).
    PSOut shell; shell.nrm = float4(0, 0, 0, 0); float3 behind = camoScene.Sample(lookupSampler, screen).rgb; shell.ldr = float4(behind, lightDirection.w); shell.hdr = float4(behind / lighting.z, lightDirection.w); return shell;
  }
  bool transparentDraw = (drawFlags & 16) != 0; float alpha = transparentDraw ? a.a : 1.0; float3 rgb = radiance;
  if (transparentDraw && blendExtra.y != 0.0) rgb *= alpha;
  // Receiver normal (native surface 20): the bumped world normal; alpha 1 marks object coverage, 0 for the first-person cameras' draws
  // (natively their lighting pass follows the shadow pass and overwrites them).
  // A living player's rows (DRAW_FLAG.heat 1024) write 0.75: still object coverage for the receiver (> 0.5), and the heat mask the
  // weapon viewfinder pass (ScopeSource) reads.
  PSOut o; o.nrm = float4(n * 0.5 + 0.5, head1.w == 0 ? ((drawFlags & 1024) != 0 ? 0.75 : asint(drawPad.y) != -1 ? 0.875 : 1.0) : 0.0); // 0.875: a player's rig that is not living (HeatSource)
  if ((flags & 1024) != 0) { o.ldr = float4(rgb, alpha); o.hdr = o.ldr; return o; }
  if ((flags & 256) != 0) rgb *= lighting.w;
  rgb = max(rgb * ((flags & 512) != 0 ? 1.0 : eyeExposure.w), 0.0);
  o.ldr = float4(rgb, alpha); o.hdr = float4(rgb / lighting.z, alpha); return o;
}
";
    // Every program CreateShaders asks for, compiled ahead on background threads from the app's start (Shaders.Prepare).
    internal static readonly (string Source, string Entry, string Profile)[] ShaderPrograms =
    {
        (ShaderSource, "VS", "vs_5_0"), (ShaderSource, "PS", "ps_5_0"), (PostSource, "VS", "vs_5_0"), (PostSource, "PS", "ps_5_0"), (PostSource, "Composite", "ps_5_0"), (PostSource, "Fxaa", "ps_5_0"),
        (ObjectSource, "VS", "vs_5_0"), (ObjectSource, "PS", "ps_5_0"), (HudSource, "VS", "vs_5_0"), (HudSource, "PS", "ps_5_0"), (HudSource, "FlashVS", "vs_5_0"), (HudSource, "FlashPS", "ps_5_0"),
        (HudSource, "PremultiplyPS", "ps_5_0"), (HudSource, "BlobPS", "ps_5_0"), (HudSource, "BlobApplyPS", "ps_5_0"), (ParticleSource, "VS", "vs_5_0"), (ParticleSource, "PS", "ps_5_0"), (ParticleSource, "ModelVS", "vs_5_0"),
        (EffectSource, "VS", "vs_5_0"), (EffectSource, "PS", "ps_5_0"), (ShieldSource, "VS", "vs_5_0"), (ShieldSource, "PS", "ps_5_0"), (MotionBlurSource, "VS", "vs_5_0"), (MotionBlurSource, "StaticAlpha", "ps_5_0"),
        (MotionBlurSource, "Blur", "ps_5_0"), (ParticleSource, "DistortVS", "vs_5_0"), (ParticleSource, "DistortPS", "ps_5_0"), (MotionBlurSource, "Displace", "ps_5_0"), (ParticleSource, "DistortSpriteVS", "vs_5_0"), (PatchyFogSource, "VS", "vs_5_0"),
        (PatchyFogSource, "PS", "ps_5_0"), (HeatSource, "PS", "ps_5_0"), (InfluenceSource, "PS", "ps_5_0"), (ScopeSource, "PS", "ps_5_0"), (LensFlareSource, "VS", "vs_5_0"), (LensFlareSource, "PS", "ps_5_0"), (LensFlareSource, "BoxVS", "vs_5_0"), (ShadowSource, "CasterVS", "vs_5_0"),
        (ShadowSource, "CasterPS", "ps_5_0"), (ShadowSource, "VolumeVS", "vs_5_0"), (ShadowSource, "ReceiverPS", "ps_5_0")
    };
    private void CreateShaders()
    {
        var dev = device!;
        using var vs = Shaders.Compile(ShaderSource, "VS", "vs_5_0");
        using var ps = Shaders.Compile(ShaderSource, "PS", "ps_5_0");
        vertexShader = new VertexShader(dev, vs); pixelShader = new PixelShader(dev, ps);
        layout = new InputLayout(dev, ShaderSignature.GetInputSignature(vs), new[]
        {
            new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0), new InputElement("NORMAL", 0, Format.R32G32B32_Float, 12, 0), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 24, 0),
            new InputElement("TEXCOORD", 1, Format.R32G32B32_Float, 0, 1), new InputElement("TEXCOORD", 2, Format.R32G32B32_Float, 12, 1), new InputElement("TEXCOORD", 3, Format.R32G32B32_Float, 24, 1),
            new InputElement("TEXCOORD", 4, Format.R32G32B32_Float, 36, 1), new InputElement("TEXCOORD", 5, Format.R32G32B32_Float, 48, 1), new InputElement("TEXCOORD", 6, Format.R32G32B32_Float, 60, 1),
            new InputElement("TEXCOORD", 7, Format.R32G32B32_Float, 0, 2), new InputElement("TEXCOORD", 8, Format.R32G32B32_Float, 12, 2),
        });
        frameConstants = new Buffer(dev, Utilities.SizeOf<FrameConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        probeConstants = new Buffer(dev, 48 * 4, ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        decoratorConstants = new Buffer(dev, Utilities.SizeOf<DecoratorConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        simpleLightConstants = new Buffer(dev, 164 * 4, ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        terrainConstants = new Buffer(dev, TerrainConstantFloats * 4, ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        materialConstants = new Buffer(dev, Utilities.SizeOf<MaterialConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        atmosphereConstants = new Buffer(dev, 28 * 4, ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        fogEyeConstants = new Buffer(dev, 16, ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        var pixel = GCHandle.Alloc(new byte[] { 255, 255, 255, 255 }, GCHandleType.Pinned);
        try
        {
            var whiteTexture = new Texture2D(dev, new Texture2DDescription { Width = 1, Height = 1, MipLevels = 1, ArraySize = 1, Format = Format.B8G8R8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(pixel.AddrOfPinnedObject(), 4, 0) });
            white = new ShaderResourceView(dev, whiteTexture); whiteTexture.Dispose();
        }
        finally { pixel.Free(); }
        using var pvs = Shaders.Compile(PostSource, "VS", "vs_5_0");
        using var pps = Shaders.Compile(PostSource, "PS", "ps_5_0");
        using var cps = Shaders.Compile(PostSource, "Composite", "ps_5_0");
        using var fps = Shaders.Compile(PostSource, "Fxaa", "ps_5_0");
        postVertex = new VertexShader(dev, pvs); passShader = new PixelShader(dev, pps); compositeShader = new PixelShader(dev, cps); fxaaShader = new PixelShader(dev, fps);
        passConstants = new Buffer(dev, Utilities.SizeOf<PassConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        compositeConstants = new Buffer(dev, Utilities.SizeOf<CompositeConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        using var ovs = Shaders.Compile(ObjectSource, "VS", "vs_5_0");
        using var ops = Shaders.Compile(ObjectSource, "PS", "ps_5_0");
        objectVertexShader = new VertexShader(dev, ovs); objectPixelShader = new PixelShader(dev, ops);
        using var hvs = Shaders.Compile(HudSource, "VS", "vs_5_0");
        using var hps = Shaders.Compile(HudSource, "PS", "ps_5_0");
        using var hfvs = Shaders.Compile(HudSource, "FlashVS", "vs_5_0");
        using var hfps = Shaders.Compile(HudSource, "FlashPS", "ps_5_0");
        using var hpm = Shaders.Compile(HudSource, "PremultiplyPS", "ps_5_0");
        hudVertexShader = new VertexShader(dev, hvs); hudPixelShader = new PixelShader(dev, hps); hudFlashVertexShader = new VertexShader(dev, hfvs); hudFlashShader = new PixelShader(dev, hfps); hudPremultiplyShader = new PixelShader(dev, hpm);
        hudLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(hvs), new[] { new InputElement("POSITION", 0, Format.R32G32_Float, 0, 0), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 8, 0), new InputElement("TEXCOORD", 1, Format.R32G32_Float, 16, 0), new InputElement("TEXCOORD", 2, Format.R32G32_Float, 24, 0) });
        hudConstants = new Buffer(dev, Utilities.SizeOf<HudConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        var hudBlendDescription = new BlendStateDescription(); ref var hb = ref hudBlendDescription.RenderTarget[0]; hb.IsBlendEnabled = true; hb.RenderTargetWriteMask = ColorWriteMaskFlags.All; hb.BlendOperation = hb.AlphaBlendOperation = BlendOperation.Add; hb.SourceBlend = hb.SourceAlphaBlend = BlendOption.One; hb.DestinationBlend = hb.DestinationAlphaBlend = BlendOption.InverseSourceAlpha;
        hudBlend = new BlendState(dev, hudBlendDescription);
        using (var bps = Shaders.Compile(HudSource, "BlobPS", "ps_5_0")) blobPixelShader = new PixelShader(dev, bps);
        using (var aps = Shaders.Compile(HudSource, "BlobApplyPS", "ps_5_0")) blobApplyShader = new PixelShader(dev, aps);
        blobConstants = new Buffer(dev, Utilities.SizeOf<BlobConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        linearWrap = new SamplerState(dev, new SamplerStateDescription { Filter = Filter.MinMagMipLinear, AddressU = TextureAddressMode.Wrap, AddressV = TextureAddressMode.Wrap, AddressW = TextureAddressMode.Wrap, MinimumLod = 0, MaximumLod = float.MaxValue, ComparisonFunction = Comparison.Never });
        // The blob / apply rect: 9A8350 cells over (-0.8W, 0.8W, -0.8H, 0.8H) about the anchor (0.5W, 0.5H), 12 x 8 cells of 20 virtual
        // pixels (slice/directional-damage-blobs.js blobQuadCells); position = virtual, texcoord = local (the PS compares it to the data).
        {
            const float W = 1280, H = 720, sc = 0.8f; float x0 = -sc * W, x1 = sc * W, y0 = -sc * H, y1 = sc * H;
            int nx = Math.Min(12, Math.Max(1, (int)Math.Truncate(x1 - x0) / 20)), ny = Math.Min(8, Math.Max(1, (int)Math.Truncate(y1 - y0) / 20));
            var floats = new List<float>();
            for (int j = 0; j < ny; j++) for (int i = 0; i < nx; i++)
            {
                float ax = x0 + i / (float)nx * (x1 - x0), bx = x0 + (i + 1) / (float)nx * (x1 - x0), ay = y0 + j / (float)ny * (y1 - y0), by = y0 + (j + 1) / (float)ny * (y1 - y0);
                var c = new[] { new[] { ax, ay }, new[] { bx, ay }, new[] { bx, by }, new[] { ax, by } };
                foreach (var k in new[] { 0, 1, 2, 0, 2, 3 }) floats.AddRange(new[] { c[k][0] + W * 0.5f, c[k][1] + H * 0.5f, c[k][0], c[k][1], 0.5f, 0.5f, 1f, 0f });
            }
            blobMeshVertices = floats.Count / 8; blobMesh = Buffer.Create(dev, BindFlags.VertexBuffer, floats.ToArray());
        }
        objectLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(ovs), new[]
        {
            new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0), new InputElement("NORMAL", 0, Format.R32G32B32_Float, 0, 1), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 0, 2),
            new InputElement("TEXCOORD", 1, Format.R16G16B16A16_UInt, 0, 3), new InputElement("TEXCOORD", 2, Format.R32G32B32A32_Float, 0, 4),
            new InputElement("TEXCOORD", 3, Format.R32G32B32_Float, 0, 5), new InputElement("TEXCOORD", 4, Format.R32G32B32_Float, 0, 6),
            new InputElement("TEXCOORD", 5, Format.R32G32B32A32_Float, 0, 7), new InputElement("TEXCOORD", 6, Format.R32G32B32A32_Float, 0, 8), new InputElement("TEXCOORD", 7, Format.R32G32B32A32_Float, 0, 9),
        });
        objectDrawConstants = new Buffer(dev, ObjectDrawBytes, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        objectMaterialConstants = new Buffer(dev, ObjectMaterialBytes, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        objectTerrainConstants = new Buffer(dev, TerrainConstantFloats * 4, ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        // Particle rows: the quad (position, uv) in slot 0, the 36-float row per instance in slot 1.
        using var pavs = Shaders.Compile(ParticleSource, "VS", "vs_5_0");
        using var paps = Shaders.Compile(ParticleSource, "PS", "ps_5_0");
        particleVertexShader = new VertexShader(dev, pavs); particlePixelShader = new PixelShader(dev, paps);
        var particleElements = new List<InputElement> { new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 12, 0) };
        for (int r = 0; r < 9; r++) particleElements.Add(new InputElement("TEXCOORD", 1 + r, Format.R32G32B32A32_Float, r * 16, 1, InputClassification.PerInstanceData, 1));
        particleLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(pavs), particleElements.ToArray());
        // Model rows: the object geometry's position / normal / uv streams in slots 0-2, the rows per instance in slot 3.
        using var pmvs = Shaders.Compile(ParticleSource, "ModelVS", "vs_5_0");
        particleModelVertexShader = new VertexShader(dev, pmvs);
        var modelElements = new List<InputElement> { new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0), new InputElement("NORMAL", 0, Format.R32G32B32_Float, 0, 1), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 0, 2) };
        for (int r = 0; r < 9; r++) modelElements.Add(new InputElement("TEXCOORD", 1 + r, Format.R32G32B32A32_Float, r * 16, 3, InputClassification.PerInstanceData, 1));
        particleModelLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(pmvs), modelElements.ToArray());
        particleQuad = Buffer.Create(dev, BindFlags.VertexBuffer, new float[] { -0.5f, -0.5f, 0, 0, 0, 0.5f, -0.5f, 0, 1, 0, 0.5f, 0.5f, 0, 1, 1, -0.5f, 0.5f, 0, 0, 1 });
        particleQuadIndex = Buffer.Create(dev, BindFlags.IndexBuffer, new ushort[] { 0, 1, 2, 0, 2, 3 });
        particleConstants = new Buffer(dev, 18 * 16, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        // Effect meshes: one 80-byte vertex stream, the 128-byte mesh header cbuffer, the raster variants (cull none / back / front, each with
        // the decals' polygon offset: GL factor -1 units -4 = D3D slope -1 bias -4 on the D24 depth), the repeat sampler.
        using var efvs = Shaders.Compile(EffectSource, "VS", "vs_5_0");
        using var efps = Shaders.Compile(EffectSource, "PS", "ps_5_0");
        effectVertexShader = new VertexShader(dev, efvs); effectPixelShader = new PixelShader(dev, efps);
        effectLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(efvs), new[] { new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0), new InputElement("COLOR", 0, Format.R32G32B32A32_Float, 12, 0), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 28, 0), new InputElement("TEXCOORD", 1, Format.R32G32B32_Float, 36, 0), new InputElement("TEXCOORD", 2, Format.R32G32B32_Float, 48, 0), new InputElement("TEXCOORD", 3, Format.R32G32B32_Float, 60, 0), new InputElement("TEXCOORD", 4, Format.R32G32_Float, 72, 0) });
        effectConstants = new Buffer(dev, 8 * 16, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        RasterizerState EffectRaster(CullMode cull, bool offset) => new RasterizerState(dev, new RasterizerStateDescription { CullMode = cull, FillMode = FillMode.Solid, IsFrontCounterClockwise = true, IsDepthClipEnabled = true, DepthBias = offset ? -4 : 0, SlopeScaledDepthBias = offset ? -1f : 0f, DepthBiasClamp = 0 });
        effectCullNone = EffectRaster(CullMode.None, false); effectCullBack = EffectRaster(CullMode.Back, false); effectCullFront = EffectRaster(CullMode.Front, false);
        effectOffsetNone = EffectRaster(CullMode.None, true); effectOffsetBack = EffectRaster(CullMode.Back, true); effectOffsetFront = EffectRaster(CullMode.Front, true);
        effectWrap = new SamplerState(dev, new SamplerStateDescription { Filter = Filter.MinMagMipLinear, AddressU = TextureAddressMode.Wrap, AddressV = TextureAddressMode.Wrap, AddressW = TextureAddressMode.Wrap, MinimumLod = 0, MaximumLod = float.MaxValue, ComparisonFunction = Comparison.Never });
        // Energy shield shells: the body streams (position, normal, uv, skin index, skin weight), additive with the receiver normal masked.
        using var shvs = Shaders.Compile(ShieldSource, "VS", "vs_5_0");
        using var shps = Shaders.Compile(ShieldSource, "PS", "ps_5_0");
        shieldVertexShader = new VertexShader(dev, shvs); shieldPixelShader = new PixelShader(dev, shps);
        shieldLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(shvs), new[] { new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0), new InputElement("NORMAL", 0, Format.R32G32B32_Float, 0, 1), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 0, 2), new InputElement("TEXCOORD", 1, Format.R16G16B16A16_UInt, 0, 3), new InputElement("TEXCOORD", 2, Format.R32G32B32A32_Float, 0, 4) });
        { var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add; t.SourceBlend = BlendOption.SourceAlpha; t.DestinationBlend = BlendOption.One; t.SourceAlphaBlend = BlendOption.SourceAlpha; t.DestinationAlphaBlend = BlendOption.One; MaskNormalTarget(ref desc); shieldBlend = new BlendState(dev, desc); }
        // Motion blur: the full-view triangle VS, the static alpha clear (alpha-only writes) and the blur PS, 14 float4 of constants.
        using var mbvs = Shaders.Compile(MotionBlurSource, "VS", "vs_5_0");
        using var mbsa = Shaders.Compile(MotionBlurSource, "StaticAlpha", "ps_5_0");
        using var mbps = Shaders.Compile(MotionBlurSource, "Blur", "ps_5_0");
        blurVertexShader = new VertexShader(dev, mbvs); staticAlphaShader = new PixelShader(dev, mbsa); blurPixelShader = new PixelShader(dev, mbps);
        blurConstants = new Buffer(dev, 56 * 4, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        { var desc = new BlendStateDescription(); desc.RenderTarget[0].IsBlendEnabled = false; desc.RenderTarget[0].RenderTargetWriteMask = ColorWriteMaskFlags.Alpha; alphaOnlyBlend = new BlendState(dev, desc); }
        // Distortion: the rows' VS / PS (model layout), the Displace apply PS, ONE / ONE into the offset target's RG.
        using var dsvs = Shaders.Compile(ParticleSource, "DistortVS", "vs_5_0");
        using var dsps = Shaders.Compile(ParticleSource, "DistortPS", "ps_5_0");
        using var dpps = Shaders.Compile(MotionBlurSource, "Displace", "ps_5_0");
        distortVertexShader = new VertexShader(dev, dsvs); distortPixelShader = new PixelShader(dev, dsps); displacePixelShader = new PixelShader(dev, dpps);
        using (var dssvs = Shaders.Compile(ParticleSource, "DistortSpriteVS", "vs_5_0")) distortSpriteVertexShader = new VertexShader(dev, dssvs);
        { var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.Red | ColorWriteMaskFlags.Green; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add; t.SourceBlend = BlendOption.One; t.DestinationBlend = BlendOption.One; t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.One; distortBlend = new BlendState(dev, desc); }
        // Patchy fog: the quad VS / PS, 29 float4 of constants, ONE / ONE_MINUS_SRC_ALPHA on colour and alpha (blend mode 7).
        using var pfvs = Shaders.Compile(PatchyFogSource, "VS", "vs_5_0");
        using var pfps = Shaders.Compile(PatchyFogSource, "PS", "ps_5_0");
        fogVertexShader = new VertexShader(dev, pfvs); fogPixelShader = new PixelShader(dev, pfps);
        fogConstants = new Buffer(dev, 116 * 4, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        // Presence heatmap (HeatSource PS over the patchy fog VS), 12 float4 of constants, straight alpha on colour; the targets' alpha is kept.
        using (var htps = Shaders.Compile(HeatSource, "PS", "ps_5_0")) heatPixelShader = new PixelShader(dev, htps);
        using (var inps = Shaders.Compile(InfluenceSource, "PS", "ps_5_0")) influencePixelShader = new PixelShader(dev, inps);
        influenceConstants = new Buffer(dev, (24 + InfluenceMax * 8) * 4, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        heatConstants = new Buffer(dev, 48 * 4, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        { var desc = new BlendStateDescription { IndependentBlendEnable = false }; ref var t = ref desc.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.Red | ColorWriteMaskFlags.Green | ColorWriteMaskFlags.Blue; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add; t.SourceBlend = BlendOption.SourceAlpha; t.DestinationBlend = BlendOption.InverseSourceAlpha; t.SourceAlphaBlend = BlendOption.Zero; t.DestinationAlphaBlend = BlendOption.One; heatBlend = new BlendState(dev, desc); }
        // Weapon viewfinder image (ScopeSource PS over the patchy fog VS), 6 float4 of constants.
        using (var scps = Shaders.Compile(ScopeSource, "PS", "ps_5_0")) scopePixelShader = new PixelShader(dev, scps);
        scopeConstants = new Buffer(dev, 24 * 4, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        { var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add; t.SourceBlend = BlendOption.One; t.DestinationBlend = BlendOption.InverseSourceAlpha; t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.InverseSourceAlpha; fogBlend = new BlendState(dev, desc); }
        // Lens flares: the quad VS / PS (no vertex stream), the occlusion box VS (float3 stream), ONE / ONE (colour and alpha), no depth.
        using var lfvs = Shaders.Compile(LensFlareSource, "VS", "vs_5_0");
        using var lfps = Shaders.Compile(LensFlareSource, "PS", "ps_5_0");
        using var lfbs = Shaders.Compile(LensFlareSource, "BoxVS", "vs_5_0");
        flareVertexShader = new VertexShader(dev, lfvs); flarePixelShader = new PixelShader(dev, lfps); flareBoxVertexShader = new VertexShader(dev, lfbs);
        flareBoxLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(lfbs), new[] { new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0) });
        flareConstants = new Buffer(dev, Marshal.SizeOf<FlareConstants>(), ResourceUsage.Default, BindFlags.ConstantBuffer, CpuAccessFlags.None, ResourceOptionFlags.None, 0);
        { var desc = new BlendStateDescription(); ref var t = ref desc.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.BlendOperation = BlendOperation.Add; t.AlphaBlendOperation = BlendOperation.Add; t.SourceBlend = BlendOption.One; t.DestinationBlend = BlendOption.One; t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = BlendOption.One; flareBlend = new BlendState(dev, desc); }
        flareNoDepth = new DepthStencilState(dev, new DepthStencilStateDescription { IsDepthEnabled = false, DepthWriteMask = DepthWriteMask.Zero, DepthComparison = Comparison.Always, IsStencilEnabled = false });
        // Projected shadows: caster VS (object streams: position, uv, skin index, skin weight), volume VS (801310 packed int16 quads), the
        // caster clip PS and the receiver PS; the 27924c caster raster (CULL_FRONT of our CCW/CW meshes, bias 50331, slope 1.414), the
        // native D3D winding (FrontCCW 0) for the volume quads, the stencil states and the receiver blend.
        using var cvs = Shaders.Compile(ShadowSource, "CasterVS", "vs_5_0");
        using var casterPs = Shaders.Compile(ShadowSource, "CasterPS", "ps_5_0");
        using var vvs = Shaders.Compile(ShadowSource, "VolumeVS", "vs_5_0");
        using var rps = Shaders.Compile(ShadowSource, "ReceiverPS", "ps_5_0");
        casterVertexShader = new VertexShader(dev, cvs); casterPixelShader = new PixelShader(dev, casterPs); volumeVertexShader = new VertexShader(dev, vvs); receiverPixelShader = new PixelShader(dev, rps);
        casterLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(cvs), new[] { new InputElement("POSITION", 0, Format.R32G32B32_Float, 0, 0), new InputElement("TEXCOORD", 0, Format.R32G32_Float, 0, 1), new InputElement("TEXCOORD", 1, Format.R16G16B16A16_UInt, 0, 2), new InputElement("TEXCOORD", 2, Format.R32G32B32A32_Float, 0, 3) });
        volumeLayout = new InputLayout(dev, ShaderSignature.GetInputSignature(vvs), new[] { new InputElement("POSITION", 0, Format.R16G16B16A16_SNorm, 0, 0) });
        volumeVertices = Buffer.Create(dev, BindFlags.VertexBuffer, VolumeQuadVertices);
        shadowConstants = new Buffer(dev, 21 * 16, ResourceUsage.Dynamic, BindFlags.ConstantBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0);
        RasterizerState Caster(CullMode cull, bool ccw) => new RasterizerState(dev, new RasterizerStateDescription { CullMode = cull, FillMode = FillMode.Solid, IsFrontCounterClockwise = ccw, IsDepthClipEnabled = true, DepthBias = 50331, SlopeScaledDepthBias = 1.414f, DepthBiasClamp = float.MaxValue });
        casterRasterCCW = Caster(CullMode.Front, true); casterRasterCW = Caster(CullMode.Front, false); casterRasterNone = Caster(CullMode.None, true);
        shadowCullBack = new RasterizerState(dev, new RasterizerStateDescription { CullMode = CullMode.Back, FillMode = FillMode.Solid, IsFrontCounterClockwise = false, IsDepthClipEnabled = true });
        shadowCullFront = new RasterizerState(dev, new RasterizerStateDescription { CullMode = CullMode.Front, FillMode = FillMode.Solid, IsFrontCounterClockwise = false, IsDepthClipEnabled = true });
        DepthStencilState Stencil(bool depthTest, byte readMask, Comparison compare, StencilOperation fail, StencilOperation depthFail, StencilOperation pass)
        {
            var op = new DepthStencilOperationDescription { FailOperation = fail, DepthFailOperation = depthFail, PassOperation = pass, Comparison = compare };
            return new DepthStencilState(dev, new DepthStencilStateDescription { IsDepthEnabled = depthTest, DepthWriteMask = DepthWriteMask.Zero, DepthComparison = Comparison.LessEqual, IsStencilEnabled = true, StencilReadMask = readMask, StencilWriteMask = 127, FrontFace = op, BackFace = op });
        }
        volumeStencilA = Stencil(true, 0, Comparison.Always, StencilOperation.Zero, StencilOperation.Replace, StencilOperation.Zero);
        volumeStencilB = Stencil(true, 255, Comparison.Equal, StencilOperation.Keep, StencilOperation.Zero, StencilOperation.Keep);
        receiverStencil = Stencil(false, 255, Comparison.Equal, StencilOperation.Keep, StencilOperation.Keep, StencilOperation.Zero);
        { var cm = new BlendStateDescription(); cm.RenderTarget[0].IsBlendEnabled = false; cm.RenderTarget[0].RenderTargetWriteMask = 0; colorMaskNone = new BlendState(dev, cm); }
        { var rb = new BlendStateDescription(); ref var t = ref rb.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.Red | ColorWriteMaskFlags.Green | ColorWriteMaskFlags.Blue; t.BlendOperation = t.AlphaBlendOperation = BlendOperation.Add; t.SourceBlend = t.SourceAlphaBlend = BlendOption.InverseSourceAlpha; t.DestinationBlend = t.DestinationAlphaBlend = BlendOption.SourceAlpha; receiverBlend = new BlendState(dev, rb); }
        // Identity grading: the volume maps its coordinate to itself.
        var identity = new byte[16 * 16 * 16 * 4]; for (int z = 0; z < 16; z++) for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++) { int at = ((z * 16 + y) * 16 + x) * 4; identity[at] = (byte)(x * 17); identity[at + 1] = (byte)(y * 17); identity[at + 2] = (byte)(z * 17); identity[at + 3] = 255; }
        var idHandle = GCHandle.Alloc(identity, GCHandleType.Pinned);
        try { using var idTexture = new Texture3D(dev, new Texture3DDescription { Width = 16, Height = 16, Depth = 16, MipLevels = 1, Format = Format.R8G8B8A8_UNorm, Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(idHandle.AddrOfPinnedObject(), 16 * 4, 16 * 16 * 4) }); identityGrading = new ShaderResourceView(dev, idTexture); }
        finally { idHandle.Free(); }
        var zeros = GCHandle.Alloc(new byte[8 * 4], GCHandleType.Pinned);
        try
        {
            var boxes = new DataBox[8]; for (int i = 0; i < 8; i++) boxes[i] = new DataBox(zeros.AddrOfPinnedObject() + i * 4, 4, 0);
            var black = new Texture2D(dev, new Texture2DDescription { Width = 1, Height = 1, MipLevels = 1, ArraySize = 8, Format = Format.B8G8R8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, boxes);
            blackArray = new ShaderResourceView(dev, black); black.Dispose();
        }
        finally { zeros.Free(); }
    }
    private void CreateStates()
    {
        var dev = device!;
        sampler = new SamplerState(dev, new SamplerStateDescription { Filter = Filter.Anisotropic, AddressU = TextureAddressMode.Wrap, AddressV = TextureAddressMode.Wrap, AddressW = TextureAddressMode.Wrap, MaximumAnisotropy = 8, MinimumLod = 0, MaximumLod = float.MaxValue, ComparisonFunction = Comparison.Never });
        atlasSampler = new SamplerState(dev, new SamplerStateDescription { Filter = Filter.MinMagMipLinear, AddressU = TextureAddressMode.Clamp, AddressV = TextureAddressMode.Clamp, AddressW = TextureAddressMode.Clamp, MinimumLod = 0, MaximumLod = 0, ComparisonFunction = Comparison.Never });
        linearClamp = new SamplerState(dev, new SamplerStateDescription { Filter = Filter.MinMagMipLinear, AddressU = TextureAddressMode.Clamp, AddressV = TextureAddressMode.Clamp, AddressW = TextureAddressMode.Clamp, MinimumLod = 0, MaximumLod = float.MaxValue, ComparisonFunction = Comparison.Never });
        pointClamp = new SamplerState(dev, new SamplerStateDescription { Filter = Filter.MinMagMipPoint, AddressU = TextureAddressMode.Clamp, AddressV = TextureAddressMode.Clamp, AddressW = TextureAddressMode.Clamp, MinimumLod = 0, MaximumLod = float.MaxValue, ComparisonFunction = Comparison.Never });
        cullBack = new RasterizerState(dev, new RasterizerStateDescription { CullMode = CullMode.Back, FillMode = FillMode.Solid, IsFrontCounterClockwise = true, IsDepthClipEnabled = true });
        cullNone = new RasterizerState(dev, new RasterizerStateDescription { CullMode = CullMode.None, FillMode = FillMode.Solid, IsFrontCounterClockwise = true, IsDepthClipEnabled = true });
        cullBackCW = new RasterizerState(dev, new RasterizerStateDescription { CullMode = CullMode.Back, FillMode = FillMode.Solid, IsFrontCounterClockwise = false, IsDepthClipEnabled = true });
        cullFrontCCW = new RasterizerState(dev, new RasterizerStateDescription { CullMode = CullMode.Front, FillMode = FillMode.Solid, IsFrontCounterClockwise = true, IsDepthClipEnabled = true });
        cullFrontCW = new RasterizerState(dev, new RasterizerStateDescription { CullMode = CullMode.Front, FillMode = FillMode.Solid, IsFrontCounterClockwise = false, IsDepthClipEnabled = true });
        depthState = new DepthStencilState(dev, new DepthStencilStateDescription { IsDepthEnabled = true, DepthWriteMask = DepthWriteMask.All, DepthComparison = Comparison.LessEqual, IsStencilEnabled = false });
        var blend = new BlendStateDescription(); blend.RenderTarget[0].IsBlendEnabled = false; blend.RenderTarget[0].RenderTargetWriteMask = ColorWriteMaskFlags.All; blendOpaque = new BlendState(dev, blend);
        BlendState MapBlend(BlendOption src, BlendOption dst, BlendOption dstAlpha)
        {
            var d = new BlendStateDescription(); ref var t = ref d.RenderTarget[0]; t.IsBlendEnabled = true; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.BlendOperation = t.AlphaBlendOperation = BlendOperation.Add;
            t.SourceBlend = src; t.DestinationBlend = dst; t.SourceAlphaBlend = BlendOption.One; t.DestinationAlphaBlend = dstAlpha; MaskNormalTarget(ref d); return new BlendState(dev, d);
        }
        mapBlendAlpha = MapBlend(BlendOption.SourceAlpha, BlendOption.InverseSourceAlpha, BlendOption.InverseSourceAlpha);
        mapBlendPremultiplied = MapBlend(BlendOption.One, BlendOption.InverseSourceAlpha, BlendOption.InverseSourceAlpha);
        mapBlendAdditive = MapBlend(BlendOption.One, BlendOption.One, BlendOption.One);
        // multiply / double_multiply (H3EK blend_fx BLEND_MULTIPLICATIVE; decal_fx multiply): target x output (x 2), the target's alpha kept.
        mapBlendMultiply = MapBlend(BlendOption.DestinationColor, BlendOption.Zero, BlendOption.One);
        mapBlendDoubleMultiply = MapBlend(BlendOption.DestinationColor, BlendOption.SourceColor, BlendOption.One);
        depthReadOnly = new DepthStencilState(dev, new DepthStencilStateDescription { IsDepthEnabled = true, DepthWriteMask = DepthWriteMask.Zero, DepthComparison = Comparison.LessEqual, IsStencilEnabled = false });
    }
    private void CreateTargets()
    {
        var dev = device!;
        using (var back = swapChain!.GetBackBuffer<Texture2D>(0))
        {
            target = new RenderTargetView(dev, back, new RenderTargetViewDescription { Format = Format.B8G8R8A8_UNorm, Dimension = RenderTargetViewDimension.Texture2D });
            // The HUD's view of the same surface: sRGB, so its blending happens on linear values with a hardware encode (chud-pass.js).
            hudTarget = new RenderTargetView(dev, back, new RenderTargetViewDescription { Format = Format.B8G8R8A8_UNorm_SRgb, Dimension = RenderTargetViewDimension.Texture2D });
        }
        // Typeless so the particle pass can read it (soft depth): the writing view for the passes, a read-only view + resource view for the particles.
        // D24S8 (the shadow volumes mark the stencil); the writing view, a read-only-depth view (stencil still written: the receiver resets it) bound
        // while the depth plane is sampled, and the depth plane's resource view. The structure copy (after the map pass) has the same layout.
        var depthDescription = new Texture2DDescription { Width = width, Height = height, MipLevels = 1, ArraySize = 1, Format = Format.R24G8_Typeless, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.DepthStencil | BindFlags.ShaderResource };
        var depthViewDescription = new DepthStencilViewDescription { Format = Format.D24_UNorm_S8_UInt, Dimension = DepthStencilViewDimension.Texture2D };
        var depthResourceDescription = new ShaderResourceViewDescription { Format = Format.R24_UNorm_X8_Typeless, Dimension = ShaderResourceViewDimension.Texture2D, Texture2D = new ShaderResourceViewDescription.Texture2DResource { MipLevels = 1, MostDetailedMip = 0 } };
        depth = new Texture2D(dev, depthDescription); depthView = new DepthStencilView(dev, depth, depthViewDescription);
        depthReadView = new DepthStencilView(dev, depth, new DepthStencilViewDescription { Format = Format.D24_UNorm_S8_UInt, Dimension = DepthStencilViewDimension.Texture2D, Flags = DepthStencilViewFlags.ReadOnlyDepth });
        depthResource = new ShaderResourceView(dev, depth, depthResourceDescription);
        structureDepth = new Texture2D(dev, depthDescription); structureResource = new ShaderResourceView(dev, structureDepth, depthResourceDescription);
        // The receiver normals (native surface 20: bumped world normal * 0.5 + 0.5, alpha 1 = object coverage), MRT2 of the map and object passes.
        normalTexture = new Texture2D(dev, new Texture2DDescription { Width = width, Height = height, MipLevels = 1, ArraySize = 1, Format = Format.R8G8B8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.RenderTarget | BindFlags.ShaderResource });
        normalView = new RenderTargetView(dev, normalTexture); normalResource = new ShaderResourceView(dev, normalTexture);
        if (casterDepth == null) { casterDepth = new Texture2D(dev, new Texture2DDescription { Width = 512, Height = 512, MipLevels = 1, ArraySize = 1, Format = Format.R24G8_Typeless, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.DepthStencil | BindFlags.ShaderResource }); casterView = new DepthStencilView(dev, casterDepth, depthViewDescription); casterResource = new ShaderResourceView(dev, casterDepth, depthResourceDescription); }
        // The scene's two native ranges (sRGB8, as the browser's sceneLdr/sceneHdr).
        foreach (var hdr in new[] { false, true })
        {
            var texture = new Texture2D(dev, new Texture2DDescription { Width = width, Height = height, MipLevels = 1, ArraySize = 1, Format = Format.B8G8R8A8_UNorm_SRgb, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.RenderTarget | BindFlags.ShaderResource });
            var view = new RenderTargetView(dev, texture); var resource = new ShaderResourceView(dev, texture);
            if (hdr) { sceneHdr = texture; sceneHdrView = view; sceneHdrResource = resource; } else { sceneLdr = texture; sceneLdrView = view; sceneLdrResource = resource; }
        }
        camoScene = new Texture2D(dev, new Texture2DDescription { Width = width, Height = height, MipLevels = 1, ArraySize = 1, Format = Format.B8G8R8A8_UNorm_SRgb, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.ShaderResource });
        camoSceneResource = new ShaderResourceView(dev, camoScene);
    }
    private void ReleaseTargets()
    {
        hudTarget?.Dispose(); hudTarget = null;
        target?.Dispose(); target = null; depthView?.Dispose(); depthView = null; depthReadView?.Dispose(); depthReadView = null; depthResource?.Dispose(); depthResource = null; depth?.Dispose(); depth = null;
        structureResource?.Dispose(); structureResource = null; structureDepth?.Dispose(); structureDepth = null; normalResource?.Dispose(); normalResource = null; normalView?.Dispose(); normalView = null; normalTexture?.Dispose(); normalTexture = null;
        foreach (var d in new IDisposable?[] { sceneLdrResource, sceneLdrView, sceneLdr, sceneHdrResource, sceneHdrView, sceneHdr, camoSceneResource, camoScene }) d?.Dispose(); camoScene = null; camoSceneResource = null;
        sceneLdr = sceneHdr = null; sceneLdrView = sceneHdrView = null; sceneLdrResource = sceneHdrResource = null;
        foreach (var t in postTargets.Values) t.Dispose(); postTargets.Clear();
    }
    // A post target by name and size (RGBA16F, as the browser's post targets), kept across frames.
    private PostTarget PostTargetFor(string name, int w, int h, Format format = Format.R16G16B16A16_Float)
    {
        w = Math.Max(1, w); h = Math.Max(1, h);
        if (postTargets.TryGetValue(name, out var t) && t.Width == w && t.Height == h) return t;
        t?.Dispose();
        t = new PostTarget { Width = w, Height = h };
        t.Texture = new Texture2D(device!, new Texture2DDescription { Width = w, Height = h, MipLevels = 1, ArraySize = 1, Format = format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.RenderTarget | BindFlags.ShaderResource });
        t.View = new RenderTargetView(device!, t.Texture); t.Resource = new ShaderResourceView(device!, t.Texture);
        postTargets[name] = t; return t;
    }
    private static readonly Vector4[] DefaultKernel = { new(0.5f, -4.1f, 10f / 512, 0), new(0.5f, -2.3f, 120f / 512, 0), new(0.5f, -0.5f, 252f / 512, 0), new(0.5f, 1.3f, 120f / 512, 0), new(0.5f, 3.1f, 10f / 512, 0) };
    // One post pass: inputs (SRVs with their sizes) -> output target. pixelSize defaults to input 0's texel.
    // rect (stage 8 only): the UV rect of the reduction the meter reads (the main view's cell in multi-view), in kernel[0].
    private void RunPass(int pass, ShaderResourceView? input0, int w0, int h0, ShaderResourceView? input1, PostTarget output, Vector4? scale = null, float hdrScale = 128, Vector2? pixelSize = null, Vector4? rect = null)
    {
        var ctx = context!;
        var constants = new PassConstants
        {
            PixelSizeOutput = new Vector4(pixelSize?.X ?? 1f / w0, pixelSize?.Y ?? 1f / h0, output.Width, output.Height), Scale = scale ?? Vector4.One, HdrPass = new Vector4(hdrScale, 1, pass, 0),
            K0 = rect ?? DefaultKernel[0], K1 = DefaultKernel[1], K2 = DefaultKernel[2], K3 = DefaultKernel[3], K4 = DefaultKernel[4],
        };
        ctx.UpdateSubresource(ref constants, passConstants);
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, output.View);
        ctx.Rasterizer.SetViewport(0, 0, output.Width, output.Height, 0, 1);
        ctx.PixelShader.Set(passShader); ctx.PixelShader.SetShaderResource(0, input0); ctx.PixelShader.SetShaderResource(1, input1);
        ctx.Draw(3, 0);
        ctx.PixelShader.SetShaderResource(0, null); ctx.PixelShader.SetShaderResource(1, null);
    }
    // One view's bloom chain: its rect of the scene (back-buffer pixels), its reductions (the meter's sources) and its bloom.
    private sealed class BloomView { public ViewParams? View; public int X, Y, W, H; public PostTarget Initial = null!, High = null!, Mid = null!, Low = null!, Bloom = null!; }
    private readonly List<BloomView> bloomViews = new();
    // The browser's bloom chain (halo3-postprocess.js bloom) over one view's rect of the scene ranges; targets sized from that rect
    // (tag "" = the whole window, the historical target names).
    private BloomView BloomChain(string tag, int x, int y, int w, int h, ViewParams? view)
    {
        var p = post;
        PostTarget T(string n, int d) => PostTargetFor(n + tag, w / d, h / d);
        var source = new Vector4((float)x / width, (float)y / height, (float)w / width, (float)h / height);
        var hd = T("halfHdr", 2); RunPass(0, sceneHdrResource, width, height, null, hd, rect: source);
        var ld = T("halfLdr", 2); RunPass(0, sceneLdrResource, width, height, null, ld, rect: source);
        var initial = T("bloomInitial", 8); RunPass(1, hd.Resource, hd.Width, hd.Height, null, initial, new Vector4(p.Threshold, p.Floor, 1, 1), p.HdrScale);
        var high = T("bloomHigh", 8); RunPass(2, initial.Resource, initial.Width, initial.Height, ld.Resource, high, new Vector4(p.Threshold, p.Floor, 1, 1), p.HdrScale, new Vector2(1f / initial.Width, 1f / initial.Height));
        var mid = T("bloomMid", 32); RunPass(3, high.Resource, high.Width, high.Height, null, mid);
        var low = T("bloomLow", 128); RunPass(3, mid.Resource, mid.Width, mid.Height, null, low);
        var lowH = T("bloomLowH", 128); RunPass(4, low.Resource, low.Width, low.Height, null, lowH);
        var lowV = T("bloomLowV", 128); RunPass(5, lowH.Resource, lowH.Width, lowH.Height, null, lowV, p.HighlightScale);
        var midSum = T("bloomMidSum", 32); RunPass(6, mid.Resource, mid.Width, mid.Height, lowV.Resource, midSum, p.InherentScale);
        var midH = T("bloomMidH", 32); RunPass(4, midSum.Resource, midSum.Width, midSum.Height, null, midH);
        var midV = T("bloomMidV", 32); RunPass(5, midH.Resource, midH.Width, midH.Height, null, midV);
        var highSum = T("bloomHighSum", 8); RunPass(7, high.Resource, high.Width, high.Height, midV.Resource, highSum, p.LightingScale);
        var highH = T("bloomHighH", 8); RunPass(4, highSum.Resource, highSum.Width, highSum.Height, null, highH);
        var bloom = T("bloom", 8); RunPass(5, highH.Resource, highH.Width, highH.Height, null, bloom);
        return new BloomView { View = view, X = x, Y = y, W = w, H = h, Initial = initial, High = high, Mid = mid, Low = low, Bloom = bloom };
    }
    // The bloom chains over the scene ranges (one per view), then the final composite to the back buffer.
    private void PostChain()
    {
        var ctx = context!; var p = post;
        ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
        ctx.VertexShader.Set(postVertex); ctx.VertexShader.SetConstantBuffer(0, passConstants); ctx.PixelShader.SetConstantBuffer(0, passConstants); ctx.PixelShader.SetConstantBuffer(1, compositeConstants);
        ctx.PixelShader.SetSampler(0, linearClamp); ctx.PixelShader.SetSampler(1, pointClamp);
        ctx.OutputMerger.SetDepthStencilState(null); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.Rasterizer.State = cullNone;
        // One bloom chain per view (12-09 blink audit c/d: one chain over the whole multi-view window carried a tile's flash into its
        // neighbour cells and the bars outside the grid, the 1/128 level's blur reaching ~500 px). Each cell is a render window of
        // its own (halo3.dll 0x1801C64E8 per view): its chain reads only its rect of the scene and its targets are its own size, so
        // the reductions, the blur and the exposure meter stop at its edges. No views = one full-window chain (the targets' names unchanged).
        var postViews = views; bloomViews.Clear();
        if (postViews != null)
            for (int i = 0; i < postViews.Count; i++)
            {
                var tv = postViews[i]; int x0 = Math.Max(0, tv.X), y0 = Math.Max(0, tv.Y), x1 = Math.Min(width, tv.X + tv.W), y1 = Math.Min(height, tv.Y + tv.H);
                if (tv.W < 1 || tv.H < 1 || x1 <= x0 || y1 <= y0) continue;
                bloomViews.Add(BloomChain("#" + i, x0, y0, x1 - x0, y1 - y0, tv));
            }
        bool perView = bloomViews.Count > 0;
        if (!perView) bloomViews.Add(BloomChain("", 0, 0, width, height, null));
        var mainChain = bloomViews.Find(b => b.View?.Main == true) ?? bloomViews[0];
        var low = mainChain.Low; var mid = mainChain.Mid; var high = mainChain.High;
        if (!perView) MeasureExposure(low, mid, high); else MeasureExposure(low, mid, high, bloomViews);
        if (MeterDumpRequested) { MeterDumpRequested = false; MeterDump = new { width, height, initial = DumpPost(mainChain.Initial), high = DumpPost(high), low = DumpPost(low), hdrScale = p.HdrScale, clock = pendingClock }; }
        // FXAA on: the composite goes to an RGBA8 UNORM intermediate with alpha = sqrt luma, then the FXAA pass presents it.
        var fxaaSource = p.Fxaa && fxaaShader != null ? PostTargetFor("fxaaSource", width, height, Format.R8G8B8A8_UNorm) : null;
        // Multi-view: the window first with the main view's terms and no bloom (the bars outside the cells), then every cell over it.
        PostTarget? noBloom = null;
        if (perView) { noBloom = PostTargetFor("bloomNone", 1, 1); ctx.ClearRenderTargetView(noBloom.View, new Color4(0, 0, 0, 0)); }
        var composite = new CompositeConstants { Hue0 = p.Hue0, Hue1 = p.Hue1, Hue2 = p.Hue2, ToneCurve = p.ToneCurve, BloomTransform = p.BloomTransform, ContrastBlend = new Vector4(p.Contrast, p.GradingBlend, fxaaSource != null ? 1 : 0, 0) };
        ctx.UpdateSubresource(ref composite, compositeConstants);
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, fxaaSource?.View ?? target);
        ctx.Rasterizer.SetViewport(0, 0, width, height, 0, 1);
        ctx.PixelShader.Set(compositeShader);
        ctx.PixelShader.SetShaderResource(2, sceneLdrResource); ctx.PixelShader.SetShaderResource(3, (noBloom ?? bloomViews[0].Bloom).Resource); ctx.PixelShader.SetShaderResource(4, gradingViews[0] ?? identityGrading); ctx.PixelShader.SetShaderResource(5, gradingViews[1] ?? identityGrading);
        ctx.Draw(3, 0);
        // Each cell composited with its own bloom, scissored to its rect, with its own composite terms when it has them (each cell is a
        // native render window with its own screen-effect accumulator, halo3.dll 0x1801C64E8 per view, so an area screen effect at one
        // player's eye (a bubble shield's tint and stops) stays in that player's cell); the main cell and tiles without terms take post's.
        // The bloom texture covers the cell only: the browser's bloomTransform is applied to cell-local coordinates.
        if (perView)
            foreach (var bv in bloomViews)
            {
                var tv = bv.View!; bool own = !tv.Main && tv.HasComposite;
                cullNoneScissor ??= new RasterizerState(device!, new RasterizerStateDescription { CullMode = CullMode.None, FillMode = FillMode.Solid, IsDepthClipEnabled = true, IsScissorEnabled = true });
                float rx = (float)bv.X / width, ry = (float)bv.Y / height, rw = (float)bv.W / width, rh = (float)bv.H / height; var bt = p.BloomTransform;
                var cellTransform = new Vector4(bt.X / rw, bt.Y / rh, bt.Z - rx * bt.X / rw, bt.W - ry * bt.Y / rh);
                var tc = new CompositeConstants { Hue0 = own ? tv.Hue0 : p.Hue0, Hue1 = own ? tv.Hue1 : p.Hue1, Hue2 = own ? tv.Hue2 : p.Hue2, ToneCurve = p.ToneCurve, BloomTransform = cellTransform, ContrastBlend = new Vector4(own ? tv.Contrast : p.Contrast, p.GradingBlend, fxaaSource != null ? 1 : 0, 0) };
                ctx.UpdateSubresource(ref tc, compositeConstants);
                ctx.PixelShader.SetShaderResource(3, bv.Bloom.Resource);
                ctx.Rasterizer.State = cullNoneScissor; ctx.Rasterizer.SetScissorRectangle(bv.X, bv.Y, bv.X + bv.W, bv.Y + bv.H);
                ctx.Draw(3, 0); if (!tv.Main) TileCompositesDrawn++;
            }
        ctx.Rasterizer.State = cullNone;
        for (int i = 2; i < 6; i++) ctx.PixelShader.SetShaderResource(i, null);
        if (fxaaSource != null)
        {
            var fc = new PassConstants { PixelSizeOutput = new Vector4(1f / width, 1f / height, width, height), Scale = Vector4.One, HdrPass = Vector4.Zero, K0 = DefaultKernel[0], K1 = DefaultKernel[1], K2 = DefaultKernel[2], K3 = DefaultKernel[3], K4 = DefaultKernel[4] };
            ctx.UpdateSubresource(ref fc, passConstants);
            ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, target); ctx.PixelShader.Set(fxaaShader); ctx.PixelShader.SetShaderResource(0, fxaaSource.Resource);
            ctx.Draw(3, 0); ctx.PixelShader.SetShaderResource(0, null); FxaaFrames++;
        }
    }
    public int FxaaFrames, TileCompositesDrawn; private RasterizerState? cullNoneScissor;
    private void DisposeDevice()
    {
        foreach (var d in new IDisposable?[] { hudVertexShader, hudPixelShader, hudFlashVertexShader, hudFlashShader, hudPremultiplyShader, hudLayout, hudVertexBuffer, hudConstants, hudBlend, meterTarget, blobPixelShader, blobApplyShader, blobConstants, blobMesh, linearWrap, blobAuxView, blobAuxTarget, blobAux }) d?.Dispose();
        blobPixelShader = null; blobApplyShader = null; blobConstants = null; blobMesh = null; linearWrap = null; blobAuxView = null; blobAuxTarget = null; blobAux = null; blobAuxW = blobAuxH = 0;
        foreach (var bm in blobMicros.Values) { bm.view.Dispose(); bm.texture.Dispose(); } blobMicros.Clear();
        foreach (var b in hudFlashBlends.Values) b.Dispose(); hudFlashBlends.Clear(); foreach (var s in meterStagingPool) s.Dispose(); meterStagingPool.Clear(); foreach (var p in meterPending) p.Staging?.Dispose(); meterPending.Clear();
        hudVertexShader = null; hudPixelShader = null; hudFlashVertexShader = null; hudFlashShader = null; hudPremultiplyShader = null; hudLayout = null; hudVertexBuffer = null; hudConstants = null; hudBlend = null; meterTarget = null; overlayVertexBuffer?.Dispose(); overlayVertexBuffer = null; overlayVertexCapacity = 0; overlayUploaded = -1; overlay.Dispose(); overlay = new OverlayStore(); hud.Dispose(); hud = new HudStore(); pageHud.Dispose(); pageHud = new HudStore();
        foreach (var d in new IDisposable?[] { objectVertexShader, objectPixelShader, objectLayout, objectDrawConstants, objectMaterialConstants, boneView, boneBuffer, cullBackCW, cullFrontCCW, cullFrontCW, particleVertexShader, particleModelVertexShader, particlePixelShader, particleLayout, particleModelLayout, particleQuad, particleQuadIndex, particleInstances, particleConstants }) d?.Dispose();
        foreach (var d in new IDisposable?[] { casterVertexShader, casterPixelShader, volumeVertexShader, receiverPixelShader, casterLayout, volumeLayout, volumeVertices, shadowConstants, casterRasterCCW, casterRasterCW, casterRasterNone, shadowCullBack, shadowCullFront, volumeStencilA, volumeStencilB, receiverStencil, colorMaskNone, receiverBlend, casterResource, casterView, casterDepth }) d?.Dispose();
        casterVertexShader = null; casterPixelShader = null; volumeVertexShader = null; receiverPixelShader = null; casterLayout = null; volumeLayout = null; volumeVertices = null; shadowConstants = null; casterRasterCCW = casterRasterCW = casterRasterNone = shadowCullBack = shadowCullFront = null; volumeStencilA = volumeStencilB = receiverStencil = null; colorMaskNone = receiverBlend = null; casterResource = null; casterView = null; casterDepth = null;
        foreach (var d in new IDisposable?[] { shieldVertexShader, shieldPixelShader, shieldLayout, shieldBlend }) d?.Dispose(); shieldVertexShader = null; shieldPixelShader = null; shieldLayout = null; shieldBlend = null;
        foreach (var d in new IDisposable?[] { blurVertexShader, blurPixelShader, staticAlphaShader, blurConstants, alphaOnlyBlend, blurSourceView, blurSource, distortVertexShader, distortPixelShader, displacePixelShader, distortBlend, distortResource, distortTargetView, distortTarget }) d?.Dispose(); distortVertexShader = null; distortPixelShader = null; displacePixelShader = null; distortBlend = null; distortResource = null; distortTargetView = null; distortTarget = null; distortionDrawn = false; blurVertexShader = null; blurPixelShader = null; staticAlphaShader = null; blurConstants = null; alphaOnlyBlend = null; blurSourceView = null; blurSource = null; blurSeq = -1; blurHaveCurrent = blurHavePrevious = false;
        foreach (var d in new IDisposable?[] { fogVertexShader, fogPixelShader, fogConstants, fogBlend }) d?.Dispose(); fogVertexShader = null; fogPixelShader = null; fogConstants = null; fogBlend = null;
        influencePixelShader?.Dispose(); influencePixelShader = null; influenceConstants?.Dispose(); influenceConstants = null;
        foreach (var d in new IDisposable?[] { heatPixelShader, heatConstants, heatBlend, heatView, heatTexture }) d?.Dispose(); heatPixelShader = null; heatConstants = null; heatBlend = null; heatView = null; heatTexture = null;
        scopePixelShader?.Dispose(); scopePixelShader = null; scopeConstants?.Dispose(); scopeConstants = null; scopeImage = null;
        foreach (var t in scopeTargets.Values) { t.resource.Dispose(); t.view.Dispose(); t.texture.Dispose(); } scopeTargets.Clear();
        foreach (var d in new IDisposable?[] { flareVertexShader, flarePixelShader, flareBoxVertexShader, flareBoxLayout, flareConstants, flareBoxVertices, flareBlend, flareNoDepth }) d?.Dispose(); flareVertexShader = null; flarePixelShader = null; flareBoxVertexShader = null; flareBoxLayout = null; flareConstants = null; flareBoxVertices = null; flareBlend = null; flareNoDepth = null; lensFlareBoxCapacity = 0;
        foreach (var b in flareBatches) foreach (var q in b.Queries) q.Dispose(); flareBatches.Clear(); while (flareQueryPool.Count > 0) flareQueryPool.Pop().Dispose(); flareQueriedSeq = -1; flareScene = null; lensFlareResult = null;
        foreach (var d in new IDisposable?[] { effectVertexShader, effectPixelShader, effectLayout, effectVertices, effectConstants, effectCullNone, effectCullBack, effectCullFront, effectOffsetNone, effectOffsetBack, effectOffsetFront, effectWrap }) d?.Dispose();
        foreach (var b in effectBlendStates.Values) b.Dispose(); effectBlendStates.Clear(); effectVertexShader = null; effectPixelShader = null; effectLayout = null; effectVertices = effectConstants = null; effectCullNone = effectCullBack = effectCullFront = effectOffsetNone = effectOffsetBack = effectOffsetFront = null; effectWrap = null; effectVertexCapacity = 0; effectUploadedSequence = -1; effectUploadedStore = null;
        foreach (var b in particleBlendStates.Values) b.Dispose(); particleBlendStates.Clear(); particleVertexShader = null; particleModelVertexShader = null; particlePixelShader = null; particleLayout = null; particleModelLayout = null; particleQuad = particleQuadIndex = particleInstances = particleConstants = null; particleInstanceCapacity = 0; particleUploadedSequence = -1; particleUploadedStore = null;
        foreach (var b in objectBlendStates.Values) b.Dispose(); objectBlendStates.Clear(); foreach (var ds in objectDepthStates.Values) ds.Dispose(); objectDepthStates.Clear(); foreach (var rs in objectRasterStates.Values) rs.Dispose(); objectRasterStates.Clear();
        objectVertexShader = null; objectPixelShader = null; objectLayout = null; objectDrawConstants = null; objectMaterialConstants = null; objectTerrainConstants?.Dispose(); objectTerrainConstants = null; boneView = null; boneBuffer = null; boneCapacity = 0; cullBackCW = null; cullFrontCCW = null; cullFrontCW = null;
        objects.Dispose(); objects = new ObjectStore(); foreach (var fp in fpStores.Values) fp.Dispose(); fpStores.Clear(); fpFrames.Clear(); fpPictures.Clear(); ClearPicturePriors(); drawingFp.Clear();
        foreach (var d in new IDisposable?[] { white, blackArray, identityGrading, gradingViews[0], gradingViews[1], gradingTextures[0], gradingTextures[1], sampler, atlasSampler, linearClamp, pointClamp, cullBack, cullNone, depthState, blendOpaque, mapBlendAlpha, mapBlendPremultiplied, mapBlendAdditive, mapBlendMultiply, mapBlendDoubleMultiply, depthReadOnly, frameConstants, materialConstants, terrainConstants, probeConstants, simpleLightConstants, passConstants, compositeConstants, layout, vertexShader, pixelShader, postVertex, passShader, compositeShader, swapChain, context, device }) d?.Dispose();
        cullNoneScissor?.Dispose(); cullNoneScissor = null;
        fxaaShader?.Dispose(); fxaaShader = null; decoratorConstants?.Dispose(); decoratorConstants = null; atmosphereConstants?.Dispose(); atmosphereConstants = null; fogEyeConstants?.Dispose(); fogEyeConstants = null; terrainConstants = null; probeConstants = null; simpleLightConstants = null; white = null; blackArray = null; identityGrading = null; gradingViews[0] = gradingViews[1] = null; gradingTextures[0] = gradingTextures[1] = null; sampler = null; atlasSampler = null; linearClamp = null; pointClamp = null; cullBack = null; cullNone = null; depthState = null; blendOpaque = null; mapBlendAlpha = mapBlendPremultiplied = mapBlendAdditive = mapBlendMultiply = mapBlendDoubleMultiply = null; depthReadOnly = null; frameConstants = null; materialConstants = null; passConstants = null; compositeConstants = null; layout = null; vertexShader = null; pixelShader = null; postVertex = null; passShader = null; compositeShader = null; swapChain = null; context = null; device = null;
    }

    // ---- exposure meter (native-only mode) ---------------------------------------------------------------------
    // The browser's request for the frame it presents (halo3-postprocess.js measureExposure: native resource 31..46, the
    // browser's sequence number, the camera's sensitivity). Measured on the frame thread after the bloom reductions (post
    // stage 8 over bloomLow and the scene's exposure weight, as the browser), copied to a staging texture and read back a
    // frame later without waiting; the results travel in the snapshot (renderer-frame replies).
    private sealed class MeterRequest { public int ResourceId, Sequence; public float Sensitivity; public Vector4? Rect; }
    private sealed class MeterPending { public MeterRequest Request = new(); public Texture2D? Staging; public long Frame; public string Src = ""; public Vector4 Rect; }
    private readonly Queue<MeterRequest> meterRequests = new(); private readonly Queue<MeterPending> meterPending = new(); private readonly Stack<Texture2D> meterStagingPool = new();
    private readonly List<object> meterResults = new(); private readonly List<MeterRequest> meterBatch = new(); private PostTarget? meterTarget;
    // The grid closed (renderer-fp {release}): the tile pictures go (FP stores, pinned FP and HUD frames); the browser's FP recorder starts over.
    public object ReleaseTiles() { lock (gate) { foreach (var fp in fpStores.Values) retiredStores.Add(fp); fpStores.Clear(); foreach (var f in fpFrames.Values) f.Pinned = false; fpFrames.Clear(); foreach (var p in fpPictures.Values) p.Pinned = false; fpPictures.Clear(); ClearPicturePriors(); foreach (var h in hudFrames.Values) h.Pinned = false; hudFrames.Clear(); foreach (var h in pageFrames.Values) h.Pinned = false; pageFrames.Clear(); if (tileShieldFrame != null) { tileShieldFrame.Pinned = false; tileShieldFrame = null; } return new { released = true }; } }
    // A tile player with no first-person rigs this turn (zoomed, dead, seated): its pinned picture goes so no stale arms stay.
    public object ClearFp(string? player) { lock (gate) { if (player != null && fpFrames.TryGetValue(player, out var f)) { f.Pinned = false; fpFrames.Remove(player); } return new { cleared = player }; } }
    // rect: the cell measured in back-buffer pixels (a tile's, slice/native-tile-exposure.js), divided by the back buffer at measure time; null = the main view's cell.
    public void RequestMeter(int resourceId, int sequence, float sensitivity, float[]? rect = null) { lock (gate) { meterRequests.Enqueue(new MeterRequest { ResourceId = resourceId, Sequence = sequence, Sensitivity = sensitivity, Rect = rect != null && rect.Length >= 4 ? new Vector4(rect[0], rect[1], rect[2], rect[3]) : null }); while (meterRequests.Count > 32) meterRequests.Dequeue(); } }
    // Diagnostic (12-04 meter target gap, renderer-meter-dump): the meter chain's reductions read back once (blocking) on the next drawn frame.
    public volatile bool MeterDumpRequested; public object? MeterDump;
    private object DumpPost(PostTarget t) { var dev = device!; var ctx = context!; using var staging = new Texture2D(dev, new Texture2DDescription { Width = t.Width, Height = t.Height, MipLevels = 1, ArraySize = 1, Format = Format.R16G16B16A16_Float, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Staging, BindFlags = BindFlags.None, CpuAccessFlags = CpuAccessFlags.Read }); ctx.CopyResource(t.Texture, staging); var box = ctx.MapSubresource(staging, 0, MapMode.Read, MapFlags.None); var values = new float[t.Width * t.Height * 4]; try { for (int y = 0; y < t.Height; y++) for (int x = 0; x < t.Width * 4; x++) values[y * t.Width * 4 + x] = Half(Marshal.ReadInt16(box.DataPointer, y * box.RowPitch + x * 2) & 0xFFFF); } finally { ctx.UnmapSubresource(staging, 0); } return new { w = t.Width, h = t.Height, rgba = values }; }
    // cells (multi-view): every view's chain; a request is measured on the chain of the view holding its cell (the main view's for a
    // request without a rect), over the cell in that view's own coordinates. null = one full-window chain (low / mid / high).
    private void MeasureExposure(PostTarget low, PostTarget mid, PostTarget high, List<BloomView>? cells = null)
    {
        // Measured only once the scene is drawn (its textures load inside ReadScene): a seed measured on an empty frame would converge the exposure to black.
        // The requests taken at the intakes so far (meterBatch): the UI thread enqueues under the state lock, which the draw no longer
        // holds; they wait here until a scene is drawn (a seed measured on an empty frame would converge the exposure to black).
        if (meterBatch.Count == 0 || drawnScene == null || drawnScene.Parts.Length == 0) return;
        var ctx = context!; var dev = device!;
        foreach (var request in meterBatch) {
        // (cleared after the loop)
        if (meterTarget == null)
        {
            var t = new PostTarget { Width = 1, Height = 1 };
            t.Texture = new Texture2D(dev, new Texture2DDescription { Width = 1, Height = 1, MipLevels = 1, ArraySize = 1, Format = Format.R16G16B16A16_Float, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.RenderTarget | BindFlags.ShaderResource });
            t.View = new RenderTargetView(dev, t.Texture); t.Resource = new ShaderResourceView(dev, t.Texture); meterTarget = t;
        }
        // measureExposure: scale.x = sensitivity; the viewer's minimum footprint pixel size [1/max(4,w), 1/max(8,h)] (viewerMeterPixelSize).
        // The cell measured: the main view's rect, or the request's (a tile's). A cell under the viewer's 4x8 minimum footprint on the
        // 1/128 reduction is read from the 1/32 or the 1/8 one instead, so every cell meters over at least that footprint; the taps
        // and the exposure weight are laid over the cell (rect-local), as the browser's meter lays them over its own frame.
        var rect = request.Rect is Vector4 pr ? new Vector4(pr.X / width, pr.Y / height, pr.Z / width, pr.W / height) : meterRect;
        // The cell's view chain and the cell in that view's coordinates (one full-window chain: the window's, the rect as it is).
        var local = rect; PostTarget cLow = low, cMid = mid, cHigh = high;
        if (cells != null && cells.Count > 0)
        {
            float cx = (rect.X + rect.Z * 0.5f) * width, cy = (rect.Y + rect.W * 0.5f) * height; BloomView? cell = null;
            if (request.Rect == null) cell = cells.Find(b => b.View?.Main == true);
            cell ??= cells.Find(b => cx >= b.X && cx < b.X + b.W && cy >= b.Y && cy < b.Y + b.H) ?? cells.Find(b => b.View?.Main == true) ?? cells[0];
            local = new Vector4((rect.X * width - cell.X) / cell.W, (rect.Y * height - cell.Y) / cell.H, rect.Z * width / cell.W, rect.W * height / cell.H); cLow = cell.Low; cMid = cell.Mid; cHigh = cell.High;
        }
        var src = cLow; if (local.Z * src.Width < 4 || local.W * src.Height < 8) src = cMid; if (local.Z * src.Width < 4 || local.W * src.Height < 8) src = cHigh;
        RunPass(8, src.Resource, src.Width, src.Height, drawnScene?.ExposureWeight ?? white, meterTarget, new Vector4(request.Sensitivity, 1, 1, 1), post.HdrScale, new Vector2(1f / Math.Max(4, local.Z * src.Width), 1f / Math.Max(8, local.W * src.Height)), local);
        var staging = meterStagingPool.Count > 0 ? meterStagingPool.Pop() : new Texture2D(dev, new Texture2DDescription { Width = 1, Height = 1, MipLevels = 1, ArraySize = 1, Format = Format.R16G16B16A16_Float, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Staging, BindFlags = BindFlags.None, CpuAccessFlags = CpuAccessFlags.Read });
        ctx.CopyResource(meterTarget.Texture, staging);
        meterPending.Enqueue(new MeterPending { Request = request, Staging = staging, Frame = Frames, Src = src == cLow ? "low" : src == cMid ? "mid" : "high", Rect = rect });
        }
        meterBatch.Clear();
    }
    // Completed measurements (a frame or more old) mapped without waiting; a copy the GPU still holds stays queued.
    private void CollectMeter()
    {
        var ctx = context!;
        while (meterPending.Count > 0)
        {
            var p = meterPending.Peek(); if (p.Frame >= Frames) break;
            // This SharpDX overload does not check the HRESULT: a copy the GPU still holds (DXGI_ERROR_WAS_STILL_DRAWING) comes back as a null
            // pointer, not an exception (run 3 read through it: access violation). Stop at the first busy copy; later frames collect it.
            DataBox box; try { box = ctx.MapSubresource(p.Staging!, 0, MapMode.Read, MapFlags.DoNotWait); } catch (SharpDXException) { break; }
            if (box.DataPointer == IntPtr.Zero) break;
            try { int bits = Marshal.ReadInt16(box.DataPointer) & 0xFFFF; var value = Half(bits); meterResults.Add(new { sequence = p.Request.Sequence, resourceId = p.Request.ResourceId, value, frame = p.Frame, src = p.Src, rect = new[] { p.Rect.X, p.Rect.Y, p.Rect.Z, p.Rect.W } }); while (meterResults.Count > 32) meterResults.RemoveAt(0); }
            finally { ctx.UnmapSubresource(p.Staging!, 0); }
            meterPending.Dequeue(); meterStagingPool.Push(p.Staging!);
        }
    }

    // ---- HUD (native-only mode) ------------------------------------------------------------------------------------
    // slice/native-view-hud.js packet: the CHUD compositor's layers (chud-pass.js) as quads + the sources they sample.
    // Drawn after the final composite exactly as the browser's pass draws them: through an sRGB view of the display surface
    // (linear blending, hardware encode), premultiplied sources with one transparent texel of padding, ONE / INV_SRC_ALPHA,
    // the chud vertex projection; the screen flash as a full-screen blend with the engine's blend mode.
    private sealed class HudTexture : IDisposable { public ShaderResourceView? View; public Texture2D? Texture; public int Version, W, H; public long LastUse; public byte[]? Raw; public void Dispose() { View?.Dispose(); Texture?.Dispose(); } }
    // A source arriving as row ranges over several packets (texture record words 6/7 = rowStart, rowCount): the page sends a source
    // larger than a packet's free space in pieces (the 1024x2796 HUD font atlas, 11.45 MB against an 8 MiB slot); uploaded whole once
    // every row is here. A new version, or another size, restarts the assembly.
    private sealed class HudPartial { public int Version, W, H, Rows; public byte[] Bytes = Array.Empty<byte>(); }
    // A HUD packet's layers, runs and vertices: pooled frames as the object store's (filled outside the lock, published as Current).
    private sealed class HudFrame
    {
        public float[] Layers = Array.Empty<float>(); public int[] LayerInts = Array.Empty<int>(); public int LayerCount;
        public int[] Runs = Array.Empty<int>(); public int RunCount; public float[] Vertices = Array.Empty<float>(); public int VertexFloats; public long Sequence = -1; public bool InUse;
        // World anchors of screen-layer runs (native-view-hud.js: 8 floats each, world xyz + the screen px it projected to; run word 7 = index + 1).
        public float[] Anchors = Array.Empty<float>(); public int AnchorCount;
        // Pinned: a tile player's latest HUD picture (never reused by the pool). Each frame owns its vertex buffer (several frames draw per presentation).
        public bool Pinned; public Buffer? VertexBuffer; public int VertexCapacity; public long Uploaded = -1;
        // The live tile shield packet (renderer-present tileShield): each tile player's layer range in this frame.
        public Dictionary<string, (int Start, int Count)>? PlayerLayers;
    }
    private sealed class HudStore : IDisposable
    {
        public readonly List<(int id, byte[] bytes, int w, int h, int version)> PendingUploads = new(); public readonly List<long> PendingUploadSeq = new(); // the packet sequence of each pending upload
        public readonly ConcurrentDictionary<int, HudTexture> Textures = new(); public readonly Dictionary<int, HudPartial> Partial = new(); public long Packets; public int MissingCount;
        // Sources the 600-frame rule evicted since the last packet reply: reported as `evicted` so the page forgets them at once and the
        // next packet that names one carries it (otherwise the page learns from a `missing` reply one packet late: a presentation without it).
        public readonly List<int> Evicted = new();
        public readonly List<HudFrame> Pool = new() { new(), new(), new() }; public HudFrame Current;
        public HudStore() { Current = Pool[0]; }
        public HudFrame Acquire() { foreach (var f in Pool) if (f != Current && !f.InUse && !f.Pinned) return f; var fresh = new HudFrame(); Pool.Add(fresh); return fresh; }
        public void Dispose() { foreach (var t in Textures.Values) t.Dispose(); Textures.Clear(); lock (Partial) Partial.Clear(); foreach (var f in Pool) { f.LayerCount = 0; f.RunCount = 0; f.VertexFloats = 0; f.VertexBuffer?.Dispose(); f.VertexBuffer = null; f.VertexCapacity = 0; f.Uploaded = -1; } }
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct HudConstants { public Vector4 Basis0, Basis1, Basis2, Basis3, Screen, ScaleOffset, Project, ModeScale, UvRemap, FlashColor, Tint, Shift; }
    private static float DecodeSrgbChannel(float c) => c <= 0.04045f ? c / 12.92f : (float)Math.Pow((c + 0.055) / 1.055, 2.4);
    // The page's own HUD layers (native-page-hud.js: kill feed, medals; renderer-hud {store:"page"}): a store of their own, drawn after the HUD in the main view.
    private HudStore pageHud = new(); private HudFrame? drawingPageHud; public int PageHudLayersDrawn;
    // The page HUD of each multi-view tile player (renderer-hud {store:"page", player}: that player's kill feed and medals, native-page-hud.js
    // layer groups), pinned per player like the tile HUD and drawn in that player's cell after it; pageTileDraw = the frames of this draw.
    private readonly Dictionary<string, HudFrame> pageFrames = new(); private readonly List<HudFrame> drawingPageTile = new(); private readonly Dictionary<string, HudFrame> pageTileDraw = new(); public int PageTileHudLayersDrawn;
    // Directional damage blobs (slice/directional-damage-blobs.js, HUD layer kind 2): the blob pass (chud_directional_damage PS) into an
    // aux target of a sixteenth of the view, then the apply quad (microtexture x aux x LDR alpha, ONE / INV_SRC_ALPHA) over the composite.
    [StructLayout(LayoutKind.Sequential)] private struct BlobConstants { public Vector4 C0, C1, C2, C3, D0, D1, D2, D3, View, Misc; }
    private PixelShader? blobPixelShader, blobApplyShader; private Buffer? blobConstants, blobMesh; private int blobMeshVertices; private SamplerState? linearWrap;
    private Texture2D? blobAux; private ShaderResourceView? blobAuxView; private RenderTargetView? blobAuxTarget; private int blobAuxW, blobAuxH;
    private readonly Dictionary<int, (HudTexture source, Texture2D texture, ShaderResourceView view)> blobMicros = new();
    private HudStore hud = new(); private HudFrame? drawingHud; private VertexShader? hudVertexShader, hudFlashVertexShader; private PixelShader? hudPixelShader, hudFlashShader, hudPremultiplyShader; private InputLayout? hudLayout;
    private Buffer? hudVertexBuffer, hudConstants; private RenderTargetView? hudTarget; private BlendState? hudBlend; private readonly Dictionary<int, BlendState> hudFlashBlends = new();
    public int HudLayersDrawn;
    // ---- frame sequence recorder (renderer-record {frames, dir}): N consecutive presented back buffers kept as staging copies on the
    // frame thread, then written as PNGs off the frame thread (flicker diagnostics: a screen capture cannot see the view under another
    // window, and a one-off capture cannot catch a frame-to-frame alternation). Status: recording / recordSaved in the snapshot.
    private Texture2D? recordStaging; private readonly List<byte[]> recordFrames = new(); private int recordWanted, recordStride = 1, recordW, recordH; private string? recordDir; public string RecordState = "idle"; public int RecordSaved;
    public object StartRecord(int frames, int stride, string dir)
    {
        lock (gate) { if (recordWanted > 0 || RecordState == "saving") throw new InvalidOperationException("A recording is in progress"); Directory.CreateDirectory(dir); recordWanted = Math.Max(1, Math.Min(frames, 240)); recordStride = Math.Max(1, Math.Min(stride, 60)); recordDir = dir; RecordState = "recording"; RecordSaved = 0; recordFrames.Clear(); }
        return new { recording = true, frames = recordWanted, stride = recordStride, dir };
    }
    // Frame thread, right before Present (the back buffer holds the finished frame): every stride-th host frame goes through one
    // staging texture, is read back at once and kept as a half-resolution (2x2 box) RGBA copy (~2 MB a frame: 240 frames stay under
    // 600 MB; a full-size staging copy per frame would not); the PNGs are written off-thread when the count is reached. A stride of
    // 4-6 at the host's 240 Hz makes a 120-frame recording cover 2-3 s, about one frame per presentation.
    // Per recorded frame: a note of what the host drew (clock, main camera eye, views, object / HUD packet sequences, draws) written as
    // frames.json beside the PNGs, so a recorded alternation can be matched to the page's presentations.
    private readonly List<string> recordNotes = new();
    // Blink watch (12-08 diagnostics, "the playback blinks at random"; on only when MCC_BLINK_DIAG names a directory): a small mip of
    // every drawn frame is read back two frames later and compared, as a 32 x 18 grid of mean luminance, with its neighbours. A frame
    // (or two) that differs from the frames on both sides while those two agree is a blink: logged (renderer-status blinks) and the
    // four small frames around it are saved as PNG.
    private static readonly string? BlinkDir = Environment.GetEnvironmentVariable("MCC_BLINK_DIAG");
    private Device? blinkDevice; private Texture2D? blinkMips; private ShaderResourceView? blinkSrv; private readonly Texture2D?[] blinkStaging = new Texture2D?[3];
    private int blinkW, blinkH, blinkLevel, blinkSmallW, blinkSmallH, blinkSaved; private long blinkIndex; public long BlinkCount; public string? BlinkError;
    private sealed class BlinkFrame { public long Frame, Objects, Hud; public double Clock; public int Views, Draws, Particles; public float Exposure, Alternate; public byte[] Pixels = null!; public float[] Grid = null!; }
    private readonly BlinkFrame?[] blinkMeta = new BlinkFrame?[3]; private readonly List<BlinkFrame> blinkRing = new(); private readonly Queue<object> blinkLog = new();
    private object[] BlinkSnapshot() { lock (blinkLog) return blinkLog.ToArray(); }
    private const int BlinkGridW = 32, BlinkGridH = 18;
    private void BlinkWatch(Device dev, DeviceContext ctx, SwapChain chain, double clock, int views, long objectsSequence, long hudSequence, int draws, int particles, float exposureNow, float alternateNow)
    {
        using var back = chain.GetBackBuffer<Texture2D>(0); var d = back.Description;
        if (blinkMips == null || blinkW != d.Width || blinkH != d.Height || !ReferenceEquals(blinkDevice, dev))
        {
            blinkSrv?.Dispose(); blinkMips?.Dispose(); for (int i = 0; i < 3; i++) { blinkStaging[i]?.Dispose(); blinkStaging[i] = null; blinkMeta[i] = null; }
            blinkDevice = dev; blinkW = d.Width; blinkH = d.Height; blinkLevel = 0; int w = d.Width, h = d.Height; while (w > 200) { w = Math.Max(1, w / 2); h = Math.Max(1, h / 2); blinkLevel++; }
            blinkSmallW = w; blinkSmallH = h;
            blinkMips = new Texture2D(dev, new Texture2DDescription { Width = d.Width, Height = d.Height, MipLevels = 0, ArraySize = 1, Format = d.Format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.RenderTarget | BindFlags.ShaderResource, OptionFlags = ResourceOptionFlags.GenerateMipMaps });
            blinkSrv = new ShaderResourceView(dev, blinkMips);
            for (int i = 0; i < 3; i++) blinkStaging[i] = new Texture2D(dev, new Texture2DDescription { Width = w, Height = h, MipLevels = 1, ArraySize = 1, Format = d.Format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Staging, BindFlags = BindFlags.None, CpuAccessFlags = CpuAccessFlags.Read });
            blinkRing.Clear(); blinkIndex = 0;
        }
        int slot = (int)(blinkIndex % 3); var ready = blinkMeta[slot];
        if (ready != null)
        {
            var box = ctx.MapSubresource(blinkStaging[slot]!, 0, MapMode.Read, MapFlags.None);
            try
            {
                var px = new byte[blinkSmallW * blinkSmallH * 4]; for (int y = 0; y < blinkSmallH; y++) Marshal.Copy(box.DataPointer + y * box.RowPitch, px, y * blinkSmallW * 4, blinkSmallW * 4);
                var grid = new float[BlinkGridW * BlinkGridH]; var counts = new int[grid.Length];
                for (int y = 0; y < blinkSmallH; y++) { int gy = y * BlinkGridH / blinkSmallH; for (int x = 0; x < blinkSmallW; x++) { int o = (y * blinkSmallW + x) * 4, g = gy * BlinkGridW + x * BlinkGridW / blinkSmallW; grid[g] += (px[o] + 2 * px[o + 1] + px[o + 2]) * 0.25f; counts[g]++; } }
                for (int i = 0; i < grid.Length; i++) if (counts[i] > 0) grid[i] /= counts[i];
                ready.Pixels = px; ready.Grid = grid;
            }
            finally { ctx.UnmapSubresource(blinkStaging[slot]!, 0); }
            blinkRing.Add(ready); while (blinkRing.Count > 5) blinkRing.RemoveAt(0); BlinkCheck();
        }
        ctx.CopySubresourceRegion(back, 0, null, blinkMips, 0); ctx.GenerateMips(blinkSrv); ctx.CopySubresourceRegion(blinkMips, blinkLevel, null, blinkStaging[slot]!, 0);
        blinkMeta[slot] = new BlinkFrame { Frame = Frames, Clock = clock, Views = views, Objects = objectsSequence, Hud = hudSequence, Draws = draws, Particles = particles, Exposure = exposureNow, Alternate = alternateNow }; blinkIndex++;
    }
    private static (float max, int cells, int at) BlinkDiff(BlinkFrame a, BlinkFrame b, float limit)
    { float max = 0; int cells = 0, at = 0; for (int i = 0; i < a.Grid.Length; i++) { float v = Math.Abs(a.Grid[i] - b.Grid[i]); if (v > limit) cells++; if (v > max) { max = v; at = i; } } return (max, cells, at); }
    private void BlinkCheck()
    {
        int n = blinkRing.Count; if (n < 4) return; const float limit = 24f;
        BlinkFrame a = blinkRing[n - 4], b = blinkRing[n - 3], c = blinkRing[n - 2], d = blinkRing[n - 1];
        if (a.Views != d.Views) return;
        // One frame (c) between two that agree (b, d), or two frames (b, c) between two that agree (a, d). A cell counts when the odd
        // frame is far from both sides there and the two sides are near each other.
        int one = 0, two = 0, at1 = 0, at2 = 0; float max1 = 0, max2 = 0;
        for (int i = 0; i < a.Grid.Length; i++)
        {
            float sides1 = Math.Abs(b.Grid[i] - d.Grid[i]), odd1 = Math.Min(Math.Abs(c.Grid[i] - b.Grid[i]), Math.Abs(c.Grid[i] - d.Grid[i]));
            if (odd1 > limit && sides1 < odd1 * 0.25f) { one++; if (odd1 > max1) { max1 = odd1; at1 = i; } }
            float sides2 = Math.Abs(a.Grid[i] - d.Grid[i]), odd2 = Math.Min(Math.Min(Math.Abs(b.Grid[i] - a.Grid[i]), Math.Abs(b.Grid[i] - d.Grid[i])), Math.Min(Math.Abs(c.Grid[i] - a.Grid[i]), Math.Abs(c.Grid[i] - d.Grid[i])));
            if (odd2 > limit && sides2 < odd2 * 0.25f) { two++; if (odd2 > max2) { max2 = odd2; at2 = i; } }
        }
        bool isOne = one > 0; if (!isOne && two == 0) return;
        int cells = isOne ? one : two, at = isOne ? at1 : at2; float max = isOne ? max1 : max2; var odd = isOne ? c : b;
        string? saved = null;
        if (blinkSaved < 400 && cells >= 6 && !string.IsNullOrEmpty(BlinkDir))
        {
            try
            {
                Directory.CreateDirectory(BlinkDir!); blinkSaved++; saved = odd.Frame.ToString();
                var set = new[] { a, b, c, d };
                for (int k = 0; k < 4; k++)
                {
                    using var bitmap = new System.Drawing.Bitmap(blinkSmallW, blinkSmallH, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
                    var bits = bitmap.LockBits(new System.Drawing.Rectangle(0, 0, blinkSmallW, blinkSmallH), System.Drawing.Imaging.ImageLockMode.WriteOnly, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
                    try { for (int y = 0; y < blinkSmallH; y++) Marshal.Copy(set[k].Pixels, y * blinkSmallW * 4, bits.Scan0 + y * bits.Stride, blinkSmallW * 4); } finally { bitmap.UnlockBits(bits); }
                    bitmap.Save(Path.Combine(BlinkDir!, odd.Frame + "-" + k + ".png"), System.Drawing.Imaging.ImageFormat.Png);
                }
            }
            catch (Exception ex) { BlinkError = ex.Message; }
        }
        var entry = new { frame = odd.Frame, clock = odd.Clock, frames = isOne ? 1 : 2, views = odd.Views, cells, max = Math.Round(max, 1), cellX = at % BlinkGridW, cellY = at / BlinkGridW, saved,
            clocks = new[] { a.Clock, b.Clock, c.Clock, d.Clock }, objects = new[] { a.Objects, b.Objects, c.Objects, d.Objects }, hud = new[] { a.Hud, b.Hud, c.Hud, d.Hud }, draws = new[] { a.Draws, b.Draws, c.Draws, d.Draws }, particles = new[] { a.Particles, b.Particles, c.Particles, d.Particles }, exposure = new[] { a.Exposure, b.Exposure, c.Exposure, d.Exposure }, alternate = new[] { a.Alternate, b.Alternate, c.Alternate, d.Alternate } };
        lock (blinkLog) { BlinkCount++; blinkLog.Enqueue(entry); while (blinkLog.Count > 1500) blinkLog.Dequeue(); }
        // The reported frames do not start a second report.
        blinkRing.RemoveRange(0, n - 1);
    }
    private void RecordFrame(Device dev, DeviceContext ctx, SwapChain chain, string note)
    {
        if (recordWanted <= 0 || Frames % recordStride != 0) return;
        recordNotes.Add(note);
        using var back = chain.GetBackBuffer<Texture2D>(0); var d = back.Description;
        if (recordStaging == null || recordStaging.Description.Width != d.Width || recordStaging.Description.Height != d.Height)
        {
            recordStaging?.Dispose();
            recordStaging = new Texture2D(dev, new Texture2DDescription { Width = d.Width, Height = d.Height, MipLevels = 1, ArraySize = 1, Format = d.Format, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Staging, BindFlags = BindFlags.None, CpuAccessFlags = CpuAccessFlags.Read });
        }
        ctx.CopyResource(back, recordStaging);
        int w = d.Width / 2, h = d.Height / 2; var bytes = new byte[w * h * 4];
        var box = ctx.MapSubresource(recordStaging, 0, MapMode.Read, MapFlags.None);
        try
        {
            var row0 = new byte[d.Width * 4]; var row1 = new byte[d.Width * 4];
            for (int y = 0; y < h; y++)
            {
                Marshal.Copy(box.DataPointer + (2 * y) * box.RowPitch, row0, 0, d.Width * 4); Marshal.Copy(box.DataPointer + (2 * y + 1) * box.RowPitch, row1, 0, d.Width * 4);
                for (int x = 0; x < w; x++) { int s0 = x * 8, o = (y * w + x) * 4; for (int c = 0; c < 4; c++) bytes[o + c] = (byte)((row0[s0 + c] + row0[s0 + 4 + c] + row1[s0 + c] + row1[s0 + 4 + c] + 2) >> 2); }
            }
        }
        finally { ctx.UnmapSubresource(recordStaging, 0); }
        recordFrames.Add(bytes); recordW = w; recordH = h;
        if (recordFrames.Count < recordWanted) return;
        var frames = new List<byte[]>(recordFrames); recordFrames.Clear(); recordWanted = 0; RecordState = "saving"; recordStaging.Dispose(); recordStaging = null;
        var dir = recordDir!; int fw = w, fh = h; var notes = new List<string>(recordNotes); recordNotes.Clear();
        Task.Run(() =>
        {
            int saved = 0;
            try { File.WriteAllText(Path.Combine(dir, "frames.json"), "[" + string.Join(",", notes) + "]"); } catch (Exception) { /* notes are optional */ }
            foreach (var frameBytes in frames)
            {
                try
                {
                    using var bitmap = new System.Drawing.Bitmap(fw, fh, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                    var bits = bitmap.LockBits(new System.Drawing.Rectangle(0, 0, fw, fh), System.Drawing.Imaging.ImageLockMode.WriteOnly, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                    try { Marshal.Copy(frameBytes, 0, bits.Scan0, frameBytes.Length); } finally { bitmap.UnlockBits(bits); }
                    bitmap.Save(Path.Combine(dir, "frame-" + saved.ToString("D3") + ".png"), System.Drawing.Imaging.ImageFormat.Png); saved++;
                }
                catch (Exception) { /* a frame that cannot be written is skipped; the count tells */ }
            }
            lock (gate) { RecordSaved = saved; RecordState = "saved"; }
        });
    }
    public object ApplyHud(IntPtr buffer, long capacity, JsonElement root)
    {
        var pending = new List<(int id, byte[] bytes, int w, int h, int version)>();
        object reply; long t0 = System.Diagnostics.Stopwatch.GetTimestamp(); HudStore store; HudFrame frame; UiPhase = "hud.acquire"; bool reset = root.TryGetProperty("reset", out var rs) && rs.ValueKind == JsonValueKind.True;
        bool page = root.TryGetProperty("store", out var sk) && sk.ValueKind == JsonValueKind.String && sk.GetString() == "page";
        bool tileShield = !page && sk.ValueKind == JsonValueKind.String && sk.GetString() == "tileShield";
        lock (gate)
        {
            NoteBridge("hud.lockWait", Ms(t0));
            if (device == null) throw new InvalidOperationException("Native view is not attached");
            if (page) { if (reset) { retiredHud.Add(pageHud); pageHud = new HudStore(); foreach (var f in pageFrames.Values) f.Pinned = false; pageFrames.Clear(); } store = pageHud; }
            else { if (reset) { retiredHud.Add(hud); hud = new HudStore(); foreach (var f in hudFrames.Values) f.Pinned = false; hudFrames.Clear(); if (tileShieldFrame != null) { tileShieldFrame.Pinned = false; tileShieldFrame = null; } } store = hud; }
            frame = store.Acquire();
        }
        {
            UiPhase = "hud.parse";
            if (capacity < 64) throw new IOException("HUD region too small");
            var h = new int[16]; Marshal.Copy(buffer, h, 0, 16);
            if (h[0] != 0x3148564E || h[1] != 1) throw new IOException("Not a HUD packet (version " + h[1] + ")");
            int layerCount = h[4], textureCount = h[5], runCount = h[6], vertexFloats = h[7], texturesOffset = h[8], layersOffset = h[9], runsOffset = h[10], verticesOffset = h[11], totalBytes = h[13], anchorsOffset = h[14], anchorCount = h[15];
            if (totalBytes < 64 || totalBytes > capacity || layerCount < 0 || runCount < 0 || vertexFloats < 0 || textureCount < 0) throw new IOException("HUD packet out of range");
            if (layersOffset < 0 || runsOffset < 0 || verticesOffset < 0 || texturesOffset < 0 || layersOffset + layerCount * 64 > totalBytes || runsOffset + runCount * 32 > totalBytes || verticesOffset + vertexFloats * 4 > totalBytes || texturesOffset + textureCount * 32 > totalBytes) throw new IOException("HUD packet section out of range");
            var uploadedSizes = new List<int[]>(); var pendingIds = new HashSet<int>(); int partialCount;
            for (int i = 0; i < textureCount; i++)
            {
                var t = new int[8]; Marshal.Copy(buffer + texturesOffset + i * 32, t, 0, 8); int id = t[0], version = t[1], w = t[2], hgt = t[3], dataOffset = t[4], dataBytes = t[5], rowStart = t[6], rowCount = t[7];
                if (rowCount <= 0) { rowStart = 0; rowCount = hgt; }
                uploadedSizes.Add(new[] { id, w, hgt, rowStart, rowCount });
                if (id == 0 || w <= 0 || hgt <= 0 || rowStart < 0 || rowStart + rowCount > hgt || dataBytes != rowCount * w * 4 || dataOffset < 0 || dataOffset + dataBytes > totalBytes) continue;
                if (rowCount == hgt) { var bytes = RentHudBytes(dataBytes); Marshal.Copy(buffer + dataOffset, bytes, 0, dataBytes); lock (store.Partial) store.Partial.Remove(id); pending.Add((id, bytes, w, hgt, version)); pendingIds.Add(id); continue; }
                // A row range: kept until every row of this version has arrived, then uploaded like a whole source.
                lock (store.Partial)
                {
                    if (!store.Partial.TryGetValue(id, out var part) || part.Version != version || part.W != w || part.H != hgt) { part = new HudPartial { Version = version, W = w, H = hgt, Bytes = RentHudBytes(w * hgt * 4, true) }; store.Partial[id] = part; }
                    Marshal.Copy(buffer + dataOffset, part.Bytes, rowStart * w * 4, dataBytes); part.Rows += rowCount;
                    if (part.Rows >= hgt) { store.Partial.Remove(id); pending.Add((id, part.Bytes, w, hgt, version)); pendingIds.Add(id); }
                }
            }
            lock (store.Partial) partialCount = store.Partial.Count;
            if (frame.Layers.Length < layerCount * 16) { frame.Layers = new float[layerCount * 16]; frame.LayerInts = new int[layerCount * 16]; }
            if (layerCount > 0) { Marshal.Copy(buffer + layersOffset, frame.Layers, 0, layerCount * 16); Marshal.Copy(buffer + layersOffset, frame.LayerInts, 0, layerCount * 16); }
            frame.LayerCount = layerCount;
            if (frame.Runs.Length < runCount * 8) frame.Runs = new int[runCount * 8]; if (runCount > 0) Marshal.Copy(buffer + runsOffset, frame.Runs, 0, runCount * 8); frame.RunCount = runCount;
            if (frame.Vertices.Length < vertexFloats) frame.Vertices = new float[Math.Max(vertexFloats, frame.Vertices.Length * 2)]; if (vertexFloats > 0) Marshal.Copy(buffer + verticesOffset, frame.Vertices, 0, vertexFloats);
            frame.VertexFloats = vertexFloats;
            if (anchorCount < 0 || anchorsOffset < 0 || anchorCount > 0 && anchorsOffset + anchorCount * 32 > totalBytes) anchorCount = 0;
            if (frame.Anchors.Length < anchorCount * 8) frame.Anchors = new float[anchorCount * 8]; if (anchorCount > 0) Marshal.Copy(buffer + anchorsOffset, frame.Anchors, 0, anchorCount * 8); frame.AnchorCount = anchorCount;
            // Runs whose texture this store lacks (never sent, or evicted): the browser sends them with its next packet. A texture this
            // packet carries (uploaded on the frame thread before its draw) or is assembling is not missing: reporting it made the page
            // forget and resend every new source once more (runs 70-78: every text canvas went over twice).
            var missing = new List<int>(); lock (store.Partial) { for (int i = 0; i < runCount; i++) { int id = frame.Runs[i * 8]; if (!store.Textures.ContainsKey(id) && !pendingIds.Contains(id) && !store.Partial.ContainsKey(id) && !missing.Contains(id)) missing.Add(id); } } store.MissingCount = missing.Count;
            int[] evictedIds; lock (store.Evicted) { evictedIds = store.Evicted.Count > 0 ? store.Evicted.ToArray() : Array.Empty<int>(); store.Evicted.Clear(); }
            reply = new { layers = layerCount, runs = runCount, vertices = vertexFloats / 8, textures = store.Textures.Count + pending.Count, uploaded = textureCount, uploadedSizes = uploadedSizes.ToArray(), partial = partialCount, missing = missing.ToArray(), evicted = evictedIds, reset, packets = store.Packets + 1 };
        }
        // The textures are created on the frame thread (UploadPendingHud, under its own gpuGate): taking gpuGate here waited for the
        // frame thread's Present (the vsync wait) on every packet with a new text canvas (11-22).
        UiPhase = "hud.publish"; var tilePlayer = root.TryGetProperty("player", out var hp) && hp.ValueKind == JsonValueKind.String && !string.IsNullOrEmpty(hp.GetString()) ? hp.GetString() : null;
        lock (gate)
        {
            frame.Sequence = ++packetSequence; store.Packets++; if (pending.Count > 0) lock (store.PendingUploads) { store.PendingUploads.AddRange(pending); for (int pi = 0; pi < pending.Count; pi++) store.PendingUploadSeq.Add(packetSequence); }
            // A tile's HUD (renderer-hud {player}): pinned per player and drawn in that player's cell; the main view's picture is store.Current.
            if (tileShield)
            {
                var ranges = new Dictionary<string, (int, int)>();
                if (root.TryGetProperty("players", out var pl) && pl.ValueKind == JsonValueKind.Array) foreach (var p in pl.EnumerateArray())
                    if (p.TryGetProperty("player", out var pid) && pid.ValueKind == JsonValueKind.String && p.TryGetProperty("start", out var ps) && p.TryGetProperty("count", out var pc)) { int st = ps.GetInt32(), ct = pc.GetInt32(); if (st >= 0 && ct > 0 && st + ct <= frame.LayerCount) ranges[pid.GetString()!] = (st, ct); }
                frame.PlayerLayers = ranges; if (tileShieldFrame != null && tileShieldFrame != frame) tileShieldFrame.Pinned = false; frame.Pinned = true; tileShieldFrame = frame;
            }
            else if (tilePlayer != null) { var tileFrames = page ? pageFrames : hudFrames; if (tileFrames.TryGetValue(tilePlayer, out var oldFrame) && oldFrame != frame) oldFrame.Pinned = false; frame.Pinned = true; tileFrames[tilePlayer] = frame; } else store.Current = frame;
        }
        NoteBridge("hud", Ms(t0)); UiPhase = "hud.done";
        return reply;
    }
    // ---- overlay (multi-view grid labels and frames; renderer-overlay) ----
    private sealed class OverlayItem { public int Texture; public float X, Y, W, H; }
    private sealed class OverlayStore : IDisposable
    {
        public readonly ConcurrentDictionary<int, HudTexture> Textures = new(); public readonly List<(int id, byte[] bytes, int w, int h, int version)> PendingUploads = new(); public readonly List<int> PendingDrops = new();
        public OverlayItem[] Items = Array.Empty<OverlayItem>(); public long Sequence = -1, Packets;
        public void Dispose() { foreach (var t in Textures.Values) t.Dispose(); Textures.Clear(); Items = Array.Empty<OverlayItem>(); }
    }
    private OverlayStore overlay = new(); private Buffer? overlayVertexBuffer; private int overlayVertexCapacity; private long overlayUploaded = -1; public int OverlayItemsDrawn;
    // The page went away (navigation: another film, the library). Its overlay and tile views are that page's: the next page starts with
    // multi-view closed and sends no closing overlay of its own, so the previous film's grid frames, labels and bar stayed drawn over the
    // new film (11-30). Texture ids restart at 1 on the new page, so the old textures go too (drops run before uploads on the draw thread).
    public void ResetPageOverlay()
    {
        lock (gate)
        {
            var store = overlay; store.Items = Array.Empty<OverlayItem>(); store.Sequence = ++packetSequence; pendingOverlayItems = null;
            pendingViews = null; pendingViewsLayout = null; pendingAnchorPoints = null; viewsPending = true;
            lock (store.PendingUploads) { store.PendingUploads.Clear(); store.PendingDrops.AddRange(store.Textures.Keys); }
            // The previous film's HUD and pinned first-person pictures too: a page that opens in an orbit view sends neither, and the
            // host kept drawing the old film's first-person HUD and weapon over it (in-app check 11-30, film switch out of the grid).
            ReleaseTiles(); retiredHud.Add(hud); hud = new HudStore(); retiredHud.Add(pageHud); pageHud = new HudStore();
        }
    }
    // The page's overlay: textures (straight RGBA, base64) kept by id until dropped, items at back-buffer rects. Items whose texture the
    // host lacks are reported back (missing) so the page sends it again (a restarted host).
    public object ApplyOverlay(JsonElement root)
    {
        var items = new List<OverlayItem>(); var pending = new List<(int id, byte[] bytes, int w, int h, int version)>(); var drops = new List<int>(); var pendingIds = new HashSet<int>();
        if (root.TryGetProperty("textures", out var ts) && ts.ValueKind == JsonValueKind.Array)
            foreach (var t in ts.EnumerateArray())
            {
                if (t.ValueKind != JsonValueKind.Object) continue;
                int id = t.TryGetProperty("id", out var ie) && ie.ValueKind == JsonValueKind.Number ? ie.GetInt32() : 0, w = t.TryGetProperty("w", out var we) ? we.GetInt32() : 0, h = t.TryGetProperty("h", out var he) ? he.GetInt32() : 0, version = t.TryGetProperty("version", out var ve) && ve.ValueKind == JsonValueKind.Number ? ve.GetInt32() : 1;
                if (id == 0 || w <= 0 || h <= 0 || w > 4096 || h > 4096 || !t.TryGetProperty("rgba", out var re) || re.ValueKind != JsonValueKind.String) continue;
                byte[] bytes; try { bytes = Convert.FromBase64String(re.GetString() ?? ""); } catch (FormatException) { continue; }
                if (bytes.Length != w * h * 4) continue;
                pending.Add((id, bytes, w, h, version)); pendingIds.Add(id);
            }
        if (root.TryGetProperty("items", out var its) && its.ValueKind == JsonValueKind.Array)
            foreach (var i in its.EnumerateArray())
            {
                if (i.ValueKind != JsonValueKind.Object) continue;
                float F(string n) => i.TryGetProperty(n, out var e) && e.ValueKind == JsonValueKind.Number ? (float)e.GetDouble() : 0;
                var item = new OverlayItem { Texture = (int)F("texture"), X = F("x"), Y = F("y"), W = F("w"), H = F("h") };
                if (item.Texture != 0 && item.W > 0 && item.H > 0) items.Add(item);
            }
        if (root.TryGetProperty("drop", out var dr) && dr.ValueKind == JsonValueKind.Array) foreach (var d in dr.EnumerateArray()) if (d.ValueKind == JsonValueKind.Number) drops.Add(d.GetInt32());
        long? layout = root.TryGetProperty("layout", out var le) && le.ValueKind == JsonValueKind.Number ? (long?)(long)le.GetDouble() : null;
        var missing = new List<int>(); foreach (var item in items) if (!overlay.Textures.ContainsKey(item.Texture) && !pendingIds.Contains(item.Texture) && !missing.Contains(item.Texture)) missing.Add(item.Texture);
        lock (gate)
        {
            var store = overlay; store.Packets++;
            // A layout the views have not reached yet: held until they do (frame intake); else (no layout, or its views already in) now.
            long? latest = viewsPending ? pendingViewsLayout : viewsLayout;
            if (layout.HasValue && latest != layout) { pendingOverlayItems = items.ToArray(); pendingOverlayLayout = layout.Value; OverlayDeferred++; }
            else { store.Items = items.ToArray(); store.Sequence = ++packetSequence; pendingOverlayItems = null; }
            if (pending.Count > 0 || drops.Count > 0) lock (store.PendingUploads) { store.PendingUploads.AddRange(pending); store.PendingDrops.AddRange(drops); }
        }
        return new { items = items.Count, uploaded = pending.Count, dropped = drops.Count, textures = overlay.Textures.Count + pending.Count, missing = missing.ToArray(), packets = overlay.Packets };
    }
    private void UploadPendingOverlay(Device dev, OverlayStore store)
    {
        List<(int id, byte[] bytes, int w, int h, int version)> uploads; List<int> drops;
        lock (store.PendingUploads) { if (store.PendingUploads.Count == 0 && store.PendingDrops.Count == 0) return; uploads = new(store.PendingUploads); drops = new(store.PendingDrops); store.PendingUploads.Clear(); store.PendingDrops.Clear(); }
        foreach (var id in drops) if (store.Textures.TryRemove(id, out var gone)) gone.Dispose();
        foreach (var (id, bytes, w, hgt, version) in uploads)
        {
            if (store.Textures.TryRemove(id, out var old)) old.Dispose();
            var texture = CreateHudTexture(dev, bytes, w, hgt, version); texture.LastUse = hudAge; store.Textures[id] = texture;
        }
    }
    // The overlay items as textured quads over the HUD (the HUD shader's stage-pixel mode over the whole back buffer).
    private int DrawOverlay(DeviceContext ctx, OverlayStore store)
    {
        var items = store.Items; if (items.Length == 0 || hudVertexShader == null || hudTarget == null || hudConstants == null || hudLayout == null) return 0; var dev = device!;
        int floats = items.Length * 6 * 8;
        if (overlayVertexBuffer == null || overlayVertexCapacity < floats)
        {
            overlayVertexBuffer?.Dispose(); overlayVertexCapacity = Math.Max(floats, Math.Max(2048, overlayVertexCapacity * 2));
            overlayVertexBuffer = new Buffer(dev, overlayVertexCapacity * 4, ResourceUsage.Dynamic, BindFlags.VertexBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0); overlayUploaded = -1;
        }
        if (overlayUploaded != store.Sequence)
        {
            var v = new float[floats]; int at = 0;
            void Vertex(float x, float y, float u, float tv) { v[at++] = x; v[at++] = y; v[at++] = u; v[at++] = tv; v[at++] = 0.5f; v[at++] = 0.5f; v[at++] = 1; v[at++] = 0; }
            foreach (var it in items) { Vertex(it.X, it.Y, 0, 0); Vertex(it.X + it.W, it.Y, 1, 0); Vertex(it.X, it.Y + it.H, 0, 1); Vertex(it.X + it.W, it.Y, 1, 0); Vertex(it.X + it.W, it.Y + it.H, 1, 1); Vertex(it.X, it.Y + it.H, 0, 1); }
            var box = ctx.MapSubresource(overlayVertexBuffer, 0, MapMode.WriteDiscard, MapFlags.None);
            try { Marshal.Copy(v, 0, box.DataPointer, floats); } finally { ctx.UnmapSubresource(overlayVertexBuffer, 0); }
            overlayUploaded = store.Sequence;
        }
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, hudTarget); ctx.Rasterizer.SetViewport(0, 0, width, height, 0, 1); ctx.Rasterizer.State = cullNone; ctx.OutputMerger.SetDepthStencilState(null);
        ctx.VertexShader.SetConstantBuffer(0, hudConstants); ctx.PixelShader.SetConstantBuffer(0, hudConstants); ctx.PixelShader.SetSampler(0, linearClamp);
        ctx.InputAssembler.InputLayout = hudLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList; ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(overlayVertexBuffer, 32, 0));
        ctx.VertexShader.Set(hudVertexShader); ctx.PixelShader.Set(hudPixelShader); ctx.OutputMerger.SetBlendState(hudBlend);
        var constants = new HudConstants { Screen = new Vector4(width, height, 1f / width, 1f / height), ModeScale = new Vector4(1, 1, 1, 0) };
        int drawn = 0;
        for (int i = 0; i < items.Length; i++)
        {
            if (!store.Textures.TryGetValue(items[i].Texture, out var texture) || texture.View == null) continue;
            texture.LastUse = hudAge; float w = texture.W, h = texture.H;
            constants.UvRemap = new Vector4(w / (w + 2), h / (h + 2), 1 / (w + 2), 1 / (h + 2)); ctx.UpdateSubresource(ref constants, hudConstants);
            ctx.PixelShader.SetShaderResource(0, texture.View); ctx.Draw(6, i * 6); drawn++;
        }
        ctx.PixelShader.SetShaderResource(0, null); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, target);
        return drawn;
    }
    // Pending HUD textures (ApplyHud) created on the frame thread, before the HUD draw of the same frame.
    // Large canvases (the page's underlay is ~3 MB, sent up to ten times a second) reuse their arrays: each new one sat on the
    // large object heap and brought a full collection closer. Arrays up to HudRawLimit stay with their texture (Raw).
    private const int HudRawLimit = 1 << 20; private static readonly List<byte[]> hudBytes = new();
    private static byte[] RentHudBytes(int size, bool clear = false)
    {
        if (size > HudRawLimit) lock (hudBytes) for (int i = 0; i < hudBytes.Count; i++) if (hudBytes[i].Length == size) { var found = hudBytes[i]; hudBytes.RemoveAt(i); if (clear) Array.Clear(found, 0, size); return found; }
        return new byte[size];
    }
    private static void ReturnHudBytes(byte[] bytes) { lock (hudBytes) { if (hudBytes.Count >= 4) hudBytes.RemoveAt(0); hudBytes.Add(bytes); } }
    private void UploadPendingHud(Device dev, HudStore store)
    {
        // Only the textures of packets the frame thread took at this frame's intake (hudUploadLimit): a packet published during the draw
        // brings its HUD frame AND its texture versions with the next frame. Before, a new canvas version was drawn under the older
        // HUD frame's layout for one frame (12-08).
        List<(int id, byte[] bytes, int w, int h, int version)> uploads; lock (store.PendingUploads) { int take = 0; while (take < store.PendingUploads.Count && (take >= store.PendingUploadSeq.Count || store.PendingUploadSeq[take] <= hudUploadLimit)) take++; if (take == 0) return; uploads = store.PendingUploads.GetRange(0, take); store.PendingUploads.RemoveRange(0, take); store.PendingUploadSeq.RemoveRange(0, Math.Min(take, store.PendingUploadSeq.Count)); }
        long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        foreach (var (id, bytes, w, hgt, version) in uploads)
        {
            if (store.Textures.TryRemove(id, out var old)) old.Dispose();
            var texture = CreateHudTexture(dev, bytes, w, hgt, version); texture.LastUse = hudAge; if (bytes.Length <= HudRawLimit) texture.Raw = bytes; else ReturnHudBytes(bytes); store.Textures[id] = texture;
        }
        NoteBridge("hud.upload", Ms(t0));
    }
    // chud-pass.js ChudCompositor.texture(): straight display-encoded bytes -> decode, x alpha, re-encode into sRGB storage
    // with one transparent texel of padding on every side (border sampling); sampled linearly = premultiplied linear colour.
    private HudTexture CreateHudTexture(Device dev, byte[] rgba, int w, int h, int version)
    {
        // The straight bytes as an R8G8B8A8 source; the premultiply pass (PremultiplyPS, the browser's PREMULTIPLY_FS) writes the padded
        // sRGB texture through a render target view: decode, x alpha, hardware encode, one transparent texel of padding.
        int pw = w + 2, ph = h + 2; var ctx = context!;
        var handle = GCHandle.Alloc(rgba, GCHandleType.Pinned); Texture2D source;
        try { source = new Texture2D(dev, new Texture2DDescription { Width = w, Height = h, MipLevels = 1, ArraySize = 1, Format = Format.R8G8B8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(handle.AddrOfPinnedObject(), w * 4, 0) }); }
        finally { handle.Free(); }
        var texture = new Texture2D(dev, new Texture2DDescription { Width = pw, Height = ph, MipLevels = 1, ArraySize = 1, Format = Format.R8G8B8A8_UNorm_SRgb, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.ShaderResource | BindFlags.RenderTarget });
        using (source) using (var sourceView = new ShaderResourceView(dev, source)) using (var target = new RenderTargetView(dev, texture))
        {
            var constants = new HudConstants { FlashColor = new Vector4(w, h, 0, 0) }; ctx.UpdateSubresource(ref constants, hudConstants);
            ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, target); ctx.Rasterizer.SetViewport(0, 0, pw, ph, 0, 1); ctx.Rasterizer.State = cullNone; ctx.OutputMerger.SetDepthStencilState(null); ctx.OutputMerger.SetBlendState(blendOpaque);
            ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList;
            ctx.VertexShader.Set(hudFlashVertexShader); ctx.VertexShader.SetConstantBuffer(0, hudConstants); ctx.PixelShader.Set(hudPremultiplyShader); ctx.PixelShader.SetConstantBuffer(0, hudConstants); ctx.PixelShader.SetShaderResource(0, sourceView);
            ctx.Draw(3, 0);
            ctx.PixelShader.SetShaderResource(0, null); ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, (RenderTargetView?)null);
        }
        return new HudTexture { Texture = texture, View = new ShaderResourceView(dev, texture), Version = version, W = w, H = h };
    }
    // chud-pass.js CHUD_BLEND_MODES (halo3.dll 180277D38 packed words): the flash layer's blend state.
    private BlendState? HudFlashBlend(Device dev, int mode)
    {
        if (hudFlashBlends.TryGetValue(mode, out var known)) return known;
        var d = new BlendStateDescription(); ref var t = ref d.RenderTarget[0]; t.RenderTargetWriteMask = ColorWriteMaskFlags.All; t.IsBlendEnabled = true; t.BlendOperation = t.AlphaBlendOperation = BlendOperation.Add;
        switch (mode)
        {
            case 1: t.SourceBlend = t.SourceAlphaBlend = BlendOption.One; t.DestinationBlend = t.DestinationAlphaBlend = BlendOption.One; break;
            case 2: t.SourceBlend = BlendOption.DestinationColor; t.DestinationBlend = BlendOption.Zero; t.SourceAlphaBlend = BlendOption.DestinationAlpha; t.DestinationAlphaBlend = BlendOption.Zero; break;
            case 3: t.SourceBlend = t.SourceAlphaBlend = BlendOption.SourceAlpha; t.DestinationBlend = t.DestinationAlphaBlend = BlendOption.InverseSourceAlpha; break;
            case 4: t.SourceBlend = BlendOption.DestinationColor; t.DestinationBlend = BlendOption.SourceColor; t.SourceAlphaBlend = BlendOption.DestinationAlpha; t.DestinationAlphaBlend = BlendOption.SourceAlpha; break;
            case 5: case 7: t.SourceBlend = t.SourceAlphaBlend = BlendOption.One; t.DestinationBlend = t.DestinationAlphaBlend = BlendOption.InverseSourceAlpha; break;
            case 6: t.SourceBlend = t.SourceAlphaBlend = BlendOption.One; t.DestinationBlend = t.DestinationAlphaBlend = BlendOption.One; t.BlendOperation = t.AlphaBlendOperation = BlendOperation.Maximum; break;
            case 10: t.SourceBlend = t.SourceAlphaBlend = BlendOption.InverseSourceAlpha; t.DestinationBlend = t.DestinationAlphaBlend = BlendOption.SourceAlpha; break;
            default: return null;
        }
        var state = new BlendState(dev, d); hudFlashBlends[mode] = state; return state;
    }
    public int TileFlashesDrawn;
    // A view's screen flash: the HUD flash layer's draw (kind 1 in DrawHud) over the view's rect.
    private bool DrawViewFlash(DeviceContext ctx, ViewParams vp)
    {
        if (hudFlashVertexShader == null || hudFlashShader == null || hudTarget == null || hudConstants == null || device == null) return false;
        var blend = HudFlashBlend(device, vp.FlashBlend); if (blend == null) return false;
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, hudTarget); ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1); ctx.Rasterizer.State = cullNone; ctx.OutputMerger.SetDepthStencilState(null);
        var constants = new HudConstants { Screen = new Vector4(vp.W, vp.H, 1f / vp.W, 1f / vp.H), FlashColor = vp.FlashColor }; ctx.UpdateSubresource(ref constants, hudConstants);
        ctx.VertexShader.SetConstantBuffer(0, hudConstants); ctx.PixelShader.SetConstantBuffer(0, hudConstants);
        ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList; ctx.VertexShader.Set(hudFlashVertexShader); ctx.PixelShader.Set(hudFlashShader); ctx.OutputMerger.SetBlendState(blend); ctx.Draw(3, 0);
        return true;
    }
    // chud-pass.js ChudCompositor.draw: layers in order over the composite; chudFrame(width, height) for the chud projection.
    // hudPhase (12-04, engine c_player_view::render 0x1408DA3D0): 1 = "chud_draw_screen_LDR" (0x1408DB120 -> 0x14094F120 ->
    // 0x1409A93E0: the directional damage arrows (a layer flagged ldr, word 11) and blob / apply (layer kind 2)) into the scene LDR target BEFORE postprocess, so bloom,
    // grading and the final composite run over it; 2 = "chud_draw_screen" after postprocess without the kind 2 layers; 0 = every
    // layer after postprocess (SkipMask 4096, the old placement, and the page frames).
    private int hudPhase;
    public int HudLdrLayersDrawn;
    private RenderTargetView? HudPhaseTarget => hudPhase == 1 ? sceneLdrView : hudTarget;
    private int DrawHud(DeviceContext ctx, HudStore store, HudFrame frame, ViewParams vp, int layerStart = 0, int layerCount = -1)
    {
        int width = vp.W, height = vp.H;
        if (frame.LayerCount == 0 || hudVertexShader == null || hudTarget == null || hudConstants == null) return 0; var dev = device!;
        if (frame.VertexFloats > 0 && (frame.VertexBuffer == null || frame.VertexCapacity < frame.VertexFloats))
        {
            frame.VertexBuffer?.Dispose(); frame.VertexCapacity = Math.Max(frame.VertexFloats, Math.Max(8 * 1024, frame.VertexCapacity * 2));
            frame.VertexBuffer = new Buffer(dev, frame.VertexCapacity * 4, ResourceUsage.Dynamic, BindFlags.VertexBuffer, CpuAccessFlags.Write, ResourceOptionFlags.None, 0); frame.Uploaded = -1;
        }
        if (frame.Uploaded != frame.Sequence && frame.VertexFloats > 0 && frame.VertexBuffer != null)
        {
            var box = ctx.MapSubresource(frame.VertexBuffer, 0, MapMode.WriteDiscard, MapFlags.None);
            try { Marshal.Copy(frame.Vertices, 0, box.DataPointer, frame.VertexFloats); } finally { ctx.UnmapSubresource(frame.VertexBuffer, 0); }
            frame.Uploaded = frame.Sequence;
        }
        if (hudPhase == 1 && sceneLdrView == null) return 0;
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, HudPhaseTarget); ctx.Rasterizer.SetViewport(vp.X, vp.Y, width, height, 0, 1); ctx.Rasterizer.State = cullNone; ctx.OutputMerger.SetDepthStencilState(null);
        ctx.VertexShader.SetConstantBuffer(0, hudConstants); ctx.PixelShader.SetConstantBuffer(0, hudConstants); ctx.PixelShader.SetSampler(0, linearClamp);
        float marginX = (float)Math.Floor(width * 0.065f), marginY = (float)Math.Floor(height * 0.065f), halfX = (width - 2 * marginX - 1) / 2f, halfY = (height - 2 * marginY - 1) / 2f;
        const float bx = 0.09382078051567078f, by = 0.07811303436756134f, bz = 0.9925200939178467f, destOffsetZ = -0.95f, depthScale = 0.00014681072207167745f;
        float projectX = (bz + destOffsetZ) / bx, projectY = (bz + destOffsetZ) / by;
        var constants = new HudConstants { Basis0 = new Vector4(-bx, by, bz, 0), Basis1 = new Vector4(bx, by, bz, 0), Basis2 = new Vector4(bx, -by, bz, 0), Basis3 = new Vector4(-bx, -by, bz, 0), Screen = new Vector4(width, height, 1f / width, 1f / height), ScaleOffset = new Vector4(marginX, halfX, marginY, halfY), Project = new Vector4(projectX, projectY, destOffsetZ, depthScale) };
        int drawn = 0; var anchorViewProjection = vp.View * vp.Projection;
        int layerEnd = layerCount < 0 ? frame.LayerCount : Math.Min(frame.LayerCount, layerStart + layerCount);
        for (int l = Math.Max(0, layerStart); l < layerEnd; l++)
        {
            int at = l * 16; int kind = frame.LayerInts[at], mode = frame.LayerInts[at + 1], blendMode = frame.LayerInts[at + 4], runStart = frame.LayerInts[at + 9], runCount = frame.LayerInts[at + 10]; float screenW = frame.Layers[at + 2], screenH = frame.Layers[at + 3];
            // LDR layers: the damage blobs (kind 2) and any layer flagged ldr (word 11: the page's damage-arrows layer, native-view-hud.js).
            bool ldrLayer = kind == 2 || frame.LayerInts[at + 11] == 1;
            if (hudPhase == 1 ? !ldrLayer : hudPhase == 2 && ldrLayer) continue;
            if (kind == 1)
            {
                var blend = HudFlashBlend(dev, blendMode); if (blend == null) continue;
                constants.FlashColor = new Vector4(frame.Layers[at + 5], frame.Layers[at + 6], frame.Layers[at + 7], frame.Layers[at + 8]); ctx.UpdateSubresource(ref constants, hudConstants);
                ctx.InputAssembler.InputLayout = null; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList; ctx.VertexShader.Set(hudFlashVertexShader); ctx.PixelShader.Set(hudFlashShader); ctx.OutputMerger.SetBlendState(blend); ctx.Draw(3, 0); drawn++; continue;
            }
            if (kind == 2) { drawn += DrawDamageBlobs(ctx, dev, store, frame, at, vp, ref constants); continue; }
            if (frame.VertexBuffer == null) continue;
            constants.ModeScale = new Vector4(mode, screenW > 0 ? width / screenW : 1, screenH > 0 ? height / screenH : 1, 0);
            ctx.InputAssembler.InputLayout = hudLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList; ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(frame.VertexBuffer, 32, 0));
            ctx.VertexShader.Set(hudVertexShader); ctx.PixelShader.Set(hudPixelShader); ctx.OutputMerger.SetBlendState(hudBlend);
            for (int r = runStart; r < runStart + runCount && r < frame.RunCount; r++)
            {
                int ra = r * 8; int textureId = frame.Runs[ra], first = frame.Runs[ra + 1], count = frame.Runs[ra + 2]; float w = frame.Runs[ra + 3], h = frame.Runs[ra + 4]; int tintWord = frame.Runs[ra + 5], flags = frame.Runs[ra + 6]; bool tinted = (flags & 1) != 0, linearTint = (flags & 2) != 0, modulate = (flags & 4) != 0;
                if (!store.Textures.TryGetValue(textureId, out var texture) || count <= 0 || first < 0 || first + count > frame.VertexFloats / 8) continue;
                texture.LastUse = hudAge;
                // An anchored screen run (app.js orbit names): moved by this view's projection of its world point minus where the page drew it,
                // so it follows the host's current camera between page packets; a point behind the camera hides the run.
                int anchor = frame.Runs[ra + 7] - 1; constants.Shift = Vector4.Zero;
                if (mode == 1 && anchor >= 0 && anchor < frame.AnchorCount)
                {
                    // A followed anchor (float 5 = key, tile navpoints): its player's head point of the picture being drawn, when sent.
                    int aa = anchor * 8, followKey = (int)frame.Anchors[aa + 5]; var point = new Vector3(frame.Anchors[aa], frame.Anchors[aa + 1], frame.Anchors[aa + 2]);
                    if (followKey > 0 && anchorPoints != null && anchorPoints.TryGetValue(followKey, out var followed)) point = followed;
                    var clip = Vector4.Transform(new Vector4(point, 1), anchorViewProjection);
                    if (!(clip.W > 1e-4f)) continue;
                    float nx = clip.X / clip.W, ny = clip.Y / clip.W, sx = screenW > 0 ? width / screenW : 1, sy = screenH > 0 ? height / screenH : 1;
                    constants.Shift = new Vector4((nx * 0.5f + 0.5f) * width - frame.Anchors[aa + 3] * sx, (0.5f - ny * 0.5f) * height - frame.Anchors[aa + 4] * sy, 0, 0);
                }
                // A tinted run (the browser's source-in copy): the tint's colour, decoded unless sent linear, with the source's alpha; a
                // modulating run (navpoint icons): the texel's colour times the tint (PS, modeScale.w 1 / 2).
                constants.ModeScale.W = tinted ? (modulate ? 2 : 1) : 0;
                float T(int shift) { float c = ((tintWord >> shift) & 255) / 255f; return linearTint ? c : DecodeSrgbChannel(c); }
                constants.Tint = tinted ? new Vector4(T(0), T(8), T(16), ((tintWord >> 24) & 255) / 255f) : Vector4.One;
                constants.UvRemap = new Vector4(w / (w + 2), h / (h + 2), 1 / (w + 2), 1 / (h + 2)); ctx.UpdateSubresource(ref constants, hudConstants);
                ctx.PixelShader.SetShaderResource(0, texture.View); ctx.Draw(count, first); drawn++;
            }
        }
        ctx.PixelShader.SetShaderResource(0, null); ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, target);
        // Sources unused for 600 frames go, as the browser's compositor evicts them; a later packet that names one gets it resent. Atlases
        // (1 MiB and up: the 11.45 MB HUD font, the navpoint font) stay: run 81 lost the kill feed for the three packets its atlas took to come back.
        // The age is counted in DRAWN frames and the eviction runs once a frame after the last HUD draw (EvictHud, 12-08). Before, the
        // age was the loop tick count (idle ticks included) and every DrawHud call evicted: after a pause of 600 idle ticks the first
        // call of the next frame (the LDR phase, which touches no ordinary layer) could evict every HUD and tile HUD source.
        return drawn;
    }
    private long hudAge;
    private void EvictHud(HudStore store)
    {
        List<int>? gone = null; foreach (var kv in store.Textures) if (hudAge - kv.Value.LastUse > 600 && kv.Value.W * kv.Value.H * 4 < (1 << 20)) (gone ??= new()).Add(kv.Key);
        if (gone != null) foreach (var id in gone) { if (store.Textures.TryRemove(id, out var evicted)) { evicted.Dispose(); lock (store.Evicted) store.Evicted.Add(id); } }
    }
    // Directional damage blobs (layer kind 2): the microtexture as a straight, wrapping R8G8B8A8 texture from the HUD upload's raw bytes
    // (the padded premultiplied copy would wrap into its padding), the blob pass into the aux target (round(view / 16)), the apply quad.
    private int DrawDamageBlobs(DeviceContext ctx, Device dev, HudStore store, HudFrame frame, int at, ViewParams vp, ref HudConstants constants)
    {
        int runStart = frame.LayerInts[at + 9]; if (runStart < 0 || runStart >= frame.RunCount || blobPixelShader == null || blobApplyShader == null || blobMesh == null || hudTarget == null) return 0;
        int ra = runStart * 8; int textureId = frame.Runs[ra], first = frame.Runs[ra + 1], count = frame.Runs[ra + 2];
        if (count < 4 || first < 0 || (first + 4) * 8 > frame.VertexFloats) return 0;
        if (!store.Textures.TryGetValue(textureId, out var micro) || micro.Raw == null || micro.W <= 0 || micro.H <= 0) return 0;
        micro.LastUse = hudAge;
        if (!blobMicros.TryGetValue(textureId, out var bm) || bm.source != micro)
        {
            if (bm.texture != null) { bm.view.Dispose(); bm.texture.Dispose(); }
            var handle = GCHandle.Alloc(micro.Raw, GCHandleType.Pinned); Texture2D t;
            try { t = new Texture2D(dev, new Texture2DDescription { Width = micro.W, Height = micro.H, MipLevels = 1, ArraySize = 1, Format = Format.R8G8B8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Immutable, BindFlags = BindFlags.ShaderResource }, new[] { new DataBox(handle.AddrOfPinnedObject(), micro.W * 4, 0) }); }
            finally { handle.Free(); }
            bm = (micro, t, new ShaderResourceView(dev, t)); blobMicros[textureId] = bm;
        }
        int aw = Math.Max(1, (int)Math.Floor(vp.W / 16f + 0.5f)), ah = Math.Max(1, (int)Math.Floor(vp.H / 16f + 0.5f));
        if (blobAux == null || blobAuxW != aw || blobAuxH != ah)
        {
            blobAuxView?.Dispose(); blobAuxTarget?.Dispose(); blobAux?.Dispose();
            blobAux = new Texture2D(dev, new Texture2DDescription { Width = aw, Height = ah, MipLevels = 1, ArraySize = 1, Format = Format.R8G8B8A8_UNorm, SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Default, BindFlags = BindFlags.ShaderResource | BindFlags.RenderTarget });
            blobAuxView = new ShaderResourceView(dev, blobAux); blobAuxTarget = new RenderTargetView(dev, blobAux); blobAuxW = aw; blobAuxH = ah;
        }
        var v = frame.Vertices; int f = first * 8;
        Vector4 V4(int o) => new Vector4(v[f + o], v[f + o + 1], v[f + o + 2], v[f + o + 3]);
        var bc = new BlobConstants { C0 = V4(0), C1 = V4(4), C2 = V4(8), C3 = V4(12), D0 = V4(16), D1 = V4(20), D2 = V4(24), D3 = V4(28), View = new Vector4(vp.X, vp.Y, vp.W, vp.H), Misc = new Vector4(frame.Layers[at + 5], Math.Max(1f, frame.Layers[at + 6]), 0, 0) };
        ctx.UpdateSubresource(ref bc, blobConstants);
        constants.ModeScale = new Vector4(0, 1, 1, 0); constants.UvRemap = new Vector4(1, 1, 0, 0); ctx.UpdateSubresource(ref constants, hudConstants);
        // Blob pass: the cells through the chud projection into the aux target (no blending; cleared for the coverage gaps).
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, blobAuxTarget); ctx.Rasterizer.SetViewport(0, 0, aw, ah, 0, 1); ctx.ClearRenderTargetView(blobAuxTarget, new Color4(0, 0, 0, 0)); ctx.OutputMerger.SetBlendState(blendOpaque);
        ctx.InputAssembler.InputLayout = hudLayout; ctx.InputAssembler.PrimitiveTopology = PrimitiveTopology.TriangleList; ctx.InputAssembler.SetVertexBuffers(0, new VertexBufferBinding(blobMesh, 32, 0));
        ctx.VertexShader.Set(hudVertexShader); ctx.PixelShader.Set(blobPixelShader); ctx.PixelShader.SetConstantBuffer(1, blobConstants); ctx.Draw(blobMeshVertices, 0);
        // Apply pass: the same cells over the composite, aux at the view's pixel, microtexture at local / max(1, scale), x LDR alpha.
        ctx.OutputMerger.SetRenderTargets((DepthStencilView?)null, HudPhaseTarget); ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1); ctx.OutputMerger.SetBlendState(hudBlend);
        ctx.PixelShader.Set(blobApplyShader); ctx.PixelShader.SetShaderResource(0, bm.view); ctx.PixelShader.SetShaderResource(1, blobAuxView); ctx.PixelShader.SetSampler(1, linearWrap); ctx.Draw(blobMeshVertices, 0);
        ctx.PixelShader.SetShaderResource(1, null); ctx.PixelShader.SetShaderResource(0, null);
        return 2;
    }
    // chud-pass.js VS / FS / FLASH_FS in HLSL: the compiled chud vertex shader's basis slerps, depth scale, perspective divide
    // and CHUD rect (mode 0), or stage pixels scaled to the buffer (mode 1); the clip rectangle discards; premultiplied sample x alpha.
    private const string HudSource = @"
cbuffer HudParams : register(b0) { float4 basis0; float4 basis1; float4 basis2; float4 basis3; float4 screen; float4 scaleOffset; float4 project; float4 modeScale; float4 uvRemap; float4 flashColor; float4 tint; float4 shift; }
Texture2D hudTexture : register(t0); SamplerState linearClamp : register(s0);
cbuffer BlobParams : register(b1) { float4 blobColor[4]; float4 blobData[4]; float4 blobView; float4 blobMisc; }
Texture2D blobAux : register(t1); SamplerState linearWrap : register(s1);
struct VSIn { float2 position : POSITION; float2 texcoord : TEXCOORD0; float2 clip : TEXCOORD1; float2 alphaDepth : TEXCOORD2; };
struct VSOut { float4 position : SV_Position; float2 texcoord : TEXCOORD0; float2 clip : TEXCOORD1; float alpha : TEXCOORD2; };
float3 rotateTowards(float3 a, float3 b, float f) {
 float d = dot(a, b); float v = 2.0 * d * d / (dot(a, a) * dot(b, b)) - 1.0; float q = min(1.0, abs(v));
 float angle = sqrt(1.0 - q) * (((-0.018729 * q + 0.074261) * q - 0.212114) * q + 1.570729); if (v < 0.0) angle = 3.14159265358979 - angle; angle *= 0.5 * f;
 float3 axis = normalize(cross(a, b)); float c = cos(angle), s = sin(angle);
 return a * c + cross(axis, a) * s + axis * dot(axis, a) * (1.0 - c);
}
VSOut VS(VSIn i) {
 VSOut o; float2 p;
 if (modeScale.x > 0.5) p = i.position * modeScale.yz + shift.xy;
 else {
  float3 top = rotateTowards(basis0.xyz, basis1.xyz, i.position.x / 1280.0), bottom = rotateTowards(basis3.xyz, basis2.xyz, i.position.x / 1280.0);
  float3 dir = normalize(rotateTowards(bottom, top, i.position.y / 720.0));
  dir *= 1.0 + i.alphaDepth.y * project.w;
  float invz = 1.0 / max(dir.z + project.z, 0.00001);
  p = float2(scaleOffset.y * (dir.x * project.x * invz) + scaleOffset.y + scaleOffset.x, scaleOffset.w * (dir.y * project.y * invz) + scaleOffset.w + scaleOffset.z);
 }
 o.position = float4((p.x - screen.x * 0.5) * screen.z * 2.0, (screen.y * 0.5 - p.y) * screen.w * 2.0, 0.0, 1.0);
 o.texcoord = i.texcoord * uvRemap.xy + uvRemap.zw; o.clip = i.clip; o.alpha = i.alphaDepth.x; return o;
}
// A tinted run (modeScale.w 1): the browser's source-in copy = the tint colour with the source's alpha; a modulating run
// (modeScale.w 2, chud_navpoint icons): the texel's colour times the tint. tint.rgb arrives linear.
float4 PS(VSOut i) : SV_Target {
 if (i.clip.x < 0.0 || i.clip.x > 1.0 || i.clip.y < 0.0 || i.clip.y > 1.0) discard;
 float4 s = hudTexture.Sample(linearClamp, i.texcoord);
 if (modeScale.w > 1.5) s = float4(s.rgb * tint.rgb, s.a) * tint.a;
 else if (modeScale.w > 0.5) s = float4(tint.rgb * s.a, s.a) * tint.a;
 return s * i.alpha;
}
// slice/directional-damage-blobs.js blob / apply programs (compiled chud_directional_damage PS, then the apply quad, shader 23).
float4 BlobPS(VSOut i) : SV_Target {
 float4 r = float4(0, 0, 0, 0);
 for (int k = 0; k < 4; k++) { if (blobData[k].z > 0.0) { float tc = max(0.0, 1.0 - distance(i.texcoord, blobData[k].xy) / blobData[k].z); float b = cos(tc * 3.141592) * -0.5 + 0.5; float a = b * blobColor[k].w + (1.0 - b) * blobData[k].w; r += float4(blobColor[k].rgb * a, a); } }
 float m = min(r.a, 0.3); return r * m / max(r.a, 0.0001);
}
float4 BlobApplyPS(VSOut i) : SV_Target {
 float4 f = blobAux.Sample(linearClamp, (i.position.xy - blobView.xy) / blobView.zw);
 float4 m = hudTexture.Sample(linearWrap, i.texcoord / blobMisc.y);
 return float4(f.rgb * m.rgb, m.a * f.a * blobMisc.x);
}
VSOut FlashVS(uint id : SV_VertexID) { VSOut o; float2 p = float2((id << 1) & 2, id & 2); o.position = float4(p * 2.0 - 1.0, 0.0, 1.0); o.texcoord = p; o.clip = float2(0.5, 0.5); o.alpha = 1.0; return o; }
float4 FlashPS(VSOut i) : SV_Target { return flashColor; }
// chud-pass.js PREMULTIPLY_FS: straight display-encoded RGBA -> premultiplied linear in sRGB storage, one transparent texel of padding (flashColor.xy = source size).
float3 decodeSrgb(float3 c) { float3 lo = c / 12.92, hi = pow((c + 0.055) / 1.055, 2.4); return float3(c.x <= 0.04045 ? lo.x : hi.x, c.y <= 0.04045 ? lo.y : hi.y, c.z <= 0.04045 ? lo.z : hi.z); }
float4 PremultiplyPS(VSOut i) : SV_Target { int2 p = int2(i.position.xy) - 1; if (p.x < 0 || p.y < 0 || p.x >= (int)flashColor.x || p.y >= (int)flashColor.y) return float4(0, 0, 0, 0); float4 t = hudTexture.Load(int3(p, 0)); return float4(decodeSrgb(t.rgb) * t.a, t.a); }
";

    // ---- frame loop ---------------------------------------------------------------------------------------------
    private void Loop()
    {
        while (running)
        {
            HostStalls.FrameAt = System.Diagnostics.Stopwatch.GetTimestamp();
            try { Frame(); }
            catch (Exception e) { lock (gate) { FrameError = e.ToString(); FrameErrors++; } Interlocked.Exchange(ref dirty, 1); Thread.Sleep(250); }
        }
    }
    // Set by the host while the view is hidden after a navigation and the new page has not presented yet (App.cs
    // NativeViewState): the old page's scene and camera are not drawn for nobody.
    public volatile bool Suspended;
    private void Frame()
    {
        if (Suspended)
        {
            FramePhase = "suspended"; wasSuspended = true;
            // No intake runs while the view is paused: a map dropped meanwhile gives its memory back here.
            bool retired; lock (gate) retired = retiredScenes.Count > 0 || retiredStores.Count > 0;
            if (retired) lock (gpuGate) lock (gate) { drawnScene = null; DisposeRetired(); }
            Thread.Sleep(16); return;
        }
        // The last intake met an open present message: wait outside the locks (its end invalidates, which sets the wake event).
        if (heldForPresent) { heldForPresent = false; wake.WaitOne(1); }
        var started = System.Diagnostics.Stopwatch.GetTimestamp(); SwapChain presenting = null!;
        // Draw on change (see Invalidate): changed = an input was written since the last intake.
        bool changed = Interlocked.Exchange(ref dirty, 0) != 0 || wasSuspended || !SkipIdentical; wasSuspended = false; bool skip = false, hidden = false, mixed = false, held = false;
        // A hold that ran out: the held state is drawn for the screen.
        { long hu = Interlocked.Read(ref holdUntil); if (hu != 0 && started >= hu) changed = true; }
        long softNow = Interlocked.Read(ref softVersion);
        if (softNow != softDrawnVersion) { long since = Interlocked.Read(ref softSince); if (since == 0) Interlocked.CompareExchange(ref softSince, started, 0); else if ((started - since) * 1000.0 / System.Diagnostics.Stopwatch.Frequency >= SoftDrawMs) changed = true; }
        lock (gpuGate)
        {
        Scene? s; ObjectStore store; ObjectFrame frame; HudStore hudStore; HudFrame hudFrame; HudStore pageStore; HudFrame pageFrame; DeviceContext ctx; FramePhase = "intake.wait";
        // The shown state a hidden (provisional) draw returns to.
        Matrix shownView = Matrix.Identity, shownProjection = Matrix.Identity; Vector3 shownEye = default; double shownClock = 0; float shownExposure = 1; List<ViewParams>? shownViews = null; long? shownViewsLayout = null; Dictionary<int, Vector3>? shownAnchorPoints = null; PostParameters shownPost = post;
        // The state lock covers the intake only (resize, meter results, the pending camera / post, the frames to draw, retired
        // resources); the draw runs outside it so the UI thread's presentation messages never wait for a draw (11-22: holding the
        // lock through the draw cost every message ~8 ms).
        lock (gate)
        {
            FramePhase = "intake";
            if (device == null || swapChain == null || context == null) { Interlocked.Exchange(ref dirty, 1); Thread.Sleep(16); return; }
            // A present message is being applied (BeginPresent): nothing is taken until it is whole; the change flag is kept.
            if (presentOpenedAt != 0 && (started - presentOpenedAt) * 1000.0 / System.Diagnostics.Stopwatch.Frequency < PresentHoldMs) { if (changed) Interlocked.Exchange(ref dirty, 1); PresentHolds++; heldForPresent = true; FramePhase = "present.hold"; return; }
            if (resizePending) { resizePending = false;
                // The views in hand were laid out for the old size (pixel rects from the page). Until the page sends views for the new size,
                // scale them with the window: before, one or more frames drew the old rects in the new window (tiles cut or offset, 12-08).
                if (views != null && width > 1 && height > 1 && (pendingWidth != width || pendingHeight != height)) { float rx = pendingWidth / (float)width, ry = pendingHeight / (float)height; foreach (var rv in views) { int x1 = (int)Math.Round((rv.X + rv.W) * rx), y1 = (int)Math.Round((rv.Y + rv.H) * ry); rv.X = (int)Math.Round(rv.X * rx); rv.Y = (int)Math.Round(rv.Y * ry); rv.W = Math.Max(1, x1 - rv.X); rv.H = Math.Max(1, y1 - rv.Y); } }
                width = pendingWidth; height = pendingHeight; ReleaseTargets(); swapChain.ResizeBuffers(2, width, height, Format.B8G8R8A8_UNorm, SwapChainFlags.None); CreateTargets(); }
            ctx = context;
            var cells = cellsPending; cellsPending = null;
            CollectMeter(); if (cells != null) { meterBatch.AddRange(cellMeters); cellMeters.Clear(); CellDraws++; } else while (meterRequests.Count > 0) meterBatch.Add(meterRequests.Dequeue());
            held = holdUntil != 0 && started < holdUntil; if (!held) holdUntil = 0;
            if (cells != null) { hidden = true; steadyDraw = true; mixed = false; }
            else { hidden = provisionalPending; provisionalPending = false; provisionalTaken.Set(); steadyDraw = hidden && steadyPending; steadyPending = false; mixed = normalSinceIntake; normalSinceIntake = false; }
            if (mixed && sceneClaimed) pagePictureTaken = true; shownView = view; shownProjection = projection; shownEye = eye; shownClock = clock; shownExposure = exposure; shownViews = views; shownViewsLayout = viewsLayout; shownAnchorPoints = anchorPoints; shownPost = post;
            if (cells != null) { views = cells; viewsLayout = null; anchorPoints = null; view = cells[0].View; projection = cells[0].Projection; eye = cells[0].Eye; clock = cellsClock; }
            if (cells == null && cameraPending) { cameraPending = false; view = pendingView; projection = pendingProjection; eye = pendingEye; clock = pendingClock; exposure = pendingExposure; }
            if (cells == null && viewsPending) { viewsPending = false; views = pendingViews; viewsLayout = pendingViewsLayout; anchorPoints = pendingAnchorPoints;if (pendingOverlayItems != null && viewsLayout == pendingOverlayLayout) { overlay.Items = pendingOverlayItems; overlay.Sequence = ++packetSequence; pendingOverlayItems = null; } }
            if (cells == null && postPending != null) { post = postPending; postPending = null; if (post.MapHidden != null) mapHidden = post.MapHidden; }
            if (scenarioProbesPending != null) { scenarioProbes = scenarioProbesPending; scenarioProbesPending = null; scenarioProbesScene = null; }
            // Machines: a registration with another key replaces the set (the old one's posed ranges go back to the baked values in
            // UpdateMachines); poses apply only to the set they were made for (a wrong-length pose is ignored, the page resends).
            if (machinesPending != null) { if (machines == null || machines.Key != machinesPending.Key) { machinesRestore ??= machines; machines = machinesPending.Ranges.Length > 0 ? machinesPending : null; } machinesPending = null; }
            if (machinePosesPending != null)
            {
                if (machines != null && machines.Key == machinePosesKey) foreach (var kv in machinePosesPending) if (kv.Key >= 0 && kv.Key < machines.Ranges.Length) { var mr = machines.Ranges[kv.Key]; if (kv.Value == null || kv.Value.Length == mr.NodeCount * 16) mr.Wanted = kv.Value; }
                machinePosesPending = null;
            }
            DisposeRetired();
            s = drawnScene = sceneClaimed ? scene : null; if (s != null && !ReferenceEquals(scenarioProbesScene, s)) ApplyScenarioProbes(s); store = objects; ApplyGeometryUpdates(store); frame = store.Current; hudStore = hud; hudFrame = hudStore.Current; hudUploadLimit = packetSequence; pageStore = pageHud; pageFrame = pageStore.Current;
            if (drawingFrame != null) drawingFrame.InUse = false; drawingFrame = frame; frame.InUse = true;
            foreach (var f in drawingFp) f.InUse = false; drawingFp.Clear(); fpDraw.Clear(); foreach (var kv in fpFrames) { kv.Value.InUse = true; drawingFp.Add(kv.Value); fpDraw[kv.Key] = kv.Value; } fpDrawStore = fpStores.TryGetValue("fp", out var fpStoreNow) ? fpStoreNow : null; fpDrawCurrent = fpDrawStore?.Current; if (fpDrawCurrent != null && !fpDrawCurrent.InUse) { fpDrawCurrent.InUse = true; drawingFp.Add(fpDrawCurrent); }
            if (drawingHud != null) drawingHud.InUse = false; drawingHud = hudFrame; hudFrame.InUse = true;
            if (drawingPageHud != null) drawingPageHud.InUse = false; drawingPageHud = pageFrame; pageFrame.InUse = true;
            foreach (var f in drawingTileHud) f.InUse = false; drawingTileHud.Clear(); tileHudDraw.Clear(); foreach (var kv in hudFrames) { kv.Value.InUse = true; drawingTileHud.Add(kv.Value); tileHudDraw[kv.Key] = kv.Value; }
            foreach (var f in drawingPageTile) f.InUse = false; drawingPageTile.Clear(); pageTileDraw.Clear(); foreach (var kv in pageFrames) { kv.Value.InUse = true; drawingPageTile.Add(kv.Value); pageTileDraw[kv.Key] = kv.Value; }
            if (tileShieldDrawing != null) tileShieldDrawing.InUse = false; tileShieldDrawing = tileShieldFrame; if (tileShieldDrawing != null) tileShieldDrawing.InUse = true;
            // A meter request measures the drawn frame's reductions and a recording takes every frame: both draw.
            skip = !changed && meterBatch.Count == 0 && recordWanted == 0 && forceDraws <= 0; if (forceDraws > 0) forceDraws--;
            if (skip) hidden = false; else if (held) HeldDraws++;
        }
        // Nothing changed: no draw and no present; the occlusion and visibility queries of earlier frames are still collected.
        if (skip) { FramePhase = "idle.service"; if (flareBatches.Count > 0) CollectLensFlareQueries(ctx); PollFpVis(ctx); }
        else
        {
            // This draw carries every side-stream change up to the intake.
            softDrawnVersion = softNow; Interlocked.Exchange(ref softSince, 0);
            FramePhase = "draw.map";
            if (s != null) try { UpdateMachines(ctx, s); } catch (Exception ex) { MachineError = ex.Message; }
            // The tick's simple light list for every view's map and object draws (an unset list clears to none).
            if (simpleLightConstants != null) { if (frame.SimpleLightsSet && !steadyDraw) ctx.UpdateSubresource(frame.SimpleLights, simpleLightConstants); else ctx.UpdateSubresource(new float[164], simpleLightConstants); SimpleLightsPerFrame = frame.SimpleLightsSet ? BitConverter.ToInt32(BitConverter.GetBytes(frame.SimpleLights[0]), 0) : 0; }
            ctx.OutputMerger.SetRenderTargets(depthView, sceneLdrView, sceneHdrView, normalView);
            ctx.Rasterizer.SetViewport(0, 0, width, height, 0, 1);
            ctx.ClearRenderTargetView(sceneLdrView, new Color4(0, 0, 0, 1)); ctx.ClearRenderTargetView(sceneHdrView, new Color4(0, 0, 0, 1)); if (normalView != null) ctx.ClearRenderTargetView(normalView, new Color4(128 / 255f, 128 / 255f, 1, 0));
            // Every view of the presentation (multi-view: the main cell and the tiles; else one full-window view with the frame's
            // camera) is drawn into the scene targets through its own viewport, the draw's camera fields set per view (the map pass
            // and DrawObjects read view / projection / eye / exposure); the depth buffer is cleared per view.
            if (s != null && cameraSet) UpdateMapAnimations(s, clock / 60.0);
            var viewList = views; var mainViewParams = new ViewParams { X = 0, Y = 0, W = width, H = height, View = view, Projection = projection, Eye = eye, Exposure = exposure, Main = true };
            if (viewList == null || viewList.Count == 0) viewList = new List<ViewParams> { mainViewParams };
            var savedView = view; var savedProjection = projection; var savedEye = eye; var savedExposure = exposure; meterRect = new Vector4(0, 0, 1, 1); ViewParams? hudView = null;
            PollFpVis(ctx);
            var draws = 0; var objectDraws = 0; var fpDraws = 0; RangeSkips = 0; int particleSystems = 0, particleRows = 0, shadowJobs = 0, shadowCasters = 0, effectMeshes = 0, effectVerticesDrawn = 0;
            foreach (var vp in viewList)
            {
            if (vp.W < 1 || vp.H < 1 || vp.X >= width || vp.Y >= height) continue;
            if (vp.Main) { hudView = vp; meterRect = new Vector4((float)vp.X / width, (float)vp.Y / height, (float)vp.W / width, (float)vp.H / height); }
            view = vp.View; projection = vp.Projection; eye = vp.Eye; exposure = float.IsNaN(vp.Exposure) ? savedExposure : vp.Exposure;
            // This view's own dynamic lights (12-08): selected from the frame's candidates with this view's eye, field of view and
            // first-person track. Before, every tile drew the main camera's selection.
            if (simpleLightConstants != null && !steadyDraw && frame.SimpleLightsSet && frame.LightCandidateCount >= 0) { PackViewLights(frame, vp); ctx.UpdateSubresource(viewLights, simpleLightConstants); }
            ctx.Rasterizer.SetViewport(vp.X, vp.Y, vp.W, vp.H, 0, 1);
            ctx.ClearDepthStencilView(depthView, DepthStencilClearFlags.Depth | DepthStencilClearFlags.Stencil, 1, 0);
            if (s != null && cameraSet) draws += DrawMap(ctx, s, vp, false);
            ctx.OutputMerger.SetBlendState(blendOpaque); ctx.OutputMerger.SetDepthStencilState(depthState);
            // Projected shadows: the structure depth (the map alone) before the objects write theirs; the passes after the view's objects.
            if (frame.ShadowJobs.Count > 0 && structureDepth != null) ctx.CopyResource(depth, structureDepth);
            // The engine's frame phases (H3EK halo3_tag_test c_player_view::render 0x1408DA3D0; the list and the 12-04 port are in
            // desktop/diagnostics/engine-subsystem-audit-2026-11-24.md row 0), one order for every view, with or without motion blur:
            //   world opaque ("albedo" / "static_lighting") -> decals ("render_effects" inside "static_lighting" 0x1408DC4D0)
            //   -> projected shadows ("lightmap_shadows", halo3.dll 284638) -> first-person opaque ("first_person" (view, false),
            //   0x1408DACC7) -> transparents ("transparents" 0x1408DD320: structure, object rows, beams, particles, patchy fog)
            //   -> distortion_apply (0x1408D8EC0) -> first-person transparents ("first_person" (view, true), 0x1408DB051) -> lens flares.
            // Until 12-04 only the motion-blur path drew the first-person opaque rows there; without blur they followed the world's
            // transparents and the distortion, and the decals followed the world's transparent rows.
            if (vp.Main) MotionBlurApplied = 0; bool blurPhases = vp.Main && cameraSet && MotionBlurReady(vp);
            FramePhase = "draw.objects";
            // The weapon viewfinder image of this view (ScopePass) once its opaque world is in the depth buffer, before any first-person row.
            scopeImage = null; bool mainScope = vp.Main && cameraSet && HasScopeMaterial(frame);
            if (cameraSet)
            {
                objectDraws += DrawObjects(ctx, store, frame, s, s == null, vp, 1);
                // The presence heatmap on the lit ground, under the decals and shadows; players are drawn already and keep their own pixels.
                if (vp.Main) { FramePhase = "draw.heat"; try { DrawHeat(ctx, vp); } catch (Exception ex) { HeatError = ex.Message; heatShown = null; } }
                if (vp.Main) { FramePhase = "draw.influence"; try { DrawInfluence(ctx, vp); } catch (Exception ex) { InfluenceError = ex.Message; lock (gate) influencePending = null; } }
                FramePhase = "draw.decals"; if (frame.Effects.Count > 0 && (SkipMask & 8) == 0) DrawEffects(ctx, store, frame, s, vp, true, ref effectMeshes, ref effectVerticesDrawn);
                // Projected shadow receivers run after the world's opaque rows and before any transparent or first-person row, in every
                // view (main, blur phases, tiles): until 11-28 they followed the view's transparent rows, so a shadow could darken glass.
                FramePhase = "draw.shadows"; if (frame.ShadowJobs.Count > 0 && (SkipMask & 4) == 0) DrawShadows(ctx, store, frame, vp, ref shadowJobs, ref shadowCasters);
                FramePhase = "draw.objects";
                if (vp.Main)
                {
                    if (mainScope) { FramePhase = "draw.scope"; ScopePass(ctx, vp); }
                    // motion_blur_static (world-opaque alpha 0) before the first-person opaque rows keep theirs (motion_blur_inhibit).
                    if (blurPhases) MotionBlurStaticAlpha(ctx, vp);
                    FramePhase = "draw.objects.fp"; objectDraws += DrawObjects(ctx, store, frame, s, s == null, vp, 2);
                }
                // Transparents (12-04 step 2): the structure's blended parts, the world's transparent rows, the beams / contrails and the
                // world particle systems as one list sorted far to near (DrawTransparents; until now four blocks in that order). A tile
                // draws no first-person row here (DrawObjects skips camera > 0 outside the main view), so rows 4 covers its old 14.
                // SkipMask 2048 (A/B check only): the old four blocks.
                FramePhase = "draw.transparents";
                if ((SkipMask & 2048) == 0) DrawTransparents(ctx, store, frame, s, vp, ref draws, ref objectDraws, ref effectMeshes, ref effectVerticesDrawn, ref particleSystems, ref particleRows);
                else
                {
                    if (s != null) draws += DrawMap(ctx, s, vp, true);
                    objectDraws += DrawObjects(ctx, store, frame, s, s == null, vp, 4);
                    if (frame.Effects.Count > 0 && (SkipMask & 8) == 0) DrawEffects(ctx, store, frame, s, vp, false, ref effectMeshes, ref effectVerticesDrawn);
                    if (frame.ParticleCount > 0 && (SkipMask & 16) == 0) DrawParticles(ctx, store, frame, s, vp, ref particleSystems, ref particleRows, 0);
                }
            }
            // Patchy fog (world transparent layer 2) between the world's transparents and the first-person ones (first-person-foreground-pass.js afterWorld).
            FramePhase = "draw.patchyFog"; if (cameraSet && (SkipMask & 32) == 0 && (vp.Main || vp.PatchyFog != null)) DrawPatchyFog(ctx, s, vp);
            // Distortion (the bubble shield shell): its offsets after the world transparents, applied by the blur or by Displace.
            FramePhase = "draw.distortion"; distortionDrawn = false; bool distorted = cameraSet && frame.ParticleCount > 0 && (SkipMask & 64) == 0 && DrawDistortion(ctx, store, frame, vp);
            if (distorted && !blurPhases) ApplyDistortion(ctx, vp);
            if (vp.Main && cameraSet)
            {
                if (blurPhases) { FramePhase = "draw.motionBlur"; ApplyMotionBlur(ctx, vp); }
                FramePhase = "draw.objects.fp"; objectDraws += DrawObjects(ctx, store, frame, s, s == null, vp, 8);
            }
            FramePhase = "draw.particles.fp"; if (vp.Main && cameraSet && frame.ParticleCount > 0 && (SkipMask & 16) == 0) DrawParticles(ctx, store, frame, s, vp, ref particleSystems, ref particleRows, 1);
            // Lens flares and their occlusion tests (1408DA3D0 order: after the first-person transparents, before chud and postprocess): main view.
            FramePhase = "draw.lensFlares"; if (cameraSet && (SkipMask & 128) == 0 && (vp.Main || vp.FlareDraws != null)) DrawLensFlares(ctx, s, vp);
            // The tile's first-person rigs: its pinned picture (the rotation, renderer-fp {player}) or the shared per-tick picture filtered by track.
            ObjectFrame? fpFrame = null; if (!vp.Main && vp.Player != null && fpDrawStore != null) { if (!fpDraw.TryGetValue(vp.Player, out fpFrame)) fpFrame = vp.Track >= 0 ? fpDrawCurrent : null; }
            if (fpFrame != null && cameraSet && fpFrame.DrawCount > 0 && HasScopeMaterial(fpFrame)) { FramePhase = "draw.scope"; ScopePass(ctx, vp); }
            if (fpFrame != null && cameraSet && fpFrame.DrawCount > 0)
            {
                var fpVp = new ViewParams { X = vp.X, Y = vp.Y, W = vp.W, H = vp.H, View = vp.View, Projection = vp.Projection, Eye = vp.Eye, Exposure = vp.Exposure, Alternate = vp.Alternate, Main = false, FirstPerson = true, Player = vp.Player, Track = fpDraw.ContainsKey(vp.Player!) ? -1 : vp.Track };
                var dev = device!; Query? probeQuery = null, drawnQuery = null;
                if (FpDiagnostics && colorMaskNone != null && flareNoDepth != null)
                {
                    probeQuery = FpVisQuery(dev); drawnQuery = FpVisQuery(dev);
                    fpProbeNoDepth = true; ctx.Begin(probeQuery); try { DrawObjects(ctx, fpDrawStore!, fpFrame, s, false, fpVp); } finally { ctx.End(probeQuery); fpProbeNoDepth = false; }
                    ctx.Begin(drawnQuery);
                }
                int fpDrawn = DrawObjects(ctx, fpDrawStore!, fpFrame, s, false, fpVp);
                if (drawnQuery != null)
                {
                    ctx.End(drawnQuery);
                    var e = new FpVisPending { Probe = probeQuery!, Drawn = drawnQuery, Frame = Frames, Clock = clock, Player = vp.Player!, Track = vp.Track, Rows = fpDrawn, Camera = fpDrawDiag.Camera, Sequence = fpFrame.Sequence, WorldSequence = frame.Sequence, W = vp.W, H = vp.H };
                    var (tn, tf) = NearFar(vp.Projection); e.TileNear = tn; e.TileFar = tf; e.EyeDelta = float.NaN; e.FpNear = e.FpFar = float.NaN;
                    int ci = fpDrawDiag.Camera;
                    if (ci > 0 && ci < fpFrame.CameraCount)
                    {
                        var c = fpFrame.Cameras[ci]; var vf = new float[16]; var pf = new float[16]; Array.Copy(c, 0, vf, 0, 16); Array.Copy(c, 16, pf, 0, 16);
                        var fv = new Matrix(vf); var (fn, ff) = NearFar(new Matrix(pf)); e.FpNear = fn; e.FpFar = ff;
                        e.EyeDelta = Vector3.Distance(Matrix.Invert(fv).TranslationVector, Matrix.Invert(vp.View).TranslationVector);
                    }
                    fpVisPending.Add(e);
                }
                objectDraws += fpDrawn; fpDraws += fpDrawn; NoteTileFp(vp, fpFrame, fpDraw.ContainsKey(vp.Player!), fpDrawn, true);
            }
            else if (!vp.Main && vp.Player != null) NoteTileFp(vp, fpFrame, false, 0, false);
            }
            view = savedView; projection = savedProjection; eye = savedEye; exposure = savedExposure;
            DrawsPerFrame = draws; ObjectDrawsPerFrame = objectDraws; FpDrawsPerFrame = fpDraws; ViewsDrawn = viewList.Count; ParticleSystemsDrawn = particleSystems; ParticleRowsDrawn = particleRows; EffectMeshesDrawn = effectMeshes; EffectVerticesDrawn = effectVerticesDrawn; ShieldDrawsDrawn = ShieldDrawsPerFrame; ShieldDrawsPerFrame = 0; ScopePassesDrawn = ScopePasses; ScopePasses = 0; scopeImage = null; ShadowJobsDrawn = shadowJobs; ShadowCasterDraws = shadowCasters;
            ctx.Rasterizer.SetViewport(0, 0, width, height, 0, 1);
            // chud_draw_screen_LDR (after the lens flares, before weather_occlusion / postprocess): the main view's and each tile's
            // directional damage layer into the scene LDR target.
            FramePhase = "draw.hud.ldr"; UploadPendingHud(device, hudStore); bool ldrHud = (SkipMask & 4096) == 0; HudLdrLayersDrawn = 0;
            if (ldrHud)
            {
                hudPhase = 1;
                try
                {
                    int ldrLayers = DrawHud(ctx, hudStore, hudFrame, hudView ?? mainViewParams);
                    foreach (var tv in viewList) if (!tv.Main && tv.Player != null && tv.W >= 1 && tv.H >= 1 && tileHudDraw.TryGetValue(tv.Player, out var lth) && lth.LayerCount > 0) ldrLayers += DrawHud(ctx, hudStore, lth, tv);
                    HudLdrLayersDrawn = ldrLayers;
                }
                finally { hudPhase = 0; }
                ctx.Rasterizer.SetViewport(0, 0, width, height, 0, 1);
            }
            FramePhase = "draw.post"; PostChain();
            FramePhase = "draw.hud"; UploadPendingHud(device, hudStore);
            hudPhase = ldrHud ? 2 : 0;
            HudLayersDrawn = DrawHud(ctx, hudStore, hudFrame, hudView ?? mainViewParams);
            hudPhase = 0;
            // The page's overlay layers (kill feed, medals) over the HUD of the main view.
            UploadPendingHud(device, pageStore); PageHudLayersDrawn = pageFrame.LayerCount > 0 ? DrawHud(ctx, pageStore, pageFrame, hudView ?? mainViewParams) : 0;
            { int tileHud = 0; foreach (var tv in viewList) if (!tv.Main && tv.Player != null && tv.W >= 1 && tv.H >= 1 && tileHudDraw.TryGetValue(tv.Player, out var th) && th.LayerCount > 0) { hudPhase = ldrHud ? 2 : 0; tileHud += DrawHud(ctx, hudStore, th, tv); hudPhase = 0; } TileHudLayersDrawn = tileHud; }
            { int shieldLayers = 0; var sf = tileShieldDrawing; if (sf?.PlayerLayers != null && sf.LayerCount > 0) foreach (var tv in viewList) if (!tv.Main && tv.Player != null && tv.W >= 1 && tv.H >= 1 && sf.PlayerLayers.TryGetValue(tv.Player, out var range)) shieldLayers += DrawHud(ctx, hudStore, sf, tv, range.Start, range.Count); TileShieldLayersDrawn = shieldLayers; }
            // Each tile player's screen flash (per presentation, not on the HUD rotation) over that cell's CHUD, as the main view's flash layer follows its CHUD.
            { int flashes = 0; foreach (var tv in viewList) if (!tv.Main && tv.FlashBlend > 0 && tv.W >= 1 && tv.H >= 1 && DrawViewFlash(ctx, tv)) flashes++; TileFlashesDrawn = flashes; }
            // Each tile player's page layers (kill feed, medals) over that cell's HUD.
            { int pageTile = 0; foreach (var tv in viewList) if (!tv.Main && tv.Player != null && tv.W >= 1 && tv.H >= 1 && pageTileDraw.TryGetValue(tv.Player, out var pt) && pt.LayerCount > 0) pageTile += DrawHud(ctx, pageStore, pt, tv); PageTileHudLayersDrawn = pageTile; }
            if ((++hudAge & 63) == 0) { EvictHud(hudStore); EvictHud(pageStore); }
            { var overlayStore = overlay; UploadPendingOverlay(device, overlayStore); OverlayItemsDrawn = DrawOverlay(ctx, overlayStore); }
            if (recordWanted > 0 && !hidden && !held) { try { var mainEye = (hudView ?? mainViewParams).Eye; RecordFrame(device, ctx, swapChain, string.Format(System.Globalization.CultureInfo.InvariantCulture, "{{\"frame\":{0},\"clock\":{1},\"eye\":[{2},{3},{4}],\"views\":{5},\"objects\":{6},\"hud\":{7},\"draws\":{8},\"fp\":{9}}}", Frames, clock, mainEye.X, mainEye.Y, mainEye.Z, viewList.Count, frame.Sequence, hudFrame.Sequence, objectDraws, fpDraws)); } catch (Exception ex) { lock (gate) { recordWanted = 0; RecordState = "error: " + ex.Message; } recordStaging?.Dispose(); recordStaging = null; recordFrames.Clear(); } }
            if (!string.IsNullOrEmpty(BlinkDir) && !skip && !hidden && !held) { try { BlinkWatch(device, ctx, swapChain, clock, viewList.Count, frame.Sequence, hudFrame.Sequence, objectDraws + fpDraws, particleRows, ViewExposure(hudView ?? mainViewParams), ViewAlternate(hudView ?? mainViewParams)); } catch (Exception ex) { BlinkError = ex.Message; } }
            // A hidden draw leaves no trace in the shown state; the next loop draws that state (and what else changed) for the screen. A shown
            // message taken in the same intake (mixed) had its camera and views replaced by the provisional ones of the same view: they stay.
            if (hidden) { if (!mixed) { view = shownView; projection = shownProjection; eye = shownEye; clock = shownClock; exposure = shownExposure; views = shownViews; viewsLayout = shownViewsLayout; anchorPoints = shownAnchorPoints; } post = normalPost ?? shownPost; HiddenDraws++; Interlocked.Exchange(ref dirty, 1); }
            presenting = swapChain; FramePhase = "present";
        }
        // Present (the vsync wait) outside the lock: holding it through the wait starved the UI thread's handlers (8 camera
        // messages a second in the first native-only run). Detach joins this thread before it disposes the swap chain.
        if (!skip && !hidden && !held) { try { presenting.Present(1, PresentFlags.None); lock (gate) if (sceneClaimed && pagePictureTaken && s != null && ReferenceEquals(s, scene)) presentedScene = s; } catch (SharpDXException) { /* device removed or resized: the next frame reports it */ } NotePresented(frame); }
        }
        // Frames counts every tick of the loop, drawn or not (the reveal after a navigation, the meter readbacks and the texture
        // ages count in it); Drawn / Skipped split it. An idle tick waits for the next change, at most about a refresh.
        FramePhase = "end.wait"; lock (gate) { Frames++; if (skip) Skipped++; else { Drawn++; LastFrameMs = (System.Diagnostics.Stopwatch.GetTimestamp() - started) * 1000.0 / System.Diagnostics.Stopwatch.Frequency; } }
        if (skip) { FramePhase = "idle.wait"; wake.WaitOne(4); } else Thread.Yield();
    }
    // Scenes, object / HUD stores and replaced geometries retired by the UI / loader threads: disposed here (the frame thread's intake,
    // under the state lock), after the draw that may have used them.
    private void DisposeRetired()
    {
        foreach (var r in retiredScenes) r.Dispose(); retiredScenes.Clear();
        foreach (var r in retiredStores) r.Dispose(); retiredStores.Clear();
        foreach (var r in retiredHud) r.Dispose(); retiredHud.Clear();
        var store = objects; lock (store.Retired) { if (store.Retired.Count > 0) { foreach (var g in store.Retired) g.Dispose(); store.Retired.Clear(); } }
    }
    public void Dispose() { Detach(); }
}
// Diagnostic (12-13, "renderer-stalls" {on} from the page; off by default): every stretch over ThresholdMs in which the window
// thread answers nothing or one frame-loop pass takes that long, with the phase or action it was in and the garbage collections
// since the last entry. "clock" entries are this thread's own late wake-ups (a runtime suspension or a starved CPU).
internal static class HostStalls
{
    private const double ThresholdMs = 20; private static readonly object gate = new(); private static readonly List<object> log = new(); private static Thread? thread; private static volatile bool on;
    // MCC_HOST_TRACE=1: from the start of the program, so a film's load is covered (Start adds the renderer's phases later).
    static HostStalls() { if (Environment.GetEnvironmentVariable("MCC_HOST_TRACE") == "1") { on = true; started = System.Diagnostics.Stopwatch.GetTimestamp(); } }
    public static void Boot(System.Windows.Threading.Dispatcher dispatcher) { if (on) Start(dispatcher, () => "", () => ""); }
    public static long FrameAt; public static volatile string Action = ""; private static long posted, answered, started; private static Func<string>? frame, ui;
    private static double Since(long t, long now) => (now - t) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
    public static void Note(string kind, double ms, string detail) { if (!on || ms < 5) return; Add(kind, ms, detail); }
    private static void Add(string kind, double ms, string detail) { lock (gate) if (log.Count < 4000) log.Add(new { at = Math.Round(Since(started, System.Diagnostics.Stopwatch.GetTimestamp()), 1), kind, ms = Math.Round(ms, 1), detail, gc = GC.CollectionCount(0) + "/" + GC.CollectionCount(1) + "/" + GC.CollectionCount(2) }); }
    private static readonly Dictionary<string, double[]> counts = new();
    public static bool On => on;
    public static void Count(string key, double ms) { if (!on) return; lock (gate) { if (!counts.TryGetValue(key, out var c)) { if (counts.Count >= 400) return; counts[key] = c = new double[3]; } c[0]++; c[1] += ms; if (ms > c[2]) c[2] = ms; } }
    public static object Take() { lock (gate) { var a = log.ToArray(); log.Clear(); var c = counts.OrderByDescending(kv => kv.Value[1]).Take(40).Select(kv => new { key = kv.Key, n = kv.Value[0], ms = Math.Round(kv.Value[1], 1), max = Math.Round(kv.Value[2], 1) }).ToArray(); counts.Clear(); return new { now = Math.Round(Since(started, System.Diagnostics.Stopwatch.GetTimestamp()), 1), entries = a, counts = c }; } }
    public static void Stop() => on = false;
    // MCC_HOST_STACKS=1 (diagnostic): what the window thread is in when it has not answered for 14 ms. The thread is suspended for the
    // read; a suspend that itself takes long means the runtime was holding every thread (a collection).
    private static readonly bool Stacks = Environment.GetEnvironmentVariable("MCC_HOST_STACKS") == "1";
    private static string CaptureStack(Thread target)
    {
        long from = System.Diagnostics.Stopwatch.GetTimestamp(); int gc0 = GC.CollectionCount(0), gc2 = GC.CollectionCount(2);
        try
        {
#pragma warning disable 618
            target.Suspend(); double suspendMs = Since(from, System.Diagnostics.Stopwatch.GetTimestamp());
            try { var trace = new System.Diagnostics.StackTrace(target, false); var names = new List<string>(); for (int i = 0; i < trace.FrameCount && names.Count < 12; i++) { var m = trace.GetFrame(i).GetMethod(); if (m != null) names.Add((m.DeclaringType?.Name ?? "?") + "." + m.Name); } return " suspendMs " + Math.Round(suspendMs, 1) + " gcDuring " + (GC.CollectionCount(0) - gc0) + "/" + (GC.CollectionCount(2) - gc2) + " stack " + string.Join(" < ", names); }
            finally { target.Resume(); }
#pragma warning restore 618
        }
        catch (Exception e) { return " stack error " + e.GetType().Name; }
    }
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] private static extern IntPtr OpenThread(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] private static extern bool QueryThreadCycleTime(IntPtr thread, out ulong cycles);
    public static void Start(System.Windows.Threading.Dispatcher dispatcher, Func<string> framePhase, Func<string> uiPhase)
    {
        frame = framePhase; ui = uiPhase; if (thread != null && on) return; if (!on) { on = true; started = System.Diagnostics.Stopwatch.GetTimestamp(); } posted = 0;
        uint uiThread = 0; dispatcher.Invoke(() => uiThread = GetCurrentThreadId()); var uiHandle = OpenThread(0x0040, false, uiThread); ulong uiCycles = 0; ulong Cycles() { QueryThreadCycleTime(uiHandle, out var c); return c; }
        thread = new Thread(() =>
        {
            long last = System.Diagnostics.Stopwatch.GetTimestamp(); double worstUi = 0, worstFrame = 0; string uiStack = "", uiAt = "", frameAt = ""; long frameOf = 0;
            while (on)
            {
                Thread.Sleep(2); long now = System.Diagnostics.Stopwatch.GetTimestamp(); double late = Since(last, now); last = now; if (late > ThresholdMs + 16) Add("clock", late, "");
                if (posted == 0) { Interlocked.Exchange(ref answered, 0); posted = now; uiCycles = Cycles(); dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Send, new Action(() => Interlocked.Exchange(ref answered, System.Diagnostics.Stopwatch.GetTimestamp()))); worstUi = 0; }
                else { long a = Interlocked.Read(ref answered); if (a != 0) { double ms = Since(posted, a); if (ms > ThresholdMs) Add("ui", ms, "Mcycles " + (Cycles() - uiCycles) / 1000000 + " " + uiAt + uiStack); posted = 0; uiAt = ""; uiStack = ""; } else { worstUi = Since(posted, now); if (worstUi > 8 && uiAt.Length < 200) { var p = Action + ">" + ui!(); if (!uiAt.EndsWith(p, StringComparison.Ordinal)) uiAt += "|" + p; } if (Stacks && worstUi > 14 && uiStack.Length == 0) uiStack = CaptureStack(dispatcher.Thread); } }
                long f = Interlocked.Read(ref FrameAt); if (f != frameOf) { if (worstFrame > ThresholdMs) Add("frame", worstFrame, frameAt); frameOf = f; worstFrame = 0; frameAt = ""; } else if (f != 0) { worstFrame = Since(f, now); if (worstFrame > 8 && frameAt.Length < 300) { var p = frame!(); if (!frameAt.EndsWith(p, StringComparison.Ordinal)) frameAt += "|" + p; } }
            }
        }) { IsBackground = true, Name = "host-stalls", Priority = ThreadPriority.Highest }; thread.Start();
    }
}
// The view's shader programs as byte code: compiled once per source text and kept in the data folder. Compiling them held the
// window thread 3.5-5 s each time a film was opened (12-13), and every page file was waiting behind it.
internal static class Shaders
{
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<(string, string, string), Lazy<byte[]>> programs = new();
    private static string? folder;
    private static string Name((string Source, string Entry, string Profile) p)
    {
        using var sha = System.Security.Cryptography.SHA256.Create();
        return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes("1|" + p.Entry + "|" + p.Profile + "|O3|" + p.Source))).Replace("-", "").ToLowerInvariant() + ".cso";
    }
    private static byte[] Digest(byte[] bytes) { using var sha = System.Security.Cryptography.SHA256.Create(); return sha.ComputeHash(bytes); }
    private static byte[] Load((string Source, string Entry, string Profile) p)
    {
        string? path = folder == null ? null : System.IO.Path.Combine(folder, Name(p));
        try
        {
            if (path != null && System.IO.File.Exists(path))
            {
                var kept = System.IO.File.ReadAllBytes(path);
                // The byte code followed by its SHA-256: a cut-off or damaged file is compiled again.
                if (kept.Length > 32) { var body = new byte[kept.Length - 32]; Array.Copy(kept, body, body.Length); if (Digest(body).SequenceEqual(kept.Skip(body.Length))) return body; }
            }
        }
        catch (Exception error) when (error is System.IO.IOException || error is UnauthorizedAccessException) { }
        using var compiled = ShaderBytecode.Compile(p.Source, p.Entry, p.Profile, ShaderFlags.OptimizationLevel3);
        byte[] code = compiled.Bytecode.Data;
        if (path != null)
            try { string part = path + "." + System.Diagnostics.Process.GetCurrentProcess().Id + ".tmp"; System.IO.File.WriteAllBytes(part, code.Concat(Digest(code)).ToArray()); if (System.IO.File.Exists(path)) System.IO.File.Delete(path); System.IO.File.Move(part, path); }
            catch (Exception error) when (error is System.IO.IOException || error is UnauthorizedAccessException) { }
        return code;
    }
    private static byte[] Get((string, string, string) key) => programs.GetOrAdd(key, k => new Lazy<byte[]>(() => Load(k))).Value;
    public static ShaderBytecode Compile(string source, string entry, string profile) => new(Get((source, entry, profile)));
    // Called once at the app's start: compiles or reads every program off the window thread, then drops programs of older builds.
    public static void Prepare(string dataRoot)
    {
        try { folder = System.IO.Directory.CreateDirectory(System.IO.Path.Combine(dataRoot, "ShaderCache")).FullName; } catch (Exception error) when (error is System.IO.IOException || error is UnauthorizedAccessException) { folder = null; }
        Task.Run(() =>
        {
            try
            {
                Parallel.ForEach(NativeRenderer.ShaderPrograms, new ParallelOptions { MaxDegreeOfParallelism = 3 }, p => Get(p));
                if (folder == null) return;
                var current = new HashSet<string>(NativeRenderer.ShaderPrograms.Select(p => Name(p)));
                foreach (var file in System.IO.Directory.GetFiles(folder, "*.cso")) if (!current.Contains(System.IO.Path.GetFileName(file))) System.IO.File.Delete(file);
            }
            catch (Exception) { /* CreateShaders asks again on the window thread and reports there */ }
        });
    }
}
