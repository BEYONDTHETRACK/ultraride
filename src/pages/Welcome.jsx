import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../lib/AuthContext";
import { markTourSeen } from "../lib/onboarding";
import { trackEvent } from "../lib/analytics";
import { DateTile } from "../components/RaceBits";
import { placeLine, statsLine } from "../lib/raceDisplay";
import { ROLES, CheckIcon } from "./Login";
import { t, tn } from "../lib/i18n";

// Parcours d'accueil des nouveaux comptes.
//  - « role » : uniquement Google / Apple (rôle + CGU, obligatoire, RPC
//    complete_oauth_onboarding). Les autres l'ont déjà fait à l'inscription.
//  - participant : nom affiché → premiers favoris → palmarès.
//  - organisateur : organisation → comment publier.
// L'étape est dans l'URL : le bouton retour fonctionne et le changement de
// langue (qui remonte l'app) ne renvoie pas au début.
const STEPS = {
  participant: ["nom", "favoris", "palmares"],
  organizer: ["organisation", "publier"],
};
const DISCIPLINES = ["Route", "Gravel", "VTT"];
const SUGGESTIONS = 6;
const RACE_FIELDS = "id, name, country, discipline, parcours, month, km, dplus, start_place, end_place, start_date";

function StepHead({ title, children }) {
  return (
    <div className="auth-forgot-head">
      <h1 className="auth-h2" tabIndex={-1} data-step-title>{title}</h1>
      <p>{children}</p>
    </div>
  );
}

function RoleStep() {
  const { user, completeOnboarding } = useAuth();
  const [role, setRole] = useState("participant");
  const [terms, setTerms] = useState(false);
  const [newsletter, setNewsletter] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Une fois le rôle enregistré, needsOnboarding passe à faux et la page
  // affiche d'elle-même la première étape de ce rôle.
  const submit = async (e) => {
    e.preventDefault();
    if (!terms) {
      setError(t("Merci d'accepter les CGU, la politique de confidentialité et les règles pour continuer."));
      return;
    }
    setSaving(true);
    setError(null);
    const { error } = await completeOnboarding({ role, terms, marketing: newsletter });
    setSaving(false);
    if (error) setError(error.message);
  };

  return (
    <>
      <StepHead title={t("Bienvenue sur UltraRide")}>
        {t("Connecté avec")} <strong>{user.email}</strong>. {t("Pour commencer : tu viens sur UltraRide en tant que…")}
      </StepHead>
      {error && <div className="error-box" role="alert">{error}</div>}
      <form onSubmit={submit} className="auth-form">
        <div className="auth-roles" role="radiogroup" aria-label={t("Type de compte")}>
          {ROLES.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={role === r.id} className="auth-role" onClick={() => setRole(r.id)}>
              <span className="auth-role-top">
                <span className="auth-role-icon" aria-hidden="true">{r.icon}</span>
                <span className="auth-radio" aria-hidden="true" />
              </span>
              <span className="auth-role-title">{t(r.title)}</span>
              <span className="auth-role-text">{t(r.text)}</span>
            </button>
          ))}
        </div>
        <label className="auth-check">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
          <span className="auth-box" aria-hidden="true"><CheckIcon /></span>
          <span>
            {t("J'accepte les")} <Link to="/cgu" target="_blank" rel="noopener noreferrer">{t("CGU")}</Link>, {t("la")}{" "}
            <Link to="/confidentialite" target="_blank" rel="noopener noreferrer">{t("politique de confidentialité")}</Link> {t("et les")}{" "}
            <Link to="/rules" target="_blank" rel="noopener noreferrer">{t("règles de bonne conduite")}</Link>.
            <span className="auth-req"> *</span>
          </span>
        </label>
        <label className="auth-check">
          <input type="checkbox" checked={newsletter} onChange={(e) => setNewsletter(e.target.checked)} />
          <span className="auth-box" aria-hidden="true"><CheckIcon /></span>
          <span>{t("Recevoir les nouveaux ultras et les actualités par email")} <span className="auth-muted">{t("(facultatif)")}</span></span>
        </label>
        <button className="v2-btn v2-btn-rust auth-submit" type="submit" disabled={saving}>
          {saving ? "…" : t("Continuer")}
        </button>
      </form>
    </>
  );
}

function NameStep({ onNext }) {
  const { user, profile, refreshProfile } = useAuth();
  // Par défaut, le nom affiché est le début de l'adresse email : on ne le
  // propose pas comme si c'était un choix.
  const fallback = user.email?.split("@")[0] || "";
  const current = profile?.display_name || "";
  const [name, setName] = useState(current === fallback ? "" : current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    const value = name.trim();
    if (!value || value === current) { onNext(); return; }
    setSaving(true);
    setError(null);
    const { data, error } = await supabase.from("profiles").update({ display_name: value }).eq("id", user.id).select("id");
    setSaving(false);
    if (error || !data?.length) { setError(t("Le nom n'a pas été enregistré. Réessaie.")); return; }
    refreshProfile();
    onNext();
  };

  return (
    <>
      <StepHead title={t("Comment on t'appelle ?")}>
        {t("Ton nom ou un pseudo. Il figure sur ton passeport ultra et signe tes avis.")}
      </StepHead>
      {error && <div className="error-box" role="alert">{error}</div>}
      <form onSubmit={submit} className="auth-form">
        <label className="auth-field">
          <span className="auth-label">{t("Nom affiché")}</span>
          <input className="auth-input" value={name} maxLength={60} autoComplete="nickname" onChange={(e) => setName(e.target.value)} placeholder={t("Ton nom ou pseudo")} />
          {!name.trim() && fallback && <span className="auth-hint">{t("Sans réponse, on affichera « {n} ».", { n: current || fallback })}</span>}
        </label>
        <button className="v2-btn v2-btn-rust auth-submit" type="submit" disabled={saving}>{saving ? "…" : t("Continuer")}</button>
      </form>
    </>
  );
}

function FavoritesStep({ onNext }) {
  const { user } = useAuth();
  const [discipline, setDiscipline] = useState(null);
  const [query, setQuery] = useState("");
  const [races, setRaces] = useState(null);
  const [failed, setFailed] = useState(false);
  const [favs, setFavs] = useState(() => new Set());
  const [error, setError] = useState(null);
  const busy = useRef(new Set());

  useEffect(() => {
    supabase.from("favorites").select("race_id").eq("user_id", user.id)
      .then(({ data }) => { if (data) setFavs((s) => new Set([...s, ...data.map((f) => f.race_id)])); });
  }, [user.id]);

  // Sans recherche : les fiches à venir les plus consultées, hors BRM (même
  // règle que « À la une »). Avec recherche : tout l'annuaire à venir.
  useEffect(() => {
    let alive = true;
    const q = query.trim();
    const timer = setTimeout(() => {
      let req = supabase.from("races").select(RACE_FIELDS)
        .eq("status", "published").eq("is_current", true)
        .gte("start_date", new Date().toISOString().slice(0, 10));
      if (discipline) req = req.eq("discipline", discipline);
      req = q.length >= 2
        ? req.ilike("name", `%${q.replace(/[%_\\]/g, "\\$&")}%`).order("start_date")
        : req.not("name", "ilike", "%BRM%").order("view_count", { ascending: false, nullsFirst: false });
      req.limit(SUGGESTIONS).then(({ data, error }) => {
        if (!alive) return;
        setFailed(!!error);
        setRaces(data || []);
      });
    }, q ? 300 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [discipline, query]);

  const toggle = async (id) => {
    if (busy.current.has(id)) return;
    busy.current.add(id);
    setError(null);
    const wasFav = favs.has(id);
    const flip = (on) => setFavs((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
    flip(!wasFav);
    const { error } = wasFav
      ? await supabase.from("favorites").delete().eq("user_id", user.id).eq("race_id", id)
      : await supabase.from("favorites").insert({ user_id: user.id, race_id: id });
    busy.current.delete(id);
    if (error) { flip(wasFav); setError(t("Le favori n'a pas été enregistré. Réessaie.")); }
  };

  return (
    <>
      <StepHead title={t("Quels ultras te tentent ?")}>
        {t("Touche le cœur pour les garder en favoris : tu retrouveras leurs dates dans ton passeport.")}
      </StepHead>
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="ob-filters">
        <input className="auth-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Chercher un ultra par son nom")} aria-label={t("Chercher un ultra par son nom")} />
        <div className="ob-chips" role="group" aria-label={t("Pratique")}>
          {[null, ...DISCIPLINES].map((d) => (
            <button key={d || "all"} type="button" aria-pressed={discipline === d} onClick={() => setDiscipline(d)}>{d ? t(d) : t("Tous")}</button>
          ))}
        </div>
      </div>
      {races === null ? (
        <p className="auth-hint">{t("Chargement…")}</p>
      ) : failed ? (
        <p className="auth-hint">{t("La liste n'a pas pu être chargée. Tu pourras ajouter des favoris depuis chaque fiche.")}</p>
      ) : races.length === 0 ? (
        <p className="auth-hint">{t("Aucun ultra à venir ne correspond.")}</p>
      ) : (
        <ul className="ob-races">
          {races.map((r) => {
            const on = favs.has(r.id);
            return (
              <li key={r.id}>
                <button type="button" className="ob-race" aria-pressed={on} onClick={() => toggle(r.id)}
                  aria-label={on ? t("Retirer {name} des favoris", { name: r.name }) : t("Ajouter {name} aux favoris", { name: r.name })}>
                  <DateTile race={r} size={52} />
                  <span className="ob-race-body">
                    <span className="ob-race-name">{r.name}</span>
                    <span className="ob-race-sub">{[statsLine(r), placeLine(r) || t(r.country)].filter(Boolean).join(" · ")}</span>
                  </span>
                  <svg className="ob-heart" width="24" height="24" viewBox="0 0 24 24" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="v2-btn v2-btn-rust auth-submit" onClick={onNext}>
        {favs.size ? tn(favs.size, "Continuer avec {n} favori", "Continuer avec {n} favoris") : t("Continuer sans favori")}
      </button>
    </>
  );
}

function PalmaresStep({ onFinish, from }) {
  const { user, profile } = useAuth();
  const name = profile?.display_name || user.email?.split("@")[0];
  return (
    <>
      <StepHead title={t("Tu as déjà terminé un ultra ?")}>
        {t("Ajoute-le à ton palmarès avec le fichier .FIT de ton compteur ou de ta montre. La distance, le dénivelé et le temps sont lus automatiquement.")}
      </StepHead>
      <div className="ob-passport">
        <svg className="auth-contours" viewBox="0 0 600 220" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
          {[200, 165, 130, 95].map((y) => <path key={y} d={`M-20 ${y} C 120 ${y - 50}, 220 ${y + 30}, 360 ${y - 25} S 560 ${y - 90}, 640 ${y - 60}`} />)}
        </svg>
        <span className="auth-eyebrow">{t("PASSEPORT ULTRA")}</span>
        <span className="ob-passport-name">{name}</span>
        <div className="auth-stats">
          <span><b>0</b>{t("ULTRA")}</span>
          <span><b>0</b>KM</span>
          <span><b>0</b>M D+</span>
        </div>
      </div>
      <p className="auth-hint ob-note">{t("Chaque ultra ajouté remplit ton passeport, à télécharger en PDF. Ton palmarès et tes traces ne sont visibles que par toi.")}</p>
      <div className="ob-actions">
        <button type="button" className="v2-btn v2-btn-rust auth-submit" onClick={() => onFinish("/account?ajouter=1#palmares", "palmares")}>{t("Ajouter un ultra terminé")}</button>
        <button type="button" className="v2-btn v2-btn-outline auth-submit" onClick={() => onFinish(from || "/ultras", from ? "retour" : "ultras")}>
          {from ? t("Reprendre où j'en étais") : t("Plus tard, voir les ultras")}
        </button>
      </div>
    </>
  );
}

function OrganizationStep({ onNext }) {
  const { user } = useAuth();
  const [org, setOrg] = useState(undefined); // undefined : lecture en cours
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [matches, setMatches] = useState([]);
  const [claimed, setClaimed] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabase.from("organizers").select("id, name").eq("linked_profile_id", user.id).maybeSingle()
      .then(({ data }) => setOrg(data || null));
  }, [user.id]);

  // L'organisation est peut-être déjà dans l'annuaire (saisie par l'équipe) :
  // on le signale plutôt que de créer un doublon.
  useEffect(() => {
    const q = name.trim();
    if (q.length < 3) { setMatches([]); return undefined; }
    let alive = true;
    const timer = setTimeout(() => {
      supabase.from("organizers").select("id, name").is("linked_profile_id", null)
        .ilike("name", `%${q.replace(/[%_\\]/g, "\\$&")}%`).limit(3)
        .then(({ data }) => { if (alive) setMatches(data || []); });
    }, 300);
    return () => { alive = false; clearTimeout(timer); };
  }, [name]);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError(t("Indique le nom de ton organisation, ou passe cette étape.")); return; }
    setSaving(true);
    setError(null);
    const { error } = await supabase.from("organizers")
      .insert({ name: name.trim(), website: website.trim() || null, linked_profile_id: user.id });
    setSaving(false);
    if (error) { setError(t("La fiche n'a pas été enregistrée. Réessaie.")); return; }
    onNext();
  };

  if (org === undefined) return <p className="auth-hint">{t("Chargement…")}</p>;

  if (org || claimed) {
    const mail = claimed && `mailto:hello@ultraride.eu?subject=${encodeURIComponent(t("Rattacher mon compte à {n}", { n: claimed.name }))}&body=${encodeURIComponent(t("Bonjour, j'organise {n}. Pouvez-vous rattacher sa fiche à mon compte {e} ?", { n: claimed.name, e: user.email }))}`;
    return (
      <>
        <StepHead title={(org || claimed).name}>
          {org
            ? t("Cette fiche organisateur est rattachée à ton compte. Tu peux la compléter à tout moment.")
            : t("Cette fiche existe déjà. Écris-nous pour qu'on la rattache à ton compte, avec ses ultras.")}
        </StepHead>
        {claimed && <a className="v2-btn v2-btn-outline auth-submit" href={mail}>{t("Demander le rattachement")}</a>}
        <button type="button" className="v2-btn v2-btn-rust auth-submit" onClick={onNext}>{t("Continuer")}</button>
        {claimed && <button type="button" className="auth-textlink ob-center" onClick={() => setClaimed(null)}>{t("Ce n'est pas mon organisation")}</button>}
      </>
    );
  }

  return (
    <>
      <StepHead title={t("Ton organisation")}>
        {t("Elle s'affiche dans l'encadré « Organisé par » de tous tes ultras. Tu ajouteras le logo et le résumé ensuite.")}
      </StepHead>
      {error && <div className="error-box" role="alert">{error}</div>}
      <form onSubmit={submit} className="auth-form">
        <label className="auth-field">
          <span className="auth-label">{t("Nom de l'organisation")}</span>
          <input className="auth-input" value={name} autoComplete="organization" onChange={(e) => setName(e.target.value)} placeholder="Collectif Baronnies Gravel" />
        </label>
        {matches.length > 0 && (
          <div className="ob-matches" role="status">
            <span className="auth-label">{t("Déjà dans l'annuaire. C'est toi ?")}</span>
            {matches.map((m) => <button key={m.id} type="button" onClick={() => setClaimed(m)}>{m.name}</button>)}
          </div>
        )}
        <label className="auth-field">
          <span className="auth-label">{t("Site web")} <span className="auth-muted">{t("(facultatif)")}</span></span>
          <input className="auth-input" inputMode="url" autoComplete="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="exemple.fr" />
        </label>
        <button className="v2-btn v2-btn-rust auth-submit" type="submit" disabled={saving}>{saving ? "…" : t("Continuer")}</button>
      </form>
      <button type="button" className="auth-textlink ob-center" onClick={onNext}>{t("Le faire plus tard")}</button>
    </>
  );
}

const PUBLISH_STEPS = [
  ["Tu remplis la fiche", "Dates, distance, dénivelé, départ, lien d'inscription. La version anglaise est créée automatiquement, et tu peux la corriger."],
  ["On la relit sous 48 h", "Chaque création ou modification est validée par l'équipe avant d'être en ligne."],
  ["Tu la gardes à jour", "Une fois l'épreuve passée, crée l'édition suivante en un clic depuis « Mes ultras »."],
];

function PublishStep({ onFinish }) {
  return (
    <>
      <StepHead title={t("Publie ton premier ultra")}>{t("C'est gratuit, et ça se passe en trois temps.")}</StepHead>
      <ol className="ob-how">
        {PUBLISH_STEPS.map(([title, text]) => (
          <li key={title}><div><strong>{t(title)}</strong><span>{t(text)}</span></div></li>
        ))}
      </ol>
      <div className="ob-actions">
        <button type="button" className="v2-btn v2-btn-rust auth-submit" onClick={() => onFinish("/organizer/races?nouveau=1", "publier")}>{t("Créer ma première fiche")}</button>
        <button type="button" className="v2-btn v2-btn-outline auth-submit" onClick={() => onFinish("/organizer/profile", "fiche")}>{t("Compléter ma fiche organisateur")}</button>
      </div>
    </>
  );
}

export default function Welcome() {
  const { user, profile, needsOnboarding, isOrganizer, finishTour, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const mainRef = useRef(null);

  const role = isOrganizer ? "organizer" : "participant";
  const steps = STEPS[role];
  const index = Math.max(0, steps.indexOf(params.get("etape")));
  const step = needsOnboarding ? "role" : steps[index];
  const ready = !loading && !!user && (needsOnboarding || !!profile);

  // Page d'où l'on vient, sauf celles qui mènent d'elles-mêmes à l'accueil.
  const rawFrom = location.state?.from;
  const from = rawFrom && !["/", "/account", "/login"].includes(rawFrom) ? rawFrom : null;

  useEffect(() => {
    if (!ready) return;
    if (step !== "role") markTourSeen(user.id);
    trackEvent("onboarding_step", { step, role: step === "role" ? undefined : role });
  }, [ready, step]); // eslint-disable-line react-hooks/exhaustive-deps

  // À chaque nouvelle étape : haut de page, et focus sur le titre pour les
  // lecteurs d'écran.
  const firstStep = useRef(true);
  useEffect(() => {
    if (!ready) return;
    if (firstStep.current) { firstStep.current = false; return; }
    window.scrollTo(0, 0);
    mainRef.current?.querySelector("[data-step-title]")?.focus({ preventScroll: true });
  }, [ready, step]);

  if (loading) return null;
  if (!user) return <Navigate to="/login?next=/bienvenue" replace />;
  if (!ready) return null;

  const goTo = (i) => navigate(`/bienvenue?etape=${steps[i]}`, { state: location.state });
  const next = () => goTo(index + 1);
  // On n'attend pas l'enregistrement : la copie locale suffit à ne plus
  // reproposer l'accueil sur cet appareil.
  const finish = (path, choice) => {
    finishTour();
    trackEvent("onboarding_done", { role, choice });
    navigate(path, { replace: true });
  };

  return (
    <main className="v2-wrap auth-page" ref={mainRef}>
      <div className="auth-shell auth-shell-single">
        <section className="auth-main">
          {step !== "role" && (
            <div className="ob-top">
              {index > 0 && <button type="button" className="auth-textlink" onClick={() => goTo(index - 1)}>{t("← Retour")}</button>}
              <span className="ob-count">{t("Étape {n} sur {total}", { n: index + 1, total: steps.length })}</span>
              <button type="button" className="auth-textlink ob-skip" onClick={() => finish(from || (isOrganizer ? "/organizer/races" : "/account"), "passer")}>{t("Passer l'accueil")}</button>
              <div className="ob-progress" aria-hidden="true">{steps.map((s, i) => <span key={s} className={i <= index ? "on" : ""} />)}</div>
            </div>
          )}
          {step === "role" && <RoleStep />}
          {step === "nom" && <NameStep onNext={next} />}
          {step === "favoris" && <FavoritesStep onNext={next} />}
          {step === "palmares" && <PalmaresStep onFinish={finish} from={from} />}
          {step === "organisation" && <OrganizationStep onNext={next} />}
          {step === "publier" && <PublishStep onFinish={finish} />}
        </section>
      </div>
    </main>
  );
}
