// The packages added to the Tendril app after the built-in native catalog, held in memory because the classifier and the
// version a project asks for are read synchronously, everywhere. releases.ts fills it from the database (and a Tendril app
// build, which has no database, from TENDRIL_RELEASED_PACKAGES).

import type { ReleasedPackages } from "@app/shared/app-project/native-catalog"

let released: ReleasedPackages = {}

export const releasedPackages = (): ReleasedPackages => released
export const setReleasedPackages = (next: ReleasedPackages) => {
  released = next
}
