// Camera, video and map packages as the web preview runs them. A browser has no matching native view, so each one
// draws a labelled placeholder in the same box; the APIs around it resolve as granted or do nothing, so a screen's
// logic runs unchanged. The real thing shows on a phone.

import * as React from "react"
import * as RN from "react-native-web"

type Style = React.ComponentProps<typeof RN.View>["style"]

function Placeholder({ label, style, children }: { label: string; style?: Style; children?: React.ReactNode }) {
  return (
    <RN.View style={[{ alignItems: "center", justifyContent: "center", backgroundColor: "#1c1c1e", overflow: "hidden", minHeight: 120 }, style]}>
      <RN.Text style={{ color: "#fff", opacity: 0.7, fontSize: 13, textAlign: "center", padding: 12 }}>{label}</RN.Text>
      {children}
    </RN.View>
  )
}

const granted = { status: "granted", granted: true, canAskAgain: true, expires: "never" }
const requestGranted = async () => granted

// ---------------------------------------------------------------- expo-camera

const CameraView = React.forwardRef<unknown, { style?: Style; children?: React.ReactNode }>(function CameraView({ style, children }, ref) {
  React.useImperativeHandle(ref, () => ({
    takePictureAsync: async () => ({ uri: "", width: 0, height: 0 }),
    recordAsync: async () => ({ uri: "" }),
    stopRecording() {},
  }))
  return <Placeholder label="Camera: available on your phone" style={style}>{children}</Placeholder>
})

export const Camera = {
  CameraView,
  useCameraPermissions: () => [granted, requestGranted],
  useMicrophonePermissions: () => [granted, requestGranted],
  requestCameraPermissionsAsync: requestGranted,
  requestMicrophonePermissionsAsync: requestGranted,
  getCameraPermissionsAsync: requestGranted,
  getMicrophonePermissionsAsync: requestGranted,
}

// ---------------------------------------------------------------- expo-video

function makePlayer() {
  return { playing: false, loop: false, muted: false, volume: 1, currentTime: 0, play() {}, pause() {}, replace() {}, seekBy() {}, release() {}, addListener: () => ({ remove() {} }) }
}

export const Video = {
  useVideoPlayer: (_source: unknown, setup?: (player: ReturnType<typeof makePlayer>) => void) => {
    const [player] = React.useState(makePlayer)
    React.useEffect(() => setup?.(player), []) // eslint-disable-line react-hooks/exhaustive-deps -- like the real hook, setup runs once
    return player
  },
  VideoView: ({ style }: { style?: Style }) => <Placeholder label="Video: available on your phone" style={style} />,
}

// ---------------------------------------------------------------- react-native-maps (apps made before @/map)

const MapView = ({ style, children }: { style?: Style; children?: React.ReactNode }) => <Placeholder label="Map: available on your phone" style={style}>{children}</Placeholder>
const Nothing = () => null

export const Maps = {
  default: MapView,
  MapView,
  Marker: Nothing,
  Callout: Nothing,
  Polyline: Nothing,
  Polygon: Nothing,
  Circle: Nothing,
  PROVIDER_DEFAULT: null,
  PROVIDER_GOOGLE: "google",
}
