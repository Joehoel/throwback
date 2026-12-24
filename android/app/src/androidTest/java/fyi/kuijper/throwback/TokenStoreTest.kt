package fyi.kuijper.throwback

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import fyi.kuijper.throwback.onedrive.TokenStore
import fyi.kuijper.throwback.onedrive.DriveIdentity
import org.junit.Assert.*
import org.junit.Test

class TokenStoreTest {
    @Test
    fun legacyAccountWithoutVerifiedDriveMustReconnect() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "test-legacy-${System.nanoTime()}"
        val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
        try {
            prefs.edit().putString("refresh_token", "obsolete").putString("folder_id", "private").apply()
            val store = TokenStore(prefs)
            assertFalse(store.isConnected)
            assertNull(store.folderId)
            assertTrue(prefs.all.isEmpty())
        } finally {
            context.deleteSharedPreferences(name)
        }
    }

    @Test
    fun aChangedClientRequiresLoginButKeepsTheVerifiedLibrary() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "test-client-${System.nanoTime()}"
        val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
        try {
            val store = TokenStore(prefs)
            val drive = DriveIdentity("drive", "owner")
            store.connect(drive, "secret")
            store.selectFolder("photos")
            assertEquals("secret", TokenStore(prefs).refreshToken())
            prefs.edit().remove("client_id").apply()
            val legacy = TokenStore(prefs)
            if (OneDriveAuth.tv.clientId == OneDriveAuth.originalTvId) {
                assertEquals("secret", legacy.refreshToken())
                legacy.connect(drive, "rotated")
                assertEquals("rotated", TokenStore(prefs).refreshToken())
            } else {
                assertFalse(legacy.isConnected)
            }
            prefs.edit().putString("client_id", "another-client").apply()
            val migrated = TokenStore(prefs)
            assertFalse(migrated.isConnected)
            assertEquals(drive.sourceId, migrated.sourceId)
            assertEquals("photos", migrated.folderId)
            assertFalse(prefs.contains("credential"))
        } finally {
            context.deleteSharedPreferences(name)
        }
    }

    @Test
    fun onlyTheSameVerifiedOwnerResumesThePreviousFolder() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "test-account-${System.nanoTime()}"
        val store = TokenStore(context.getSharedPreferences(name, Context.MODE_PRIVATE))
        try {
            store.connect(DriveIdentity("drive", "a"), "first")
            store.selectFolder("family", "OneDrive/Familie")
            store.selectFolder("other", "OneDrive/Vakantie")
            store.selectFolder("family")
            assertEquals("OneDrive/Familie", store.folderPath("family"))
            store.connect(DriveIdentity("drive", "a"), "second")
            assertEquals("family", store.folderId)
            store.connect(DriveIdentity("drive", "b"), "third")
            assertNull(store.folderId)
            assertNull(store.folderPath("family"))
            assertEquals("b", store.identity?.ownerId)
            assertEquals("third", store.refreshToken())
            store.selectFolder("family")
            store.connect(DriveIdentity("different", "b"), "rotated")
            assertNull(store.folderId)
            store.selectFolder("other")
            store.connect(DriveIdentity("drive", null), "fourth")
            assertNull(store.folderId)
            assertNull(store.identity?.ownerId)
            assertTrue(store.isConnected)
        } finally {
            context.deleteSharedPreferences(name)
        }
    }
}
