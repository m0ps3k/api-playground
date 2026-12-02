using System.Net.Mail;

namespace Accounts.Domain;

public sealed class Account
{
    public Guid Id { get; set; }
    public string Login { get; set; } = "";
    public string NormalizedLogin { get; set; } = "";
    public string Email { get; set; } = "";
    public string NormalizedEmail { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public static string Normalize(string value) => value.Trim().Normalize().ToUpperInvariant();
    public static bool ValidEmail(string? value) => value is { Length: <= 254 } &&
        MailAddress.TryCreate(value.Trim(), out var parsed) && parsed.Address == value.Trim();
    public static bool ValidPassword(string? value) => value is { Length: >= 8 and <= 128 };
    public static bool ValidLogin(string? value) => value?.Trim() is { Length: >= 3 and <= 40 } login &&
        login.All(character => char.IsLetterOrDigit(character) || character is '-' or '_' or '.');
}

public sealed class Session
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public bool Revoked { get; set; }
    public bool Active(DateTimeOffset now) => !Revoked && now < ExpiresAt;
}

public sealed class Refresh
{
    public string Hash { get; set; } = "";
    public Guid SessionId { get; set; }
    public Session Session { get; set; } = null!;
    public DateTimeOffset? UsedAt { get; set; }
}

public sealed class Erasure
{
    public Guid Id { get; set; }
    public bool SpecificationsDone { get; set; }
    public bool WorkspaceDone { get; set; }
}
