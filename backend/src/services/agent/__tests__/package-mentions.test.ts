import { describe, expect, it } from "vitest"

import { packagesInMessage } from "../package-mentions"

describe("packagesInMessage", () => {
  it("finds an npm link", () => {
    expect(packagesInMessage("Can you use https://www.npmjs.com/package/react-native-root-toast for the toasts?")).toEqual(["react-native-root-toast"])
    expect(packagesInMessage("see npmjs.com/package/@scope/pkg please")).toEqual(["@scope/pkg"])
  })

  it("finds the names after an install command, with versions and flags", () => {
    expect(packagesInMessage("run npm install date-fns@4 dayjs --save")).toEqual(["date-fns@4", "dayjs"])
    expect(packagesInMessage("yarn add @scope/pkg")).toEqual(["@scope/pkg"])
  })

  it("finds nothing in an ordinary message", () => {
    expect(packagesInMessage("make the header bigger and install nothing")).toEqual([])
    expect(packagesInMessage("")).toEqual([])
  })
})

describe("packagesInMessage in plain words", () => {
  it("finds a clearly named package after a using-word", () => {
    expect(packagesInMessage("Show the dates as relative time using date-fns")).toEqual(["date-fns"])
  })
  it("needs a library word for a plain name", () => {
    expect(packagesInMessage("format it with dayjs library")).toEqual(["dayjs"])
    expect(packagesInMessage("use a bigger font with state")).toEqual([])
  })
  it("doesn't take a sentence's full stop for a dotted name", () => {
    expect(packagesInMessage("Book it and pay for the booking with payments. Keep the rest.")).toEqual([])
    expect(packagesInMessage("Format dates using date-fns.")).toEqual(["date-fns"])
  })
})

describe("packagesInMessage install commands in a sentence", () => {
  it("stops at the first ordinary word", () => {
    expect(packagesInMessage('npm install this-package-xyz and also make the title say "My Habits"')).toEqual(["this-package-xyz"])
    expect(packagesInMessage("npm i dayjs lodash then use them")).toEqual(["dayjs", "lodash"])
  })
})
