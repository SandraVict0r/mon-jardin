import { useState, useEffect, useRef } from "react";
import { SAISONS, SAISON_LABEL, SAISON_ICON, saisonDe, migrerPlante, frequencePour, prochaineDate, joursRestants, occurrencesDuMois } from "./saisons.js";

const STORAGE_KEY = "mes-plantes-v1";
const MONTHS_FR = ["Jan","Fév","Mar","Avr","Mai","Jun","Jul","Aoû","Sep","Oct","Nov","Déc"];
const DAYS_FR = ["Dim","Lun","Mar","Mer","Jeu","Ven","Sam"];

const TASK_COLORS = {
  arrosage: "#4ade80", engrais: "#fb923c", rempotage: "#a78bfa",
  taille: "#38bdf8", brumisation: "#67e8f9",
};
const TASK_ICONS = {
  arrosage: "💧", engrais: "🌱", rempotage: "🪴", taille: "✂️", brumisation: "🌫️",
};

export default function App() {
  // Si la lecture échoue, on n'écrit plus rien pour ne jamais écraser les plantes enregistrées.
  const lectureOk = useRef(true);
  const [plants, setPlants] = useState(() => {
    try {
      const brut = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(brut)) { lectureOk.current = false; return []; }
      return brut.map(p => { try { return migrerPlante(p); } catch { return p; } }).filter(p => p && typeof p === "object");
    } catch { lectureOk.current = false; return []; }
  });
  const [saveError, setSaveError] = useState("");
  const [selectedDay, setSelectedDay] = useState(null);
  const [backupMsg, setBackupMsg] = useState("");
  const importRef = useRef();
  const [view, setView] = useState("home");
  const [selectedPlant, setSelectedPlant] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState("");
  const [preview, setPreview] = useState(null);
  const [imageData, setImageData] = useState(null);
  const [location, setLocation] = useState(null);
  const [calMonth, setCalMonth] = useState(new Date().getMonth());
  const [calYear, setCalYear] = useState(new Date().getFullYear());
  const [apiKey, setApiKey] = useState(() => localStorage.getItem("anthropic_key") || "");
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [editingPlant, setEditingPlant] = useState(null); // {id, field, value}
  const [pendingPlant, setPendingPlant] = useState(null); // waiting for user confirmation
  const [correction, setCorrection] = useState(""); // user correction input
  const fileRef = useRef();

  useEffect(() => {
    if (!lectureOk.current) { setSaveError("⚠️ Tes plantes enregistrées n'ont pas pu être lues. Rien n'a été effacé ; préviens-moi avant de continuer."); return; }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(plants)); setSaveError(""); }
    catch (e) { setSaveError("⚠️ Impossible d'enregistrer (mémoire du navigateur pleine ?). Fais une sauvegarde avant de fermer l'appli."); }
  }, [plants]);

  // Appli ouverte dans deux onglets : on recharge la liste quand l'autre onglet enregistre
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      try { const l = JSON.parse(e.newValue); if (Array.isArray(l)) setPlants(l.map(migrerPlante)); } catch {}
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        () => setLocation({ lat: 48.85, lon: 2.35 })
      );
    }
  }, []);

  const saveApiKey = (key) => {
    setApiKey(key);
    localStorage.setItem("anthropic_key", key);
    setShowKeyInput(false);
  };

  const getSeason = (month, lat = 48) => SAISON_LABEL[saisonDe(new Date(2000, month, 15), lat)];
  const saisonActuelle = saisonDe(new Date(), location?.lat);

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        // Version API : 1000px pour bonne reconnaissance
        const API_MAX = 1000;
        let { width, height } = img;
        if (width > API_MAX || height > API_MAX) {
          if (width > height) { height = Math.round(height * API_MAX / width); width = API_MAX; }
          else { width = Math.round(width * API_MAX / height); height = API_MAX; }
        }
        const apiCanvas = document.createElement("canvas");
        apiCanvas.width = width; apiCanvas.height = height;
        apiCanvas.getContext("2d").drawImage(img, 0, 0, width, height);
        setImageData(apiCanvas.toDataURL("image/jpeg", 0.85).split(",")[1]);

        // Version stockage : 400px très compressée pour économiser la mémoire
        const STORE_MAX = 400;
        let sw = img.width, sh = img.height;
        if (sw > STORE_MAX || sh > STORE_MAX) {
          if (sw > sh) { sh = Math.round(sh * STORE_MAX / sw); sw = STORE_MAX; }
          else { sw = Math.round(sw * STORE_MAX / sh); sh = STORE_MAX; }
        }
        const storeCanvas = document.createElement("canvas");
        storeCanvas.width = sw; storeCanvas.height = sh;
        storeCanvas.getContext("2d").drawImage(img, 0, 0, sw, sh);
        const thumbnail = storeCanvas.toDataURL("image/jpeg", 0.6);
        setPreview(thumbnail);
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  const analyzeAndAdd = async () => {
    // Validations gratuites avant d'appeler l'API
    if (!imageData) { setLoadingMsg("❌ Aucune image sélectionnée"); setTimeout(() => setLoadingMsg(""), 5000); return; }
    if (!apiKey) { setShowKeyInput(true); return; }
    if (!apiKey.startsWith("sk-ant-")) { setLoadingMsg("❌ Clé API invalide — elle doit commencer par sk-ant-"); setTimeout(() => setLoadingMsg(""), 10000); return; }
    const base64Size = (imageData.length * 3) / 4 / 1024 / 1024;
    if (base64Size > 4.5) { setLoadingMsg("❌ Image encore trop lourde (" + base64Size.toFixed(1) + "MB). Essaie une autre photo."); setTimeout(() => setLoadingMsg(""), 10000); return; }
    setLoading(true);
    setLoadingMsg("🔍 Identification de la plante…");
    const now = new Date();
    const seasonInfo = getSeason(now.getMonth(), location?.lat);
    const locationStr = location ? `Latitude ${location.lat.toFixed(1)}, longitude ${location.lon.toFixed(1)}` : "Europe tempérée";
    const prompt = `Tu es un expert en botanique et jardinage. Analyse cette photo de plante.
Contexte : Localisation ${locationStr}, saison ${seasonInfo}, date ${now.toLocaleDateString("fr-FR")}.
Réponds UNIQUEMENT en JSON valide (sans backticks) :
{"nom":"...","nom_latin":"...","emoji":"...","description":"...","luminosite":"...","humidite":"...","difficulte":"...","conseils_saison":"...","taches":[{"type":"arrosage","frequences":{"printemps":7,"ete":5,"automne":10,"hiver":14},"description":"..."}]}
Types de tâches possibles : arrosage, engrais, rempotage, taille, brumisation. "frequences" = nombre de jours entre deux fois pour CHAQUE saison (0 = pas pendant cette saison, ex. pas d'engrais en hiver). Plante d'intérieur en appartement chauffé : arrosages nettement plus espacés en automne et en hiver. N'ajoute la brumisation que si la plante en a vraiment besoin. Les chiffres de l'exemple ne sont qu'un format, adapte-les à la plante.`;
    try {
      setLoadingMsg("🤖 Analyse en cours…");
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify({
          model: "claude-sonnet-4-6", max_tokens: 2048,
          messages: [{ role: "user", content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: imageData } },
            { type: "text", text: prompt }
          ]}]
        })
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error.message);
      const text = data.content?.find(b => b.type === "text")?.text || "";
      if (!text) throw new Error("Réponse vide — vérifie ta clé API");
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error("Réponse reçue mais JSON introuvable : " + text.slice(0, 80));
      const plantData = JSON.parse(jsonMatch[0]);
      const newPlant = migrerPlante({ id: Date.now(), ...plantData, photo: preview, ajoutee: now.toISOString(), derniere_action: {} });
      setPendingPlant(newPlant);
      setCorrection("");
    } catch (err) {
      setLoadingMsg("❌ " + err.message + " — (les crédits ne sont débités que si l'API répond)");
      setTimeout(() => setLoadingMsg(""), 10000);
    } finally { setLoading(false); }
  };

  const getNextTaskDate = (plant, task) => prochaineDate(plant, task, location?.lat);

  // Tâches d'une plante, la plus urgente en premier (sans les tâches en pause)
  const tachesTriees = (plant) => (plant.taches || [])
    .map(task => ({ task, next: getNextTaskDate(plant, task) }))
    .filter(t => t.next)
    .map(t => ({ ...t, daysLeft: joursRestants(t.next) }))
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const updatePlant = (plantId, fn) => {
    setPlants(prev => {
      const updated = prev.map(p => p.id !== plantId ? p : fn(p));
      const updatedPlant = updated.find(p => p.id === plantId);
      if (updatedPlant) setSelectedPlant(updatedPlant);
      return updated;
    });
  };

  // "Terre encore humide" : on ne coche pas l'arrosage, on revérifie dans 2 jours
  const postpone = (plantId, taskType, days = 2) => {
    const d = new Date(); d.setDate(d.getDate() + days);
    updatePlant(plantId, p => ({ ...p, reporte_au: { ...(p.reporte_au || {}), [taskType]: d.toISOString() } }));
  };

  const markDone = (plantId, taskType) => {
    const now = new Date().toISOString();
    updatePlant(plantId, p => {
      const reporte_au = { ...(p.reporte_au || {}) }; delete reporte_au[taskType];
      return { ...p, derniere_action: { ...p.derniere_action, [taskType]: now }, reporte_au };
    });
  };

  const deleteTask = (plantId, taskType) => {
    setPlants(prev => {
      const updated = prev.map(p => p.id !== plantId ? p : { ...p, taches: p.taches.filter(t => t.type !== taskType) });
      const updatedPlant = updated.find(p => p.id === plantId);
      if (updatedPlant) setSelectedPlant(updatedPlant);
      return updated;
    });
  };

  const allTasks = plants.flatMap(plant => tachesTriees(plant).map(t => ({ plant, ...t })))
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const urgentTasks = allTasks.filter(t => t.daysLeft <= 3);
  const aFaire = allTasks.filter(t => t.daysLeft <= 0);
  const libelleJours = (d) => d < 0 ? `En retard de ${-d} j` : d === 0 ? "Aujourd'hui" : d === 1 ? "Demain" : `Dans ${d} j`;

  const confirmPlant = () => {
    setPlants(prev => [...prev, pendingPlant]);
    setSelectedPlant(pendingPlant);
    setPendingPlant(null);
    setPreview(null); setImageData(null);
    setView("plant");
  };

  const correctAndRetry = async () => {
    if (!correction.trim()) return;
    setLoading(true);
    setLoadingMsg("🔄 Correction en cours…");
    const now = new Date();
    const seasonInfo = getSeason(now.getMonth(), location?.lat);
    const locationStr = location ? `Latitude ${location.lat.toFixed(1)}, longitude ${location.lon.toFixed(1)}` : "Europe tempérée";
    const prompt = `Tu es un expert en botanique et jardinage. L'utilisateur te dit que la plante est : "${correction}".
Contexte : Localisation ${locationStr}, saison ${seasonInfo}, date ${now.toLocaleDateString("fr-FR")}.
Génère le planning d'entretien adapté. Réponds UNIQUEMENT en JSON valide (sans backticks) :
{"nom":"...","nom_latin":"...","emoji":"...","description":"...","luminosite":"...","humidite":"...","difficulte":"...","conseils_saison":"...","taches":[{"type":"arrosage","frequences":{"printemps":7,"ete":5,"automne":10,"hiver":14},"description":"..."}]}
Types de tâches possibles : arrosage, engrais, rempotage, taille, brumisation. "frequences" = nombre de jours entre deux fois pour CHAQUE saison (0 = pas pendant cette saison, ex. pas d'engrais en hiver). Plante d'intérieur en appartement chauffé : arrosages nettement plus espacés en automne et en hiver. N'ajoute la brumisation que si la plante en a vraiment besoin. Les chiffres de l'exemple ne sont qu'un format, adapte-les à la plante.`;
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify({
          model: "claude-sonnet-4-6", max_tokens: 2048,
          messages: [{ role: "user", content: prompt }]
        })
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error.message);
      const text = data.content?.find(b => b.type === "text")?.text || "";
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error("Réponse invalide");
      const plantData = JSON.parse(jsonMatch[0]);
      setPendingPlant(migrerPlante({ ...pendingPlant, ...plantData }));
      setCorrection("");
    } catch (err) {
      setLoadingMsg("❌ " + err.message);
      setTimeout(() => setLoadingMsg(""), 8000);
    } finally { setLoading(false); }
  };

  const getDaysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  const getFirstDay = (y, m) => new Date(y, m, 1).getDay();

  // Tâches du mois affiché, par jour
  const tasksByDay = {};
  if (view === "calendar") {
    plants.forEach(plant => (plant.taches || []).forEach(task => {
      occurrencesDuMois(plant, task, calYear, calMonth, location?.lat).forEach(day => {
        (tasksByDay[day] = tasksByDay[day] || []).push({ plant, task });
      });
    }));
  }
  const getTasksForDay = (day) => tasksByDay[day] || [];

  // --- Sauvegarde / restauration ---
  const exportPlants = async () => {
    const json = JSON.stringify({ app: "mon-jardin", version: 2, exporte_le: new Date().toISOString(), plantes: plants });
    const name = `mon-jardin-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([json], name, { type: "application/json" });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "Sauvegarde Mon Jardin" });
        setBackupMsg("✅ Sauvegarde envoyée (" + plants.length + " plantes)");
        return;
      }
    } catch (e) { if (e?.name === "AbortError") return; }
    const url = URL.createObjectURL(file);
    const a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setBackupMsg("✅ Fichier téléchargé : " + name + " (" + plants.length + " plantes)");
  };

  const importPlants = (e) => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const liste = Array.isArray(data) ? data : data?.plantes;
        if (!Array.isArray(liste) || !liste.every(p => p && typeof p === "object" && p.nom)) throw new Error("Ce fichier n'est pas une sauvegarde Mon Jardin");
        // Photos : seulement des images intégrées (pas de lien vers un site extérieur)
        const nettoyer = (p) => ({ ...migrerPlante(p), photo: typeof p.photo === "string" && p.photo.startsWith("data:image/") ? p.photo : undefined });
        const dedoublonner = (existantes, liste) => {
          const ids = new Set(existantes.map(p => p.id));
          const res = [];
          for (const p of liste) {
            if (p.id != null && ids.has(p.id)) continue;
            const id = p.id != null ? p.id : Date.now() + Math.random();
            ids.add(id); res.push(nettoyer({ ...p, id }));
          }
          return res;
        };
        const nouvelles = dedoublonner(plants, liste);
        const dejaLa = liste.length - nouvelles.length;
        if (!window.confirm(`Ajouter ${nouvelles.length} plante(s) ?` + (dejaLa ? `\n(${dejaLa} déjà présente(s), elles ne seront pas modifiées)` : "") + "\nTes plantes actuelles sont conservées.")) return;
        setPlants(prev => [...prev, ...dedoublonner(prev, liste)]);
        setBackupMsg(`✅ ${nouvelles.length} plante(s) ajoutée(s)` + (dejaLa ? `, ${dejaLa} déjà présente(s)` : ""));
      } catch (err) { setBackupMsg("❌ " + err.message); }
    };
    reader.readAsText(file);
  };

  // API Key modal
  const renderKeyModal = () => (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: 20 }}>
      <div style={{ background: "white", borderRadius: 20, padding: 24, width: "100%", maxWidth: 380 }}>
        <div style={{ fontSize: 20, fontWeight: 700, color: "#1a3a2a", marginBottom: 8 }}>🔑 Clé API Anthropic</div>
        <p style={{ fontSize: 13, color: "#6b7280", marginBottom: 16, lineHeight: 1.6 }}>
          Pour utiliser l'IA, tu as besoin d'une clé API Anthropic.<br/>
          Obtiens-en une gratuitement sur <a href="https://console.anthropic.com" target="_blank" style={{ color: "#16a34a" }}>console.anthropic.com</a>
        </p>
        <input
          type="password" placeholder="sk-ant-..."
          defaultValue={apiKey}
          id="api-key-input"
          style={{ width: "100%", border: "1px solid #d1d5db", borderRadius: 10, padding: "12px 14px", fontSize: 14, marginBottom: 12, outline: "none" }}
        />
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={() => setShowKeyInput(false)} style={{ flex: 1, background: "#f3f4f6", border: "none", borderRadius: 10, padding: 12, cursor: "pointer", fontSize: 14 }}>Annuler</button>
          <button onClick={() => saveApiKey(document.getElementById("api-key-input").value)} style={{ flex: 2, background: "#16a34a", color: "white", border: "none", borderRadius: 10, padding: 12, cursor: "pointer", fontSize: 14, fontWeight: 700 }}>Sauvegarder</button>
        </div>
        <p style={{ fontSize: 11, color: "#9ca3af", marginTop: 12, textAlign: "center" }}>🔒 Stockée uniquement sur ton appareil</p>
      </div>
    </div>
  );

  const S = { // shared styles
    header: { background: "linear-gradient(160deg, #2f6b4f 0%, #3f8a63 100%)", padding: "44px 22px 26px", borderRadius: "0 0 28px 28px", boxShadow: "0 6px 24px rgba(47,107,79,0.25)" },
    backBtn: { background: "rgba(255,255,255,0.18)", border: "none", color: "white", borderRadius: 999, padding: "7px 14px", fontSize: 13, cursor: "pointer", marginBottom: 16, fontWeight: 600 },
    title: { fontSize: 26, color: "white", fontWeight: 800, letterSpacing: -0.3 },
    chip: { background: "rgba(255,255,255,0.18)", border: "none", color: "white", borderRadius: 999, padding: "7px 12px", fontSize: 12, cursor: "pointer", fontWeight: 600 },
    card: { background: "white", borderRadius: 20, boxShadow: "0 2px 14px rgba(31,61,45,0.07)" },
    section: { fontSize: 17, fontWeight: 800, color: "#1f3d2d", letterSpacing: -0.2 },
  };

  // Une ligne de tâche (utilisée sur l'accueil et dans « À faire »)
  const renderTaskRow = ({ plant, task, daysLeft }, i) => {
    const retard = daysLeft < 0, auj = daysLeft === 0;
    return (
      <div key={plant.id + task.type + i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderTop: i ? "1px solid #eef3ee" : "none" }}>
        <div onClick={() => { setSelectedPlant(plant); setView("plant"); }} style={{ position: "relative", cursor: "pointer", flexShrink: 0 }}>
          <img src={plant.photo} style={{ width: 48, height: 48, borderRadius: 14, objectFit: "cover", background: "#e7f0e9" }} />
          <span style={{ position: "absolute", right: -4, bottom: -4, width: 24, height: 24, borderRadius: 999, background: "white", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, boxShadow: "0 1px 4px rgba(0,0,0,0.15)" }}>{TASK_ICONS[task.type]}</span>
        </div>
        <div onClick={() => { setSelectedPlant(plant); setView("plant"); }} style={{ flex: 1, minWidth: 0, cursor: "pointer" }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#1f3d2d", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{plant.nom}</div>
          <div style={{ fontSize: 13, color: "#5b7265", textTransform: "capitalize" }}>{task.type}</div>
          <div style={{ fontSize: 12, fontWeight: 700, marginTop: 2, color: retard ? "#c2410c" : auj ? "#15803d" : "#7c8f84" }}>{libelleJours(daysLeft)}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "stretch" }}>
          <button onClick={() => markDone(plant.id, task.type)} style={{ background: "#2f6b4f", color: "white", border: "none", borderRadius: 12, padding: "9px 14px", fontSize: 13, cursor: "pointer", fontWeight: 700 }}>✓ Fait</button>
          {task.type === "arrosage" && daysLeft <= 1 && (
            <button onClick={() => postpone(plant.id, task.type)} style={{ background: "#eef5ff", color: "#1d4ed8", border: "none", borderRadius: 12, padding: "6px 10px", fontSize: 11, cursor: "pointer", fontWeight: 600 }}>Encore humide</button>
          )}
        </div>
      </div>
    );
  };

  const renderTasks = () => {
    const groupes = [
      { titre: "En retard", items: allTasks.filter(t => t.daysLeft < 0), couleur: "#c2410c" },
      { titre: "Aujourd'hui", items: allTasks.filter(t => t.daysLeft === 0), couleur: "#15803d" },
      { titre: "Cette semaine", items: allTasks.filter(t => t.daysLeft > 0 && t.daysLeft <= 7), couleur: "#1f3d2d" },
    ];
    return (
      <div style={{ paddingBottom: 110 }}>
        <div style={S.header}>
          <div style={S.title}>✅ À faire</div>
          <div style={{ color: "#d6eadb", fontSize: 13, marginTop: 6 }}>{SAISON_ICON[saisonActuelle]} Rythme de {SAISON_LABEL[saisonActuelle].toLowerCase()} • {aFaire.length} tâche{aFaire.length !== 1 ? "s" : ""} pour aujourd'hui</div>
        </div>
        <div style={{ padding: "18px 16px 0" }}>
          {groupes.every(g => g.items.length === 0) && (
            <div style={{ ...S.card, padding: 28, textAlign: "center", color: "#5b7265" }}>
              <div style={{ fontSize: 40, marginBottom: 8 }}>🌿</div>
              <div style={{ fontWeight: 700, color: "#1f3d2d" }}>Rien à faire cette semaine</div>
            </div>
          )}
          {groupes.filter(g => g.items.length).map(g => (
            <div key={g.titre} style={{ marginBottom: 16 }}>
              <div style={{ ...S.section, fontSize: 14, color: g.couleur, margin: "0 4px 8px" }}>{g.titre} · {g.items.length}</div>
              <div style={{ ...S.card, padding: "4px 14px" }}>{g.items.map(renderTaskRow)}</div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderHome = () => (
    <div style={{ paddingBottom: 110 }}>
      <div style={S.header}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 28, color: "white", fontWeight: 800, letterSpacing: -0.5 }}>🌿 Mon Jardin</div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={() => { setBackupMsg(""); setView("backup"); }} style={S.chip} title="Sauvegarde">💾</button>
            <button onClick={() => setShowKeyInput(true)} style={S.chip} title="Clé API">🔑</button>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <div style={{ flex: 1, background: "rgba(255,255,255,0.15)", borderRadius: 16, padding: "10px 12px" }}>
            <div style={{ color: "white", fontSize: 22, fontWeight: 800 }}>{plants.length}</div>
            <div style={{ color: "#d6eadb", fontSize: 12 }}>plante{plants.length !== 1 ? "s" : ""}</div>
          </div>
          <div onClick={() => setView("taches")} style={{ flex: 1, background: "rgba(255,255,255,0.15)", borderRadius: 16, padding: "10px 12px", cursor: "pointer" }}>
            <div style={{ color: "white", fontSize: 22, fontWeight: 800 }}>{aFaire.length}</div>
            <div style={{ color: "#d6eadb", fontSize: 12 }}>à faire aujourd'hui</div>
          </div>
          <div style={{ flex: 1, background: "rgba(255,255,255,0.15)", borderRadius: 16, padding: "10px 12px" }}>
            <div style={{ color: "white", fontSize: 22 }}>{SAISON_ICON[saisonActuelle]}</div>
            <div style={{ color: "#d6eadb", fontSize: 12 }}>{SAISON_LABEL[saisonActuelle]}</div>
          </div>
        </div>
      </div>
      {urgentTasks.length > 0 && (
        <div style={{ margin: "18px 16px 0" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", margin: "0 4px 8px" }}>
            <div style={S.section}>Bientôt</div>
            <button onClick={() => setView("taches")} style={{ background: "none", border: "none", color: "#2f6b4f", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Tout voir ({allTasks.filter(t => t.daysLeft <= 7).length}) →</button>
          </div>
          <div style={{ ...S.card, padding: "4px 14px" }}>
            {urgentTasks.slice(0, 3).map(renderTaskRow)}
          </div>
        </div>
      )}
      <div style={{ padding: "22px 16px 0" }}>
        <div style={{ ...S.section, margin: "0 4px 10px" }}>Mes plantes</div>
        {plants.length === 0 ? (
          <div style={{ textAlign: "center", padding: "40px 20px", color: "#86a892" }}>
            <div style={{ fontSize: 48, marginBottom: 12 }}>🌱</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: "#2d5a3d" }}>Ajoutez votre première plante</div>
            <div style={{ fontSize: 13, marginTop: 6 }}>Prenez une photo et laissez l'IA faire le reste</div>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            {plants.map(plant => {
              const first = tachesTriees(plant)[0];
              const task0 = first?.task;
              const next = first?.next || null;
              const daysLeft = first ? first.daysLeft : null;
              const isUrgent = daysLeft !== null && daysLeft <= 1;
              return (
                <div key={plant.id} onClick={() => { setSelectedPlant(plant); setView("plant"); }}
                  style={{ ...S.card, overflow: "hidden", cursor: "pointer", outline: isUrgent ? "2px solid #f59e0b" : "none" }}>
                  <img src={plant.photo} style={{ width: "100%", height: 130, objectFit: "cover", background: "#e7f0e9", display: "block" }} />
                  <div style={{ padding: "10px 10px 12px" }}>
                    <div style={{ fontSize: 18 }}>{plant.emoji}</div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: "#1a3a2a", marginTop: 2 }}>{plant.nom}</div>
                    <div style={{ fontSize: 10, color: "#86a892", fontStyle: "italic" }}>{plant.nom_latin}</div>
                    {next && <div style={{ marginTop: 6, fontSize: 11, color: isUrgent ? "#dc2626" : "#52a26e", fontWeight: 600 }}>{TASK_ICONS[task0.type]} {daysLeft < 0 ? "En retard !" : daysLeft === 0 ? "Aujourd'hui !" : `J-${daysLeft}`}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  const renderAdd = () => (
    <div style={{ paddingBottom: 100 }}>
      <div style={S.header}>
        <button onClick={() => { setView("home"); setPreview(null); setImageData(null); }} style={S.backBtn}>← Retour</button>
        <div style={S.title}>Nouvelle plante</div>
        <div style={{ color: "#a7d7b0", fontSize: 13, marginTop: 4 }}>Prenez une photo claire de votre plante</div>
      </div>
      <div style={{ padding: "24px 16px" }}>
        <div onClick={() => !loading && fileRef.current?.click()}
          style={{ background: preview ? "transparent" : "#f0faf3", border: `2px dashed ${preview ? "transparent" : "#6fba85"}`, borderRadius: 20, height: preview ? "auto" : 220, display: "flex", alignItems: "center", justifyContent: "center", cursor: loading ? "wait" : "pointer", overflow: "hidden", marginBottom: 20 }}>
          {preview ? <img src={preview} style={{ width: "100%", borderRadius: 18, maxHeight: 340, objectFit: "cover" }} /> :
            <div style={{ textAlign: "center", color: "#52a26e" }}>
              <div style={{ fontSize: 48, marginBottom: 12 }}>📷</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Appuyez pour choisir une photo</div>
              <div style={{ fontSize: 12, marginTop: 6, color: "#86a892" }}>Prenez la plante entière si possible</div>
            </div>}
        </div>
        <input ref={fileRef} type="file" accept="image/*" onChange={handleFileChange} style={{ display: "none" }} />
        {loadingMsg && <div style={{ background: "#f0faf3", border: "1px solid #6fba85", borderRadius: 12, padding: "12px 16px", marginBottom: 16, color: "#1a3a2a", fontSize: 14, textAlign: "center" }}>{loadingMsg}</div>}
        {preview && !loading && (
          <div>
            <button onClick={analyzeAndAdd} style={{ width: "100%", background: "linear-gradient(135deg, #16a34a, #15803d)", color: "white", border: "none", borderRadius: 16, padding: "18px", fontSize: 16, fontWeight: 700, cursor: "pointer", boxShadow: "0 4px 20px rgba(22,163,74,0.35)" }}>
              🤖 Identifier & Créer le planning
            </button>
            <button onClick={() => { setPreview(null); setImageData(null); }} style={{ width: "100%", background: "transparent", color: "#86a892", border: "none", padding: "12px", fontSize: 14, cursor: "pointer", marginTop: 8 }}>Choisir une autre photo</button>
          </div>
        )}
        {loading && <div style={{ textAlign: "center", padding: "20px" }}><div style={{ fontSize: 36, animation: "spin 1s linear infinite", display: "inline-block" }}>🌿</div><div style={{ fontSize: 14, color: "#52a26e", marginTop: 12, fontWeight: 600 }}>{loadingMsg}</div></div>}

        {/* Confirmation screen */}
        {pendingPlant && !loading && (
          <div style={{ background: "white", borderRadius: 20, padding: 20, border: "1px solid #d1fae5" }}>
            <div style={{ textAlign: "center", marginBottom: 16 }}>
              <div style={{ fontSize: 40 }}>{pendingPlant.emoji}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: "#1a3a2a" }}>{pendingPlant.nom}</div>
              <div style={{ fontSize: 12, color: "#86a892", fontStyle: "italic" }}>{pendingPlant.nom_latin}</div>
              <div style={{ fontSize: 13, color: "#6b7280", marginTop: 8, lineHeight: 1.5 }}>{pendingPlant.description}</div>
            </div>
            <div style={{ fontWeight: 700, fontSize: 13, color: "#1a3a2a", marginBottom: 8, textAlign: "center" }}>C'est bien cette plante ?</div>
            <button onClick={confirmPlant} style={{ width: "100%", background: "linear-gradient(135deg, #16a34a, #15803d)", color: "white", border: "none", borderRadius: 14, padding: "14px", fontSize: 15, fontWeight: 700, cursor: "pointer", marginBottom: 10 }}>
              ✅ Oui, c'est ça !
            </button>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                value={correction}
                onChange={e => setCorrection(e.target.value)}
                placeholder="Non, c'est un/une…"
                style={{ flex: 1, border: "1px solid #d1fae5", borderRadius: 10, padding: "10px 12px", fontSize: 13, outline: "none" }}
                onKeyDown={e => e.key === "Enter" && correctAndRetry()}
              />
              <button onClick={correctAndRetry} disabled={!correction.trim()} style={{ background: correction.trim() ? "#f0fdf4" : "#f3f4f6", color: correction.trim() ? "#16a34a" : "#9ca3af", border: "1px solid #d1fae5", borderRadius: 10, padding: "10px 14px", fontSize: 13, fontWeight: 700, cursor: correction.trim() ? "pointer" : "default" }}>
                🔄
              </button>
            </div>
            <button onClick={() => { setPendingPlant(null); setPreview(null); setImageData(null); }} style={{ width: "100%", background: "transparent", color: "#9ca3af", border: "none", padding: "10px", fontSize: 12, cursor: "pointer", marginTop: 6 }}>
              Annuler
            </button>
          </div>
        )}
      </div>
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  );

  const renderPlant = () => {
    const p = selectedPlant; if (!p) return null;
    return (
      <div style={{ paddingBottom: 100 }}>
        <div style={{ position: "relative" }}>
          <img src={p.photo} style={{ width: "100%", height: 260, objectFit: "cover" }} />
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to bottom, rgba(0,0,0,0.2) 0%, transparent 40%, rgba(0,0,0,0.6) 100%)" }} />
          <button onClick={() => setView("home")} style={{ position: "absolute", top: 16, left: 16, background: "rgba(0,0,0,0.4)", border: "none", color: "white", borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer" }}>← Retour</button>
          <div style={{ position: "absolute", bottom: 20, left: 20 }}>
            <div style={{ fontSize: 28 }}>{p.emoji}</div>
            <div style={{ fontSize: 24, color: "white", fontWeight: 700 }}>{p.nom}</div>
            <div style={{ color: "rgba(255,255,255,0.7)", fontSize: 13, fontStyle: "italic" }}>{p.nom_latin}</div>
          </div>
        </div>
        <div style={{ padding: "20px 16px" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {[{ label: "☀️ " + p.luminosite, bg: "#fefce8", color: "#854d0e" }, { label: "💧 " + p.humidite, bg: "#eff6ff", color: "#1e3a5f" }, { label: "🌱 " + p.difficulte, bg: "#f0fdf4", color: "#14532d" }].map((pill, i) => (
              <span key={i} style={{ background: pill.bg, color: pill.color, borderRadius: 20, padding: "5px 12px", fontSize: 12, fontWeight: 600 }}>{pill.label}</span>
            ))}
          </div>
          <p style={{ fontSize: 14, color: "#374151", lineHeight: 1.6, marginBottom: 16 }}>{p.description}</p>
          {p.conseils_saison && <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 12, padding: "12px 14px", marginBottom: 20, fontSize: 13, color: "#15803d" }}>🌿 <strong>Conseil de saison :</strong> {p.conseils_saison}</div>}
          <div style={{ fontSize: 16, fontWeight: 700, color: "#1a3a2a", marginBottom: 12 }}>Planning d'entretien</div>
          {(p.taches || []).map((task, i) => {
            const next = getNextTaskDate(p, task);
            const freq = frequencePour(task, saisonActuelle);
            const enPause = freq === 0;
            const daysLeft = next ? joursRestants(next) : null;
            const isUrgent = !enPause && daysLeft !== null && daysLeft <= 1;
            return (
              <div key={i} style={{ background: "white", borderRadius: 14, padding: "14px 16px", marginBottom: 10, border: `1px solid ${isUrgent ? "#fca5a5" : "#e5f0e8"}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ width: 40, height: 40, borderRadius: 10, background: (TASK_COLORS[task.type] || "#ccc") + "30", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>{TASK_ICONS[task.type]}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: "#1a3a2a", textTransform: "capitalize" }}>{task.type}</div>
                    <div style={{ fontSize: 12, color: "#6b7280" }}>{task.description}</div>
                    {task.type === "arrosage" && <div style={{ fontSize: 11, color: "#0369a1", marginTop: 4 }}>👆 Avant d'arroser : terre sèche à 3-4 cm ?</div>}
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 11, color: isUrgent ? "#dc2626" : "#52a26e", fontWeight: 700 }}>{enPause ? (next ? `Reprise le ${next.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}` : "En pause") : daysLeft < 0 ? `${-daysLeft}j retard` : daysLeft === 0 ? "Aujourd'hui" : `J-${daysLeft}`}</div>
                    <div style={{ fontSize: 10, color: "#9ca3af" }}>{enPause ? `pas en ${SAISON_LABEL[saisonActuelle].toLowerCase()}` : `tous les ${freq}j (${SAISON_LABEL[saisonActuelle].toLowerCase()})`}</div>
                  </div>
                </div>
                {task.frequences && (
                  <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    {SAISONS.map(s => (
                      <span key={s} style={{ fontSize: 10, padding: "2px 8px", borderRadius: 10, background: s === saisonActuelle ? "#dcfce7" : "#f3f4f6", color: s === saisonActuelle ? "#166534" : "#6b7280", fontWeight: s === saisonActuelle ? 700 : 400 }}>
                        {SAISON_ICON[s]} {task.frequences[s] ? `${task.frequences[s]}j` : "—"}
                      </span>
                    ))}
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button onClick={() => markDone(p.id, task.type)} style={{ flex: 1, background: isUrgent ? TASK_COLORS[task.type] : "#f0faf3", color: isUrgent ? "white" : "#16a34a", border: isUrgent ? "none" : "1px solid #bbf7d0", borderRadius: 10, padding: "10px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>✓ Fait</button>
                  {task.type === "arrosage" && !enPause && daysLeft !== null && daysLeft <= 1 && (
                    <button onClick={() => postpone(p.id, task.type)} title="Terre encore humide : revérifier dans 2 jours" style={{ background: "#eff6ff", color: "#1d4ed8", border: "1px solid #bfdbfe", borderRadius: 10, padding: "10px 12px", fontSize: 12, cursor: "pointer", fontWeight: 600 }}>Encore humide (+2j)</button>
                  )}
                  <button onClick={() => { if(window.confirm("Supprimer la tâche " + task.type + " ?")) deleteTask(p.id, task.type); }} style={{ background: "#fef2f2", color: "#dc2626", border: "1px solid #fca5a5", borderRadius: 10, padding: "10px 14px", fontSize: 13, cursor: "pointer" }}>🗑️</button>
                </div>
              </div>
            );
          })}
          <button onClick={() => setEditingPlant({ ...p })} style={{ width: "100%", marginTop: 12, background: "#f0fdf4", color: "#16a34a", border: "1px solid #bbf7d0", borderRadius: 12, padding: "12px", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>✏️ Modifier les infos</button>
          <button onClick={() => { if (!window.confirm(`Supprimer définitivement « ${p.nom} » ?`)) return; setPlants(prev => prev.filter(pl => pl.id !== p.id)); setView("home"); }} style={{ width: "100%", marginTop: 10, background: "transparent", color: "#dc2626", border: "1px solid #fca5a5", borderRadius: 12, padding: "12px", fontSize: 13, cursor: "pointer" }}>🗑️ Supprimer cette plante</button>
        </div>
      </div>
    );
  };

  const renderBackup = () => (
    <div style={{ paddingBottom: 100 }}>
      <div style={S.header}>
        <button onClick={() => setView("home")} style={S.backBtn}>← Retour</button>
        <div style={S.title}>💾 Sauvegarde</div>
        <div style={{ color: "#a7d7b0", fontSize: 13, marginTop: 4 }}>Tes plantes sont stockées dans ce navigateur, sur ce téléphone.</div>
      </div>
      <div style={{ padding: "20px 16px" }}>
        <div style={{ background: "white", borderRadius: 14, padding: 16, border: "1px solid #e5f0e8", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: "#1a3a2a", marginBottom: 6 }}>Exporter mes {plants.length} plante{plants.length !== 1 ? "s" : ""}</div>
          <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 12, lineHeight: 1.5 }}>Crée un fichier avec toutes tes plantes (photos, planning, dernières actions). Garde-le dans Drive, tes mails ou tes fichiers.</div>
          <button onClick={exportPlants} disabled={plants.length === 0} style={{ width: "100%", background: "linear-gradient(135deg, #16a34a, #15803d)", color: "white", border: "none", borderRadius: 12, padding: 14, fontSize: 14, fontWeight: 700, cursor: "pointer", opacity: plants.length ? 1 : 0.5 }}>⬇️ Exporter</button>
        </div>
        <div style={{ background: "white", borderRadius: 14, padding: 16, border: "1px solid #e5f0e8" }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: "#1a3a2a", marginBottom: 6 }}>Importer une sauvegarde</div>
          <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 12, lineHeight: 1.5 }}>Ajoute les plantes d'un fichier de sauvegarde. Rien n'est effacé : les plantes déjà présentes sont gardées telles quelles.</div>
          <button onClick={() => importRef.current?.click()} style={{ width: "100%", background: "#f0fdf4", color: "#16a34a", border: "1px solid #bbf7d0", borderRadius: 12, padding: 14, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>⬆️ Importer un fichier</button>
          <input ref={importRef} type="file" accept="application/json,.json" onChange={importPlants} style={{ display: "none" }} />
        </div>
        {backupMsg && <div style={{ marginTop: 14, background: "#f0faf3", border: "1px solid #6fba85", borderRadius: 12, padding: "12px 16px", color: "#1a3a2a", fontSize: 13, textAlign: "center" }}>{backupMsg}</div>}
      </div>
    </div>
  );

  const renderCalendar = () => {
    const daysInMonth = getDaysInMonth(calYear, calMonth);
    const firstDay = getFirstDay(calYear, calMonth);
    const today = new Date();
    return (
      <div style={{ paddingBottom: 100 }}>
        <div style={S.header}>
          <div style={S.title}>📅 Calendrier</div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
            <button onClick={() => { const d = new Date(calYear, calMonth - 1); setCalMonth(d.getMonth()); setCalYear(d.getFullYear()); setSelectedDay(null); }} style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "white", borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontSize: 16 }}>‹</button>
            <div style={{ flex: 1, textAlign: "center", color: "white", fontWeight: 700, fontSize: 16 }}>{MONTHS_FR[calMonth]} {calYear}</div>
            <button onClick={() => { const d = new Date(calYear, calMonth + 1); setCalMonth(d.getMonth()); setCalYear(d.getFullYear()); setSelectedDay(null); }} style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "white", borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontSize: 16 }}>›</button>
          </div>
        </div>
        <div style={{ padding: "16px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginBottom: 4 }}>
            {["Lun","Mar","Mer","Jeu","Ven","Sam","Dim"].map(d => <div key={d} style={{ textAlign: "center", fontSize: 11, fontWeight: 700, color: "#86a892", padding: "4px 0" }}>{d}</div>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
            {Array((firstDay + 6) % 7).fill(null).map((_, i) => <div key={`e${i}`} />)}
            {Array(daysInMonth).fill(null).map((_, i) => {
              const day = i + 1;
              const dayTasks = getTasksForDay(day);
              const isToday = today.getDate() === day && today.getMonth() === calMonth && today.getFullYear() === calYear;
              return (
                <div key={day} onClick={() => setSelectedDay(selectedDay === day ? null : day)} style={{ cursor: "pointer", background: isToday ? "#dcfce7" : "white", border: selectedDay === day ? "2px solid #1a3a2a" : isToday ? "2px solid #16a34a" : "1px solid #e5f0e8", borderRadius: 10, padding: "6px 4px", minHeight: 52 }}>
                  <div style={{ fontSize: 12, fontWeight: isToday ? 800 : 600, color: isToday ? "#16a34a" : "#374151", textAlign: "center" }}>{day}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 2, justifyContent: "center", marginTop: 2 }}>
                    {dayTasks.slice(0, 3).map((t, idx) => <div key={idx} title={`${t.plant.nom} — ${t.task.type}`} style={{ width: 14, height: 14, borderRadius: 4, background: TASK_COLORS[t.task.type] || "#ccc", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 8 }}>{TASK_ICONS[t.task.type]}</div>)}
                    {dayTasks.length > 3 && <div style={{ fontSize: 8, color: "#86a892", lineHeight: "14px" }}>+{dayTasks.length - 3}</div>}
                  </div>
                </div>
              );
            })}
          </div>
          {selectedDay && (
            <div style={{ marginTop: 16, background: "white", borderRadius: 14, padding: "14px 16px", border: "1px solid #e5f0e8" }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#1a3a2a", marginBottom: 8 }}>{new Date(calYear, calMonth, selectedDay).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</div>
              {getTasksForDay(selectedDay).length === 0 ? <div style={{ fontSize: 13, color: "#86a892" }}>Rien de prévu 🌿</div> :
                getTasksForDay(selectedDay).map((t, i) => (
                  <div key={i} onClick={() => { setSelectedPlant(t.plant); setView("plant"); }} style={{ fontSize: 13, color: "#374151", padding: "4px 0", cursor: "pointer" }}>{TASK_ICONS[t.task.type]} {t.plant.nom} — {t.task.type}</div>
                ))}
            </div>
          )}
          <div style={{ marginTop: 20, background: "white", borderRadius: 14, padding: "14px 16px", border: "1px solid #e5f0e8" }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#1a3a2a", marginBottom: 10 }}>Légende</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              {Object.entries(TASK_ICONS).map(([type, icon]) => (
                <div key={type} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <div style={{ width: 16, height: 16, borderRadius: 4, background: TASK_COLORS[type] }} />
                  <span style={{ color: "#374151", textTransform: "capitalize" }}>{icon} {type}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const saveEdit = () => {
    // Champs vides → 0 ; on garde tout le reste tel quel
    const cleaned = { ...editingPlant, taches: (editingPlant.taches || []).map(t => t.frequences ? { ...t, frequences: Object.fromEntries(SAISONS.map(s => [s, Number(t.frequences[s]) || 0])) } : t) };
    setPlants(prev => prev.map(p => p.id === cleaned.id ? cleaned : p));
    setSelectedPlant(cleaned);
    setEditingPlant(null);
  };

  const renderEditModal = () => {
    if (!editingPlant) return null;
    const field = (label, key, multiline) => (
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "#52a26e", marginBottom: 4 }}>{label}</div>
        {multiline
          ? <textarea value={editingPlant[key] || ""} onChange={e => setEditingPlant(prev => ({ ...prev, [key]: e.target.value }))}
              style={{ width: "100%", border: "1px solid #d1fae5", borderRadius: 10, padding: "10px 12px", fontSize: 13, outline: "none", resize: "none", height: 70, fontFamily: "inherit" }} />
          : <input value={editingPlant[key] || ""} onChange={e => setEditingPlant(prev => ({ ...prev, [key]: e.target.value }))}
              style={{ width: "100%", border: "1px solid #d1fae5", borderRadius: 10, padding: "10px 12px", fontSize: 13, outline: "none" }} />
        }
      </div>
    );
    const taskField = (task, key, label, type = "text") => (
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <div style={{ fontSize: 12, color: "#6b7280", width: 90, flexShrink: 0 }}>{TASK_ICONS[task.type]} {label}</div>
        <input type={type} value={task[key]} onChange={e => setEditingPlant(prev => ({
          ...prev, taches: prev.taches.map(t => t.type === task.type ? { ...t, [key]: type === "number" ? parseInt(e.target.value) || 1 : e.target.value } : t)
        }))} style={{ flex: 1, border: "1px solid #d1fae5", borderRadius: 8, padding: "6px 10px", fontSize: 13, outline: "none" }} />
      </div>
    );
    return (
      <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 200, overflowY: "auto", padding: "20px 16px" }}>
        <div style={{ background: "white", borderRadius: 20, padding: 20, maxWidth: 430, margin: "0 auto" }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#1a3a2a", marginBottom: 16 }}>✏️ Modifier la plante</div>
          {field("Nom commun", "nom")}
          {field("Nom latin", "nom_latin")}
          {field("Emoji", "emoji")}
          {field("Description", "description", true)}
          {field("Luminosité", "luminosite")}
          {field("Humidité", "humidite")}
          {field("Difficulté", "difficulte")}
          {field("Conseil de saison", "conseils_saison", true)}
          {editingPlant.taches?.length > 0 && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#52a26e", marginBottom: 4 }}>Fréquences par saison (en jours)</div>
              <div style={{ fontSize: 11, color: "#9ca3af", marginBottom: 8 }}>0 = pas de cette tâche pendant la saison</div>
              {editingPlant.taches.map((task, ti) => (
                <div key={ti} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12, color: "#374151", fontWeight: 600, marginBottom: 4 }}>{TASK_ICONS[task.type]} {task.type}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    {SAISONS.map(s => (
                      <label key={s} style={{ fontSize: 10, color: "#6b7280", textAlign: "center" }}>
                        {SAISON_ICON[s]} {SAISON_LABEL[s]}
                        <input type="number" min="0" inputMode="numeric" value={task.frequences?.[s] ?? ""} onChange={e => {
                          const v = e.target.value === "" ? "" : Math.max(0, parseInt(e.target.value) || 0);
                          setEditingPlant(prev => ({ ...prev, taches: prev.taches.map((t, i) => i !== ti ? t : { ...t, frequences: { ...(t.frequences || {}), [s]: v } }) }));
                        }} style={{ width: "100%", border: "1px solid #d1fae5", borderRadius: 8, padding: "6px 4px", fontSize: 13, outline: "none", textAlign: "center", marginTop: 2 }} />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
            <button onClick={() => setEditingPlant(null)} style={{ flex: 1, background: "#f3f4f6", border: "none", borderRadius: 12, padding: 14, cursor: "pointer", fontSize: 14 }}>Annuler</button>
            <button onClick={saveEdit} style={{ flex: 2, background: "linear-gradient(135deg, #16a34a, #15803d)", color: "white", border: "none", borderRadius: 12, padding: 14, cursor: "pointer", fontSize: 14, fontWeight: 700 }}>Sauvegarder</button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif", maxWidth: 430, margin: "0 auto", background: "#f3f6f1", minHeight: "100vh", color: "#1f3d2d" }}>
      {showKeyInput && renderKeyModal()}
      {editingPlant && renderEditModal()}
      {saveError && <div style={{ position: "sticky", top: 0, zIndex: 150, background: "#fef2f2", color: "#991b1b", borderBottom: "1px solid #fca5a5", padding: "10px 14px", fontSize: 13, fontWeight: 600 }}>{saveError}</div>}
      {view === "home" && renderHome()}
      {view === "add" && renderAdd()}
      {view === "plant" && renderPlant()}
      {view === "calendar" && renderCalendar()}
      {view === "backup" && renderBackup()}
      {view === "taches" && renderTasks()}
      {view !== "add" && (
        <div style={{ position: "fixed", bottom: 12, left: "50%", transform: "translateX(-50%)", width: "calc(100% - 24px)", maxWidth: 406, background: "rgba(255,255,255,0.96)", backdropFilter: "blur(8px)", borderRadius: 24, display: "flex", alignItems: "center", padding: 6, boxShadow: "0 8px 30px rgba(31,61,45,0.18)", zIndex: 100 }}>
          {[{ id: "home", icon: "🌿", label: "Plantes" }, { id: "taches", icon: "✅", label: "À faire", badge: aFaire.length }, { id: "add" }, { id: "calendar", icon: "📅", label: "Calendrier" }].map(tab => tab.id === "add" ? (
            <button key="add" onClick={() => { setPreview(null); setImageData(null); setLoadingMsg(""); setView("add"); }} aria-label="Ajouter une plante" style={{ width: 52, height: 52, borderRadius: 18, margin: "0 4px", background: "linear-gradient(160deg, #2f6b4f, #3f8a63)", border: "none", color: "white", fontSize: 28, cursor: "pointer", boxShadow: "0 4px 14px rgba(47,107,79,0.4)", flexShrink: 0 }}>+</button>
          ) : (
            <button key={tab.id} onClick={() => setView(tab.id)} style={{ position: "relative", flex: 1, background: view === tab.id ? "#e6f2ea" : "none", border: "none", borderRadius: 18, cursor: "pointer", padding: "8px 0", display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
              <span style={{ fontSize: 20 }}>{tab.icon}</span>
              <span style={{ fontSize: 11, fontWeight: 700, color: view === tab.id ? "#2f6b4f" : "#8a9b90" }}>{tab.label}</span>
              {tab.badge > 0 && <span style={{ position: "absolute", top: 4, right: "calc(50% - 22px)", background: "#ea580c", color: "white", borderRadius: 999, fontSize: 10, fontWeight: 800, minWidth: 18, height: 18, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 5px" }}>{tab.badge}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
