/* =============================================================================
 * DApp « Fundchain » — JavaScript Vanilla + Ethers.js v5 + MetaMask
 * ============================================================================= */
"use strict";

/* ------------------------------------------------------------------ CONFIG
 * CONTRACT_ADDRESS et DEPLOY_BLOCK sont mis à jour automatiquement par
 * `npm run deploy:local` (scripts/deploy.js). Après un déploiement Remix,
 * collez l'adresse ici à la main.
 */
const CONFIG = {
  CONTRACT_ADDRESS: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  DEPLOY_BLOCK: 1,
  CHAIN_ID: 31337, // Hardhat Localhost
  CHAIN_NAME: "Hardhat Localhost",
  RPC_URL: "http://127.0.0.1:8545", // lecture, journal d'événements, mode « comptes Hardhat », voyage temporel
  BACKEND_URL: "http://localhost:3001",
  POLL_MS: 2500,
  // Comptes de démonstration (comptes par défaut de `npx hardhat node`) — données de TEST uniquement
  COMPTES_DEMO: {
    association: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", // #0
    v1: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", // #1
    v2: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", // #2
    v3: "0x90F79bf6EB2c4f870365E785982E1f101E93b906", // #3
    donA: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65", // #4
    donB: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc", // #5
    f1: "0x976EA74026E726554dB657fA54763abd0C3a0aa9", // #6
    f2: "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955", // #7
    attaquant: "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f", // #8
  },
};

/* --------------------------------------------------------------------- ABI
 * ABI « human-readable » d'Ethers v5 — identique à contracts/CampagneCharite.sol
 */
const ABI = [
  // Lecture
  "function SEUIL() view returns (uint8)",
  "function association() view returns (address)",
  "function objectif() view returns (uint256)",
  "function dateLimite() view returns (uint256)",
  "function dateMax() view returns (uint256)",
  "function delaiContestation() view returns (uint256)",
  "function validateurs(uint256) view returns (address)",
  "function estValidateur(address) view returns (bool)",
  "function etat() view returns (uint8)",
  "function totalDons() view returns (uint256)",
  "function poolRemboursement() view returns (uint256)",
  "function dons(address) view returns (uint256)",
  "function fournisseurs(address) view returns (string nom, bool propose, bool approuve, uint8 approbations)",
  "function hashUtilise(bytes32) view returns (bool)",
  "function jalons(uint256) view returns (uint256 montant, address fournisseur, bytes32 hashFacture, uint8 approbations, uint256 dateApprobation, bool libere)",
  "function jalonsLiberes() view returns (uint256)",
  "function nbJalons() view returns (uint256)",
  "function aVoteFournisseur(address f, address v) view returns (bool)",
  "function aVoteJalon(uint256 idJalon, address v) view returns (bool)",
  "function montantNonLibere() view returns (uint256 total)",
  "function estSolvable() view returns (bool)",
  // Écriture
  "function don() payable",
  "function proposerFournisseur(address adresse, string nom)",
  "function approuverFournisseur(address adresse)",
  "function deposerFacture(uint256 idJalon, address fournisseur, bytes32 hashFacture)",
  "function approuverJalon(uint256 idJalon)",
  "function libererJalon(uint256 idJalon)",
  "function ouvrirRemboursement()",
  "function reclamerRemboursement()",
  // Événements
  "event DonRecu(address indexed donateur, uint256 montant, uint256 total)",
  "event CampagneActive(uint256 total)",
  "event CampagneEchouee(uint256 poolRemboursement)",
  "event FournisseurPropose(address indexed fournisseur, string nom)",
  "event FournisseurApprouve(address indexed fournisseur)",
  "event FactureDeposee(uint256 indexed idJalon, address indexed fournisseur, bytes32 hashFacture)",
  "event JalonApprouve(uint256 indexed idJalon, address indexed validateur, uint8 approbations)",
  "event FondsLiberes(uint256 indexed idJalon, address indexed fournisseur, uint256 montant)",
  "event Rembourse(address indexed donateur, uint256 montant)",
];

/* ================================================================ Constantes */
const { BigNumber, utils, constants } = ethers;
const ETAT = { Collecte: 0, Active: 1, Terminee: 2, Echouee: 3 };
const NOM_ETAT = ["Collecte", "Active", "Terminée", "Échouée"];
const STYLE_ETAT = [
  "bg-sky-100 text-sky-800",
  "bg-emerald-100 text-emerald-800",
  "bg-violet-100 text-violet-800",
  "bg-red-100 text-red-800",
];
const ROLES = {
  association: "Association (#0)",
  v1: "Validateur 1 (#1)",
  v2: "Validateur 2 (#2)",
  v3: "Validateur 3 (#3)",
  donA: "Donateur A (#4)",
  donB: "Donateur B (#5)",
  f1: "Fournisseur 1 (#6)",
  f2: "Fournisseur 2 (#7)",
  attaquant: "Attaquant (#8)",
};

/* ============================================================== État global */
const S = {
  lecture: null, // JsonRpcProvider vers RPC_URL
  web3: null, // Web3Provider (MetaMask)
  c: null, // contrat en lecture
  mode: "metamask",
  compteMM: null,
  compteLocal: CONFIG.COMPTES_DEMO.association,
  contratOk: false,
  d: null, // dernier instantané lu
  validateurs: [],
  logs: [],
  logsVus: new Set(),
  dernierBlocLogs: CONFIG.DEPLOY_BLOCK - 1,
  tsBlocs: {},
  fournisseurs: [], // adresses (ordre de proposition)
  paiements: {}, // adresse -> { total: BigNumber, n }
  decalage: 0, // décalage horloge chaîne / locale (voyage temporel Hardhat)
  dernierBloc: -1,
  verifies: {}, // idJalon -> résultat de vérification
  attenteCompte: null,
  scenario: { enCours: false, annule: false },
  rafraichissement: false,
};

/* ================================================================== Outils */
const $ = (id) => document.getElementById(id);
const eq = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const court = (x) => (x ? `${x.slice(0, 6)}…${x.slice(-4)}` : "—");
const tempsChaine = () => Math.floor(Date.now() / 1000) + S.decalage;

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function fmt(bn, dec = 4) {
  if (bn === undefined || bn === null) return "—";
  const s = utils.formatEther(bn);
  const [e, d = ""] = s.split(".");
  const dd = d.slice(0, dec).replace(/0+$/, "");
  return dd ? `${e}.${dd}` : e;
}

function fmtDuree(s) {
  if (s <= 0) return "écoulé";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m}:${String(sec).padStart(2, "0")}`;
}

function fmtHeure(ts) {
  return new Date(ts * 1000).toLocaleTimeString("fr-FR");
}

function lireStockage(k, def) {
  try {
    return localStorage.getItem(k) ?? def;
  } catch (_) {
    return def;
  }
}
function ecrireStockage(k, v) {
  try {
    localStorage.setItem(k, v);
  } catch (_) {
    /* stockage indisponible : sans conséquence */
  }
}

/** Nom lisible d'une adresse connue (rôle ou fournisseur). */
function nomAdresse(a) {
  if (!a) return "—";
  if (S.d && eq(a, S.d.association)) return "Association";
  const iv = S.validateurs.findIndex((v) => eq(v, a));
  if (iv >= 0) return `Validateur ${iv + 1}`;
  const f = S.d?.fournisseurs?.find((x) => eq(x.adresse, a));
  if (f) return f.nom || "Fournisseur";
  const demo = Object.entries(CONFIG.COMPTES_DEMO).find(([, v]) => eq(v, a));
  if (demo) return ROLES[demo[0]].replace(/ \(#\d\)/, "");
  return court(a);
}
const lienAdresse = (a) => `<span class="mono" title="${esc(a)}">${esc(nomAdresse(a))}</span>`;

/* ------------------------------------------------------- Extraction de revert */

/** Parcourt récursivement une erreur (MetaMask, Hardhat, Ethers) et renvoie une raison lisible. */
function extraireRaison(e) {
  if (!e) return "Erreur inconnue";
  if (e.code === 4001 || e.code === "ACTION_REJECTED" || /user (rejected|denied)/i.test(e.message || "")) {
    return "Transaction refusée dans MetaMask";
  }
  if (e.reason && !/cannot estimate gas|transaction failed|processing response error|missing revert data/i.test(e.reason)) {
    return e.reason;
  }
  const chaines = [];
  const vus = new Set();
  (function parcourir(o, p) {
    if (p > 6 || o === null || o === undefined || vus.has(o)) return;
    if (typeof o === "string") {
      chaines.push(o);
      if (o.startsWith("{")) {
        try {
          parcourir(JSON.parse(o), p + 1);
        } catch (_) {
          /* pas du JSON */
        }
      }
      return;
    }
    if (typeof o !== "object") return;
    vus.add(o);
    for (const k of Object.keys(o)) parcourir(o[k], p + 1);
  })(e, 0);

  for (const s of chaines) {
    let m = s.match(/reverted with reason string '([^']*)'/);
    if (m) return m[1];
    m = s.match(/execution reverted: ([^"\n]+)/);
    if (m) return m[1].trim();
  }
  for (const s of chaines) {
    const m = s.match(/0x08c379a0[0-9a-fA-F]+/);
    if (m) {
      try {
        return utils.defaultAbiCoder.decode(["string"], `0x${m[0].slice(10)}`)[0];
      } catch (_) {
        /* données non décodables */
      }
    }
  }
  if (/insufficient funds/i.test(e.message || "")) return "Fonds insuffisants pour la transaction";
  return (e.message || String(e)).split("\n")[0].slice(0, 180);
}

function chercherTxHash(e) {
  let trouve = null;
  const vus = new Set();
  (function parcourir(o, p) {
    if (trouve || p > 6 || !o || typeof o !== "object" || vus.has(o)) return;
    vus.add(o);
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && /^(txHash|transactionHash|hash)$/.test(k) && /^0x[0-9a-fA-F]{64}$/.test(v)) {
        trouve = v;
        return;
      }
      parcourir(v, p + 1);
    }
  })(e, 0);
  return trouve;
}

/* -------------------------------------------------------------- Notifications */
function toast(type, titre, texte) {
  const el = document.createElement("div");
  majToast(el, type, titre, texte);
  $("toasts").prepend(el);
  return el;
}
function majToast(el, type, titre, texte) {
  const styles = {
    pending: ["border-sky-300", "⏳"],
    ok: ["border-emerald-400", "✅"],
    error: ["border-red-400", "⛔"],
    info: ["border-slate-300", "ℹ️"],
  };
  const [bord, icone] = styles[type] || styles.info;
  el.className = `bg-white border-l-4 ${bord} rounded-xl shadow-lg p-3 text-sm`;
  el.innerHTML = `<div class="flex gap-2"><span>${icone}</span><div class="min-w-0"><p class="font-semibold">${esc(titre)}</p><p class="text-slate-600 break-words">${esc(texte || "")}</p></div></div>`;
  if (type !== "pending") setTimeout(() => el.remove(), type === "error" ? 12000 : 7000);
}

/** Bandeaux persistants (réseau, contrat, compte attendu). html=null pour retirer. */
function bandeau(cle, html, style = "bg-amber-50 border-amber-300 text-amber-900") {
  let el = document.querySelector(`[data-bandeau="${cle}"]`);
  if (!html) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement("div");
    el.dataset.bandeau = cle;
    $("bandeaux").appendChild(el);
  }
  el.className = `border rounded-xl px-4 py-3 text-sm ${style}`;
  el.innerHTML = html;
}

/* ===================================================== Providers et comptes */

function compteActif() {
  return S.mode === "local" ? S.compteLocal : S.compteMM;
}

function signerActif() {
  if (S.mode === "local") return S.lecture.getSigner(S.compteLocal);
  if (!S.web3 || !S.compteMM) throw new Error("Connectez MetaMask d'abord");
  return S.web3.getSigner();
}

async function connecterMetaMask() {
  if (!window.ethereum) {
    toast("error", "MetaMask non détecté", "Installez MetaMask ou utilisez le mode « comptes Hardhat ».");
    return;
  }
  try {
    const comptes = await window.ethereum.request({ method: "eth_requestAccounts" });
    S.compteMM = comptes[0] ? utils.getAddress(comptes[0]) : null;
    await verifierReseau();
    await rafraichir();
  } catch (e) {
    toast("error", "Connexion refusée", extraireRaison(e));
  }
}

async function verifierReseau() {
  if (!S.web3 || S.mode !== "metamask") return bandeau("reseau", null);
  const { chainId } = await S.web3.getNetwork();
  if (chainId !== CONFIG.CHAIN_ID) {
    bandeau(
      "reseau",
      `MetaMask est sur le réseau <b>${chainId}</b> alors que la campagne est sur <b>${CONFIG.CHAIN_NAME} (${CONFIG.CHAIN_ID})</b>.
       <button id="btn-changer-reseau" class="btn btn-ambre ml-2 py-1">Basculer sur ${esc(CONFIG.CHAIN_NAME)}</button>`
    );
    $("btn-changer-reseau").onclick = changerReseau;
  } else bandeau("reseau", null);
}

async function changerReseau() {
  const chainIdHex = utils.hexValue(CONFIG.CHAIN_ID);
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainIdHex }] });
  } catch (e) {
    if (e.code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainIdHex,
            chainName: CONFIG.CHAIN_NAME,
            rpcUrls: [CONFIG.RPC_URL],
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          },
        ],
      });
    } else toast("error", "Changement de réseau", extraireRaison(e));
  }
}

/**
 * Recharge la page pour repartir d'un affichage propre (formulaires, vérifications,
 * résultats du compte précédent). `message` est réaffiché après le rechargement.
 * Jamais pendant un scénario : il change de compte à chaque étape.
 */
function rechargerPage(message) {
  if (S.scenario.enCours) return false;
  if (message) {
    try {
      sessionStorage.setItem("flash", JSON.stringify(message));
    } catch (_) {
      /* stockage indisponible : le message est simplement perdu */
    }
  }
  window.location.reload();
  return true;
}

function afficherMessageFlash() {
  try {
    const brut = sessionStorage.getItem("flash");
    if (!brut) return;
    sessionStorage.removeItem("flash");
    const m = JSON.parse(brut);
    toast(m.type || "ok", m.titre || "", m.texte || "");
  } catch (_) {
    /* rien à afficher */
  }
}

function surComptesMetaMask(comptes) {
  S.compteMM = comptes && comptes[0] ? utils.getAddress(comptes[0]) : null;
  if (S.attenteCompte && eq(S.compteMM, S.attenteCompte.adresse)) {
    const { resolve } = S.attenteCompte;
    S.attenteCompte = null;
    bandeau("compte", null);
    resolve();
  }
  if (S.scenario.enCours) return rafraichir();
  rechargerPage({ type: "info", titre: "Compte changé", texte: S.compteMM ? `Compte actif : ${court(S.compteMM)}` : "Aucun compte connecté" });
}

/** Mode MetaMask : attend que l'utilisateur sélectionne `adresse` dans MetaMask. */
function attendreCompte(adresse, libelle) {
  if (S.mode === "metamask" && !S.compteMM) {
    return Promise.reject(new Error("Connectez MetaMask avant de lancer un scénario"));
  }
  if (eq(S.compteMM, adresse)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    S.attenteCompte = { adresse, resolve, reject };
    bandeau(
      "compte",
      `<div class="flex flex-wrap items-center gap-3">
         <span class="text-lg">🦊</span>
         <span>Sélectionnez le compte <b>${esc(libelle)}</b> dans MetaMask :
         <span class="mono bg-white px-1.5 py-0.5 rounded border">${esc(adresse)}</span></span>
         <button id="btn-choisir-compte" class="btn btn-sombre py-1">Ouvrir MetaMask</button>
         <button id="btn-annuler-attente" class="btn btn-clair py-1">Annuler</button>
       </div>`,
      "bg-sky-50 border-sky-300 text-sky-900"
    );
    $("btn-choisir-compte").onclick = () =>
      window.ethereum
        .request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] })
        .catch(() => {});
    $("btn-annuler-attente").onclick = () => {
      S.attenteCompte = null;
      bandeau("compte", null);
      reject(new Error("Changement de compte annulé"));
    };
  });
}

/* ======================================================== Lecture on-chain */

async function rafraichir() {
  if (!S.c || S.rafraichissement) return;
  S.rafraichissement = true;
  try {
    const bloc = await S.lecture.getBlock("latest");
    if (bloc.number < S.dernierBloc) reinitialiserCache(); // nœud redémarré
    // Horloge de la chaîne : le bloc « pending » (Hardhat) donne l'heure exacte du nœud,
    // y compris après un voyage temporel ; à défaut, on se fie au dernier bloc observé.
    const maintenant = Math.floor(Date.now() / 1000);
    const pending = await S.lecture.send("eth_getBlockByNumber", ["pending", false]).catch(() => null);
    if (pending && pending.timestamp) {
      S.decalage = Math.max(0, parseInt(pending.timestamp, 16) - maintenant);
    } else if (bloc.number !== S.dernierBloc) {
      S.decalage = Math.max(0, bloc.timestamp - maintenant);
    }
    S.dernierBloc = bloc.number;
    $("txt-bloc").textContent = `bloc ${bloc.number}`;

    const code = await S.lecture.getCode(CONFIG.CONTRACT_ADDRESS);
    S.contratOk = code && code !== "0x";
    if (!S.contratOk) {
      bandeau(
        "contrat",
        `Aucun contrat à l'adresse <span class="mono">${esc(CONFIG.CONTRACT_ADDRESS)}</span> sur ${esc(CONFIG.RPC_URL)}.
         Lancez <span class="mono">npx hardhat node</span> puis <span class="mono">npm run deploy:local</span> et rechargez la page.`,
        "bg-red-50 border-red-300 text-red-900"
      );
      return;
    }
    bandeau("contrat", null);

    const c = S.c;
    if (!S.validateurs.length) S.validateurs = await Promise.all([0, 1, 2].map((i) => c.validateurs(i)));
    const [etat, totalDons, objectif, dateLimite, dateMax, delai, nb, liberes, pool, nonLibere, solvable, association, solde] =
      await Promise.all([
        c.etat(),
        c.totalDons(),
        c.objectif(),
        c.dateLimite(),
        c.dateMax(),
        c.delaiContestation(),
        c.nbJalons(),
        c.jalonsLiberes(),
        c.poolRemboursement(),
        c.montantNonLibere(),
        c.estSolvable(),
        c.association(),
        S.lecture.getBalance(CONFIG.CONTRACT_ADDRESS),
      ]);

    const jalons = await Promise.all(
      Array.from({ length: nb.toNumber() }, async (_, i) => {
        const [j, ...votes] = await Promise.all([c.jalons(i), ...S.validateurs.map((v) => c.aVoteJalon(i, v))]);
        return {
          id: i,
          montant: j.montant,
          fournisseur: j.fournisseur,
          hashFacture: j.hashFacture,
          approbations: j.approbations,
          dateApprobation: j.dateApprobation.toNumber(),
          libere: j.libere,
          votes,
        };
      })
    );

    await chargerEvenements(bloc.number);

    const fournisseurs = await Promise.all(
      S.fournisseurs.map(async (adresse) => {
        const [f, soldeF, ...votes] = await Promise.all([
          c.fournisseurs(adresse),
          S.lecture.getBalance(adresse),
          ...S.validateurs.map((v) => c.aVoteFournisseur(adresse, v)),
        ]);
        const p = S.paiements[adresse.toLowerCase()] || { total: BigNumber.from(0), n: 0 };
        return { adresse, nom: f.nom, propose: f.propose, approuve: f.approuve, approbations: f.approbations, votes, solde: soldeF, paiements: p };
      })
    );

    const compte = compteActif();
    let moi = null;
    if (compte) {
      const [soldeMoi, donsMoi, estVal, fMoi] = await Promise.all([
        S.lecture.getBalance(compte),
        c.dons(compte),
        c.estValidateur(compte),
        c.fournisseurs(compte),
      ]);
      moi = { adresse: compte, solde: soldeMoi, dons: donsMoi, estValidateur: estVal, estFournisseur: fMoi.propose };
    }

    S.d = {
      etat, totalDons, objectif, dateLimite: dateLimite.toNumber(), dateMax: dateMax.toNumber(), delai: delai.toNumber(),
      nbJalons: nb.toNumber(), liberes: liberes.toNumber(), pool, nonLibere, solvable, association, solde, jalons,
      fournisseurs, moi,
    };
    rendreTout();
  } catch (e) {
    console.error(e);
    bandeau("lecture", `Lecture impossible sur ${esc(CONFIG.RPC_URL)} : ${esc(extraireRaison(e))}. Le nœud Hardhat est-il lancé ?`, "bg-red-50 border-red-300 text-red-900");
    return;
  } finally {
    S.rafraichissement = false;
  }
  bandeau("lecture", null);
}

let minuterieRafraichir = null;
function rafraichirBientot() {
  clearTimeout(minuterieRafraichir);
  minuterieRafraichir = setTimeout(rafraichir, 300);
}

function reinitialiserCache() {
  S.logs = [];
  S.logsVus = new Set();
  S.dernierBlocLogs = CONFIG.DEPLOY_BLOCK - 1;
  S.tsBlocs = {};
  S.fournisseurs = [];
  S.paiements = {};
  S.validateurs = [];
  S.verifies = {};
  S.dernierBloc = -1;
  $("journal-evenements").innerHTML = "";
}

/* ------------------------------------------- Journal d'événements (Live Audit) */

async function chargerEvenements(jusqua) {
  if (jusqua <= S.dernierBlocLogs) return;
  const logs = await S.lecture.getLogs({
    address: CONFIG.CONTRACT_ADDRESS,
    fromBlock: Math.max(0, S.dernierBlocLogs + 1),
    toBlock: jusqua,
  });
  const nouveaux = [];
  for (const log of logs) {
    const cle = `${log.transactionHash}:${log.logIndex}`;
    if (S.logsVus.has(cle)) continue;
    S.logsVus.add(cle);
    let ev;
    try {
      ev = S.c.interface.parseLog(log);
    } catch (_) {
      continue;
    }
    if (!S.tsBlocs[log.blockNumber]) S.tsBlocs[log.blockNumber] = (await S.lecture.getBlock(log.blockNumber)).timestamp;
    const entree = { nom: ev.name, args: ev.args, bloc: log.blockNumber, tx: log.transactionHash, ts: S.tsBlocs[log.blockNumber] };
    S.logs.push(entree);
    nouveaux.push(entree);
    if (ev.name === "FournisseurPropose" && !S.fournisseurs.some((a) => eq(a, ev.args.fournisseur))) {
      S.fournisseurs.push(ev.args.fournisseur);
    }
    if (ev.name === "FondsLiberes") {
      const k = ev.args.fournisseur.toLowerCase();
      const p = S.paiements[k] || { total: BigNumber.from(0), n: 0 };
      S.paiements[k] = { total: p.total.add(ev.args.montant), n: p.n + 1 };
    }
  }
  S.dernierBlocLogs = jusqua;
  if (nouveaux.length) rendreJournal(nouveaux);
}

function decrireEvenement(e) {
  const a = e.args;
  switch (e.nom) {
    case "DonRecu":
      return ["💰", "Don reçu", `${lienAdresse(a.donateur)} donne <b>${fmt(a.montant)} ETH</b> · total ${fmt(a.total)} ETH`];
    case "CampagneActive":
      return ["🚀", "Campagne active", `Objectif atteint (${fmt(a.total)} ETH), fonds sous séquestre`];
    case "CampagneEchouee":
      return ["⚠️", "Campagne échouée", `Pool de remboursement : <b>${fmt(a.poolRemboursement)} ETH</b>`];
    case "FournisseurPropose":
      return ["🏷️", "Fournisseur proposé", `${esc(a.nom)} · <span class="mono">${court(a.fournisseur)}</span>`];
    case "FournisseurApprouve":
      return ["✅", "Fournisseur approuvé", `${lienAdresse(a.fournisseur)} (2/3 validateurs)`];
    case "FactureDeposee":
      return ["🧾", `Facture · jalon #${a.idJalon}`, `${lienAdresse(a.fournisseur)} · hash <span class="mono">${court(a.hashFacture)}</span>`];
    case "JalonApprouve":
      return ["🗳️", `Jalon #${a.idJalon} approuvé`, `${lienAdresse(a.validateur)} · ${a.approbations}/2`];
    case "FondsLiberes":
      return ["💸", `Fonds libérés · jalon #${a.idJalon}`, `<b>${fmt(a.montant)} ETH</b> → ${lienAdresse(a.fournisseur)}`];
    case "Rembourse":
      return ["↩️", "Remboursement", `<b>${fmt(a.montant)} ETH</b> → ${lienAdresse(a.donateur)}`];
    default:
      return ["•", e.nom, ""];
  }
}

function rendreJournal(nouveaux) {
  const ul = $("journal-evenements");
  for (const e of nouveaux) {
    const [icone, titre, detail] = decrireEvenement(e);
    const li = document.createElement("li");
    li.className = "rounded-lg border border-slate-100 p-2";
    li.innerHTML = `<div class="flex items-start gap-2">
        <span class="text-base leading-none">${icone}</span>
        <div class="min-w-0 flex-1">
          <div class="flex justify-between gap-2"><b class="text-slate-800">${esc(titre)}</b><span class="text-slate-400 mono">${fmtHeure(e.ts)}</span></div>
          <div class="text-slate-600">${detail}</div>
          <div class="text-slate-400 mono">bloc ${e.bloc} · tx ${court(e.tx)}</div>
        </div></div>`;
    ul.prepend(li);
  }
  while (ul.children.length > 300) ul.lastChild.remove();
}

/* ================================================================== Rendu */

function rolesDe(adresse) {
  const r = [];
  if (!adresse || !S.d) return r;
  if (eq(adresse, S.d.association)) r.push(["Association", "bg-amber-400 text-amber-950"]);
  if (S.validateurs.some((v) => eq(v, adresse))) r.push(["Validateur", "bg-sky-400 text-sky-950"]);
  if (S.d.fournisseurs.some((f) => eq(f.adresse, adresse))) r.push(["Fournisseur", "bg-violet-400 text-violet-950"]);
  if (S.d.moi && eq(S.d.moi.adresse, adresse) && S.d.moi.dons.gt(0)) r.push(["Donateur", "bg-emerald-400 text-emerald-950"]);
  if (!r.length) r.push(["Visiteur", "bg-slate-500 text-white"]);
  return r;
}

/* --------------------------------------------- Boutons réservés à un rôle
 * Confort d'interface uniquement : la vraie protection est dans le contrat
 * (modifiers soloAssociation / soloValidateur). Le scénario 2 le démontre.
 */
const MSG_VALIDATEUR = "Réservé aux validateurs";
const MSG_ASSOCIATION = "Réservé à l'association";

function boutonReserve(libelle, message) {
  return `<span class="inline-block cursor-not-allowed" title="${esc(message)}"><button class="btn btn-sombre py-1 px-3 text-xs" disabled aria-disabled="true" style="pointer-events:none">🔒 ${esc(libelle)}</button></span>`;
}

function majPermissionsUI() {
  const moi = compteActif();
  const estAsso = !!moi && eq(moi, S.d.association);
  const estVal = !!moi && S.validateurs.some((v) => eq(v, moi));
  const msgAsso = moi ? MSG_ASSOCIATION : "Connectez un compte";
  for (const id of ["btn-proposer", "btn-deposer"]) {
    const b = $(id);
    b.disabled = !estAsso;
    b.style.pointerEvents = estAsso ? "" : "none";
    b.parentElement.title = estAsso ? "" : msgAsso;
    b.parentElement.classList.toggle("cursor-not-allowed", !estAsso);
  }
  $("hint-asso").classList.toggle("hidden", estAsso);
  $("hint-val").classList.toggle("hidden", estVal);
}

function rendreTout() {
  rendreCompte();
  majPermissionsUI();
  rendreCampagne();
  rendreDonateur();
  rendreAssociation();
  rendreValidateur();
  rendreTableau();
  majCompteARebours();
}

function rendreCompte() {
  const compte = compteActif();
  const bloc = $("bloc-compte");
  if (!compte || !S.d) {
    bloc.classList.add("hidden");
    bloc.classList.remove("flex");
    return;
  }
  bloc.classList.remove("hidden");
  bloc.classList.add("flex");
  $("txt-compte").textContent = court(compte);
  $("txt-compte").title = compte;
  $("txt-solde").textContent = S.d.moi ? `${fmt(S.d.moi.solde, 3)} ETH` : "";
  $("badges-role").innerHTML = rolesDe(compte)
    .map(([n, s]) => `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${s}">${n}</span>`)
    .join("");
  $("btn-connexion").classList.toggle("hidden", S.mode === "local" || !!S.compteMM);
}

function rendreCampagne() {
  const d = S.d;
  $("txt-contrat").textContent = CONFIG.CONTRACT_ADDRESS;
  $("badge-etat").className = `px-2.5 py-1 rounded-full text-xs font-bold ${STYLE_ETAT[d.etat]}`;
  $("badge-etat").textContent = `État : ${NOM_ETAT[d.etat]}`;
  const pct = d.objectif.isZero() ? 0 : d.totalDons.mul(10000).div(d.objectif).toNumber() / 100;
  $("txt-collecte").textContent = fmt(d.totalDons);
  $("txt-objectif").textContent = fmt(d.objectif);
  $("txt-pourcentage").textContent = `${pct.toLocaleString("fr-FR")} % collecté`;
  $("barre-progression").style.width = `${Math.min(100, pct)}%`;
  $("txt-date-limite").innerHTML = `${fmtHeure(d.dateLimite)} · <span data-echeance="${d.dateLimite}"></span>`;
  $("txt-date-max").innerHTML = `${fmtHeure(d.dateMax)} · <span data-echeance="${d.dateMax}"></span>`;
  $("txt-delai").textContent = `${d.delai} s`;
  $("txt-jalons-liberes").textContent = `${d.liberes} / ${d.nbJalons}`;
  const bs = $("badge-solvabilite");
  const enSequestre = d.etat === ETAT.Active || d.etat === ETAT.Terminee;
  bs.className = `px-2.5 py-1 rounded-full text-xs font-bold ${d.solvable ? "bg-emerald-100 text-emerald-800" : "bg-red-600 text-white"}`;
  bs.textContent = d.solvable
    ? enSequestre
      ? `Solvable ✓ ${fmt(d.solde)} ≥ ${fmt(d.nonLibere)} ETH`
      : "Solvable ✓"
    : "INVARIANT VIOLÉ";
  bs.title = "Invariant : solde du contrat ≥ somme des montants des jalons non libérés";
}

function statutJalon(j) {
  const d = S.d;
  if (j.libere) return `<span class="px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 text-xs font-bold">Libéré ✓</span>`;
  if (j.hashFacture === constants.HashZero) return `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-xs font-bold">En attente de facture</span>`;
  if (j.approbations < 2) return `<span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-xs font-bold">En validation (${j.approbations}/2)</span>`;
  const fin = j.dateApprobation + d.delai;
  return `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-bold" data-statut-delai="${fin}">Contestation · <span data-echeance="${fin}"></span></span>`;
}

function boutonLiberer(j) {
  const d = S.d;
  if (j.libere || j.approbations < 2 || d.etat !== ETAT.Active) return "";
  const fin = j.dateApprobation + d.delai;
  return `<button class="btn btn-primaire py-1 px-3 text-xs" data-action="liberer" data-id="${j.id}" data-dispo-a="${fin}" data-dispo-avant="${d.dateMax}">Libérer le jalon</button>`;
}

function votesHtml(votes) {
  return votes
    .map((v, i) => `<span class="inline-block px-1.5 rounded ${v ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-400"} text-[11px] font-bold mr-1">V${i + 1}${v ? "✓" : ""}</span>`)
    .join("");
}

function tableJalons(avecActions) {
  const d = S.d;
  const lignes = d.jalons
    .map(
      (j) => `<tr>
      <td class="font-bold">#${j.id}</td>
      <td class="mono">${fmt(j.montant)} ETH</td>
      <td>${j.fournisseur === constants.AddressZero ? "—" : lienAdresse(j.fournisseur)}</td>
      <td class="mono text-xs" title="${esc(j.hashFacture)}">${j.hashFacture === constants.HashZero ? "—" : court(j.hashFacture)}</td>
      <td>${votesHtml(j.votes)}</td>
      <td>${statutJalon(j)}</td>
      ${avecActions ? `<td>${boutonLiberer(j)}</td>` : ""}
    </tr>`
    )
    .join("");
  return `<thead><tr><th>Jalon</th><th>Montant</th><th>Fournisseur</th><th>Hash facture</th><th>Votes</th><th>Statut</th>${avecActions ? "<th></th>" : ""}</tr></thead><tbody>${lignes}</tbody>`;
}

function rendreDonateur() {
  const d = S.d;
  const reste = d.objectif.sub(d.totalDons);
  $("txt-reste").textContent = d.etat === ETAT.Collecte ? fmt(reste, 18) : "0 (collecte close)";
  $("btn-don").disabled = d.etat !== ETAT.Collecte;
  $("txt-mes-dons").textContent = d.moi ? fmt(d.moi.dons) : "0";
  const mes = S.logs.filter((l) => l.nom === "DonRecu" && d.moi && eq(l.args.donateur, d.moi.adresse));
  $("liste-mes-dons").innerHTML = mes.length
    ? mes
        .slice()
        .reverse()
        .map((l) => `<li class="flex justify-between border-b border-slate-100 py-1"><span class="mono text-slate-500">${fmtHeure(l.ts)} · bloc ${l.bloc}</span><b>${fmt(l.args.montant)} ETH</b></li>`)
        .join("")
    : `<li class="text-slate-400">${d.moi ? "Aucun don depuis ce compte." : "Connectez un compte."}</li>`;

  // Remboursement
  const now = tempsChaine();
  const ouvrable = (d.etat === ETAT.Collecte && now > d.dateLimite) || (d.etat === ETAT.Active && now > d.dateMax);
  $("btn-ouvrir-remboursement").disabled = !ouvrable;
  const peutReclamer = d.etat === ETAT.Echouee && d.moi && d.moi.dons.gt(0);
  $("btn-reclamer").disabled = !peutReclamer;
  let txt;
  if (d.etat === ETAT.Echouee) {
    const part = d.moi && d.moi.dons.gt(0) && !d.totalDons.isZero() ? d.moi.dons.mul(d.pool).div(d.totalDons) : BigNumber.from(0);
    txt = `Campagne échouée. Pool de remboursement : <b>${fmt(d.pool)} ETH</b>. Votre part : <b>${fmt(part, 6)} ETH</b> (au prorata de votre don).`;
  } else if (ouvrable) {
    txt = d.etat === ETAT.Collecte
      ? "La collecte est terminée sans atteindre l'objectif : n'importe qui peut ouvrir le remboursement."
      : "Le délai maximal est dépassé : n'importe qui peut ouvrir le remboursement du solde restant.";
  } else {
    txt = "Disponible uniquement si la campagne échoue (objectif non atteint à la date limite, ou délai maximal dépassé).";
  }
  $("txt-remboursement").innerHTML = txt;
}

function rendreAssociation() {
  const d = S.d;
  // Sélecteurs du formulaire de facture (en conservant la sélection)
  const selJ = $("sel-fact-jalon");
  const prevJ = selJ.value;
  const libres = d.jalons.filter((j) => j.hashFacture === constants.HashZero);
  selJ.innerHTML = libres.length
    ? libres.map((j) => `<option value="${j.id}">Jalon #${j.id} · ${fmt(j.montant)} ETH</option>`).join("")
    : `<option value="">Aucun jalon sans facture</option>`;
  if (libres.some((j) => String(j.id) === prevJ)) selJ.value = prevJ;
  if (!$("in-fact-montant").dataset.touche && selJ.value !== "") {
    $("in-fact-montant").value = fmt(d.jalons[Number(selJ.value)].montant, 18);
  }

  const selF = $("sel-fact-fournisseur");
  const prevF = selF.value;
  const approuves = d.fournisseurs.filter((f) => f.approuve);
  selF.innerHTML = approuves.length
    ? approuves.map((f) => `<option value="${f.adresse}">${esc(f.nom)} · ${court(f.adresse)}</option>`).join("")
    : `<option value="">Aucun fournisseur approuvé</option>`;
  if (approuves.some((f) => f.adresse === prevF)) selF.value = prevF;

  $("table-jalons-asso").innerHTML = tableJalons(true);
}

function rendreValidateur() {
  const d = S.d;
  const moi = compteActif();
  const aValider = d.fournisseurs;
  $("table-fournisseurs-val").innerHTML = aValider.length
    ? `<thead><tr><th>Fournisseur</th><th>Adresse</th><th>Votes</th><th>Statut</th><th></th></tr></thead><tbody>${aValider
        .map((f) => {
          const iv = S.validateurs.findIndex((v) => eq(v, moi));
          const dejaVote = iv >= 0 && f.votes[iv];
          const statut = f.approuve
            ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">Approuvé</span>`
            : `<span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-xs font-bold">Proposé (${f.approbations}/2)</span>`;
          const btn = f.approuve
            ? ""
            : iv < 0
              ? boutonReserve("Approuver", MSG_VALIDATEUR)
              : `<button class="btn btn-sombre py-1 px-3 text-xs" data-action="approuver-fournisseur" data-adresse="${f.adresse}" ${dejaVote ? "disabled" : ""}>${dejaVote ? "Déjà voté" : "Approuver"}</button>`;
          return `<tr><td class="font-semibold">${esc(f.nom)}</td><td class="mono text-xs">${esc(f.adresse)}</td><td>${votesHtml(f.votes)}</td><td>${statut}</td><td>${btn}</td></tr>`;
        })
        .join("")}</tbody>`
    : `<tbody><tr><td class="text-slate-400">Aucun fournisseur proposé.</td></tr></tbody>`;

  const jalons = d.jalons.filter((j) => j.hashFacture !== constants.HashZero && !j.libere);
  $("table-jalons-val").innerHTML = jalons.length
    ? `<thead><tr><th>Jalon</th><th>Montant</th><th>Fournisseur</th><th>Votes</th><th>Statut</th><th></th></tr></thead><tbody>${jalons
        .map((j) => {
          const iv = S.validateurs.findIndex((v) => eq(v, moi));
          const dejaVote = iv >= 0 && j.votes[iv];
          const verif = S.verifies[j.id];
          const verifOk = verif && verif.ok && verif.hash === j.hashFacture;
          return `<tr><td class="font-bold">#${j.id}</td><td class="mono">${fmt(j.montant)} ETH</td><td>${lienAdresse(j.fournisseur)}</td>
            <td>${votesHtml(j.votes)}</td><td>${statutJalon(j)}</td>
            <td class="whitespace-nowrap">
              <button class="btn btn-clair py-1 px-3 text-xs" data-action="verifier" data-id="${j.id}">${verif ? (verifOk ? "✓ Vérifié" : "✗ Anomalie") : "Vérifier le justificatif"}</button>
              ${iv < 0
                ? boutonReserve("Approuver", MSG_VALIDATEUR)
                : `<button class="btn btn-sombre py-1 px-3 text-xs" data-action="approuver-jalon" data-id="${j.id}" ${!verifOk || dejaVote || j.approbations >= 3 ? "disabled" : ""}
                title="${verifOk ? "" : "Vérifiez d'abord le justificatif"}">${dejaVote ? "Déjà voté" : "Approuver"}</button>`}
              ${boutonLiberer(j)}
            </td></tr>`;
        })
        .join("")}</tbody>`
    : `<tbody><tr><td class="text-slate-400">Aucun jalon en attente d'approbation.</td></tr></tbody>`;
}

function rendreTableau() {
  const d = S.d;
  const nbApprouves = d.fournisseurs.filter((f) => f.approuve).length;
  const totalVerse = Object.values(S.paiements).reduce((a, p) => a.add(p.total), BigNumber.from(0));
  const kpis = [
    ["Solde du contrat", `${fmt(d.solde)} ETH`, "Fonds sous séquestre"],
    ["Total des dons", `${fmt(d.totalDons)} ETH`, `Objectif ${fmt(d.objectif)} ETH`],
    ["Jalons libérés", `${d.liberes} / ${d.nbJalons}`, `${fmt(totalVerse)} ETH versés aux fournisseurs`],
    ["Montant non libéré", `${fmt(d.nonLibere)} ETH`, "Somme des jalons restants"],
    ["Fournisseurs approuvés", `${nbApprouves} / ${d.fournisseurs.length}`, "2 validateurs sur 3"],
    [
      "Invariant de solvabilité",
      d.solvable ? "Respecté ✓" : "VIOLÉ ✗",
      d.etat === ETAT.Active || d.etat === ETAT.Terminee ? `solde ${fmt(d.solde)} ≥ ${fmt(d.nonLibere)} ETH` : d.etat === ETAT.Echouee ? `Pool remboursement ${fmt(d.pool)} ETH` : "solde ≥ total des dons",
    ],
  ];
  $("kpis").innerHTML = kpis
    .map(([t, v, s]) => `<div class="carte p-4"><p class="etiquette">${t}</p><p class="text-xl font-extrabold">${v}</p><p class="text-xs text-slate-500">${s}</p></div>`)
    .join("");
  $("table-jalons-tdb").innerHTML = tableJalons(true);
  $("table-fournisseurs-tdb").innerHTML = d.fournisseurs.length
    ? `<thead><tr><th>Fournisseur</th><th>Adresse</th><th>Statut</th><th>Votes</th><th>Paiements reçus</th><th>Solde actuel</th></tr></thead><tbody>${d.fournisseurs
        .map(
          (f) => `<tr><td class="font-semibold">${esc(f.nom)}</td><td class="mono text-xs">${esc(f.adresse)}</td>
          <td>${f.approuve ? "✅ Approuvé" : `⏳ ${f.approbations}/2`}</td><td>${votesHtml(f.votes)}</td>
          <td class="font-bold">${fmt(f.paiements.total)} ETH <span class="text-xs font-normal text-slate-500">(${f.paiements.n} versement${f.paiements.n > 1 ? "s" : ""})</span></td>
          <td class="mono">${fmt(f.solde, 3)} ETH</td></tr>`
        )
        .join("")}</tbody>`
    : `<tbody><tr><td class="text-slate-400">Aucun fournisseur.</td></tr></tbody>`;
  $("liste-validateurs").innerHTML =
    S.validateurs.map((v, i) => `<li>V${i + 1} · ${esc(v)}</li>`).join("") + `<li class="text-slate-500">Association · ${esc(d.association)}</li>`;
}

/** Comptes à rebours et activation des boutons « Libérer » (chaque seconde). */
function majCompteARebours() {
  const now = tempsChaine();
  document.querySelectorAll("[data-echeance]").forEach((el) => {
    const reste = Number(el.dataset.echeance) - now;
    el.textContent = reste > 0 ? `dans ${fmtDuree(reste)}` : "écoulé";
  });
  document.querySelectorAll("[data-statut-delai]").forEach((el) => {
    if (now >= Number(el.dataset.statutDelai)) {
      el.className = "px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold";
      el.textContent = "Libérable";
      el.removeAttribute("data-statut-delai");
    }
  });
  document.querySelectorAll("[data-dispo-a]").forEach((b) => {
    const ok = now >= Number(b.dataset.dispoA) && now <= Number(b.dataset.dispoAvant);
    b.disabled = !ok;
    b.title = ok ? "Seuil et délai atteints : libérable par tous" : "Seuil ou délai de contestation non atteint";
  });
}

/* ============================================================== Transactions */

/** Simule un appel (eth_call, bloc « pending ») depuis `from`. Renvoie la raison du revert ou null. */
async function simuler(from, fn, args = [], overrides = {}) {
  const c = S.c.connect(new ethers.VoidSigner(from, S.lecture));
  try {
    await c.callStatic[fn](...args, { ...overrides, blockTag: "pending" });
    return null;
  } catch (e) {
    return extraireRaison(e);
  }
}

/**
 * Envoie une transaction. Une simulation préalable affiche le revert sans dépenser de gas.
 * opts.forcer = true : envoie quand même (gasLimit fixe) pour que le rejet soit miné on-chain.
 */
async function executerTx(libelle, signer, fn, args = [], overrides = {}, opts = {}) {
  const from = await signer.getAddress();
  const raisonSim = await simuler(from, fn, args, overrides);
  if (raisonSim && !opts.forcer) {
    toast("error", `${libelle} : rejeté par le contrat`, raisonSim);
    const err = new Error(raisonSim);
    err.revert = raisonSim;
    err.simule = true;
    throw err;
  }
  const t = toast("pending", libelle, "Signature et envoi…");
  let tx = null;
  try {
    const ov = { ...overrides };
    if (opts.forcer) ov.gasLimit = 500000;
    tx = await S.c.connect(signer)[fn](...args, ov);
    majToast(t, "pending", libelle, `Tx ${court(tx.hash)} en attente de confirmation…`);
    const recu = await tx.wait();
    majToast(t, "ok", libelle, `Confirmée au bloc ${recu.blockNumber}`);
    rafraichirBientot();
    return { recu, hash: tx.hash };
  } catch (e) {
    const raison = /refusée/.test(extraireRaison(e)) ? extraireRaison(e) : raisonSim || extraireRaison(e);
    majToast(t, "error", `${libelle} : rejeté`, raison);
    rafraichirBientot();
    const err = new Error(raison);
    err.revert = raison;
    err.hash = (tx && tx.hash) || chercherTxHash(e);
    err.refuse = /refusée/.test(raison);
    throw err;
  }
}

/** Action UI avec le compte actif ; les erreurs sont déjà notifiées. */
async function action(libelle, fn, args = [], overrides = {}, complement = "") {
  try {
    const r = await executerTx(libelle, signerActif(), fn, args, overrides);
    // Affichage propre après chaque action réussie (le message est conservé)
    rechargerPage({ type: "ok", titre: libelle, texte: `Confirmée au bloc ${r.recu.blockNumber}${complement ? ` · ${complement}` : ""}` });
    return r;
  } catch (e) {
    if (!e.revert) toast("error", libelle, extraireRaison(e));
    return null;
  }
}

/* ------------------------------------------------------------------ Backend */

async function hacherFacture(meta) {
  let r;
  try {
    r = await fetch(`${CONFIG.BACKEND_URL}/api/hash-metadata`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(meta),
    });
  } catch (_) {
    throw new Error(`Backend injoignable (${CONFIG.BACKEND_URL}). Lancez « npm start » dans backend/.`);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${j.erreur || `HTTP ${r.status}`}${j.details ? ` : ${j.details.join(" ; ")}` : ""}`);
  return j;
}

/** Vérifie le justificatif d'un jalon : intégrité (backend) + cohérence avec l'état on-chain. */
async function verifierJustificatif(id) {
  const j = S.d.jalons[id];
  const hash = j.hashFacture;
  const res = { id, hash, ok: false, controles: [], meta: null };
  let v;
  let m;
  try {
    [v, m] = await Promise.all([
      fetch(`${CONFIG.BACKEND_URL}/api/verify/${hash}`).then((r) => r.json()),
      fetch(`${CONFIG.BACKEND_URL}/api/metadata/${hash}`).then((r) => r.json()),
    ]);
  } catch (_) {
    res.controles.push(["Backend joignable", false, CONFIG.BACKEND_URL]);
    return res;
  }
  res.controles.push(["Justificatif trouvé hors chaîne", !!v.trouve, v.trouve ? "offchain_data/" + hash.slice(2, 14) + "….json" : v.message]);
  res.controles.push(["Intégrité SHA-256 (recalcul serveur = hash on-chain)", !!v.valide, v.hashRecalcule ? court(v.hashRecalcule) : "—"]);
  if (m && m.metadonnees) {
    const meta = m.metadonnees;
    res.meta = meta;
    const f = S.d.fournisseurs.find((x) => eq(x.adresse, j.fournisseur));
    let montantOk = false;
    try {
      montantOk = utils.parseEther(String(meta.montant)).eq(j.montant);
    } catch (_) {
      montantOk = false;
    }
    res.controles.push(["Numéro de jalon identique", Number(meta.idJalon) === id, `justificatif #${meta.idJalon} / on-chain #${id}`]);
    res.controles.push(["Adresse du fournisseur identique", eq(meta.adresseFournisseur, j.fournisseur), court(meta.adresseFournisseur)]);
    res.controles.push(["Montant identique au jalon", montantOk, `${meta.montant} ETH / ${fmt(j.montant, 18)} ETH`]);
    res.controles.push(["Fournisseur approuvé on-chain", !!(f && f.approuve), f ? f.nom : "inconnu"]);
    res.controles.push(["Nom du fournisseur identique", !!(f && f.nom === meta.nomFournisseur), `${meta.nomFournisseur}`]);
  }
  res.ok = res.controles.every((c) => c[1]);
  S.verifies[id] = res;
  return res;
}

function afficherVerification(res) {
  const el = $("res-verification");
  el.classList.remove("hidden");
  const meta = res.meta;
  el.innerHTML = `<div class="rounded-xl border ${res.ok ? "border-emerald-300 bg-emerald-50" : "border-red-300 bg-red-50"} p-4">
    <p class="font-bold mb-2">${res.ok ? "✅" : "⛔"} Justificatif du jalon #${res.id} — ${res.ok ? "conforme" : "anomalie détectée"}</p>
    <p class="mono text-xs break-all mb-3">hash on-chain : ${esc(res.hash)}</p>
    <ul class="space-y-1 text-sm">${res.controles
      .map(([l, ok, det]) => `<li>${ok ? "✔️" : "❌"} ${esc(l)} <span class="text-slate-500 mono text-xs">${esc(det)}</span></li>`)
      .join("")}</ul>
    ${meta ? `<details class="mt-3" open><summary class="cursor-pointer text-sm font-semibold">Contenu du justificatif</summary>
      <dl class="grid grid-cols-3 gap-x-3 gap-y-1 text-sm mt-2">
      ${Object.entries(meta).map(([k, v]) => `<dt class="text-slate-500">${esc(k)}</dt><dd class="col-span-2 mono text-xs break-all">${esc(v)}</dd>`).join("")}
      </dl></details>` : ""}
  </div>`;
}

/* ------------------------------------------------------- Voyage temporel */

async function avancerTemps(secondes) {
  try {
    await S.lecture.send("evm_increaseTime", [Math.ceil(secondes)]);
    await S.lecture.send("evm_mine", []);
  } catch (e) {
    throw new Error("Voyage temporel indisponible : réservé au nœud Hardhat local.");
  }
  S.dernierBloc = -1; // force le recalcul du décalage
  await rafraichir();
}

/* ======================================================= Actions des onglets */

function lierInterface() {
  // Onglets
  document.querySelectorAll("[data-onglet]").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll("[data-onglet]").forEach((x) => x.classList.remove("tab-actif"));
      b.classList.add("tab-actif");
      document.querySelectorAll("[data-panneau]").forEach((p) => p.classList.toggle("hidden", p.dataset.panneau !== b.dataset.onglet));
      ecrireStockage("onglet", b.dataset.onglet);
    })
  );
  const onglet = lireStockage("onglet", "donateur");
  const bOnglet = document.querySelector(`[data-onglet="${onglet}"]`);
  if (bOnglet) bOnglet.click();

  // Mode de signature
  const selMode = $("sel-mode");
  const selCompte = $("sel-compte-local");
  selCompte.innerHTML = Object.entries(CONFIG.COMPTES_DEMO)
    .map(([k, a]) => `<option value="${a}">${ROLES[k]} · ${court(a)}</option>`)
    .join("");
  selMode.value = S.mode;
  selCompte.value = S.compteLocal;
  const appliquerMode = () => {
    selCompte.classList.toggle("hidden", S.mode !== "local");
    $("btn-connexion").classList.toggle("hidden", S.mode === "local" || !!S.compteMM);
    verifierReseau().catch(() => {});
  };
  // isTrusted : vrai seulement quand c'est l'utilisateur qui change le menu
  // (le démarrage déclenche aussi « change » : il ne doit pas recharger la page).
  selMode.addEventListener("change", (e) => {
    S.mode = selMode.value;
    ecrireStockage("mode", S.mode);
    if (e.isTrusted && rechargerPage({ type: "info", titre: "Mode de signature changé", texte: selMode.options[selMode.selectedIndex].text })) return;
    appliquerMode();
    rafraichir();
  });
  selCompte.addEventListener("change", (e) => {
    S.compteLocal = selCompte.value;
    ecrireStockage("compteLocal", S.compteLocal);
    if (e.isTrusted && rechargerPage({ type: "info", titre: "Compte changé", texte: selCompte.options[selCompte.selectedIndex].text })) return;
    rafraichir();
  });
  appliquerMode();

  $("btn-connexion").addEventListener("click", connecterMetaMask);

  // Donateur
  $("btn-max-don").addEventListener("click", () => {
    if (S.d) $("in-don").value = fmt(S.d.objectif.sub(S.d.totalDons), 18);
  });
  $("btn-don").addEventListener("click", async () => {
    let valeur;
    try {
      valeur = utils.parseEther(($("in-don").value || "").trim());
    } catch (_) {
      return toast("error", "Montant invalide", "Exemple : 0.5");
    }
    const r = await action(`Don de ${fmt(valeur)} ETH`, "don", [], { value: valeur });
    if (r) $("in-don").value = "";
  });
  $("btn-ouvrir-remboursement").addEventListener("click", () => action("Ouverture du remboursement", "ouvrirRemboursement"));
  $("btn-reclamer").addEventListener("click", () => action("Réclamation du remboursement", "reclamerRemboursement"));

  // Association
  $("btn-prefill-f1").addEventListener("click", () => {
    $("in-f-adresse").value = CONFIG.COMPTES_DEMO.f1;
    $("in-f-nom").value = "Boulangerie Solidaire (test)";
  });
  $("btn-prefill-f2").addEventListener("click", () => {
    $("in-f-adresse").value = CONFIG.COMPTES_DEMO.f2;
    $("in-f-nom").value = "Pharmacie du Centre (test)";
  });
  $("btn-proposer").addEventListener("click", async () => {
    const adresse = $("in-f-adresse").value.trim();
    const nom = $("in-f-nom").value.trim();
    if (!utils.isAddress(adresse)) return toast("error", "Adresse invalide", "Format attendu : 0x + 40 caractères hexadécimaux");
    if (nom.length < 2) return toast("error", "Nom requis", "2 caractères minimum");
    const r = await action(`Proposition de ${nom}`, "proposerFournisseur", [utils.getAddress(adresse), nom]);
    if (r) {
      $("in-f-adresse").value = "";
      $("in-f-nom").value = "";
    }
  });
  $("in-fact-date").value = new Date().toISOString().slice(0, 10);
  $("in-fact-montant").addEventListener("input", (e) => (e.target.dataset.touche = "1"));
  $("sel-fact-jalon").addEventListener("change", () => {
    delete $("in-fact-montant").dataset.touche;
    if (S.d) rendreAssociation();
  });
  $("btn-deposer").addEventListener("click", deposerFactureUI);

  // Actions des tableaux (délégation)
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-action]");
    if (!b || b.disabled) return;
    const id = Number(b.dataset.id);
    switch (b.dataset.action) {
      case "liberer":
        await action(`Libération du jalon #${id}`, "libererJalon", [id]);
        break;
      case "approuver-fournisseur":
        await action(`Approbation de ${nomAdresse(b.dataset.adresse)}`, "approuverFournisseur", [b.dataset.adresse]);
        break;
      case "approuver-jalon":
        await action(`Approbation du jalon #${id}`, "approuverJalon", [id]);
        break;
      case "verifier": {
        b.disabled = true;
        const res = await verifierJustificatif(id);
        afficherVerification(res);
        rendreValidateur();
        break;
      }
      default:
    }
  });

  // Scénarios
  document.querySelectorAll("[data-scenario]").forEach((b) => b.addEventListener("click", () => lancerScenario(Number(b.dataset.scenario))));
  $("btn-stop-scenario").addEventListener("click", () => {
    S.scenario.annule = true;
    if (S.attenteCompte) {
      S.attenteCompte.reject(new Error("Scénario interrompu"));
      S.attenteCompte = null;
      bandeau("compte", null);
    }
  });
  $("btn-avancer-temps").addEventListener("click", async () => {
    const s = Number($("sel-avance").value);
    try {
      await avancerTemps(s);
      toast("ok", "Temps avancé", `+${fmtDuree(s)} sur le nœud Hardhat`);
    } catch (e) {
      toast("error", "Voyage temporel", e.message);
    }
  });
}

async function deposerFactureUI() {
  const d = S.d;
  if (!d) return;
  const idTxt = $("sel-fact-jalon").value;
  const fournisseur = $("sel-fact-fournisseur").value;
  if (idTxt === "") return toast("error", "Jalon", "Aucun jalon sans facture");
  if (!fournisseur) return toast("error", "Fournisseur", "Aucun fournisseur approuvé : proposez-en un et faites-le approuver");
  const id = Number(idTxt);
  const f = d.fournisseurs.find((x) => eq(x.adresse, fournisseur));
  const meta = {
    idJalon: id,
    numeroFacture: $("in-fact-numero").value.trim(),
    nomFournisseur: f ? f.nom : "",
    adresseFournisseur: fournisseur,
    montant: $("in-fact-montant").value.trim(),
    description: $("in-fact-description").value.trim(),
    date: $("in-fact-date").value,
  };
  let h;
  try {
    h = await hacherFacture(meta);
  } catch (e) {
    return toast("error", "Hachage refusé par le backend", e.message);
  }
  const box = $("res-hash");
  box.classList.remove("hidden");
  box.innerHTML = `Hash SHA-256 calculé par le backend${h.dejaExistant ? " (justificatif déjà enregistré)" : ""} :<br><b>${esc(h.hash)}</b><br>Fichier : offchain_data/${esc(h.fichier)}`;
  try {
    if (!utils.parseEther(meta.montant).eq(d.jalons[id].montant)) {
      toast("info", "Attention", "Le montant de la facture diffère du montant du jalon : les validateurs le verront.");
    }
  } catch (_) {
    /* déjà validé côté backend */
  }
  const r = await action(`Dépôt de la facture du jalon #${id}`, "deposerFacture", [id, fournisseur, h.hash], {}, `hash ${court(h.hash)}`);
  if (r) {
    $("in-fact-numero").value = "";
    $("in-fact-description").value = "";
    delete $("in-fact-montant").dataset.touche;
  }
}

/* ================================================================ Scénarios */

function etape(type, html) {
  const li = document.createElement("li");
  majEtape(li, type, html);
  $("journal-scenario").appendChild(li);
  li.scrollIntoView({ block: "nearest" });
  return li;
}
function majEtape(li, type, html) {
  const icones = { info: "ℹ️", ok: "✅", attente: "⏳", rejet: "🛡️", erreur: "⛔", attaque: "🗡️", titre: "▶️" };
  const fonds = { rejet: "bg-emerald-50 border-emerald-200", erreur: "bg-red-50 border-red-200", attaque: "bg-amber-50 border-amber-200", titre: "bg-slate-900 text-white border-slate-900" };
  li.className = `flex gap-2 rounded-lg border px-3 py-2 ${fonds[type] || "border-slate-100"}`;
  li.innerHTML = `<span>${icones[type] || "•"}</span><div class="min-w-0 break-words">${html}</div>`;
}
function verifierAnnulation() {
  if (S.scenario.annule) throw new Error("Scénario interrompu");
}

async function adresseRole(role) {
  if (role === "association") return S.d.association;
  if (/^v[123]$/.test(role)) return S.validateurs[Number(role[1]) - 1];
  return CONFIG.COMPTES_DEMO[role];
}

async function signerRole(role) {
  const adresse = await adresseRole(role);
  if (S.mode === "local") return S.lecture.getSigner(adresse);
  await attendreCompte(adresse, ROLES[role]);
  return S.web3.getSigner();
}

/** Transaction légitime d'un scénario. */
async function txScenario(role, libelle, fn, args = [], overrides = {}) {
  verifierAnnulation();
  const li = etape("attente", `${esc(libelle)} <span class="text-slate-500">— ${ROLES[role]}</span>`);
  const signer = await signerRole(role);
  try {
    const r = await executerTx(libelle, signer, fn, args, overrides);
    majEtape(li, "ok", `${esc(libelle)} <span class="text-slate-500">— ${ROLES[role]} · tx <span class="mono">${court(r.hash)}</span> · bloc ${r.recu.blockNumber}</span>`);
    await rafraichir();
    return r;
  } catch (e) {
    majEtape(li, "erreur", `${esc(libelle)} — revert « ${esc(e.revert || e.message)} »`);
    throw e;
  }
}

/** Tentative illégitime : simulation (eth_call) puis, si demandé, transaction réelle minée en échec. */
async function attaque(role, description, fn, args, attendu, overrides = {}) {
  verifierAnnulation();
  const adresse = await adresseRole(role);
  etape("attaque", `<b>${ROLES[role]}</b> tente de ${esc(description)}`);
  const raison = await simuler(adresse, fn, args, overrides);
  if (!raison) {
    etape("erreur", "La simulation n'a PAS été rejetée : règle non appliquée !");
    return false;
  }
  const conforme = !attendu || raison === attendu;
  etape(
    "rejet",
    `Simulation <span class="mono">eth_call</span> depuis <span class="mono">${court(adresse)}</span> → revert <b>« ${esc(raison)} »</b>${conforme ? "" : ` <span class="text-amber-700">(attendu : « ${esc(attendu)} »)</span>`}`
  );
  if ($("chk-envoyer-rejets").checked) {
    const signer = await signerRole(role);
    try {
      const r = await executerTx(description, signer, fn, args, overrides, { forcer: true });
      etape("erreur", `Transaction ACCEPTÉE (tx ${court(r.hash)}) : comportement inattendu !`);
      return false;
    } catch (e) {
      if (e.refuse) etape("info", "Transaction refusée dans MetaMask (la simulation suffit à prouver le rejet).");
      else {
        let statut = "";
        if (e.hash) {
          const recu = await S.lecture.getTransactionReceipt(e.hash).catch(() => null);
          if (recu) statut = ` · minée au bloc ${recu.blockNumber} avec <b>statut ${recu.status}</b>`;
        }
        etape("rejet", `Transaction réelle envoyée et <b>rejetée par l'EVM</b>${e.hash ? ` · tx <span class="mono">${court(e.hash)}</span>` : ""}${statut} : « ${esc(e.revert)} »`);
      }
    }
  }
  await rafraichir();
  return true;
}

async function lancerScenario(n) {
  if (S.scenario.enCours) return toast("info", "Scénario en cours", "Attendez la fin ou interrompez-le.");
  if (!S.contratOk || !S.d) return toast("error", "Contrat indisponible", "Déployez le contrat et rechargez la page.");
  if (S.mode === "metamask" && !S.compteMM) return toast("error", "MetaMask", "Connectez MetaMask ou passez en mode « comptes Hardhat ».");
  S.scenario = { enCours: true, annule: false };
  $("journal-scenario").innerHTML = "";
  $("btn-stop-scenario").classList.remove("hidden");
  document.querySelectorAll("[data-scenario]").forEach((b) => (b.disabled = true));
  const titres = {
    1: "Scénario 1 — succès nominal",
    2: "Scénario 2 — attaque RBAC rejetée",
    3: "Scénario 3 — règles métier et financières rejetées",
    4: "Scénario 4 — campagne échouée et remboursement",
  };
  $("txt-scenario-titre").textContent = `${titres[n]} · mode ${S.mode === "local" ? "comptes Hardhat" : "MetaMask"}`;
  etape("titre", `<b>${titres[n]}</b>`);
  try {
    await rafraichir();
    await [null, scenario1, scenario2, scenario3, scenario4][n]();
    etape("titre", "<b>Scénario terminé</b>");
  } catch (e) {
    etape("erreur", `Arrêt : ${esc(e.revert || e.message)}`);
  } finally {
    S.scenario.enCours = false;
    $("btn-stop-scenario").classList.add("hidden");
    document.querySelectorAll("[data-scenario]").forEach((b) => (b.disabled = false));
    bandeau("compte", null);
    await rafraichir();
  }
}

function metaDemo(id, fournisseurAdresse, nom, montant, suffixe) {
  return {
    idJalon: id,
    numeroFacture: `FAC-DEMO-${Date.now()}${suffixe || ""}`,
    nomFournisseur: nom,
    adresseFournisseur: fournisseurAdresse,
    montant: fmt(montant, 18),
    description: `Achats du jalon ${id} pour la distribution solidaire (donnees de test)`,
    date: new Date().toISOString().slice(0, 10),
  };
}

/** S'assure que le Fournisseur 1 est proposé et approuvé (2 validateurs). */
async function assurerFournisseur1() {
  const f1 = CONFIG.COMPTES_DEMO.f1;
  let f = await S.c.fournisseurs(f1);
  if (!f.propose) {
    await txScenario("association", "Proposer Fournisseur 1 « Boulangerie Solidaire (test) »", "proposerFournisseur", [f1, "Boulangerie Solidaire (test)"]);
  } else etape("info", `Fournisseur 1 déjà proposé (« ${esc(f.nom)} »).`);
  for (const v of ["v1", "v2", "v3"]) {
    f = await S.c.fournisseurs(f1);
    if (f.approuve) break;
    if (await S.c.aVoteFournisseur(f1, await adresseRole(v))) continue;
    await txScenario(v, "Approuver Fournisseur 1", "approuverFournisseur", [f1]);
  }
  f = await S.c.fournisseurs(f1);
  etape("ok", `Fournisseur 1 approuvé on-chain (${f.approbations} approbations, seuil 2/3).`);
  return f;
}

/** Validateurs : vérification du justificatif puis approbation jusqu'au seuil. */
async function approuverParValidateurs(id) {
  for (const v of ["v1", "v2", "v3"]) {
    await rafraichir();
    const j = S.d.jalons[id];
    if (j.approbations >= 2) break;
    if (j.votes[Number(v[1]) - 1]) continue;
    const res = await verifierJustificatif(id);
    const ko = res.controles.filter((c) => !c[1]).map((c) => c[0]);
    if (!res.ok) throw new Error(`${ROLES[v]} refuse d'approuver : justificatif non conforme (${ko.join(", ")})`);
    etape("ok", `${ROLES[v]} vérifie le justificatif : ${res.controles.length} contrôles OK (intégrité SHA-256, fournisseur, montant, jalon).`);
    await txScenario(v, `Approuver le jalon #${id}`, "approuverJalon", [id]);
  }
}

async function scenario1() {
  let d = S.d;
  if (d.etat === ETAT.Terminee || d.etat === ETAT.Echouee) {
    throw new Error(`Campagne ${NOM_ETAT[d.etat]} : redéployez le contrat (npm run deploy:local) puis rechargez.`);
  }
  // 1. Dons jusqu'à l'objectif
  if (d.etat === ETAT.Collecte) {
    if (tempsChaine() > d.dateLimite) throw new Error("La collecte est terminée : redéployez le contrat.");
    const reste = d.objectif.sub(d.totalDons);
    const partB = reste.div(3);
    const partA = reste.sub(partB);
    etape("info", `Objectif ${fmt(d.objectif)} ETH, déjà collecté ${fmt(d.totalDons)} ETH.`);
    await txScenario("donA", `Don de ${fmt(partA)} ETH`, "don", [], { value: partA });
    if (partB.gt(0)) await txScenario("donB", `Don de ${fmt(partB)} ETH`, "don", [], { value: partB });
    etape("ok", `Objectif atteint : la campagne passe à l'état <b>${NOM_ETAT[S.d.etat]}</b>, fonds sous séquestre.`);
  } else etape("info", "Campagne déjà Active : étape des dons ignorée.");

  // 2. Fournisseur approuvé par 2 validateurs
  const f = await assurerFournisseur1();
  const f1 = CONFIG.COMPTES_DEMO.f1;

  // 3. Jalon à traiter
  await rafraichir();
  d = S.d;
  let id = d.jalons.findIndex((j) => !j.libere && j.hashFacture !== constants.HashZero && eq(j.fournisseur, f1));
  if (id < 0) id = d.jalons.findIndex((j) => j.hashFacture === constants.HashZero);
  if (id < 0) throw new Error("Aucun jalon disponible.");
  const jalon = d.jalons[id];
  etape("info", `Jalon traité : <b>#${id}</b> (${fmt(jalon.montant)} ETH).`);

  if (jalon.hashFacture === constants.HashZero) {
    const meta = metaDemo(id, f1, f.nom, jalon.montant);
    const li = etape("attente", "Envoi des métadonnées de la facture au backend…");
    const h = await hacherFacture(meta);
    majEtape(li, "ok", `Backend : facture ${esc(meta.numeroFacture)} stockée, SHA-256 = <span class="mono">${esc(h.hash)}</span>`);
    await txScenario("association", `Déposer le hash de la facture du jalon #${id}`, "deposerFacture", [id, f1, h.hash]);
  } else etape("info", `Facture déjà déposée pour le jalon #${id}.`);

  // 4. Approbations
  await approuverParValidateurs(id);

  // 5. Délai de contestation
  await rafraichir();
  const j2 = S.d.jalons[id];
  const fin = j2.dateApprobation + S.d.delai;
  const liD = etape("attente", "Délai de contestation…");
  for (;;) {
    verifierAnnulation();
    const raison = await simuler(CONFIG.COMPTES_DEMO.donA, "libererJalon", [id]);
    if (!raison) break;
    if (raison !== "Delai de contestation en cours") throw new Error(raison);
    majEtape(liD, "attente", `Délai de contestation : encore <b>${fmtDuree(Math.max(1, fin - tempsChaine()))}</b> (seuil 2/2 atteint à ${fmtHeure(j2.dateApprobation)}). <span class="text-slate-500">Astuce : ⏩ pour avancer le temps.</span>`);
    await dormir(1000);
  }
  majEtape(liD, "ok", "Délai de contestation écoulé : le jalon est libérable par tous.");

  // 6. Libération
  const avant = await S.lecture.getBalance(j2.fournisseur);
  await txScenario("donA", `Libérer le jalon #${id} (déclenché par un donateur)`, "libererJalon", [id]);
  const apres = await S.lecture.getBalance(j2.fournisseur);
  etape("ok", `Fournisseur ${esc(nomAdresse(j2.fournisseur))} : +<b>${fmt(apres.sub(avant), 18)} ETH</b> reçus directement (montant exact du jalon). L'association n'a rien perçu.`);
  etape(S.d.solvable ? "ok" : "erreur", `Invariant de solvabilité : solde ${fmt(S.d.solde)} ETH ≥ jalons non libérés ${fmt(S.d.nonLibere)} ETH → ${S.d.solvable ? "respecté" : "VIOLÉ"}.`);
}

async function scenario2() {
  const avant = { solde: S.d.solde, dons: S.d.totalDons, liberes: S.d.liberes, etat: S.d.etat };
  const { f1, f2, attaquant } = CONFIG.COMPTES_DEMO;
  const faux = utils.sha256(utils.toUtf8Bytes(`facture-pirate-${Date.now()}`));
  let n = 0;
  if (await attaque("association", "approuver le jalon #0 (réservé aux validateurs)", "approuverJalon", [0], "Validateur uniquement")) n++;
  if (await attaque("attaquant", "approuver le Fournisseur 2 (réservé aux validateurs)", "approuverFournisseur", [f2], "Validateur uniquement")) n++;
  if (await attaque("attaquant", "se proposer lui-même comme fournisseur (réservé à l'association)", "proposerFournisseur", [attaquant, "Societe Ecran (test)"], "Association uniquement")) n++;
  if (await attaque("v1", "déposer une facture (réservé à l'association)", "deposerFacture", [0, f1, faux], "Association uniquement")) n++;
  await rafraichir();
  const inchange = avant.solde.eq(S.d.solde) && avant.dons.eq(S.d.totalDons) && avant.liberes === S.d.liberes && avant.etat === S.d.etat;
  etape(n === 4 && inchange ? "ok" : "erreur", `${n}/4 tentatives rejetées par le contrôle d'accès (modifiers soloAssociation / soloValidateur). État de la campagne ${inchange ? "inchangé" : "MODIFIÉ"}.`);
}

async function scenario3() {
  let d = S.d;
  const { f1 } = CONFIG.COMPTES_DEMO;

  // (a) L'association se propose elle-même comme fournisseur
  if (d.etat === ETAT.Collecte || d.etat === ETAT.Active) {
    await attaque("association", "se proposer elle-même comme fournisseur", "proposerFournisseur", [d.association, "Association (auto-paiement)"], "Adresse de l'association interdite");
  }

  if (d.etat === ETAT.Active) {
    const fi = await S.c.fournisseurs(f1);
    if (!fi.approuve) {
      etape("info", "Fournisseur 1 non approuvé : on l'approuve d'abord (étapes légitimes).");
      await assurerFournisseur1();
    }
    await rafraichir();
    d = S.d;
    const libres = d.jalons.filter((j) => j.hashFacture === constants.HashZero);
    const utilise = d.jalons.find((j) => j.hashFacture !== constants.HashZero);

    // (b) Réutilisation d'un hash de facture
    if (utilise && libres.length) {
      await attaque("association", `réutiliser le hash de la facture du jalon #${utilise.id} pour le jalon #${libres[0].id} (double facturation)`, "deposerFacture", [libres[0].id, f1, utilise.hashFacture], "Hash deja utilise");
    } else etape("info", "Réutilisation de hash : aucun hash déjà utilisé, lancez d'abord le scénario 1.");

    // (c) Libération avant la fin du délai de contestation
    await rafraichir();
    const cible = S.d.jalons.find((j) => j.hashFacture === constants.HashZero);
    if (cible) {
      etape("info", `Préparation légitime du jalon #${cible.id} : facture + 2 approbations.`);
      const h = await hacherFacture(metaDemo(cible.id, f1, fi.nom || "Boulangerie Solidaire (test)", cible.montant, "-S3"));
      etape("ok", `Backend : hash <span class="mono">${esc(h.hash)}</span>`);
      await txScenario("association", `Déposer la facture du jalon #${cible.id}`, "deposerFacture", [cible.id, f1, h.hash]);
      await approuverParValidateurs(cible.id);
      await attaque("v2", `libérer le jalon #${cible.id} immédiatement, avant la fin du délai de contestation`, "libererJalon", [cible.id], "Delai de contestation en cours");
      etape("info", `Le jalon #${cible.id} deviendra libérable par tous dans ${S.d.delai} s (bouton « Libérer le jalon »).`);
    } else etape("info", "Plus aucun jalon sans facture : libération prématurée non démontrable sur ce déploiement.");
  } else if (d.etat === ETAT.Collecte) {
    etape("info", "Campagne en Collecte : les tests de hash et de délai nécessitent l'état Active (lancez le scénario 1).");
  }

  // (d) Don dépassant l'objectif / hors collecte
  await rafraichir();
  d = S.d;
  if (d.etat === ETAT.Collecte) {
    const trop = d.objectif.sub(d.totalDons).add(utils.parseEther("0.1"));
    await attaque("donB", `donner ${fmt(trop)} ETH (dépasse l'objectif restant)`, "don", [], "Depasse l'objectif", { value: trop });
  } else {
    await attaque("donB", "donner 0.1 ETH alors que la collecte est close (plafond atteint)", "don", [], "Campagne non ouverte aux dons", { value: utils.parseEther("0.1") });
  }
  etape(S.d.solvable ? "ok" : "erreur", `Invariant de solvabilité ${S.d.solvable ? "respecté" : "VIOLÉ"} après les tentatives.`);
}

async function scenario4() {
  let d = S.d;
  if (d.etat === ETAT.Terminee) throw new Error("Campagne Terminée : aucun remboursement possible. Redéployez pour ce scénario.");
  if (d.etat === ETAT.Collecte) {
    if (d.totalDons.isZero()) {
      etape("info", "Aucun don : deux dons partiels pour illustrer le remboursement.");
      const a = d.objectif.div(4);
      await txScenario("donA", `Don de ${fmt(a)} ETH`, "don", [], { value: a });
      await txScenario("donB", `Don de ${fmt(a.div(2))} ETH`, "don", [], { value: a.div(2) });
    }
    d = S.d;
    const attente = d.dateLimite - tempsChaine() + 5;
    if (attente > 0) {
      etape("info", `Objectif non atteint. Avance du temps de ${fmtDuree(attente)} (evm_increaseTime) pour dépasser la date limite.`);
      await avancerTemps(attente);
    }
  } else if (d.etat === ETAT.Active) {
    const attente = d.dateMax - tempsChaine() + 5;
    if (attente > 0) {
      etape("info", `Campagne Active bloquée : avance du temps de ${fmtDuree(attente)} pour dépasser le délai maximal.`);
      await avancerTemps(attente);
    }
  }
  if (S.d.etat !== ETAT.Echouee) {
    await txScenario("donA", "Ouvrir le remboursement (appelable par tous)", "ouvrirRemboursement");
  }
  d = S.d;
  etape("ok", `Campagne <b>Échouée</b>. Pool de remboursement figé : <b>${fmt(d.pool, 18)} ETH</b> (sur ${fmt(d.totalDons)} ETH donnés).`);

  for (const r of ["donA", "donB"]) {
    const a = await adresseRole(r);
    const don = await S.c.dons(a);
    if (don.isZero()) {
      etape("info", `${ROLES[r]} : rien à rembourser (aucun don ou déjà remboursé).`);
      continue;
    }
    const part = don.mul(d.pool).div(d.totalDons);
    const res = await txScenario(r, `Réclamer le remboursement de ${ROLES[r]}`, "reclamerRemboursement");
    const ev = res.recu.logs.map((l) => { try { return S.c.interface.parseLog(l); } catch (_) { return null; } }).find((x) => x && x.name === "Rembourse");
    etape("ok", `${ROLES[r]} : don ${fmt(don)} ETH → part attendue ${fmt(part, 18)} ETH, versée <b>${ev ? fmt(ev.args.montant, 18) : "?"} ETH</b>.`);
  }
  await attaque("donA", "réclamer une seconde fois son remboursement", "reclamerRemboursement", [], "Rien a rembourser");
  etape("info", `Solde résiduel du contrat : ${fmt(S.d.solde, 18)} ETH (poussière d'arrondi éventuelle, ou parts non encore réclamées).`);
}

/* ================================================================== Démarrage */

async function demarrer() {
  S.mode = lireStockage("mode", window.ethereum ? "metamask" : "local");
  S.compteLocal = lireStockage("compteLocal", CONFIG.COMPTES_DEMO.association);
  if (!window.ethereum && S.mode === "metamask") S.mode = "local";

  S.lecture = new ethers.providers.JsonRpcProvider(CONFIG.RPC_URL, { chainId: CONFIG.CHAIN_ID, name: "campagne" });
  S.lecture.pollingInterval = 1000;
  S.c = new ethers.Contract(CONFIG.CONTRACT_ADDRESS, ABI, S.lecture);

  lierInterface();
  afficherMessageFlash();

  if (window.ethereum) {
    S.web3 = new ethers.providers.Web3Provider(window.ethereum, "any");
    window.ethereum.on("accountsChanged", surComptesMetaMask);
    window.ethereum.on("chainChanged", () => {
      if (!rechargerPage({ type: "info", titre: "Réseau changé", texte: "" })) verifierReseau().then(rafraichir).catch(() => {});
    });
    const comptes = await window.ethereum.request({ method: "eth_accounts" }).catch(() => []);
    if (comptes.length) S.compteMM = utils.getAddress(comptes[0]);
    await verifierReseau().catch(() => {});
  } else {
    toast("info", "MetaMask non détecté", "Mode « comptes Hardhat (démo locale) » activé.");
  }
  $("sel-mode").value = S.mode;
  $("sel-mode").dispatchEvent(new Event("change"));

  await rafraichir();
  setInterval(rafraichir, CONFIG.POLL_MS);
  setInterval(majCompteARebours, 1000);
}

window.addEventListener("load", demarrer);
