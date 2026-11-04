// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC weapon firing definitions (weapon-state.json weapons[tag].fire), consumed by
// desktop/web/slice/recorder-fire-simulation.js. Raw cache offsets read by retail halo3.dll
// (sha256 b209d845...efb63):
//  * weapon def +0x18C flags (0x18036590C), +0x394 rate-of-fire age penalty (0x1803654D7),
//    +0x3E6 weapon type (0x180368024, 0x180365BAB), +0x3E8 tracking type (0x1803610A4),
//    +0x424 magazines (stride 0x80: +0 flags, +0xA rounds loaded max, +0x14 rounds reloaded;
//    0x18036606C), +0x430 triggers (stride 0x90), +0x43C barrels (stride 0x134).
//  * trigger +0 flags, +4 input, +6 behavior (switch 0x1803609C2), +8 primary barrel,
//    +0xA secondary barrel, +0xC prediction, +0x10 autofire time, +0x14 autofire throw,
//    +0x18 secondary action, +0x1A primary action, +0x1C charging time, +0x20 charged time,
//    +0x24 overcharged action, +0x26 cancelled trigger throw, +0x2C spew time (discharge
//    0x180366484 -> trigger state 4), +0x60 charged drain rate (charged state 0x180360671),
//    +0x84 lock-on hold time (0x180367A68 -> state 6), +0x88 lock-on acquire time (0x180367B34 ->
//    state 5), +0x8C lock-on grace time (latch-rocketlauncher 0x180360B8A).
//  * barrel +0xE8 age generated per round (multiplayer), +0xEC CAMPAIGN age generated per round
//    (fire 0x1803672DA..0x180367348 -> age add 0x180364C44).
//  * barrel +0 flags, +4/+8 rounds per second (gate 0x1803653C0), +0x1C/+0x1E shots per fire,
//    +0x20 fire recovery time, +0x24 soft recovery fraction (0x180367E20, 0x180368050),
//    +0x28 magazine, +0x2A rounds per shot, +0x2C minimum rounds loaded (0x18036590C,
//    0x180366858), +0xE4 heat per round, +0x118/+0x11C runtime rate-of-fire acceleration /
//    deceleration rate (0x18036130A, 0x180361577; cache values, e.g. 30 for a 0 s tag time).
//  * projectile origin (barrel fire 0x1803683A0 -> 0x1803524B0): barrel +0x30 optional marker
//    name (0x180364790; empty selects engine string id 0xD4/0xD5 by barrel index), barrel
//    +0x88 first person offset block (12-byte vectors, element = dual-wield index; 0x180368AAD),
//    unit def +0xF8 flags (bit 2 "fires from camera", 0x180368A8E).
using Reclaimer.Blam.Common;
using Reclaimer.IO;

internal static class WeaponFireAssets
{
    // weapon tag index -> fire definition; tag indices match TagTool's CachedTag.Index.
    public static Dictionary<int, object> Read(string map, List<string> warnings)
    {
        var result = new Dictionary<int, object>();
        var cache = CacheFactory.ReadCacheFile(map);
        if (!cache.Metadata.IsMcc || cache.CacheType < CacheType.MccHalo3U4) { warnings.Add("WeaponFire: unsupported cache layout"); return result; }
        foreach (var tag in cache.TagIndex.Where(t => t.ClassCode == "weap"))
        {
            try
            {
                var w = tag.ReadMetadata<FireWeaponDefinition>();
                result[tag.Id] = new
                {
                    flags = w.Flags, ageRateOfFirePenalty = w.AgeRateOfFirePenalty, weaponType = (int)w.WeaponType, trackingType = (int)w.TrackingType,
                graphWeaponClass = w.GraphWeaponClass, graphWeaponName = w.GraphWeaponName,
                    magazines = w.Magazines.Select(m => new { flags = m.Flags, roundsLoadedMaximum = (int)m.RoundsLoadedMaximum, roundsReloaded = (int)m.RoundsReloaded }).ToArray(),
                    triggers = w.Triggers.Select(t => new
                    {
                        flags = t.Flags, input = (int)t.Input, behavior = (int)t.Behavior, primaryBarrel = (int)t.PrimaryBarrel, secondaryBarrel = (int)t.SecondaryBarrel,
                        prediction = (int)t.Prediction, autofireTime = t.AutofireTime, autofireThrow = t.AutofireThrow, secondaryAction = (int)t.SecondaryAction,
                        primaryAction = (int)t.PrimaryAction, chargingTime = t.ChargingTime, chargedTime = t.ChargedTime, overchargedAction = (int)t.OverchargedAction,
                        cancelledTriggerThrow = (int)t.CancelledTriggerThrow, spewTime = t.SpewTime, chargedDrainRate = t.ChargedDrainRate,
                        lockOnHoldTime = t.LockOnHoldTime, lockOnAcquireTime = t.LockOnAcquireTime, lockOnGraceTime = t.LockOnGraceTime
                    }).ToArray(),
                    barrels = w.Barrels.Select(b => new
                    {
                        flags = b.Flags, roundsPerSecond = new[] { b.RoundsPerSecondLower, b.RoundsPerSecondUpper }, shotsPerFire = new[] { (int)b.ShotsPerFireLower, (int)b.ShotsPerFireUpper },
                        fireRecoveryTime = b.FireRecoveryTime, softRecoveryFraction = b.SoftRecoveryFraction, magazine = (int)b.Magazine, roundsPerShot = (int)b.RoundsPerShot,
                        minimumRoundsLoaded = (int)b.MinimumRoundsLoaded, heatGeneratedPerRound = b.HeatGeneratedPerRound,
                        ageGeneratedPerRound = b.AgeGeneratedPerRound, campaignAgeGeneratedPerRound = b.CampaignAgeGeneratedPerRound,
                        runtimeRateOfFireAcceleration = b.RuntimeRateOfFireAcceleration, runtimeRateOfFireDeceleration = b.RuntimeRateOfFireDeceleration,
                        markerNameId = b.MarkerNameId, markerName = MarkerName(cache, b.MarkerNameId),
                        firstPersonOffsets = b.FirstPersonOffsets.Select(o => new[] { o.X, o.Y, o.Z }).ToArray()
                    }).ToArray()
                };
            }
            catch (Exception e) { warnings.Add("WeaponFire: " + tag.TagName + ": " + e.Message); }
        }
        return result;
    }
    // 0x180364790 keeps the barrel name only when it is neither 0 nor -1.
    static string? MarkerName(ICacheFile cache, int id) => id == 0 || id == -1 ? null : cache.StringIndex.TryGetValue(id, out var name) ? name : null;

    // unit tag index -> {tag, group, flags} for bipeds and vehicles (unit def +0xF8).
    public static Dictionary<int, object> ReadUnits(string map, List<string> warnings)
    {
        var result = new Dictionary<int, object>();
        var cache = CacheFactory.ReadCacheFile(map);
        if (!cache.Metadata.IsMcc || cache.CacheType < CacheType.MccHalo3U4) { warnings.Add("UnitFire: unsupported cache layout"); return result; }
        foreach (var tag in cache.TagIndex.Where(t => t.ClassCode == "bipd" || t.ClassCode == "vehi"))
        {
            try { result[tag.Id] = new { tag = tag.TagName, group = tag.ClassCode, flags = tag.ReadMetadata<FireUnitDefinition>().Flags }; }
            catch (Exception e) { warnings.Add("UnitFire: " + tag.TagName + ": " + e.Message); }
        }
        return result;
    }
}

internal class FireUnitDefinition
{
    [Offset(0xF8)] public uint Flags { get; set; }
}
[FixedSize(0xC)]
internal class FireFirstPersonOffset
{
    [Offset(0)] public float X { get; set; }
    [Offset(4)] public float Y { get; set; }
    [Offset(8)] public float Z { get; set; }
}

internal class FireWeaponDefinition
{
    [Offset(0x18C)] public uint Flags { get; set; }
    [Offset(0x394)] public float AgeRateOfFirePenalty { get; set; }
    // Unit animation graph class/type string ids (0x1803587ED..0x1803587F7 -> 0x180390FF0).
    [Offset(0x3DC)] public uint GraphWeaponClass { get; set; }
    [Offset(0x3E0)] public uint GraphWeaponName { get; set; }
    [Offset(0x3E6)] public short WeaponType { get; set; }
    [Offset(0x3E8)] public short TrackingType { get; set; }
    [Offset(0x424)] public BlockCollection<FireMagazine> Magazines { get; set; } = null!;
    [Offset(0x430)] public BlockCollection<FireTrigger> Triggers { get; set; } = null!;
    [Offset(0x43C)] public BlockCollection<FireBarrel> Barrels { get; set; } = null!;
}
[FixedSize(0x80)]
internal class FireMagazine
{
    [Offset(0)] public int Flags { get; set; }
    [Offset(0xA)] public short RoundsLoadedMaximum { get; set; }
    [Offset(0x14)] public short RoundsReloaded { get; set; }
}
[FixedSize(0x90)]
internal class FireTrigger
{
    [Offset(0)] public uint Flags { get; set; }
    [Offset(4)] public short Input { get; set; }
    [Offset(6)] public short Behavior { get; set; }
    [Offset(8)] public short PrimaryBarrel { get; set; }
    [Offset(0xA)] public short SecondaryBarrel { get; set; }
    [Offset(0xC)] public short Prediction { get; set; }
    [Offset(0x10)] public float AutofireTime { get; set; }
    [Offset(0x14)] public float AutofireThrow { get; set; }
    [Offset(0x18)] public short SecondaryAction { get; set; }
    [Offset(0x1A)] public short PrimaryAction { get; set; }
    [Offset(0x1C)] public float ChargingTime { get; set; }
    [Offset(0x20)] public float ChargedTime { get; set; }
    [Offset(0x24)] public short OverchargedAction { get; set; }
    [Offset(0x26)] public short CancelledTriggerThrow { get; set; }
    [Offset(0x2C)] public float SpewTime { get; set; }
    [Offset(0x60)] public float ChargedDrainRate { get; set; }
    [Offset(0x84)] public float LockOnHoldTime { get; set; }
    [Offset(0x88)] public float LockOnAcquireTime { get; set; }
    [Offset(0x8C)] public float LockOnGraceTime { get; set; }
}
[FixedSize(0x134)]
internal class FireBarrel
{
    [Offset(0)] public uint Flags { get; set; }
    [Offset(4)] public float RoundsPerSecondLower { get; set; }
    [Offset(8)] public float RoundsPerSecondUpper { get; set; }
    [Offset(0x1C)] public short ShotsPerFireLower { get; set; }
    [Offset(0x1E)] public short ShotsPerFireUpper { get; set; }
    [Offset(0x20)] public float FireRecoveryTime { get; set; }
    [Offset(0x24)] public float SoftRecoveryFraction { get; set; }
    [Offset(0x28)] public short Magazine { get; set; }
    [Offset(0x2A)] public short RoundsPerShot { get; set; }
    [Offset(0x2C)] public short MinimumRoundsLoaded { get; set; }
    [Offset(0x30)] public int MarkerNameId { get; set; }
    [Offset(0x88)] public BlockCollection<FireFirstPersonOffset> FirstPersonOffsets { get; set; } = null!;
    [Offset(0xE4)] public float HeatGeneratedPerRound { get; set; }
    [Offset(0xE8)] public float AgeGeneratedPerRound { get; set; }
    [Offset(0xEC)] public float CampaignAgeGeneratedPerRound { get; set; }
    [Offset(0x118)] public float RuntimeRateOfFireAcceleration { get; set; }
    [Offset(0x11C)] public float RuntimeRateOfFireDeceleration { get; set; }
}
