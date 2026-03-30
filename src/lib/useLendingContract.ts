import { useAccount, useWriteContract } from "wagmi";
import { LENDING_CONTRACT_ADDRESS, LENDING_CONTRACT_ABI } from "./contract-config";

export function useDeposit() {
  const { address } = useAccount();

  const {
    writeContract,
    isPending,
    isSuccess,
    error,
  } = useWriteContract();

  function deposit() {
    writeContract({
      address: LENDING_CONTRACT_ADDRESS,
      abi: LENDING_CONTRACT_ABI,
      functionName: "deposit",
    });
  }

  return { deposit, isPending, isSuccess, error };
}
