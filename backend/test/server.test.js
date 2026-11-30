// Tests du backend : `npm test` dans backend/ (runner natif node:test, Node >= 18)
"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "offchain-test-"));
const { app } = require("../server");

let serveur;
let base;

before(async () => {
  serveur = app.listen(0);
  await new Promise((r) => serveur.once("listening", r));
  base = `http://127.0.0.1:${serveur.address().port}`;
});

after(() => {
  serveur.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

const facture = () => ({
  idJalon: 0,
  numeroFacture: "FAC-TEST-001",
  nomFournisseur: "Boulangerie Test",
  adresseFournisseur: "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
  montant: "1.0",
  description: "Pain pour la distribution du mois (donnees de test)",
  date: "2026-11-30",
});

const post = (body) =>
  fetch(`${base}/api/hash-metadata`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("POST /api/hash-metadata renvoie un bytes32 = SHA-256 du fichier stocké", async () => {
  const r = await post(facture());
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.match(j.hash, /^0x[0-9a-f]{64}$/);
  const octets = fs.readFileSync(path.join(process.env.DATA_DIR, j.fichier));
  assert.equal(`0x${crypto.createHash("sha256").update(octets).digest("hex")}`, j.hash);
  assert.equal(j.metadonnees.montant, "1"); // normalisé
  assert.equal(j.metadonnees.adresseFournisseur, facture().adresseFournisseur.toLowerCase());
});

test("hash déterministe (canonique) : même facture -> même hash, idempotent", async () => {
  const a = await (await post(facture())).json();
  const variante = { ...facture(), montant: "1.000", adresseFournisseur: facture().adresseFournisseur.toLowerCase() };
  // ordre des clés différent
  const inverse = Object.fromEntries(Object.entries(variante).reverse());
  const r = await post(inverse);
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.dejaExistant, true);
  assert.equal(a.hash, b.hash);
});

test("409 si même numéro de facture/fournisseur avec un contenu différent", async () => {
  const r = await post({ ...facture(), montant: "2" });
  assert.equal(r.status, 409);
});

test("400 sur métadonnées invalides", async () => {
  const cas = [
    { ...facture(), adresseFournisseur: "0x123" },
    { ...facture(), montant: "-1" },
    { ...facture(), montant: "0" },
    { ...facture(), date: "2026-02-30" },
    { ...facture(), idJalon: -1 },
    { ...facture(), champPirate: "x" },
    (() => {
      const f = facture();
      delete f.description;
      return f;
    })(),
  ];
  for (const c of cas) {
    const r = await post(c);
    assert.equal(r.status, 400, JSON.stringify(c));
  }
});

test("GET /api/verify détecte un fichier intact puis altéré", async () => {
  const j = await (await post({ ...facture(), numeroFacture: "FAC-TEST-002" })).json();
  let v = await (await fetch(`${base}/api/verify/${j.hash}`)).json();
  assert.equal(v.trouve, true);
  assert.equal(v.valide, true);

  // altération du fichier stocké
  const p = path.join(process.env.DATA_DIR, j.fichier);
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace('"1"', '"100"'));
  v = await (await fetch(`${base}/api/verify/${j.hash}`)).json();
  assert.equal(v.valide, false);
});

test("GET /api/metadata renvoie le justificatif ; 404 / 400 sinon", async () => {
  const j = await (await post({ ...facture(), numeroFacture: "FAC-TEST-003" })).json();
  const m = await (await fetch(`${base}/api/metadata/${j.hash}`)).json();
  assert.equal(m.metadonnees.numeroFacture, "FAC-TEST-003");
  assert.equal((await fetch(`${base}/api/metadata/0x${"ab".repeat(32)}`)).status, 404);
  assert.equal((await fetch(`${base}/api/verify/..%2F..%2Fserver.js`)).status, 400);
});
