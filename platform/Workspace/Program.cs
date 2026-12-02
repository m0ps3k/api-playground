using Microsoft.EntityFrameworkCore;
using Workspace.Infrastructure;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
var config = builder.Configuration;
builder.Services.AddDbContext<WorkspaceDb>(options => options.UseNpgsql(config.GetConnectionString("Database")));
builder.AddPlatform(ServiceSetup.RemoteSession);
var app = builder.Build();
app.MapControllers();
await app.StartService<WorkspaceDb>();
