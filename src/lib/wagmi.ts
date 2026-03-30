import { createConfig } from "wagmi";
import { hardhat } from "wagmi/chains";
import { createPublicClient, http } from "viem";
import { InjectedConnector } from "@wagmi/connectors/injected";

export const wagmiConfig = createConfig({
  autoConnect: true,

  connectors: [
    new InjectedConnector({
      chains: [hardhat],
    }),
  ],

  publicClient: createPublicClient({
    chain: hardhat,
    transport: http("http://127.0.0.1:8545"),
  }),
});
