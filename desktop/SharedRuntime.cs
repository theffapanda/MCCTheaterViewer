using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MCCTheaterViewer;

// Converter and physics share a single optional, integrity-checked runtime.
internal sealed class SharedRuntime
{
    private readonly string runtime, assets;
    private readonly Action prepareExtractor;
    private readonly SemaphoreSlim serial = new(1, 1);
    public SharedRuntime(string dataRoot, string assets, Action prepareExtractor)
    { runtime = Path.Combine(dataRoot, "SceneRuntime", "9.0.20"); if(!CacheStorage.IsOwned(dataRoot,runtime))throw new IOException("Unsafe playback runtime cache."); this.assets = assets; this.prepareExtractor = prepareExtractor; }
    private static bool HasRuntime(string folder) => File.Exists(Path.Combine(folder, "dotnet.exe")) && new[] { "Microsoft.NETCore.App", "Microsoft.WindowsDesktop.App" }.All(framework =>
        Directory.Exists(Path.Combine(folder, "shared", framework)) && Directory.GetDirectories(Path.Combine(folder, "shared", framework)).Any(d => Version.TryParse(Path.GetFileName(d), out var v) && v.Major == 9 && v >= new Version(9, 0, 20)));
    private static string Digest(string file)
    { using var input = File.OpenRead(file); using var hash = SHA512.Create(); return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant(); }
    public async Task<string> Ensure(Action<string> progress, CancellationToken token)
    {
        await serial.WaitAsync(token);
        try
        {
            var global = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "dotnet");
            if (HasRuntime(global)) return Path.Combine(global, "dotnet.exe");
            if (HasRuntime(runtime) && File.Exists(Path.Combine(runtime, "complete.txt"))) return Path.Combine(runtime, "dotnet.exe");
            prepareExtractor(); Directory.CreateDirectory(runtime);
            // A second viewer may be setting up the same private runtime.
            using var lease = await AcquireSetup(token);
            if (HasRuntime(runtime) && File.Exists(Path.Combine(runtime, "complete.txt"))) return Path.Combine(runtime, "dotnet.exe");
            using var config = JsonDocument.Parse(File.ReadAllText(Path.Combine(assets, "extractor", "runtime-downloads.json")));
            foreach (var item in config.RootElement.EnumerateArray())
            {
                token.ThrowIfCancellationRequested(); progress("Setting up local playback support (one-time download)...");
                var url = item.GetProperty("url").GetString()!;
                if (!Uri.TryCreate(url, UriKind.Absolute, out var address) || address.Scheme != "https") throw new IOException("Insecure runtime download.");
                var file = Path.Combine(runtime, Guid.NewGuid().ToString("N") + ".zip");
                try
                {
                    using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token); deadline.CancelAfter(TimeSpan.FromMinutes(10));
                    using var client = new HttpClient(); using var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, deadline.Token); response.EnsureSuccessStatusCode();
                    if (response.RequestMessage?.RequestUri?.Scheme != "https") throw new IOException("Insecure runtime download.");
                    using (var input = await response.Content.ReadAsStreamAsync()) using (var output = File.Create(file))
                    { var buffer = new byte[81920]; long total = 0; int count; while ((count = await input.ReadAsync(buffer, 0, buffer.Length, deadline.Token)) > 0) { total += count; if (total > 128L * 1024 * 1024) throw new IOException("Runtime download exceeds limit."); await output.WriteAsync(buffer, 0, count, deadline.Token); } }
                    if (Digest(file) != item.GetProperty("hash").GetString()) throw new IOException("Runtime download did not pass integrity verification.");
                    using var zip = ZipFile.OpenRead(file); long expanded = 0;
                    foreach (var entry in zip.Entries)
                    {
                        token.ThrowIfCancellationRequested(); var target = Path.GetFullPath(Path.Combine(runtime, entry.FullName));
                        if (!target.StartsWith(runtime + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("Unsafe runtime archive path.");
                        expanded += entry.Length; if (expanded > 512L * 1024 * 1024) throw new IOException("Runtime archive exceeds limit.");
                        if (entry.Name.Length == 0) { Directory.CreateDirectory(target); continue; }
                        Directory.CreateDirectory(Path.GetDirectoryName(target)!); using var input = entry.Open(); using var output = File.Create(target); input.CopyTo(output);
                    }
                }
                finally { if (File.Exists(file)) File.Delete(file); }
            }
            if (!HasRuntime(runtime)) throw new IOException("Local playback runtime setup did not complete.");
            File.WriteAllText(Path.Combine(runtime, "complete.txt"), "9.0.20"); return Path.Combine(runtime, "dotnet.exe");
        }
        finally { serial.Release(); }
    }
    private async Task<FileStream> AcquireSetup(CancellationToken token)
    {
        var start = DateTime.UtcNow;
        while (true)
        {
            token.ThrowIfCancellationRequested();
            try { return new FileStream(Path.Combine(runtime, "setup.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException) when (DateTime.UtcNow - start < TimeSpan.FromMinutes(12)) { await Task.Delay(250, token); }
        }
    }
}
