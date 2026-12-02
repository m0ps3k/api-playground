using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Workspace.Domain;

namespace Workspace.Application;

public static partial class WorkspaceDocument
{
    private static readonly string[] arrays = ["collections", "folders", "requests", "variables", "environments", "history", "reports"];
    public static Binding? ReadBinding(JsonObject? value) =>
        value != null && Guid.TryParse(Read(value["specificationId"]), out var specification)
            && Guid.TryParse(Read(value["versionId"]), out var version) && Read(value["operationId"]) is { Length: > 0 } operation
            ? new Binding(specification, version, operation) : null;

    public static JsonArray Items(JsonObject value, string name) => value[name] as JsonArray ?? [];

    public static void Validate(JsonObject document)
    {
        foreach (var name in arrays)
        {
            if (document[name] == null) document[name] = new JsonArray();
            if (document[name] is not JsonArray list || list.Any(item => item is not JsonObject))
                throw new FormatException($"Некорректный список {name}.");
        }
        var collections = ById(Items(document, "collections"));
        var folders = ById(Items(document, "folders"));
        var requests = ById(Items(document, "requests"));
        _ = ById(Items(document, "environments"));
        foreach (var item in folders.Values.Concat(requests.Values))
        {
            var collection = Read(item["collectionId"]);
            if (!collections.ContainsKey(collection)) throw new FormatException("Коллекция не найдена.");
            var ancestors = new HashSet<string>();
            var parentId = Read(item["parentId"]);
            while (parentId.Length > 0)
            {
                if (!ancestors.Add(parentId) || !folders.TryGetValue(parentId, out var parent) ||
                    Read(parent["collectionId"]) != collection)
                    throw new FormatException("Некорректная родительская папка.");
                parentId = Read(parent["parentId"]);
            }
        }
        foreach (var request in requests.Values)
        {
            if (request["model"] is not JsonObject model ||
                model["binding"] is { } binding && (binding is not JsonObject value ||
                    ReadBinding(value) == null && !HasOperationSnapshot(value)))
                throw new FormatException("Некорректный запрос или привязка OpenAPI.");
        }
        if (document["drafts"] is JsonObject drafts)
        {
            foreach (var key in drafts.Select(item => item.Key).ToArray())
                if (key != "manual" && !requests.ContainsKey(key)) drafts.Remove(key);
        }
        else if (document["drafts"] != null) throw new FormatException("Некорректные черновики.");
        Trim(Items(document, "history"), 100);
        Trim(Items(document, "reports"), 20);
        RemoveSecrets(document);
    }

    private static Dictionary<string, JsonObject> ById(JsonArray list)
    {
        var items = new Dictionary<string, JsonObject>();
        foreach (var value in list.OfType<JsonObject>())
        {
            var id = Read(value["id"]);
            if (!Guid.TryParse(id, out _) || !items.TryAdd(id, value))
                throw new FormatException("Некорректный или повторяющийся идентификатор.");
        }
        return items;
    }

    private static void Trim(JsonArray list, int limit)
    {
        while (list.Count > limit) list.RemoveAt(list.Count - 1);
    }

    private static bool HasOperationSnapshot(JsonObject binding) =>
        binding["snapshot"] is JsonObject operation &&
        Read(operation["id"]).Length > 0 && Read(operation["method"]).Length > 0 &&
        Read(operation["path"]).StartsWith('/') &&
        operation["tags"] is JsonArray && operation["servers"] is JsonArray &&
        operation["parameters"] is JsonArray && operation["responses"] is JsonObject;

    private static void RemoveSecrets(JsonNode node)
    {
        if (node is JsonArray array)
        {
            foreach (var child in array.OfType<JsonNode>()) RemoveSecrets(child);
            return;
        }
        if (node is not JsonObject item) return;
        var marked = item["secret"] is JsonValue flag && flag.TryGetValue<bool>(out var secret) && secret;
        var name = Read(item["name"]);
        if (item.ContainsKey("value") && (marked || SecretName().IsMatch(name)) &&
            !Variable().IsMatch(Read(item["value"])))
            item["value"] = "";
        if (Read(item["mode"]) is "own" or "none" or "inherit" && item.ContainsKey("kind") && item.ContainsKey("value"))
        {
            if (!Variable().IsMatch(Read(item["value"]))) item["value"] = "";
            if (item.ContainsKey("username") && !Variable().IsMatch(Read(item["username"]))) item["username"] = "";
        }
        if (item["bodySecret"] is JsonValue bodyFlag && bodyFlag.TryGetValue<bool>(out var bodySecret) && bodySecret)
            item["body"] = "";
        foreach (var key in item.Select(entry => entry.Key).ToArray())
        {
            if (key == "snapshot") continue;
            if (SecretName().IsMatch(key) && item[key] is JsonValue && !Variable().IsMatch(Read(item[key])))
                item[key] = "";
            else if (item[key] is { } child) RemoveSecrets(child);
        }
    }

    public static string Read(JsonNode? value) => value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : "";

    [GeneratedRegex(@"^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api[_-]?key|password|(access|refresh|api|demo|bearer)[_-]?token|token|(client[_-]?)?secret|secret[_-]?value)$", RegexOptions.IgnoreCase)]
    private static partial Regex SecretName();

    [GeneratedRegex(@"^\{\{[a-zA-Z0-9_.-]+\}\}$")]
    private static partial Regex Variable();
}
