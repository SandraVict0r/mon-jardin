// Logique des saisons et du calcul des prochaines tâches.
// Aucune dépendance à React : testable avec `node src/saisons.test.js`.

export const SAISONS = ["printemps", "ete", "automne", "hiver"];
export const SAISON_LABEL = { printemps: "Printemps", ete: "Été", automne: "Automne", hiver: "Hiver" };
export const SAISON_ICON = { printemps: "🌸", ete: "☀️", automne: "🍂", hiver: "❄️" };

const DAY = 86400000;

// Saisons météorologiques : déc-fév = hiver, mars-mai = printemps, etc.
// lat < 0 (hémisphère sud) : saisons inversées.
export function saisonDe(date, lat = 48) {
  const m = new Date(date).getMonth(); // 0-11
  const nord = ["hiver", "hiver", "printemps", "printemps", "printemps", "ete", "ete", "ete", "automne", "automne", "automne", "hiver"];
  const sud = ["ete", "ete", "automne", "automne", "automne", "hiver", "hiver", "hiver", "printemps", "printemps", "printemps", "ete"];
  return (lat >= 0 ? nord : sud)[m];
}

// Coefficients appliqués à l'ancienne fréquence unique pour en déduire
// une fréquence par saison (plus le chiffre est grand, plus on espace).
// 0 = pas de cette tâche pendant la saison.
const COEFS = {
  arrosage:    { printemps: 1, ete: 0.75, automne: 1.4, hiver: 2 },
  engrais:     { printemps: 1, ete: 1, automne: 2, hiver: 0 },
  brumisation: { printemps: 1, ete: 1, automne: 1, hiver: 1 },
  rempotage:   { printemps: 1, ete: 1, automne: 1, hiver: 1 },
  taille:      { printemps: 1, ete: 1, automne: 1, hiver: 1 },
};

const MOIS_SAISON = { printemps: [3, 4, 5], ete: [6, 7, 8], automne: [9, 10, 11], hiver: [12, 1, 2] };

// Ajoute `frequences` à une tâche qui n'en a pas, à partir de son ancienne
// `frequence_jours` (qui avait été calculée pour la saison d'ajout de la plante).
// Ne supprime ni ne modifie aucun champ existant.
export function migrerTache(task, saisonAjout) {
  if (task.frequences && typeof task.frequences === "object") {
    // Compléter une table partielle (saison manquante) et garder une frequence_jours
    // pour rester lisible par une ancienne version de l'appli.
    const vals = SAISONS.map(s => Number(task.frequences[s])).filter(v => Number.isFinite(v) && v > 0);
    const defaut = Number(task.frequence_jours) || vals[0] || 7;
    const frequences = {};
    for (const s of SAISONS) {
      const v = Number(task.frequences[s]);
      frequences[s] = Number.isFinite(v) && v >= 0 && task.frequences[s] !== "" && task.frequences[s] != null ? v : defaut;
    }
    return { ...task, frequences, frequence_jours: Number(task.frequence_jours) || vals[0] || 7 };
  }
  const base = Number(task.frequence_jours) || 7;
  const coefs = COEFS[task.type] || COEFS.taille;
  const ref = coefs[saisonAjout] || 1;
  const frequences = {};
  for (const s of SAISONS) {
    const actifCetteSaison = !Array.isArray(task.mois_actifs) || MOIS_SAISON[s].some(m => task.mois_actifs.includes(m));
    if (!actifCetteSaison || coefs[s] === 0) { frequences[s] = 0; continue; }
    frequences[s] = Math.max(1, Math.round(base * coefs[s] / ref));
  }
  return { ...task, frequences };
}

export function migrerPlante(p) {
  if (!p || typeof p !== "object") return p;
  const taches = Array.isArray(p.taches) ? p.taches.filter(t => t && typeof t === "object" && t.type) : [];
  const saisonAjout = saisonDe(p.ajoutee || Date.now());
  return { ...p, taches: taches.map(t => migrerTache(t, saisonAjout)) };
}

export function frequencePour(task, saison) {
  if (task.frequences && saison in task.frequences) return Number(task.frequences[saison]) || 0;
  return Number(task.frequence_jours) || 0;
}

export const debutJour = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const ajouterJours = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// Premier jour de la prochaine saison où la tâche est active, ou null.
function debutProchaineSaisonActive(date, task, lat) {
  let d = debutJour(date);
  for (let i = 0; i < 400; i++) {
    d = ajouterJours(d, 1);
    if (d.getDate() === 1 && frequencePour(task, saisonDe(d, lat)) > 0 && saisonDe(d, lat) !== saisonDe(ajouterJours(d, -1), lat)) return d;
  }
  return null;
}

// Prochaine occurrence après `from`, selon la fréquence de la saison en cours.
// Si la tâche est en pause cette saison, elle revient au début de la prochaine saison active.
export function occurrenceSuivante(from, task, lat) {
  const f = frequencePour(task, saisonDe(from, lat));
  if (f > 0) {
    const cand = ajouterJours(debutJour(from), f);
    // Si la date tombe dans une saison où la tâche est en pause, on la repousse.
    if (frequencePour(task, saisonDe(cand, lat)) > 0) return cand;
    return debutProchaineSaisonActive(cand, task, lat);
  }
  return debutProchaineSaisonActive(from, task, lat);
}

// Date de la prochaine tâche (jour, sans heure). null si la tâche n'a aucune saison active.
export function prochaineDate(plant, task, lat, now = new Date()) {
  const last = plant.derniere_action?.[task.type];
  const base = last ? new Date(last) : new Date(plant.ajoutee || Date.now());
  let next = occurrenceSuivante(base, task, lat);
  // Une tâche en pause cette saison (ex. engrais en hiver) n'est jamais "en retard" :
  // elle reprend au début de la prochaine saison où elle est active.
  if (next && next < debutJour(now) && frequencePour(task, saisonDe(now, lat)) === 0) {
    next = debutProchaineSaisonActive(now, task, lat);
  } else if (next && next < debutJour(now)) {
    // Si une saison en pause a eu lieu depuis, la tâche repart au début de la saison active
    // actuelle au lieu de rester "en retard" depuis l'an dernier.
    let reprise = null;
    for (let d = new Date(next.getFullYear(), next.getMonth() + 1, 1); d <= now; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const avant = ajouterJours(d, -1);
      if (frequencePour(task, saisonDe(avant, lat)) === 0 && frequencePour(task, saisonDe(d, lat)) > 0) reprise = d;
    }
    if (reprise) next = reprise;
  }
  const report = plant.reporte_au?.[task.type];
  if (next && report && new Date(report) > next && (!last || new Date(report) > new Date(last))) next = debutJour(report);
  return next;
}

// Nombre de jours calendaires entre aujourd'hui et `date` (négatif = en retard).
export function joursRestants(date, now = new Date()) {
  return Math.round((debutJour(date) - debutJour(now)) / DAY);
}

// Toutes les occurrences d'une tâche dans le mois (y, m), à partir de la prochaine date.
export function occurrencesDuMois(plant, task, y, m, lat) {
  const debut = new Date(y, m, 1), fin = new Date(y, m + 1, 1);
  const res = [];
  let d = prochaineDate(plant, task, lat);
  let garde = 0;
  while (d && d < fin && garde++ < 20000) {
    if (d >= debut) res.push(d.getDate());
    d = occurrenceSuivante(d, task, lat);
  }
  return res;
}
