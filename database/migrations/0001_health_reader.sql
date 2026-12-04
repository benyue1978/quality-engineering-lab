REVOKE ALL ON SCHEMA drizzle FROM PUBLIC;
REVOKE ALL ON TABLE drizzle.__drizzle_migrations FROM PUBLIC;
REVOKE ALL ON TABLE public.health_check FROM PUBLIC;
GRANT SELECT ON TABLE public.health_check TO lab_runtime;
