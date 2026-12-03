// A rough price for a build before it starts, shown at plan approval. The range comes from a handful of early builds
// (about 3 to 7 credits per screen), so revisit it once there is more usage data. The real charge is what the run costs.
const CREDITS_PER_SCREEN = { low: 3, high: 7 }

export function estimateBuildCredits(screens: number): { low: number; high: number } {
  const n = Math.max(1, Math.floor(screens))
  return { low: n * CREDITS_PER_SCREEN.low, high: n * CREDITS_PER_SCREEN.high }
}
