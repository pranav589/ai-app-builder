// Which collections show other people's changes while someone is looking at them ("live": true). The app's backend
// tells the app that something changed and the app reads it again, so access rules decide what each person sees.

import { resolveAccess } from "./access"
import type { AccessRule, DataCollection } from "./data-model-types"

/** Every live collection is one more thing each open app listens to. */
export const MAX_LIVE = 4

const onlyOwner = (rule: AccessRule) => rule === "owner" || rule === "none"

/** Why listening to a collection would show nothing, in words the AI can act on; null when it is worth it. */
export function liveProblem(c: Pick<DataCollection, "name" | "access" | "schedule" | "payment">): string | null {
  const { read, update, delete: remove } = resolveAccess(c.access)
  if (read === "none") return `Nobody can read "${c.name}", so "live" would show nothing. Remove it.`
  // The app's own server still changes some of them: a payment going through, a rule on a clock.
  if (read === "owner" && onlyOwner(update) && onlyOwner(remove) && !c.schedule?.length && !c.payment)
    return `Only the person who created a "${c.name}" record sees or changes it, so there are no changes by others to show. Remove "live", or change its "access" if other people should change these records.`
  return null
}

/** The model's collections with "live" kept only where it shows something, on the first few. */
export function settleLive<C extends DataCollection>(collections: C[]): C[] {
  let left = MAX_LIVE
  return collections.map((c) => {
    if (!c.live || (!liveProblem(c) && left-- > 0)) return c
    const { live: _live, ...rest } = c
    return rest as C
  })
}
