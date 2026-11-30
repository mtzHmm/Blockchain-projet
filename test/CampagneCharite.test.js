/* eslint-disable no-unused-expressions */
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const E = (v) => ethers.utils.parseEther(String(v));
const Etat = { Collecte: 0, Active: 1, Terminee: 2, Echouee: 3 };

// Configuration identique à la démo : collecte 10 min, contestation 30 s, délai max 1 h
const DUREE_COLLECTE = 600;
const DUREE_MAX = 3600;
const DELAI_CONTESTATION = 30;
const MONTANTS = [E(1), E("1.5"), E("0.5")]; // objectif = 3 ETH

const H1 = ethers.utils.sha256(ethers.utils.toUtf8Bytes("facture-1"));
const H2 = ethers.utils.sha256(ethers.utils.toUtf8Bytes("facture-2"));
const H3 = ethers.utils.sha256(ethers.utils.toUtf8Bytes("facture-3"));

/** Vérifie l'invariant de solvabilité indépendamment de la vue du contrat. */
async function verifierSolvabilite(c) {
  const solde = await ethers.provider.getBalance(c.address);
  const n = (await c.nbJalons()).toNumber();
  let nonLibere = ethers.BigNumber.from(0);
  for (let i = 0; i < n; i++) {
    const j = await c.jalons(i);
    if (!j.libere) nonLibere = nonLibere.add(j.montant);
  }
  expect(await c.montantNonLibere()).to.equal(nonLibere);
  const etat = await c.etat();
  if (etat === Etat.Active || etat === Etat.Terminee) {
    expect(solde.gte(nonLibere), "solde >= jalons non libérés").to.be.true;
  }
  expect(await c.estSolvable()).to.be.true;
}

async function deployerFixture() {
  const [association, v1, v2, v3, donA, donB, f1, f2, attaquant] = await ethers.getSigners();
  const Factory = await ethers.getContractFactory("CampagneCharite", association);
  const c = await Factory.deploy(
    [v1.address, v2.address, v3.address],
    MONTANTS,
    DUREE_COLLECTE,
    DUREE_MAX,
    DELAI_CONTESTATION
  );
  await c.deployed();
  return { c, association, v1, v2, v3, donA, donB, f1, f2, attaquant, Factory };
}

/** Campagne Active, f1 et f2 approuvés. */
async function campagneActiveFixture() {
  const ctx = await deployerFixture();
  const { c, association, v1, v2, donA, donB, f1, f2 } = ctx;
  await c.connect(donA).don({ value: E(2) });
  await c.connect(donB).don({ value: E(1) });
  await c.connect(association).proposerFournisseur(f1.address, "Boulangerie Test");
  await c.connect(association).proposerFournisseur(f2.address, "Pharmacie Test");
  for (const f of [f1, f2]) {
    await c.connect(v1).approuverFournisseur(f.address);
    await c.connect(v2).approuverFournisseur(f.address);
  }
  return ctx;
}

/** Campagne Active, facture du jalon 0 déposée et approuvée par 2 validateurs. */
async function jalonApprouveFixture() {
  const ctx = await campagneActiveFixture();
  const { c, association, v1, v2, f1 } = ctx;
  await c.connect(association).deposerFacture(0, f1.address, H1);
  await c.connect(v1).approuverJalon(0);
  await c.connect(v2).approuverJalon(0);
  return ctx;
}

describe("CampagneCharite", function () {
  // ===================================================================== Déploiement
  describe("Déploiement", function () {
    it("initialise correctement la campagne", async function () {
      const { c, association, v1, v2, v3 } = await loadFixture(deployerFixture);
      expect(await c.association()).to.equal(association.address);
      expect(await c.objectif()).to.equal(E(3));
      expect(await c.nbJalons()).to.equal(3);
      expect(await c.etat()).to.equal(Etat.Collecte);
      expect(await c.delaiContestation()).to.equal(DELAI_CONTESTATION);
      expect(await c.SEUIL()).to.equal(2);
      for (const [i, v] of [v1, v2, v3].entries()) {
        expect(await c.validateurs(i)).to.equal(v.address);
        expect(await c.estValidateur(v.address)).to.be.true;
      }
      expect(await c.estValidateur(association.address)).to.be.false;
      const now = await time.latest();
      expect(await c.dateLimite()).to.equal(now + DUREE_COLLECTE);
      expect(await c.dateMax()).to.equal(now + DUREE_MAX);
    });

    it("objectif = somme des jalons", async function () {
      const { c } = await loadFixture(deployerFixture);
      let s = ethers.BigNumber.from(0);
      for (let i = 0; i < 3; i++) s = s.add((await c.jalons(i)).montant);
      expect(s).to.equal(await c.objectif());
    });

    it("rejette les paramètres invalides", async function () {
      const { Factory, association, v1, v2, v3 } = await loadFixture(deployerFixture);
      const V = [v1.address, v2.address, v3.address];
      const Z = ethers.constants.AddressZero;
      await expect(Factory.deploy(V, [], 600, 3600, 30)).to.be.revertedWith("Aucun jalon");
      await expect(Factory.deploy(V, [E(1)], 600, 600, 30)).to.be.revertedWith("dureeMax trop courte");
      await expect(Factory.deploy([Z, v2.address, v3.address], [E(1)], 600, 3600, 30)).to.be.revertedWith(
        "Validateur nul"
      );
      await expect(
        Factory.deploy([association.address, v2.address, v3.address], [E(1)], 600, 3600, 30)
      ).to.be.revertedWith("Association != validateur");
      await expect(Factory.deploy([v1.address, v1.address, v3.address], [E(1)], 600, 3600, 30)).to.be.revertedWith(
        "Validateur en double"
      );
      await expect(Factory.deploy(V, [E(1), 0], 600, 3600, 30)).to.be.revertedWith("Montant nul");
    });

    it("n'expose aucune fonction de retrait pour l'association", async function () {
      const { c } = await loadFixture(deployerFixture);
      const fonctions = Object.values(c.interface.functions).map((f) => f.name);
      const payantes = fonctions.filter((n) => /retir|withdraw|transfer|sweep|drain/i.test(n));
      expect(payantes).to.deep.equal([]);
      // seules fonctions qui envoient de l'ETH : libererJalon (fournisseur) et reclamerRemboursement (donateur)
    });
  });

  // ============================================================================ Dons
  describe("Dons", function () {
    it("accepte un don et émet DonRecu", async function () {
      const { c, donA } = await loadFixture(deployerFixture);
      await expect(c.connect(donA).don({ value: E(1) }))
        .to.emit(c, "DonRecu")
        .withArgs(donA.address, E(1), E(1));
      expect(await c.dons(donA.address)).to.equal(E(1));
      expect(await c.totalDons()).to.equal(E(1));
      await verifierSolvabilite(c);
    });

    it("rejette un don nul", async function () {
      const { c, donA } = await loadFixture(deployerFixture);
      await expect(c.connect(donA).don({ value: 0 })).to.be.revertedWith("Don nul");
    });

    it("rejette un don qui dépasse l'objectif (plafond)", async function () {
      const { c, donA, donB } = await loadFixture(deployerFixture);
      await expect(c.connect(donA).don({ value: E("3.000000000000000001") })).to.be.revertedWith(
        "Depasse l'objectif"
      );
      await c.connect(donA).don({ value: E("2.5") });
      await expect(c.connect(donB).don({ value: E(1) })).to.be.revertedWith("Depasse l'objectif");
    });

    it("passe à Active quand l'objectif est atteint exactement", async function () {
      const { c, donA, donB } = await loadFixture(deployerFixture);
      await c.connect(donA).don({ value: E(2) });
      await expect(c.connect(donB).don({ value: E(1) }))
        .to.emit(c, "CampagneActive")
        .withArgs(E(3));
      expect(await c.etat()).to.equal(Etat.Active);
      await verifierSolvabilite(c);
    });

    it("rejette un don une fois la campagne Active", async function () {
      const { c, donA } = await loadFixture(campagneActiveFixture);
      await expect(c.connect(donA).don({ value: 1 })).to.be.revertedWith("Campagne non ouverte aux dons");
    });

    it("rejette un don après la date limite", async function () {
      const { c, donA } = await loadFixture(deployerFixture);
      await time.increaseTo((await c.dateLimite()).toNumber() + 1);
      await expect(c.connect(donA).don({ value: E(1) })).to.be.revertedWith("Collecte terminee");
    });

    it("rejette un envoi d'ETH direct (pas de receive)", async function () {
      const { c, donA } = await loadFixture(deployerFixture);
      await expect(donA.sendTransaction({ to: c.address, value: E(1) })).to.be.reverted;
    });
  });

  // ==================================================================== Fournisseurs
  describe("Fournisseurs", function () {
    it("l'association propose un fournisseur (événement)", async function () {
      const { c, association, f1 } = await loadFixture(deployerFixture);
      await expect(c.connect(association).proposerFournisseur(f1.address, "Boulangerie Test"))
        .to.emit(c, "FournisseurPropose")
        .withArgs(f1.address, "Boulangerie Test");
      const f = await c.fournisseurs(f1.address);
      expect(f.nom).to.equal("Boulangerie Test");
      expect(f.propose).to.be.true;
      expect(f.approuve).to.be.false;
    });

    it("RBAC : seule l'association peut proposer", async function () {
      const { c, attaquant, v1, f1 } = await loadFixture(deployerFixture);
      await expect(c.connect(attaquant).proposerFournisseur(f1.address, "X")).to.be.revertedWith(
        "Association uniquement"
      );
      await expect(c.connect(v1).proposerFournisseur(f1.address, "X")).to.be.revertedWith(
        "Association uniquement"
      );
    });

    it("règles : adresse nulle, adresse de l'association, validateur, doublon", async function () {
      const { c, association, v1, f1 } = await loadFixture(deployerFixture);
      const a = c.connect(association);
      await expect(a.proposerFournisseur(ethers.constants.AddressZero, "X")).to.be.revertedWith("Adresse nulle");
      await expect(a.proposerFournisseur(association.address, "Moi")).to.be.revertedWith(
        "Adresse de l'association interdite"
      );
      await expect(a.proposerFournisseur(v1.address, "X")).to.be.revertedWith("Validateur interdit");
      await a.proposerFournisseur(f1.address, "F1");
      await expect(a.proposerFournisseur(f1.address, "F1 bis")).to.be.revertedWith("Deja propose");
    });

    it("approbation par 2 validateurs sur 3", async function () {
      const { c, association, v1, v2, v3, f1 } = await loadFixture(deployerFixture);
      await c.connect(association).proposerFournisseur(f1.address, "F1");
      await expect(c.connect(v1).approuverFournisseur(f1.address)).to.not.emit(c, "FournisseurApprouve");
      expect(await c.aVoteFournisseur(f1.address, v1.address)).to.be.true;
      expect((await c.fournisseurs(f1.address)).approuve).to.be.false;
      await expect(c.connect(v2).approuverFournisseur(f1.address))
        .to.emit(c, "FournisseurApprouve")
        .withArgs(f1.address);
      const f = await c.fournisseurs(f1.address);
      expect(f.approuve).to.be.true;
      expect(f.approbations).to.equal(2);
      await expect(c.connect(v3).approuverFournisseur(f1.address)).to.be.revertedWith("Deja approuve");
    });

    it("RBAC : un non-validateur (ou l'association) ne peut pas approuver", async function () {
      const { c, association, attaquant, f1 } = await loadFixture(deployerFixture);
      await c.connect(association).proposerFournisseur(f1.address, "F1");
      await expect(c.connect(attaquant).approuverFournisseur(f1.address)).to.be.revertedWith(
        "Validateur uniquement"
      );
      await expect(c.connect(association).approuverFournisseur(f1.address)).to.be.revertedWith(
        "Validateur uniquement"
      );
    });

    it("rejette un double vote et un fournisseur inconnu", async function () {
      const { c, association, v1, f1, f2 } = await loadFixture(deployerFixture);
      await c.connect(association).proposerFournisseur(f1.address, "F1");
      await c.connect(v1).approuverFournisseur(f1.address);
      await expect(c.connect(v1).approuverFournisseur(f1.address)).to.be.revertedWith("Deja vote");
      await expect(c.connect(v1).approuverFournisseur(f2.address)).to.be.revertedWith("Fournisseur inconnu");
    });

    it("rejette une proposition quand la campagne est close", async function () {
      const { c, association, f1 } = await loadFixture(deployerFixture);
      await time.increaseTo((await c.dateLimite()).toNumber() + 1);
      await c.ouvrirRemboursement();
      await expect(c.connect(association).proposerFournisseur(f1.address, "F1")).to.be.revertedWith(
        "Campagne close"
      );
    });
  });

  // ======================================================================== Factures
  describe("Dépôt de facture", function () {
    it("l'association dépose le hash d'une facture (événement)", async function () {
      const { c, association, f1 } = await loadFixture(campagneActiveFixture);
      await expect(c.connect(association).deposerFacture(0, f1.address, H1))
        .to.emit(c, "FactureDeposee")
        .withArgs(0, f1.address, H1);
      const j = await c.jalons(0);
      expect(j.fournisseur).to.equal(f1.address);
      expect(j.hashFacture).to.equal(H1);
      expect(await c.hashUtilise(H1)).to.be.true;
    });

    it("RBAC : seule l'association dépose une facture", async function () {
      const { c, v1, attaquant, f1 } = await loadFixture(campagneActiveFixture);
      await expect(c.connect(v1).deposerFacture(0, f1.address, H1)).to.be.revertedWith("Association uniquement");
      await expect(c.connect(attaquant).deposerFacture(0, f1.address, H1)).to.be.revertedWith(
        "Association uniquement"
      );
    });

    it("rejette un dépôt hors état Active", async function () {
      const { c, association, v1, v2, f1 } = await loadFixture(deployerFixture);
      await c.connect(association).proposerFournisseur(f1.address, "F1");
      await c.connect(v1).approuverFournisseur(f1.address);
      await c.connect(v2).approuverFournisseur(f1.address);
      await expect(c.connect(association).deposerFacture(0, f1.address, H1)).to.be.revertedWith(
        "Campagne non active"
      );
    });

    it("rejette jalon inconnu, hash nul, fournisseur non approuvé", async function () {
      const { c, association, f1, attaquant } = await loadFixture(campagneActiveFixture);
      const a = c.connect(association);
      await expect(a.deposerFacture(99, f1.address, H1)).to.be.revertedWith("Jalon inconnu");
      await expect(a.deposerFacture(0, f1.address, ethers.constants.HashZero)).to.be.revertedWith("Hash nul");
      await expect(a.deposerFacture(0, attaquant.address, H1)).to.be.revertedWith("Fournisseur non approuve");
    });

    it("rejette un fournisseur proposé mais approuvé par un seul validateur", async function () {
      const { c, association, v1, attaquant } = await loadFixture(campagneActiveFixture);
      await c.connect(association).proposerFournisseur(attaquant.address, "Fournisseur douteux");
      await c.connect(v1).approuverFournisseur(attaquant.address);
      await expect(c.connect(association).deposerFacture(0, attaquant.address, H1)).to.be.revertedWith(
        "Fournisseur non approuve"
      );
    });

    it("un hash de facture ne peut être utilisé qu'une seule fois", async function () {
      const { c, association, f1, f2 } = await loadFixture(campagneActiveFixture);
      await c.connect(association).deposerFacture(0, f1.address, H1);
      await expect(c.connect(association).deposerFacture(1, f2.address, H1)).to.be.revertedWith(
        "Hash deja utilise"
      );
    });

    it("une seule facture par jalon", async function () {
      const { c, association, f1 } = await loadFixture(campagneActiveFixture);
      await c.connect(association).deposerFacture(0, f1.address, H1);
      await expect(c.connect(association).deposerFacture(0, f1.address, H2)).to.be.revertedWith(
        "Facture deja deposee"
      );
    });
  });

  // ============================================================ Approbation de jalon
  describe("Approbation de jalon", function () {
    it("compte les approbations et fixe la date à la 2e", async function () {
      const { c, association, v1, v2, v3, f1 } = await loadFixture(campagneActiveFixture);
      await c.connect(association).deposerFacture(0, f1.address, H1);
      await expect(c.connect(v1).approuverJalon(0)).to.emit(c, "JalonApprouve").withArgs(0, v1.address, 1);
      expect((await c.jalons(0)).dateApprobation).to.equal(0);
      await expect(c.connect(v2).approuverJalon(0)).to.emit(c, "JalonApprouve").withArgs(0, v2.address, 2);
      const t2 = await time.latest();
      expect((await c.jalons(0)).dateApprobation).to.equal(t2);
      await time.increase(10);
      await c.connect(v3).approuverJalon(0); // 3e vote : la date ne bouge pas
      expect((await c.jalons(0)).dateApprobation).to.equal(t2);
      expect(await c.aVoteJalon(0, v3.address)).to.be.true;
    });

    it("RBAC : l'association ne peut pas approuver un jalon", async function () {
      const { c, association, attaquant, f1 } = await loadFixture(campagneActiveFixture);
      await c.connect(association).deposerFacture(0, f1.address, H1);
      await expect(c.connect(association).approuverJalon(0)).to.be.revertedWith("Validateur uniquement");
      await expect(c.connect(attaquant).approuverJalon(0)).to.be.revertedWith("Validateur uniquement");
    });

    it("le fournisseur lui-même ne peut pas approuver son jalon", async function () {
      const { c, association, f1 } = await loadFixture(campagneActiveFixture);
      await c.connect(association).deposerFacture(0, f1.address, H1);
      await expect(c.connect(f1).approuverJalon(0)).to.be.revertedWith("Validateur uniquement");
    });

    it("rejette : pas de facture, double vote, jalon inconnu", async function () {
      const { c, association, v1, f1 } = await loadFixture(campagneActiveFixture);
      await expect(c.connect(v1).approuverJalon(0)).to.be.revertedWith("Pas de facture");
      await expect(c.connect(v1).approuverJalon(42)).to.be.revertedWith("Jalon inconnu");
      await c.connect(association).deposerFacture(0, f1.address, H1);
      await c.connect(v1).approuverJalon(0);
      await expect(c.connect(v1).approuverJalon(0)).to.be.revertedWith("Deja vote");
    });

    it("rejette une approbation hors état Active", async function () {
      const { c, v1 } = await loadFixture(deployerFixture);
      await expect(c.connect(v1).approuverJalon(0)).to.be.revertedWith("Campagne non active");
    });

    it("rejette une approbation d'un jalon déjà libéré", async function () {
      const { c, v3 } = await loadFixture(jalonApprouveFixture);
      await time.increase(DELAI_CONTESTATION);
      await c.libererJalon(0);
      await expect(c.connect(v3).approuverJalon(0)).to.be.revertedWith("Deja libere");
    });
  });

  // ========================================================== Libération des fonds
  describe("Libération de jalon", function () {
    it("rejette avec une seule approbation", async function () {
      const { c, association, v1, f1 } = await loadFixture(campagneActiveFixture);
      await c.connect(association).deposerFacture(0, f1.address, H1);
      await c.connect(v1).approuverJalon(0);
      await time.increase(DELAI_CONTESTATION + 1);
      await expect(c.libererJalon(0)).to.be.revertedWith("Approbations insuffisantes");
    });

    it("rejette pendant le délai de contestation", async function () {
      const { c, donA } = await loadFixture(jalonApprouveFixture);
      await expect(c.connect(donA).libererJalon(0)).to.be.revertedWith("Delai de contestation en cours");
      await time.increase(DELAI_CONTESTATION - 5);
      await expect(c.connect(donA).libererJalon(0)).to.be.revertedWith("Delai de contestation en cours");
    });

    it("verse exactement le montant du jalon au fournisseur (appelable par tous)", async function () {
      const { c, f1, association, attaquant } = await loadFixture(jalonApprouveFixture);
      await time.increase(DELAI_CONTESTATION);
      // n'importe qui peut déclencher, ici un compte sans rôle
      await expect(() => c.connect(attaquant).libererJalon(0)).to.changeEtherBalances(
        [c, f1, association],
        [E(-1), E(1), 0]
      );
      expect((await c.jalons(0)).libere).to.be.true;
      expect(await c.jalonsLiberes()).to.equal(1);
      await verifierSolvabilite(c);
    });

    it("émet FondsLiberes", async function () {
      const { c, f1 } = await loadFixture(jalonApprouveFixture);
      await time.increase(DELAI_CONTESTATION);
      await expect(c.libererJalon(0)).to.emit(c, "FondsLiberes").withArgs(0, f1.address, E(1));
    });

    it("rejette une double libération et un jalon inconnu", async function () {
      const { c } = await loadFixture(jalonApprouveFixture);
      await time.increase(DELAI_CONTESTATION);
      await c.libererJalon(0);
      await expect(c.libererJalon(0)).to.be.revertedWith("Deja libere");
      await expect(c.libererJalon(7)).to.be.revertedWith("Jalon inconnu");
    });

    it("rejette une libération sans facture (approbations nulles)", async function () {
      const { c } = await loadFixture(campagneActiveFixture);
      await expect(c.libererJalon(1)).to.be.revertedWith("Approbations insuffisantes");
    });

    it("rejette une libération après le délai maximal", async function () {
      const { c } = await loadFixture(jalonApprouveFixture);
      await time.increaseTo((await c.dateMax()).toNumber() + 1);
      await expect(c.libererJalon(0)).to.be.revertedWith("Delai maximal depasse");
    });

    it("rejette une libération hors état Active", async function () {
      const { c } = await loadFixture(deployerFixture);
      await expect(c.libererJalon(0)).to.be.revertedWith("Campagne non active");
    });

    it("scénario complet : tous les jalons libérés -> Terminee, contrat vidé vers les fournisseurs", async function () {
      const { c, association, v1, v2, v3, f1, f2 } = await loadFixture(campagneActiveFixture);
      const avantF1 = await ethers.provider.getBalance(f1.address);
      const avantF2 = await ethers.provider.getBalance(f2.address);
      const plan = [
        [0, f1, H1, [v1, v2]],
        [1, f2, H2, [v2, v3]],
        [2, f1, H3, [v1, v3]],
      ];
      for (const [id, f, h, vals] of plan) {
        await c.connect(association).deposerFacture(id, f.address, h);
        await verifierSolvabilite(c);
        for (const v of vals) await c.connect(v).approuverJalon(id);
        await verifierSolvabilite(c);
        await time.increase(DELAI_CONTESTATION);
        await c.libererJalon(id);
        await verifierSolvabilite(c);
      }
      expect(await c.etat()).to.equal(Etat.Terminee);
      expect(await ethers.provider.getBalance(c.address)).to.equal(0);
      expect((await ethers.provider.getBalance(f1.address)).sub(avantF1)).to.equal(E("1.5"));
      expect((await ethers.provider.getBalance(f2.address)).sub(avantF2)).to.equal(E("1.5"));
      // une campagne terminée ne peut pas basculer en remboursement
      await time.increaseTo((await c.dateMax()).toNumber() + 1);
      await expect(c.ouvrirRemboursement()).to.be.revertedWith("Conditions non remplies");
    });
  });

  // ===================================================================== Réentrance
  describe("Sécurité : réentrance et fournisseur défaillant", function () {
    async function avecFournisseurContrat(mode) {
      const ctx = await campagneActiveFixture();
      const { c, association, v1, v2 } = ctx;
      const M = await ethers.getContractFactory("FournisseurMalveillant");
      const m = await M.deploy(c.address, mode);
      await m.deployed();
      await c.connect(association).proposerFournisseur(m.address, "Fournisseur contrat");
      await c.connect(v1).approuverFournisseur(m.address);
      await c.connect(v2).approuverFournisseur(m.address);
      await c.connect(association).deposerFacture(0, m.address, H1);
      await c.connect(v1).approuverJalon(0);
      await c.connect(v2).approuverJalon(0);
      await time.increase(DELAI_CONTESTATION);
      return { ...ctx, m };
    }

    it("l'appel réentrant est rejeté ('Reentrance') et le versement n'a lieu qu'une fois", async function () {
      const { c, m } = await avecFournisseurContrat(0);
      await m.setCible(0);
      await expect(() => c.libererJalon(0)).to.changeEtherBalances([c, m], [E(-1), E(1)]);
      expect(await m.raison()).to.equal("Reentrance");
      await verifierSolvabilite(c);
    });

    it("si la réentrance fait échouer le versement, tout est annulé", async function () {
      const { c, m } = await avecFournisseurContrat(1);
      await expect(c.libererJalon(0)).to.be.revertedWith("Versement echoue");
      expect((await c.jalons(0)).libere).to.be.false;
      expect(await c.jalonsLiberes()).to.equal(0);
      await verifierSolvabilite(c);
    });

    it("un fournisseur qui refuse l'ETH ne débloque rien (état restauré)", async function () {
      const { c } = await avecFournisseurContrat(2);
      await expect(c.libererJalon(0)).to.be.revertedWith("Versement echoue");
      expect((await c.jalons(0)).libere).to.be.false;
    });

    it("un donateur ne peut pas réclamer deux fois par réentrance", async function () {
      const { c, donA } = await loadFixture(deployerFixture);
      const D = await ethers.getContractFactory("DonateurMalveillant");
      const d = await D.deploy(c.address);
      await d.deployed();
      await d.donner({ value: E(1) });
      await c.connect(donA).don({ value: E(1) });
      await time.increaseTo((await c.dateLimite()).toNumber() + 1);
      await c.ouvrirRemboursement();
      await expect(() => d.reclamer()).to.changeEtherBalances([c, d], [E(-1), E(1)]);
      expect(await d.raison()).to.equal("Reentrance");
      expect(await c.dons(d.address)).to.equal(0);
    });
  });

  // ================================================================== Remboursement
  describe("Remboursement", function () {
    it("rejette l'ouverture si les conditions ne sont pas remplies", async function () {
      const { c, donA } = await loadFixture(deployerFixture);
      await c.connect(donA).don({ value: E(1) });
      await expect(c.ouvrirRemboursement()).to.be.revertedWith("Conditions non remplies");
      await expect(c.connect(donA).reclamerRemboursement()).to.be.revertedWith("Pas de remboursement");
    });

    it("campagne Active : pas de remboursement avant le délai maximal", async function () {
      const { c } = await loadFixture(campagneActiveFixture);
      await time.increaseTo((await c.dateLimite()).toNumber() + 1);
      await expect(c.ouvrirRemboursement()).to.be.revertedWith("Conditions non remplies");
    });

    it("objectif non atteint à la date limite : chaque donateur récupère son don", async function () {
      const { c, donA, donB, attaquant } = await loadFixture(deployerFixture);
      await c.connect(donA).don({ value: E(1) });
      await c.connect(donB).don({ value: E("0.5") });
      await time.increaseTo((await c.dateLimite()).toNumber() + 1);
      await expect(c.connect(attaquant).ouvrirRemboursement())
        .to.emit(c, "CampagneEchouee")
        .withArgs(E("1.5"));
      expect(await c.etat()).to.equal(Etat.Echouee);
      expect(await c.poolRemboursement()).to.equal(E("1.5"));

      await expect(() => c.connect(donA).reclamerRemboursement()).to.changeEtherBalances(
        [c, donA],
        [E(-1), E(1)]
      );
      await expect(c.connect(donB).reclamerRemboursement())
        .to.emit(c, "Rembourse")
        .withArgs(donB.address, E("0.5"));
      expect(await ethers.provider.getBalance(c.address)).to.equal(0);
      expect(await c.estSolvable()).to.be.true;
    });

    it("rejette une double réclamation et un non-donateur", async function () {
      const { c, donA, attaquant } = await loadFixture(deployerFixture);
      await c.connect(donA).don({ value: E(1) });
      await time.increaseTo((await c.dateLimite()).toNumber() + 1);
      await c.ouvrirRemboursement();
      await c.connect(donA).reclamerRemboursement();
      await expect(c.connect(donA).reclamerRemboursement()).to.be.revertedWith("Rien a rembourser");
      await expect(c.connect(attaquant).reclamerRemboursement()).to.be.revertedWith("Rien a rembourser");
    });

    it("campagne bloquée après le délai maximal : remboursement au prorata du solde restant", async function () {
      const { c, donA, donB } = await loadFixture(jalonApprouveFixture);
      await time.increase(DELAI_CONTESTATION);
      await c.libererJalon(0); // 1 ETH versé, 2 ETH restent
      await time.increaseTo((await c.dateMax()).toNumber() + 1);
      await expect(c.libererJalon(1)).to.be.revertedWith("Delai maximal depasse");
      await expect(c.ouvrirRemboursement()).to.emit(c, "CampagneEchouee").withArgs(E(2));
      // donA a donné 2/3, donB 1/3 du total
      await expect(() => c.connect(donA).reclamerRemboursement()).to.changeEtherBalance(
        donA,
        E(2).mul(2).div(3)
      );
      await expect(() => c.connect(donB).reclamerRemboursement()).to.changeEtherBalance(donB, E(2).div(3));
      const reste = await ethers.provider.getBalance(c.address);
      expect(reste.lte(2), "poussière d'arrondi <= nb donateurs (wei)").to.be.true;
    });

    it("le remboursement d'une campagne échouée ne peut pas être ouvert deux fois", async function () {
      const { c } = await loadFixture(deployerFixture);
      await time.increaseTo((await c.dateLimite()).toNumber() + 1);
      await c.ouvrirRemboursement();
      await expect(c.ouvrirRemboursement()).to.be.revertedWith("Conditions non remplies");
    });

    it("aucune action métier n'est possible une fois Echouee", async function () {
      const { c, association, v1, f1 } = await loadFixture(jalonApprouveFixture);
      await time.increaseTo((await c.dateMax()).toNumber() + 1);
      await c.ouvrirRemboursement();
      await expect(c.connect(association).deposerFacture(1, f1.address, H2)).to.be.revertedWith(
        "Campagne non active"
      );
      await expect(c.connect(v1).approuverJalon(0)).to.be.revertedWith("Campagne non active");
      await expect(c.libererJalon(0)).to.be.revertedWith("Campagne non active");
    });
  });
});
