// A duplicate made on the canvas has no source of its own until it's saved.
// Until then its id is the original's with a suffix naming the copy:
// "app/home.tsx:12:Text~k3". Everything inside a copy carries the same suffix.

const COPY = /~([a-z0-9]+)$/

/** The id of the source an element comes from, and which copy of it this is ("" for the source itself). */
export function splitEid(eid: string): { source: string; copy: string } {
  const copy = COPY.exec(eid)?.[1] ?? ""
  return { source: eid.replace(COPY, ""), copy }
}

export const sourceEid = (eid: string) => splitEid(eid).source
export const copyEid = (eid: string, copy: string) => (copy ? `${sourceEid(eid)}~${copy}` : sourceEid(eid))
