package com.losslessplayer.android

import org.json.JSONObject

data class BridgeInsets(
    val topDp: Int,
    val rightDp: Int,
    val bottomDp: Int,
    val leftDp: Int,
) {
    fun toJson(): JSONObject =
        JSONObject()
            .put("topDp", topDp.coerceAtLeast(0))
            .put("rightDp", rightDp.coerceAtLeast(0))
            .put("bottomDp", bottomDp.coerceAtLeast(0))
            .put("leftDp", leftDp.coerceAtLeast(0))
}

data class BridgeHostContext(
    val packageName: String,
    val versionName: String,
    val versionCode: Int,
    val debugBuild: Boolean,
    val webViewVersion: String?,
    val androidSdkInt: Int,
    val deviceModel: String,
    val hostTimeMsProvider: () -> Long = { System.currentTimeMillis() },
    val insetsProvider: () -> BridgeInsets,
    val onBackStateChanged: (Boolean) -> Unit,
    val onPlaybackUnavailableReported: (String) -> Unit,
)

object BridgeContract {
    const val PROTOCOL_VERSION = 1
    const val ASSET_HOST = "appassets.androidplatform.net"
    const val TRUSTED_ASSET_ORIGIN = "https://$ASSET_HOST"
    const val ENTRY_URL = "$TRUSTED_ASSET_ORIGIN/assets/dist/index.html"
    const val BRIDGE_OBJECT_NAME = "notAndroidBridge"
    const val MAX_MESSAGE_CHARS = 16_384
    private const val MAX_REQUEST_ID_CHARS = 64

    val ALLOWED_METHODS: Set<String> = setOf(
        "ping",
        "getRuntimeInfo",
        "getPlatformCapabilities",
        "getInsets",
        "setBackState",
        "notifyPlaybackUnavailable",
    )

    fun isTrustedOrigin(origin: String?): Boolean {
        return origin == TRUSTED_ASSET_ORIGIN
    }

    fun isAllowedNavigationUrl(urlString: String?): Boolean {
        if (urlString.isNullOrBlank()) return false
        return urlString.startsWith("$TRUSTED_ASSET_ORIGIN/assets/")
    }

    fun isAllowedWebResourceUrl(urlString: String?, isForMainFrame: Boolean): Boolean {
        if (urlString.isNullOrBlank()) return false
        if (urlString.startsWith("$TRUSTED_ASSET_ORIGIN/assets/")) {
            return true
        }
        if (!isForMainFrame && (urlString.startsWith("blob:$TRUSTED_ASSET_ORIGIN/") || urlString.startsWith("data:"))) {
            return true
        }
        return false
    }

    fun handleBridgeMessage(
        rawMessage: String?,
        sourceOrigin: String?,
        isMainFrame: Boolean,
        hostContext: BridgeHostContext,
    ): String {
        if (!isTrustedOrigin(sourceOrigin)) {
            return errorResponse(
                id = "",
                code = "ORIGIN_NOT_ALLOWED",
                message = "Untrusted WebMessage origin rejected.",
            )
        }
        if (!isMainFrame) {
            return errorResponse(
                id = "",
                code = "SUBFRAME_NOT_ALLOWED",
                message = "Bridge calls are restricted to the main application frame.",
            )
        }
        if (rawMessage.isNullOrBlank() || rawMessage.length > MAX_MESSAGE_CHARS) {
            return errorResponse(
                id = "",
                code = "INVALID_MESSAGE_SIZE",
                message = "Bridge payload is empty or exceeds size limit.",
            )
        }

        val json = try {
            JSONObject(rawMessage)
        } catch (_: Exception) {
            return errorResponse(
                id = "",
                code = "MALFORMED_JSON",
                message = "Bridge payload is not valid JSON.",
            )
        }

        val requestId = json.optString("id", "").trim()
        if (requestId.isEmpty() || requestId.length > MAX_REQUEST_ID_CHARS) {
            return errorResponse(
                id = "",
                code = "INVALID_REQUEST_ID",
                message = "Missing or invalid bridge request id.",
            )
        }

        val method = json.optString("method", "").trim()
        if (!ALLOWED_METHODS.contains(method)) {
            return errorResponse(
                id = requestId,
                code = "UNSUPPORTED_METHOD",
                message = "Bridge method is not allowlisted.",
            )
        }

        val payload = json.optJSONObject("payload")

        return when (method) {
            "ping" -> successResponse(
                id = requestId,
                result = JSONObject()
                    .put("pong", true)
                    .put("protocolVersion", PROTOCOL_VERSION)
                    .put("hostTimeMs", hostContext.hostTimeMsProvider()),
            )

            "getRuntimeInfo" -> successResponse(
                id = requestId,
                result = JSONObject()
                    .put("platform", "ANDROID_NATIVE")
                    .put("packageName", hostContext.packageName)
                    .put("versionName", hostContext.versionName)
                    .put("versionCode", hostContext.versionCode)
                    .put("protocolVersion", PROTOCOL_VERSION)
                    .put("assetOrigin", TRUSTED_ASSET_ORIGIN)
                    .put("debugBuild", hostContext.debugBuild)
                    .put("webViewVersion", hostContext.webViewVersion ?: JSONObject.NULL)
                    .put("androidSdkInt", hostContext.androidSdkInt)
                    .put("deviceModel", hostContext.deviceModel),
            )

            "getPlatformCapabilities" -> successResponse(
                id = requestId,
                result = JSONObject()
                    .put("runtime", "ANDROID_NATIVE")
                    .put("protocolVersion", PROTOCOL_VERSION)
                    .put("authoritativePlaybackOwner", "android-media3-service")
                    .put("nativeAudioSupported", false)
                    .put("nativeAudioBackend", "android-media3-pending")
                    .put("nativeLibraryImportSupported", false)
                    .put("desktopMiniPlayerSupported", false)
                    .put("optionalCodecProbeSupported", false)
                    .put("connectClientSupported", false)
                    .put("safeAreaInsetsSupported", true),
            )

            "getInsets" -> successResponse(
                id = requestId,
                result = hostContext.insetsProvider().toJson(),
            )

            "setBackState" -> {
                val canGoBack = payload?.optBoolean("canGoBackInApp", false) ?: false
                hostContext.onBackStateChanged(canGoBack)
                successResponse(
                    id = requestId,
                    result = JSONObject().put("accepted", true),
                )
            }

            "notifyPlaybackUnavailable" -> {
                val reason = payload?.optString("reason", "")?.take(200).orEmpty()
                hostContext.onPlaybackUnavailableReported(reason)
                successResponse(
                    id = requestId,
                    result = JSONObject().put("acknowledged", true),
                )
            }

            else -> errorResponse(
                id = requestId,
                code = "UNSUPPORTED_METHOD",
                message = "Bridge method is not allowlisted.",
            )
        }
    }

    fun buildInsetsChangedEventJson(insets: BridgeInsets): String =
        JSONObject()
            .put("type", "host:event")
            .put("event", "insetsChanged")
            .put("payload", insets.toJson())
            .toString()

    fun buildBackPressedEventJson(): String =
        JSONObject()
            .put("type", "host:event")
            .put("event", "backPressed")
            .put("payload", JSONObject())
            .toString()

    fun buildAppLifecycleEventJson(state: String): String =
        JSONObject()
            .put("type", "host:event")
            .put("event", "appLifecycle")
            .put("payload", JSONObject().put("state", state))
            .toString()

    private fun successResponse(id: String, result: JSONObject): String =
        JSONObject()
            .put("id", id)
            .put("ok", true)
            .put("result", result)
            .toString()

    private fun errorResponse(id: String, code: String, message: String): String =
        JSONObject()
            .put("id", id)
            .put("ok", false)
            .put(
                "error",
                JSONObject()
                    .put("code", code)
                    .put("message", message),
            )
            .toString()
}
