export type DesignPreset = {
  id: string
  name: string
  mode: "light" | "dark"
  /** One line the preset picker reads to match a preset to a user's prompt. */
  bestFor: string
  /** The full design.md, injected as the project's design system. */
  md: string
}
