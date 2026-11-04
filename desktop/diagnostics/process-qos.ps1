param([Parameter(Mandatory=$true)][int]$ViewerProcessId,[Parameter(Mandatory=$true)][string]$LogPath,[switch]$High)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PlaybackQoS {
 [StructLayout(LayoutKind.Sequential)] public struct State { public uint Version,ControlMask,StateMask; }
 [DllImport("kernel32.dll",SetLastError=true)] public static extern IntPtr OpenProcess(uint access,bool inherit,int id);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool GetProcessInformation(IntPtr process,int kind,ref State state,uint size);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool SetProcessInformation(IntPtr process,int kind,ref State state,uint size);
 [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
}
'@
$root=Get-CimInstance Win32_Process -Filter "ProcessId=$ViewerProcessId"
if(!$root -or $root.Name -ne 'MCCTheaterViewer.Beta.exe' -or $root.ExecutablePath -notlike '*\.local-smoke\*' -or $root.CommandLine -notlike '*--focused-smoke-report*'){throw 'QoS probe requires the owned scratch benchmark viewer'}
$seen=@{}
while(Get-Process -Id $ViewerProcessId -ErrorAction SilentlyContinue){
 $processes=Get-CimInstance Win32_Process
 $owned=[System.Collections.Generic.HashSet[int]]::new();[void]$owned.Add($ViewerProcessId)
 do{$changed=$false;foreach($p in $processes){if($owned.Contains([int]$p.ParentProcessId) -and $owned.Add([int]$p.ProcessId)){$changed=$true}}}while($changed)
 foreach($p in $processes){
  if(!$owned.Contains([int]$p.ProcessId)){continue}
  $handle=[PlaybackQoS]::OpenProcess(0x1200,$false,[int]$p.ProcessId);if($handle -eq [IntPtr]::Zero){continue}
  try{
   $state=[PlaybackQoS+State]::new();$state.Version=1
   if(![PlaybackQoS]::GetProcessInformation($handle,4,[ref]$state,12)){continue}
   $key="$($state.ControlMask):$($state.StateMask)";if($seen[[int]$p.ProcessId] -eq $key){continue}
   $row=[ordered]@{pid=[int]$p.ProcessId;name=$p.Name;control=$state.ControlMask;state=$state.StateMask;highRequested=[bool]$High}
   if($High){$state.ControlMask=$state.ControlMask -bor 1;$state.StateMask=$state.StateMask -band 0xFFFFFFFE;$row.applied=[PlaybackQoS]::SetProcessInformation($handle,4,[ref]$state,12)}
   $seen[[int]$p.ProcessId]="$($state.ControlMask):$($state.StateMask)"
   $row | ConvertTo-Json -Compress | Add-Content -LiteralPath $LogPath
  }finally{[void][PlaybackQoS]::CloseHandle($handle)}
 }
 Start-Sleep -Seconds 2
}
