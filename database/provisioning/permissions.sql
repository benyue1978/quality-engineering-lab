-- Run as database administrator, connected to the application database.
SELECT format('REVOKE CREATE, TEMPORARY, CONNECT ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CREATE, CONNECT ON DATABASE %I TO lab_migrator', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO lab_runtime', current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO lab_migrator;
GRANT USAGE ON SCHEMA public TO lab_runtime;
