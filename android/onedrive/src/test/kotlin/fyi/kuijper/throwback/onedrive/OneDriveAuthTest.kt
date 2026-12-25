package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.engine.Failure
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class OneDriveAuthTest {
    private val code = OneDriveAuth.DeviceCode("device", "USER", "https://example.invalid", intervalSeconds = 5, expiresInSeconds = 60)

    @Test fun signInSurvivesABriefOutageWhileTheCodeIsStillValid() = runTest {
        val replies = ArrayDeque(listOf(
            { JSONObject("""{"error":"authorization_pending"}""") },
            { throw IOException() },
            { throw GraphFailure(503) },
            { JSONObject("""{"access_token":"token"}""") },
        ))
        assertEquals("token", OneDriveAuth.tv.poll(code) { replies.removeFirst()() }.accessToken)
        // Back off after each failure: 5, 5, 10 and 15 seconds.
        assertEquals(35_000L, currentTime)
    }

    @Test fun anOutageEndsWithTheCodeAndADefiniteRefusalAtOnce() = runTest {
        val expired = runCatching { OneDriveAuth.tv.poll(code) { throw IOException() } }.exceptionOrNull()
        assertEquals(Failure.CodeExpired, (expired as OneDriveAuth.LoginFailed).reason)
        assertEquals(60_000L, currentTime)
        val refused = runCatching {
            OneDriveAuth.tv.poll(code) { throw OneDriveAuth.LoginFailed("access_denied") }
        }.exceptionOrNull()
        assertEquals(Failure.Declined, (refused as OneDriveAuth.LoginFailed).reason)
        assertEquals(65_000L, currentTime)
    }

    @Test fun desktopWriteRequiresAnExplicitChoiceAndItsOwnRegistration() {
        val desktop = "00000000-0000-0000-0000-00000000000a"
        val read = OneDriveAuth.desktop(desktop.uppercase(), write = false)
        val write = OneDriveAuth.desktop(desktop, write = true)
        assertEquals("Files.Read offline_access", OneDriveAuth.tv.scope)
        assertEquals(OneDriveAuth.tv.scope, read.scope)
        assertEquals("Files.ReadWrite offline_access", write.scope)
        assertEquals(desktop, read.clientId)
        assertEquals(read.clientId, write.clientId)
        for (invalid in listOf(OneDriveAuth.tv.clientId, OneDriveAuth.originalTvId, "", "invalid")) {
            assertThrows(IllegalArgumentException::class.java) { OneDriveAuth.desktop(invalid, write = true) }
        }
    }
}
