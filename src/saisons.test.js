// Tests rapides : node src/saisons.test.js
import assert from "node:assert/strict";
import { saisonDe, migrerPlante, prochaineDate, joursRestants, occurrencesDuMois, frequencePour } from "./saisons.js";

// Plante saisie en mai (printemps), arrosage tous les 3 j (≈ 2 fois/semaine)
const ancienne = {
  id: 1, nom: "Pothos", ajoutee: "2026-05-04T10:00:00.000Z", photo: "data:...",
  derniere_action: { arrosage: "2026-12-01T09:00:00.000Z" },
  taches: [
    { type: "arrosage", frequence_jours: 3, description: "x", mois_actifs: [1,2,3,4,5,6,7,8,9,10,11,12] },
    { type: "engrais", frequence_jours: 14, description: "y", mois_actifs: [3,4,5,6,7,8,9] },
  ],
};
const m = migrerPlante(ancienne);
// Rien de perdu
assert.equal(m.nom, "Pothos"); assert.equal(m.photo, "data:..."); assert.equal(m.taches[0].frequence_jours, 3);
assert.deepEqual(m.derniere_action, ancienne.derniere_action);
// Fréquences saisonnières
assert.deepEqual(m.taches[0].frequences, { printemps: 3, ete: 2, automne: 4, hiver: 6 });
assert.equal(m.taches[1].frequences.hiver, 0);
// Idempotent
assert.deepEqual(migrerPlante(m), m);
assert.equal(saisonDe(new Date(2026, 11, 12)), "hiver");
// Arrosé le 1er déc → prochain le 7 déc en hiver
const p = prochaineDate(m, m.taches[0]);
assert.equal(p.getMonth(), 11); assert.equal(p.getDate(), 7);
// Engrais en pause l'hiver : revient le 1er mars
const e = prochaineDate({ ...m, derniere_action: { engrais: "2026-11-20T09:00:00Z" } }, m.taches[1]);
assert.equal(e.getMonth(), 2); assert.equal(e.getFullYear(), 2027); assert.equal(e.getDate(), 1);
// Jours calendaires (pas de décalage dû à l'heure)
assert.equal(joursRestants(new Date(2026, 11, 12, 23, 0), new Date(2026, 11, 12, 1, 0)), 0);
assert.equal(joursRestants(new Date(2026, 11, 11, 23, 0), new Date(2026, 11, 12, 1, 0)), -1);
// Calendrier de janvier : 1 arrosage tous les 6 j
const jan = occurrencesDuMois({ ...m, derniere_action: { arrosage: "2026-12-31T09:00:00Z" } }, m.taches[0], 2027, 0);
assert.deepEqual(jan, [6, 12, 18, 24, 30]);
// Report "terre encore humide"
const rep = prochaineDate({ ...m, reporte_au: { arrosage: "2026-12-09T08:00:00Z" } }, m.taches[0]);
assert.equal(rep.getDate(), 9);
assert.equal(frequencePour({ type: "x", frequence_jours: 5 }, "hiver"), 5);
console.log("OK — tous les tests passent");
// Engrais non fait depuis mai : pas "en retard" en hiver, reprend le 1er mars
const vieux = { ...m, derniere_action: { engrais: "2026-05-10T09:00:00Z" } };
const e2 = prochaineDate(vieux, m.taches[1], 48, new Date(2026, 11, 12));
assert.equal(e2.getFullYear(), 2027); assert.equal(e2.getMonth(), 2); assert.equal(e2.getDate(), 1);
console.log("OK — pause saisonnière");
// Tâche nulle / taches pas un tableau : pas de plantage
assert.deepEqual(migrerPlante({ nom: "a", taches: [null, { type: "arrosage", frequence_jours: 5 }] }).taches.length, 1);
assert.deepEqual(migrerPlante({ nom: "a", taches: "oops" }).taches, []);
// Table partielle complétée + frequence_jours gardée
const part = migrerPlante({ nom: "b", taches: [{ type: "arrosage", frequences: { printemps: 7, hiver: 0 } }] }).taches[0];
assert.deepEqual(part.frequences, { printemps: 7, ete: 7, automne: 7, hiver: 0 }); assert.equal(part.frequence_jours, 7);
// Engrais fait en octobre, pas fait pendant l'hiver : au printemps il reprend le 1er mars, pas "en retard depuis octobre"
const eng = prochaineDate({ ...m, derniere_action: { engrais: "2026-10-01T09:00:00Z" } }, m.taches[1], 48, new Date(2027, 3, 10));
assert.equal(eng.getFullYear(), 2027); assert.equal(eng.getMonth(), 2); assert.equal(eng.getDate(), 1);
// Arrosage quotidien très en retard : le calendrier affiche quand même le mois
const quot = migrerPlante({ nom: "c", ajoutee: "2025-01-01T00:00:00Z", derniere_action: {}, taches: [{ type: "brumisation", frequence_jours: 1 }] });
assert.ok(occurrencesDuMois(quot, quot.taches[0], 2027, 0).length >= 28);
console.log("OK — corrections de la revue");
