using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace MCCTheaterViewer;

internal sealed class SavedWindowPlacement
{
    private const int ShowNormal = 1, ShowMinimized = 2, ShowMaximized = 3, RestoreToMaximized = 2;
    public int Left { get; set; }
    public int Top { get; set; }
    public int Right { get; set; }
    public int Bottom { get; set; }
    public bool Maximized { get; set; }

    // Use native workspace coordinates for both capture and restore so taskbar
    // placement and WPF's device-independent units cannot introduce drift.
    internal bool IsValid => Right > Left && Bottom > Top
        && (long)Right - Left <= 32767 && (long)Bottom - Top <= 32767;

    public static SavedWindowPlacement? Capture(Window window)
    {
        var native = CreateNative();
        if (!GetWindowPlacement(new WindowInteropHelper(window).Handle, ref native)) return null;
        var saved = new SavedWindowPlacement
        {
            Left = native.NormalPosition.Left, Top = native.NormalPosition.Top,
            Right = native.NormalPosition.Right, Bottom = native.NormalPosition.Bottom,
            Maximized = native.ShowCommand == ShowMaximized
                || (native.ShowCommand == ShowMinimized && (native.Flags & RestoreToMaximized) != 0)
        };
        return saved.IsValid ? saved : null;
    }

    public void Restore(Window window)
    {
        if (!IsValid) return;
        var native = CreateNative();
        // Never reopen minimized. Windows also brings entirely offscreen saved
        // positions back into view when the monitor configuration has changed.
        native.ShowCommand = Maximized ? ShowMaximized : ShowNormal;
        native.NormalPosition = new NativeRect { Left = Left, Top = Top, Right = Right, Bottom = Bottom };
        SetWindowPlacement(new WindowInteropHelper(window).Handle, ref native);
    }

    private static NativePlacement CreateNative() => new()
    {
        Length = Marshal.SizeOf(typeof(NativePlacement)),
        MinPosition = new NativePoint { X = -1, Y = -1 },
        MaxPosition = new NativePoint { X = -1, Y = -1 }
    };

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct NativePlacement
    {
        public int Length, Flags, ShowCommand;
        public NativePoint MinPosition, MaxPosition;
        public NativeRect NormalPosition;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowPlacement(IntPtr window, ref NativePlacement placement);
    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPlacement(IntPtr window, ref NativePlacement placement);
}
