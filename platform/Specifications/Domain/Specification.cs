using System.Text.Json.Nodes;

namespace Specifications.Domain;

public sealed class Specification
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public string Name { get; set; } = "";
    public List<Version> Versions { get; set; } = [];
}

public sealed class Version
{
    public Guid Id { get; set; }
    public Guid SpecificationId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public string Source { get; set; } = "";
    public string Label { get; set; } = "";
    public string Parsed { get; set; } = "";
}

public sealed class Preview
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public string Source { get; set; } = "";
    public string Parsed { get; set; } = "";
}

public sealed class DeletedOwner { public Guid Id { get; set; } }
public sealed record Diagnostic(string Location, string Message);
public sealed record Document(string Title, string Version, JsonArray Servers,
    List<Operation> Operations, List<Diagnostic> Warnings);
public sealed record Operation(string Id, string Name, string Method, string Path, string Description,
    string[] Tags, JsonArray Servers, JsonArray Parameters, JsonNode? RequestBody,
    JsonObject Responses, JsonNode? Security, JsonNode? SecuritySchemes);
