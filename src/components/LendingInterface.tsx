"use client";

import { useEffect, useState } from "react";
import { useAccount, useContractReads } from "wagmi";

import LENDING_ABI from "@/abis/Lending_ABI.json";
import TOKEN_ABI from "@/abis/TestToken_ABI.json";
import {
  LENDING_CONTRACT_ADDRESS,
  TOKEN_CONTRACT_ADDRESS,
} from "@/lib/contract-config";

import { formatEther, parseEther } from "viem";
import { hardhat } from "wagmi/chains";
import {
  writeContract,
  waitForTransaction,
  switchNetwork,
} from "@wagmi/core";

/** 保障本文件里可以访问 window.ethereum */
declare global {
  interface Window {
    ethereum?: any;
  }
}

function formatNumber(num: any) {
  const n = Number(num);
  if (!isFinite(n)) return "0";

  if (n >= 1e12) return (n / 1e12).toFixed(2) + "T";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";

  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}


/** 确保钱包在 hardhat(31337) 网络上 */
async function ensureCorrectNetwork() {
  try {
    const currentChainId = await window.ethereum?.request({
      method: "eth_chainId",
    });

    const hardhatHex = `0x${hardhat.id.toString(16)}`;

    if (currentChainId === hardhatHex) return true;

    // 不在 hardhat，就尝试自动切链
    await switchNetwork({ chainId: hardhat.id });
    return true;
  } catch (err) {
    console.error("自动切链失败：", err);
    return false;
  }
}

export default function LendingInterface() {
  const { address, isConnected } = useAccount();
  const [mounted, setMounted] = useState(false);

  const [amount, setAmount] = useState("");
  const [txErrorMsg, setTxErrorMsg] = useState<string | null>(null);
  const [txSuccessMsg, setTxSuccessMsg] = useState<string | null>(null);
  const [currentAction, setCurrentAction] = useState<string | null>(null);
  const [isTxPending, setIsTxPending] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  /** -----------------------------
   *  合约读操作（v1: useContractReads）
   *
   *  0: MockDAI 余额         token.balanceOf(user)
   *  1: position             lending.positions(user)
   *  2: collateral ratio     lending.getCollateralRatio(user)
   *  3: borrow power         lending.getBorrowableAmount(user)
   * ----------------------------- */
  const readContracts =
  address
    ? [
        {
          address: TOKEN_CONTRACT_ADDRESS,
          abi: TOKEN_ABI.abi,
          functionName: "balanceOf",
          args: [address],
        },
        {
          address: LENDING_CONTRACT_ADDRESS,
          abi: LENDING_ABI.abi,
          functionName: "positions",
          args: [address],
        },
        {
          address: LENDING_CONTRACT_ADDRESS,
          abi: LENDING_ABI.abi,
          functionName: "getCollateralRatio",
          args: [address],
        },
        {
          address: LENDING_CONTRACT_ADDRESS,
          abi: LENDING_ABI.abi,
          functionName: "getBorrowableAmount",
          args: [address],
        },
      ]
    : [];
    const {
      data: readData,
      isLoading: isReadLoading,
      isFetching: isReadFetching,
      error: readError,
      refetch: refetchPortfolio,
    } = useContractReads({
      allowFailure: false,
      contracts: readContracts,
      enabled: Boolean(address),
      watch: true, 
    });



// 解析读出的数据
const rawPos = readData?.[1] as any;

// 兼容结构体与元组两种返回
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

// MockDAI 余额
const stableBalance = readData?.[0]
  ? Number(formatEther(readData[0] as bigint))
  : 0;

// ⬇⬇⬇ 正确的写法（使用 collateralWei / debtWei）⬇⬇⬇
const collateralEth = Number(formatEther(collateralWei));
const debt = Number(formatEther(debtWei));



// 抵押率
const collateralRatio = readData?.[2]
  ? Number(formatEther(readData[2] as bigint))
  : 0;

// 可借额度
const borrowPower = readData?.[3]
  ? Number(formatEther(readData[3] as bigint))
  : 0;



  const isLiquidatable = collateralRatio > 0 && collateralRatio < 1;

  /** -----------------------------
   *  当地址变化时主动刷新一次
   * ----------------------------- */
  useEffect(() => {
  if (!address) return;
  const timer = setInterval(() => {
    refetchPortfolio?.();
  }, 5000); // 每5秒刷新一次
  return () => clearInterval(timer);
  }, [address, refetchPortfolio]);


  /** -----------------------------
   *  基础金额校验 + 解析
   *  成功时返回 bigint（wei），失败返回 null 并写入错误信息
   * ----------------------------- */
  const ensureValidAmount = (): bigint | null => {
    setTxErrorMsg(null);
    setTxSuccessMsg(null);

    if (!amount.trim()) {
      setTxErrorMsg("请输入金额");
      return null;
    }

    const numeric = Number(amount);
    if (Number.isNaN(numeric) || numeric <= 0) {
      setTxErrorMsg("金额必须是大于 0 的数字");
      return null;
    }

    try {
      return parseEther(amount);
    } catch {
      setTxErrorMsg("金额格式不正确，请检查小数位数");
      return null;
    }
  };

  /** -----------------------------
   *  工具：统一处理交易异常
   * ----------------------------- */
  const handleTxError = (error: unknown) => {
    console.error(error);
    const anyErr = error as any;
    const msg =
      anyErr?.shortMessage ||
      anyErr?.data?.message ||
      anyErr?.message ||
      "交易失败，请检查控制台日志";
    setTxErrorMsg(msg);
  };

  /** -----------------------------
   *  Approve / Deposit / Borrow / Withdraw / Repay
   *
   *  这里完全使用 @wagmi/core 的 action：
   *    writeContract + waitForTransaction
   *  不再使用 v2 的 useWriteContract / useWaitForTransactionReceipt
   * ----------------------------- */

  // Approve 稳定币给 Lending 合约（用于 Repay）
  const approve = async () => {
    const ok = await ensureCorrectNetwork();
    if (!ok) return;

    const parsed = ensureValidAmount();
    if (!parsed) return;

    setCurrentAction("Approve");
    setIsTxPending(true);
    setTxErrorMsg(null);
    setTxSuccessMsg(null);

    try {
      const { hash } = await writeContract({
        address: TOKEN_CONTRACT_ADDRESS,
        abi: TOKEN_ABI.abi,
        functionName: "approve",
        args: [LENDING_CONTRACT_ADDRESS, parsed],
      });

      await waitForTransaction({ hash });
      setTxSuccessMsg("Approve 成功 ✅");
      refetchPortfolio?.();
    } catch (e) {
      handleTxError(e);
    } finally {
      setIsTxPending(false);
      setCurrentAction(null);
    }
  };

  // 使用 ETH 作为抵押：deposit()，value = amount
  const deposit = async () => {
    const ok = await ensureCorrectNetwork();
    if (!ok) return;

    const parsed = ensureValidAmount();
    if (!parsed) return;

    setCurrentAction("Deposit");
    setIsTxPending(true);
    setTxErrorMsg(null);
    setTxSuccessMsg(null);

    try {
      const { hash } = await writeContract({
        address: LENDING_CONTRACT_ADDRESS,
        abi: LENDING_ABI.abi,
        functionName: "deposit",
        value: parsed,
      });

      await waitForTransaction({ hash });
      setTxSuccessMsg("Deposit 成功 ✅");
      refetchPortfolio?.();
    } catch (e) {
      handleTxError(e);
    } finally {
      setIsTxPending(false);
      setCurrentAction(null);
    }
  };

  // 借入稳定币：borrow(amount) —— 带前端安全检查
  const borrow = async () => {
    const ok = await ensureCorrectNetwork();
    if (!ok) return;

    setTxErrorMsg(null);
    setTxSuccessMsg(null);

    if (!amount.trim()) {
      setTxErrorMsg("请输入借款金额");
      return;
    }

    const numeric = Number(amount);
    if (Number.isNaN(numeric) || numeric <= 0) {
      setTxErrorMsg("借款金额必须大于 0");
      return;
    }

    if (numeric > borrowPower) {
      setTxErrorMsg(
        `借款金额超出可借额度。当前最多可借 ${borrowPower.toFixed(4)} MockDAI。`,
      );
      return;
    }

    let parsed: bigint;
    try {
      parsed = parseEther(amount);
    } catch {
      setTxErrorMsg("金额格式不正确，请检查小数位数。");
      return;
    }

    setCurrentAction("Borrow");
    setIsTxPending(true);

    try {
      const { hash } = await writeContract({
        address: LENDING_CONTRACT_ADDRESS,
        abi: LENDING_ABI.abi,
        functionName: "borrow",
        args: [parsed],
      });

      await waitForTransaction({ hash });
      setTxSuccessMsg("Borrow 成功 ✅");
      refetchPortfolio?.();
    } catch (e) {
      handleTxError(e);
    } finally {
      setIsTxPending(false);
      setCurrentAction(null);
    }
  };

  // 提取抵押 ETH：withdraw(amount) —— 简单健康因子防护
  const withdraw = async () => {
    const ok = await ensureCorrectNetwork();
    if (!ok) return;

    const parsed = ensureValidAmount();
    if (!parsed) return;

    const numeric = Number(amount);

    if (numeric > collateralEth) {
      setTxErrorMsg(
        `提取数量超过抵押物数量，当前最多可提取 ${collateralEth} ETH`,
      );
      return;
    }

    if (collateralRatio < 1) {
      setTxErrorMsg("健康因子过低，无法继续提取抵押物，否则将被清算。");
      return;
    }

    // 简单估算提款后健康因子（这里可以做更精确的 math）
    const simulatedCollateral = collateralEth - numeric;
    if (simulatedCollateral <= 0) {
      setTxErrorMsg("提取后抵押物为 0，将导致仓位被清算。");
      return;
    }

    setCurrentAction("Withdraw");
    setIsTxPending(true);
    setTxErrorMsg(null);
    setTxSuccessMsg(null);

    try {
      const { hash } = await writeContract({
        address: LENDING_CONTRACT_ADDRESS,
        abi: LENDING_ABI.abi,
        functionName: "withdraw",
        args: [parsed],
      });

      await waitForTransaction({ hash });
      setTxSuccessMsg("Withdraw 成功 ✅");
      refetchPortfolio?.();
    } catch (e) {
      handleTxError(e);
    } finally {
      setIsTxPending(false);
      setCurrentAction(null);
    }
  };

  // 还款：先 approve 再 repay
  const repay = async () => {
    const ok = await ensureCorrectNetwork();
    if (!ok) return;

    setTxErrorMsg(null);
    setTxSuccessMsg(null);

    if (!amount.trim()) {
      setTxErrorMsg("请输入还款金额");
      return;
    }

    const numeric = Number(amount);
    if (Number.isNaN(numeric) || numeric <= 0) {
      setTxErrorMsg("还款金额必须大于 0");
      return;
    }

    if (numeric > debt) {
      setTxErrorMsg(
        `还款金额超过当前负债，当前负债为 ${debt.toFixed(4)} MockDAI。`,
      );
      return;
    }

    let parsed: bigint;
    try {
      parsed = parseEther(amount);
    } catch {
      setTxErrorMsg("金额格式错误，请检查小数位数");
      return;
    }

    setIsTxPending(true);

    try {
      // 1. Approve
      setCurrentAction("Approve");
      const { hash: approveHash } = await writeContract({
        address: TOKEN_CONTRACT_ADDRESS,
        abi: TOKEN_ABI.abi,
        functionName: "approve",
        args: [LENDING_CONTRACT_ADDRESS, parsed],
      });
      await waitForTransaction({ hash: approveHash });

      // 2. Repay
      setCurrentAction("Repay");
      const { hash: repayHash } = await writeContract({
        address: LENDING_CONTRACT_ADDRESS,
        abi: LENDING_ABI.abi,
        functionName: "repay",
        args: [parsed],
      });
      await waitForTransaction({ hash: repayHash });

      setTxSuccessMsg("Repay 成功 ✅");
      refetchPortfolio?.();
    } catch (e) {
      handleTxError(e);
    } finally {
      setIsTxPending(false);
      setCurrentAction(null);
    }
  };

  /** -----------------------------
   *  一些 UI 上的衍生状态
   * ----------------------------- */
  const canBorrow = collateralEth > 0 && collateralRatio >= 1;
  const canWithdrawSafely = collateralRatio >= 1;

  const borrowDisabled =
    isTxPending ||
    !canBorrow ||
    !amount.trim() ||
    Number.isNaN(Number(amount)) ||
    Number(amount) <= 0 ||
    borrowPower <= 0;

  const healthLabel =
    collateralRatio === 0
      ? "无仓位"
      : collateralRatio < 1
      ? "高风险（随时可能被清算）"
      : collateralRatio < 1.2
      ? "风险偏高，请谨慎操作"
      : "安全状态";

  if (!mounted) {
    return (
      <div className="text-white p-10">
        <p className="text-center text-gray-300">界面加载中...</p>
      </div>
    );
  }

  if (!isConnected || !address) {
    return (
      <div className="text-white p-10">
        <p className="text-center text-gray-300">
          请先在顶部使用 Connect Wallet 连接钱包。
        </p>
      </div>
    );
  }

  /** -----------------------------
   *  UI 渲染（简化版）
   * ----------------------------- */
  return (
    <div className="text-white p-10 space-y-8 max-w-5xl mx-auto">
      <h1 className="text-4xl font-bold text-center mb-4">
        💎 DeFi Lending Dashboard
      </h1>

      {/* Portfolio 卡片 */}
      <div className="bg-[#162032] p-6 rounded-2xl shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-gray-400">Address</p>
            <p className="font-mono text-sm">{address}</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-gray-400">Health Factor</p>
            <p className="text-lg font-semibold">
              {collateralRatio.toFixed(3)}
            </p>
            <p
              className={`text-xs ${
                isLiquidatable ? "text-red-400" : "text-green-400"
              }`}
            >
              {healthLabel}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-gray-700/40">
          <div>
            <p className="text-xs text-gray-400">Collateral (ETH)</p>
            <p className="text-xl font-semibold">{collateralEth.toFixed(4)}</p>
          </div>
          <div>
            <p className="text-xs text-gray-400">Debt (MockDAI)</p>
            <p className="text-xl font-semibold">{debt.toFixed(4)}</p>
          </div>
          <div>
            <p className="text-xs text-gray-400">MockDAI Balance</p>
            <p className="text-xl font-semibold">
              {stableBalance.toFixed(4)}
            </p>
          </div>
          <div>
            <p className="text-xs text-gray-400">Borrow Power</p>
            <p className="text-xl font-semibold">
              {formatNumber(borrowPower)} DAI
            </p>
          </div>
        </div>

        {(isReadLoading || isReadFetching) && (
          <p className="text-xs text-gray-400 mt-2">刷新链上数据中...</p>
        )}
        {readError && (
          <p className="text-xs text-red-400 mt-2">
            读取链上数据失败，请检查控制台。
          </p>
        )}
      </div>

      {/* 操作区 */}
      <div className="bg-[#111827] p-6 rounded-2xl shadow-xl space-y-4">
        <div>
          <label className="block text-sm text-gray-300 mb-1">
            操作金额（ETH 或 MockDAI）
          </label>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.0"
            className="w-full rounded-xl bg-[#020617] border border-gray-700/60 px-4 py-3 outline-none focus:border-indigo-500"
          />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2">
          <button
            onClick={approve}
            disabled={isTxPending}
            className="p-3 bg-blue-600 hover:bg-blue-700 rounded-xl disabled:opacity-60"
          >
            Approve
          </button>

          <button
            onClick={deposit}
            disabled={isTxPending}
            className="p-3 bg-green-600 hover:bg-green-700 rounded-xl disabled:opacity-60"
          >
            Deposit (ETH)
          </button>

          <button
            onClick={borrow}
            disabled={borrowDisabled}
            className="p-3 bg-yellow-500 hover:bg-yellow-600 rounded-xl disabled:opacity-60"
          >
            Borrow
          </button>

          <button
            onClick={withdraw}
            disabled={isTxPending || !canWithdrawSafely}
            className="p-3 bg-purple-600 hover:bg-purple-700 rounded-xl disabled:opacity-60"
          >
            Withdraw
          </button>

          <button
            onClick={repay}
            disabled={isTxPending}
            className="p-3 bg-red-600 hover:bg-red-700 rounded-xl disabled:opacity-60"
          >
            Repay
          </button>
        </div>

        {isTxPending && (
          <p className="text-center text-sm text-yellow-300 mt-2">
            ⏳ {currentAction || "Transaction"} Pending...
          </p>
        )}

        {txErrorMsg && (
          <p className="text-center text-red-400 mt-2">⚠️ {txErrorMsg}</p>
        )}

        {txSuccessMsg && (
          <p className="text-center text-green-400 mt-2">{txSuccessMsg}</p>
        )}
      </div>
    </div>
  );
}
