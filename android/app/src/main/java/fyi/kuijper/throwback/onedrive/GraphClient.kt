package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.FolderSuggestion
import fyi.kuijper.throwback.engine.Folder
import fyi.kuijper.throwback.engine.FolderBrowser
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException

/**
 * Microsoft Graph access for the folder picker: reads a folder's subfolders. Transport (token,
 * retry, error translation, pagination) lives in [GraphHttp]; here we only know paths + `$select`.
 */
internal class GraphClient(private val http: GraphHttp) : FolderBrowser {
    override val name = "OneDrive"

    override suspend fun suggestions() = coroutineScope {
        val camera = async { suggestion("cameraroll", "Camera-album") }
        val photos = async { suggestion("photos", "Foto's") }
        listOfNotNull(camera.await(), photos.await()).distinctBy { it.id }
    }

    private suspend fun suggestion(name: String, label: String): FolderSuggestion? = try {
        withTimeoutOrNull(2_000) {
            specialFolder(name)?.let { FolderSuggestion(it.id, label, it.childCount) }
        }
    } catch (_: GraphFailure) {
        null
    } catch (_: IOException) {
        null
    }


    /**
     * A OneDrive "special folder" (e.g. "cameraroll" or "photos"), or null if it doesn't exist on
     * this account. With only Files.Read, Graph returns 404 for a missing special folder —
     * [GraphHttp.getJsonOrNull] turns that into "absent".
     */
    suspend fun specialFolder(name: String): Folder? {
        val o = http.getJsonOrNull("/me/drive/special/$name?%24select=id,name,folder") ?: return null
        val folder = o.optJSONObject("folder") ?: return null
        return Folder(
            id = o.getString("id"),
            name = o.getString("name"),
            childCount = folder.optInt("childCount", 0),
        )
    }

    suspend fun identity(): DriveIdentity {
        val drive = http.getJson("/me/drive?%24select=id,owner")
        return DriveIdentity(
            checkNotNull(drive.optStringOrNull("id")),
            drive.optJSONObject("owner")?.optJSONObject("user")?.optStringOrNull("id"),
        )
    }

    override suspend fun listFolders(folderId: String?): List<Folder> {
        val first = if (folderId == null) {
            "/me/drive/root/children"
        } else {
            "/me/drive/items/$folderId/children"
        }
        // $-parameters URL-encoded (%24) to avoid Kotlin string-template interpolation.
        val out = ArrayList<Folder>()
        http.paginate("$first?%24select=id,name,folder&%24top=200") { page ->
            for (o in page.driveItems()) {
                val folder = o.optJSONObject("folder") ?: continue // folders only
                out.add(
                    Folder(
                        id = o.getString("id"),
                        name = o.getString("name"),
                        childCount = folder.optInt("childCount", 0),
                    )
                )
            }
        }
        return out.sortedBy { it.name.lowercase() }
    }
}
