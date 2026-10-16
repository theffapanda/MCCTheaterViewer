using System.Runtime.InteropServices;

internal sealed class NativeWorld
{
    readonly NativeImage image;
    internal readonly nint Address;
    readonly nint removalResult;
    internal void AddBody(nint body) => image.Function<Add>(0x40c080)(Address, body, 1);
    internal void AddConstraint(nint constraint)=>image.Function<Constraint>(0x40cc10)(Address,constraint);
    internal void RemoveConstraint(nint constraint)=>image.Function<Remove>(0x40cda0)(Address,removalResult,constraint);
    internal void RemoveBody(nint body) => image.Function<Remove>(0x40c7f0)(Address,removalResult,body);
    internal int Step(float delta)
    {
        nint simulation = Marshal.ReadIntPtr(Address + 0x10);
        return image.Function<Advance>(0x41f9b0)(simulation, delta);
    }
    internal NativeWorld(NativeImage image, int tickRate,bool corpseGroups=false)
    {
        if (tickRate < 30 || tickRate > short.MaxValue) throw new ArgumentOutOfRangeException(nameof(tickRate));
        this.image = image;
        removalResult=image.Allocate(8);
        nint info = image.Allocate(0xe0);
        // Game world configuration at 14253C; constants come from the pinned image.
        // Game applies gravity per body before stepping; the Havok world gravity is zero.
        void I(int offset, int value) => Marshal.WriteInt32(info + offset, value);
        void B(int offset, byte value) => Marshal.WriteByte(info + offset, value);
        void F(int offset, float value) => NativeImage.Float(info + offset, value);
        void Constant(int offset, int rva) => I(offset, NativeImage.Int(image.Base + rva));
        Marshal.WriteIntPtr(info, image.Base + 0x794830);
        if(corpseGroups){
            // Native hkGroupFilter initialization. 3F5180 disables identical
            // nonzero system groups with subsystem/exclusion zero. Layer masks
            // remain enabled so the authored map (system group zero) collides.
            nint filter=image.Allocate(0x100);image.Function<InitializeFilter>(0x3f5090)(filter);
            for(int i=0;i<32;i++)Marshal.WriteInt32(filter+0x34+i*4,-1);
            // 40F157 copies cinfo+58 to world+B0 (collision filter).
            // cinfo+60/world+C0 is the separate convex-list filter.
            Marshal.WriteIntPtr(info+0x58,filter);
        }
        I(0x20, 1024); Constant(0x24, 0x847578); B(0x28, 3);
        for (int i = 0; i < 4; i++) { Constant(0x30 + i * 4, 0x847bf0 + i * 4); Constant(0x40 + i * 4, 0x847ba0 + i * 4); }
        float rateScale = 1f / (tickRate / 30);
        F(0x50, NativeImage.Float(image.Base + 0x84ad38) * rateScale);
        Constant(0x68, 0x84ad64); I(0x6c, 250); F(0x70, 1f / tickRate);
        B(0x84, 2); Constant(0x88, 0x846c20); Constant(0x8c, 0x846e40);
        I(0x90, 8); I(0x94, 1); Constant(0x9c, 0x846d14); Constant(0xa0, 0x846da4);
        B(0xa5, Marshal.ReadByte(image.Base + 0x84ad55)); Constant(0xa8, 0x84ad3c);
        I(0xac, 20); F(0xb0, .1f); F(0xb4, 1);
        F(0xc0, NativeImage.Float(image.Base + 0x84ad50) * rateScale);
        Constant(0xc4, 0x846bc8); B(0xc8, 1); B(0xc9, 2); B(0xca, 1);
        I(0xcc, 64); B(0xd0, 1); Constant(0xd4, 0x84692c);
        Address = image.Allocate(0x3c0);
        Console.Error.WriteLine("Creating native collision world.");
        image.Function<Create>(0x40e370)(Address, info, 0);
        Console.Error.WriteLine("Registering native collision agents.");
        nint dispatcher = Marshal.ReadIntPtr(Address + 0xb8);
        image.Function<RegisterShape>(0x3ef620)(dispatcher, 30, 1);
        image.Function<Register>(0x3efeb0)(dispatcher);
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Create(nint self, nint info, int flags);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void InitializeFilter(nint self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Register(nint self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void RegisterShape(nint self, int shape, int alternate);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Add(nint self, nint body, int activation);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate int Advance(nint self, float delta);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Remove(nint self,nint result,nint body);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Constraint(nint self,nint constraint);
}
