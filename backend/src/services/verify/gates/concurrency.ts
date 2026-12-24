// How many checks each heavy gate (tsc, render, responsive) runs at once. Different changes already overlap across
// gates (one in tsc while another renders); this is the width inside each gate. Each extra slot is another warm
// checker thread, render process and browser page, so memory sets the limit: 2 fits the 3.7 GB VPS next to two
// live Metros. Set VERIFY_CONCURRENCY higher on a bigger machine.

export const gateConcurrency = () => Math.max(1, Math.min(8, Number(process.env.VERIFY_CONCURRENCY) || 2))
