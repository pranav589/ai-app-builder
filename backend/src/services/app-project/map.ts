// The map module ("map/index.tsx"), an optional platform file: shared/app-project/prune.ts drops it from an app that
// doesn't use it. No map here needs a key: Android draws OpenStreetMap's streets with MapLibre (from OpenFreeMap, which is
// free and asks for none), iPhone uses Apple Maps. Expo Go has no MapLibre, so an Android phone opens such an app in the
// Tendril app; the preview draws it with MapLibre's browser build (frontend/preview-runtime/shims/map.tsx).

import { MAP_PATH } from "@app/shared/app-project/map"

export { MAP_PATH }

export const MAP_SOURCE = `// Platform module: the map. Import, never rewrite.
import { Ionicons } from "@expo/vector-icons"
import { useEffect, useRef, useState, type ComponentProps } from "react"
import { Platform, Text, View } from "react-native"
import type { CameraRef } from "@maplibre/maplibre-react-native"
import type AppleMapView from "react-native-maps"
import { useTheme } from "@/theme"

// #region props
/** The shape of a "location" field, so a record's location goes in as it is. */
export type MapPoint = { lat: number; lng: number }
export type MapMarker = MapPoint & {
  /** The record's id. A marker whose point changes moves. */
  id: string
  /** What the place is called. Read aloud, and shown over the pin when it is tapped and has no onPress. */
  title: string
  /** An Ionicons name; "location" when left out. */
  icon?: ComponentProps<typeof Ionicons>["name"]
  tone?: "primary" | "accent" | "success" | "warning" | "danger"
  onPress?: () => void
}
export type MapViewProps = {
  markers?: MapMarker[]
  /** A line through these points, in order. */
  route?: MapPoint[]
  /** The person's own position (from expo-location), as a blue dot. */
  me?: MapPoint
  /** Where the map looks; it glides there when this changes. Left out, it shows all markers and the route, and again when one moves out of view. */
  center?: MapPoint
  /** With center: 4 a country, 11 a city, 14 a neighbourhood (the default), 16 a street. */
  zoom?: number
  /** A tap on the map itself, not on a marker. */
  onPress?: (at: MapPoint) => void
  /** How much of the map is under something floating over it, in points. */
  inset?: { top?: number; bottom?: number }
  /** A map this tall with rounded corners, for a scrolling screen; it doesn't move under the finger, so the page still scrolls. Left out, it fills the View around it, which needs flex: 1. */
  height?: number
}
// MapView(props: MapViewProps)
// #endregion props

/** The free map's looks. An update of the app (no new build) is enough to point these at another server. */
const STYLES = { light: "https://tiles.openfreemap.org/styles/liberty", dark: "https://tiles.openfreemap.org/styles/fiord" }

declare const document: unknown
// The browser preview plays an iPhone, and has no Apple Maps.
const isApple = Platform.OS === "ios" && typeof document === "undefined"
// Only the one this phone uses: MapLibre's code stops an app that runs in Expo Go.
const maplibre = isApple ? null : (require("@maplibre/maplibre-react-native") as typeof import("@maplibre/maplibre-react-native"))
const apple = isApple ? (require("react-native-maps") as typeof import("react-native-maps")) : null

const PIN = 36
const STEM = 8
const GLIDE_MS = 600
/** From the edge of the map to the outermost marker; less on a map with a height, which would have no room left. */
const EDGE = 56
const SMALL_EDGE = 20

type Look = { center: MapPoint; zoom: number } | { west: number; south: number; east: number; north: number }

function lookOf({ markers = [], route = [], me, center, zoom = 14 }: MapViewProps): Look {
  if (center) return { center, zoom }
  const shown = [...markers, ...route]
  const points = shown.length || !me ? shown : [me]
  if (!points.length) return { center: { lat: 20, lng: 0 }, zoom: 1 }
  const lats = points.map((p) => p.lat)
  const lngs = points.map((p) => p.lng)
  const look = { west: Math.min(...lngs), south: Math.min(...lats), east: Math.max(...lngs), north: Math.max(...lats) }
  return look.east - look.west < 0.0005 && look.north - look.south < 0.0005 ? { center: points[0], zoom } : look
}

/** Changes when the map should look elsewhere: a new center, or other places. Not when a marker moves, which would pull the map away from the person. */
function lookKey({ markers = [], route = [], me, center, zoom = 14 }: MapViewProps): string {
  if (center) return [center.lat, center.lng, zoom].join()
  return [...markers.map((m) => m.id).sort(), route.length, !markers.length && !route.length && !!me].join()
}

/** Whether something has moved out of what the map was showing, past the room left around it. */
function leaves(shown: Look, next: Look): boolean {
  const around = (p: MapPoint, by: number) => ({ west: p.lng - by, east: p.lng + by, south: p.lat - by, north: p.lat + by })
  const from = "center" in shown ? around(shown.center, 150 / 2 ** shown.zoom) : shown
  const to = "center" in next ? around(next.center, 0) : next
  const x = (from.east - from.west) * 0.1
  const y = (from.north - from.south) * 0.1
  return to.west < from.west - x || to.east > from.east + x || to.south < from.south - y || to.north > from.north + y
}

/** Moves the map when it should look elsewhere, not for the first look: the map opens on that one. */
function useNewLook(key: string, look: Look, move: () => void) {
  const last = useRef({ key, look })
  useEffect(() => {
    if (last.current.key === key && !leaves(last.current.look, look)) return
    last.current = { key, look }
    move()
  })
}

function Pin({ marker }: { marker: MapMarker }) {
  const t = useTheme()
  const tone = marker.tone ?? "primary"
  const color = t.colors[tone]
  const on = tone === "primary" ? t.colors.onPrimary : tone === "accent" ? t.colors.onAccent : "#fff"
  return (
    <View style={{ alignItems: "center" }}>
      <View style={{ width: PIN, height: PIN, borderRadius: PIN / 2, borderWidth: 2, borderColor: "#fff", backgroundColor: color, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={marker.icon ?? "location"} size={18} color={on} />
      </View>
      <View style={{ width: 3, height: STEM, backgroundColor: color, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 }} />
    </View>
  )
}

const Me = () => <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 3, borderColor: "#fff", backgroundColor: "#2f7cf6" }} />

function FreeMap(props: MapViewProps) {
  const t = useTheme()
  const camera = useRef<CameraRef>(null)
  const [named, setNamed] = useState<string | null>(null)
  const { markers = [], route = [], me, onPress, inset, height } = props
  const look = lookOf(props)
  const moves = height === undefined
  const edge = moves ? EDGE : SMALL_EDGE
  const padding = { top: edge + PIN + STEM + (inset?.top ?? 0), bottom: edge + (inset?.bottom ?? 0), left: edge, right: edge }
  useNewLook(lookKey(props), look, () => {
    if ("center" in look) camera.current?.easeTo({ center: [look.center.lng, look.center.lat], zoom: look.zoom, duration: GLIDE_MS })
    else camera.current?.fitBounds([look.west, look.south, look.east, look.north], { padding, duration: GLIDE_MS, easing: "ease" })
  })
  if (!maplibre) return null
  const { Camera, GeoJSONSource, Layer, Map: Canvas, Marker } = maplibre
  return (
    <Canvas
      style={{ flex: 1 }}
      mapStyle={t.dark ? STYLES.dark : STYLES.light}
      // The default kind of view ignores rounded corners.
      androidView={moves ? "surface" : "texture"}
      logo={false}
      compass={false}
      attributionPosition={{ bottom: 8 + (inset?.bottom ?? 0), right: 8 }}
      dragPan={moves}
      touchZoom={moves}
      touchRotate={false}
      touchPitch={false}
      onPress={(e) => {
        setNamed(null)
        const [lng, lat] = e.nativeEvent.lngLat
        onPress?.({ lat, lng })
      }}
    >
      <Camera ref={camera} initialViewState={"center" in look ? { center: [look.center.lng, look.center.lat], zoom: look.zoom } : { bounds: [look.west, look.south, look.east, look.north], padding }} />
      {route.length > 1 ? (
        <GeoJSONSource id="route" data={{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route.map((p) => [p.lng, p.lat]) } }}>
          <Layer id="route-line" type="line" layout={{ "line-cap": "round", "line-join": "round" }} paint={{ "line-color": t.colors.primary, "line-width": 5 }} />
        </GeoJSONSource>
      ) : null}
      {me ? (
        <Marker id="me" lngLat={[me.lng, me.lat]}>
          <Me />
        </Marker>
      ) : null}
      {markers.map((m, i) => (
        <Marker
          key={m.id}
          id={m.id}
          lngLat={[m.lng, m.lat]}
          anchor="bottom"
          // Left to itself, which of two pins at one place is on top differs per phone.
          style={{ zIndex: named === m.id ? markers.length + 1 : i + 1 }}
          accessibilityLabel={m.title}
          // A Pressable inside gets no touches: the map takes them, and tells the marker. The event then goes on to the map's onPress.
          onPress={(e) => {
            e.stopPropagation()
            if (m.onPress) m.onPress()
            else setNamed(named === m.id ? null : m.id)
          }}
        >
          <View style={{ alignItems: "center" }}>
            {named === m.id ? (
              <View style={{ maxWidth: 200, marginBottom: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
                <Text numberOfLines={2} style={{ fontSize: 13, fontWeight: "600", color: t.colors.text }}>{m.title}</Text>
              </View>
            ) : null}
            <Pin marker={m} />
          </View>
        </Marker>
      ))}
    </Canvas>
  )
}

const at = (p: MapPoint) => ({ latitude: p.lat, longitude: p.lng })

/** Apple's map takes the degrees it shows, not a zoom level. */
function regionOf(look: Look) {
  if ("center" in look) {
    const delta = Math.min(150, 550 / 2 ** look.zoom)
    return { ...at(look.center), latitudeDelta: delta, longitudeDelta: delta }
  }
  return {
    latitude: (look.north + look.south) / 2,
    longitude: (look.east + look.west) / 2,
    latitudeDelta: Math.min(150, (look.north - look.south) * 1.5 + 0.002),
    longitudeDelta: Math.min(300, (look.east - look.west) * 1.5 + 0.002),
  }
}

function AppleMap(props: MapViewProps) {
  const t = useTheme()
  const map = useRef<AppleMapView>(null)
  const { markers = [], route = [], me, onPress, inset, height } = props
  const look = lookOf(props)
  useNewLook(lookKey(props), look, () => map.current?.animateToRegion(regionOf(look), GLIDE_MS))
  if (!apple) return null
  const { default: Canvas, Marker, Polyline } = apple
  const moves = height === undefined
  return (
    <Canvas
      ref={map}
      style={{ flex: 1 }}
      initialRegion={regionOf(look)}
      userInterfaceStyle={t.dark ? "dark" : "light"}
      mapPadding={{ top: inset?.top ?? 0, bottom: inset?.bottom ?? 0, left: 0, right: 0 }}
      scrollEnabled={moves}
      zoomEnabled={moves}
      rotateEnabled={false}
      pitchEnabled={false}
      onPress={(e) => {
        if (e.nativeEvent.action === "marker-press") return
        const { latitude, longitude } = e.nativeEvent.coordinate
        onPress?.({ lat: latitude, lng: longitude })
      }}
    >
      {route.length > 1 ? <Polyline coordinates={route.map(at)} strokeColor={t.colors.primary} strokeWidth={5} /> : null}
      {me ? (
        <Marker coordinate={at(me)}>
          <Me />
        </Marker>
      ) : null}
      {markers.map((m) => (
        <Marker key={m.id} coordinate={at(m)} centerOffset={{ x: 0, y: -(PIN + STEM) / 2 }} title={m.onPress ? undefined : m.title} accessibilityLabel={m.title} onPress={m.onPress}>
          <Pin marker={m} />
        </Marker>
      ))}
    </Canvas>
  )
}

// Not "Map": a file that uses JavaScript's own Map would get this one, as missing imports are added by name.
export function MapView(props: MapViewProps) {
  const t = useTheme()
  const { height } = props
  return (
    <View style={height === undefined ? { flex: 1 } : { height, borderRadius: t.radius.lg, overflow: "hidden" }}>
      {isApple ? <AppleMap {...props} /> : <FreeMap {...props} />}
    </View>
  )
}
`
