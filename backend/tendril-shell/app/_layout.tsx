import { Stack } from "expo-router"
import { StatusBar } from "expo-status-bar"

import { useColors } from "@/lib/theme"

export default function Layout() {
  const colors = useColors()
  return (
    <>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
    </>
  )
}
