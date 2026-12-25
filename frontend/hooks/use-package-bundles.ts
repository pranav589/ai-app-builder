"use client"

import { useQueries } from "@tanstack/react-query"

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
  const results = useQueries({
    queries: imports.map(({ spec, name, version }) => ({
      queryKey: ["package-bundle", name, version, spec],
      queryFn: async () => (await apiClient.get<string>("/api/packages/bundle", { params: { name, version, spec }, responseType: "text", transformResponse: (d: string) => d })).data,
      staleTime: Infinity,
      retry: false,
    })),
  })
  const settled = results.every((r) => !r.isPending)
  const bundles: Record<string, string> = {}
  imports.forEach(({ spec }, i) => {
    const code = results[i].data
    if (code) bundles[packageModuleKey(spec)] = code
  })
  return { bundles, settled }
}
