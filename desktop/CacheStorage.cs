using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace MCCTheaterViewer;

internal static class CacheStorage
{
    // Containment and cache identities use ordinary absolute paths. Windows
    // physical I/O needs an extended path once a file or directory exceeds the
    // legacy limit; net48 flags alone do not fix the native file operations.
    public static string CanonicalPath(string path)
    {
        if (Path.DirectorySeparatorChar == '\\') path = path.Replace('/', '\\');
        if (path.StartsWith(@"\\?\UNC\", StringComparison.OrdinalIgnoreCase)) path = @"\\" + path.Substring(8);
        else if (path.StartsWith(@"\\?\", StringComparison.Ordinal))
        {
            var ordinary = path.Substring(4);
            if (ordinary.Length < 3 || !(ordinary[0] >= 'A' && ordinary[0] <= 'Z' || ordinary[0] >= 'a' && ordinary[0] <= 'z') || ordinary[1] != ':' || ordinary[2] != '\\')
                throw new IOException("Unsupported extended cache path namespace.");
            path = ordinary;
        }
        else if (path.StartsWith(@"\\.\", StringComparison.Ordinal)) throw new IOException("Unsupported cache device path namespace.");
        var full = Path.GetFullPath(path);
        var volume = Path.GetPathRoot(full)!;
        return full.Length > volume.Length ? full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) : full;
    }
    public static string IOPath(string path)
    {
        var full = CanonicalPath(path);
        if (Path.DirectorySeparatorChar != '\\' || full.Length < 248) return full;
        return full.StartsWith(@"\\", StringComparison.Ordinal) ? @"\\?\UNC\" + full.Substring(2) : @"\\?\" + full;
    }
    public static string[] Files(string directory) => Directory.GetFiles(IOPath(directory)).Select(CanonicalPath).ToArray();
    public static string[] Directories(string directory) => Directory.GetDirectories(IOPath(directory)).Select(CanonicalPath).ToArray();
    public static bool IsOwned(string root, string path)
    {
        var boundary = CanonicalPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var full = CanonicalPath(path);
        if (!full.StartsWith(boundary, StringComparison.OrdinalIgnoreCase)) return false;
        for (var current = full; current != null && current.Length >= boundary.Length - 1; current = Path.GetDirectoryName(current))
        {
            var physical = IOPath(current);
            // Inspect every component live, including ready asset paths. An
            // Exists probe repeats the same metadata read for existing nodes.
            FileAttributes attributes;
            try { attributes = File.GetAttributes(physical); }
            catch (FileNotFoundException) { continue; }
            catch (DirectoryNotFoundException) { continue; }
            if ((attributes & FileAttributes.ReparsePoint) != 0) return false;
        }
        return true;
    }
    public static FileStream Lease(string directory)
    {
        directory = CanonicalPath(directory);
        Directory.CreateDirectory(IOPath(directory));
        return new FileStream(IOPath(Path.Combine(directory, ".lease")), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
    }
    public static bool TryRemove(string root, string directory)
    {
        directory = CanonicalPath(directory);
        if (!IsOwned(root, directory)) return false;
        try
        {
            using (var lease = new FileStream(IOPath(Path.Combine(directory, ".lease")), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
            {
                // Check the entire tree before mutation. Never follow junctions.
                if (!SafeTree(root, directory)) return false;
                RemoveContents(directory);
            }
            File.Delete(IOPath(Path.Combine(directory, ".lease"))); Directory.Delete(IOPath(directory)); return true;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }
    private static bool SafeTree(string root, string directory) => IsOwned(root, directory) && Files(directory).All(file => IsOwned(root, file)) && Directories(directory).All(child => SafeTree(root, child));
    private static void RemoveContents(string directory)
    {
        foreach (var child in Directories(directory)) { RemoveContents(child); Directory.Delete(IOPath(child)); }
        foreach (var file in Files(directory)) if (Path.GetFileName(file) != ".lease") File.Delete(IOPath(file));
    }
    public static long Bytes(string root, string directory)
    {
        directory = CanonicalPath(directory);
        var physical = IOPath(directory);
        if (!Directory.Exists(physical) || (File.GetAttributes(physical) & FileAttributes.ReparsePoint) != 0 || (!string.Equals(CanonicalPath(root), directory, StringComparison.OrdinalIgnoreCase) && !IsOwned(root, directory))) return 0;
        return Files(directory).Where(file => IsOwned(root, file)).Sum(file => new FileInfo(IOPath(file)).Length) + Directories(directory).Sum(child => Bytes(root, child));
    }
    public static long UniqueBytes(string root)
    {
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        long Visit(string directory)
        {
            directory=CanonicalPath(directory);
            if(!Directory.Exists(IOPath(directory))||(File.GetAttributes(IOPath(directory))&FileAttributes.ReparsePoint)!=0)return 0;
            long total=0;
            foreach(var file in Files(directory).Where(file=>IsOwned(root,file)))
            {
                var identity=file;
                try { using var stream=new FileStream(IOPath(file),FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
                    if(GetFileInformationByHandle(stream.SafeFileHandle,out var info) && (info.FileIndexHigh!=0||info.FileIndexLow!=0)) identity=$"{info.VolumeSerialNumber:x8}:{info.FileIndexHigh:x8}:{info.FileIndexLow:x8}";
                } catch(IOException){}catch(UnauthorizedAccessException){}
                try { if(seen.Add(identity))total+=new FileInfo(IOPath(file)).Length; } catch(IOException){}catch(UnauthorizedAccessException){}
            }
            return total+Directories(directory).Where(child=>IsOwned(root,child)).Sum(Visit);
        }
        return Visit(CanonicalPath(root));
    }
    [StructLayout(LayoutKind.Sequential)] private struct FileInformation
    {
        public uint Attributes,CreationLow,CreationHigh,AccessLow,AccessHigh,WriteLow,WriteHigh,VolumeSerialNumber,SizeHigh,SizeLow,Links,FileIndexHigh,FileIndexLow;
    }
    [DllImport("kernel32.dll",SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileInformation info);
}
