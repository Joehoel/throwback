package fyi.kuijper.throwback

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import fyi.kuijper.throwback.onedrive.TokenStore
import org.junit.Assert.*
import org.junit.Test

class TokenStoreTest {
    @Test
    fun onlyTheSameVerifiedOwnerResumesThePreviousFolder() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "test-account-${System.nanoTime()}"
        val store = TokenStore(context.getSharedPreferences(name, Context.MODE_PRIVATE))
        try {
            store.signIn("first", "a")
            store.folderId = "family"
            store.signIn("second", "a")
            assertEquals("family", store.folderId)
            store.signIn("third", "b")
            assertNull(store.folderId)
            assertEquals("b", store.ownerId)
            assertEquals("third", store.refreshToken)
            store.folderId = "other"
            store.signIn("fourth", null)
            assertNull(store.folderId)
            assertNull(store.ownerId)
            assertTrue(store.isConnected)
        } finally {
            context.deleteSharedPreferences(name)
        }
    }
}
