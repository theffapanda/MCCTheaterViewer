using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;

namespace MCCTheaterViewer;

internal sealed record UpdateRelease(int Build, long Bytes, string ExeUrl, string SumsUrl)
{
    public string Name => Updater.BuildName(Build);
}

// Compares this build's number (ReleaseBuild in the project file, stored as the third part of the file version) with the
// Build-NN tag of the latest GitHub release, and replaces the EXE on disk. Uses the public release address without any
// credentials: while the repository is private GitHub answers 404, which counts as "no release".
internal sealed class Updater
{
    public const string ReleasePage = "https://github.com/theffapanda/MCCTheaterViewer/releases/latest";
    private const string LatestRelease = "https://api.github.com/repos/theffapanda/MCCTheaterViewer/releases/latest";
    private const string Downloads = "https://github.com/theffapanda/MCCTheaterViewer/releases/download/";
    private const string ExeName = "MCCTheaterViewer.Beta.exe", SumsName = "SHA256SUMS.txt";
    private const long MaxBytes = 2L * 1024 * 1024 * 1024; // GitHub's own limit for one release file
    private static readonly TimeSpan Stall = TimeSpan.FromSeconds(60);
    private readonly string exe, latest, downloads;
    public int CurrentBuild { get; }

    public Updater() : this(Assembly.GetExecutingAssembly().Location, RunningBuild(), LatestRelease, Downloads) { }
    internal Updater(string exe, int currentBuild, string latest, string downloads)
    { this.exe = exe; CurrentBuild = currentBuild; this.latest = latest; this.downloads = downloads; }

    public static string BuildName(int build) => "Build-" + build.ToString("00");
    private static int RunningBuild() =>
        Version.TryParse(Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyFileVersionAttribute>()?.Version, out var version) ? version.Build : 0;
    // The file on disk can be newer than the running build: an update was installed, by this viewer or by another one.
    public int InstalledBuild() => BuildOf(exe);
    // Read from the file itself: for the path this program was started from, Windows' version functions answer with the
    // running program's version even after the file there was replaced. The version resource follows the embedded assets,
    // near the end of the file (desktop/tools/audit-release.cjs reads it the same way).
    private static int BuildOf(string file)
    {
        using var input = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var tail = new byte[(int)Math.Min(input.Length, 1 << 18)]; input.Position = input.Length - tail.Length;
        for (int at = 0, count; at < tail.Length; at += count) if ((count = input.Read(tail, at, tail.Length - at)) == 0) throw new EndOfStreamException();
        // Latin-1 keeps one character per byte, so the search works at any alignment.
        var text = System.Text.Encoding.GetEncoding(28591).GetString(tail);
        string Wide(string value) => string.Concat(value.Select(c => c + "\0"));
        var at16 = text.LastIndexOf(Wide("FileVersion\0"), StringComparison.Ordinal);
        var version = at16 < 0 ? Match.Empty : Regex.Match(text.Substring(at16, Math.Min(160, text.Length - at16)).Replace("\0", ""), @"^FileVersion\d+\.\d+\.(\d+)\.");
        return version.Success ? int.Parse(version.Groups[1].Value) : 0;
    }

    private static HttpClient Client()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("MCCTheaterViewer");
        return client;
    }

    // Null when there is no published release to compare with.
    public async Task<UpdateRelease?> Latest(CancellationToken token)
    {
        using var client = Client();
        using var response = await client.GetAsync(latest, token).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
        var tag = Regex.Match(document.RootElement.GetProperty("tag_name").GetString() ?? "", "^Build-([0-9]{1,5})$");
        if (!tag.Success) return null;
        string? program = null, sums = null; long bytes = 0;
        foreach (var asset in document.RootElement.GetProperty("assets").EnumerateArray())
        {
            var name = asset.GetProperty("name").GetString(); var url = asset.GetProperty("browser_download_url").GetString() ?? "";
            if (!url.StartsWith(downloads, StringComparison.Ordinal)) continue;
            if (name == ExeName) { program = url; bytes = (long)asset.GetProperty("size").GetDouble(); }
            else if (name == SumsName) sums = url;
        }
        // A release whose files are still uploading is not ready yet.
        if (program == null || sums == null || bytes <= 0 || bytes > MaxBytes) return null;
        return new UpdateRelease(int.Parse(tag.Groups[1].Value), bytes, program, sums);
    }

    // Downloads beside the EXE, checks the file, then swaps it in. Windows lets a running EXE be renamed, so the running
    // viewer keeps its own file (now *.old) and the next start uses the new one. An interrupted download is continued.
    public async Task Install(UpdateRelease release, Action<int> progress, CancellationToken token)
    {
        var partial = exe + "." + release.Name + ".download";
        foreach (var other in Directory.GetFiles(Path.GetDirectoryName(exe)!, Path.GetFileName(exe) + ".Build-*.download"))
            if (!string.Equals(other, partial, StringComparison.OrdinalIgnoreCase)) TryDelete(other);
        var expected = await ExpectedHash(release, token).ConfigureAwait(false);
        // One open handle for the whole download: a second viewer cannot write the same file.
        using (var output = new FileStream(partial, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 1 << 16))
        {
            if (output.Length > release.Bytes) output.SetLength(0);
            var free = new DriveInfo(Path.GetPathRoot(exe)!).AvailableFreeSpace;
            if (free < release.Bytes - output.Length + (64L << 20)) throw new IOException($"Not enough free disk space. The update needs {(release.Bytes - output.Length) >> 20} MB.");
            if (output.Length < release.Bytes) await Download(release, output, progress, token).ConfigureAwait(false);
            output.Position = 0;
            using var sha = SHA256.Create();
            if (BitConverter.ToString(sha.ComputeHash(output)).Replace("-", "").ToLowerInvariant() != expected)
            {
                output.SetLength(0);
                throw new IOException("The downloaded file does not match its published checksum, so it was discarded.");
            }
        }
        token.ThrowIfCancellationRequested();
        // Without this a release built under the wrong number would be offered and downloaded again at every start.
        if (BuildOf(partial) != release.Build) { TryDelete(partial); throw new IOException($"The published file is not {release.Name}, so it was discarded."); }
        if (InstalledBuild() >= release.Build) { TryDelete(partial); return; }
        File.Replace(partial, exe, exe + ".old", ignoreMetadataErrors: true);
    }

    private async Task<string> ExpectedHash(UpdateRelease release, CancellationToken token)
    {
        using var client = Client(); client.MaxResponseContentBufferSize = 64 * 1024;
        using var response = await client.GetAsync(release.SumsUrl, token).ConfigureAwait(false);
        RequireSuccess(response);
        var line = Regex.Match(await response.Content.ReadAsStringAsync().ConfigureAwait(false), @"^([a-fA-F0-9]{64}) [ *]" + Regex.Escape(ExeName) + @"\r?$", RegexOptions.Multiline);
        return line.Success ? line.Groups[1].Value.ToLowerInvariant() : throw new IOException("The release has no checksum for the viewer.");
    }

    private async Task Download(UpdateRelease release, FileStream output, Action<int> progress, CancellationToken token)
    {
        using var client = Client();
        using var request = new HttpRequestMessage(HttpMethod.Get, release.ExeUrl);
        if (output.Length > 0) request.Headers.Range = new RangeHeaderValue(output.Length, null);
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
        RequireSuccess(response);
        // A server that ignores the range sends the whole file again.
        if (response.StatusCode != HttpStatusCode.PartialContent) output.SetLength(0);
        else if (response.Content.Headers.ContentRange?.From != output.Length) throw new IOException("The download could not be continued.");
        output.Position = output.Length;
        using var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false);
        var buffer = new byte[1 << 17]; int shown = -1;
        while (true)
        {
            // Cancelling a read that is already waiting has no effect in .NET Framework, so the wait itself ends instead.
            var read = input.ReadAsync(buffer, 0, buffer.Length, token);
            if (await Task.WhenAny(read, Task.Delay(Stall, token)).ConfigureAwait(false) != read)
            {
                _ = read.ContinueWith(late => late.Exception, TaskContinuationOptions.OnlyOnFaulted);
                token.ThrowIfCancellationRequested(); throw new IOException("The download stopped responding.");
            }
            var count = await read.ConfigureAwait(false);
            if (count == 0) break;
            if (output.Length + count > release.Bytes) { output.SetLength(0); throw new IOException("The download is larger than the published file."); }
            output.Write(buffer, 0, count);
            var percent = (int)(output.Length * 100 / release.Bytes);
            if (percent != shown) progress(shown = percent);
        }
        if (output.Length != release.Bytes) throw new IOException("The download ended early. It will continue from this point next time.");
    }

    private void RequireSuccess(HttpResponseMessage response)
    {
        response.EnsureSuccessStatusCode();
        if (response.RequestMessage?.RequestUri?.Scheme != new Uri(downloads).Scheme) throw new IOException("Insecure update download.");
    }

    // The previous EXE stays until a newer build has started properly. Deleting fails while an older viewer still runs from it.
    public void RemovePrevious() => TryDelete(exe + ".old");
    private static void TryDelete(string file) { try { File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { } }

    public void Start()
    {
        // This process's own arguments, exactly as they were quoted.
        var arguments = Regex.Replace(Environment.CommandLine, "^\\s*(\"[^\"]*\"|\\S+)\\s*", "");
        Process.Start(new ProcessStartInfo(exe, arguments) { UseShellExecute = false })?.Dispose();
    }
}

// The questions and the window-title progress. Nothing pops up when a download succeeds: a film may be playing.
internal sealed class UpdatePrompt
{
    private readonly Window owner;
    private readonly string title;
    private readonly Func<int> declined;
    private readonly Action<int> decline;
    private readonly Action restart;
    private readonly Updater updater = new();
    private readonly CancellationTokenSource closed = new();
    private bool busy;

    public UpdatePrompt(Window owner, string title, Func<int> declined, Action<int> decline, Action restart)
    { this.owner = owner; this.title = title; this.declined = declined; this.decline = decline; this.restart = restart; owner.Closed += (_, _) => closed.Cancel(); }

    public void Restart() => updater.Start();

    // Silent unless there is a newer build the user has not already turned down.
    public async Task CheckAtStartup()
    {
        if (busy) return; busy = true;
        try
        {
            await Task.Run(updater.RemovePrevious);
            var release = await Task.Run(() => updater.Latest(closed.Token));
            if (release == null || release.Build <= updater.InstalledBuild() || release.Build <= declined()) return;
            await Offer(release);
        }
        catch (Exception e) { Debug.WriteLine("Update check failed: " + e.Message); }
        finally { busy = false; }
    }

    // The menu command: always answers.
    public async Task CheckNow()
    {
        if (busy) { Say("An update check or download is already running. Its progress is in the window title."); return; }
        busy = true;
        try
        {
            UpdateRelease? release = null; string? problem = null;
            try { release = await Task.Run(() => updater.Latest(closed.Token)); }
            catch (Exception e) when (!closed.IsCancellationRequested) { problem = e.Message; }
            if (closed.IsCancellationRequested) return;
            var installed = updater.InstalledBuild();
            if (release != null && release.Build > installed) await Offer(release);
            else if (installed > updater.CurrentBuild)
            {
                if (Ask($"{Updater.BuildName(installed)} is installed. Restart the viewer now to use it?")) restart();
            }
            else if (problem != null) Say("Could not check for updates.\n\n" + problem);
            else if (release == null) Say($"No published release was found. You have {Updater.BuildName(updater.CurrentBuild)}.");
            else Say($"You have the latest version, {Updater.BuildName(updater.CurrentBuild)}.");
        }
        finally { busy = false; }
    }

    private async Task Offer(UpdateRelease release)
    {
        if (closed.IsCancellationRequested) return;
        if (!Ask($"{release.Name} is available. You have {Updater.BuildName(updater.CurrentBuild)}.\n\nDownload and install it now ({release.Bytes / 1000000} MB)? You can keep using the viewer meanwhile."))
        { decline(release.Build); return; }
        owner.Title = $"{title} · Downloading {release.Name}";
        try
        {
            await Task.Run(() => updater.Install(release, percent => owner.Dispatcher.BeginInvoke(new Action(() => { if (busy) owner.Title = $"{title} · Downloading {release.Name} {percent}%"; })), closed.Token));
            // Below the priority of progress text still queued, so this is the last title.
            await owner.Dispatcher.InvokeAsync(() => owner.Title = $"{title} · {release.Name} installed, restart to use it", System.Windows.Threading.DispatcherPriority.Background);
        }
        catch (Exception) when (closed.IsCancellationRequested) { }
        catch (Exception e)
        {
            owner.Title = title;
            var reason = e is UnauthorizedAccessException ? "The viewer cannot write to its own folder. Move the EXE to a folder of your own, or download the new version yourself." : e.Message;
            Say($"{release.Name} was not installed. This version still works.\n\n{reason}\n\n{Updater.ReleasePage}");
        }
    }

    private bool Ask(string text) => MessageBox.Show(owner, text, "MCCTheaterViewer Beta", MessageBoxButton.YesNo, MessageBoxImage.Question) == MessageBoxResult.Yes;
    private void Say(string text) => MessageBox.Show(owner, text, "MCCTheaterViewer Beta", MessageBoxButton.OK, MessageBoxImage.Information);
}
