"use client";
import { writeContract, waitForTransaction } from "@wagmi/core";
import { useState, useEffect } from "react";
import { useAccount, useContractReads, useContractRead } from "wagmi";
import LENDING_ABI from "@/abis/Lending_ABI.json";
import { LENDING_CONTRACT_ADDRESS } from "@/lib/contract-config";
import { formatEther } from "viem";
import { watchContractEvent } from "@wagmi/core";   
import { wagmiConfig } from "@/lib/wagmi";  

export default function LiquidationInterface() {
  /** 健康因子颜色映射函数（0-无穷） */
function getHealthColor(ratio: number) {
  if (ratio < 1) return "text-red-500";          // <100% （可清算）
  if (ratio < 1.3) return "text-orange-400";     // 100% ~ 130%（高危）
  if (ratio < 1.5) return "text-yellow-400";     // 130% ~ 150%（偏低）
  return "text-green-400";                       // >=150%（安全）
}

  /** Hydration 防闪烁 */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  /** 管理员钱包地址 */
  const { address, isConnected } = useAccount();

  /** 读取合约 owner，用于判断当前地址是否是管理员 */
  const { data: owner } = useContractRead({
    address: LENDING_CONTRACT_ADDRESS,
    abi: LENDING_ABI.abi,
    functionName: "owner",
  });
  
  /** 读取所有参与过 Lending 的用户 */
  const { data: allUsers, refetch: refetchUsers } = useContractRead({
    address: LENDING_CONTRACT_ADDRESS,
    abi: LENDING_ABI.abi,
    functionName: "getAllUsers",
    watch: true, 
  });

  /** 批量读取所有用户的 ratio & 是否可清算 */
  const safeUsers = Array.isArray(allUsers) ? allUsers : [];

  const userContracts =
  safeUsers.map((u) => [
    {
      address: LENDING_CONTRACT_ADDRESS,
      abi: LENDING_ABI.abi,
      functionName: "getCollateralRatio",
      args: [u],
    },
    {
      address: LENDING_CONTRACT_ADDRESS,
      abi: LENDING_ABI.abi,
      functionName: "isLiquidatable",
      args: [u],
    },
  ]).flat();


  const { data: usersData } = useContractReads({
    allowFailure: true,
    contracts: userContracts,
    enabled: Array.isArray(allUsers) && allUsers.length > 0 && userContracts.length > 0,
    watch: true,      // ← 实时更新
  });

   /** 组装可清算用户列表 */
  const liquidatableUsers = [];
  if (allUsers && usersData) {
    for (let i = 0; i < allUsers.length; i++) {
      const ratio = usersData[i * 2];        // 每2个一组
      const isLiq = usersData[i * 2 + 1];

      if (isLiq) {
        liquidatableUsers.push({
          address: allUsers[i],
          ratio: ratio ? Number(formatEther(ratio)) : 0,
        });
      }
    }
  }


  const isOwner =
    owner && address && owner.toLowerCase() === address.toLowerCase();
  
  /** 输入的用户地址（被清算的对象） */
  const [target, setTarget] = useState("");

  /** 清算执行状态 */
  const [txError, setTxError] = useState<string | null>(null);
  const [txSuccess, setTxSuccess] = useState<string | null>(null);
  const [actionLabel, setActionLabel] = useState<string | null>(null);

  /** -----------------------------
   * 读取该用户是否可被清算 & 其头寸状况
   * 根据当前 Lending.sol：
   *  - positions(address) 公共 mapping，返回 (collateral, debt)
   *  - getCollateralRatio(address) 返回抵押率（健康因子）
   * ----------------------------- */
  const trimmedTarget = target.trim();

const userReadContracts =
  trimmedTarget !== ""
    ? [
        {
          address: LENDING_CONTRACT_ADDRESS,
          abi: LENDING_ABI.abi,
          functionName: "positions",
          args: [trimmedTarget],
        },
        {
          address: LENDING_CONTRACT_ADDRESS,
          abi: LENDING_ABI.abi,
          functionName: "getCollateralRatio",
          args: [trimmedTarget],
        },
      ]
    : [];
const {
  data: readData,
  refetch: refetchUser,
  isLoading: isReading,
  error: readError,
} = useContractReads({
  allowFailure: false,
  contracts: userReadContracts,
  enabled: trimmedTarget !== "",
});


  // 解析链上数据
  const rawPos = readData?.[0] as any;

const collateralWei: bigint =
  rawPos && typeof rawPos === "object"
    ? (rawPos.collateral as bigint) ??
      (Array.isArray(rawPos) ? (rawPos[0] as bigint) : 0n)
    : 0n;

const debtWei: bigint =
  rawPos && typeof rawPos === "object"
    ? (rawPos.debt as bigint) ??
      (Array.isArray(rawPos) ? (rawPos[1] as bigint) : 0n)
    : 0n;

const collateral = Number(formatEther(collateralWei));
const debt = Number(formatEther(debtWei));

const healthRaw = readData?.[1];
const health = healthRaw ? Number(formatEther(healthRaw as bigint)) : 0;

const liquidatable = health > 0 && health < 1;

useEffect(() => {
  const unwatch = watchContractEvent(wagmiConfig, {
    address: LENDING_CONTRACT_ADDRESS,
    abi: LENDING_ABI.abi,
    eventName: "Liquidated",
    onLogs(logs) {
      console.log("💥 Liquidated Event", logs);
      refetchUsers?.();
      refetchUser?.();
    },
  });

  return () => unwatch();
}, [refetchUsers, refetchUser]);

/** -----------------------------
 * 清算函数（管理员）
 * liquidate(address user)
 * ----------------------------- */
const [isPending, setIsPending] = useState(false);

/** -----------------------------
 * 触发清算
 * ----------------------------- */
const handleLiquidate = async () => {
setTxError(null);
setTxSuccess(null);

const trimmed = target.trim();

if (!trimmed) {
  setTxError("请输入用户地址");
  return;
}

if (!liquidatable) {
  setTxError("该用户当前不满足清算条件（健康因子尚未低于 1）。");
  return;
}

setActionLabel("Liquidation");
setIsPending(true);

try {
  const { hash } = await writeContract({
    address: LENDING_CONTRACT_ADDRESS,
    abi: LENDING_ABI.abi,
    functionName: "liquidate",
    args: [trimmed],
  });

  await waitForTransaction({ hash });

  setTxSuccess("💥 Liquidation 成功！");
  setTxError(null);
  setActionLabel(null);
  refetchUser?.();
} catch (error) {
  const e = error as any;
  setTxError(
    e?.shortMessage ||
      e?.data?.message ||
      e?.message ||
      "交易执行失败，请检查控制台日志。",
  );
  setActionLabel(null);
} finally {
  setIsPending(false);
}
};


/** -----------------------------
 * 组件渲染控制
 * ----------------------------- */
if (!mounted) {
  return <div className="text-white p-10">界面加载中...</div>;
}

if (!isConnected) {
  return <div className="text-white p-10">请先连接钱包</div>;
}

if (!isOwner) {
  return (
    <div className="text-white p-10">
      <h1 className="text-2xl font-bold mb-4">Admin 访问限制</h1>
      <p>当前地址不是合约 owner，无法访问清算面板。</p>
    </div>
  );
}

  return (
    <div className="text-white p-10 max-w-4xl mx-auto">
      <h1 className="text-4xl font-bold text-center mb-10">
        🔥 Admin Liquidation Panel
      </h1>

      {/* 可清算用户列表 */}
    <div className="bg-[#162032] p-6 rounded-xl shadow-xl mb-8">
      <h2 className="text-2xl font-bold mb-4">⚠️ 可清算用户列表</h2>

      {liquidatableUsers.length === 0 && (
        <p className="text-gray-400">当前无可清算用户。</p>
      )}

      {liquidatableUsers.length > 0 && (
        <div className="space-y-3">
          {liquidatableUsers.map((u) => (
            <div
              key={u.address}
              className="flex items-center justify-between bg-[#2a3344] p-3 rounded-xl"
            >
              <div>
                <p className="font-mono text-sm">{u.address}</p>
                <p className={`text-xs ${getHealthColor(u.ratio)}`}>
                  Ratio: {u.ratio.toFixed(3)}
                </p>
              </div>
              <button
                onClick={() => {
                  setTarget(u.address);
                  refetchUser?.();
                }}
                className="p-2 bg-red-600 rounded-lg"
              >
                查看
              </button>
            </div>
          ))}
        </div>
      )}
    </div>


      {/* 输入框 */}
      <div className="bg-[#162032] p-6 rounded-xl shadow-xl mb-8">
        <p className="text-gray-300 mb-2">输入需要清算的用户地址：</p>
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="0x1234..."
          className="w-full p-4 rounded-xl bg-[#2a3344] text-white"
        />

        <button
          onClick={() => {
            setTxError(null);
            setTxSuccess(null);
            refetchUser?.();
          }}
          className="mt-4 p-3 w-full bg-blue-600 rounded-xl hover:bg-blue-700"
        >
          查询用户仓位
        </button>
      </div>

      {/* 用户头寸信息 */}
      {target && (
        <div className="bg-[#162032] p-6 rounded-xl shadow-xl mb-8">
          <h2 className="text-xl font-bold mb-4">📊 用户仓位信息</h2>

          {isReading && <p className="text-gray-400">读取中...</p>}

          {readError && (
            <p className="text-red-400">
              读取失败：
              {(readError as any).shortMessage ||
                (readError as Error).message ||
                "Unknown error"}
            </p>
          )}

          {!isReading && !readError && (
            <div className="grid grid-cols-2 gap-6">
              <div className="bg-[#2a3344] p-4 rounded-xl">
                <p className="text-gray-300">抵押 ETH</p>
                <p>{collateral} ETH</p>
              </div>

              <div className="bg-[#2a3344] p-4 rounded-xl">
                <p className="text-gray-300">债务（MockDAI）</p>
                <p>{debt}</p>
              </div>

              <div className="bg-[#2a3344] p-4 rounded-xl">
                <p className="text-gray-300">健康因子</p>
                <p className={`${getHealthColor(health)} text-xl`}>
                  {Number(health).toFixed(2)}
                </p>
              </div>


              <div className="bg-[#2a3344] p-4 rounded-xl">
                <p className="text-gray-300">是否可被清算</p>
                <p className={liquidatable ? "text-red-400" : "text-green-400"}>
                  {liquidatable ? "⚠️ 是" : "✔ 安全"}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 清算按钮 */}
      {target && (
        <button
          onClick={handleLiquidate}
          disabled={!liquidatable || isPending}
          className={`w-full p-4 rounded-xl text-lg mt-4 ${
            liquidatable
              ? "bg-red-600 hover:bg-red-700"
              : "bg-gray-600 cursor-not-allowed"
          }`}
        >
          🔥 执行清算（liquidate）
        </button>
      )}

      {/* 交易状态 */}
      {isPending && (
        <p className="text-blue-300 text-center mt-4">
          ⏳ 清算执行中，请在钱包确认…
        </p>
      )}

      {txError && (
        <p className="text-red-400 text-center mt-4">⚠️ {txError}</p>
      )}

      {txSuccess && (
        <p className="text-green-400 text-center mt-4">{txSuccess}</p>
      )}
    </div>
  );
}
