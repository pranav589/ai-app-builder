// An app's AI runs on its backend, so there is none before one is connected. Every prompt that turns AI down says so in
// the same words, with the exact steps: "once it is connected" left people looking for what to do.

/** What the person is told to do, for a prompt to pass on. */
export const CONNECT_BACKEND_STEPS = `click **Connect Backend** at the top right of the workspace, pick Supabase and allow access (it takes a minute or two)`

/** For the planner, when its plan has AI although no backend is connected. */
export const AI_BEFORE_BACKEND_NUDGE = `That plan has AI features, but no backend is connected, so they would not exist in the app. Follow the "AI features" rule for an app with no backend, and write your whole reply again. Do not mention this note.`
