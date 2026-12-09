// Whether there is room to start a Metro or an `expo export`: a Metro's first bundle peaks at about 0.9 GB and an
// export at about 0.8 GB (measured 2026-12-09), so with less free than this, starting one swaps the server or gets
// something killed. process.availableMemory() also respects a container's or cgroup's memory limit on Linux.
const MIN_FREE_MB = Math.max(0, Number(process.env.DEVICE_MIN_FREE_MB) || 1024)

export const freeMemoryMb = () => Math.round(process.availableMemory() / 1048576)

export const hasHeadroom = () => freeMemoryMb() >= MIN_FREE_MB
