-- Development-only passwords for the local Compose services.
CREATE ROLE lab_migrator LOGIN PASSWORD 'local-migrate';
CREATE ROLE lab_runtime LOGIN PASSWORD 'local-runtime';
\ir provisioning/permissions.sql
