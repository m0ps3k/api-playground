using System.Net;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Workspace.Application;
using Workspace.Domain;
using Workspace.Infrastructure;

namespace Workspace.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/workspace")]
public sealed class WorkspaceController(WorkspaceDb db, IConfiguration config) : ControllerBase
{
    [HttpGet("state")]
    public async Task<IResult> GetState()
    {
        var context = HttpContext;
        var entry = await db.Workspaces.FindAsync(context.User.Owner());
        return Results.Ok(View(entry));
    }

    [HttpPut("state")]
    public async Task<IResult> SaveState([FromBody] WriteInput input)
    {
        var context = HttpContext;
        if (input.Data == null || input.Data.ToJsonString().Length > 12_000_000)
            return Results.BadRequest(new { message = "Рабочее пространство превышает допустимый размер." });
        try { WorkspaceDocument.Validate(input.Data); }
        catch (FormatException error) { return Results.BadRequest(new { message = error.Message }); }

        var owner = context.User.Owner();
        await using var transaction = await db.Database.BeginTransactionAsync(context.RequestAborted);
        await db.LockOwner(owner, context.RequestAborted);
        if (await db.DeletedOwners.AnyAsync(item => item.Id == owner)) return Results.Unauthorized();
        var current = await db.Workspaces.FindAsync(owner);
        if ((current?.Revision ?? 0) != input.Revision)
            return Results.Conflict(View(current));
        var previous = current == null ? new JsonObject() : JsonNode.Parse(current.Data)!.AsObject();
        var snapshots = WorkspaceDocument.Items(previous, "requests").OfType<JsonObject>()
            .Select(request => request["model"]?["binding"] as JsonObject)
            .Where(binding => WorkspaceDocument.ReadBinding(binding) != null)
            .GroupBy(binding => WorkspaceDocument.ReadBinding(binding)!)
            .ToDictionary(group => group.Key, group => group.First()!["snapshot"]);

        foreach (var request in WorkspaceDocument.Items(input.Data, "requests").OfType<JsonObject>())
        {
            if (request["model"]?["binding"] is not JsonObject binding ||
                WorkspaceDocument.ReadBinding(binding) is not { } address) continue;
            if (!snapshots.TryGetValue(address, out var snapshot))
            {
                var path = $"/internal/owners/{owner}/specifications/{address.SpecificationId}/versions/{address.VersionId}/operation?id={Uri.EscapeDataString(address.OperationId)}";
                try
                {
                    using var response = await context.Call("specifications", HttpMethod.Get, path);
                    if (response.StatusCode == HttpStatusCode.NotFound) return Results.NotFound(new { message = "Операция этой версии не найдена." });
                    if (!response.IsSuccessStatusCode) return Unavailable();
                    snapshot = await response.Content.ReadFromJsonAsync<JsonNode>(cancellationToken: context.RequestAborted);
                    if (snapshot == null) return Unavailable();
                }
                catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
                {
                    return Unavailable();
                }
                snapshots.Add(address, snapshot);
            }
            binding["snapshot"] = snapshot?.DeepClone();
        }

        var entry = current ?? new OwnerWorkspace { Id = owner };
        entry.Revision++;
        entry.Data = input.Data.ToJsonString();
        if (current == null) db.Workspaces.Add(entry);
        await db.SaveChangesAsync(context.RequestAborted);
        await transaction.CommitAsync(context.RequestAborted);
        return Results.Ok(View(entry));
    }

    [HttpDelete("~/internal/owners/{owner:guid}")]
    [AllowAnonymous]
    public async Task<IResult> DeleteOwner(Guid owner)
    {
        var context = HttpContext;
        if (!context.IsInternal(config)) return Results.StatusCode(403);
        await using var transaction = await db.Database.BeginTransactionAsync(context.RequestAborted);
        await db.LockOwner(owner, context.RequestAborted);
        if (!await db.DeletedOwners.AnyAsync(item => item.Id == owner))
            db.DeletedOwners.Add(new DeletedOwner { Id = owner });
        await db.Workspaces.Where(item => item.Id == owner).ExecuteDeleteAsync();
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.NoContent();
    }

    private static object View(OwnerWorkspace? entry) =>
        new { Revision = entry?.Revision ?? 0, Data = JsonNode.Parse(entry?.Data ?? "{}") };
    private static IResult Unavailable() =>
        Results.Json(new { message = "Specifications временно недоступен. Повторите сохранение." }, statusCode: 503);
}

public sealed record WriteInput(long Revision, JsonObject? Data);
