using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Specifications.Application;
using Specifications.Domain;
using Specifications.Infrastructure;
using Version = Specifications.Domain.Version;

namespace Specifications.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/specifications")]
public sealed class SpecificationsController(SpecificationsDb db, OpenApiImport importer, IConfiguration config) : ControllerBase
{
    private static readonly JsonSerializerOptions json = JsonSerializerOptions.Web;

    [HttpPost("preview")]
    public IResult Preview([FromBody] SourceInput input)
    {
        if (string.IsNullOrWhiteSpace(input.Source))
            return Results.BadRequest(new { message = "Вставьте или загрузите документ." });

        try
        {
            var document = importer.Parse(input.Source, config.GetValue("Import:MaxBytes", 5 * 1024 * 1024),
                config.GetValue("Import:MaxOperations", 1_000));
            return Results.Ok(new { document });
        }
        catch (FormatException error)
        {
            return Results.BadRequest(new { message = error.Message });
        }
    }

    [HttpGet("legacy")]
    public async Task<IResult> LegacyImports(CancellationToken cancellationToken)
    {
        var owner = User.Owner();
        var imports = await db.Documents.Where(item => item.OwnerId == owner)
            .SelectMany(item => item.Versions.Select(version => new
            {
                version.Id, item.Name, version.Label, version.Parsed, version.CreatedAt,
                MultipleVersions = item.Versions.Count > 1
            }))
            .OrderBy(item => item.Name).ThenBy(item => item.CreatedAt)
            .ToListAsync(cancellationToken);
        return Results.Ok(imports.Select(item => new
        {
            item.Id,
            Name = item.MultipleVersions ? $"{item.Name} ({item.Label})" : item.Name,
            Document = JsonSerializer.Deserialize<Document>(item.Parsed, json)
        }));
    }

    [HttpGet("~/internal/owners/{owner:guid}/specifications/{specification:guid}/versions/{version:guid}/operation")]
    [AllowAnonymous]
    public async Task<IResult> GetOperation(Guid owner, Guid specification, Guid version, [FromQuery] string id)
    {
        var context = HttpContext;
        if (!context.IsInternal(config)) return Results.StatusCode(403);
        var entry = await OwnedVersion(db, owner, version);
        if (entry == null || entry.SpecificationId != specification) return Results.NotFound();
        var operation = JsonSerializer.Deserialize<Document>(entry.Parsed, json)!.Operations.FirstOrDefault(item => item.Id == id);
        return operation == null ? Results.NotFound() : Results.Ok(operation);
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
        await db.Documents.Where(item => item.OwnerId == owner).ExecuteDeleteAsync();
        await db.Previews.Where(item => item.OwnerId == owner).ExecuteDeleteAsync();
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.NoContent();
    }

    private static Task<Version?> OwnedVersion(SpecificationsDb db, Guid owner, Guid id) =>
        db.Versions.Where(item => item.Id == id && db.Documents.Any(document =>
            document.Id == item.SpecificationId && document.OwnerId == owner)).SingleOrDefaultAsync();
}

public sealed record SourceInput(string? Source);
