import { useEffect } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./lib/AuthContext";
import Header from "./components/Header";
import DisclaimerModal from "./components/DisclaimerModal";
import AnalyticsTracker from "./components/AnalyticsTracker";
import CookieBanner from "./components/CookieBanner";
import MobileTabBar from "./components/MobileTabBar";
import { AccountPrompt } from "./mobile/ui";
import NativeBridge from "./components/NativeBridge";
import AppSplash from "./components/AppSplash";
import ScrollToTop from "./components/ScrollToTop";
import { NotificationsScreen, NotificationInvite } from "./mobile/NotificationSettings";
import { HomeRoute, RaceRoute, AccountRoute } from "./mobile/routes";
import EventPage from "./pages/EventPage";
import Login from "./pages/Login";
import ResetPassword from "./pages/ResetPassword";
import AuthCallback from "./pages/AuthCallback";
import Welcome from "./pages/Welcome";
import OrganizerProfile from "./pages/OrganizerProfile";
import OrganizerRaces from "./pages/OrganizerRaces";
import OrganizerPage from "./pages/OrganizerPage";
import Rules from "./pages/Rules";
import Cookies from "./pages/Cookies";
import SubmitRace from "./pages/SubmitRace";
import Links from "./pages/Links";
import LegalPage from "./pages/LegalPage";
import cgu from "./content/cgu.md?raw";
import confidentialite from "./content/confidentialite.md?raw";
import leProjet from "./content/le-projet.md?raw";
import modeEmploi from "./content/mode-d-emploi.md?raw";
import leProjetEn from "./content/le-projet.en.md?raw";
import modeEmploiEn from "./content/mode-d-emploi.en.md?raw";
import { isEn, t } from "./lib/i18n";
import AdminLayout from "./admin/AdminLayout";
import PendingRaces from "./admin/PendingRaces";
import RacesManager from "./admin/RacesManager";
import CommentsModeration from "./admin/CommentsModeration";
import UsersManager from "./admin/UsersManager";
import OrganizersManager from "./admin/OrganizersManager";
import RaceSubmissions from "./admin/RaceSubmissions";
import Analytics from "./admin/Analytics";
import AdminOverview from "./admin/AdminOverview";
import InstagramGenerator from "./admin/InstagramGenerator";
import ImageOptimizer from "./admin/ImageOptimizer";
import QualityFamily from "./admin/QualityFamily";
import RaceUpdates from "./admin/RaceUpdates";
import NotificationsSender from "./admin/NotificationsSender";
import AdminSecurity from "./admin/AdminSecurity";
import MfaChallenge from "./components/MfaChallenge";
import { trackVisit } from "./lib/trackVisit";

// Compte Google / Apple pas encore finalisé (rôle + CGU) → /bienvenue,
// sauf sur les pages légales qu'il doit pouvoir lire.
const ONBOARDING_FREE = ["/bienvenue", "/auth/callback", "/cgu", "/confidentialite", "/rules", "/cookies"];
function OnboardingGate() {
  const { needsOnboarding } = useAuth();
  const { pathname } = useLocation();
  if (needsOnboarding && !ONBOARDING_FREE.includes(pathname)) return <Navigate to="/bienvenue" replace />;
  return null;
}

// Le code remplace la page demandée (sans redirection) : une fois validé, on
// se retrouve là où l'on allait, y compris sur /reset-password, où Supabase
// refuse de changer le mot de passe sans le code.
const MFA_FREE = ["/cgu", "/confidentialite", "/rules", "/cookies"];

export default function App() {
  const { mfaRequired } = useAuth();
  const { pathname } = useLocation();
  useEffect(() => { trackVisit(); }, []);

  return (
    <>
      <Header />
      <DisclaimerModal />
      <AnalyticsTracker />
      <CookieBanner />
      <NativeBridge />
      <NotificationInvite />
      <AppSplash />
      <ScrollToTop />
      <OnboardingGate />
      {mfaRequired && !MFA_FREE.includes(pathname) ? <MfaChallenge /> : <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/carte" element={<HomeRoute view="map" />} />
        <Route path="/ultras" element={<HomeRoute view="list" />} />
        <Route path="/courses/:id" element={<RaceRoute />} />
        <Route path="/evenements/:slug" element={<EventPage />} />
        <Route path="/organizers/:id" element={<OrganizerPage />} />
        <Route path="/notifications" element={<NotificationsScreen />} />
        <Route path="/login" element={<Login />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/bienvenue" element={<Welcome />} />
        <Route path="/organizer/profile" element={<OrganizerProfile />} />
        <Route path="/organizer/races" element={<OrganizerRaces />} />
        <Route path="/account" element={<AccountRoute />} />
        <Route path="/rules" element={<Rules />} />
        <Route path="/cookies" element={<Cookies />} />
        <Route path="/proposer-course" element={<SubmitRace />} />
        <Route path="/liens" element={<Links />} />
        <Route path="/ig" element={<Navigate to="/liens?utm_source=instagram&utm_medium=social&utm_campaign=bio" replace />} />
        <Route path="/fb" element={<Navigate to="/liens?utm_source=facebook&utm_medium=social&utm_campaign=bio" replace />} />
        <Route path="/cgu" element={<LegalPage content={cgu} title={t("CGU — UltraRide")} frOnly />} />
        <Route path="/confidentialite" element={<LegalPage content={confidentialite} title={t("Confidentialité — UltraRide")} frOnly />} />
        <Route path="/le-projet" element={<LegalPage content={isEn() ? leProjetEn : leProjet} title={t("Le projet — UltraRide")} />} />
        <Route path="/mode-d-emploi" element={<LegalPage content={isEn() ? modeEmploiEn : modeEmploi} title={t("Mode d'emploi — UltraRide")} className="nowrap-first-cols" />} />

        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminOverview />} />
          <Route path="a-valider" element={<PendingRaces />} />
          <Route path="analytics" element={<Analytics />} />
          <Route path="races" element={<RacesManager />} />
          <Route path="comments" element={<CommentsModeration />} />
          <Route path="users" element={<UsersManager />} />
          <Route path="organizers" element={<OrganizersManager />} />
          <Route path="submissions" element={<RaceSubmissions />} />
          <Route path="notifications" element={<NotificationsSender />} />
          <Route path="instagram" element={<InstagramGenerator />} />
          <Route path="images" element={<ImageOptimizer />} />
          <Route path="securite" element={<AdminSecurity />} />
          <Route path="mises-a-jour" element={<RaceUpdates />} />
          <Route path="qualite/:family" element={<QualityFamily />} />
        </Route>
      </Routes>}
      <MobileTabBar />
      <AccountPrompt />
    </>
  );
}
