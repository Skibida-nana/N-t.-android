package com.losslessplayer.android

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeContractTest {

    private var lastBackState: Boolean? = null
    private var lastUnavailableReason: String? = null

    private fun createHostContext(): BridgeHostContext =
        BridgeHostContext(
            packageName = "com.losslessplayer.android.debug",
            versionName = "0.1.0-shell.8.1.2-debug",
            versionCode = 1,
            debugBuild = true,
            webViewVersion = "131.0.0.0",
            androidSdkInt = 35,
            deviceModel = "Google Pixel",
            hostTimeMsProvider = { 1_733_220_000_000L },
            insetsProvider = { BridgeInsets(topDp = 28, rightDp = 0, bottomDp = 16, leftDp = 0) },
            onBackStateChanged = { lastBackState = it },
            onPlaybackUnavailableReported = { lastUnavailableReason = it },
        )

    @Test
    fun pingReturnsPongForTrustedMainFrameOrigin() {
        val responseJson = BridgeContract.handleBridgeMessage(
            rawMessage = """{"id":"req_1","method":"ping"}""",
            sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
            isMainFrame = true,
            hostContext = createHostContext(),
        )
        val parsed = JSONObject(responseJson)
        assertEquals("req_1", parsed.getString("id"))
        assertTrue(parsed.getBoolean("ok"))
        val result = parsed.getJSONObject("result")
        assertTrue(result.getBoolean("pong"))
        assertEquals(BridgeContract.PROTOCOL_VERSION, result.getInt("protocolVersion"))
    }

    @Test
    fun getRuntimeInfoAndCapabilitiesExposeTruthfulAndroidShellState() {
        val runtimeJson = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = """{"id":"req_2","method":"getRuntimeInfo"}""",
                sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
                isMainFrame = true,
                hostContext = createHostContext(),
            ),
        )
        assertTrue(runtimeJson.getBoolean("ok"))
        val runtime = runtimeJson.getJSONObject("result")
        assertEquals("ANDROID_NATIVE", runtime.getString("platform"))
        assertEquals(BridgeContract.TRUSTED_ASSET_ORIGIN, runtime.getString("assetOrigin"))

        val capJson = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = """{"id":"req_3","method":"getPlatformCapabilities"}""",
                sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
                isMainFrame = true,
                hostContext = createHostContext(),
            ),
        )
        assertTrue(capJson.getBoolean("ok"))
        val cap = capJson.getJSONObject("result")
        assertEquals("android-media3-service", cap.getString("authoritativePlaybackOwner"))
        assertFalse(cap.getBoolean("nativeAudioSupported"))
        assertFalse(cap.getBoolean("nativeLibraryImportSupported"))
        assertFalse(cap.getBoolean("desktopMiniPlayerSupported"))
    }

    @Test
    fun setBackStateAndPlaybackUnavailableUpdateHostCallbacks() {
        val backRes = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = """{"id":"req_4","method":"setBackState","payload":{"canGoBackInApp":true}}""",
                sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
                isMainFrame = true,
                hostContext = createHostContext(),
            ),
        )
        assertTrue(backRes.getBoolean("ok"))
        assertEquals(true, lastBackState)

        val playRes = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = """{"id":"req_5","method":"notifyPlaybackUnavailable","payload":{"reason":"Media3 pending 8.1.3"}}""",
                sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
                isMainFrame = true,
                hostContext = createHostContext(),
            ),
        )
        assertTrue(playRes.getBoolean("ok"))
        assertEquals("Media3 pending 8.1.3", lastUnavailableReason)
    }

    @Test
    fun rejectsUntrustedOriginSubframeMalformedJsonAndUnsupportedMethod() {
        val badOrigin = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = """{"id":"r1","method":"ping"}""",
                sourceOrigin = "https://evil.example",
                isMainFrame = true,
                hostContext = createHostContext(),
            ),
        )
        assertFalse(badOrigin.getBoolean("ok"))
        assertEquals("ORIGIN_NOT_ALLOWED", badOrigin.getJSONObject("error").getString("code"))

        val badFrame = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = """{"id":"r2","method":"ping"}""",
                sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
                isMainFrame = false,
                hostContext = createHostContext(),
            ),
        )
        assertFalse(badFrame.getBoolean("ok"))
        assertEquals("SUBFRAME_NOT_ALLOWED", badFrame.getJSONObject("error").getString("code"))

        val badMethod = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = """{"id":"r3","method":"execShellCommand"}""",
                sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
                isMainFrame = true,
                hostContext = createHostContext(),
            ),
        )
        assertFalse(badMethod.getBoolean("ok"))
        assertEquals("UNSUPPORTED_METHOD", badMethod.getJSONObject("error").getString("code"))

        val oversized = JSONObject(
            BridgeContract.handleBridgeMessage(
                rawMessage = "x".repeat(BridgeContract.MAX_MESSAGE_CHARS + 1),
                sourceOrigin = BridgeContract.TRUSTED_ASSET_ORIGIN,
                isMainFrame = true,
                hostContext = createHostContext(),
            ),
        )
        assertFalse(oversized.getBoolean("ok"))
        assertEquals("INVALID_MESSAGE_SIZE", oversized.getJSONObject("error").getString("code"))
    }

    @Test
    fun navigationAndResourcePolicyRejectsExternalAndFileUrls() {
        assertTrue(BridgeContract.isAllowedNavigationUrl("https://appassets.androidplatform.net/assets/dist/index.html"))
        assertFalse(BridgeContract.isAllowedNavigationUrl("file:///android_asset/dist/index.html"))
        assertFalse(BridgeContract.isAllowedNavigationUrl("https://example.com/"))
        assertFalse(BridgeContract.isAllowedNavigationUrl("javascript:alert(1)"))

        assertTrue(BridgeContract.isAllowedWebResourceUrl("https://appassets.androidplatform.net/assets/dist/assets/index.js", false))
        assertTrue(BridgeContract.isAllowedWebResourceUrl("data:image/png;base64,AAAA", false))
        assertFalse(BridgeContract.isAllowedWebResourceUrl("data:text/html,<script>alert(1)</script>", true))
        assertFalse(BridgeContract.isAllowedWebResourceUrl("https://fonts.googleapis.com/css", false))
    }
}
