"use client"

import * as React from "react"
import { useQueries, type UseQueryResult } from "@tanstack/react-query"

import { addedImports } from "@app/shared/app-project/prune"
import { packageModuleKey, type ProjectFiles } from "@app/shared/app-project/project"
import { apiClient } from "@/lib/api-client"

/**
 * The pre-bundled code of every npm package the project added, keyed for the preview's module map. `settled` is false
 * while one is still loading: the preview then keeps what it had, because rendering a screen first would report an
 * "isn't available" crash that the self-repair would act on.
 */
export function usePackageBundles(files: ProjectFiles) {
  const imports = addedImports(files)
  const specKey = imports.map((i) => i.spec).join("\n")
  // A stable `combine` keeps the same `bundles` object until a query result changes: a new object on every render made
  // the host resend the module map, and each resend reboots the running app.
  const combine = React.useCallback(
    (results: UseQueryResult<string>[]) => {
      const specs = specKey ? specKey.split("\n") : []
      const bundles: Record<string, string> = {}
      specs.forEach((spec, i) => {
        const code = results[i]?.data
        if (code) bundles[packageModuleKey(spec)] = code
      })
      return { bundles, settled: results.every((r) => !r.isPending) }
    },
    [specKey]
  )
  return useQueries({
    queries: imports.map(({ spec, name, version }) => ({
      queryKey: ["package-bundle", name, version, spec],
      queryFn: async () => (await apiClient.get<string>("/api/packages/bundle", { params: { name, version, spec }, responseType: "text", transformResponse: (d: string) => d })).data,
      staleTime: Infinity,
      retry: false,
    })),
    combine,
  })
}
