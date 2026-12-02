using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Workspace.Domain;

namespace Workspace.Infrastructure;

public sealed class WorkspaceDb(DbContextOptions<WorkspaceDb> options) : DbContext(options)
{
    public DbSet<OwnerWorkspace> Workspaces => Set<OwnerWorkspace>();
    public DbSet<DeletedOwner> DeletedOwners => Set<DeletedOwner>();
    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<OwnerWorkspace>().Property(item => item.Data).HasColumnType("jsonb");
        model.Entity<OwnerWorkspace>().Property(item => item.Revision).IsConcurrencyToken();
    }
}

[DbContext(typeof(WorkspaceDb))]
[Migration("20261130000100_Initial")]
public sealed class Initial : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        CREATE TABLE "Workspaces" ("Id" uuid PRIMARY KEY, "Revision" bigint NOT NULL, "Data" jsonb NOT NULL);
        CREATE TABLE "DeletedOwners" ("Id" uuid PRIMARY KEY);
        """);
    protected override void Down(MigrationBuilder migration) =>
        migration.Sql("""DROP TABLE "Workspaces", "DeletedOwners";""");
}
