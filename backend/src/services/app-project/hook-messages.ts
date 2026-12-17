// The lines a React Query hook's mutations get so the app says how a write went (app-project/toast.ts). With no
// messages (HookShape.messages is null) they come out as hooks were before, so an untouched older one is recognised.

import type { HookShape } from "../app-backend/app-client"

type Messages = HookShape["messages"]

export function hookMessages(messages: Messages) {
  return {
    success: (text: string | undefined) => (text ? `\n    onSuccess: () => toast.success(${JSON.stringify(text)}),` : ""),
    failure: messages ? "\n    onError: (e) => toast.error(e.message)," : "",
  }
}

/** An optimistic update or delete puts the list back when it fails. */
export function rollback(messages: Messages, variables: "_v" | "_id"): string {
  const restore = "ctx?.previous && qc.setQueryData(KEY, ctx.previous)"
  if (!messages) return `    onError: (_e, ${variables}, ctx) => ${restore},`
  return `    onError: (e, ${variables}, ctx) => {
      ${restore}
      toast.error(e.message)
    },`
}
