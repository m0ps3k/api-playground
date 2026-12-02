using Accounts.Infrastructure;
using Microsoft.EntityFrameworkCore;

internal sealed class ErasureWorker(IServiceScopeFactory scopes, IConfiguration config,
    IHttpClientFactory clients, ILogger<ErasureWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(4));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AccountsDb>();
                foreach (var item in await db.Erasures.Take(50).ToListAsync(stoppingToken))
                {
                    item.SpecificationsDone = item.SpecificationsDone ||
                        await Remove("specifications", item.Id, stoppingToken);
                    item.WorkspaceDone = item.WorkspaceDone || await Remove("workspace", item.Id, stoppingToken);
                    if (item.SpecificationsDone && item.WorkspaceDone) db.Erasures.Remove(item);
                }
                await db.SaveChangesAsync(stoppingToken);
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Account cleanup will retry ({FailureType})", error.GetType().Name);
            }
        }
    }

    private async Task<bool> Remove(string service, Guid owner, CancellationToken token)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Delete,
                (config["Services:" + service] ?? $"http://{service}:8080") + $"/internal/owners/{owner}");
            request.Headers.Add("X-Internal-Key", config["Internal:Key"]);
            using var response = await clients.CreateClient("platform").SendAsync(request, token);
            return response.IsSuccessStatusCode;
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException && !token.IsCancellationRequested)
        {
            return false;
        }
    }
}
