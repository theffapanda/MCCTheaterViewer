// First-person hands and weapon clips of the watched player's species.
//
// halo3.dll draws the hands of the player's representation (globals player representation "first
// person hands"; MP species 0 -> chief_multiplayer, 1 -> elite_multiplayer, 0E5ECC) and poses hands
// and weapon with the weapon tag's first-person block of that representation ("first person"[0]
// objects\characters\masterchief\fp\weapons\..., [1] objects\characters\dervish\fp\weapons\...).
// The weapon bundles carry block 0; tools/build-elite-first-person.mjs exports block 1 and the
// Elite hands (first-person-species-index.json).
const CLIP_PREFIX = 'first_person ';

// The animation bundle an Elite's first-person library is built from: the weapon's own bundle with
// every first_person clip taken from the Elite graph. A clip the Elite graph lacks plays the clip
// the exporter named for it (standIns); one with no counterpart holds the Elite idle, never the
// Spartan clip, whose arms are another skeleton.
export function speciesAnimationData(data, speciesClips) {
 if (speciesClips?.schema !== 'halo3-first-person-species-clips/v1') throw Error('First-person species clip schema mismatch');
 const own = speciesClips.clips, clips = { ...data.clips }, held = [];
 // Some graphs name their idle "idle var1" (the profile aliases it).
 const idle = own[CLIP_PREFIX + 'idle.JMM'] ?? Object.values(own).find(clip => /^first_person idle( var\d+)?\.JMM$/.test(clip.name)) ?? null;
 for (const name of Object.keys(clips)) {
  if (!name.startsWith(CLIP_PREFIX)) continue;
  const clip = own[name] ?? own[speciesClips.standIns?.[name]] ?? null;
  if (clip) clips[name] = clip.name === name ? clip : { ...clip, name };
  else if (idle && !name.endsWith('.JMO')) { clips[name] = { ...idle, name }; held.push(name); }
  else { delete clips[name]; held.push(name); }
 }
 const next = { ...data, clips, speciesFirstPerson: { species: speciesClips.species, graphTag: speciesClips.source?.graphTag ?? null, held } };
 // The loaded-rounds layer evaluates on the pose's own skeleton.
 if (data.nativeAmmunition) { if (speciesClips.nativeAmmunition) next.nativeAmmunition = speciesClips.nativeAmmunition; else delete next.nativeAmmunition; }
 return next;
}

// species: the film appearance model (armor.js recordedAppearance: 0 Spartan, 1 Elite).
export const SPECIES_NAMES = Object.freeze({ 1: 'elite' });

// Loads the species routes of the given weapon profiles. Returns null when the archive carries no
// index; a profile without a route keeps the weapon bundle's own hands and clips.
export async function loadSpeciesFirstPerson(load, profiles, speciesName) {
 const index = await load('first-person-species-index.json').catch(() => null), route = index?.species?.[speciesName];
 if (!route) return null;
 if (index.schema !== 'halo3-first-person-species/v1') throw Error('First-person species index schema mismatch');
 const hands = await load(route.hands);
 if (hands?.schema !== 'halo3-first-person-hands/v1' || hands.tag !== route.handsTag) throw Error('First-person hands identity mismatch');
 const files = new Map(), result = new Map();
 for (const profile of profiles) {
  const entry = route.profiles?.[profile.id]; if (!entry) continue;
  if (!files.has(entry.clips)) files.set(entry.clips, load(entry.clips));
  result.set(profile.id, { clips: await files.get(entry.clips), firstPerson: entry.firstPerson ?? null });
 }
 return { species: speciesName, hands, profiles: result };
}
