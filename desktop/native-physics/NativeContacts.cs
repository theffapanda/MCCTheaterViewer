using System.Runtime.InteropServices;

// Observes the original manager callbacks without changing acceptance, response,
// material properties, contact IDs, or callback timing.
internal sealed class NativeContacts
{
    readonly NativeImage image;
    readonly Dictionary<(nint manager, ushort id), Contact> live = new();
    long nextIdentity;
    readonly List<object> events = new();
    readonly Callback created, confirmed, removed, processed;
    readonly nint listener;
    internal NativeContacts(NativeImage image)
    {
        this.image = image;
        nint vtable = image.Allocate(32);
        listener = image.Allocate(8);
        Marshal.WriteIntPtr(listener, vtable);
        created = (_, ev) => {
            // 41CC60 emits persistent additions with type 1. TOI additions
            // have a different tail layout and no persistent contact ID.
            if(NativeImage.Int(ev+0x10)!=1) { events.Add(new {kind="toi"}); return; }
            ushort id = (ushort)Marshal.ReadInt16(ev + 0x58);
            nint manager = Marshal.ReadIntPtr(ev + 0x40);
            var contact = new Contact(manager, id, Owner(Marshal.ReadIntPtr(ev)), Owner(Marshal.ReadIntPtr(ev + 8)),++nextIdentity);
            contact.ShapeKeysA=ShapeKeys(Marshal.ReadIntPtr(ev));contact.ShapeKeysB=ShapeKeys(Marshal.ReadIntPtr(ev+8));
            contact.Read(Marshal.ReadIntPtr(ev + 0x20));
            live.TryAdd((manager, id), contact);
            events.Add(new { kind = "add", id });
        };
        confirmed = (_, ev) => { events.Add(new { kind = "confirmed" }); };
        removed = (_, ev) => {
            ushort id = (ushort)Marshal.ReadInt16(ev);
            // Original 41D040 builds the removal event with manager at +28.
            nint manager = Marshal.ReadIntPtr(ev + 0x28);
            live.Remove((manager, id));
            events.Add(new { kind = "remove", id });
        };
        processed = (_, ev) => {
            nint a = Owner(Marshal.ReadIntPtr(ev)), b = Owner(Marshal.ReadIntPtr(ev + 8));
            nint output = Marshal.ReadIntPtr(ev + 0x18), end = Marshal.ReadIntPtr(output);
            for (nint p = output + 16; p < end; p += 48) {
                ushort id = (ushort)NativeImage.Int(p + 32);
                foreach (var c in live.Values.Where(c => c.Id == id && c.A == a && c.B == b)) {
                    nint previous = image.Function<GetPoint>(0x41d1d0)(c.Manager, id);
                    c.Read(p);
                    c.PreviousDistance = NativeImage.Float(previous + 28);
                }
            }
            events.Add(new { kind = "process" });
        };
        var callbacks = new[] { created, confirmed, removed, processed };
        for (int i = 0; i < callbacks.Length; i++) Marshal.WriteIntPtr(vtable + i * 8, Marshal.GetFunctionPointerForDelegate(callbacks[i]));
    }
    internal void Attach(NativeBody body)
    {
        if (Marshal.ReadInt16(body.Address + 0x238) != 0) throw new InvalidOperationException("Body already has listeners.");
        nint list = image.Allocate(8);
        Marshal.WriteIntPtr(list, listener);
        Marshal.WriteIntPtr(body.Address + 0x230, list);
        Marshal.WriteInt32(body.Address + 0x238, unchecked((int)0x80010001));
    }
    internal object Snapshot(NativeBody body)
    {
        var value = new {
            events = events.ToArray(),
            contacts = live.Values.Where(c => c.A == body.Address || c.B == body.Address).Select(c => new {
                identity=c.Identity,id = c.Id, point = c.Point, normal = c.Normal, distance = c.Distance,
                previousDistance = c.PreviousDistance,
                shapeKeysA=c.ShapeKeysA,shapeKeysB=c.ShapeKeysB,
                bodyIsA = c.A == body.Address
            }).ToArray()
        };
        return value;
    }
    internal void ClearEvents()=>events.Clear();
    internal void KeepAlive() { GC.KeepAlive(created); GC.KeepAlive(confirmed); GC.KeepAlive(removed); GC.KeepAlive(processed); }
    static nint Owner(nint collidable) {
        for (nint parent = Marshal.ReadIntPtr(collidable + 0x18); parent != 0; parent = Marshal.ReadIntPtr(collidable + 0x18)) collidable = parent;
        return collidable + unchecked((sbyte)Marshal.ReadByte(collidable + 0x20));
    }
    static uint[] ShapeKeys(nint collidable) {
        var keys=new List<uint>();
        while(Marshal.ReadIntPtr(collidable+0x18)!=0) {
            if(keys.Count>=16)throw new InvalidDataException("Native shape hierarchy depth.");
            keys.Add(unchecked((uint)NativeImage.Int(collidable+8)));
            collidable=Marshal.ReadIntPtr(collidable+0x18);
        }
        return keys.ToArray();
    }
    sealed class Contact(nint manager, ushort id, nint a, nint b,long identity)
    {
        internal readonly long Identity=identity;
        internal uint[] ShapeKeysA=[],ShapeKeysB=[];
        internal readonly nint Manager = manager, A = a, B = b;
        internal readonly ushort Id = id;
        internal float[] Point = [], Normal = [];
        internal float Distance, PreviousDistance;
        internal void Read(nint point) {
            Point = Enumerable.Range(0,3).Select(i => NativeImage.Float(point+i*4)).ToArray();
            Normal = Enumerable.Range(0,3).Select(i => NativeImage.Float(point+16+i*4)).ToArray();
            Distance = NativeImage.Float(point+28);
        }
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Callback(nint self, nint ev);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint GetPoint(nint manager, ushort id);
}
