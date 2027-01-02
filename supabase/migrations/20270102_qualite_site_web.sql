-- Qualité des fiches : nouvelle famille « Sans site web » (no_site).
-- Le site affiché sur une fiche est celui de son organisateur : une fiche est
-- donc sans site si elle n'a pas d'organisateur rattaché, ou si celui-ci n'a
-- pas de site renseigné.
begin;

create or replace function public.race_quality_match(r public.races, p_family text, p_today date)
 returns boolean
 language sql
 stable
 set search_path to 'public'
as $function$
  select coalesce(case p_family
    when 'to_renew'  then r.start_date < p_today
    when 'no_signup' then coalesce(r.registration_url, '') = ''
    when 'no_site'   then not exists (select 1 from organizers o where o.id = r.organizer_id and btrim(coalesce(o.website, '')) <> '')
    when 'no_dplus'  then r.dplus is null or r.dplus < 100
    when 'no_image'  then coalesce(r.image_url, '') = ''
    when 'no_org'    then r.organizer_id is null
    when 'no_date'   then r.start_date is null
    when 'odd_disc'  then r.discipline not in ('Route','Gravel','VTT')
  end, false)
$function$;

-- Les deux autres fonctions sont reprises telles qu'elles sont en base, avec un
-- seul ajout. Si le texte attendu n'y est pas exactement une fois, tout s'annule.
do $mig$
declare
  r record;
  def text;
begin
  for r in
    select * from (values
      ('public.admin_overview()',
       $s$FILTER (WHERE registration_url IS NULL OR registration_url = ''),$s$,
       $s$FILTER (WHERE registration_url IS NULL OR registration_url = ''),
        'no_site',    count(*) FILTER (WHERE public.race_quality_match(races, 'no_site', v_today)),$s$),
      ('public.admin_quality_races(text)',
       $s$r.image_url, r.discipline,$s$,
       $s$r.image_url, r.discipline, r.organizer_id,$s$)
    ) as t(fn, old_txt, new_txt)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if (length(def) - length(replace(def, r.old_txt, ''))) <> length(r.old_txt) then
      raise exception 'Texte introuvable ou en double dans %', r.fn;
    end if;
    execute replace(def, r.old_txt, r.new_txt);
  end loop;
end
$mig$;

commit;
