using System.Runtime.InteropServices;

// Persistent corpse contacts use H3's touched-shape material response. Other
// sessions remain observers, and TOI contacts retain the base Havok response,
// matching the type==1 guard in the game's listener at 21D8F4.
internal sealed class NativeContacts
{
    internal const string ResponseModel="h3-surface-material-v1";
    readonly NativeImage image;
    readonly NativeContactMaterials? materials;
    Exception? failure;
    readonly Dictionary<(nint manager, ushort id), Contact> live = new();
    long nextIdentity;
    readonly List<object> events = new();
    readonly Callback created, confirmed, removed, processed;
    readonly nint listener;
    internal NativeContacts(NativeImage image, NativeContactMaterials? materials = null)
    {
        this.image = image;
        this.materials = materials;
        nint vtable = image.Allocate(32);
        listener = image.Allocate(8);
        Marshal.WriteIntPtr(listener, vtable);
        created = (_, ev) => Guard(() => {
            // Retail 21D8F4 leaves contacts rejected by an earlier listener alone.
            if(NativeImage.Int(ev+0x3c)==1)return;
            // 41CC60 emits persistent additions with type 1. TOI additions
            // have a different tail layout and no persistent contact ID.
            if(NativeImage.Int(ev+0x10)!=1) { events.Add(new {kind="toi"}); return; }
            ushort id = (ushort)Marshal.ReadInt16(ev + 0x58);
            nint manager = Marshal.ReadIntPtr(ev + 0x40);
            nint a=Marshal.ReadIntPtr(ev),b=Marshal.ReadIntPtr(ev+8);
            if(!live.TryGetValue((manager,id),out var contact)) {
                contact=new Contact(manager,id,Owner(a),Owner(b),++nextIdentity);
                contact.ShapeKeysA=ShapeKeys(a);contact.ShapeKeysB=ShapeKeys(b);
                contact.MaterialSelection=materials?.Resolve(a,b);
                live.Add((manager,id),contact);
            }
            contact.Read(Marshal.ReadIntPtr(ev + 0x20));
            // 41CC60 exposes hkpContactPointMaterial at event+30, eight bytes
            // into the full properties object. The packed fields are +8/+A
            // from that material pointer, not +10/+12.
            nint material=Marshal.ReadIntPtr(ev+0x30);
            if(materials!=null&&material==0)throw new InvalidDataException("Persistent contact material unavailable.");
            contact.Apply(material-8,"add");
            events.Add(new { kind = "add", id });
        });
        confirmed = (_, ev) => { events.Add(new { kind = "confirmed" }); };
        removed = (_, ev) => Guard(() => {
            ushort id = (ushort)Marshal.ReadInt16(ev);
            // Original 41D040 builds the removal event with manager at +28.
            nint manager = Marshal.ReadIntPtr(ev + 0x28);
            live.Remove((manager, id));
            events.Add(new { kind = "remove", id });
        });
        processed = (_, ev) => Guard(() => {
            nint a = Owner(Marshal.ReadIntPtr(ev)), b = Owner(Marshal.ReadIntPtr(ev + 8));
            nint manager = Marshal.ReadIntPtr(ev + 0x820);
            nint output = Marshal.ReadIntPtr(ev + 0x18), end = Marshal.ReadIntPtr(output);
            for (nint p = output + 16; p < end; p += 48) {
                ushort id = (ushort)NativeImage.Int(p + 32);
                // The process event carries its manager at +820. An id is only
                // meaningful within that manager's current contact lifetime.
                if(!live.TryGetValue((manager,id),out var c)||c.A!=a||c.B!=b)continue;
                nint previous = image.Function<GetPoint>(0x41d1d0)(manager, id);
                c.Read(p);
                c.PreviousDistance = NativeImage.Float(previous + 28);
                // 15E050 obtains current properties through manager+48
                // on every process callback; a contact slot may move.
                c.Apply(Properties(manager,id),"process");
            }
            events.Add(new { kind = "process" });
        });
        var callbacks = new[] { created, confirmed, removed, processed };
        for (int i = 0; i < callbacks.Length; i++) Marshal.WriteIntPtr(vtable + i * 8, Marshal.GetFunctionPointerForDelegate(callbacks[i]));
    }
    // Never unwind a managed exception across a native callback boundary. A
    // failed material selection invalidates this isolated session after Step;
    // no silently substituted coefficients or resulting pose reach the caller.
    void Guard(Action callback) { if(failure!=null)return;try{callback();}catch(Exception error){failure=error;} }
    internal void ThrowIfFailed() { if(failure!=null)throw new InvalidDataException("Native contact response failed: "+failure.Message,failure); }
    static nint Properties(nint manager,ushort id) => Marshal.GetDelegateForFunctionPointer<GetPoint>(Marshal.ReadIntPtr(Marshal.ReadIntPtr(manager)+0x48))(manager,id);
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
                bodyIsA = c.A == body.Address,
                response = c.MaterialSelection==null?null:c.Response(Properties(c.Manager,c.Id))
            }).ToArray()
        };
        return value;
    }
    internal int Count(NativeBody body) => live.Values.Count(c => c.A == body.Address || c.B == body.Address);
    // Live persistent contacts of one body, for hosting the engine's own
    // character contact list (ground probe).
    internal IEnumerable<(ushort Id,float[] Point,float[] Normal,float Distance,bool BodyIsA,uint[] OtherKeys)> Live(NativeBody body)
        => live.Values.Where(c => c.A == body.Address || c.B == body.Address)
            .Select(c => (c.Id, c.Point, c.Normal, c.Distance, c.A == body.Address, c.A == body.Address ? c.ShapeKeysB : c.ShapeKeysA));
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
        internal NativeContactResponse? MaterialSelection;
        string? responsePhase;
        internal void Apply(nint properties,string phase) {
            if(MaterialSelection is not {} selected)return;
            if(properties==0)throw new InvalidDataException("Persistent contact properties unavailable.");
            // Retail 15E2C9..15E2EB: float32 multiply, truncate, then store
            // the low ushort/byte. Slip affects friction only.
            Marshal.WriteInt16(properties+0x10,unchecked((short)(int)((selected.Slip?0f:selected.CombinedFriction)*256f)));
            Marshal.WriteByte(properties+0x12,unchecked((byte)(int)(selected.CombinedRestitution*128f)));
            responsePhase=phase;
        }
        internal object? Response(nint properties) => MaterialSelection is not {} selected?null:new {
            model=ResponseModel,phase=responsePhase,selection=selected,
            packedFriction=unchecked((ushort)Marshal.ReadInt16(properties+0x10)),
            packedRestitution=Marshal.ReadByte(properties+0x12)
        };
        internal void Read(nint point) {
            Point = Enumerable.Range(0,3).Select(i => NativeImage.Float(point+i*4)).ToArray();
            Normal = Enumerable.Range(0,3).Select(i => NativeImage.Float(point+16+i*4)).ToArray();
            Distance = NativeImage.Float(point+28);
        }
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Callback(nint self, nint ev);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint GetPoint(nint manager, ushort id);
}
