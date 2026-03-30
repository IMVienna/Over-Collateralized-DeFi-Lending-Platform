"use client";

import Link from "next/link";
import { useAccount, useContractRead } from "wagmi";
import LENDING_ABI from "@/abis/Lending_ABI.json";
import { LENDING_CONTRACT_ADDRESS } from "@/lib/contract-config";
import { useState, useEffect } from "react";

export default function NavBar() {
  const { address } = useAccount();

  // ⭐ 这里是最终正确版本 ⭐
  const { data: owner } = useContractRead({
    address: LENDING_CONTRACT_ADDRESS,
    abi: LENDING_ABI.abi,
    functionName: "owner",
  });

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) return null;

  return (
  <nav className="w-full bg-black text-white px-8 py-4 flex gap-6 text-lg font-semibold">
    <Link href="/">Home</Link>
    <Link href="/dashboard">Dashboard</Link>
    <Link href="/liquidation">Liquidation</Link>
    {address?.toLowerCase() === owner?.toLowerCase() && (
      <Link href="/admin">Admin Panel</Link>
    )}
  </nav>
);

}
