using Accounts.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Accounts.Infrastructure;

public sealed class AccountsDb(DbContextOptions<AccountsDb> options) : DbContext(options)
{
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Refresh> Refreshes => Set<Refresh>();
    public DbSet<Erasure> Erasures => Set<Erasure>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<Account>().HasIndex(account => account.NormalizedLogin).IsUnique();
        model.Entity<Account>().HasIndex(account => account.NormalizedEmail).IsUnique();
        model.Entity<Session>().HasOne<Account>().WithMany().HasForeignKey(session => session.OwnerId);
        model.Entity<Refresh>().HasKey(refresh => refresh.Hash);
        model.Entity<Refresh>().HasOne(refresh => refresh.Session).WithMany().HasForeignKey(refresh => refresh.SessionId);
    }
}

[DbContext(typeof(AccountsDb))]
[Migration("20261130000100_Initial")]
public sealed class Initial : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        CREATE TABLE "Accounts" (
            "Id" uuid PRIMARY KEY, "Login" text NOT NULL, "NormalizedLogin" text NOT NULL UNIQUE,
            "Email" text NOT NULL, "NormalizedEmail" text NOT NULL UNIQUE, "PasswordHash" text NOT NULL);
        CREATE TABLE "Sessions" (
            "Id" uuid PRIMARY KEY, "OwnerId" uuid NOT NULL REFERENCES "Accounts"("Id") ON DELETE CASCADE,
            "ExpiresAt" timestamptz NOT NULL, "Revoked" boolean NOT NULL);
        CREATE INDEX ON "Sessions" ("OwnerId");
        CREATE TABLE "Refreshes" (
            "Hash" text PRIMARY KEY, "SessionId" uuid NOT NULL REFERENCES "Sessions"("Id") ON DELETE CASCADE,
            "UsedAt" timestamptz);
        CREATE INDEX ON "Refreshes" ("SessionId");
        CREATE TABLE "Erasures" (
            "Id" uuid PRIMARY KEY, "SpecificationsDone" boolean NOT NULL, "WorkspaceDone" boolean NOT NULL);
        """);
    protected override void Down(MigrationBuilder migration) =>
        migration.Sql("""DROP TABLE "Refreshes", "Sessions", "Accounts", "Erasures";""");
}
