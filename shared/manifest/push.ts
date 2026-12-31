import { BACKEND_CALLS_MODULE, type BackendFeatures } from "@app/shared/app-backend/providers"
import { PUSH_MODULE, PUSH_PATH } from "@app/shared/app-project/notifications"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import type { PushMessage } from "@app/shared/app-runtime/notify-rule"
import { detailScreenFor } from "./reminders"
import type { FileMap } from "@app/shared/verify/types"
import type { AppManifest } from "./schema"

type Field = { name: string; type: string; to?: string }

/**
 * A collection's rules made to fit the app's screens. The data model is chosen before the screens exist, so a tap may
 * name a missing screen, hand it the wrong record's id, or name none: the id is pointed at the relation that leads to
 * the screen's collection, a missing tap opens the detail screen of what the person told owns (the photo they were
 * liked on), and a tap that fits nothing opens nothing. The push itself always goes out.
 */
export function fitNotifyToScreens<R extends PushMessage>(rules: R[], fields: Field[], collection: string, screens: AppManifest["screens"]): R[] {
  return rules.map((rule) => {
    const { opens: _opens, openId: _openId, ...rest } = rule
    return { ...rest, ...fitTap(rule, fields, collection, screens) } as R
  })
}

function fitTap(message: PushMessage, fields: Field[], collection: string, screens: AppManifest["screens"]): Pick<PushMessage, "opens" | "openId"> {
  const { opens, openId } = message
  if (!opens) {
    // "photo.ownerId" is told about their photo; "ownerId" about this record.
    const via = message.to[0].split(".").length > 1 ? fields.find((f) => f.name === message.to[0].split(".")[0] && f.type === "relation") : undefined
    const screen = detailScreenFor(screens, via?.to ?? collection)
    return screen ? { opens: screen, ...(via ? { openId: via.name } : {}) } : {}
  }
  const screen = screens[opens]
  if (!screen) return {}
  const params = Object.entries(screen.params ?? {})
  if (!params.length) return { opens }
  if (params.length > 1 || params[0][0] !== "id" || params[0][1] !== "string") return {}
  const about = openId && openId !== "id" ? fields.find((f) => f.name === openId)?.to : collection
  if (!screen.collection || screen.collection === about) return { opens, ...(openId ? { openId } : {}) }
  const via = fields.find((f) => f.type === "relation" && f.to === screen.collection)?.name
  if (via) return { opens, openId: via }
  return screen.collection === collection ? { opens } : {}
}

/** The data model with every collection's rules fitted to the screens (see fitNotifyToScreens). */
export const withFittedNotify = (data: DataModel, screens: AppManifest["screens"]): DataModel => ({
  ...data,
  collections: data.collections.map((c) => ({
    ...c,
    ...(c.notify?.length ? { notify: fitNotifyToScreens(c.notify, c.fields, c.name, screens) } : {}),
    ...(c.schedule?.length ? { schedule: c.schedule.map((rule) => (rule.notify ? { ...rule, notify: fitNotifyToScreens([rule.notify], c.fields, c.name, screens)[0] } : rule)) } : {}),
  })),
})

/**
 * The root layout's part that registers the phone for the pushes the app's database sends and opens the screen a
 * tapped one names. Undefined for an app without pushes ("notify" rules, or schedule rules that notify), or without
 * the backend that sends them.
 */
export function pushSource(m: AppManifest, files: FileMap, features: BackendFeatures | undefined): { imports: string; components: string; elements: string } | undefined {
  const rules = Object.entries(m.collections).flatMap(([name, c]) => {
    const fit = (list: PushMessage[]) => fitNotifyToScreens(list, Object.entries(c.fields).map(([field, f]) => ({ name: field, ...f })), name, m.screens)
    // A moment that comes changes no record, so a screen doesn't show it by itself.
    return [...fit(c.notify ?? []).map((r) => ({ ...r, live: !!c.live })), ...fit((c.schedule ?? []).flatMap((rule) => rule.notify ?? [])).map((r) => ({ ...r, live: false }))]
  })
  if (!rules.length || !features?.push || files[PUSH_PATH] === undefined || files["hooks/useAuth.ts"] === undefined) return undefined
  const screens = [...new Set(rules.flatMap((r) => r.opens ?? []))].filter((id) => m.screens[id]).sort()
  const open = screens.map((id) => `      ${JSON.stringify(id)}: ${Object.keys(m.screens[id].params ?? {}).length ? `(id) => go(${JSON.stringify(id)}, { id })` : `() => go(${JSON.stringify(id)})`},\n`).join("")
  const live = screens.filter((id) => rules.every((r) => r.opens !== id || r.live))
  return {
    imports: `import { useAuth } from "@/hooks/useAuth"
${screens.length ? `import { go } from "@/lib/nav"\n` : ""}import { callProcedure } from "${BACKEND_CALLS_MODULE}"
import { usePush } from "${PUSH_MODULE}"
`,
    components: `// Links this phone to whoever is signed in, for the pushes the manifest declares: the app's database sends them.
function PushNotifications() {
  const { user, isLoading } = useAuth()
  usePush(isLoading ? undefined : (user?.id ?? null), {
    rpc: callProcedure,
    onSaved: (listener) =>
      queryClient.getMutationCache().subscribe((e) => {
        if (e.type === "updated" && e.action.type === "success") listener()
      }),
    open: {${open ? `\n${open}    ` : ""}},
    live: ${JSON.stringify(live)},
  })
  return null
}
`,
    elements: `\n        <PushNotifications />`,
  }
}
