// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title  Campagne de charité avec fonds bloqués, jalons et fournisseurs approuvés
/// @notice Prototype pédagogique : une campagne, jalons fixes, 3 validateurs (2 requis).
///
///         Machine à états :
///             Collecte --(objectif atteint)--> Active --(dernier jalon libéré)--> Terminee
///             Collecte --(date limite dépassée, objectif non atteint)--> Echouee
///             Active   --(délai maximal dépassé)-------------------------> Echouee
///
///         Principe de séquestre : l'association ne peut JAMAIS retirer d'ETH.
///         Les seuls flux sortants sont :
///             - libererJalon()          -> vers le fournisseur du jalon, montant du jalon ;
///             - reclamerRemboursement() -> vers le donateur, au prorata de son don.
///
/// @dev    Modifications par rapport à la version fournie (règles métier inchangées) :
///         1. libererJalon() : l'événement FondsLiberes est émis AVANT l'appel externe
///            (Checks-Effects-Interactions strict). Aucun changement fonctionnel.
///         2. Ajout de fonctions de LECTURE uniquement (view) pour l'interface et les tests :
///            aVoteFournisseur, aVoteJalon, montantNonLibere, estSolvable.
///         Le contrat ne définit volontairement ni receive() ni fallback() : un envoi
///         d'ETH direct (hors don()) est rejeté, ce qui évite des fonds non comptabilisés.
contract CampagneCharite {
    // ------------------------------------------------------------------ Types

    enum Etat { Collecte, Active, Terminee, Echouee }

    struct Fournisseur {
        string nom;
        bool propose;
        bool approuve;
        uint8 approbations;
    }

    struct Jalon {
        uint256 montant;         // montant fixé au déploiement
        address fournisseur;     // fixé au dépôt de la facture
        bytes32 hashFacture;     // SHA-256 du justificatif stocké hors chaîne
        uint8 approbations;      // nombre de validateurs ayant approuvé
        uint256 dateApprobation; // horodatage de la SEUIL-ième approbation
        bool libere;             // fonds versés au fournisseur
    }

    // --------------------------------------------------------------- Stockage

    uint8 public constant SEUIL = 2;

    address public immutable association;
    uint256 public immutable objectif;
    uint256 public immutable dateLimite;        // fin de la collecte
    uint256 public immutable dateMax;           // délai maximal avant remboursement
    uint256 public immutable delaiContestation; // en secondes

    address[3] public validateurs;
    mapping(address => bool) public estValidateur;

    Etat public etat;
    uint256 public totalDons;
    uint256 public poolRemboursement;
    mapping(address => uint256) public dons;

    mapping(address => Fournisseur) public fournisseurs;
    mapping(address => mapping(address => bool)) private voteFournisseur;
    mapping(uint256 => mapping(address => bool)) private voteJalon;
    mapping(bytes32 => bool) public hashUtilise;

    Jalon[] public jalons;
    uint256 public jalonsLiberes;
    bool private verrou;

    // ------------------------------------------------------------- Événements

    event DonRecu(address indexed donateur, uint256 montant, uint256 total);
    event CampagneActive(uint256 total);
    event CampagneEchouee(uint256 poolRemboursement);
    event FournisseurPropose(address indexed fournisseur, string nom);
    event FournisseurApprouve(address indexed fournisseur);
    event FactureDeposee(uint256 indexed idJalon, address indexed fournisseur, bytes32 hashFacture);
    event JalonApprouve(uint256 indexed idJalon, address indexed validateur, uint8 approbations);
    event FondsLiberes(uint256 indexed idJalon, address indexed fournisseur, uint256 montant);
    event Rembourse(address indexed donateur, uint256 montant);

    // -------------------------------------------------------------- Modifiers

    modifier soloAssociation() {
        require(msg.sender == association, "Association uniquement");
        _;
    }

    modifier soloValidateur() {
        require(estValidateur[msg.sender], "Validateur uniquement");
        _;
    }

    /// @dev Verrou anti-réentrance partagé par toutes les fonctions qui envoient de l'ETH.
    modifier nonReentrant() {
        require(!verrou, "Reentrance");
        verrou = true;
        _;
        verrou = false;
    }

    // ------------------------------------------------------------ Constructeur

    /// @param _validateurs        les 3 validateurs, fixes pour toute la campagne
    /// @param montants            montants des jalons ; leur somme = objectif
    /// @param dureeCollecte       durée de la collecte (secondes)
    /// @param dureeMax            durée totale avant remboursement forcé (secondes)
    /// @param _delaiContestation  délai entre approbation et versement (secondes)
    constructor(
        address[3] memory _validateurs,
        uint256[] memory montants,
        uint256 dureeCollecte,
        uint256 dureeMax,
        uint256 _delaiContestation
    ) {
        require(montants.length > 0, "Aucun jalon");
        require(dureeMax > dureeCollecte, "dureeMax trop courte");

        for (uint256 i = 0; i < 3; i++) {
            address v = _validateurs[i];
            require(v != address(0), "Validateur nul");
            require(v != msg.sender, "Association != validateur");
            require(!estValidateur[v], "Validateur en double");
            estValidateur[v] = true;
            validateurs[i] = v;
        }

        uint256 somme;
        for (uint256 i = 0; i < montants.length; i++) {
            require(montants[i] > 0, "Montant nul");
            somme += montants[i];
            jalons.push(Jalon(montants[i], address(0), bytes32(0), 0, 0, false));
        }

        association = msg.sender;
        objectif = somme; // somme des jalons = objectif, par construction
        dateLimite = block.timestamp + dureeCollecte;
        dateMax = block.timestamp + dureeMax;
        delaiContestation = _delaiContestation;
        etat = Etat.Collecte;
    }

    // ------------------------------------------------------------------- Dons

    /// @notice Don en ETH, plafonné à l'objectif. Le don qui atteint exactement
    ///         l'objectif fait passer la campagne à l'état Active.
    function don() external payable {
        require(etat == Etat.Collecte, "Campagne non ouverte aux dons");
        require(block.timestamp <= dateLimite, "Collecte terminee");
        require(msg.value > 0, "Don nul");
        require(totalDons + msg.value <= objectif, "Depasse l'objectif");

        dons[msg.sender] += msg.value;
        totalDons += msg.value;
        emit DonRecu(msg.sender, msg.value, totalDons);

        if (totalDons == objectif) {
            etat = Etat.Active;
            emit CampagneActive(totalDons);
        }
    }

    // ----------------------------------------------------------- Fournisseurs

    /// @notice L'association propose un fournisseur. Elle ne peut proposer ni sa propre
    ///         adresse, ni celle d'un validateur (séparation des rôles).
    function proposerFournisseur(address adresse, string calldata nom) external soloAssociation {
        require(etat == Etat.Collecte || etat == Etat.Active, "Campagne close");
        require(adresse != address(0), "Adresse nulle");
        require(adresse != association, "Adresse de l'association interdite");
        require(!estValidateur[adresse], "Validateur interdit");
        require(!fournisseurs[adresse].propose, "Deja propose");

        fournisseurs[adresse] = Fournisseur(nom, true, false, 0);
        emit FournisseurPropose(adresse, nom);
    }

    /// @notice Un validateur approuve un fournisseur proposé ; approuvé à SEUIL votes.
    function approuverFournisseur(address adresse) external soloValidateur {
        Fournisseur storage f = fournisseurs[adresse];
        require(f.propose, "Fournisseur inconnu");
        require(!f.approuve, "Deja approuve");
        require(!voteFournisseur[adresse][msg.sender], "Deja vote");

        voteFournisseur[adresse][msg.sender] = true;
        f.approbations++;
        if (f.approbations >= SEUIL) {
            f.approuve = true;
            emit FournisseurApprouve(adresse);
        }
    }

    // ----------------------------------------------------------------- Jalons

    /// @notice L'association dépose le hash (calculé hors chaîne par le backend) de la
    ///         facture d'un jalon et désigne le fournisseur (approuvé) qui sera payé.
    function deposerFacture(uint256 idJalon, address fournisseur, bytes32 hashFacture)
        external
        soloAssociation
    {
        require(etat == Etat.Active, "Campagne non active");
        require(idJalon < jalons.length, "Jalon inconnu");
        Jalon storage j = jalons[idJalon];
        require(j.hashFacture == bytes32(0), "Facture deja deposee");
        require(hashFacture != bytes32(0), "Hash nul");
        require(!hashUtilise[hashFacture], "Hash deja utilise");
        require(fournisseurs[fournisseur].approuve, "Fournisseur non approuve");

        j.fournisseur = fournisseur;
        j.hashFacture = hashFacture;
        hashUtilise[hashFacture] = true;
        emit FactureDeposee(idJalon, fournisseur, hashFacture);
    }

    /// @notice Un validateur approuve un jalon après vérification du justificatif.
    ///         La SEUIL-ième approbation démarre le délai de contestation.
    function approuverJalon(uint256 idJalon) external soloValidateur {
        require(etat == Etat.Active, "Campagne non active");
        require(idJalon < jalons.length, "Jalon inconnu");
        Jalon storage j = jalons[idJalon];
        require(j.hashFacture != bytes32(0), "Pas de facture");
        require(!j.libere, "Deja libere");
        require(!voteJalon[idJalon][msg.sender], "Deja vote");

        voteJalon[idJalon][msg.sender] = true;
        j.approbations++;
        if (j.approbations == SEUIL) {
            j.dateApprobation = block.timestamp;
        }
        emit JalonApprouve(idJalon, msg.sender, j.approbations);
    }

    /// @notice Libère un jalon : appelable par TOUT LE MONDE, une fois SEUIL approbations
    ///         obtenues et le délai de contestation écoulé. Le montant exact du jalon est
    ///         versé directement au fournisseur du jalon (jamais à l'association).
    function libererJalon(uint256 idJalon) external nonReentrant {
        // --- Checks
        require(etat == Etat.Active, "Campagne non active");
        require(block.timestamp <= dateMax, "Delai maximal depasse");
        require(idJalon < jalons.length, "Jalon inconnu");
        Jalon storage j = jalons[idJalon];
        require(!j.libere, "Deja libere");
        require(j.approbations >= SEUIL, "Approbations insuffisantes");
        require(
            block.timestamp >= j.dateApprobation + delaiContestation,
            "Delai de contestation en cours"
        );

        // --- Effects (état mis à jour AVANT l'envoi)
        j.libere = true;
        jalonsLiberes++;
        if (jalonsLiberes == jalons.length) {
            etat = Etat.Terminee;
        }
        // [Modif. 1] événement émis avant l'interaction externe (CEI strict)
        emit FondsLiberes(idJalon, j.fournisseur, j.montant);

        // --- Interaction
        (bool ok, ) = j.fournisseur.call{value: j.montant}("");
        require(ok, "Versement echoue");
    }

    // ---------------------------------------------------------- Remboursement

    /// @notice Ouvre le remboursement si l'objectif n'est pas atteint à la date limite,
    ///         ou si la campagne est restée bloquée au-delà du délai maximal.
    ///         Appelable par tout le monde.
    function ouvrirRemboursement() external {
        if (etat == Etat.Collecte && block.timestamp > dateLimite) {
            // objectif non atteint (sinon l'état serait déjà Active)
        } else if (etat == Etat.Active && block.timestamp > dateMax) {
            // campagne bloquée trop longtemps
        } else {
            revert("Conditions non remplies");
        }
        etat = Etat.Echouee;
        poolRemboursement = address(this).balance;
        emit CampagneEchouee(poolRemboursement);
    }

    /// @notice Remboursement par retrait (pull payment) : chaque donateur réclame sa part
    ///         du pool, au prorata de son don. Arrondi par défaut (quelques wei de
    ///         poussière peuvent rester dans le contrat).
    function reclamerRemboursement() external nonReentrant {
        require(etat == Etat.Echouee, "Pas de remboursement");
        uint256 d = dons[msg.sender];
        require(d > 0, "Rien a rembourser");

        dons[msg.sender] = 0; // avant l'envoi
        uint256 part = (d * poolRemboursement) / totalDons;

        (bool ok, ) = msg.sender.call{value: part}("");
        require(ok, "Remboursement echoue");
        emit Rembourse(msg.sender, part);
    }

    // ------------------------------------------------------------------ Vues

    function nbJalons() external view returns (uint256) {
        return jalons.length;
    }

    /// @notice [Modif. 2] Le validateur `v` a-t-il déjà voté pour le fournisseur `f` ?
    function aVoteFournisseur(address f, address v) external view returns (bool) {
        return voteFournisseur[f][v];
    }

    /// @notice [Modif. 2] Le validateur `v` a-t-il déjà approuvé le jalon `idJalon` ?
    function aVoteJalon(uint256 idJalon, address v) external view returns (bool) {
        return voteJalon[idJalon][v];
    }

    /// @notice [Modif. 2] Somme des montants des jalons non encore libérés.
    function montantNonLibere() public view returns (uint256 total) {
        for (uint256 i = 0; i < jalons.length; i++) {
            if (!jalons[i].libere) {
                total += jalons[i].montant;
            }
        }
    }

    /// @notice [Modif. 2] Invariant de solvabilité.
    ///         - Active / Terminee : solde >= somme des jalons non libérés ;
    ///         - Collecte          : solde >= total des dons (objectif pas encore atteint) ;
    ///         - Echouee           : chaque part est calculée sur un pool figé et arrondie
    ///                               par défaut, la somme des parts ne dépasse jamais le pool.
    function estSolvable() external view returns (bool) {
        if (etat == Etat.Active || etat == Etat.Terminee) {
            return address(this).balance >= montantNonLibere();
        }
        if (etat == Etat.Collecte) {
            return address(this).balance >= totalDons;
        }
        return true;
    }
}
