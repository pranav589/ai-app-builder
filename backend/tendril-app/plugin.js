// The Tendril app's own Android changes that a config plugin can make; the ones inside Expo's launcher are in patches/.
const { withGradleProperties, withMainActivity } = require("expo/config-plugins")

// One install holds every project, so a tapped notification becomes the link that opens the project it came from
// (`project` in its data: the notifications module adds it), unless that one is already on screen.
const METHODS = `
  override fun onNewIntent(intent: android.content.Intent) {
    openItsProject(intent)
    // The launcher reads the activity's intent, which is otherwise still the one that first opened the app.
    setIntent(intent)
    super.onNewIntent(intent)
  }

  private fun tapOf(intent: android.content.Intent) =
    expo.modules.notifications.service.NotificationsService.getNotificationResponseFromOpenIntent(intent)

  private fun openItsProject(intent: android.content.Intent) {
    // A push that Firebase showed itself carries its data as text instead of a response.
    val data = tapOf(intent)?.notification?.notificationRequest?.content?.body
      ?: runCatching { org.json.JSONObject(intent.extras?.getString("body") ?: "") }.getOrNull()
    val project = data?.optString("project")
    if (project.isNullOrEmpty()) return
    val path = "/api/device/" + project + "/"
    val launcher = expo.modules.devlauncher.DevLauncherController.nullableInstance ?: return
    if (launcher.manifestURL?.toString()?.contains(path) == true) return
    val url = launcher.getRecentlyOpenedApps().filter { it.url.contains(path) }.maxByOrNull { it.timestamp }?.url ?: return
    // expo-notifications tells the project that is running, which is about to be replaced: keep the tap for the new one.
    if (launcher.manifestURL != null) intent.getByteArrayExtra(RESPONSE)?.let { intent.putExtra(KEPT_TAP, it) }
    intent.data = android.net.Uri.parse("SCHEME://?__expo_url=" + android.net.Uri.encode(url))
  }

  private fun deliverKeptTap(intent: android.content.Intent) {
    val bytes = intent.getByteArrayExtra(KEPT_TAP) ?: return
    intent.removeExtra(KEPT_TAP)
    tapOf(android.content.Intent().putExtra(RESPONSE, bytes))
      ?.let { expo.modules.notifications.notifications.NotificationManager.onNotificationResponseReceived(it) }
  }

  private companion object {
    const val RESPONSE = expo.modules.notifications.service.NotificationsService.NOTIFICATION_RESPONSE_KEY
    const val KEPT_TAP = "tendrilKeptTap"
  }
`

function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) throw new Error(`MainActivity.kt changed: expected "${from}" once`)
  return source.replace(from, () => to)
}

module.exports = (config) => {
  config = withMainActivity(config, (c) => {
    let code = replaceOnce(c.modResults.contents, "super.onCreate(null)\n  }\n", `super.onCreate(null)\n  }\n${METHODS.replace("SCHEME", c.scheme)}`)
    c.modResults.contents = replaceOnce(code, "super.onCreate(null)", "intent?.let {\n      openItsProject(it)\n      deliverKeptTap(it)\n    }\n    super.onCreate(null)")
    return c
  })
  // Compressed native code: the download is about half the size.
  return withGradleProperties(config, (c) => {
    c.modResults = [...c.modResults.filter((p) => p.key !== "expo.useLegacyPackaging"), { type: "property", key: "expo.useLegacyPackaging", value: "true" }]
    return c
  })
}
