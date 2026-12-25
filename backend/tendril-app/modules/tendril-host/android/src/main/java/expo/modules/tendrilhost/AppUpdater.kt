package expo.modules.tendrilhost

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val RESULT_ACTION = "in.co.tendril.preview.UPDATE_RESULT"

/**
 * Downloads a new build of this app and hands it to Android's installer. A sideloaded app can't install silently: Android
 * asks the person once, and replaces the app when they agree.
 */
class AppUpdater(private val context: Context) {
  private var onFailure: (String) -> Unit = {}

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
        PackageInstaller.STATUS_PENDING_USER_ACTION -> {
          // The installer's confirmation screen, which it hands over to be shown.
          @Suppress("DEPRECATION")
          val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
          context.startActivity(confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        PackageInstaller.STATUS_SUCCESS -> Unit
        else -> onFailure(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Android could not install the update.")
      }
    }
  }

  /** `onFailure` hears of an install that Android refused or the person turned down. */
  fun start(onFailure: (String) -> Unit) {
    this.onFailure = onFailure
    val filter = IntentFilter(RESULT_ACTION)
    if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED) else context.registerReceiver(receiver, filter)
  }

  fun stop() = runCatching { context.unregisterReceiver(receiver) }

  fun canInstall() = context.packageManager.canRequestPackageInstalls()

  /** The "install unknown apps" switch of this app, which Android keeps off until the person turns it on. */
  fun openInstallSettings() {
    context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  /** Returns once Android has the file and is asking the person; a download that doesn't match `sha256` is never handed over. */
  suspend fun install(url: String, sha256: String) = withContext(Dispatchers.IO) {
    val installer = context.packageManager.packageInstaller
    val session = installer.openSession(installer.createSession(PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)))
    try {
      val digest = MessageDigest.getInstance("SHA-256")
      val connection = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 15_000
        readTimeout = 30_000
      }
      try {
        check(connection.responseCode == 200) { "The download failed (${connection.responseCode})." }
        session.openWrite("tendril.apk", 0, connection.contentLengthLong).use { out ->
          connection.inputStream.use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
              val read = input.read(buffer)
              if (read < 0) break
              digest.update(buffer, 0, read)
              out.write(buffer, 0, read)
            }
          }
          session.fsync(out)
        }
      } finally {
        connection.disconnect()
      }
      val actual = digest.digest().joinToString("") { "%02x".format(it) }
      check(actual.equals(sha256, ignoreCase = true)) { "The download is damaged (its checksum does not match)." }
      // Mutable, because the installer adds its result to the intent.
      val result = PendingIntent.getBroadcast(context, 0, Intent(RESULT_ACTION).setPackage(context.packageName), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
      session.commit(result.intentSender)
    } catch (e: Throwable) {
      session.abandon()
      throw e
    } finally {
      session.close()
    }
  }
}
