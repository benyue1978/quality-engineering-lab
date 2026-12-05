ALTER TABLE "company" ADD COLUMN "contact_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
LOCK TABLE public.contact IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
UPDATE public.company AS parent
SET contact_count = (
  SELECT count(*)::integer FROM public.contact AS child WHERE child.company_id = parent.id
);--> statement-breakpoint
CREATE FUNCTION public.increment_company_contact_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.company AS parent
    SET contact_count = parent.contact_count + 1
    WHERE parent.id = NEW.company_id;
    RETURN NEW;
  END IF;

  UPDATE public.company AS parent
  SET contact_count = GREATEST(parent.contact_count - 1, 0)
  WHERE parent.id = OLD.company_id;
  RETURN OLD;
END;
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.increment_company_contact_count() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER contact_count_after_change
AFTER INSERT OR DELETE ON public.contact
FOR EACH ROW EXECUTE FUNCTION public.increment_company_contact_count();
