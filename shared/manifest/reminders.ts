import { collectionPascalName, collectionTypeName } from "@app/shared/app-runtime/data-model"
import type { ReminderRule } from "@app/shared/app-runtime/data-model-types"
import { inferReminderRule } from "@app/shared/app-runtime/reminder-rule"
import { NOTIFICATIONS_MODULE, NOTIFICATIONS_PATH } from "@app/shared/app-project/notifications"
import type { FileMap } from "@app/shared/verify/types"
import type { AppManifest } from "./schema"

const takesOnlyId = (screens: AppManifest["screens"], id: string) => screens[id]?.params?.id === "string" && Object.keys(screens[id].params ?? {}).length === 1

/** The screen about one record of a collection: declared for it, else named after it (habits -> habit-detail), taking only its id. */
export function detailScreenFor(screens: AppManifest["screens"], collection: string): string | undefined {
  const one = collectionTypeName(collection).replace(/(?<!^)([A-Z])/g, "-$1").toLowerCase()
  const candidates = Object.keys(screens).sort().filter((id) => takesOnlyId(screens, id))
  const named = (id: string) => id === one || id.startsWith(`${one}-`)
  // A list of one record's children ("comments", about a post) is declared for it too: the screen named for it shows the record itself.
  const declared = candidates.filter((id) => screens[id].collection === collection)
  const declaredNamed = declared.filter(named)
  const about = declaredNamed.length ? declaredNamed : declared.length ? declared : candidates.filter((id) => !screens[id].collection && named(id))
  return about.find((id) => screens[id].presentation !== "modal") ?? about[0]
}

/** The screen a tapped reminder opens: the one the rule names, or the one about this collection, if a record's id is all it takes. */
function targetScreen(m: AppManifest, collection: string, named: string | undefined): string | undefined {
  if (named) return takesOnlyId(m.screens, named) ? named : undefined
  return detailScreenFor(m.screens, collection)
}

/** An app file that schedules this group itself (written before the layout did, or on purpose) keeps doing so: two would undo each other. */
const schedulesItself = (files: FileMap, group: string) =>
  Object.entries(files).some(([path, code]) => path !== "app/_layout.tsx" && path !== NOTIFICATIONS_PATH && new RegExp(`\\buseReminders\\(\\s*["'\`]${group}["'\`]`).test(code))

type Reminding = { name: string; hook: string; rule: ReminderRule; opens?: string }

function remindingCollections(m: AppManifest, files: FileMap): Reminding[] {
  if (files[NOTIFICATIONS_PATH] === undefined) return []
  return Object.keys(m.collections)
    .sort()
    .flatMap((name) => {
      const c = m.collections[name]
      const fields = Object.entries(c.fields).map(([f, d]) => ({ name: f, type: d.type }))
      const declared = c.reminder ?? inferReminderRule(fields)
      const hook = `use${collectionPascalName(name)}`
      if (!declared || files[`hooks/${hook}.ts`] === undefined || schedulesItself(files, name)) return []
      const { opens, ...rule } = declared
      const label = ["name", "title", ...fields.map((f) => f.name).sort()].find((f) => c.fields[f]?.type === "string" && f !== rule.time && f !== rule.days)
      return [{ name, hook, rule: { ...rule, title: rule.title ?? (label ? `{${label}}` : c.label) }, opens: targetScreen(m, name, opens) }]
    })
}

/**
 * The root layout's part that keeps the phone's reminders equal to the records; undefined when the app has none.
 * One component per collection, so a change to one doesn't re-run the others. Signed out, nobody's records are
 * shown, so nobody's reminders stay behind; signed in, only the person's own records remind them.
 */
export function remindersSource(m: AppManifest, files: FileMap): { imports: string; components: string; elements: string } | undefined {
  const list = remindingCollections(m, files)
  if (!list.length) return undefined
  const auth = files["hooks/useAuth.ts"] !== undefined
  const component = (c: Reminding) => `${collectionPascalName(c.name)}Reminders`
  return {
    imports:
      [
        ...(auth ? [`import { useAuth } from "@/hooks/useAuth"`] : []),
        ...list.map((c) => `import { ${c.hook} } from "@/hooks/${c.hook}"`),
        ...(list.some((c) => c.opens) ? [`import { go } from "@/lib/nav"`] : []),
        `import { recordReminders, useReminders } from "${NOTIFICATIONS_MODULE}"`,
      ].join("\n") + "\n",
    components: list
      .map(
        (c) => `// Keeps the phone's reminders equal to the "${c.name}" records (their "reminder" rule in the manifest).
function ${component(c)}() {
  const { items, isLoading, error, hasMore, loadMore } = ${c.hook}()
${auth ? "  const { user, isLoading: signingIn } = useAuth()\n" : ""}  useReminders(${JSON.stringify(c.name)}, recordReminders(${auth ? "user ? items.filter((r) => !r.ownerId || r.ownerId === user.id) : []" : "items"}, ${JSON.stringify(c.rule)}), {
    loading: ${auth ? "signingIn || (!!user && (isLoading || !!error))" : "isLoading || !!error"},
    partial: hasMore,${c.opens ? `\n    onOpen: (id) => go(${JSON.stringify(c.opens)}, { id }),` : ""}
  })
  // Every record counts, not just the first page a screen shows.
  useEffect(() => {
    if (hasMore && !error) loadMore()
  })
  return null
}
`
      )
      .join("\n"),
    elements: list.map((c) => `\n        <${component(c)} />`).join(""),
  }
}
