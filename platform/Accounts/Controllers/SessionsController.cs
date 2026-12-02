using Accounts.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Accounts.Api.Controllers;

[ApiController]
public sealed class SessionsController(AccountsDb db, IConfiguration config) : ControllerBase
{
    [HttpGet("~/internal/sessions/{owner:guid}/{session:guid}")]
    public async Task<IResult> Get(Guid owner, Guid session)
    {
        var context = HttpContext;
        return !context.IsInternal(config) ? Results.StatusCode(403) :
            await Active(db, owner, session) ? Results.NoContent() : Results.NotFound();
    }

    internal static Task<bool> Active(AccountsDb db, Guid owner, Guid session)
    {
        var now = DateTimeOffset.UtcNow;
        return db.Sessions.AnyAsync(item => item.Id == session && item.OwnerId == owner && !item.Revoked && item.ExpiresAt > now);
    }
}
