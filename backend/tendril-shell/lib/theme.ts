import { useColorScheme } from "react-native"

const light = { background: "#ffffff", card: "#f4f3f1", text: "#1c1c1c", muted: "#5f5e5b", accent: "#1c1c1c", onAccent: "#ffffff", border: "#e4e2de" }
const dark = { background: "#121212", card: "#1e1e1e", text: "#f5f4f2", muted: "#a3a19c", accent: "#f5f4f2", onAccent: "#121212", border: "#2c2c2c" }

export const useColors = () => (useColorScheme() === "dark" ? dark : light)
