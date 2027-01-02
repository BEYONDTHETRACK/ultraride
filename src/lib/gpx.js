import { t } from "./i18n";
// Seuil au-delà duquel on considère que le vélo avance. En dessous, le temps
// est compté comme pause : à l'échelle d'un ultra, un arrêt ravito de 20 min
// et une heure de sommeil doivent sortir du temps de roulage.
const MOVING_THRESHOLD_KMH = 3;

// Au-delà de cette durée, un intervalle mérite une vérification de
// vraisemblance : les compteurs en « enregistrement intelligent » espacent
// parfois les points de plusieurs minutes tout en roulant, on ne peut donc
// pas écarter ces intervalles sur leur seule durée.
const SPARSE_GAP_S = 300;

// Vitesse au-delà de laquelle un long intervalle ne peut pas correspondre à
// du vélo : c'est un appareil éteint puis rallumé plus loin. On ne l'applique
// qu'aux longs intervalles, pour ne pas écarter les pointes en descente.
const MAX_PLAUSIBLE_KMH = 45;

// Shared by both GPX (XML) and FIT (binary) parsing.
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function downsample(points, target = 300) {
  const stride = Math.max(1, Math.floor(points.length / target));
  return points.filter((_, i) => i % stride === 0).map((p) => ({ lat: p.lat, lon: p.lon }));
}

function isRiding(meters, dt) {
  if (dt <= 0) return false;
  const kmh = (meters / 1000) / (dt / 3600);

  // Trop lent : arrêt ravito, sommeil, attente à un contrôle.
  if (kmh < MOVING_THRESHOLD_KMH) return false;

  // Long intervalle à vitesse impossible : l'appareil était éteint.
  return !(dt > SPARSE_GAP_S && kmh > MAX_PLAUSIBLE_KMH);
}

// Calcule le temps écoulé et le temps de roulage à partir des points bruts
// (avant sous-échantillonnage : sous-échantillonner d'abord fausserait les
// vitesses instantanées et donc la détection des arrêts).
function computeTimes(points) {
  const timed = points.filter((p) => p.time != null);
  if (timed.length < 2) return { totalSeconds: null, movingSeconds: null };

  const totalSeconds = Math.max(0, Math.round((timed[timed.length - 1].time - timed[0].time) / 1000));

  let movingSeconds = 0;
  for (let i = 1; i < timed.length; i++) {
    const dt = (timed[i].time - timed[i - 1].time) / 1000;
    const meters = haversineMeters(timed[i - 1].lat, timed[i - 1].lon, timed[i].lat, timed[i].lon);
    if (!isRiding(meters, dt)) continue;

    movingSeconds += dt;
  }

  return { totalSeconds, movingSeconds: Math.round(movingSeconds) };
}

export function parseGPXFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(reader.result, "application/xml");
        if (doc.querySelector("parsererror")) {
          reject(new Error("Fichier GPX invalide."));
          return;
        }
        const nodes = [...doc.querySelectorAll("trkpt"), ...doc.querySelectorAll("rtept")];
        if (nodes.length === 0) {
          reject(new Error("Aucun point de trace trouvé dans ce fichier GPX."));
          return;
        }
        const points = nodes.map((n) => {
          const eleEl = n.querySelector("ele");
          const timeEl = n.querySelector("time");
          let time = null;
          if (timeEl) {
            const parsed = Date.parse(timeEl.textContent);
            if (!Number.isNaN(parsed)) time = parsed;
          }
          return {
            lat: parseFloat(n.getAttribute("lat")),
            lon: parseFloat(n.getAttribute("lon")),
            ele: eleEl ? parseFloat(eleEl.textContent) : null,
            time,
          };
        }).filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lon));

        let distanceM = 0;
        let elevationGain = 0;
        for (let i = 1; i < points.length; i++) {
          distanceM += haversineMeters(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon);
          if (points[i].ele != null && points[i - 1].ele != null) {
            const diff = points[i].ele - points[i - 1].ele;
            if (diff > 0) elevationGain += diff;
          }
        }

        const { totalSeconds, movingSeconds } = computeTimes(points);

        resolve({
          points: downsample(points),
          distanceKm: Math.round((distanceM / 1000) * 10) / 10,
          elevationGain: Math.round(elevationGain),
          totalSeconds,
          movingSeconds,
        });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error("Impossible de lire ce fichier."));
    reader.readAsText(file);
  });
}

// FIT stores lat/lon in "semicircles" on some devices/exports and in plain
// degrees on others depending on the encoder — detect and convert safely.
function toDegrees(v) {
  if (v == null) return null;
  return Math.abs(v) > 180 ? v * (180 / 2147483648) : v;
}

// En dessous, un déplacement GPS sans distance compteur n'est que du bruit ou
// une fin de sortie compteur arrêté : on garde la mesure de l'appareil.
const MIN_UNMEASURED_M = 1000;

// Distance totale d'après le compteur, y compris pour un fichier qui réunit
// plusieurs sorties (un FIT par jour assemblé avec fitfiletools.com, par ex.).
// Selon l'outil, la distance cumulée y repart de zéro à chaque sortie, ou
// n'avance plus après la première : lire la dernière valeur ne suffit pas.
// `rows` : enregistrements dans l'ordre, { lat, lon, time, distance }.
// Renvoie null si l'appareil n'a fourni aucune distance.
export function deviceDistanceMeters(rows, sessions = []) {
  let previousRides = 0; // sorties déjà terminées
  let last = 0; // dernière distance lue dans la sortie en cours
  let unmeasured = 0; // trajet GPS depuis que la distance n'avance plus
  let estimated = false;
  let prevPoint = null;

  const keepUnmeasured = () => {
    if (unmeasured < MIN_UNMEASURED_M) return;
    previousRides += unmeasured;
    estimated = true;
  };

  for (const row of rows) {
    const d = row.distance;
    // Un zéro isolé en pleine sortie est une valeur manquante, pas un départ.
    const advanced = d > last;
    const restarted = d > 0 && d < last / 2;

    if (restarted) {
      keepUnmeasured();
      previousRides += last;
    }
    if (advanced || restarted) {
      last = d;
      unmeasured = 0;
    }

    if (row.lat == null) continue;
    if (!advanced && !restarted && last > 0 && prevPoint) {
      const meters = haversineMeters(prevPoint.lat, prevPoint.lon, row.lat, row.lon);
      const dt = row.time != null && prevPoint.time != null ? (row.time - prevPoint.time) / 1000 : null;
      if (dt == null || isRiding(meters, dt)) unmeasured += meters;
    }
    prevPoint = row;
  }
  if (last === 0) return null;
  keepUnmeasured();

  const total = previousRides + last;
  if (!estimated) return total;

  // Une partie vient du GPS : les totaux de sortie écrits par l'appareil sont
  // plus précis, à condition de couvrir eux aussi tout le fichier.
  const sessionTotal = sessions.reduce((sum, s) => sum + (s.total_distance || 0), 0);
  return Math.abs(sessionTotal - total) < total * 0.1 ? sessionTotal : total;
}

export function parseFITFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async () => {
      // Loaded lazily — most visitors never touch a .fit file, no reason to
      // ship this parser in the main bundle for everyone.
      const { default: FitParser } = await import("fit-file-parser");
      const fitParser = new FitParser({ mode: "list", lengthUnit: "m", speedUnit: "km/h" });
      fitParser.parse(reader.result, (error, data) => {
        if (error) {
          reject(new Error(typeof error === "string" ? error : "Fichier FIT invalide."));
          return;
        }
        const records = data.records || [];
        const points = [];
        let elevationGain = 0;
        let prevEle = null;
        const rows = [];

        for (const r of records) {
          const lat = toDegrees(r.position_lat);
          const lon = toDegrees(r.position_long);
          const row = { lat: null, lon: null, time: null, distance: r.distance };
          rows.push(row);
          if (lat != null && lon != null && !Number.isNaN(lat) && !Number.isNaN(lon)) {
            let time = null;
            if (r.timestamp != null) {
              const parsed = r.timestamp instanceof Date ? r.timestamp.getTime() : Date.parse(r.timestamp);
              if (!Number.isNaN(parsed)) time = parsed;
            }
            points.push({ lat, lon, time });
            Object.assign(row, { lat, lon, time });
          }
          const ele = r.altitude ?? r.enhanced_altitude;
          if (ele != null) {
            if (prevEle != null && ele > prevEle) elevationGain += ele - prevEle;
            prevEle = ele;
          }
        }

        if (points.length === 0) {
          reject(new Error("Aucune position GPS trouvée dans ce fichier FIT (activité indoor sans GPS ?)."));
          return;
        }

        let distanceM = 0;
        for (let i = 1; i < points.length; i++) {
          distanceM += haversineMeters(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon);
        }
        // The device's own cumulative distance is usually more accurate
        // than a GPS-derived estimate — prefer it when present.
        distanceM = deviceDistanceMeters(rows, data.sessions) ?? distanceM;

        const { totalSeconds, movingSeconds } = computeTimes(points);

        resolve({
          points: downsample(points),
          distanceKm: Math.round((distanceM / 1000) * 10) / 10,
          elevationGain: Math.round(elevationGain),
          totalSeconds,
          movingSeconds,
        });
      });
    };
    reader.onerror = () => reject(new Error("Impossible de lire ce fichier."));
    reader.readAsArrayBuffer(file);
  });
}

// Seul le FIT est accepté à l'import : il garantit la présence des
// horodatages (donc des temps d'épreuve) et embarque la distance mesurée
// par l'appareil, plus fiable qu'une distance recalculée depuis les points
// GPS. parseGPXFile reste exportée si le besoin d'accepter le GPX revient.
export function parseTrackFile(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "fit") return parseFITFile(file);
  if (ext === "gpx") {
    return Promise.reject(
      new Error(
        "Les fichiers GPX ne sont pas acceptés. Exporte le fichier .fit d'origine depuis ton compteur ou ta montre."
      )
    );
  }
  return Promise.reject(new Error("Format non reconnu — utilise un fichier .fit."));
}

// "2 j 05h12" au-delà de 24 h, "14h07" en dessous, "48 min" sous l'heure.
export function formatDuration(seconds) {
  if (seconds == null || Number.isNaN(seconds)) return "—";
  const total = Math.max(0, Math.round(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} ${t("j")} ${String(hours).padStart(2, "0")}h${String(minutes).padStart(2, "0")}`;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}`;
  return `${minutes} min`;
}
