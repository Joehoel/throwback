package fyi.kuijper.throwback.onedrive

import org.junit.Assert.*
import org.junit.Test

class OneDriveAuthTest {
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
