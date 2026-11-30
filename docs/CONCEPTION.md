# Dossier de conception : dons caritatifs sous séquestre

> Les diagrammes sont écrits en Mermaid. Ils s'affichent directement sur GitHub et dans l'aperçu Markdown de VS Code. Vous pouvez aussi les coller sur https://mermaid.live pour les exporter en PNG/SVG et les mettre dans les slides.

---

## 1. Étude de cas et problématique

**Contexte.** Une association caritative collecte des dons pour une action précise (par exemple une distribution alimentaire et des médicaments). Les donateurs ne savent pas ce que devient leur argent : il arrive sur le compte bancaire de l'association, et la seule « preuve » est un rapport annuel produit par cette même association.

**Problèmes d'une solution classique (centralisée) :**
- l'association détient seule les fonds et peut les détourner ;
- la comptabilité est modifiable a posteriori par celui qui la tient ;
- le donateur n'a aucun recours si la campagne n'aboutit pas ;
- une même facture peut servir à justifier plusieurs dépenses.

**Solution proposée.** Les dons sont bloqués dans un **smart contract qui joue le rôle de séquestre**. Personne, pas même l'association, ne peut retirer l'argent. Il est versé **par jalons**, **directement au fournisseur**, seulement si :
1. le fournisseur a été approuvé par 2 validateurs indépendants sur 3 ;
2. une facture (justificatif) a été déposée sous forme d'empreinte SHA-256 ;
3. 2 validateurs sur 3 ont vérifié et approuvé ce justificatif ;
4. un délai de contestation s'est écoulé.

Si la campagne échoue (objectif non atteint ou blocage trop long), chaque donateur **récupère sa part lui-même**.

---

## 2. Acteurs et rôles (RBAC)

| Acteur | Type | Comment le rôle est attribué | Peut faire | Ne peut PAS faire |
|---|---|---|---|---|
| **Association** | Admin | `msg.sender` du déploiement (`immutable`) | proposer un fournisseur, déposer le hash d'une facture | retirer de l'ETH, approuver un fournisseur ou un jalon, se proposer comme fournisseur |
| **Validateur** (×3) | Contrôleur | liste fixe passée au constructeur | approuver un fournisseur, vérifier un justificatif, approuver un jalon | proposer un fournisseur, déposer une facture, être fournisseur |
| **Donateur** | Utilisateur | toute adresse qui appelle `don()` | donner, suivre la campagne, réclamer un remboursement | dépasser l'objectif, donner hors collecte |
| **Fournisseur** | Passif | proposé par l'association puis approuvé par 2 validateurs | recevoir le paiement du jalon qui lui est affecté | se proposer lui-même, approuver son propre jalon |
| **N'importe qui** | Public | aucune | déclencher `libererJalon` (si les conditions sont remplies), `ouvrirRemboursement` (si la campagne a échoué) | contourner les conditions |
| **Backend de hachage** | Service hors chaîne | serveur Node.js | stocker un justificatif, calculer et vérifier son SHA-256 | modifier la chaîne, déplacer des fonds |

Contrôle d'accès dans le contrat : modifiers `soloAssociation` et `soloValidateur`, plus des `require` qui séparent les rôles (l'association ne peut pas être validatrice, un validateur ou l'association ne peut pas être fournisseur).

---

## 3. Règles métier

| N° | Règle | Où elle est appliquée |
|---|---|---|
| RM1 | La somme des jalons = l'objectif (fixé au déploiement) | constructeur |
| RM2 | Les dons sont plafonnés à l'objectif ; atteindre l'objectif fait passer la campagne en *Active* | `don()` |
| RM3 | Un fournisseur n'est utilisable qu'après **2 approbations sur 3** | `approuverFournisseur()` |
| RM4 | L'association ne peut proposer **ni sa propre adresse ni un validateur** | `proposerFournisseur()` |
| RM5 | Un hash de facture ne peut être utilisé **qu'une seule fois** (anti double facturation) | `deposerFacture()` |
| RM6 | Un jalon n'est libéré qu'avec **2 approbations ET après le délai de contestation** | `libererJalon()` |
| RM7 | Le versement va **directement au fournisseur du jalon**, pour **le montant exact du jalon** | `libererJalon()` |
| RM8 | **Aucune fonction** ne permet à l'association de retirer de l'ETH | absence de fonction (testée) |
| RM9 | Remboursement par **retrait** (*pull payment*), au prorata, si l'objectif n'est pas atteint à la date limite ou si le délai maximal est dépassé | `ouvrirRemboursement()`, `reclamerRemboursement()` |
| RM10 | Invariant de solvabilité : solde du contrat ≥ somme des jalons non libérés | `estSolvable()`, tests, interface |

Sécurité : motif Checks-Effects-Interactions, verrou anti-réentrance `nonReentrant`, envois d'ETH par `call` avec vérification du résultat, pas de `receive()` (un envoi direct d'ETH est rejeté).

---

## 4. États du contrat

```mermaid
stateDiagram-v2
    [*] --> Collecte : déploiement (association)
    Collecte --> Active : totalDons == objectif
    Collecte --> Echouee : date limite dépassée\n(objectif non atteint)
    Active --> Terminee : dernier jalon libéré
    Active --> Echouee : délai maximal dépassé
    Echouee --> Echouee : reclamerRemboursement()
    Terminee --> [*]
```

| État | Actions possibles |
|---|---|
| Collecte | `don`, `proposerFournisseur`, `approuverFournisseur`, `ouvrirRemboursement` (après la date limite) |
| Active | `proposerFournisseur`, `approuverFournisseur`, `deposerFacture`, `approuverJalon`, `libererJalon`, `ouvrirRemboursement` (après le délai max) |
| Terminee | lecture seule |
| Echouee | `reclamerRemboursement` |

---

## 5. Stockage sur chaîne et hors chaîne

| Donnée | Où | Pourquoi |
|---|---|---|
| Fonds (ETH) | **on-chain** (solde du contrat) | c'est l'objet du séquestre |
| Dons par adresse, total, état, dates | **on-chain** | nécessaires aux règles et au remboursement |
| Fournisseurs (nom, statut, votes) | **on-chain** | l'approbation conditionne les paiements |
| Jalons (montant, fournisseur, votes, date d'approbation, libéré) | **on-chain** | cœur de la logique de déblocage |
| **Empreinte SHA-256 de la facture** (bytes32) | **on-chain** | preuve d'intégrité horodatée et non modifiable, 32 octets seulement |
| **Contenu de la facture** (numéro, fournisseur, montant, description, date) | **hors chaîne** (`backend/offchain_data/<hash>.json`) | trop coûteux on-chain, et potentiellement confidentiel |
| Historique (dons, votes, paiements) | **on-chain** (événements) | journal d'audit public, lu par l'interface |

**Pourquoi le hash est calculé par le backend et pas par le navigateur :** un hash calculé côté client peut être falsifié en modifiant le JavaScript. Le serveur valide les champs, les sérialise de façon canonique (même facture = même hash), stocke exactement les octets hachés, et permet aux validateurs de **recalculer** l'empreinte (`/api/verify`).

---

## 6. Architecture

```mermaid
flowchart LR
    subgraph Client["Navigateur"]
        UI["DApp<br/>index.html + app.js<br/>(Tailwind, Ethers.js v5)"]
        MM["MetaMask<br/>(signature des transactions)"]
    end

    subgraph Off["Hors chaîne"]
        BE["Backend Node.js / Express<br/>POST /api/hash-metadata<br/>GET /api/verify/:hash<br/>GET /api/metadata/:hash"]
        FS[("offchain_data/<br/>justificatifs JSON")]
    end

    subgraph Chain["Blockchain EVM (Hardhat, chainId 31337)"]
        SC["Smart contract<br/>CampagneCharite.sol<br/>séquestre + jalons + RBAC"]
        EV[["Événements<br/>DonRecu, FactureDeposee,<br/>JalonApprouve, FondsLiberes…"]]
    end

    UI -- "1. métadonnées facture (JSON)" --> BE
    BE -- "stocke" --> FS
    BE -- "2. hash SHA-256 (bytes32)" --> UI
    UI -- "3. demande de signature" --> MM
    MM -- "4. transaction signée (JSON-RPC)" --> SC
    SC -- "émet" --> EV
    UI -- "lecture d'état + journal d'audit (eth_call, eth_getLogs)" --> SC
    UI -- "vérification par les validateurs" --> BE
    SC -- "versement ETH (call)" --> F(("Fournisseur"))
```

---

## 7. Diagramme de cas d'utilisation

```mermaid
flowchart LR
    A["👤 Association"]
    V["👤 Validateur ×3"]
    D["👤 Donateur"]
    P["👤 Tout le monde"]
    F["👤 Fournisseur (passif)"]

    subgraph Systeme["Système : campagne sous séquestre"]
        UC1(["Faire un don"])
        UC2(["Suivre la campagne / journal d'audit"])
        UC3(["Proposer un fournisseur"])
        UC4(["Déposer une facture (hash)"])
        UC5(["Approuver un fournisseur"])
        UC6(["Vérifier un justificatif"])
        UC7(["Approuver un jalon"])
        UC8(["Libérer un jalon"])
        UC9(["Ouvrir le remboursement"])
        UC10(["Réclamer son remboursement"])
        UC11(["Recevoir un paiement"])
    end

    D --- UC1
    D --- UC2
    D --- UC10
    A --- UC3
    A --- UC4
    V --- UC5
    V --- UC6
    V --- UC7
    P --- UC8
    P --- UC9
    P --- UC2
    UC8 -. "inclut" .-> UC11
    F --- UC11
    UC7 -. "précédé de" .-> UC6
```

---

## 8. Diagrammes de séquence

### 8.1 Scénario principal : de la facture au paiement du fournisseur

```mermaid
sequenceDiagram
    autonumber
    actor A as Association
    participant UI as DApp
    participant BE as Backend
    participant MM as MetaMask
    participant SC as Smart contract
    actor V1 as Validateur 1
    actor V2 as Validateur 2
    actor X as N'importe qui
    actor F as Fournisseur

    A->>UI: saisit la facture du jalon #0
    UI->>BE: POST /api/hash-metadata
    BE->>BE: valide, sérialise, stocke, SHA-256
    BE-->>UI: hash 0x…(bytes32)
    UI->>MM: deposerFacture(0, fournisseur, hash)
    MM->>SC: transaction signée (Association)
    SC-->>UI: event FactureDeposee

    V1->>UI: « Vérifier le justificatif »
    UI->>BE: GET /api/verify/:hash + /api/metadata/:hash
    BE-->>UI: intégrité OK + contenu
    UI->>UI: contrôle montant, adresse, jalon vs on-chain
    V1->>SC: approuverJalon(0) → 1/2
    V2->>SC: approuverJalon(0) → 2/2 (dateApprobation = maintenant)
    SC-->>UI: event JalonApprouve ×2

    Note over SC: délai de contestation (30 s en démo)

    X->>SC: libererJalon(0)
    SC->>SC: checks, puis libere = true (effects)
    SC->>F: call{value: montant du jalon}
    SC-->>UI: event FondsLiberes
```

### 8.2 Scénario rejeté : accès non autorisé et règle métier

```mermaid
sequenceDiagram
    autonumber
    actor A as Association
    actor H as Attaquant (#8)
    participant UI as DApp
    participant SC as Smart contract

    A->>UI: tente approuverJalon(0)
    UI->>SC: eth_call (simulation)
    SC-->>UI: revert « Validateur uniquement »
    UI->>SC: transaction réelle (gasLimit fixe)
    SC-->>UI: minée avec statut 0, état inchangé

    H->>SC: approuverFournisseur(f2)
    SC-->>UI: revert « Validateur uniquement »

    A->>SC: deposerFacture(1, f1, hash déjà utilisé)
    SC-->>UI: revert « Hash deja utilise »

    A->>SC: libererJalon(1) avant la fin du délai
    SC-->>UI: revert « Delai de contestation en cours »
```

---

## 9. Hypothèses de confiance

| On fait confiance à… | Pour… | Risque si cette confiance est trahie |
|---|---|---|
| **La blockchain** (consensus EVM) | exécuter le code tel qu'écrit, garder un historique non modifiable | aucun en local ; sur un réseau public, la sécurité du consensus |
| **Le code du contrat** (vérifiable, testé) | appliquer les règles | un bug serait irréversible, d'où les 51 tests |
| **Les validateurs** (2 sur 3) | vérifier que les factures sont réelles | si 2 validateurs sont de connivence, ils peuvent approuver une fausse facture |
| **Le backend** | stocker et servir les justificatifs | perte ou indisponibilité des justificatifs (mais toute falsification est **détectée** par le hash) |
| **Le fournisseur** | livrer réellement les biens | non vérifiable on-chain (dernier kilomètre) |

On **ne fait plus confiance** à l'association pour détenir les fonds : c'est le gain principal.

---

## 10. Comparaison avec une solution centralisée

| Critère | Solution centralisée (banque + base de données de l'association) | Solution blockchain (ce projet) |
|---|---|---|
| Détention des fonds | l'association | le smart contract (aucune fonction de retrait) |
| Qui peut modifier l'historique | l'administrateur de la base de données | personne (registre non modifiable) |
| Transparence | rapport publié par l'association elle-même | état et événements publics, vérifiables par tous |
| Contrôle des dépenses | confiance a posteriori, audit annuel | règles **appliquées avant** chaque versement (2 sur 3 + délai) |
| Double facturation | détection manuelle | rejet automatique (`hashUtilise`) |
| Remboursement en cas d'échec | bon vouloir de l'association | automatique, déclenchable par n'importe qui |
| Coût / performance | faible coût, rapide | frais de gas, débit limité |
| Confidentialité | données privées | tout est public (d'où le stockage hors chaîne et les données de test) |
| Correction d'erreurs | facile | difficile (contrat non modifiable) |

**Conclusion :** la blockchain se justifie ici parce que le problème central est un **manque de confiance envers celui qui tient les fonds et la comptabilité**. Elle n'apporte rien sur la vérité des factures ni sur la livraison réelle : ces points restent humains (validateurs).

---

## 11. Environnement et versions

| Outil | Version |
|---|---|
| Node.js | 24.x (18 minimum) |
| Hardhat | 2.30.0 |
| Compilateur Solidity | 0.8.20 (optimiseur activé, 200 runs) |
| Ethers.js | 5.7.2 (tests et DApp) |
| Plugins Hardhat | @nomiclabs/hardhat-ethers 2, @nomicfoundation/hardhat-chai-matchers 1, hardhat-network-helpers 1 |
| Backend | Express 4, cors 2 |
| Interface | Tailwind CSS 3.4 (CDN), MetaMask |
| Réseau | Hardhat Network local, chainId 31337 (Remix possible, voir README) |
