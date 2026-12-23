import { CameraView, useCameraPermissions } from "expo-camera"
import { useRouter } from "expo-router"
import { useRef } from "react"
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { projectUrl } from "@/lib/host"
import { openProject } from "@/lib/open"
import { useColors } from "@/lib/theme"

export default function Scan() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  // One scan fires many events before the screen is gone.
  const handled = useRef(false)

  function onScanned(data: string) {
    if (handled.current) return
    handled.current = true
    const url = projectUrl(data)
    if (!url) {
      Alert.alert("That isn't a Tendril QR code", "Scan the QR code in Tendril's Open on your phone dialog.", [{ text: "OK", onPress: () => (handled.current = false) }])
      return
    }
    openProject(url, () => router.replace("/settings")).then(
      (opened) => {
        if (!opened) handled.current = false
      },
      () => {
        Alert.alert("This app couldn't be opened", "Open the project in Tendril on your computer, then scan its QR code again.", [{ text: "OK", onPress: () => (handled.current = false) }])
      }
    )
  }

  if (!permission?.granted) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <Text style={[styles.text, { color: colors.text }]}>Tendril needs the camera to scan the QR code.</Text>
        <Pressable accessibilityRole="button" onPress={permission?.canAskAgain === false ? () => Linking.openSettings() : requestPermission} style={[styles.button, { backgroundColor: colors.accent }]}>
          <Text style={{ color: colors.onAccent, fontSize: 16, fontWeight: "600" }}>{permission?.canAskAgain === false ? "Open settings" : "Allow camera"}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.back()}>
          <Text style={{ color: colors.muted, fontSize: 16 }}>Back</Text>
        </Pressable>
      </View>
    )
  }

  return (
    <View style={styles.fill}>
      <CameraView style={styles.fill} barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => onScanned(data)} />
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.back()} style={[styles.close, { top: insets.top + 12 }]}>
        <Text style={styles.closeLabel}>Close</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: "#000000" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 20, padding: 32 },
  text: { fontSize: 18, textAlign: "center", lineHeight: 26 },
  button: { borderRadius: 14, paddingVertical: 14, paddingHorizontal: 28 },
  close: { position: "absolute", left: 20, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 20, paddingVertical: 8, paddingHorizontal: 16 },
  closeLabel: { color: "#ffffff", fontSize: 16 },
})
