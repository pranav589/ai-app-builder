// The packages added to the Tendril app after the built-in native catalog, held in memory because the classifier and the
// version a project asks for are read synchronously, everywhere. releases.ts fills it from the database (and a Tendril app
// build, which has no database, from TENDRIL_RELEASED_PACKAGES).

import { COMMUNITY_PACKAGES, type ReleasedPackages } from "@app/shared/app-project/native-catalog"

let released: ReleasedPackages = {}

/** The community libraries built into the app, and what has been released since. */
export const releasedPackages = (): ReleasedPackages => ({ ...COMMUNITY_PACKAGES, ...released })
export const setReleasedPackages = (next: ReleasedPackages) => {
  released = next
}

/** A Tendril app build has no database: the release it is for comes in the environment (see scripts/tendril-app.ts). */
export function loadReleasedFromEnv(env = process.env) {
  if (env.TENDRIL_RELEASED_PACKAGES) setReleasedPackages(JSON.parse(env.TENDRIL_RELEASED_PACKAGES) as ReleasedPackages)
}
