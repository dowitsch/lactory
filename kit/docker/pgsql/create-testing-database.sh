#!/bin/sh
# Creates <db>_testing next to the dev database (first start of the pgsql volume only).
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
SELECT 'CREATE DATABASE ${POSTGRES_DB}_testing' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${POSTGRES_DB}_testing')\gexec
SQL
