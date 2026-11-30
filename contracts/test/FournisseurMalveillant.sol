// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @dev Contrat de TEST uniquement (jamais déployé en démo).
interface ICampagne {
    function libererJalon(uint256 idJalon) external;
    function reclamerRemboursement() external;
    function don() external payable;
}

/// @title Fournisseur malveillant : tente une réentrance lors du versement
/// @notice mode 0 : réentre et ATTRAPE l'erreur (montre que l'appel réentrant est rejeté
///                  et que le versement n'a lieu qu'une fois) ;
///         mode 1 : réentre et laisse REMONTER l'erreur (le versement entier échoue) ;
///         mode 2 : refuse tout ETH (fournisseur incapable de recevoir).
contract FournisseurMalveillant {
    ICampagne public immutable campagne;
    uint8 public mode;
    uint256 public cible;
    uint256 public tentatives;
    string public raison;

    constructor(address _campagne, uint8 _mode) {
        campagne = ICampagne(_campagne);
        mode = _mode;
    }

    function setCible(uint256 _cible) external {
        cible = _cible;
    }

    receive() external payable {
        if (mode == 2) revert("Je refuse l'ETH");
        if (tentatives > 0) return;
        tentatives++;
        if (mode == 0) {
            try campagne.libererJalon(cible) {
                raison = "aucune";
            } catch Error(string memory r) {
                raison = r;
            }
        } else {
            campagne.libererJalon(cible);
        }
    }
}

/// @title Donateur malveillant : tente de réclamer deux fois son remboursement
contract DonateurMalveillant {
    ICampagne public immutable campagne;
    uint256 public tentatives;
    string public raison;

    constructor(address _campagne) {
        campagne = ICampagne(_campagne);
    }

    function donner() external payable {
        campagne.don{value: msg.value}();
    }

    function reclamer() external {
        campagne.reclamerRemboursement();
    }

    receive() external payable {
        if (tentatives > 0) return;
        tentatives++;
        try campagne.reclamerRemboursement() {
            raison = "aucune";
        } catch Error(string memory r) {
            raison = r;
        }
    }
}
