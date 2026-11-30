# Dons sous séquestre : DApp de traçabilité et de déblocage conditionnel

Projet académique (Master Blockchain). Les dons d'une association caritative sont bloqués dans un smart contract (séquestre) et ne sont libérés que **par jalons**, après validation de justificatifs par **2 validateurs sur 3**, et **directement au fournisseur** concerné, jamais à l'association.

Stack : Solidity ^0.8.20 · Hardhat 2 · Ethers.js v5 · MetaMask · Node.js/Express · Tailwind CSS.

Versions testées : Node.js 24 · Hardhat 2.30.0 · solc 0.8.20 · Ethers 5.7.2 · Express 4.

📐 **Conception** (acteurs, règles métier, états, architecture, cas d'utilisation, séquences, confiance, comparaison avec une solution centralisée) : [docs/CONCEPTION.md](docs/CONCEPTION.md).

---

## 1. Structure des fichiers

```
contracts/
  CampagneCharite.sol            Contrat principal (séquestre, jalons, RBAC, remboursement)
  test/FournisseurMalveillant.sol Contrats d'attaque utilisés UNIQUEMENT par les tests (réentrance)
test/
  CampagneCharite.test.js        51 tests Hardhat (nominal + tous les rejets + invariant + remboursement)
scripts/
  deploy.js                      Déploiement de démo + mise à jour automatique de dapp/app.js
backend/
  server.js                      API Express : hachage SHA-256 hors chaîne, vérification, lecture
  package.json
  offchain_data/                 Justificatifs JSON stockés (nom = hash)
  test/server.test.js            6 tests du backend (node:test)
dapp/
  index.html                     Interface (Tailwind CSS)
  app.js                         Logique DApp (Ethers v5) ; CONFIG + ABI en tête de fichier
hardhat.config.js
package.json
```

---

## 2. Prérequis

- Node.js 18 ou plus récent (testé avec Node 24), npm.
- Navigateur avec l'extension MetaMask.
- Windows PowerShell, macOS ou Linux (les commandes ci-dessous sont identiques).

---

## 3. Installation et tests

À la racine du projet :

```powershell
npm install
```

```powershell
npm --prefix backend install
```

Compiler puis lancer les tests du contrat (51 tests) :

```powershell
npx hardhat test
```

Lancer les tests du backend (6 tests) :

```powershell
npm --prefix backend test
```

Les tests couvrent :

| Domaine | Cas testés |
|---|---|
| Déploiement | paramètres, objectif = somme des jalons, 6 rejets de paramètres invalides, aucune fonction de retrait |
| Dons | don accepté, don nul, **plafond à l'objectif**, passage à Active, don hors collecte / après date limite, envoi direct d'ETH rejeté |
| Fournisseurs | proposition, **RBAC**, adresse nulle, **adresse de l'association**, adresse d'un validateur, doublon, **2/3 approbations**, double vote, campagne close |
| Factures | dépôt, RBAC, hors état Active, jalon inconnu, hash nul, fournisseur non approuvé (0 ou 1 vote), **hash réutilisé**, facture déjà déposée |
| Approbation de jalon | comptage, date fixée à la 2e approbation, **l'association ne peut pas approuver**, le fournisseur non plus, double vote, pas de facture |
| Libération | 1 seule approbation, **pendant le délai de contestation**, **montant exact au fournisseur**, appelable par tous, double libération, après délai maximal, Terminee |
| Sécurité | **réentrance** sur `libererJalon` et `reclamerRemboursement`, fournisseur qui refuse l'ETH (état restauré) |
| Solvabilité | invariant `solde >= somme des jalons non libérés` vérifié après chaque étape du parcours complet |
| Remboursement | conditions non remplies, collecte échouée, campagne bloquée après délai maximal (prorata), double réclamation, non-donateur |

---

## 4. Lancer la démo (3 terminaux)

### Terminal 1 : blockchain locale

```powershell
npx hardhat node
```

Le nœud écoute sur `http://127.0.0.1:8545` (chainId **31337**) et affiche 20 comptes de test à 10 000 ETH avec leurs **clés privées de test** (publiques, à n'utiliser que sur ce réseau local).

### Terminal 2 : déploiement

```powershell
npm run deploy:local
```

Configuration de démo déployée :

| Paramètre | Valeur |
|---|---|
| Jalons | 1 ETH + 1,5 ETH + 0,5 ETH (objectif 3 ETH) |
| Durée de collecte | 10 min |
| Délai de contestation | 30 s |
| Délai maximal | 1 h |
| Validateurs | comptes #1, #2, #3 |

Le script écrit automatiquement `CONTRACT_ADDRESS` et `DEPLOY_BLOCK` dans `dapp/app.js`. **Rechargez la page** après chaque redéploiement.

### Terminal 3 : backend + DApp

```powershell
npm --prefix backend start
```

Ouvrez **http://localhost:3001/** : le backend sert aussi la DApp (MetaMask n'injecte pas son provider dans les pages `file://`). La DApp peut aussi être servie ailleurs (Live Server, `npx http-server dapp`), le CORS est activé.

---

## 5. Configuration de MetaMask

1. **Ajouter le réseau** (ou cliquer « Basculer sur Hardhat Localhost » dans la DApp) :
   - Nom : `Hardhat Localhost` · RPC : `http://127.0.0.1:8545` · Chain ID : `31337` · Symbole : `ETH`
2. **Importer les comptes** : MetaMask → *Ajouter un compte* → *Importer un compte* → coller la clé privée affichée par `npx hardhat node` pour chaque compte ci-dessous.
3. **Connecter tous ces comptes à la DApp** : au clic sur « Connecter MetaMask », cochez les 9 comptes. Sinon MetaMask ne signale pas les changements de compte à la page.

| Compte Hardhat | Rôle dans la démo | Adresse |
|---|---|---|
| #0 | **Association** (déployeur) | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` |
| #1 | **Validateur 1** | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` |
| #2 | **Validateur 2** | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` |
| #3 | **Validateur 3** | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` |
| #4 | **Donateur A** | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` |
| #5 | **Donateur B** | `0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc` |
| #6 | **Fournisseur 1** (Boulangerie Solidaire, test) | `0x976EA74026E726554dB657fA54763abd0C3a0aa9` |
| #7 | **Fournisseur 2** (Pharmacie du Centre, test) | `0x14dC79964da2C08b23698B3D3cc7Ca32193d9955` |
| #8 | **Attaquant / visiteur** | `0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f` |

> **Après chaque redémarrage de `npx hardhat node`**, MetaMask garde l'ancien nonce et les transactions échouent (« nonce too high »). Corrigez avec : MetaMask → Paramètres → Avancé → **Effacer les données de l'onglet activité**, pour chaque compte utilisé.

### Deux modes de signature (sélecteur en haut de page)

- **MetaMask** (mode principal) : chaque transaction est signée dans MetaMask. Pendant les scénarios, un bandeau bleu indique le compte à sélectionner. Le scénario reprend dès que le bon compte est actif.
- **Comptes Hardhat (démo locale)** : les transactions sont signées par les comptes déverrouillés du nœud local (`eth_sendTransaction`). Un menu permet de choisir le compte actif. C'est pratique pour dérouler les scénarios d'un clic. Ce mode ne fonctionne qu'avec `npx hardhat node`.

---

## 6. Utilisation manuelle par rôle

| Onglet | Compte | Actions |
|---|---|---|
| Donateur | #4 / #5 (ou tout compte) | Don en ETH (bouton *Max* = reste à collecter), historique de mes dons, ouverture et réclamation du remboursement si la campagne échoue |
| Association | #0 | Proposer un fournisseur ; saisir les métadonnées de facture → **hachage par le backend** → dépôt du hash on-chain ; tableau des jalons |
| Validateur | #1 / #2 / #3 | Approuver les fournisseurs ; **Vérifier le justificatif** (intégrité SHA-256 recalculée par le serveur et 5 contrôles de cohérence avec la chaîne : jalon, adresse, montant, fournisseur approuvé, nom), puis approuver le jalon |
| Tableau de bord | tous | Solde du contrat, total des dons, jalons libérés, montant non libéré, fournisseurs approuvés, **invariant de solvabilité**, paiements reçus par fournisseur |
| Tous | tous | Bouton **« Libérer le jalon »**, actif seulement quand le seuil de 2 approbations et le délai de contestation sont atteints (compte à rebours en direct) |
| Panneau de droite | tous | **Live Audit Logs** : tous les événements du contrat, mis à jour en continu |

Les formulaires restent utilisables quel que soit le rôle : une action non autorisée est **simulée (`eth_call`) avant l'envoi** et le revert est affiché sans dépenser de gas.

---

## 7. Scénarios de démonstration (onglet « Scénarios de démo »)

Ordre conseillé sur un contrat fraîchement déployé : **2 → 1 → 3 → 4**. Le scénario 4 termine la campagne en échec : redéployez ensuite (`npm run deploy:local`, puis rechargez la page).

La case « Envoyer réellement les transactions rejetées » envoie aussi les transactions illégitimes avec un `gasLimit` fixe. Elles sont **minées avec le statut 0**, ce qui prouve le rejet on-chain (en plus de la simulation).

### Scénario 1 : succès nominal
| Étape | Compte MetaMask |
|---|---|
| Don 2 ETH, puis don 1 ETH → objectif atteint, état **Active** | #4, puis #5 |
| Proposition du Fournisseur 1 | #0 |
| Approbation du fournisseur (2/3) | #1, puis #2 |
| Métadonnées → backend → SHA-256 → dépôt du hash (jalon #0) | #0 |
| Vérification du justificatif + approbation du jalon | #1, puis #2 |
| Attente du délai de contestation (30 s, compte à rebours) | aucun |
| Libération : **+1 ETH versé directement au fournisseur** | #4 (n'importe qui) |

Résultat affiché : variation du solde du fournisseur et invariant de solvabilité (`2 ETH ≥ 2 ETH`).

### Scénario 2 : attaque RBAC rejetée
| Tentative | Compte | Revert attendu |
|---|---|---|
| L'association approuve un jalon | #0 | `Validateur uniquement` |
| Un non-validateur approuve un fournisseur | #8 | `Validateur uniquement` |
| Un attaquant se propose comme fournisseur | #8 | `Association uniquement` |
| Un validateur dépose une facture | #1 | `Association uniquement` |

L'état de la campagne est vérifié comme inchangé.

### Scénario 3 : règles métier et financières rejetées (après le scénario 1)
| Tentative | Compte | Revert attendu |
|---|---|---|
| L'association se propose elle-même comme fournisseur | #0 | `Adresse de l'association interdite` |
| Réutilisation du hash du jalon #0 pour le jalon #1 | #0 | `Hash deja utilise` |
| Préparation légitime du jalon #1 (facture + 2 approbations) | #0, #1, #2 | accepté |
| Libération immédiate du jalon #1 | #2 | `Delai de contestation en cours` |
| Don alors que le plafond est atteint (en Collecte : don > reste) | #5 | `Campagne non ouverte aux dons` (ou `Depasse l'objectif` en Collecte) |

### Scénario 4 (bonus) : campagne échouée et remboursement
- En **Collecte** : deux dons partiels (#4, #5), avance du temps au-delà de la date limite (`evm_increaseTime`), ouverture du remboursement, puis chaque donateur récupère exactement son don.
- En **Active** (après le scénario 1) : avance du temps au-delà du délai maximal, puis remboursement **au prorata** du solde restant (par exemple 0,5 ETH restant → 0,333… ETH pour A, 0,166… ETH pour B).
- Une seconde réclamation est rejetée : `Rien a rembourser`.

Le bouton **⏩ Avancer le temps** (+35 s, +11 min, +61 min) permet aussi d'accélérer les démonstrations manuelles.

---

## 8. Déploiement alternatif avec Remix + MetaMask

1. Lancer `npx hardhat node` et le backend ; configurer MetaMask (section 5) sur le compte **#0**.
2. Dans https://remix.ethereum.org, créer `CampagneCharite.sol` (copier `contracts/CampagneCharite.sol`), compiler en **0.8.20** (ou plus récent).
3. *Deploy & Run* → Environment : **Injected Provider - MetaMask** (chainId 31337).
4. Paramètres du constructeur :
   - `_validateurs` : `["0x70997970C51812dc3A010C7d01b50e0d17dc79C8","0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC","0x90F79bf6EB2c4f870365E785982E1f101E93b906"]`
   - `montants` : `["1000000000000000000","1500000000000000000","500000000000000000"]`
   - `dureeCollecte` : `600` · `dureeMax` : `3600` · `_delaiContestation` : `30`
5. Copier l'adresse du contrat déployé dans `dapp/app.js` → `CONFIG.CONTRACT_ADDRESS` (laisser `DEPLOY_BLOCK: 0`), puis recharger http://localhost:3001/.

> Avec Remix VM (sans nœud), les tests manuels du contrat sont possibles, mais pas la DApp, qui a besoin d'un RPC.

---

## 9. API du backend

| Méthode | Route | Rôle |
|---|---|---|
| `POST` | `/api/hash-metadata` | Valide les métadonnées, les sérialise de façon **canonique**, les stocke dans `offchain_data/<hash>.json` et renvoie `0x` + SHA-256 (bytes32). Renvoie 201 (nouveau), 200 (même facture déjà enregistrée, idempotent), 400 (invalide) ou 409 (même fournisseur et même numéro de facture avec un contenu différent : tentative de double facturation) |
| `GET` | `/api/verify/:hash` | Relit le fichier, recalcule son SHA-256 et renvoie `{ trouve, valide, hashRecalcule }` |
| `GET` | `/api/metadata/:hash` | Renvoie le contenu du justificatif |
| `GET` | `/api/health` | Vérifie que le service répond |

Champs obligatoires (aucun autre champ accepté) : `idJalon` (entier ≥ 0), `numeroFacture`, `nomFournisseur`, `adresseFournisseur` (0x + 40 hex), `montant` (ETH décimal > 0), `description`, `date` (AAAA-MM-JJ).

Exemple (PowerShell) :

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3001/api/hash-metadata -ContentType "application/json" -Body '{"idJalon":0,"numeroFacture":"FAC-TEST-42","nomFournisseur":"Boulangerie Solidaire (test)","adresseFournisseur":"0x976EA74026E726554dB657fA54763abd0C3a0aa9","montant":"1","description":"Pain pour la distribution (donnees de test)","date":"2026-11-30"}'
```

Le hash est **déterministe** (pas d'horodatage serveur dans le contenu haché) : une même facture donne toujours le même hash, et le contrat (`hashUtilise`) la rejette si elle est présentée deux fois.

**Démo de falsification** : modifiez à la main un fichier dans `backend/offchain_data/`, puis cliquez « Vérifier le justificatif ». Le contrôle d'intégrité passe en ❌ et le bouton « Approuver » reste désactivé.

---

## 10. Modifications apportées au contrat fourni

Les règles métier sont **inchangées**. Deux modifications sont signalées dans le code par `[Modif. 1]` et `[Modif. 2]` :

1. **`libererJalon` : CEI strict.** L'événement `FondsLiberes` est désormais émis **avant** l'appel externe `call`, et non plus après. Il n'y avait pas de faille exploitable (verrou `nonReentrant` et état déjà mis à jour), mais émettre un événement après une interaction externe déroge au motif Checks-Effects-Interactions. Le comportement observable ne change pas.
2. **Ajout de fonctions de lecture uniquement (`view`)**, sans effet sur l'état :
   - `aVoteFournisseur(f, v)` et `aVoteJalon(id, v)` : les mappings de votes sont `private`, l'interface en a besoin pour savoir qui a déjà voté ;
   - `montantNonLibere()` et `estSolvable()` : **invariant de solvabilité** demandé (`solde >= somme des jalons non libérés` en Active/Terminee ; `solde >= totalDons` en Collecte).

Points relus et jugés conformes (aucune modification) : pas de `receive()`/`fallback()` (un envoi d'ETH direct est rejeté), bornes temporelles cohérentes (`<= dateLimite` / `> dateLimite`, `<= dateMax` / `> dateMax`), pas de division par zéro au remboursement (`d > 0` implique `totalDons > 0`), verrou partagé entre les deux fonctions qui envoient de l'ETH.

---

## 11. Limites assumées

- **Le dernier kilomètre reste hors chaîne.** La blockchain prouve que l'ETH a été versé à l'adresse du fournisseur approuvé. Elle ne prouve ni la livraison des biens, ni leur distribution aux bénéficiaires.
- **Un hash prouve l'intégrité, pas la véracité.** Le SHA-256 garantit que le justificatif n'a pas été modifié depuis son dépôt, pas qu'il dit vrai : une fausse facture produit un hash parfaitement valide. Par ailleurs, la déduplication par hash ne détecte que les copies exactes. Le backend ajoute un contrôle (fournisseur, numéro de facture), mais ce contrôle est centralisé.
- **Les validateurs sont des tiers de confiance.** Deux validateurs de connivence peuvent approuver une fausse facture. L'association peut aussi proposer une adresse qu'elle contrôle comme « fournisseur » ; la chaîne ne peut pas le détecter, seule la vigilance des validateurs le peut.
- **Délai de contestation sans contestation on-chain.** Le contrat ne prévoit aucune fonction de veto : une fois 2 approbations obtenues, le 3e validateur ne peut pas bloquer le versement. Le délai ne sert qu'à laisser le temps d'une alerte hors chaîne. Une fonction `contesterJalon` serait une évolution naturelle ; elle n'a pas été ajoutée pour respecter les règles métier fournies.
- **Le stockage hors chaîne est centralisé.** `offchain_data/` est un dossier local : si un fichier est perdu, le hash on-chain subsiste mais le justificatif n'est plus vérifiable. En production, on utiliserait IPFS ou Arweave (CID on-chain), avec une authentification pour la lecture.
- **Paramètres figés.** Les validateurs et les jalons sont fixés au déploiement, sans rotation de clés. Si deux validateurs perdent leur clé, la campagne reste bloquée jusqu'au délai maximal, puis bascule en remboursement.
- **Fournisseur défaillant.** Une adresse qui refuse l'ETH bloque son jalon (`Versement echoue`, état restauré) jusqu'au délai maximal.
- **Arrondi des remboursements.** Le prorata est arrondi par défaut : quelques wei (au plus le nombre de donateurs) restent dans le contrat. De l'ETH envoyé de force (`selfdestruct`) s'ajouterait au pool.
- **Transparence totale.** Les montants et les adresses sont publics, et les métadonnées des justificatifs sont lisibles sans authentification via le backend. Le projet n'utilise donc que des **données de test**.
- **Outils de démo.** Le mode « comptes Hardhat », le voyage temporel (`evm_increaseTime`) et Tailwind en CDN sont réservés à la démonstration locale.
