using System.Runtime.InteropServices;

// Native overlap callbacks, with game-style reference-counted membership.
// The game acceptance filter (1693F8) and power/trigger consumers are not
// reproduced: callers must explicitly select observation-only semantics.
internal sealed class NativePhantoms
{
    readonly NativeImage image;
    readonly Callback enter,leave;
    readonly Dictionary<nint,(int Tag,int Index)> sources=new();
    readonly Dictionary<nint,string> owners=new();
    readonly Dictionary<(int Tag,int Index,string Owner,string Other),int> live=new();
    readonly List<object> events=new();
    readonly nint vtable;
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Callback(nint self,nint a,nint b);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Init(nint self);
    internal NativePhantoms(NativeImage image){
        this.image=image;vtable=image.Allocate(80);
        // 3FD7B5/3FD84E call shape virtuals +40/+48. Base is 7955A8,
        // not the interior no-op at 7955B8.
        for(int i=0;i<10;i++)Marshal.WriteIntPtr(vtable+i*8,Marshal.ReadIntPtr(image.Base+0x7955a8+i*8));
        enter=(self,a,b)=>Observe(self,a,b,true);leave=(self,a,b)=>Observe(self,a,b,false);
        Marshal.WriteIntPtr(vtable+0x40,Marshal.GetFunctionPointerForDelegate(enter));
        Marshal.WriteIntPtr(vtable+0x48,Marshal.GetFunctionPointerForDelegate(leave));
    }
    internal nint Create(int tag,int index,nint child){
        nint wrapper=image.Allocate(0x38),callback=image.Allocate(0x20);
        image.Function<Init>(0x16ea1c)(wrapper);
        Marshal.WriteIntPtr(wrapper+0x20,child);Marshal.WriteIntPtr(wrapper+0x30,callback);
        Marshal.WriteIntPtr(callback,vtable);Marshal.WriteInt16(callback+0xa,1);
        Marshal.WriteInt32(callback+0x18,29);Marshal.WriteInt32(callback+0x10,index);
        sources.Add(callback,(tag,index));return wrapper;
    }
    internal void Register(NativeBody body,string lifetime)=>owners.Add(body.Address,lifetime);
    internal void Remove(NativeBody body){
        if(!owners.Remove(body.Address,out var id))return;
        foreach(var key in live.Keys.Where(k=>k.Owner==id||k.Other==id).ToArray()){live.Remove(key);events.Add(new {kind="lifetime-remove",sourceTag=key.Tag,phantomIndex=key.Index,owner=key.Owner,other=key.Other});}
    }
    static nint Owner(nint collidable){
        for(int i=0;i<32;i++){nint parent=Marshal.ReadIntPtr(collidable+0x18);if(parent==0)return collidable+unchecked((sbyte)Marshal.ReadByte(collidable+0x20));collidable=parent;}return 0;
    }
    void Observe(nint self,nint a,nint b,bool added){
        // Never throw through the native solver callback stack.
        if(!sources.TryGetValue(self,out var source)||!owners.TryGetValue(Owner(a),out var owner)||!owners.TryGetValue(Owner(b),out var other)||owner==other)return;
        var key=(source.Tag,source.Index,owner,other);int count=live.GetValueOrDefault(key);
        if(added){live[key]=++count;}else if(count>0){if(--count==0)live.Remove(key);else live[key]=count;}else return;
        events.Add(new {kind=added?"enter":"leave",sourceTag=source.Tag,phantomIndex=source.Index,owner,other,references=count});
    }
    internal object Snapshot()=>new {semantics="native-overlap-observation; game acceptance and power/trigger effects unsupported",events=events.ToArray(),memberships=live.Select(r=>new {sourceTag=r.Key.Tag,phantomIndex=r.Key.Index,owner=r.Key.Owner,other=r.Key.Other,references=r.Value}).ToArray()};
    internal void Clear()=>events.Clear();
    internal void KeepAlive(){GC.KeepAlive(enter);GC.KeepAlive(leave);}
}
