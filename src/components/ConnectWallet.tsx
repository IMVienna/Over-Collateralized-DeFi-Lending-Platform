// src/components/ConnectWallet.tsx
"use client";

import { useEffect, useState } from "react";
import { useAccount, useConnect } from "wagmi";

export default function ConnectWallet() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();

  if (!mounted) return null;

  const handleConnect = async () => {
    try {
      await connect({ connector: connectors[0] });
    } catch (err) {
      console.error("钱包连接失败:", err);
    }
  };

  return (
    <div>
      {!isConnected ? (
        <button
          onClick={handleConnect}
          className="px-4 py-2 rounded bg-blue-600 text-white"
        >
          Connect Wallet
        </button>
      ) : (
        <button className="px-4 py-2 rounded bg-green-600 text-white">
          Connected: {address?.slice(0, 6)}…{address?.slice(-4)}
        </button>
      )}
    </div>
  );
}
