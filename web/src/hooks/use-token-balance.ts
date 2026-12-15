"use client";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { tokenBalance } from "@/lib/escrow/usdc";
import type { AccountState } from "@/lib/stellar/account";

/** Balance of `token` held by the protected account (XLM comes with the account state). */
export function useTokenBalance(state: AccountState, token: string): bigint | undefined {
  const isXlm = token === config.xlmSacId;
  const q = useQuery(isXlm ? null : `balance:${token}:${state.contractId}:${state.fetchedAt}`, () => tokenBalance(token, state.contractId));
  return isXlm ? state.xlmBalance : q.data;
}
