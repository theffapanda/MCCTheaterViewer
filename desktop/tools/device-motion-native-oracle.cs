// Windows-only test oracle: executes ONLY the recovered, pure scalar motor
// instruction range in a private test process. It never loads/patches MCC.
// Caller supplies a hash-validated image with local constant/sqrt relocations.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
class Oracle {
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr VirtualAlloc(IntPtr address,nuint size,uint allocation,uint protection);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool VirtualProtect(IntPtr address,nuint size,uint protection,out uint old);
 [DllImport("kernel32.dll")] static extern bool VirtualFree(IntPtr address,nuint size,uint type);
 [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate byte Motor(ref float position,ref float velocity,float target,float dt,float acceleration,float speed,float lower,float upper,byte wrap);
 static void Main(string[] args){
  var code=File.ReadAllBytes(args[0]);var ptr=VirtualAlloc(IntPtr.Zero,(nuint)code.Length,0x3000,4);
  if(ptr==IntPtr.Zero)throw new Exception("VirtualAlloc failed");
  try{Marshal.Copy(code,0,ptr,code.Length);if(!VirtualProtect(ptr,(nuint)code.Length,0x20,out _))throw new Exception("VirtualProtect failed");
   var call=Marshal.GetDelegateForFunctionPointer<Motor>(ptr);
   string? line;while((line=Console.ReadLine())!=null){var a=JsonSerializer.Deserialize<float[]>(line)!;float p=a[0],v=a[1];var arrived=call(ref p,ref v,a[2],a[3],a[4],a[5],a[6],a[7],(byte)a[8]);Console.WriteLine(JsonSerializer.Serialize(new[]{BitConverter.SingleToInt32Bits(p),BitConverter.SingleToInt32Bits(v),(int)arrived}));}
  }finally{VirtualFree(ptr,0,0x8000);}
 }
}
