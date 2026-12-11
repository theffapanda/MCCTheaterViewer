// The native bridge uses a small subset of System.Text.Json. Newtonsoft ships
// embedded; this facade preserves the shared shell without extra runtime DLLs.
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json.Serialization;
namespace System.Text.Json
{
    internal enum JsonValueKind { Undefined, Object, Array, String, Number, True, False, Null }
    internal sealed class JsonException : Exception { public JsonException(Exception e) : base(e.Message, e) { } }
    internal sealed class JsonNamingPolicy { public static JsonNamingPolicy CamelCase { get; } = new(); }
    internal sealed class JsonSerializerOptions
    {
        public JsonNamingPolicy? PropertyNamingPolicy { get; set; }
        public bool PropertyNameCaseInsensitive { get; set; }
        public bool WriteIndented { get; set; }
        public JsonSerializerOptions() { }
        public JsonSerializerOptions(JsonSerializerOptions original) { PropertyNamingPolicy = original.PropertyNamingPolicy; PropertyNameCaseInsensitive = original.PropertyNameCaseInsensitive; WriteIndented = original.WriteIndented; }
    }
    internal readonly struct JsonElement
    {
        internal JToken? Token { get; }
        internal JsonElement(JToken? token) { Token = token; }
        public JsonElement GetProperty(string name) => new(Token?[name] ?? throw new JsonException(new Exception("Missing JSON field: " + name)));
        public bool TryGetProperty(string name, out JsonElement value) { var token = (Token as JObject)?[name]; value = new(token); return token != null; }
        public string? GetString() => Token?.Type == JTokenType.Null ? null : Token?.Value<string>();
        public int GetInt32() => Token!.Value<int>();
        public double GetDouble() => Token!.Value<double>();
        public bool GetBoolean() => Token!.Value<bool>();
        public IEnumerable<JsonElement> EnumerateArray() => (Token as JArray ?? throw new InvalidOperationException("Expected JSON array")).Select(t => new JsonElement(t));
        public IEnumerable<JsonProperty> EnumerateObject() => (Token as JObject ?? throw new InvalidOperationException("Expected JSON object")).Properties().Select(p => new JsonProperty(p.Name, new JsonElement(p.Value)));
        public JsonValueKind ValueKind => Token?.Type switch { JTokenType.Object => JsonValueKind.Object, JTokenType.Array => JsonValueKind.Array, JTokenType.String => JsonValueKind.String, JTokenType.Integer or JTokenType.Float => JsonValueKind.Number, JTokenType.Null => JsonValueKind.Null, JTokenType.Boolean => Token.Value<bool>() ? JsonValueKind.True : JsonValueKind.False, _ => JsonValueKind.Undefined };
    }
    internal readonly struct JsonProperty
    {
        public string Name { get; }
        public JsonElement Value { get; }
        public JsonProperty(string name, JsonElement value) { Name = name; Value = value; }
    }
    internal sealed class JsonDocument : IDisposable
    {
        public JsonElement RootElement { get; }
        private JsonDocument(JToken token) { RootElement = new(token); }
        public static JsonDocument Parse(string text) { try { return new(JToken.Parse(text)); } catch (Newtonsoft.Json.JsonException e) { throw new JsonException(e); } }
        public void Dispose() { }
    }
    internal static class JsonSerializer
    {
        private sealed class ElementConverter : JsonConverter
        {
            public override bool CanConvert(Type type) => type == typeof(JsonElement);
            public override object ReadJson(JsonReader reader, Type type, object? existing, Newtonsoft.Json.JsonSerializer serializer) => new JsonElement(JToken.Load(reader));
            public override void WriteJson(JsonWriter writer, object? value, Newtonsoft.Json.JsonSerializer serializer) { var token = ((JsonElement)value!).Token; if (token == null) writer.WriteNull(); else token.WriteTo(writer); }
        }
        // One settings object per (naming, indent) pair. A contract resolver
        // caches its type contracts per instance, so a new one for every call
        // rebuilt them for every helper request and reply line. Settings and
        // resolvers are read-only after construction and safe across threads.
        private static readonly JsonSerializerSettings[] Cached = new JsonSerializerSettings[4];
        private static JsonSerializerSettings Settings(JsonSerializerOptions? options)
        {
            bool camel = options?.PropertyNamingPolicy != null, indented = options?.WriteIndented == true;
            int slot = (camel ? 1 : 0) | (indented ? 2 : 0);
            return Cached[slot] ??= new() { ContractResolver = camel ? new CamelCasePropertyNamesContractResolver() : new DefaultContractResolver(), Formatting = indented ? Formatting.Indented : Formatting.None, Converters = { new ElementConverter() } };
        }
        public static T? Deserialize<T>(string json, JsonSerializerOptions? options = null) { try { return JsonConvert.DeserializeObject<T>(json, Settings(options)); } catch (Newtonsoft.Json.JsonException e) { throw new JsonException(e); } }
        public static string Serialize(object? value, JsonSerializerOptions? options = null) => JsonConvert.SerializeObject(value, Settings(options));
    }
}
