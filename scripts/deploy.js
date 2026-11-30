/**
 * Déploiement de la campagne de démonstration.
 *   npx hardhat run scripts/deploy.js --network localhost
 *
 * Configuration de démo : collecte 10 min, contestation 30 s, délai max 1 h,
 * 3 jalons (1 + 1.5 + 0.5 = 3 ETH).
 * Le script met à jour automatiquement CONTRACT_ADDRESS et DEPLOY_BLOCK dans dapp/app.js.
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

const { ethers } = hre;

const CONFIG_DEMO = {
  montantsEth: ["1", "1.5", "0.5"],
  dureeCollecte: 10 * 60, // 10 min
  dureeMax: 60 * 60, // 1 h
  delaiContestation: 30, // 30 s
};

async function main() {
  const comptes = await ethers.getSigners();
  const [association, v1, v2, v3, donA, donB, f1, f2, attaquant] = comptes;

  const Factory = await ethers.getContractFactory("CampagneCharite", association);
  const montants = CONFIG_DEMO.montantsEth.map((m) => ethers.utils.parseEther(m));
  const c = await Factory.deploy(
    [v1.address, v2.address, v3.address],
    montants,
    CONFIG_DEMO.dureeCollecte,
    CONFIG_DEMO.dureeMax,
    CONFIG_DEMO.delaiContestation
  );
  const recu = await c.deployTransaction.wait();

  console.log("\n=== CampagneCharite déployé ===");
  console.log("Réseau        :", hre.network.name, `(chainId ${(await ethers.provider.getNetwork()).chainId})`);
  console.log("Adresse       :", c.address);
  console.log("Bloc          :", recu.blockNumber);
  console.log("Objectif      :", ethers.utils.formatEther(await c.objectif()), "ETH");
  console.log("Jalons        :", CONFIG_DEMO.montantsEth.join(" + "), "ETH");
  console.log("Délais        : collecte 10 min | contestation 30 s | max 1 h");

  console.log("\n=== Comptes MetaMask à importer (clés privées affichées par `npx hardhat node`) ===");
  const roles = [
    ["#0 Association (déployeur)", association],
    ["#1 Validateur 1", v1],
    ["#2 Validateur 2", v2],
    ["#3 Validateur 3", v3],
    ["#4 Donateur A", donA],
    ["#5 Donateur B", donB],
    ["#6 Fournisseur 1", f1],
    ["#7 Fournisseur 2", f2],
    ["#8 Attaquant / visiteur", attaquant],
  ];
  for (const [r, s] of roles) console.log(`${r.padEnd(28)} ${s.address}`);

  // Mise à jour de la configuration de la DApp
  if (hre.network.name !== "hardhat") {
    const appJs = path.join(__dirname, "..", "dapp", "app.js");
    let src = fs.readFileSync(appJs, "utf8");
    src = src
      .replace(/CONTRACT_ADDRESS:\s*"[^"]*"/, `CONTRACT_ADDRESS: "${c.address}"`)
      .replace(/DEPLOY_BLOCK:\s*\d+/, `DEPLOY_BLOCK: ${recu.blockNumber}`);
    fs.writeFileSync(appJs, src);
    console.log("\ndapp/app.js mis à jour (CONTRACT_ADDRESS, DEPLOY_BLOCK).");
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
