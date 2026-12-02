using System.Diagnostics;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

internal static class ServiceSetup
{
    internal static void AddPlatform(this WebApplicationBuilder builder,
        Func<HttpContext, Guid, Guid, Task<bool>> active)
    {
        builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
        builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.Warning);
        builder.Logging.AddFilter("System.Net.Http.HttpClient", LogLevel.Warning);
        builder.Services.AddProblemDetails();
        builder.Services.AddHttpClient("platform", client => client.Timeout = TimeSpan.FromSeconds(4));
        builder.Services.AddAuthorization();
        var config = builder.Configuration;
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
        {
            options.MapInboundClaims = false;
            options.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuer = true, ValidIssuer = config["Jwt:Issuer"] ?? "api-playground",
                ValidateAudience = true, ValidAudience = config["Jwt:Audience"] ?? "api-playground",
                ValidateLifetime = true, ValidateIssuerSigningKey = true,
                ValidAlgorithms = [SecurityAlgorithms.RsaSha256], ClockSkew = TimeSpan.Zero,
                IssuerSigningKeyResolver = (_, _, _, _) =>
                {
                    var path = PublicKey(config);
                    if (!File.Exists(path)) return [];
                    using var rsa = RSA.Create();
                    rsa.ImportFromPem(File.ReadAllText(path));
                    return [new RsaSecurityKey(rsa.ExportParameters(false))];
                }
            };
            options.Events = new JwtBearerEvents
            {
                OnTokenValidated = async context =>
                {
                    var identity = context.Principal;
                    if (!Guid.TryParse(identity?.FindFirstValue("sub"), out var user) ||
                        !Guid.TryParse(identity?.FindFirstValue("sid"), out var session) ||
                        !await active(context.HttpContext, user, session))
                        context.Fail("Inactive session");
                }
            };
        });
    }

    internal static string PublicKey(IConfiguration config) => config["Jwt:PublicKeyPath"] ?? "/keys/public/signing.pem";
    internal static Guid Owner(this ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue("sub")!);

    internal static async Task StartService<T>(this WebApplication app) where T : DbContext
    {
        app.UseExceptionHandler();
        var ready = false;
        app.Use(async (context, next) =>
        {
            if (!Volatile.Read(ref ready) && context.Request.Path != "/health") { context.Response.StatusCode = 503; return; }
            var start = Stopwatch.GetTimestamp();
            var failure = false;
            try { await next(); }
            catch { failure = true; throw; }
            finally
            {
                if (context.Request.Path != "/health")
                    app.Logger.LogInformation("HTTP {Method} {Route} {Status} {Time} {ElapsedMs} {TraceId}",
                        context.Request.Method, (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText,
                        failure ? 500 : context.Response.StatusCode, DateTimeOffset.UtcNow,
                        Stopwatch.GetElapsedTime(start).TotalMilliseconds, context.TraceIdentifier);
            }
        });
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapGet("/health", async (HttpContext context, CancellationToken cancellation) =>
            Volatile.Read(ref ready) && await context.RequestServices.GetRequiredService<T>().Database.CanConnectAsync(cancellation)
                ? Results.Ok(new { status = "ready" }) : Results.StatusCode(503));
        await app.StartAsync();
        try
        {
            await using var scope = app.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<T>().Database.MigrateAsync();
            Volatile.Write(ref ready, true);
        }
        catch (Exception error)
        {
            app.Logger.LogError(error, "Database migration failed");
        }
        await app.WaitForShutdownAsync();
    }

    internal static bool IsInternal(this HttpContext context, IConfiguration config)
    {
        var key = config["Internal:Key"];
        if (string.IsNullOrEmpty(key)) return false;
        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(context.Request.Headers["X-Internal-Key"].ToString()), Encoding.UTF8.GetBytes(key));
    }

    internal static async Task<HttpResponseMessage> Call(this HttpContext context, string service,
        HttpMethod method, string path)
    {
        var config = context.RequestServices.GetRequiredService<IConfiguration>();
        using var request = new HttpRequestMessage(method, (config["Services:" + service] ?? $"http://{service}:8080") + path);
        request.Headers.Add("X-Internal-Key", config["Internal:Key"] ?? throw new InvalidOperationException("Internal:Key is required"));
        return await context.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient("platform")
            .SendAsync(request, context.RequestAborted);
    }

    internal static async Task<bool> RemoteSession(HttpContext context, Guid owner, Guid session)
    {
        try
        {
            using var response = await context.Call("accounts", HttpMethod.Get, $"/internal/sessions/{owner}/{session}");
            return response.StatusCode == HttpStatusCode.NoContent;
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
        {
            return false;
        }
    }

    internal static Task LockOwner(this DbContext db, Guid id, CancellationToken token) =>
        db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({id.ToString()}, 0))", token);
}
