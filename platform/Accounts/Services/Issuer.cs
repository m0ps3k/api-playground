using Accounts.Domain;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.IdentityModel.Tokens;

public sealed class Issuer : IDisposable
{
    private readonly IConfiguration config;
    private readonly RSA privateKey = RSA.Create(3072);

    public Issuer(IConfiguration config)
    {
        this.config = config;
        var path = config["Jwt:PrivateKeyPath"] ?? "/keys/private/signing.pem";
        var publicPath = ServiceSetup.PublicKey(config);
        if (File.Exists(path)) privateKey.ImportFromPem(File.ReadAllText(path));
        else
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            var pem = privateKey.ExportPkcs8PrivateKeyPem();
            if (OperatingSystem.IsWindows()) File.WriteAllText(path, pem);
            else
            {
                using var stream = new FileStream(path, new FileStreamOptions
                {
                    Mode = FileMode.CreateNew, Access = FileAccess.Write,
                    UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite
                });
                using var writer = new StreamWriter(stream);
                writer.Write(pem);
            }
        }
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(publicPath))!);
        var publicPem = privateKey.ExportSubjectPublicKeyInfoPem();
        if (!File.Exists(publicPath) || File.ReadAllText(publicPath) != publicPem)
        {
            var temp = publicPath + ".tmp";
            File.WriteAllText(temp, publicPem);
            File.Move(temp, publicPath, overwrite: true);
        }
    }

    public string Access(Account user, Session session, DateTimeOffset now)
    {
        var descriptor = new SecurityTokenDescriptor
        {
            Issuer = config["Jwt:Issuer"] ?? "api-playground",
            Audience = config["Jwt:Audience"] ?? "api-playground",
            IssuedAt = now.UtcDateTime,
            NotBefore = now.UtcDateTime,
            Expires = now.AddMinutes(15).UtcDateTime,
            Subject = new ClaimsIdentity([new Claim("sub", user.Id.ToString()), new Claim("sid", session.Id.ToString())]),
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(privateKey), SecurityAlgorithms.RsaSha256),
        };
        return new JwtSecurityTokenHandler().CreateEncodedJwt(descriptor);
    }

    public void Dispose() => privateKey.Dispose();
}
