-- Double authentification (Google Authenticator) des comptes admin.
--
-- is_admin() devient l'unique point de contrôle. Un compte admin qui a associé
-- un téléphone n'a ses droits qu'avec une session validée par le code à
-- 6 chiffres (jeton « aal2 »). Tant qu'aucun téléphone n'est associé, rien ne
-- change : appliquer cette migration ne peut donc pas enfermer l'admin dehors.
--
-- Récupération (téléphone perdu, aucun second appareil), dans le SQL Editor :
--   delete from auth.mfa_factors
--    where user_id = (select id from auth.users where email = 'hello@ultraride.eu');
-- puis se reconnecter et associer un nouveau téléphone dans /admin/securite.
--
-- Les tâches planifiées ne passent pas par is_admin() : elles ont leurs jetons.

begin;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path to 'public'
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
     and (
       coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2'
       or not exists (select 1 from auth.mfa_factors where user_id = auth.uid() and status = 'verified')
     );
$$;

-- Compte admin connecté sans avoir saisi son code.
create or replace function public.admin_mfa_pending()
returns boolean
language sql stable security definer
set search_path to 'public'
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
     and not public.is_admin();
$$;
grant execute on function public.admin_mfa_pending() to anon, authenticated;

-- Règles d'accès qui lisaient profiles.role directement.
alter policy "instagram_posts admin all" on public.instagram_posts
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy "race_sources admin all" on public.race_sources
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy "race_update_suggestions admin all" on public.race_update_suggestions
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy "race_check_runs admin read" on public.race_check_runs using ((select public.is_admin()));
alter policy "race_check_campaigns admin read" on public.race_check_campaigns using ((select public.is_admin()));
alter policy "race_check_campaign_items admin read" on public.race_check_campaign_items using ((select public.is_admin()));
alter policy push_queue_admin_read on public.push_queue using ((select public.is_admin()));
alter policy push_notifications_admin_read on public.push_notifications using ((select public.is_admin()));

-- Sans le code, le compte admin ne peut pas non plus agir comme simple
-- propriétaire : effacer ou remplacer les images qu'il a envoyées, modifier
-- ou supprimer son profil.
create policy public_images_update_admin_mfa on storage.objects
  as restrictive for update to authenticated using (not (select public.admin_mfa_pending()));
create policy public_images_delete_admin_mfa on storage.objects
  as restrictive for delete to authenticated using (not (select public.admin_mfa_pending()));
create policy profiles_update_admin_mfa on public.profiles
  as restrictive for update to authenticated using (not (select public.admin_mfa_pending()));
create policy profiles_delete_admin_mfa on public.profiles
  as restrictive for delete to authenticated using (not (select public.admin_mfa_pending()));

-- Fonctions qui lisaient profiles.role directement : seul le contrôle est
-- remplacé, le reste de chaque fonction est repris tel qu'il est en base.
-- Si une fonction ne contient pas exactement le contrôle attendu, tout s'annule.
do $mig$
declare
  r record;
  def text;
begin
  for r in
    select * from (values
      ('public.admin_overview()',
       $s$IF the_role IS DISTINCT FROM 'admin' THEN$s$, $s$IF NOT public.is_admin() THEN$s$),
      ('public.admin_traffic_stats(integer)',
       $s$IF the_role IS DISTINCT FROM 'admin' THEN$s$, $s$IF NOT public.is_admin() THEN$s$),
      ('public.admin_breakdowns(integer)',
       $s$IF the_role IS DISTINCT FROM 'admin' THEN$s$, $s$IF NOT public.is_admin() THEN$s$),
      ('public.admin_bot_kinds(integer)',
       $s$if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then$s$, $s$if not public.is_admin() then$s$),
      ('public.admin_quality_races(text)',
       $s$if not exists (select 1 from profiles where id = auth.uid() and role = 'admin') then$s$, $s$if not public.is_admin() then$s$),
      ('public.start_quality_campaign(text)',
       $s$if not exists (select 1 from profiles where id = auth.uid() and role = 'admin') then$s$, $s$if not public.is_admin() then$s$),
      ('public.cancel_quality_campaign(uuid)',
       $s$if not exists (select 1 from profiles where id = auth.uid() and role = 'admin') then$s$, $s$if not public.is_admin() then$s$),
      ('public.races_guard_edition()',
       $s$NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')$s$, $s$NOT public.is_admin()$s$),
      ('public.races_before_insert()',
       $s$select role into the_role from public.profiles where id = auth.uid();$s$,
       $s$select role into the_role from public.profiles where id = auth.uid();
  if the_role = 'admin' and not public.is_admin() then the_role := null; end if;$s$),
      ('public.races_before_update()',
       $s$select role into the_role from public.profiles where id = auth.uid();$s$,
       $s$select role into the_role from public.profiles where id = auth.uid();
  if the_role = 'admin' and not public.is_admin() then the_role := null; end if;$s$),
      ('public.delete_my_account()',
       $s$    raise exception 'Non connecté';
  end if;$s$,
       $s$    raise exception 'Non connecté';
  end if;
  if public.admin_mfa_pending() then
    raise exception 'Code de validation requis';
  end if;$s$)
    ) as t(fn, old_txt, new_txt)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if (length(def) - length(replace(def, r.old_txt, ''))) <> length(r.old_txt) then
      raise exception 'Contrôle admin introuvable ou en double dans %', r.fn;
    end if;
    execute replace(def, r.old_txt, r.new_txt);
  end loop;
end
$mig$;

commit;
