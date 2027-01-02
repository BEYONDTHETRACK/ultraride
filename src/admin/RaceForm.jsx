import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../lib/AuthContext";
import OrganizerQuickCreate from "./OrganizerQuickCreate";
import ImageUploadField from "../components/ImageUploadField";
import PlaceSearch from "../components/PlaceSearch";
import { EMEA_COUNTRIES, MONTHS } from "../lib/emea";

// L'identifiant d'URL est dérivé du libellé : le saisir à la main ouvrirait
// la porte aux divergences entre deux courses du même événement.
function slugify(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const EMPTY = {
  name: "", country: "", discipline: "Gravel", format: "course", mode: "Autonomie",
  parcours: "boucle", month: "", km: "", dplus: "", price: "", open: true,
  lat: "", lon: "", start_lat: "", start_lon: "", end_lat: "", end_lon: "",
  start_place: "", end_place: "", departure_time: "",
  start_date: "", end_date: "", registration_url: "",
  organizer_name: "", blurb: "", blurb_en: "", long_blurb: "", long_blurb_en: "", en_reviewed: false,
  event_name: "",
  status: "published", organizer_id: "", image_url: "",
  edition: "",
};

function editionYear(r) {
  if (r?.start_date) return String(r.start_date).slice(0, 4);
  return r?.next_edition || "";
}

// Échappe les jokers de ILIKE pour une comparaison de nom exacte (casse ignorée).
function escapeLike(str) {
  return str.replace(/[\\%_]/g, (c) => "\\" + c);
}

// Colonnes de `races` modifiables depuis ce formulaire.
const ALLOWED_COLUMNS = [
  "name","country","discipline","format","mode","parcours","month","km","dplus","open",
  "lat","lon","start_lat","start_lon","end_lat","end_lon","turn_lat","turn_lon",
  "start_place","end_place","departure_time","start_date","end_date",
  "organizer_name","organizer_id","terrain","next_edition","blurb","blurb_en","long_blurb","long_blurb_en","en_reviewed",
  "status","image_url","registration_url","event_name","event_slug","price","edition"
];

const NUMERIC_COLUMNS = [
  "km","dplus","price",
  "lat","lon","start_lat","start_lon","end_lat","end_lon","turn_lat","turn_lon",
];

// Choix exclusif en pastilles (remplace une liste déroulante courte).
function Choice({ label, value, options, onChange }) {
  return (
    <div className="field rf-choice">
      <label>{label}</label>
      <div className="rf-pills" role="radiogroup" aria-label={label.replace(" *", "")}>
        {options.map((o) => {
          const [v, l] = Array.isArray(o) ? o : [o, o];
          return (
            <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
              {l}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Section({ n, title, hint, children }) {
  return (
    <section className="rf-section">
      <header className="rf-section-head">
        <span className="rf-step">{n}</span>
        <div>
          <h3>{title}</h3>
          {hint && <p>{hint}</p>}
        </div>
      </header>
      <div className="rf-section-body">{children}</div>
    </section>
  );
}

export default function RaceForm({ race, onSaved, onCancel }) {
  const { isAdmin, isOrganizer, user } = useAuth();
  const [form, setForm] = useState(race ? { ...EMPTY, ...race, organizer_id: race.organizer_id || "" } : EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [organizerList, setOrganizerList] = useState([]);
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [linkedOrganizer, setLinkedOrganizer] = useState(null);
  const [deletionRequested, setDeletionRequested] = useState(!!race?.deletion_requested);
  const [requestingDeletion, setRequestingDeletion] = useState(false);
  // Création uniquement : ultras déjà référencés sous le même nom, et choix
  // de l'utilisateur ("new" = ultra différent, sinon lineage_id rattaché).
  const [homonyms, setHomonyms] = useState([]);
  const [lineageChoice, setLineageChoice] = useState(null);

  const loadOrganizers = () => {
    supabase
      .from("organizers")
      .select("id, name")
      .order("name", { ascending: true })
      .then(({ data }) => setOrganizerList(data || []));
  };

  useEffect(() => {
    if (isAdmin) loadOrganizers();
  }, [isAdmin]);

  // Un organisateur ne choisit pas son organisation : c'est celle liée à son
  // compte. Sans ce rattachement automatique, la course partirait sans
  // organizer_id et n'afficherait ni logo ni liens sur sa fiche publique.
  useEffect(() => {
    if (isAdmin || !user) return;
    supabase
      .from("organizers")
      .select("id, name")
      .eq("linked_profile_id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        setLinkedOrganizer(data);
        setForm((f) => ({
          ...f,
          organizer_id: f.organizer_id || data.id,
          organizer_name: f.organizer_name || data.name,
        }));
      });
  }, [isAdmin, user]);

  // Détection des homonymes pendant la saisie du nom (création seulement).
  useEffect(() => {
    if (race?.id) return;
    const name = (form.name || "").trim();
    if (name.length < 3) { setHomonyms([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase
        .from("races")
        .select("id, name, discipline, edition, lineage_id, start_date, next_edition, km, organizer_name, status")
        .ilike("name", escapeLike(name))
        .neq("status", "rejected")
        .order("edition", { ascending: false });
      // Une ligne par ultra (lignée) : la plus récente édition visible.
      const byLineage = new Map();
      (data || []).forEach((r) => {
        const cur = byLineage.get(r.lineage_id);
        if (!cur) byLineage.set(r.lineage_id, { ...r, maxEdition: r.edition });
        else cur.maxEdition = Math.max(cur.maxEdition, r.edition);
      });
      const list = [...byLineage.values()];
      setHomonyms(list);
      setLineageChoice((c) => (c === "new" || list.some((h) => h.lineage_id === c) ? c : null));
    }, 400);
    return () => clearTimeout(t);
  }, [form.name, race?.id]);

  const chooseLineage = (choice) => {
    setLineageChoice(choice);
    const h = homonyms.find((x) => x.lineage_id === choice);
    // Numéro proposé : l'édition suivante de l'ultra choisi, modifiable.
    setForm((f) => ({ ...f, edition: h ? String(h.maxEdition + 1) : f.edition }));
  };

  const field = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  // Une correction à la main de l'anglais le marque « relu » : il ne sera plus
  // écrasé par la traduction automatique.
  const fieldEn = (key, value) => setForm((f) => ({ ...f, [key]: value, en_reviewed: true }));

  // Version anglaise : traduite automatiquement à la publication (Edge
  // Function translate-race). enStale = le français enregistré a changé depuis
  // la dernière version anglaise relue.
  const [enStale, setEnStale] = useState(false);
  const [enBusy, setEnBusy] = useState(false);
  const [enMsg, setEnMsg] = useState(null);
  useEffect(() => {
    if (!race?.id || !race.en_reviewed) return;
    supabase.rpc("race_fr_md5", { p_blurb: race.blurb, p_long: race.long_blurb, p_terrain: race.terrain })
      .then(({ data }) => setEnStale(!!data && data !== race.en_source_md5));
  }, [race?.id]);
  const frUnsaved = !!race?.id && ((form.blurb || "") !== (race.blurb || "") || (form.long_blurb || "") !== (race.long_blurb || ""));
  const regenerateEn = async () => {
    if (!race?.id || frUnsaved) {
      setEnMsg("Enregistre d'abord la fiche : la traduction part du texte français enregistré.");
      return;
    }
    setEnBusy(true);
    setEnMsg(null);
    const { data, error } = await supabase.functions.invoke("translate-race", { body: { race_id: race.id, force: true } });
    setEnBusy(false);
    if (error || !data || data.error) {
      setEnMsg("La traduction n'a pas abouti, réessaie dans un instant.");
      return;
    }
    setForm((f) => ({ ...f, blurb_en: data.blurb_en || "", long_blurb_en: data.long_blurb_en || "", en_reviewed: false }));
    setEnStale(false);
    setEnMsg("Version anglaise régénérée à partir du français.");
  };
  const numOrNull = (v) => (v === "" || v === null ? null : Number(v));

  const handleSubmit = async (e) => {
    e.preventDefault();

    // `required` ne couvre pas PlaceSearch ni ImageUploadField : une fiche sans
    // coordonnées GPS fait planter la carte Leaflet de la page détail.
    const missing = [];
    if (!form.image_url) missing.push("Image de la course");
    if (!form.start_place || form.start_lat === "" || form.start_lat == null || form.start_lon === "" || form.start_lon == null)
      missing.push("Lieu de départ (choisis une suggestion dans la liste pour récupérer les coordonnées GPS)");
    if (!form.end_place || form.end_lat === "" || form.end_lat == null || form.end_lon === "" || form.end_lon == null)
      missing.push("Lieu d'arrivée (choisis une suggestion dans la liste pour récupérer les coordonnées GPS)");
    if (isAdmin && !form.organizer_id && !form.organizer_name?.trim())
      missing.push("Organisateur (lié ou nom libre)");
    if (!race?.id && homonyms.length > 0 && !lineageChoice)
      missing.push("Ultra du même nom déjà référencé : indique s'il s'agit d'une nouvelle édition ou d'un ultra différent");
    if (form.edition !== "" && form.edition != null) {
      const n = Number(form.edition);
      if (!Number.isInteger(n) || n < 1 || n > 500) missing.push("Numéro d'édition (nombre entier entre 1 et 500)");
    }
    if (form.start_date && form.end_date && form.end_date < form.start_date)
      missing.push("Date de fin postérieure ou égale à la date de début");
    if (missing.length) {
      setError("Champs manquants ou invalides : " + missing.join(", "));
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setSaving(true);
    setError(null);

    // Liste blanche : seules les colonnes éditables partent vers Supabase.
    // `form` contient aussi, en édition, tout ce que la ligne `race` portait
    // (id, created_by, gpx_track, colonnes ajoutées plus tard…).
    const payload = {};
    for (const key of ALLOWED_COLUMNS) {
      if (key in form) payload[key] = form[key];
    }

    for (const key of NUMERIC_COLUMNS) {
      if (key in payload) payload[key] = numOrNull(payload[key]);
    }
    // Sans coordonnées principales, la carte se rabat sur le point de départ.
    payload.lat = numOrNull(form.lat) ?? numOrNull(form.start_lat);
    payload.lon = numOrNull(form.lon) ?? numOrNull(form.start_lon);
    for (const key of ["start_date", "end_date", "organizer_id"]) {
      if (key in payload && payload[key] === "") payload[key] = null;
    }

    payload.event_name = form.event_name?.trim() || null;
    payload.event_slug = payload.event_name ? slugify(payload.event_name) : null;

    // Vide = numéro attribué automatiquement (édition suivante) à la création.
    payload.edition = form.edition === "" || form.edition == null ? null : Number(form.edition);
    if (race?.id && payload.edition === null) delete payload.edition;
    if (!race?.id) {
      if (lineageChoice === "new") {
        // Ultra différent d'un homonyme : nouvelle lignée explicite.
        payload.id = crypto.randomUUID();
        payload.lineage_id = payload.id;
      } else if (lineageChoice) {
        payload.lineage_id = lineageChoice;
      }
    }

    let result;
    if (race?.id) {
      result = await supabase.from("races").update(payload).eq("id", race.id);
    } else {
      result = await supabase.from("races").insert(payload);
    }

    setSaving(false);
    if (result.error) setError(result.error.message);
    else onSaved();
  };

  // L'organisateur ne peut pas supprimer lui-même : la politique RLS réserve
  // le DELETE à l'admin. Il signale donc la fiche, avec un motif, et
  // l'administrateur tranche. L'exception posée dans le trigger évite que
  // cette mise à jour renvoie la course en validation.
  const requestDeletion = async () => {
    const reason = window.prompt(
      "Pourquoi cet ultra doit-il être retiré du répertoire ?\n(édition annulée, doublon, erreur de saisie…)",
      ""
    );
    if (reason === null) return;
    if (!reason.trim()) {
      setError("Merci d'indiquer un motif : il aide l'administrateur à traiter la demande.");
      return;
    }

    setRequestingDeletion(true);
    setError(null);
    const { error } = await supabase
      .from("races")
      .update({ deletion_requested: true, deletion_reason: reason.trim() })
      .eq("id", race.id);
    setRequestingDeletion(false);

    if (error) setError(error.message);
    else setDeletionRequested(true);
  };

  const cancelDeletionRequest = async () => {
    setRequestingDeletion(true);
    setError(null);
    const { error } = await supabase
      .from("races")
      .update({ deletion_requested: false, deletion_reason: null })
      .eq("id", race.id);
    setRequestingDeletion(false);

    if (error) setError(error.message);
    else setDeletionRequested(false);
  };

  return (
    <form onSubmit={handleSubmit} className="rf">
      <header className="rf-head">
        <span className="rf-eyebrow">{race?.id ? "MODIFICATION" : "NOUVEL ULTRA"}</span>
        <h2 className="rf-title">{race?.id ? (form.name || "Modifier l'ultra") : "Soumettre un ultra"}</h2>
        {!isAdmin && (
          <p className="rf-intro">
            Ta soumission sera relue par un administrateur avant d'apparaître dans le répertoire.
            {race?.status === "published" && " Une fois enregistrée, la fiche repasse en validation."}
          </p>
        )}
      </header>
      {error && <div className="error-box">{error}</div>}

      <Section n="1" title="L'ultra" hint="Nom, édition et visuel principal.">
      <div className="field">
        <label>Nom *</label>
        <input required value={form.name} onChange={(e) => field("name", e.target.value)} />
      </div>

      {!race?.id && homonyms.length > 0 && (
        <div className="card" style={{ marginBottom: 16, borderColor: "var(--rust, #C4622D)" }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>
            {homonyms.length === 1 ? "Un ultra porte déjà ce nom." : "Plusieurs ultras portent déjà ce nom."}{" "}
            S'agit-il d'une nouvelle édition ?
          </div>
          <div style={{ display: "grid", gap: 6 }}>
            {homonyms.map((h) => (
              <label key={h.lineage_id} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontWeight: 400 }}>
                <input
                  type="radio"
                  name="lineage-choice"
                  checked={lineageChoice === h.lineage_id}
                  onChange={() => chooseLineage(h.lineage_id)}
                  style={{ width: "auto", marginTop: 3 }}
                />
                <span>
                  Oui, nouvelle édition de <strong>{h.name}</strong>
                  <span className="muted mono" style={{ fontSize: 12 }}>
                    {" "}— {[h.discipline, h.km ? `${h.km} km` : null, `dernière édition : ${h.maxEdition}`, editionYear(h), h.organizer_name].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </label>
            ))}
            <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontWeight: 400 }}>
              <input
                type="radio"
                name="lineage-choice"
                checked={lineageChoice === "new"}
                onChange={() => chooseLineage("new")}
                style={{ width: "auto", marginTop: 3 }}
              />
              <span>Non, c'est un ultra différent</span>
            </label>
          </div>
        </div>
      )}

      <div className="field">
        <label>Numéro d'édition</label>
        <input
          type="number"
          min={1}
          max={500}
          step={1}
          value={form.edition ?? ""}
          onChange={(e) => field("edition", e.target.value)}
          placeholder={race?.id ? "" : "Automatique"}
          style={{ maxWidth: 140 }}
        />
        <div className="field-hint">
          Le numéro officiel de cette édition (ex. 10 pour la 10e édition).
          {!race?.id && " Laisse vide pour qu'il soit attribué automatiquement."}
        </div>
      </div>

      <ImageUploadField
        label="Image de l'ultra *"
        value={form.image_url}
        onChange={(v) => field("image_url", v)}
        folder="races"
      />

      <div className="field">
        <label>Événement</label>
        <input
          value={form.event_name || ""}
          onChange={(e) => field("event_name", e.target.value)}
          placeholder="Race Across France"
        />
        <div className="field-hint">
          Facultatif. Renseigné à l'identique sur plusieurs ultras, ce libellé les regroupe en une
          seule carte dans le répertoire, avec une page dédiée listant les formats.
        </div>
      </div>
      </Section>

      <Section n="2" title="Type d'épreuve">
      <div className="grid-2">
        <div className="field">
          <label>Pays *</label>
          <select required value={form.country} onChange={(e) => field("country", e.target.value)}>
            <option value="">— Sélectionner —</option>
            {EMEA_COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <Choice label="Discipline *" value={form.discipline} options={["Gravel", "Route", "VTT"]}
          onChange={(v) => field("discipline", v)} />
      </div>
      <Choice label="Format *" value={form.format}
        options={[["course", "Course"], ["aventure", "Aventure"], ["endurance", "Endurance"]]}
        onChange={(v) => field("format", v)} />
      <Choice label="Mode *" value={form.mode} options={["Autonomie", "Semi-autonomie", "Assisté"]}
        onChange={(v) => field("mode", v)} />
      <Choice label="Parcours *" value={form.parcours}
        options={[["boucle", "Boucle"], ["point", "Point à point"], ["ar", "Aller-retour"]]}
        onChange={(v) => field("parcours", v)} />
      </Section>

      <Section n="3" title="Parcours" hint="Distance, dénivelé, départ et arrivée.">
      <div className="grid-2">
        <div className="field">
          <label>Distance (km) *</label>
          <input required type="number" value={form.km ?? ""} onChange={(e) => field("km", e.target.value)} />
        </div>
        <div className="field">
          <label>Dénivelé + (m) *</label>
          <input required type="number" value={form.dplus ?? ""} onChange={(e) => field("dplus", e.target.value)} />
        </div>
      </div>

      <PlaceSearch
        label="Lieu de départ *"
        value={form.start_place}
        placeholder="Place de la Cathédrale, Strasbourg…"
        onSelect={({ name, lat, lon }) => setForm((f) => {
          // Saisie libre (lat/lon null) : on efface les coordonnées, sinon
          // celles de l'ancien lieu resteraient attachées au nouveau nom.
          const next = { ...f, start_place: name, start_lat: lat ?? "", start_lon: lon ?? "" };
          if (f.parcours === "boucle" && lat != null && lon != null && !f.end_place) {
            next.end_place = name;
            next.end_lat = lat;
            next.end_lon = lon;
          }
          return next;
        })}
      />

      <PlaceSearch
        label="Lieu d'arrivée *"
        value={form.end_place}
        placeholder="Esplanade, Argelès-sur-Mer…"
        onSelect={({ name, lat, lon }) => setForm((f) => ({
          ...f,
          end_place: name,
          end_lat: lat ?? "",
          end_lon: lon ?? "",
        }))}
      />

      </Section>

      <Section n="4" title="Dates" hint="Le mois se remplit tout seul à partir de la date de début.">
      <div className="grid-2">
        <div className="field">
          <label>Date de début *</label>
          <input
            required
            type="date"
            value={form.start_date || ""}
            onChange={(e) => {
              const v = e.target.value;
              setForm((f) => {
                const m = v ? MONTHS[Number(v.slice(5, 7)) - 1] : null;
                return { ...f, start_date: v, ...(m ? { month: m } : {}) };
              });
            }}
          />
          <div className="field-hint">jj/mm/aaaa — date du jour de départ officiel</div>
        </div>
        <div className="field">
          <label>Date de fin *</label>
          <input
            required
            type="date"
            value={form.end_date || ""}
            onChange={(e) => field("end_date", e.target.value)}
          />
          <div className="field-hint">jj/mm/aaaa — date limite d'arrivée</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="field">
          <label>Mois *</label>
          <select required value={form.month} onChange={(e) => field("month", e.target.value)}>
            <option value="">— Sélectionner —</option>
            {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Heure de départ *</label>
          <input required value={form.departure_time || ""} onChange={(e) => field("departure_time", e.target.value)} placeholder="7h21" />
        </div>
      </div>
      </Section>

      <Section n="5" title="Inscriptions">
      <div className="field">
        <label>Prix d'inscription (€)</label>
        <input
          type="number"
          min="0"
          step="0.01"
          value={form.price ?? ""}
          onChange={(e) => field("price", e.target.value)}
          placeholder="149"
        />
        <div className="field-hint">
          Le tarif le plus bas. Laisse vide s'il n'est pas encore fixé : le répertoire n'affichera
          alors aucune indication de prix, plutôt qu'un montant faux.
        </div>
      </div>

      <label className="rf-toggle">
        <input type="checkbox" checked={!!form.open} onChange={(e) => field("open", e.target.checked)} />
        <span className="rf-toggle-track" aria-hidden="true"><span /></span>
        <span>Inscriptions {form.open ? "ouvertes" : "fermées"}</span>
      </label>

      <div className="field">
        <label>Lien d'inscription</label>
        <input
          type="url"
          value={form.registration_url || ""}
          onChange={(e) => field("registration_url", e.target.value)}
          placeholder="https://..."
        />
        <div className="field-hint">
          URL vers la page d'inscription du prestataire (HelloAsso, site officiel, etc.)
        </div>
      </div>

      </Section>

      <Section n="6" title="Organisateur">

      {isAdmin ? (
        <div className="grid-2">
          <div className="field">
            <label>Organisateur lié</label>
            <select value={form.organizer_id || ""} onChange={(e) => field("organizer_id", e.target.value)}>
              <option value="">— Aucun (nom libre ci-dessous) —</option>
              {organizerList.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
            <div className="field-hint">Ses coordonnées (site, réseaux) s'affichent automatiquement sur la fiche course.</div>
            {showQuickCreate ? (
              <OrganizerQuickCreate
                onCreated={(o) => {
                  setOrganizerList((list) => [...list, o].sort((a, b) => a.name.localeCompare(b.name)));
                  field("organizer_id", o.id);
                  setShowQuickCreate(false);
                }}
                onCancel={() => setShowQuickCreate(false)}
              />
            ) : (
              <button type="button" className="filter-reset" style={{ marginTop: 6 }} onClick={() => setShowQuickCreate(true)}>
                + Créer un nouvel organisateur
              </button>
            )}
          </div>
          <div className="field">
            <label>Organisateur (nom libre, si aucun lié)</label>
            <input value={form.organizer_name || ""} onChange={(e) => field("organizer_name", e.target.value)} />
          </div>
        </div>
      ) : (
        <div className="field">
          <label>Organisateur *</label>
          {linkedOrganizer ? (
            <>
              <input value={linkedOrganizer.name} disabled />
              <div className="field-hint">
                Cet ultra sera rattaché à ta fiche organisateur : ton logo et tes liens
                s'afficheront automatiquement dessus.
              </div>
            </>
          ) : (
            <>
              <input
                required
                value={form.organizer_name || ""}
                onChange={(e) => field("organizer_name", e.target.value)}
                placeholder="Nom affiché"
              />
              <div className="error-box" style={{ marginTop: 8 }}>
                Aucune fiche organisateur n'est liée à ce compte ({user?.email}). Renseigne-la dans
                « Fiche organisateur » avant de soumettre : sans elle, ni ton logo ni tes liens
                n'apparaîtront sur l'ultra.
              </div>
            </>
          )}
        </div>
      )}

      </Section>

      <Section n="7" title="Présentation" hint="La description courte apparaît sur les cartes, la longue sur la fiche.">
      <div className="field">
        <label>Description courte *</label>
        <textarea required rows={2} value={form.blurb || ""} onChange={(e) => field("blurb", e.target.value)}
          placeholder="Une phrase qui donne envie : le terrain, l'ambiance, ce qui rend l'épreuve unique." />
        <div className={`field-hint${(form.blurb || "").length > 220 ? " rf-over" : ""}`}>{(form.blurb || "").length} / 220 caractères conseillés{(form.blurb || "").length > 220 ? " : le texte sera coupé sur les cartes" : ""}</div>
      </div>

      <div className="field">
        <label>Description longue *</label>
        <textarea required rows={6} value={form.long_blurb || ""} onChange={(e) => field("long_blurb", e.target.value)}
          placeholder="Le parcours, les points de passage, le règlement, l'esprit de l'épreuve…" />
      </div>

      <div className="rf-en">
        <div className="rf-en-head">
          <strong>🇬🇧 Version anglaise</strong>
          <span className={`rf-en-tag${form.en_reviewed ? " is-reviewed" : ""}`}>
            {form.en_reviewed ? "Relue" : (form.long_blurb_en || form.blurb_en) ? "Traduite automatiquement" : "Traduite automatiquement à la publication"}
          </span>
        </div>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Elle s'affiche aux visiteurs qui consultent UltraRide en anglais. Tu peux la corriger : une version corrigée n'est plus remplacée automatiquement.
        </p>
        {enStale && (
          <p className="rf-en-warn">Le texte français a changé depuis cette version anglaise. Régénère-la ou mets-la à jour à la main.</p>
        )}
        <div className="field">
          <label>Short description (English)</label>
          <textarea rows={2} value={form.blurb_en || ""} onChange={(e) => fieldEn("blurb_en", e.target.value)}
            placeholder="Short description in English, also used on the bilingual Instagram cards." />
          <div className={`field-hint${(form.blurb_en || "").length > 120 ? " rf-over" : ""}`}>{(form.blurb_en || "").length} / 120 caractères conseillés pour la vignette Instagram</div>
        </div>
        <div className="field">
          <label>Full description (English)</label>
          <textarea rows={6} value={form.long_blurb_en || ""} onChange={(e) => fieldEn("long_blurb_en", e.target.value)}
            placeholder="The route, checkpoints, rules, the spirit of the event…" />
        </div>
        {race?.id && (isAdmin || race.status === "published") && (
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={regenerateEn} disabled={enBusy}>
              {enBusy ? "Traduction en cours…" : "Régénérer depuis le français"}
            </button>
            {enMsg && <span className="field-hint">{enMsg}</span>}
          </div>
        )}
      </div>
      </Section>

      {isAdmin && (
        <div className="field">
          <label>Statut</label>
          <select value={form.status} onChange={(e) => field("status", e.target.value)}>
            <option value="draft">Brouillon</option>
            <option value="pending">En attente</option>
            <option value="published">Publiée</option>
            <option value="rejected">Refusée</option>
          </select>
        </div>
      )}

      <div className="rf-actions">
        <button className="rf-btn" type="button" onClick={onCancel}>Annuler</button>
        <button className="v2-btn v2-btn-rust" type="submit" disabled={saving}>
          {saving ? "Enregistrement…" : isAdmin ? "Enregistrer" : "Envoyer pour validation"}
        </button>
      </div>

      {!isAdmin && race?.id && (
        <div className="deletion-request">
          {deletionRequested ? (
            <>
              <div className="deletion-request-label">Suppression demandée</div>
              <p className="muted" style={{ fontSize: 13, margin: "4px 0 10px" }}>
                Un administrateur va examiner ta demande. L'ultra reste visible dans le répertoire
                jusqu'à ce qu'il la traite.
              </p>
              <button
                type="button"
                className="btn"
                disabled={requestingDeletion}
                onClick={cancelDeletionRequest}
              >
                Annuler ma demande
              </button>
            </>
          ) : (
            <>
              <div className="deletion-request-label">Cet ultra ne doit plus figurer au répertoire ?</div>
              <p className="muted" style={{ fontSize: 13, margin: "4px 0 10px" }}>
                Tu ne peux pas la supprimer toi-même : signale-la avec un motif, un administrateur
                s'en chargera.
              </p>
              <button
                type="button"
                className="btn btn-danger"
                disabled={requestingDeletion}
                onClick={requestDeletion}
              >
                {requestingDeletion ? "Envoi…" : "Demander la suppression"}
              </button>
            </>
          )}
        </div>
      )}
    </form>
  );
}
