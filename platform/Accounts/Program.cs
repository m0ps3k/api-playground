using Accounts.Api.Controllers;
using Accounts.Domain;
using Accounts.Infrastructure;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
var config = builder.Configuration;
builder.Services.AddDbContext<AccountsDb>(options => options.UseNpgsql(config.GetConnectionString("Database")));
builder.Services.AddScoped<PasswordHasher<Account>>();
builder.Services.AddSingleton<Issuer>();
builder.Services.AddHostedService<ErasureWorker>();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = 429;
    options.AddSlidingWindowLimiter("signin", limiter =>
    {
        limiter.PermitLimit = 200;
        limiter.SegmentsPerWindow = 5;
        limiter.Window = TimeSpan.FromMinutes(1);
    });
});
builder.AddPlatform((context, owner, session) => SessionsController.Active(context.RequestServices.GetRequiredService<AccountsDb>(), owner, session));
var app = builder.Build();
_ = app.Services.GetRequiredService<Issuer>();

app.UseRouting();
app.UseRateLimiter();
app.MapControllers();
await app.StartService<AccountsDb>();
