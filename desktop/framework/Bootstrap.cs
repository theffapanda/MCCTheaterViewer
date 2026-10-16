using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Windows;

namespace MCCTheaterViewer
{
    internal static class Bootstrap
    {
        [STAThread]
        public static void Main(string[] args)
        {
            AppDomain.CurrentDomain.AssemblyResolve += (_, e) => {
                var name = new AssemblyName(e.Name).Name;
                using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Embedded." + name + ".dll");
                if (stream == null) return null;
                using var memory = new MemoryStream(); stream.CopyTo(memory); return Assembly.Load(memory.ToArray());
            };
            try { Launch(args); }
            catch (Exception e) { MessageBox.Show(e.ToString(), "MCC Theater Viewer Beta"); }
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void Launch(string[] args)
        {
            var index = Array.IndexOf(args, "--data-dir");
            var root = index >= 0 && index + 1 < args.Length ? Path.GetFullPath(args[index + 1]) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MCCTheaterViewer", "Beta");
            var folder = Path.Combine(root, "Runtime", "WebView2-1.0.3719.77-x64");
            Directory.CreateDirectory(folder);
            foreach (var name in new[] { "Newtonsoft.LICENSE.md", "WebView2.LICENSE.txt", "WebView2.NOTICE.txt" })
            {
                using var license = Assembly.GetExecutingAssembly().GetManifestResourceStream("Embedded." + name);
                using var output = File.Create(Path.Combine(folder, name)); license!.CopyTo(output);
            }
            var destination = Path.Combine(folder, "WebView2Loader.dll");
            using var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("Embedded.WebView2Loader.dll") ?? throw new IOException("Embedded browser loader missing.");
            byte[] expected; using (var hash = SHA256.Create()) expected = hash.ComputeHash(source); source.Position = 0;
            var current = false;
            if (File.Exists(destination)) using (var input = File.OpenRead(destination)) using (var hash = SHA256.Create()) current = Convert.ToBase64String(hash.ComputeHash(input)) == Convert.ToBase64String(expected);
            if (!current) using (var output = File.Create(destination)) source.CopyTo(output);
            Microsoft.Web.WebView2.Core.CoreWebView2Environment.SetLoaderDllFolderPath(folder);
            Program.RunMain(args);
        }
    }
    internal static class Compat
    {
        public static byte[] HashData(Stream data) { using var hash = SHA256.Create(); return hash.ComputeHash(data); }
        public static byte[] HashData(byte[] data) { using var hash = SHA256.Create(); return hash.ComputeHash(data); }
        public static string ToHexString(byte[] data) => BitConverter.ToString(data).Replace("-", "");
        public static void ReadExactly(this Stream stream, byte[] bytes)
        {
            int offset = 0;
            while (offset < bytes.Length) { int count = stream.Read(bytes, offset, bytes.Length - offset); if (count == 0) throw new EndOfStreamException(); offset += count; }
        }
    }
}
namespace System.Runtime.CompilerServices { internal static class IsExternalInit { } }
namespace Microsoft.Win32
{
    internal sealed class OpenFolderDialog
    {
        public string Title { get; set; } = "Choose folder";
        public bool Multiselect { get; set; }
        public string InitialDirectory { get; set; } = "";
        public string FolderName { get; private set; } = "";
        public bool? ShowDialog(Window owner)
        {
            using var dialog = new System.Windows.Forms.FolderBrowserDialog { Description = Title, SelectedPath = InitialDirectory, ShowNewFolderButton = false };
            if (dialog.ShowDialog(new Owner(new System.Windows.Interop.WindowInteropHelper(owner).Handle)) != System.Windows.Forms.DialogResult.OK) return false;
            FolderName = dialog.SelectedPath; return true;
        }
        private sealed class Owner : System.Windows.Forms.IWin32Window { public IntPtr Handle { get; } public Owner(IntPtr value) { Handle = value; } }
    }
}
