"use client";

import ConnectWallet from "@/components/ConnectWallet";
import LendingInterface from "@/components/LendingInterface";

export default function Page() {
  return (
    <main style={{ padding: 20 }}>
      <ConnectWallet />
      <h1 className="text-3xl font-bold mb-4">🏠 Home</h1>
      <LendingInterface />
    </main>
  );
}
