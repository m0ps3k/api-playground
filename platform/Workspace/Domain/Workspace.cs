namespace Workspace.Domain;

public sealed class OwnerWorkspace
{
    public Guid Id { get; set; }
    public long Revision { get; set; }
    public string Data { get; set; } = "{}";
}

public sealed class DeletedOwner { public Guid Id { get; set; } }

public sealed record Binding(Guid SpecificationId, Guid VersionId, string OperationId);
