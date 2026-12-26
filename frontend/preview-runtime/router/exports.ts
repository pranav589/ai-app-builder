// What `import … from "expo-router"` gives app code in the preview: expo-router itself, with the navigators drawn
// for the phone being shown (stack.tsx, tabs.tsx).

import * as ExpoRouter from "expo-router"
import { Drawer } from "expo-router/drawer"

import { lateModules } from "../modules"
import * as native from "../shims/native"
import { PreviewStack } from "./stack"
import { NativeTabs, PreviewTabs } from "./tabs"

lateModules["expo-router"] = { ...ExpoRouter, __esModule: true, Stack: PreviewStack, Tabs: PreviewTabs, SplashScreen: native.SplashScreen, default: ExpoRouter.router }
lateModules["expo-router/native-tabs"] = { __esModule: true, NativeTabs, default: NativeTabs }
lateModules["expo-router/unstable-native-tabs"] = lateModules["expo-router/native-tabs"]
// The web drawer is CSS-animated, with nothing native to stand in for.
lateModules["expo-router/drawer"] = { __esModule: true, Drawer, default: Drawer }
