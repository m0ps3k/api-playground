using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Specifications.Domain;

namespace Specifications.Application;

public interface IDocumentReader { JsonObject Read(string source); }

public sealed class OpenApiImport(IDocumentReader reader)
{
    private static readonly string[] methods = ["get", "post", "put", "patch", "delete", "head", "options"];
    private static readonly Regex versionPattern = new(@"^3\.[01]\.\d+$", RegexOptions.CultureInvariant);

    public Document Parse(string source, int maxBytes, int maxOperations)
    {
        if (Encoding.UTF8.GetByteCount(source) > maxBytes)
            throw new FormatException($"Размер документа превышает {maxBytes} байт.");
        var root = reader.Read(source);
        var version = String(root["openapi"]);
        if (!versionPattern.IsMatch(version))
            throw new FormatException("openapi: требуется версия 3.0.x или 3.1.x.");
        var info = root["info"] as JsonObject;
        var title = String(info?["title"]);
        var label = String(info?["version"]);
        if (string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(label))
            throw new FormatException("info: обязательны title и version.");
        if (root["paths"] is not JsonObject paths)
            throw new FormatException("paths: ожидается объект с путями операций.");
        var warnings = new List<Diagnostic>();
        if (version.StartsWith("3.1.", StringComparison.Ordinal))
            warnings.Add(new("openapi", "Поддерживаются типы, свойства, required, items, enum, базовые ограничения и локальные ссылки. Сложные схемы редактируются в JSON."));
        var operations = new List<Operation>();
        var idSet = new HashSet<string>();
        var budget = 200_000;
        var count = 0;
        var servers = Resolve(root["servers"], "servers", []) as JsonArray ?? [];
        var securitySchemes = Resolve((root["components"] as JsonObject)?["securitySchemes"], "components/securitySchemes", []);

        foreach (var (path, node) in paths)
        {
            var location = "paths/" + path;
            if (!path.StartsWith('/') || Resolve(node, location, [], shallow: true) is not JsonObject item)
            {
                Warn(location, "Пропущен некорректный путь.");
                continue;
            }
            foreach (var (method, child) in item)
            {
                if (!methods.Contains(method)) continue;
                if (++count > maxOperations) throw new FormatException($"Количество операций превышает {maxOperations}.");
                var position = location + "/" + method;
                if (child is not JsonObject operation || operation["responses"] is not JsonObject rawResponses || rawResponses.Count == 0)
                {
                    Warn(position, "Операция пропущена: требуется объект responses.");
                    continue;
                }
                var byName = new Dictionary<(string, string), JsonNode>();
                foreach (var sourceParameters in new[] { item["parameters"], operation["parameters"] })
                {
                    if (Resolve(sourceParameters, position + "/parameters", []) is not JsonArray parameters) continue;
                    foreach (var parameter in parameters.OfType<JsonObject>())
                    {
                        var name = String(parameter["name"]);
                        var placement = String(parameter["in"]);
                        if (name.Length == 0 || placement is not ("path" or "query" or "header" or "cookie"))
                        {
                            Warn(position + "/parameters", "Параметр пропущен: некорректное имя или расположение.");
                            continue;
                        }
                        if (placement == "cookie" || parameter["content"] != null ||
                            String(parameter["style"]) is not ("" or "form" or "simple"))
                            Warn(position + "/parameters/" + name, "Автоматическая сериализация не поддерживается.");
                        byName[(name, placement)] = parameter.DeepClone();
                    }
                }
                var key = String(operation["operationId"]);
                if (key.Length == 0 || !idSet.Add(key))
                {
                    key = method + " " + path;
                    while (!idSet.Add(key)) key += "_";
                }
                var operationServers = Resolve(operation["servers"] ?? item["servers"], position + "/servers", []) as JsonArray
                    ?? (JsonArray)servers.DeepClone();
                var tags = (operation["tags"] as JsonArray)?.Select(tag => String(tag)).Where(tag => tag.Length > 0).ToArray() ?? [];
                operations.Add(new Operation(key, String(operation["summary"], key), method.ToUpperInvariant(),
                    path, String(operation["description"]), tags, operationServers,
                    new JsonArray(byName.Values.ToArray()), Resolve(operation["requestBody"], position + "/requestBody", []),
                    (JsonObject)Resolve(rawResponses, position + "/responses", [])!,
                    Resolve(operation["security"] ?? root["security"], position + "/security", []),
                    securitySchemes?.DeepClone()));
            }
        }
        if (operations.Count == 0) Warn("paths", "Поддерживаемые операции отсутствуют.");
        return new Document(title, label, servers, operations, warnings);

        void Warn(string location, string message)
        {
            if (warnings.Count < 500) warnings.Add(new(location, message));
        }

        JsonNode? Resolve(JsonNode? value, string location, HashSet<string> chain, bool shallow = false, int depth = 0)
        {
            if (--budget < 0) throw new FormatException("Документ слишком сложен после раскрытия ссылок.");
            if (depth > 35)
            {
                Warn(location, "Достигнут предел вложенности. Используйте ручной JSON.");
                return new JsonObject { ["x-playground-manual"] = true };
            }
            if (value is JsonObject obj)
            {
                var reference = String(obj["$ref"]);
                if (reference.Length > 0)
                {
                    if (!reference.StartsWith("#/", StringComparison.Ordinal) || chain.Contains(reference))
                    {
                        Warn(location, $"Ссылка {reference} не раскрыта. Используйте ручной JSON.");
                        return new JsonObject { ["$ref"] = reference, ["x-playground-manual"] = true };
                    }
                    JsonNode? target = root;
                    foreach (var part in Uri.UnescapeDataString(reference[2..]).Split('/'))
                    {
                        var key = part.Replace("~1", "/").Replace("~0", "~");
                        target = target is JsonObject map ? map[key] :
                            target is JsonArray list && int.TryParse(key, out var index) && index >= 0 && index < list.Count ? list[index] : null;
                    }
                    if (target == null)
                    {
                        Warn(location, $"Ссылка {reference} не найдена.");
                        return new JsonObject { ["$ref"] = reference, ["x-playground-manual"] = true };
                    }
                    chain.Add(reference);
                    var resolved = Resolve(target, location, chain, shallow, depth + 1);
                    chain.Remove(reference);
                    return resolved;
                }
                if (shallow) return obj.DeepClone();
                var result = new JsonObject();
                foreach (var (key, entry) in obj)
                {
                    if (key is "oneOf" or "anyOf" or "allOf" or "not" or "if" or "dependentSchemas" or "patternProperties" or "$dynamicRef")
                    {
                        Warn(location + "/" + key, "Конструкция требует ручного ввода JSON.");
                        result["x-playground-manual"] = true;
                    }
                    result[key] = key is "example" or "examples" or "default" or "enum"
                        ? entry?.DeepClone() : Resolve(entry, location + "/" + key, chain, depth: depth + 1);
                }
                return result;
            }
            if (value is JsonArray array)
                return new JsonArray(array.Select((entry, index) => Resolve(entry, location + "/" + index, chain, depth: depth + 1)).ToArray());
            return value?.DeepClone();
        }
    }

    private static string String(JsonNode? node, string fallback = "") =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : fallback;
}
