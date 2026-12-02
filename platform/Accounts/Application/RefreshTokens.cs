using System.Security.Cryptography;
using System.Text;
using Accounts.Domain;

namespace Accounts.Application;

public static class RefreshTokens
{
    public static (string Token, Refresh Record) Issue(Session session)
    {
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        return (token, new Refresh { Hash = Hash(token), Session = session, SessionId = session.Id });
    }

    public static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
    public static bool RecentUse(Refresh refresh, DateTimeOffset now) =>
        refresh.UsedAt.HasValue && now - refresh.UsedAt.Value < TimeSpan.FromSeconds(8);
}
