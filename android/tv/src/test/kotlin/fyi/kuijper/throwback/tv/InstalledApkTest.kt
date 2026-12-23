package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.APP_ID
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path

class InstalledApkTest {
    private val system = "package:/system/framework/framework-res.apk=android\n"
    private val path = "/data/app/~~abc==/$APP_ID-123==/base.apk"
    private val app = "package:$path=$APP_ID\n"
    private val end = "throwback-list-complete\n"

    @Test fun onlyACompleteListingCanProveAbsence() {
        val listing = system + "package:/data/fixture.apk=$APP_ID.fixture\n" + end
        assertNull(inspectInstalled({ listing }) { _, _ -> error("Do not read other apps") })
        for (invalid in listOf(
            "", end, system, app + end, system + app, system + "Failure\n" + end,
            system + app + app + end, system + "package:null=$APP_ID\n" + end,
            system + "package:relative.apk=$APP_ID\n" + end, system + "package:/data/../file.apk=$APP_ID\n" + end,
            system + "package:/data/other.apk=$APP_ID extra\n" + end,
        )) {
            val error = assertThrows(TvFailure::class.java) {
                inspectInstalled({ invalid }) { _, _ -> throw AssertionError("Unexpected pull") }
            }
            assertEquals(invalid, "inspection_failed", error.code)
        }
    }

    @Test fun failedOrInvalidPullStopsInspectionAndDeletesTheTemporaryFile() {
        for (failTransfer in listOf(true, false)) {
            lateinit var temp: Path
            val error = assertThrows(TvFailure::class.java) {
                inspectInstalled({ system + app + end }) { remote, local ->
                    assertEquals(path, remote)
                    temp = local
                    Files.writeString(local, "partial")
                    if (failTransfer) throw IOException("Disconnected")
                }
            }
            assertEquals("inspection_failed", error.code)
            assertFalse(Files.exists(temp))
        }
    }

    @Test fun failedPackageManagerCannotBeMistakenForAnEmptyTV() {
        val error = assertThrows(TvFailure::class.java) {
            inspectInstalled({ throw IOException("pm failed") }) { _, _ -> throw AssertionError("Unexpected pull") }
        }
        assertEquals("inspection_failed", error.code)
    }
}
