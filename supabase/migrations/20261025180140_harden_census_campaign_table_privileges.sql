BEGIN;

REVOKE REFERENCES, TRIGGER, TRUNCATE
ON TABLE
  public.census_campaigns,
  public.census_campaign_zones,
  public.census_campaign_officers,
  public.census_campaign_history
FROM anon, authenticated;

COMMIT;
