import { useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../lib/AuthContext";
import { mfaErrorFr, verifiedFactors } from "../lib/mfa";
import { t } from "../lib/i18n";

const CODE_LENGTH = 6;

// Seconde étape de connexion des comptes protégés par Google Authenticator.
export default function MfaChallenge() {
  const { user, signOut } = useAuth();
  const factors = verifiedFactors(user);
  const [factorId, setFactorId] = useState(factors[0]?.id);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (value) => {
    if (busy || value.length !== CODE_LENGTH) return;
    setBusy(true);
    setError(null);
    // En cas de succès, la session passe en « aal2 » et cet écran disparaît.
    const { error: e } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: value });
    if (e) {
      setBusy(false);
      setCode("");
      setError(t(mfaErrorFr(e)));
    }
  };

  const onChange = (e) => {
    const v = e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(v);
    submit(v);
  };

  return (
    <main className="v2-wrap auth-page">
      <div className="auth-shell auth-shell-single">
        <section className="auth-main">
          <div className="auth-forgot-head">
            <h1 className="auth-h2">{t("Code de validation")}</h1>
            <p>{t("Ouvre Google Authenticator et saisis le code à 6 chiffres d'UltraRide.")}</p>
          </div>
          {error && <div className="error-box" role="alert">{error}</div>}
          <form className="auth-form" onSubmit={(e) => { e.preventDefault(); submit(code); }}>
            {factors.length > 1 && (
              <div className="auth-field">
                <label className="auth-label" htmlFor="mfa-device">{t("Appareil")}</label>
                <select id="mfa-device" className="auth-input" value={factorId} onChange={(e) => setFactorId(e.target.value)}>
                  {factors.map((f) => <option key={f.id} value={f.id}>{f.friendly_name || t("Téléphone")}</option>)}
                </select>
              </div>
            )}
            <div className="auth-field">
              <label className="auth-label" htmlFor="mfa-code">{t("Code à 6 chiffres")}</label>
              <input
                id="mfa-code" className="auth-input auth-code" type="text" inputMode="numeric"
                autoComplete="one-time-code" autoFocus value={code} onChange={onChange}
                placeholder={"•".repeat(CODE_LENGTH)} disabled={busy}
              />
            </div>
            <button className="v2-btn v2-btn-rust auth-submit" type="submit" disabled={busy || code.length < CODE_LENGTH}>
              {busy ? "…" : t("Valider le code")}
            </button>
            <p className="auth-foot">
              <button type="button" className="auth-textlink" onClick={() => signOut()}>{t("Se déconnecter")}</button>
            </p>
          </form>
        </section>
      </div>
    </main>
  );
}
