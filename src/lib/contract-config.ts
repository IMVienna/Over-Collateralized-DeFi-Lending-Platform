// src/lib/contract-config.ts

import LENDING_ABI from "../abis/Lending_ABI.json";
import TOKEN_ABI from "../abis/TestToken_ABI.json";


export const LENDING_CONTRACT_ADDRESS =
  "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";

export const TOKEN_CONTRACT_ADDRESS =
  "0x5FbDB2315678afecb367f032d93F642f64180aa3";

// ABI
export const LENDING_CONTRACT_ABI = LENDING_ABI.abi;
export const TOKEN_CONTRACT_ABI = TOKEN_ABI.abi;
