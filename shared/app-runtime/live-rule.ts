// Which collections show other people's changes while someone is looking at them ("live": true). The app's backend
// tells the app that something changed and the app reads it again, so access rules decide what each person sees.

import { isMemberRule, resolveAccess } from "./access"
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

/**
 * The memberships of a group its members follow live, made live too when members may read them: whoever waits in a
 * match or a chat has to see the other person arrive, and nothing in the group itself changes when they do.
 */
export function withLiveMembers<C extends DataCollection>(collections: C[]): C[] {
  const membershipsOf = (c: C) => {
    const { read } = resolveAccess(c.access)
    return isMemberRule(read) ? read.member.split(".")[0] : undefined
  }
  const followed = new Set(collections.flatMap((c) => (c.live || c.room ? [membershipsOf(c)] : [])))
  const waiting = (c: C) => !c.live && followed.has(c.name) && membershipsOf(c) === c.name
  return settleLive(collections.map((c) => (waiting(c) ? { ...c, live: true as const } : c)))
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
