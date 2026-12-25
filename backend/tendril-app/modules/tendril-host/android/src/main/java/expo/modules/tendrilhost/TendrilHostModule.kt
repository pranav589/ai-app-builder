package expo.modules.tendrilhost

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import expo.modules.devlauncher.DevLauncherController
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Same as `scheme` in device/tendril-app.ts. */
private const val LAUNCH_SCHEME = "tendril"

/** The home screen opens when the app does, so it is not one of the projects people opened. */
private const val SHELL_PATH = "/api/device/tendril-shell/"

/**
 * What the home screen (backend/tendril-shell) and the projects can ask of the app: the only bridge between the
 * JavaScript and the dev launcher, so the screens built on it need no new APK. Keep it small and stable.
 */
class TendrilHostModule : Module() {
  private val launcher get() = DevLauncherController.instance
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val updater by lazy { AppUpdater(context.applicationContext) }

  override fun definition() = ModuleDefinition {
    Name("TendrilHost")
    Events("updateFailed")

    OnCreate { updater.start { message -> sendEvent("updateFailed", mapOf("message" to message)) } }
    OnDestroy { updater.stop() }

    // Sends the app its own launch link, the way a scanned QR code does. Calling the launcher directly from the home
    // screen leaves its activity blank: the link goes through the activity hand-over the launcher already does right.
    Function("open") { url: String ->
      val link = Uri.parse("$LAUNCH_SCHEME://?__expo_url=" + Uri.encode(url))
      context.startActivity(Intent(Intent.ACTION_VIEW, link).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    // Back to the launcher, which opens the home screen again.
    AsyncFunction("goHome") {
      launcher.navigateToLauncher()
    }.runOnQueue(Queues.MAIN)

    Function("recentApps") {
      launcher.getRecentlyOpenedApps()
        .filter { !it.url.contains(SHELL_PATH) }
        .map { mapOf("name" to it.name, "url" to it.url, "timestamp" to it.timestamp) }
    }

    Function("clearRecentApps") {
      launcher.clearRecentlyOpenedApps()
    }

    // Where this build was told to find its home screen, which is also where the server that made it is.
    Function("shellUrl") {
      context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData?.getString("TENDRIL_SHELL_URL")
    }

    Function("canInstallUpdates") { updater.canInstall() }
    Function("openInstallSettings") { updater.openInstallSettings() }
    // Rejects when the download fails or doesn't match; otherwise Android is asking the person (a failure after that arrives as updateFailed).
    AsyncFunction("installUpdate") Coroutine { url: String, sha256: String -> updater.install(url, sha256) }
  }
}
