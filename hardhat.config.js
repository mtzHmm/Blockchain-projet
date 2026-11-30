require("@nomiclabs/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.20",
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    // `npx hardhat node` : 20 comptes de test à 10 000 ETH, chainId 31337
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
  },
};
