// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;

// The packaged renderer identifies an object material by the exact model tag
// and the material's authored basename. A model can contain many uninstantiated
// customization slots; a model-tag-only closure would still export those.
internal sealed class ObjectMaterialCatalog
{
    internal sealed record MaterialReference(int Id, string Name, string Group);
    internal sealed record SourceModel(string Tag, IReadOnlyList<MaterialReference> Materials);
    internal sealed record Selection(string Sha256, int Models, int MatchedModels,
        int SceneMaterials, HashSet<int> MaterialIds);

    readonly Dictionary<string, HashSet<string>> models;
    readonly string sha256;

    ObjectMaterialCatalog(Dictionary<string, HashSet<string>> models, string sha256)
    {
        this.models = models;
        this.sha256 = sha256;
    }

    internal static ObjectMaterialCatalog Load(string path)
    {
        var bytes = File.ReadAllBytes(path);
        using var document = JsonDocument.Parse(bytes);
        var root = document.RootElement;
        if (root.GetProperty("schema").GetString() != "mcc-object-material-catalog/v1")
            throw new InvalidDataException("Unsupported packaged object material catalog");
        var models = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        foreach (var model in root.GetProperty("models").EnumerateArray())
        {
            var tag = model.GetProperty("tag").GetString();
            if (string.IsNullOrEmpty(tag)) throw new InvalidDataException("Object material catalog model tag missing");
            // Packaging uses URL-style separators. Source tags and the runtime
            // bridge use Halo's backslashes; case and material names stay exact.
            tag = tag.Replace('/', '\\');
            if (!models.TryGetValue(tag, out var names)) models.Add(tag, names = new(StringComparer.Ordinal));
            foreach (var material in model.GetProperty("materials").EnumerateArray())
            {
                var name = material.GetString();
                if (string.IsNullOrEmpty(name) || name.Contains('\\') || name.Contains('/'))
                    throw new InvalidDataException("Object material catalog requires authored material basenames");
                names.Add(name);
            }
        }
        if (models.Count == 0) throw new InvalidDataException("Packaged object material catalog is empty");
        return new(models, Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant());
    }

    internal Selection Select(IEnumerable<SourceModel> sourceModels, IEnumerable<int> sceneMaterials)
    {
        // The catalog spans every packaged map and variant. A model absent from
        // this map cannot bind here; a missing name on a present model is an
        // identity disagreement and must not silently remove a used material.
        var sceneIds = sceneMaterials.ToHashSet();
        var selected = new HashSet<int>(sceneIds);
        var matched = 0;
        foreach (var source in sourceModels)
        {
            if (!models.TryGetValue(source.Tag, out var requiredNames)) continue;
            matched++;
            var names = source.Materials.GroupBy(reference => reference.Name.Split('\\').Last(), StringComparer.Ordinal)
                .ToDictionary(group => group.Key, group => group.ToArray(), StringComparer.Ordinal);
            foreach (var name in requiredNames)
            {
                if (!names.TryGetValue(name, out var references))
                    throw new InvalidDataException($"Packaged object material catalog does not match source model '{source.Tag}': material '{name}' absent");
                // Preserve all authored candidates for an ambiguous basename.
                // The existing runtime lookup continues to reject ambiguity.
                foreach (var reference in references) selected.Add(reference.Id);
            }
        }
        return new(sha256, models.Count, matched, sceneIds.Count, selected);
    }
}
