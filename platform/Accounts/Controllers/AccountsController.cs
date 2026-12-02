using Accounts.Application;
using Accounts.Domain;
using Accounts.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Accounts.Api.Controllers;

[ApiController]
[AccountsRequest]
[Route("api/accounts")]
public sealed class AccountsController(AccountsDb db, PasswordHasher<Account> hasher, IConfiguration config, Issuer issuer) : ControllerBase
{
    private const string cookieName = "playground_refresh";
    private readonly CookieOptions cookieOptions = new()
    {
        HttpOnly = true, Secure = config.GetValue<bool>("SecureCookie"), SameSite = SameSiteMode.Strict, Path = "/api/accounts"
    };

    [HttpPost("register")]
    [EnableRateLimiting("signin")]
    public async Task<IResult> Register([FromBody] Credentials form)
    {
        var context = HttpContext;
        if (!Account.ValidLogin(form.Login) || !Account.ValidEmail(form.Email) || !Account.ValidPassword(form.Password) ||
            form.Password != form.Confirmation)
            return Error(400, "Проверьте логин, email, пароль (8–128 символов) и подтверждение.");
        var user = new Account
        {
            Id = Guid.NewGuid(), Login = form.Login!.Trim(), Email = form.Email!.Trim(),
            NormalizedLogin = Account.Normalize(form.Login), NormalizedEmail = Account.Normalize(form.Email)
        };
        user.PasswordHash = hasher.HashPassword(user, form.Password!);
        db.Accounts.Add(user);
        return await NewSession(db, user, context, 201);
    }

    [HttpPost("login")]
    [EnableRateLimiting("signin")]
    public async Task<IResult> Login([FromBody] Credentials form)
    {
        var context = HttpContext;
        if (!Account.ValidLogin(form.Login) || !Account.ValidPassword(form.Password))
            return Error(401, "Неверный логин или пароль.");
        var login = Account.Normalize(form.Login!);
        var id = await db.Accounts.Where(user => user.NormalizedLogin == login).Select(user => user.Id).FirstOrDefaultAsync();
        await using var transaction = await db.Database.BeginTransactionAsync(context.RequestAborted);
        if (id != Guid.Empty) await db.LockOwner(id, context.RequestAborted);
        var user = await db.Accounts.FindAsync(id);
        if (user is null || hasher.VerifyHashedPassword(user, user.PasswordHash, form.Password!) == PasswordVerificationResult.Failed)
            return Error(401, "Неверный логин или пароль.");
        var result = await NewSession(db, user, context, 200);
        await transaction.CommitAsync(context.RequestAborted);
        return result;
    }

    [HttpPost("refresh")]
    public async Task<IResult> Refresh()
    {
        var context = HttpContext;
        var hash = CookieHash(context);
        if (hash == null) return Results.Unauthorized();
        var ownerId = await FindOwner(db, hash);
        if (ownerId == null) return Results.Unauthorized();
        await using var transaction = await db.Database.BeginTransactionAsync(context.RequestAborted);
        await db.LockOwner(ownerId.Value, context.RequestAborted);
        var refresh = await db.Refreshes.Include(item => item.Session).SingleOrDefaultAsync(item => item.Hash == hash);
        var now = DateTimeOffset.UtcNow;
        if (refresh == null || !refresh.Session.Active(now)) return Results.Unauthorized();
        if (refresh.UsedAt.HasValue)
        {
            if (RefreshTokens.RecentUse(refresh, now))
                return Error(409, "Сеанс уже обновлён в другой вкладке.");
            refresh.Session.Revoked = true;
            await db.SaveChangesAsync(context.RequestAborted);
            await transaction.CommitAsync(context.RequestAborted);
            return Results.Unauthorized();
        }
        refresh.UsedAt = now;
        var issued = RefreshTokens.Issue(refresh.Session);
        db.Refreshes.Add(issued.Record);
        var user = (await db.Accounts.FindAsync(ownerId.Value))!;
        await db.SaveChangesAsync(context.RequestAborted);
        await transaction.CommitAsync(context.RequestAborted);
        return WriteSession(user, refresh.Session, issued.Token, context, 200, now);
    }

    [HttpPost("logout")]
    public async Task<IResult> Logout()
    {
        var context = HttpContext;
        var hash = CookieHash(context);
        if (hash != null && await FindOwner(db, hash) is Guid id)
        {
            await using var transaction = await db.Database.BeginTransactionAsync(context.RequestAborted);
            await db.LockOwner(id, context.RequestAborted);
            var refresh = await db.Refreshes.Include(item => item.Session).SingleOrDefaultAsync(item => item.Hash == hash);
            if (refresh != null) refresh.Session.Revoked = true;
            await db.SaveChangesAsync(context.RequestAborted);
            await transaction.CommitAsync(context.RequestAborted);
        }
        context.Response.Cookies.Delete(cookieName, cookieOptions);
        return Results.NoContent();
    }

    [HttpGet("configuration")]
    public IResult Configuration() => Results.Ok(new
    {
        demoRepositoryUrl = Uri.TryCreate(config["DemoRepositoryUrl"], UriKind.Absolute, out var address) &&
            address.Scheme == "https" && address.Host == "github.com" ? address.AbsoluteUri : null
    });

    [HttpGet("profile")]
    [Authorize]
    public async Task<IResult> Profile()
    {
        var context = HttpContext;
        return await db.Accounts.FindAsync(context.User.Owner()) is { } user ? Results.Ok(Profile(user)) : Results.Unauthorized();
    }

    [HttpPost("email")]
    [Authorize]
    public async Task<IResult> ChangeEmail([FromBody] Credentials form)
    {
        var context = HttpContext;
        if (!Account.ValidEmail(form.Email)) return Error(400, "Укажите корректный email.");
        var user = await db.Accounts.FindAsync(context.User.Owner());
        if (user == null) return Results.Unauthorized();
        user.Email = form.Email!.Trim();
        user.NormalizedEmail = Account.Normalize(form.Email);
        return await Save(db) ? Results.Ok(Profile(user)) : Error(409, "Email уже используется.");
    }

    [HttpPost("password")]
    [Authorize]
    public Task<IResult> ChangePassword([FromBody] Credentials form) =>
        ChangeAccount(form, HttpContext, db, hasher, false);

    [HttpPost("delete")]
    [Authorize]
    public Task<IResult> Delete([FromBody] Credentials form) =>
        ChangeAccount(form, HttpContext, db, hasher, true);

    private string? CookieHash(HttpContext context) =>
        context.Request.Cookies.TryGetValue(cookieName, out var token) && token.Length == 64 ? RefreshTokens.Hash(token) : null;

    private static Task<Guid?> FindOwner(AccountsDb db, string hash) => db.Refreshes.Where(item => item.Hash == hash)
        .Select(item => (Guid?)item.Session.OwnerId).FirstOrDefaultAsync();

    private async Task<IResult> NewSession(AccountsDb db, Account user, HttpContext context, int status)
    {
        var now = DateTimeOffset.UtcNow;
        var session = new Session { Id = Guid.NewGuid(), OwnerId = user.Id, ExpiresAt = now.AddDays(30) };
        db.Sessions.Add(session);
        var issued = RefreshTokens.Issue(session);
        db.Refreshes.Add(issued.Record);
        return await Save(db) ? WriteSession(user, session, issued.Token, context, status, now) :
            Error(409, "Логин или email уже используется.");
    }

    private IResult WriteSession(Account user, Session session, string secret, HttpContext context, int status, DateTimeOffset now)
    {
        context.Response.Cookies.Append(cookieName, secret, new CookieOptions(cookieOptions) { Expires = session.ExpiresAt });
        return Results.Json(new
        {
            user = Profile(user), accessToken = issuer.Access(user, session, now),
            sessionExpiresAt = session.ExpiresAt,
        }, statusCode: status);
    }

    private async Task<IResult> ChangeAccount(Credentials form, HttpContext context, AccountsDb db, PasswordHasher<Account> hasher, bool delete)
    {
        if (!delete && (!Account.ValidPassword(form.NewPassword) || form.NewPassword != form.Confirmation))
            return Error(400, "Проверьте новый пароль и его подтверждение.");
        var owner = context.User.Owner();
        await using var transaction = await db.Database.BeginTransactionAsync(context.RequestAborted);
        await db.LockOwner(owner, context.RequestAborted);
        var user = await db.Accounts.FindAsync(owner);
        if (user == null || !Account.ValidPassword(form.Password) ||
            hasher.VerifyHashedPassword(user, user.PasswordHash, form.Password!) == PasswordVerificationResult.Failed)
            return Error(400, "Неверный пароль.");
        if (delete)
        {
            db.Accounts.Remove(user);
            db.Erasures.Add(new Erasure { Id = owner });
        }
        else
        {
            user.PasswordHash = hasher.HashPassword(user, form.NewPassword!);
            await db.Sessions.Where(item => item.OwnerId == owner).ExecuteDeleteAsync(context.RequestAborted);
        }
        await db.SaveChangesAsync(context.RequestAborted);
        await transaction.CommitAsync(context.RequestAborted);
        context.Response.Cookies.Delete(cookieName, cookieOptions);
        return Results.NoContent();
    }

    private static async Task<bool> Save(AccountsDb db)
    {
        try { await db.SaveChangesAsync(); return true; }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return false;
        }
    }
    private static object Profile(Account user) => new { user.Id, user.Login, user.Email };
    private static IResult Error(int status, string message) => Results.Json(new { message }, statusCode: status);
}

public sealed record Credentials(string? Login, string? Email, string? Password, string? Confirmation, string? NewPassword);
