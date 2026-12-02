using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Accounts.Api.Controllers;

[AttributeUsage(AttributeTargets.Class)]
public sealed class AccountsRequestAttribute : Attribute, IAsyncResourceFilter
{
    public async Task OnResourceExecutionAsync(ResourceExecutingContext context, ResourceExecutionDelegate next)
    {
        var request = context.HttpContext.Request;
        var config = context.HttpContext.RequestServices.GetRequiredService<IConfiguration>();
        var origin = config["PublicOrigin"] ?? "http://localhost:8080";
        if (!HttpMethods.IsGet(request.Method) &&
            (request.Headers["X-Playground-Client"] != "1" || request.Headers.Origin != origin))
        {
            context.Result = new StatusCodeResult(StatusCodes.Status403Forbidden);
            return;
        }

        context.HttpContext.Response.Headers.CacheControl = "no-store";
        await next();
    }
}
