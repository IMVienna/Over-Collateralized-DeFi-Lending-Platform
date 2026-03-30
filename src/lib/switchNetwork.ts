"use client";

export async function ensureCorrectNetwork() {
  const hardhatChainId = "0x7a69"; // 31337 in hex

  if (!window.ethereum) {
    alert("MetaMask is not installed.");
    return false;
  }

  const currentChainId = await window.ethereum.request({
    method: "eth_chainId",
  });

  // 已在 Hardhat 网络
  if (currentChainId === hardhatChainId) {
    return true;
  }

  try {
    // 尝试切换到 Hardhat
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: hardhatChainId }],
    });
    return true;
  } catch (switchError: any) {
    // MetaMask 找不到 Hardhat 链，则尝试添加
    if (switchError.code === 4902) {
      try {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: hardhatChainId,
              chainName: "Hardhat Local",
              rpcUrls: ["http://127.0.0.1:8545"],
              nativeCurrency: {
                name: "ETH",
                symbol: "ETH",
                decimals: 18,
              },
            },
          ],
        });
        return true;
      } catch (addError) {
        console.error("Failed to add Hardhat network:", addError);
        alert("无法添加 Hardhat 链，请检查 MetaMask 设置");
        return false;
      }
    }

    console.error("Failed to switch network:", switchError);
    alert("切换网络失败，请检查 MetaMask 设置");
    return false;
  }
}
