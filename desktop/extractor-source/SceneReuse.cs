// SPDX-License-Identifier: GPL-3.0-or-later
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

// Every converter build has its own scene cache key, yet a rebuild usually
// changes only a few stages. A stage's recipe is the code of every extractor
// type its entry types can reach (see CodeIdentity), the libraries beside the
// extractor, the runtime, and the stage's explicit inputs. An earlier scene of
// the same installed files that recorded the same recipe already holds the
// stage's exact output, so its files are hard-linked into this scene and its
// manifest fragment and warnings are reused. Anything the recipe cannot
// establish runs the stage as before.
internal sealed class SceneReuse
{
    private const string Schema = "mcc-scene-reuse/v1";
    private sealed record Record(string Recipe, string[] Outputs, string[] Warnings, Dictionary<string, (long Bytes, DateTime Modified)> Stamps);
    private readonly string output;
    private readonly string? earlier;
    private readonly JsonDocument? earlierScene;
    private readonly Dictionary<string, long> earlierFiles = new(StringComparer.Ordinal);
    private readonly SortedDictionary<string, Record> stages = new(StringComparer.Ordinal);
    private static string? libraries;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateHardLink(string newFileName, string existingFileName, IntPtr securityAttributes);
    // The host passes only a complete scene it has validated for the same
    // installed map and shared files; the map identity is checked again here.
    public SceneReuse(string output, string? earlierDirectory, string sourceHash)
    {
        this.output = output;
        if (earlierDirectory == null) return;
        try
        {
            earlierDirectory = Path.GetFullPath(earlierDirectory);
            using (var marker = JsonDocument.Parse(File.ReadAllText(Path.Combine(earlierDirectory, "complete.json"))))
            {
                if (marker.RootElement.GetProperty("mapHash").GetString() != sourceHash) throw new InvalidDataException("it was prepared from another map");
                foreach (var file in marker.RootElement.GetProperty("files").EnumerateArray())
                    earlierFiles[file.GetProperty("name").GetString()!] = (long)file.GetProperty("bytes").GetDouble();
            }
            var scene = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(earlierDirectory, "scene.json")));
            if (scene.RootElement.GetProperty("sourceMapHash").GetString() != sourceHash) { scene.Dispose(); throw new InvalidDataException("its scene was prepared from another map"); }
            earlierScene = scene; earlier = earlierDirectory;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException or InvalidDataException or ArgumentException or NotSupportedException)
        { earlierFiles.Clear(); Console.WriteLine("Earlier scene cannot be reused: " + e.Message); }
    }
    // Runs produce() unless an earlier scene recorded this stage with the same
    // recipe. Its values are stored under `properties` in scene.json; warnings
    // the stage adds are recorded so a reused stage reports them in the same
    // place. A stage reads only the installed map files, but may test which
    // earlier outputs exist, so their names are an input as well.
    public object?[] Stage(string name, string[] properties, Type[] code, object?[] inputs, List<string>? warnings, Func<object?[]> produce)
    {
        var before = Snapshot();
        string? recipe = null;
        try { recipe = Recipe(name, code, inputs.Append(before.Keys.Order(StringComparer.Ordinal).ToArray())); }
        catch (Exception e) when (e is not OutOfMemoryException) { Console.WriteLine($"Stage {name} has no reusable recipe: {e.Message}"); }
        if (recipe != null && earlierScene != null && TryReuse(name, properties, recipe, warnings, out var reused)) return reused;
        var warningStart = warnings?.Count ?? 0;
        var value = produce();
        if (value.Length != properties.Length) throw new InvalidOperationException($"Stage {name} produced {value.Length} values for {properties.Length} properties.");
        var after = Snapshot();
        var outputs = after.Keys.Where(file => !before.ContainsKey(file)).OrderBy(file => file, StringComparer.Ordinal).ToArray();
        // A stage that rewrote or removed files it did not create does not own
        // its output, and reusing it would skip those writes.
        var foreign = before.Where(pair => !after.TryGetValue(pair.Key, out var stamp) || stamp != pair.Value).Select(pair => pair.Key).ToArray();
        if (recipe != null && foreign.Length == 0)
            stages[name] = new Record(recipe, outputs, warnings?.Skip(warningStart).ToArray() ?? Array.Empty<string>(), outputs.ToDictionary(file => file, file => after[file], StringComparer.Ordinal));
        else if (recipe != null) Console.WriteLine($"Stage {name} is not reusable: it changed {foreign.Length} files it did not create ({string.Join(", ", foreign.Take(4))}).");
        return value;
    }
    private bool TryReuse(string name, string[] properties, string recipe, List<string>? warnings, out object?[] value)
    {
        value = Array.Empty<object?>();
        var linked = new List<string>();
        try
        {
            var root = earlierScene!.RootElement;
            if (!root.TryGetProperty("sceneReuse", out var manifest) || manifest.GetProperty("schema").GetString() != Schema ||
                !manifest.GetProperty("stages").TryGetProperty(name, out var record) || record.GetProperty("recipe").GetString() != recipe) return false;
            // scene.json is written with default options, so null values are present too.
            var fragments = properties.Select(property => root.GetProperty(property).Clone()).ToArray();
            var outputs = record.GetProperty("outputs").EnumerateArray().Select(file => file.GetString()!).ToArray();
            var reusedWarnings = record.GetProperty("warnings").EnumerateArray().Select(text => text.GetString()!).ToArray();
            foreach (var file in outputs)
            {
                if (!Regex.IsMatch(file, "^[A-Za-z0-9][A-Za-z0-9._-]*$") || !earlierFiles.TryGetValue(file, out var bytes)) throw new InvalidDataException(file + " is not part of the earlier scene");
                var source = Path.Combine(earlier!, file); var info = new FileInfo(source);
                if (!info.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0 || info.Length != bytes) throw new InvalidDataException(file + " changed in the earlier scene");
                var destination = Path.Combine(output, file);
                if (File.Exists(destination)) throw new InvalidDataException(file + " was already written by another stage");
                // Completed scene files are immutable; a link costs no copy. Another
                // volume or the link limit falls back to an ordinary copy.
                if (!CreateHardLink(destination, source, IntPtr.Zero)) File.Copy(source, destination);
                linked.Add(file);
            }
            var now = Snapshot();
            stages[name] = new Record(recipe, outputs, reusedWarnings, outputs.ToDictionary(file => file, file => now[file], StringComparer.Ordinal));
            warnings?.AddRange(reusedWarnings);
            // JSON null is reused as null so the property serialises as before.
            value = fragments.Select(fragment => fragment.ValueKind == JsonValueKind.Null ? null : (object?)fragment).ToArray();
            Console.WriteLine($"Reused {name} from an earlier scene: {outputs.Length} files");
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException or InvalidDataException or ArgumentException)
        {
            // Remove only this scene's names. Never write through a link.
            foreach (var file in linked) File.Delete(Path.Combine(output, file));
            Console.WriteLine($"Stage {name} could not be reused: {e.Message}");
            return false;
        }
    }
    // Later code must not rewrite a stage's files (a reused file is shared with
    // the earlier scene). A stage whose files changed is not recorded, so no
    // later build reuses it.
    public object Manifest()
    {
        var now = Snapshot();
        foreach (var pair in stages.ToArray())
        {
            var changed = pair.Value.Stamps.Where(stamp => !now.TryGetValue(stamp.Key, out var current) || current != stamp.Value).Select(stamp => stamp.Key).ToArray();
            if (changed.Length == 0) continue;
            Console.WriteLine($"Stage {pair.Key} is not reusable: {changed.Length} of its files changed after it finished ({string.Join(", ", changed.Take(4))}).");
            stages.Remove(pair.Key);
        }
        earlierScene?.Dispose();
        return new { schema = Schema, stages = stages.ToDictionary(pair => pair.Key, pair => new { recipe = pair.Value.Recipe, outputs = pair.Value.Outputs, warnings = pair.Value.Warnings }) };
    }
    private Dictionary<string, (long Bytes, DateTime Modified)> Snapshot() =>
        new DirectoryInfo(output).EnumerateFiles().ToDictionary(file => file.Name, file => (file.Length, file.LastWriteTimeUtc), StringComparer.Ordinal);
    private static string Recipe(string name, Type[] code, IEnumerable<object?> inputs)
    {
        var timer = System.Diagnostics.Stopwatch.StartNew();
        var text = new StringBuilder(Schema).Append('\n').Append(name).Append('\n').Append(Libraries()).Append('\n');
        foreach (var input in inputs) text.Append(JsonSerializer.Serialize(input)).Append('\n');
        text.Append(CodeIdentity.Describe(code, out var summary));
        var recipe = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text.ToString()))).ToLowerInvariant();
        Console.WriteLine($"Stage {name} recipe {recipe[..16]}: {summary}, {timer.Elapsed.TotalMilliseconds:0} ms");
        return recipe;
    }
    // Library and runtime code is identified by build, as the scene cache key
    // does: every managed library the extractor references beside it, and every
    // native library there (loaded by name at run time). Unreferenced managed
    // tools packaged in the same directory are not part of any stage.
    private static string Libraries()
    {
        if (libraries != null) return libraries;
        var self = typeof(SceneReuse).Assembly;
        var directory = Path.GetFullPath(AppContext.BaseDirectory);
        var referenced = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var queue = new Queue<Assembly>(); queue.Enqueue(self);
        while (queue.Count > 0)
            foreach (var name in queue.Dequeue().GetReferencedAssemblies())
            {
                if (name.Name == null || !referenced.Add(name.Name)) continue;
                try { var assembly = Assembly.Load(name); if (!assembly.IsDynamic && Path.GetFullPath(assembly.Location).StartsWith(directory, StringComparison.OrdinalIgnoreCase)) queue.Enqueue(assembly); }
                catch (Exception e) when (e is FileNotFoundException or FileLoadException or BadImageFormatException) { }
            }
        var text = new StringBuilder(RuntimeInformation.FrameworkDescription);
        foreach (var assembly in new[] { typeof(object).Assembly, typeof(System.Windows.Media.Imaging.BitmapSource).Assembly, typeof(System.Windows.DependencyObject).Assembly })
            text.Append('\n').Append(assembly.FullName).Append(' ').Append(assembly.ManifestModule.ModuleVersionId);
        foreach (var file in Directory.GetFiles(directory, "*.dll").OrderBy(file => Path.GetFileName(file), StringComparer.OrdinalIgnoreCase))
        {
            string? managed = null;
            try { managed = AssemblyName.GetAssemblyName(file).Name; } catch (BadImageFormatException) { }
            if (managed != null && (!referenced.Contains(managed) || managed == self.GetName().Name)) continue;
            using var stream = File.OpenRead(file);
            text.Append('\n').Append(Path.GetFileName(file).ToLowerInvariant()).Append(' ').Append(Convert.ToHexString(SHA256.HashData(stream)));
        }
        return libraries = text.ToString();
    }
}

// Extractor code by content rather than by build. Each reachable type is
// described by its shape and its methods' IL, with every token resolved to a
// name, string or initialised data. Compiler-generated names that are numbered
// across the whole assembly (anonymous types, <PrivateImplementationDetails>)
// are described by shape and content, so an edit in an unrelated type does not
// change a recipe. Reachability is by type: a type referenced from reachable
// IL (including closures, state machines and anything constructed) is included
// with all of its members and nested types.
internal static class CodeIdentity
{
    private const BindingFlags Declared = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;
    private static readonly Dictionary<short, OpCode> Codes = typeof(OpCodes).GetFields(BindingFlags.Public | BindingFlags.Static)
        .Select(field => (OpCode)field.GetValue(null)!).ToDictionary(code => code.Value);
    public static string Describe(IEnumerable<Type> roots, out string summary)
    {
        var self = typeof(CodeIdentity).Assembly;
        var described = new SortedDictionary<string, string>(StringComparer.Ordinal);
        var shared = new SortedDictionary<string, string>(StringComparer.Ordinal);
        var environment = new SortedDictionary<string, string?>(StringComparer.Ordinal);
        var seen = new HashSet<Type>(); var pending = new Queue<Type>();
        var methods = 0;
        bool Shared(Type type) { for (Type? t = type; t != null; t = t.DeclaringType) if (t.Name == "<PrivateImplementationDetails>") return true; return false; }
        bool Anonymous(Type definition) => definition.Assembly == self && definition.Name.StartsWith("<>f__Anonymous", StringComparison.Ordinal);
        string Name(Type type)
        {
            if (type.IsGenericParameter) return (type.DeclaringMethod != null ? "!!" : "!") + type.GenericParameterPosition;
            if (type.IsArray) return Name(type.GetElementType()!) + "[" + new string(',', type.GetArrayRank() - 1) + "]";
            if (type.IsByRef) return Name(type.GetElementType()!) + "&";
            if (type.IsPointer) return Name(type.GetElementType()!) + "*";
            var definition = type.IsGenericType ? type.GetGenericTypeDefinition() : type;
            var arguments = type.IsGenericType && !type.IsGenericTypeDefinition ? "<" + string.Join(",", type.GetGenericArguments().Select(Name)) + ">" : "";
            if (Anonymous(definition))
            {
                if (!definition.IsSubclassOf(typeof(Delegate))) return "anonymous{" + string.Join(",", definition.GetProperties().Select(property => property.Name)) + "}" + arguments;
                var invoke = definition.GetMethod("Invoke")!;
                return "delegate " + Name(invoke.ReturnType) + "(" + string.Join(",", invoke.GetParameters().Select(parameter => Name(parameter.ParameterType) + (parameter.HasDefaultValue ? "=" + Literal(parameter.RawDefaultValue) : ""))) + ")" + arguments;
            }
            return (definition.DeclaringType != null ? Name(definition.DeclaringType) + "+" + definition.Name : definition.FullName ?? definition.Name) + arguments;
        }
        string Signature(MethodBase method) =>
            (method.IsStatic ? "static " : "") + (method is MethodInfo info ? Name(info.ReturnType) + " " : "") + Name(method.DeclaringType!) + "::" + method.Name +
            (method is MethodInfo { IsGenericMethod: true } generic ? "<" + string.Join(",", generic.GetGenericArguments().Select(Name)) + ">" : "") +
            "(" + string.Join(",", method.GetParameters().Select(parameter => Name(parameter.ParameterType))) + ")";
        string Attributes(IEnumerable<CustomAttributeData> attributes) => string.Join(";", attributes.Select(attribute => attribute.ToString()));
        string Literal(object? value) => value == null ? "null" : value.GetType().Name + ":" + Convert.ToString(value, CultureInfo.InvariantCulture);
        void Reference(Type type)
        {
            while (type.HasElementType) type = type.GetElementType()!;
            if (type.IsGenericParameter) return;
            if (type.IsGenericType && !type.IsGenericTypeDefinition) { foreach (var argument in type.GetGenericArguments()) Reference(argument); type = type.GetGenericTypeDefinition(); }
            // Other assemblies are identified by build (SceneReuse.Libraries). The
            // compiler fixes anonymous types' code from their shape.
            if (type.Assembly != self || Anonymous(type) || Shared(type)) return;
            if (seen.Add(type)) pending.Enqueue(type);
        }
        string Body(MethodBase method)
        {
            var text = new StringBuilder(Attributes(method.GetCustomAttributesData()));
            foreach (var parameter in method.GetParameters())
            {
                text.Append(' ').Append(parameter.Name).Append(':').Append(parameter.Attributes);
                if (parameter.HasDefaultValue) text.Append('=').Append(Literal(parameter.RawDefaultValue));
                Reference(parameter.ParameterType);
            }
            if (method is MethodInfo info) Reference(info.ReturnType);
            var body = method.GetMethodBody();
            if (body == null) return text.Append(" without body").ToString();
            methods++;
            text.Append(" stack ").Append(body.MaxStackSize).Append(body.InitLocals ? " init" : "");
            foreach (var local in body.LocalVariables) { text.Append(" local ").Append(Name(local.LocalType)).Append(local.IsPinned ? " pinned" : ""); Reference(local.LocalType); }
            foreach (var clause in body.ExceptionHandlingClauses)
            {
                text.Append(" try ").Append(clause.Flags).Append(' ').Append(clause.TryOffset).Append('+').Append(clause.TryLength).Append(' ').Append(clause.HandlerOffset).Append('+').Append(clause.HandlerLength);
                if (clause.Flags == ExceptionHandlingClauseOptions.Clause) { text.Append(' ').Append(Name(clause.CatchType!)); Reference(clause.CatchType!); }
                else if (clause.Flags == ExceptionHandlingClauseOptions.Filter) text.Append(" filter ").Append(clause.FilterOffset);
            }
            var il = body.GetILAsByteArray()!; var module = method.Module;
            var typeArguments = method.DeclaringType is { IsGenericType: true } owner ? owner.GetGenericArguments() : null;
            var methodArguments = method is MethodInfo { IsGenericMethod: true } genericMethod ? genericMethod.GetGenericArguments() : null;
            string? lastString = null;
            for (var at = 0; at < il.Length;)
            {
                short value = il[at++];
                if (value == 0xFE) value = unchecked((short)(0xFE00 | il[at++]));
                var code = Codes[value]; text.Append('\n').Append(code.Name);
                var loaded = (string?)null;
                switch (code.OperandType)
                {
                    case OperandType.InlineNone: break;
                    case OperandType.ShortInlineBrTarget: case OperandType.ShortInlineI: case OperandType.ShortInlineVar: text.Append(' ').Append(il[at]); at += 1; break;
                    case OperandType.InlineVar: text.Append(' ').Append(BitConverter.ToUInt16(il, at)); at += 2; break;
                    case OperandType.InlineBrTarget: case OperandType.InlineI: case OperandType.ShortInlineR: text.Append(' ').Append(BitConverter.ToInt32(il, at)); at += 4; break;
                    case OperandType.InlineI8: case OperandType.InlineR: text.Append(' ').Append(BitConverter.ToInt64(il, at)); at += 8; break;
                    case OperandType.InlineSwitch:
                    {
                        var count = BitConverter.ToInt32(il, at); at += 4; text.Append(' ').Append(count);
                        for (var i = 0; i < count; i++, at += 4) text.Append(',').Append(BitConverter.ToInt32(il, at));
                        break;
                    }
                    case OperandType.InlineString: loaded = module.ResolveString(BitConverter.ToInt32(il, at)); at += 4; text.Append(' ').Append(JsonSerializer.Serialize(loaded)); break;
                    // Raw signature tokens: an unrelated edit can only make this conservative.
                    case OperandType.InlineSig: text.Append(' ').Append(Convert.ToHexString(module.ResolveSignature(BitConverter.ToInt32(il, at)))); at += 4; break;
                    case OperandType.InlineMethod: case OperandType.InlineField: case OperandType.InlineType: case OperandType.InlineTok:
                        text.Append(' ').Append(Member(module.ResolveMember(BitConverter.ToInt32(il, at), typeArguments, methodArguments)!, lastString)); at += 4; break;
                    default: throw new NotSupportedException("IL operand " + code.OperandType);
                }
                lastString = loaded;
            }
            return text.ToString();
        }
        string Member(MemberInfo member, string? lastString)
        {
            switch (member)
            {
                case Type type: Reference(type); return Name(type);
                case FieldInfo field when Shared(field.DeclaringType!): return "data " + Convert.ToHexString(Data(field));
                case FieldInfo field: Reference(field.DeclaringType!); Reference(field.FieldType); return Name(field.DeclaringType!) + "::" + field.Name + " " + Name(field.FieldType);
                case MethodBase method:
                    if (method.DeclaringType == typeof(Environment) && method.Name is "GetEnvironmentVariables" or "ExpandEnvironmentVariables") throw new NotSupportedException("reads the environment without a fixed name");
                    // Values read by name are inputs. Only a literal name can be recorded.
                    if (method.DeclaringType == typeof(Environment) && method.Name == "GetEnvironmentVariable")
                    { if (lastString == null || method.GetParameters().Length != 1) throw new NotSupportedException("reads an environment variable without a literal name"); environment[lastString] = Environment.GetEnvironmentVariable(lastString); }
                    if (Shared(method.DeclaringType!)) { var key = Signature(method); if (shared.TryAdd(key, "")) shared[key] = Body(method); return "shared " + key; }
                    Reference(method.DeclaringType!);
                    if (method is MethodInfo { IsGenericMethod: true } generic) foreach (var argument in generic.GetGenericArguments()) Reference(argument);
                    return Signature(method);
                default: throw new NotSupportedException("IL member " + member.MemberType);
            }
        }
        static byte[] Data(FieldInfo field)
        {
            var size = field.FieldType.IsPrimitive ? Marshal.SizeOf(field.FieldType) : field.FieldType.StructLayoutAttribute?.Size ?? 0;
            if ((field.Attributes & FieldAttributes.HasFieldRVA) == 0 || size <= 0) throw new NotSupportedException("unreadable initialised data " + field.Name);
            var data = new byte[size]; RuntimeHelpers.InitializeArray(data, field.FieldHandle); return data;
        }
        foreach (var root in roots) Reference(root);
        while (pending.Count > 0)
        {
            var type = pending.Dequeue();
            var text = new StringBuilder().Append(type.Attributes).Append(' ').Append(Name(type)).Append(" : ").Append(type.BaseType == null ? "" : Name(type.BaseType));
            if (type.BaseType != null) Reference(type.BaseType);
            foreach (var face in type.GetInterfaces()) { text.Append(", ").Append(Name(face)); Reference(face); }
            text.Append('\n').Append(Attributes(type.GetCustomAttributesData()));
            // Declaration order is kept: it is the serialised order of members.
            foreach (var field in type.GetFields(Declared))
            {
                text.Append("\nfield ").Append(field.Attributes).Append(' ').Append(Name(field.FieldType)).Append(' ').Append(field.Name).Append(' ').Append(Attributes(field.GetCustomAttributesData()));
                if (field.IsLiteral) text.Append(" = ").Append(Literal(field.GetRawConstantValue()));
                Reference(field.FieldType);
            }
            foreach (var property in type.GetProperties(Declared)) text.Append("\nproperty ").Append(Name(property.PropertyType)).Append(' ').Append(property.Name).Append(' ').Append(Attributes(property.GetCustomAttributesData()));
            foreach (var nested in type.GetNestedTypes(Declared)) Reference(nested);
            var bodies = new SortedDictionary<string, string>(StringComparer.Ordinal);
            foreach (var method in type.GetMethods(Declared).Cast<MethodBase>().Concat(type.GetConstructors(Declared)))
                bodies[Signature(method) + " " + method.Attributes + " " + method.MethodImplementationFlags] = Body(method);
            foreach (var pair in bodies) text.Append('\n').Append(pair.Key).Append(pair.Value);
            described[Name(type)] = text.ToString();
        }
        var result = new StringBuilder();
        foreach (var pair in described) result.Append("\n\ntype ").Append(pair.Key).Append('\n').Append(pair.Value);
        foreach (var pair in shared) result.Append("\n\nshared ").Append(pair.Key).Append('\n').Append(pair.Value);
        foreach (var pair in environment) result.Append("\n\nenvironment ").Append(pair.Key).Append('=').Append(pair.Value == null ? "(unset)" : JsonSerializer.Serialize(pair.Value));
        summary = $"{described.Count} types, {methods} methods, {environment.Count} environment values";
        return result.ToString();
    }
}
