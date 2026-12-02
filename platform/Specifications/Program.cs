using Microsoft.EntityFrameworkCore;
using Specifications.Application;
using Specifications.Infrastructure;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
var config = builder.Configuration;
builder.Services.AddDbContext<SpecificationsDb>(options => options.UseNpgsql(config.GetConnectionString("Database")));
builder.Services.AddSingleton<IDocumentReader, YamlDocumentReader>();
builder.Services.AddSingleton<OpenApiImport>();
builder.AddPlatform(ServiceSetup.RemoteSession);
var app = builder.Build();
app.MapControllers();
await app.StartService<SpecificationsDb>();
