"use client"

import { useInfiniteQuery } from "@tanstack/react-query"

import type { CreditLedgerPage } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

/** The signed-in user's credit history, a page at a time. */
export function useCreditLedger() {
  return useInfiniteQuery({
    queryKey: ["credit-ledger"],
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam }) =>
      (await apiClient.get<CreditLedgerPage>("/api/credits/ledger", { params: { cursor: pageParam } })).data,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}
