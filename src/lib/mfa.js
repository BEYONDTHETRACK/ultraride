// Double authentification par application (Google Authenticator, TOTP).

export const verifiedFactors = (user) =>
  (user?.factors || []).filter((f) => f.factor_type === "totp" && f.status === "verified");

// Niveau de la session, lu dans le jeton : « aal2 » = code à 6 chiffres saisi.
function sessionLevel(session) {
  try {
    const part = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part)).aal || "aal1";
  } catch {
    return "aal1";
  }
}

// Simple aiguillage d'affichage : la vraie barrière est is_admin(), en base.
export const needsMfaCode = (session) =>
  !!session && verifiedFactors(session.user).length > 0 && sessionLevel(session) !== "aal2";

export function mfaErrorFr(error) {
  const code = error?.code;
  if (code === "mfa_verification_failed" || code === "mfa_challenge_expired") {
    return "Code incorrect ou expiré. Saisis le code affiché en ce moment dans l'application.";
  }
  if (error?.status === 429) return "Trop d'essais. Patiente une minute avant de réessayer.";
  if (code === "mfa_totp_enroll_not_enabled") return "L'association d'une application n'est pas activée dans Supabase (Authentication > Multi-Factor).";
  return error?.message || "Erreur inconnue";
}
