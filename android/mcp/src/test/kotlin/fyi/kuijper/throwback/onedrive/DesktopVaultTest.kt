package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.SourceId
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import javax.crypto.AEADBadTagException

class DesktopVaultTest {
    @get:Rule val dir = TemporaryFolder()
    private val client = "00000000-0000-0000-0000-00000000000b"
    private val source = SourceId("onedrive", "owner", "drive")
    private fun password() = "synthetic passphrase".toCharArray()

    @Test fun oldDesktopGrantsWithoutAClientRequireReconfiguration() {
        val store = DesktopVault(dir.root.toPath().resolve("unused"), null)
        assertThrows(OneDriveAuth.ReauthRequired::class.java) {
            store.Grant(javax.crypto.spec.SecretKeySpec(ByteArray(16), "AES"), org.json.JSONObject())
        }
    }

    @Test fun tokensAreEncryptedAndOldProcessesCannotReinstateTheirGrant() {
        val file = dir.root.toPath().resolve("test.bin")
        val store = DesktopVault(file, client)
        val password = password()
        store.configure(source, "album", false, OneDriveAuth.desktop(client, write = false), "refresh-secret", password)
        assertTrue(password.all { it == '\u0000' })
        assertFalse(Files.readAllBytes(file).decodeToString().contains("refresh-secret"))
        assertThrows(AEADBadTagException::class.java) { store.unlock("wrong".toCharArray()) }
        assertThrows(OneDriveAuth.ReauthRequired::class.java) { DesktopVault(file, "different").unlock(password()) }
        val first = store.unlock(password())
        assertEquals(client, first.auth.clientId)
        assertEquals(source, first.id)
        assertFalse(first.images || first.auth.writable)
        first.rotate("refresh-secret", "fresh")
        first.rotate("refresh-secret", "stale")
        assertEquals("fresh", first.refreshToken())
        store.configure(source, "other", true, OneDriveAuth.desktop(client, write = true), "new", password())
        assertThrows(AEADBadTagException::class.java) { first.checkActive() }
        assertThrows(AEADBadTagException::class.java) { first.rotate("fresh", "old") }
        val second = store.unlock(password())
        assertEquals("other", second.root)
        assertTrue(second.images && second.auth.writable)
        assertEquals("new", second.refreshToken())
        store.disconnect()
        assertThrows(NoSuchFileException::class.java) { second.rotate("new", "stale") }
        assertFalse(Files.exists(file))
    }
}
