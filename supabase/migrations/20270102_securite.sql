-- Corrections de l'audit de sécurité du 2 janvier 2027. À appliquer après
-- 20270102_admin_2fa.sql.

-- 1. Un compte ne peut plus changer profiles.email (donc faire inscrire ou
--    supprimer un tiers dans Brevo).
CREATE OR REPLACE FUNCTION public.profiles_before_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin()
     and coalesce(current_setting('ultraride.trusted_role_change', true), '') <> 'on' then
    new.role := old.role;
  end if;
  -- L'adresse et le suivi du mail de bienvenue ne se modifient pas depuis le
  -- navigateur : profiles.email pilote les envois et suppressions dans Brevo.
  -- (auth.uid() est nul pour les fonctions serveur, qui gardent la main.)
  if auth.uid() is not null and not public.is_admin() then
    new.email := old.email;
    new.welcome_sent_at := old.welcome_sent_at;
  end if;
  return new;
end;
$function$;

-- 2. Seuls les comptes organisateur (ou admin) créent une fiche organisateur.
drop policy if exists organizers_insert_admin_or_self on public.organizers;
create policy organizers_insert_admin_or_self on public.organizers for insert
  with check ((select public.is_admin())
    or ((select public.is_organizer()) and linked_profile_id = (select auth.uid())));

-- 3. Minuterie de traduction protégée.
CREATE OR REPLACE FUNCTION public.races_before_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  the_role public.user_role;
  tr_cols text[] := array['blurb_en','long_blurb_en','terrain_en','en_source_md5','en_reviewed','en_translated_at','updated_at'];
begin
  if (to_jsonb(new) - 'is_current') = (to_jsonb(old) - 'is_current') then
    return new;
  end if;
  if (to_jsonb(new) - 'view_count') = (to_jsonb(old) - 'view_count')
     and new.view_count = old.view_count + 1 then
    return new;
  end if;
  if (to_jsonb(new) - 'deletion_requested' - 'deletion_reason')
     = (to_jsonb(old) - 'deletion_requested' - 'deletion_reason') then
    return new;
  end if;

  select role into the_role from public.profiles where id = auth.uid();
  if the_role = 'admin' and not public.is_admin() then the_role := null; end if;

  -- Le suivi de traduction sert de minuterie à translate-race : un organisateur
  -- ne peut pas le remettre à zéro.
  if the_role = 'organizer' then
    new.en_source_md5 := old.en_source_md5;
    new.en_translated_at := old.en_translated_at;
  end if;

  -- Exception 3 : seule la traduction anglaise change.
  if (to_jsonb(new) - tr_cols) = (to_jsonb(old) - tr_cols)
     and (auth.uid() is null or the_role = 'admin'
          or (the_role = 'organizer' and old.created_by = auth.uid())) then
    return new;
  end if;

  if the_role = 'admin' then
    return new;
  elsif the_role = 'organizer' and old.created_by = auth.uid() then
    new.status := 'pending';
    new.created_by := old.created_by;
    new.reviewed_by := null;
    new.view_count := old.view_count;
    return new;
  else
    raise exception 'Non autorisé à modifier cette course.';
  end if;
end;
$function$;

-- 4. Signalements d'avis : plus d'envoi d'e-mails sans limite.
CREATE OR REPLACE FUNCTION public.report_comment(p_comment_id uuid, p_reason text, p_details text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_comment record;
  v_count int;
  v_hidden boolean := false;
  v_key text;
  v_reason_label text;
begin
  if p_reason not in ('injurieux','faux','spam','autre') then
    raise exception 'motif invalide';
  end if;
  select c.id, c.body, c.status, r.name as race_name, r.id as race_id
    into v_comment from comments c join races r on r.id = c.race_id
   where c.id = p_comment_id and c.status = 'visible';
  if not found then
    return json_build_object('ok', true, 'hidden', false);
  end if;

  -- Un compte ne signale qu'une fois le même avis.
  if v_uid is not null and exists (select 1 from comment_reports where comment_id = p_comment_id and reporter_id = v_uid) then
    return json_build_object('ok', true, 'hidden', false, 'already', true);
  end if;

  -- Visiteurs sans compte : un seul signalement par avis et par jour.
  if v_uid is null and exists (select 1 from comment_reports
       where comment_id = p_comment_id and reporter_id is null and created_at > now() - interval '1 day') then
    return json_build_object('ok', true, 'hidden', false);
  end if;

  insert into comment_reports (comment_id, reporter_id, reason, details)
  values (p_comment_id, v_uid, p_reason, nullif(left(trim(coalesce(p_details,'')), 500), ''));

  -- Masquage automatique à 2 comptes distincts : l'avis repart en modération.
  select count(distinct reporter_id) into v_count from comment_reports
   where comment_id = p_comment_id and reporter_id is not null and resolved_at is null;
  if v_count >= 2 then
    update comments set status = 'pending', updated_at = now() where id = p_comment_id;
    v_hidden := true;
  end if;

  -- E-mail à hello@ultraride.eu (Brevo, asynchrone).
  -- Au plus 20 par jour : au-delà, le signalement reste visible dans l'admin
  -- mais n'entame plus le quota d'e-mails.
  if (select count(*) from comment_reports where created_at > now() - interval '1 day') > 20 then
    return json_build_object('ok', true, 'hidden', v_hidden);
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'brevo_api_key' limit 1;
  if v_key is not null then
    v_reason_label := case p_reason when 'injurieux' then 'Injurieux ou haineux' when 'faux' then 'Faux ou trompeur'
                                    when 'spam' then 'Publicité ou spam' else 'Autre' end;
    perform net.http_post(
      url := 'https://api.brevo.com/v3/smtp/email',
      headers := jsonb_build_object('api-key', v_key, 'accept', 'application/json', 'content-type', 'application/json'),
      body := jsonb_build_object(
        'sender', jsonb_build_object('name', 'UltraRide', 'email', 'hello@ultraride.eu'),
        'to', jsonb_build_array(jsonb_build_object('email', 'hello@ultraride.eu')),
        'subject', 'Avis signalé : ' || v_comment.race_name || case when v_hidden then ' (masqué automatiquement)' else '' end,
        'textContent',
          'Motif : ' || v_reason_label || E'\n' ||
          coalesce('Précision : ' || nullif(trim(coalesce(p_details,'')), '') || E'\n', '') ||
          'Signalé par : ' || case when v_uid is null then 'un visiteur' else 'un compte connecté' end || E'\n' ||
          'Signalements actifs (comptes) : ' || v_count || E'\n\n' ||
          'Avis : ' || left(coalesce(v_comment.body,''), 1000) || E'\n\n' ||
          'Fiche : https://ultraride.eu/courses/' || v_comment.race_id || E'\n' ||
          'Modération : https://ultraride.eu/admin'
      ));
  end if;

  return json_build_object('ok', true, 'hidden', v_hidden);
end $function$;

-- 5. Propositions d'ultras : plafond horaire. Le compteur est en SECURITY
--    DEFINER car un visiteur ne peut pas lire la table.
create or replace function public.race_submissions_last_hour()
 returns bigint language sql stable security definer set search_path to 'public'
as $function$
  select count(*) from public.race_submissions where created_at > now() - interval '1 hour'
$function$;
CREATE OR REPLACE FUNCTION public.race_submissions_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then
    new.status := 'new';
    new.created_at := now();
    -- Formulaire ouvert à tous : 30 propositions par heure au total.
    if public.race_submissions_last_hour() >= 30 then
      raise exception 'Trop de propositions en ce moment, réessaie dans une heure.';
    end if;
  end if;
  return new;
end $function$;

-- 6. Fonctions de trigger retirées de l'API, search_path fixé.
revoke execute on function public.remove_contact_from_brevo() from public, anon, authenticated;
revoke execute on function public.queue_race_translation() from public, anon, authenticated;
alter function public.races_touch_updated_at() set search_path = public;
alter function public.race_quality_match(public.races, text, date) set search_path = public;
alter function public.race_fr_md5(text, text, text) set search_path = public;
