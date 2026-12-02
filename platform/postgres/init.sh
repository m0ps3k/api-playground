#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v accounts="$ACCOUNTS_DB_PASSWORD" -v specifications="$SPECIFICATIONS_DB_PASSWORD" \
  -v workspace="$WORKSPACE_DB_PASSWORD" -f /docker-entrypoint-initdb.d/roles.sql.txt
