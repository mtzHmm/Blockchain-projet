/**
 * Backend de hachage HORS CHAÎNE des justificatifs de dépense.
 *
 * Pourquoi côté serveur ? Un hash calculé dans le navigateur peut être falsifié par le
 * client (il suffit de modifier le JavaScript). Ici le serveur :
 *   1. valide strictement la structure des métadonnées ;
 *   2. les sérialise de façon CANONIQUE (ordre des clés fixe, valeurs normalisées) ;
 *   3. sauvegarde exactement ces octets dans offchain_data/<hash>.json ;
 *   4. renvoie SHA-256(octets) au format bytes32 (0x + 64 hex).
 * Les validateurs peuvent ensuite relire le fichier et recalculer le hash (/api/verify).
 *
 * Le hash est DÉTERMINISTE : la même facture donne toujours le même hash, ce qui permet
 * au contrat (hashUtilise) de rejeter une facture présentée deux fois. Aucun horodatage
 * serveur n'est donc inclus dans le contenu haché.
 *
 * Données de test uniquement : aucune donnée personnelle réelle.
 */
"use strict";

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 3001;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "offchain_data");
const DAPP_DIR = path.join(__dirname, "..", "dapp");

// Ordre canonique des champs (le fichier stocké suit toujours cet ordre)
const CHAMPS = [
  "idJalon",
  "numeroFacture",
  "nomFournisseur",
  "adresseFournisseur",
  "montant",
  "description",
  "date",
];

const RE_HASH = /^0x[0-9a-f]{64}$/;
const RE_ADRESSE = /^0x[0-9a-fA-F]{40}$/;
const RE_MONTANT = /^(0|[1-9]\d{0,9})(\.\d{1,18})?$/; // ETH, 18 décimales max
const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RE_NUMERO = /^[A-Za-z0-9][A-Za-z0-9\-_/.]{0,63}$/;

fs.mkdirSync(DATA_DIR, { recursive: true });

// ------------------------------------------------------------------ Outils

function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function cheminFichier(hash) {
  // hash déjà validé par RE_HASH : aucun risque de traversée de répertoire
  return path.join(DATA_DIR, `${hash.slice(2)}.json`);
}

function texte(v, min, max) {
  return typeof v === "string" && v.trim().length >= min && v.trim().length <= max;
}

function dateValide(s) {
  if (typeof s !== "string" || !RE_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Valide et normalise les métadonnées. Renvoie { erreurs: [...] } ou { meta: {...} }.
 */
function validerMetadonnees(body) {
  const erreurs = [];
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { erreurs: ["Le corps doit être un objet JSON"] };
  }

  const inconnus = Object.keys(body).filter((k) => !CHAMPS.includes(k));
  if (inconnus.length) erreurs.push(`Champs non autorisés : ${inconnus.join(", ")}`);
  const manquants = CHAMPS.filter((k) => body[k] === undefined || body[k] === null || body[k] === "");
  if (manquants.length) erreurs.push(`Champs manquants : ${manquants.join(", ")}`);
  if (erreurs.length) return { erreurs };

  const idJalon = Number(body.idJalon);
  if (!Number.isSafeInteger(idJalon) || idJalon < 0 || String(body.idJalon).trim() !== String(idJalon)) {
    erreurs.push("idJalon : entier >= 0 attendu");
  }
  if (typeof body.numeroFacture !== "string" || !RE_NUMERO.test(body.numeroFacture.trim())) {
    erreurs.push("numeroFacture : 1 à 64 caractères [A-Z a-z 0-9 - _ / .]");
  }
  if (!texte(body.nomFournisseur, 2, 100)) erreurs.push("nomFournisseur : 2 à 100 caractères");
  if (typeof body.adresseFournisseur !== "string" || !RE_ADRESSE.test(body.adresseFournisseur.trim())) {
    erreurs.push("adresseFournisseur : adresse Ethereum 0x + 40 hex attendue");
  } else if (/^0x0{40}$/i.test(body.adresseFournisseur.trim())) {
    erreurs.push("adresseFournisseur : adresse nulle interdite");
  }
  const montant = String(body.montant).trim();
  if (!RE_MONTANT.test(montant) || !/[1-9]/.test(montant)) {
    erreurs.push("montant : nombre décimal > 0 en ETH (ex. 1.5), 18 décimales max");
  }
  if (!texte(body.description, 3, 500)) erreurs.push("description : 3 à 500 caractères");
  if (!dateValide(body.date)) erreurs.push("date : format AAAA-MM-JJ valide attendu");
  if (erreurs.length) return { erreurs };

  // Normalisation -> représentation canonique unique
  const meta = {
    idJalon,
    numeroFacture: body.numeroFacture.trim(),
    nomFournisseur: body.nomFournisseur.trim(),
    adresseFournisseur: body.adresseFournisseur.trim().toLowerCase(),
    montant: normaliserMontant(montant),
    description: body.description.trim(),
    date: body.date,
  };
  return { meta };
}

/** "1.50" -> "1.5", "2.0" -> "2", "007" impossible (regex) */
function normaliserMontant(m) {
  if (!m.includes(".")) return m;
  const [ent, dec] = m.split(".");
  const d = dec.replace(/0+$/, "");
  return d ? `${ent}.${d}` : ent;
}

/** Sérialisation canonique : clés dans l'ordre CHAMPS, indentation fixe, \n final. */
function serialiser(meta) {
  const ordonne = {};
  for (const k of CHAMPS) ordonne[k] = meta[k];
  return Buffer.from(`${JSON.stringify(ordonne, null, 2)}\n`, "utf8");
}

/** Recherche une facture existante avec le même (fournisseur, numéro). */
function chercherDoublon(meta) {
  for (const nom of fs.readdirSync(DATA_DIR)) {
    if (!/^[0-9a-f]{64}\.json$/.test(nom)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(DATA_DIR, nom), "utf8"));
      if (
        m.adresseFournisseur === meta.adresseFournisseur &&
        String(m.numeroFacture).toLowerCase() === meta.numeroFacture.toLowerCase()
      ) {
        return `0x${nom.slice(0, 64)}`;
      }
    } catch (_) {
      /* fichier illisible : ignoré */
    }
  }
  return null;
}

function hashParam(req, res) {
  const hash = String(req.params.hash || "").toLowerCase();
  if (!RE_HASH.test(hash)) {
    res.status(400).json({ erreur: "Hash invalide : format bytes32 attendu (0x + 64 hex)" });
    return null;
  }
  return hash;
}

// ------------------------------------------------------------- Application

const app = express();
app.use(cors()); // le frontend peut être servi depuis une autre origine (Live Server, http-server...)
app.use(express.json({ limit: "10kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "campagne-charite-backend", algo: "sha256" });
});

/**
 * POST /api/hash-metadata
 * Corps : { idJalon, numeroFacture, nomFournisseur, adresseFournisseur, montant, description, date }
 * Réponse 201 : { hash, fichier, metadonnees, dejaExistant:false }
 * Réponse 200 : même facture déjà enregistrée (idempotent) -> dejaExistant:true
 * Réponse 409 : même (fournisseur, numéro de facture) avec un contenu différent
 */
app.post("/api/hash-metadata", (req, res) => {
  const { erreurs, meta } = validerMetadonnees(req.body);
  if (erreurs) return res.status(400).json({ erreur: "Métadonnées invalides", details: erreurs });

  const octets = serialiser(meta);
  const hash = `0x${sha256Hex(octets)}`;
  const fichier = cheminFichier(hash);

  if (fs.existsSync(fichier)) {
    return res.status(200).json({ hash, fichier: path.basename(fichier), metadonnees: meta, dejaExistant: true });
  }

  const doublon = chercherDoublon(meta);
  if (doublon) {
    return res.status(409).json({
      erreur: "Facture déjà enregistrée pour ce fournisseur avec un contenu différent (double facturation ?)",
      hashExistant: doublon,
    });
  }

  fs.writeFileSync(fichier, octets, { flag: "wx" });
  console.log(`[hash] jalon ${meta.idJalon} facture ${meta.numeroFacture} -> ${hash}`);
  return res.status(201).json({ hash, fichier: path.basename(fichier), metadonnees: meta, dejaExistant: false });
});

/**
 * GET /api/verify/:hash
 * Relit le fichier stocké, recalcule son SHA-256 et compare au hash demandé.
 */
app.get("/api/verify/:hash", (req, res) => {
  const hash = hashParam(req, res);
  if (!hash) return;
  const fichier = cheminFichier(hash);
  if (!fs.existsSync(fichier)) {
    return res.status(404).json({ hash, trouve: false, valide: false, message: "Aucun justificatif pour ce hash" });
  }
  const recalcule = `0x${sha256Hex(fs.readFileSync(fichier))}`;
  const valide = recalcule === hash;
  return res.json({
    hash,
    trouve: true,
    valide,
    hashRecalcule: recalcule,
    message: valide
      ? "Intégrité confirmée : le justificatif stocké correspond au hash"
      : "ALERTE : le justificatif stocké a été modifié depuis son enregistrement",
  });
});

/**
 * GET /api/metadata/:hash
 * Renvoie le contenu du justificatif (pour affichage au validateur).
 */
app.get("/api/metadata/:hash", (req, res) => {
  const hash = hashParam(req, res);
  if (!hash) return;
  const fichier = cheminFichier(hash);
  if (!fs.existsSync(fichier)) return res.status(404).json({ erreur: "Justificatif introuvable", hash });
  try {
    const metadonnees = JSON.parse(fs.readFileSync(fichier, "utf8"));
    return res.json({ hash, metadonnees });
  } catch (_) {
    return res.status(500).json({ erreur: "Justificatif illisible (fichier corrompu)", hash });
  }
});

// Confort : la DApp est servie sur http://localhost:3001/ (MetaMask n'injecte pas dans file://)
app.use(express.static(DAPP_DIR));

app.use((err, _req, res, _next) => {
  if (err && err.type === "entity.parse.failed") return res.status(400).json({ erreur: "JSON mal formé" });
  if (err && err.type === "entity.too.large") return res.status(413).json({ erreur: "Corps trop volumineux" });
  console.error(err);
  return res.status(500).json({ erreur: "Erreur interne" });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Backend prêt : http://localhost:${PORT}`);
    console.log(`  DApp            : http://localhost:${PORT}/`);
    console.log(`  Justificatifs   : ${DATA_DIR}`);
  });
}

module.exports = { app, validerMetadonnees, serialiser, sha256Hex };
