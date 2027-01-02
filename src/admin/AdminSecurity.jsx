import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { mfaErrorFr } from "../lib/mfa";

const fmtDate = (d) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

// Onglet « Sécurité » : téléphones associés à ce compte admin (Google
// Authenticator). Dès qu'un téléphone est associé, la base n'accorde plus les
// droits admin sans le code à 6 chiffres.
export default function AdminSecurity() {
  const [factors, setFactors] = useState(null);
  const [pending, setPending] = useState(null); // association en cours : { id, qr, secret }
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.auth.mfa.listFactors();
    if (e) { setError(mfaErrorFr(e)); return []; }
    const all = (data.all || []).filter((f) => f.factor_type === "totp");
    setFactors(all.filter((f) => f.status === "verified"));
    return all;
  }, []);

  useEffect(() => { load(); }, [load]);

  const start = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setInfo(null);
    // Une association abandonnée en route laisse un appareil non vérifié : on l'enlève.
    for (const f of (await load()).filter((x) => x.status !== "verified")) {
      await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error: err } = await supabase.auth.mfa.enroll({
      factorType: "totp", issuer: "UltraRide", friendlyName: name.trim(),
    });
    setBusy(false);
    if (err) {
      setError(err.code === "mfa_factor_name_conflict" ? "Un appareil porte déjà ce nom." : mfaErrorFr(err));
      return;
    }
    setCode("");
    setPending({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };

  const confirm = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: pending.id, code });
    setBusy(false);
    if (err) { setError(mfaErrorFr(err)); setCode(""); return; }
    setPending(null);
    setName("");
    setInfo("Appareil associé. Le code sera demandé à chaque nouvelle connexion de ce compte.");
    load();
  };

  const cancel = async () => {
    await supabase.auth.mfa.unenroll({ factorId: pending.id });
    setPending(null);
    setError(null);
  };

  const remove = async (f) => {
    setBusy(true); setError(null); setInfo(null);
    const { error: err } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    if (!err) await supabase.auth.refreshSession();
    setBusy(false);
    setRemoving(null);
    if (err) { setError(mfaErrorFr(err)); return; }
    setInfo(`« ${f.friendly_name} » est retiré.`);
    load();
  };

  return (
    <div style={{ maxWidth: 640 }}>
      <h1 className="h1">Sécurité</h1>
      <p className="muted" style={{ marginTop: -8, marginBottom: 16 }}>
        Un code à 6 chiffres, affiché par Google Authenticator sur ton téléphone, est demandé en plus du mot de passe.
      </p>

      {error && <div className="error-box" role="alert">{error}</div>}
      {info && <div className="success-box" role="status">{info}</div>}

      <div className="panel" style={{ marginBottom: 16 }}>
        {factors === null ? (
          <p className="muted">Chargement…</p>
        ) : factors.length === 0 ? (
          <p style={{ margin: 0 }}><strong>Aucun appareil associé.</strong> L'admin n'est protégé que par le mot de passe.</p>
        ) : (
          <>
            {factors.map((f) => (
              <div key={f.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "8px 0", flexWrap: "wrap" }}>
                <span><strong>{f.friendly_name}</strong> <span className="muted">associé le {fmtDate(f.created_at)}</span></span>
                {removing === f.id ? (
                  <span style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="btn btn-danger" disabled={busy} onClick={() => remove(f)}>Confirmer le retrait</button>
                    <button type="button" className="btn" onClick={() => setRemoving(null)}>Annuler</button>
                  </span>
                ) : (
                  <button type="button" className="btn" onClick={() => setRemoving(f.id)}>Retirer</button>
                )}
              </div>
            ))}
            {factors.length === 1 && (
              <p className="field-hint">
                Associe un second appareil (tablette, autre téléphone) : si tu perds le premier, tu pourras toujours entrer.
              </p>
            )}
          </>
        )}
      </div>

      {factors !== null && !pending && (
        <form className="panel" onSubmit={start}>
          <div className="field">
            <label htmlFor="mfa-name">Nom du {factors.length ? "nouvel appareil" : "téléphone"}</label>
            <input id="mfa-name" required maxLength={40} placeholder="Ex. : iPhone" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
            {factors.length ? "Associer un autre appareil" : "Associer Google Authenticator"}
          </button>
        </form>
      )}

      {pending && (
        <form className="panel" onSubmit={confirm}>
          <p style={{ marginTop: 0 }}>
            <strong>1.</strong> Dans Google Authenticator, touche <strong>+</strong> puis <strong>Scanner un code QR</strong>.
          </p>
          <img src={pending.qr} alt="Code QR à scanner avec Google Authenticator" width="200" height="200" style={{ background: "#fff", padding: 8, borderRadius: 8 }} />
          <p className="field-hint">
            Impossible de scanner ? Choisis « Saisir une clé de configuration » et entre :{" "}
            <span className="mono" style={{ wordBreak: "break-all" }}>{pending.secret}</span>
          </p>
          <div className="field">
            <label htmlFor="mfa-confirm"><strong>2.</strong> Saisis le code affiché</label>
            <input
              id="mfa-confirm" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6}
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary" type="submit" disabled={busy || code.length !== 6}>Activer la protection</button>
            <button className="btn" type="button" disabled={busy} onClick={cancel}>Annuler</button>
          </div>
        </form>
      )}
    </div>
  );
}
