// Parcours d'accueil (/bienvenue) proposé une fois aux nouveaux comptes.
// L'état « terminé » vit dans user_metadata.onboarding_done_at (suit le compte
// d'un appareil à l'autre, aucune table à créer), doublé en local au cas où
// l'enregistrement échouerait.
const DONE_KEY = "ur-onboarding-done";
const SEEN_KEY = "ur-onboarding-seen";
const NEW_ACCOUNT_DAYS = 14;

// Pages où l'on propose l'accueil : celles où l'on arrive sans intention
// précise. Quelqu'un qui se connecte depuis une fiche n'est pas interrompu.
export const TOUR_ENTRY_PATHS = ["/", "/account"];

function read(storage, key) {
  try { return window[storage].getItem(key); } catch { return null; }
}
function write(storage, key, value) {
  try { window[storage].setItem(key, value); } catch { /* stockage indisponible */ }
}

export function isTourPending(user) {
  if (!user || user.user_metadata?.onboarding_done_at) return false;
  if (read("localStorage", DONE_KEY) === user.id) return false;
  const age = Date.now() - new Date(user.created_at).getTime();
  return age < NEW_ACCOUNT_DAYS * 86400000;
}

export const rememberTourDone = (userId) => write("localStorage", DONE_KEY, userId);

// Une seule proposition par visite : on peut quitter l'accueil par le menu
// sans y être renvoyé à chaque retour sur la page d'accueil.
let seenInMemory = null;
export const markTourSeen = (userId) => { seenInMemory = userId; write("sessionStorage", SEEN_KEY, userId); };
export const isTourSeen = (userId) => seenInMemory === userId || read("sessionStorage", SEEN_KEY) === userId;
