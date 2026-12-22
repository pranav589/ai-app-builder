import { SUPABASE_MODULE } from "@app/shared/app-backend/providers"
import { PUSH_MODULE, PUSH_PATH } from "@app/shared/app-project/notifications"
import type { DataModel, NotifyRule } from "@app/shared/app-runtime/data-model-types"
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
export function fitNotifyToScreens(rules: NotifyRule[], fields: Field[], collection: string, screens: AppManifest["screens"]): NotifyRule[] {
  const relationTo = (target: string | undefined) => fields.find((f) => f.type === "relation" && f.to === target)?.name
  return rules.map((rule) => {
    const { opens, openId, ...rest } = rule
    if (!opens) {
      // "photo.ownerId" is told about their photo; "ownerId" about this record.
      const via = rule.to[0].split(".").length > 1 ? fields.find((f) => f.name === rule.to[0].split(".")[0] && f.type === "relation") : undefined
      const screen = detailScreenFor(screens, via?.to ?? collection)
      return screen ? { ...rest, opens: screen, ...(via ? { openId: via.name } : {}) } : rest
    }
    const screen = screens[opens]
    if (!screen) return rest
    const params = Object.entries(screen.params ?? {})
    if (!params.length) return { ...rest, opens }
    if (params.length > 1 || params[0][0] !== "id" || params[0][1] !== "string") return rest
    const about = openId && openId !== "id" ? fields.find((f) => f.name === openId)?.to : collection
    if (!screen.collection || screen.collection === about) return rule
    const via = relationTo(screen.collection)
    if (via) return { ...rest, opens, openId: via }
    return screen.collection === collection ? { ...rest, opens } : rest
  })
}

/** The data model with every collection's rules fitted to the screens (see fitNotifyToScreens). */
export const withFittedNotify = (data: DataModel, screens: AppManifest["screens"]): DataModel => ({
  ...data,
  collections: data.collections.map((c) => (c.notify?.length ? { ...c, notify: fitNotifyToScreens(c.notify, c.fields, c.name, screens) } : c)),
})

/**
 * The root layout's part that registers the phone for the pushes the app's database sends and opens the screen a
 * tapped one names. Undefined for an app without "notify" rules, or without the backend that sends them.
 */
export function pushSource(m: AppManifest, files: FileMap, queryClientModule: string | undefined): { imports: string; components: string; elements: string } | undefined {
  const rules = Object.entries(m.collections).flatMap(([name, c]) =>
    fitNotifyToScreens(c.notify ?? [], Object.entries(c.fields).map(([field, f]) => ({ name: field, ...f })), name, m.screens),
  )
  if (!rules.length || queryClientModule !== SUPABASE_MODULE || files[PUSH_PATH] === undefined || files["hooks/useAuth.ts"] === undefined) return undefined
  const screens = [...new Set(rules.flatMap((r) => r.opens ?? []))].filter((id) => m.screens[id]).sort()
  const open = screens.map((id) => `      ${JSON.stringify(id)}: ${Object.keys(m.screens[id].params ?? {}).length ? `(id) => go(${JSON.stringify(id)}, { id })` : `() => go(${JSON.stringify(id)})`},\n`).join("")
  return {
    imports: `import { useAuth } from "@/hooks/useAuth"
${screens.length ? `import { go } from "@/lib/nav"\n` : ""}import { check, supabase } from "${SUPABASE_MODULE}"
import { usePush } from "${PUSH_MODULE}"
`,
    components: `// Links this phone to whoever is signed in, for the "notify" rules in the manifest: the app's database sends them.
function PushNotifications() {
  const { user, isLoading } = useAuth()
  usePush(isLoading ? undefined : (user?.id ?? null), {
    rpc: async (name, args) => check(await supabase.rpc(name, args)),
    onSaved: (listener) =>
      queryClient.getMutationCache().subscribe((e) => {
        if (e.type === "updated" && e.action.type === "success") listener()
      }),
    open: {${open ? `\n${open}    ` : ""}},
  })
  return null
}
`,
    elements: `\n        <PushNotifications />`,
  }
}
