using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Specifications.Domain;
using Version = Specifications.Domain.Version;

namespace Specifications.Infrastructure;

public sealed class SpecificationsDb(DbContextOptions<SpecificationsDb> options) : DbContext(options)
{
    public DbSet<Specification> Documents => Set<Specification>();
    public DbSet<Version> Versions => Set<Version>();
    public DbSet<Preview> Previews => Set<Preview>();
    public DbSet<DeletedOwner> DeletedOwners => Set<DeletedOwner>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<Specification>().HasIndex(item => item.OwnerId);
        model.Entity<Specification>().HasMany(item => item.Versions).WithOne().HasForeignKey(item => item.SpecificationId);
        model.Entity<Preview>().HasIndex(item => item.OwnerId);
    }
}

[DbContext(typeof(SpecificationsDb))]
[Migration("20261130000100_Initial")]
public sealed class Initial : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        CREATE TABLE "Documents" ("Id" uuid PRIMARY KEY, "OwnerId" uuid NOT NULL, "Name" text NOT NULL);
        CREATE INDEX ON "Documents" ("OwnerId");
        CREATE TABLE "Versions" (
          "Id" uuid PRIMARY KEY, "SpecificationId" uuid NOT NULL REFERENCES "Documents"("Id") ON DELETE CASCADE,
          "CreatedAt" timestamptz NOT NULL, "Source" text NOT NULL, "Label" text NOT NULL, "Parsed" text NOT NULL);
        CREATE INDEX ON "Versions" ("SpecificationId");
        CREATE TABLE "Previews" (
          "Id" uuid PRIMARY KEY, "OwnerId" uuid NOT NULL, "ExpiresAt" timestamptz NOT NULL,
          "Source" text NOT NULL, "Parsed" text NOT NULL);
        CREATE INDEX ON "Previews" ("OwnerId");
        CREATE TABLE "DeletedOwners" ("Id" uuid PRIMARY KEY);
        """);
    protected override void Down(MigrationBuilder migration) =>
        migration.Sql("""DROP TABLE "Previews", "Versions", "Documents", "DeletedOwners";""");
}
