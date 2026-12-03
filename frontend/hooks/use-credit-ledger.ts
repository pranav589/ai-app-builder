"use client"

import { useInfiniteQuery } from "@tanstack/react-query"

import type { CreditLedgerPage } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

/** The signed-in user's credit history, a page at a time; only fetched while `enabled` (the history dialog is open). */
export function useCreditLedger(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["credit-ledger"],
    enabled,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam }) =>
      (await apiClient.get<CreditLedgerPage>("/api/credits/ledger", { params: { cursor: pageParam } })).data,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}
