using System.Runtime.InteropServices;
using System.Security.Cryptography;

// Private, hash-pinned engine image. Never attaches to or modifies MCC.
// Host substitutions are restricted to allocation and operating-system imports.
internal sealed class NativeImage : IDisposable
{
    internal const string Sha256 = "B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63";
    internal readonly nint Base;
    internal readonly int Size;
    readonly HashSet<nint> allocations = new();
    readonly List<Delegate> callbacks = new();
    readonly nint exceptionHandler;
    readonly nint tls;

    internal NativeImage(string path)
    {
        var bytes = File.ReadAllBytes(path);
        if (Convert.ToHexString(SHA256.HashData(bytes)) != Sha256)
            throw new InvalidDataException("Unsupported Halo 3 engine image.");
        int Read(int offset) => BitConverter.ToInt32(bytes, offset);
        int pe = Read(0x3c), optional = pe + 24;
        Size = Read(optional + 56);
        Base = Win.VirtualAlloc(0, (nuint)Size, 0x3000, 0x40);
        if (Base == 0) throw new OutOfMemoryException();
        int table = optional + BitConverter.ToUInt16(bytes, pe + 20);
        for (int i = 0; i < BitConverter.ToUInt16(bytes, pe + 6); i++)
        {
            int row = table + 40 * i, length = Read(row + 16);
            if (length > 0) Marshal.Copy(bytes, Read(row + 20), Base + Read(row + 12), length);
        }
        long delta = Base - BitConverter.ToInt64(bytes, optional + 24);
        int reloc = Read(optional + 152), end = reloc + Read(optional + 156);
        while (reloc < end)
        {
            int page = Int(Base + reloc), length = Int(Base + reloc + 4);
            if (length < 8 || reloc + length > end) throw new InvalidDataException("Relocation bounds.");
            for (int p = reloc + 8; p < reloc + length; p += 2)
            {
                ushort entry = (ushort)Marshal.ReadInt16(Base + p);
                if ((entry >> 12) == 10)
                {
                    nint address = Base + page + (entry & 4095);
                    Marshal.WriteInt64(address, Marshal.ReadInt64(address) + delta);
                }
                else if ((entry >> 12) != 0) throw new InvalidDataException("Relocation type.");
            }
            reloc += length;
        }
        // Resolve only OS libraries; game DLL initialization is deliberately not run.
        // An unresolved import remains non-callable and is reported by the fault handler.
        for (int descriptor = Read(optional + 120); Int(Base + descriptor + 12) != 0; descriptor += 20)
        {
            string name = Marshal.PtrToStringAnsi(Base + Int(Base + descriptor + 12))!;
            if (!name.Equals("KERNEL32.dll", StringComparison.OrdinalIgnoreCase)
                && !name.Equals("VCRUNTIME140.dll", StringComparison.OrdinalIgnoreCase)
                && !name.StartsWith("api-ms-win-crt-", StringComparison.OrdinalIgnoreCase)) continue;
            nint library = Win.LoadLibrary(name);
            int names = Int(Base + descriptor), target = Int(Base + descriptor + 16);
            if (names == 0) names = target;
            for (int i = 0; Marshal.ReadInt64(Base + names + i * 8) != 0; i++)
            {
                long entry = Marshal.ReadInt64(Base + names + i * 8);
                if (entry < 0) continue;
                string symbol = Marshal.PtrToStringAnsi(Base + (int)entry + 2)!;
                nint address = Win.GetProcAddress(library, symbol);
                if (address != 0) Marshal.WriteIntPtr(Base + target + i * 8, address);
            }
        }
        tls = Allocate(0x10000);
        nint stackBuffer = Allocate(32 * 1024 * 1024);
        Marshal.WriteIntPtr(tls + 0x20, stackBuffer);
        Marshal.WriteIntPtr(tls + 0x28, stackBuffer);
        Marshal.WriteIntPtr(tls + 0x38, stackBuffer + 32 * 1024 * 1024);
        AllocateCallback allocate = (_, length, _) => Allocate(length);
        FreeCallback free = (_, address, _, _) => Free(address);
        TlsCallback getTls = _ => tls;
        Patch(0x3e71d0, allocate);
        Patch(0x3e7250, free);
        Marshal.WriteIntPtr(Base + 0x6fa268, Keep(getTls));
        // The engine's global allocator mode bypasses its thread-local freelists.
        nint vtable = Allocate(0x100);
        Marshal.WriteIntPtr(vtable + 0x18, Keep(allocate));
        Marshal.WriteIntPtr(vtable + 0x20, Keep(free));
        Marshal.WriteIntPtr(Base + 0x2c49a60, vtable);
        Marshal.WriteInt32(Base + 0x2a49a08, 1);
        nint memoryState = Allocate(0x40);
        Marshal.WriteIntPtr(memoryState, vtable);
        Marshal.WriteInt32(memoryState + 0x10, 1);
        Marshal.WriteIntPtr(Base + 0xad31c8, memoryState);
        FaultCallback fault = pointers =>
        {
            nint record = Marshal.ReadIntPtr(pointers), context = Marshal.ReadIntPtr(pointers + 8);
            uint code = unchecked((uint)Int(record));
            if (code != 0xc0000005 && code != 0x80000003 && code != 0xc000001d) return 0;
            long pc = Marshal.ReadInt64(context + 0xf8);
            Console.Error.WriteLine($"Native fault {code:X8}, RVA {pc - Base:X}, accessed {Marshal.ReadInt64(record + 40):X}");
            foreach (var r in new[] { ("rax",0x78),("rcx",0x80),("rdx",0x88),("rbx",0x90),("rsp",0x98),("rsi",0xa8),("rdi",0xb0),("r8",0xb8) })
                Console.Error.WriteLine($"{r.Item1}={Marshal.ReadInt64(context + r.Item2):X}");
            nint stack = (nint)Marshal.ReadInt64(context + 0x98);
            for (int i = 0; i < 64; i++) {
                long value = Marshal.ReadInt64(stack + i * 8);
                if (value >= Base && value < Base + Size) Console.Error.WriteLine($"stack+{i*8:X}: RVA {value-Base:X}");
            }
            Win.ExitProcess(code);
            return 0;
        };
        exceptionHandler = Win.AddVectoredExceptionHandler(1, Keep(fault));
    }
    internal nint Allocate(int size)
    {
        if (size <= 0 || size > 256 * 1024 * 1024) throw new InvalidDataException($"Native allocation size {size}.");
        nint p = Win.VirtualAlloc(0, (nuint)size, 0x3000, 4);
        if (p == 0) throw new OutOfMemoryException();
        allocations.Add(p);
        return p;
    }
    // Executable host thunks only (the TLS swap around a hosted engine call).
    internal nint AllocateCode(byte[] code)
    {
        nint p = Win.VirtualAlloc(0, (nuint)code.Length, 0x3000, 0x40);
        if (p == 0) throw new OutOfMemoryException();
        allocations.Add(p);
        Marshal.Copy(code, 0, p, code.Length);
        return p;
    }
    void Free(nint p)
    {
        if (p == 0) return;
        if (!allocations.Remove(p)) throw new InvalidDataException("Native allocation ownership.");
        Win.VirtualFree(p, 0, 0x8000);
    }
    nint Keep(Delegate callback) { callbacks.Add(callback); return Marshal.GetFunctionPointerForDelegate(callback); }
    void Patch(int rva, Delegate callback)
    {
        Marshal.Copy(new byte[] { 0x48, 0xb8 }, 0, Base + rva, 2);
        Marshal.WriteIntPtr(Base + rva + 2, Keep(callback));
        Marshal.Copy(new byte[] { 0xff, 0xe0 }, 0, Base + rva + 10, 2);
    }
    internal T Function<T>(int rva) where T : Delegate => Marshal.GetDelegateForFunctionPointer<T>(Base + rva);
    internal static int Int(nint p) => Marshal.ReadInt32(p);
    internal static float Float(nint p) => BitConverter.Int32BitsToSingle(Int(p));
    internal static void Float(nint p, float value) => Marshal.WriteInt32(p, BitConverter.SingleToInt32Bits(value));
    public void Dispose()
    {
        Win.RemoveVectoredExceptionHandler(exceptionHandler);
        foreach (var p in allocations) Win.VirtualFree(p, 0, 0x8000);
        Win.VirtualFree(Base, 0, 0x8000);
        GC.KeepAlive(callbacks);
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint AllocateCallback(nint heap, int size, int category);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void FreeCallback(nint heap, nint address, int size, int category);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint TlsCallback(int index);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate int FaultCallback(nint pointers);
    static class Win
    {
        [DllImport("kernel32.dll")] internal static extern nint VirtualAlloc(nint address, nuint size, uint allocation, uint protection);
        [DllImport("kernel32.dll")] internal static extern bool VirtualFree(nint address, nuint size, uint free);
        [DllImport("kernel32.dll", CharSet=CharSet.Ansi)] internal static extern nint LoadLibrary(string name);
        [DllImport("kernel32.dll", CharSet=CharSet.Ansi)] internal static extern nint GetProcAddress(nint library, string name);
        [DllImport("kernel32.dll")] internal static extern nint AddVectoredExceptionHandler(uint first, nint callback);
        [DllImport("kernel32.dll")] internal static extern uint RemoveVectoredExceptionHandler(nint handler);
        [DllImport("kernel32.dll")] internal static extern void ExitProcess(uint code);
    }
}
