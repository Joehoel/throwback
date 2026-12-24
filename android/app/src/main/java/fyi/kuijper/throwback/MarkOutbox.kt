package fyi.kuijper.throwback

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.PhotoSource
import fyi.kuijper.throwback.library.Mark
import fyi.kuijper.throwback.library.PhotoId
import fyi.kuijper.throwback.library.Reason
import fyi.kuijper.throwback.library.SourceId
import fyi.kuijper.throwback.remote.MARK_BATCH_SIZE
import fyi.kuijper.throwback.remote.markBatch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.UUID

internal const val UNDO_MILLIS = 5_000L

/** Independent of the rebuildable photo index. Only the local importer acknowledges deliveries. */
internal class MarkOutbox(
    context: Context,
    private val catalog: PhotoDao,
    private val now: () -> Long = System::currentTimeMillis,
) : SQLiteOpenHelper(context, "marks.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE marks (
            id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, scope TEXT NOT NULL,
            item TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL, version TEXT
        )""")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) =
        error("Missing mark migration from $oldVersion to $newVersion")

    // Preserve call order across IO dispatch, especially for a key press followed by disconnect.
    private val lock = Mutex()
    // Rotate past batches the computer cannot accept (its selected folder can be narrower).
    // A restart merely replays unacknowledged IDs. The cursor never removes a mark.
    private var lastOffered = ""

    private suspend fun <T> access(block: suspend SQLiteDatabase.() -> T): T =
        lock.withLock { withContext(Dispatchers.IO) { writableDatabase.block() } }

    suspend fun add(source: PhotoSource, photo: PhotoRow, reason: Reason): Mark = access {
        require(source.scopeId == photo.rootId)
        val mark = Mark(UUID.randomUUID().toString(), PhotoId(source.id, photo.id), reason, now(), photo.version)
        // Reject untransferable identifiers before they can block all subsequent batches.
        check(markBatch(listOf(mark)).isNotEmpty())
        execSQL(
            "INSERT INTO marks (id, owner, scope, item, reason, created, version) VALUES (?,?,?,?,?,?,?)",
            arrayOf<Any?>(mark.id, source.id.prefix, source.scopeId, photo.id, reason.name, mark.markedAt, photo.version),
        )
        mark
    }

    // Undo and delivery are mutually exclusive even if the importer polls during the notification.
    suspend fun undo(source: PhotoSource, mark: Mark): Boolean = access {
        delete("marks", "owner=? AND scope=? AND id=? AND created>?",
            arrayOf(source.id.prefix, source.scopeId, mark.id, (now() - UNDO_MILLIS).toString())) == 1
    }

    suspend fun pending(source: PhotoSource): List<Mark> = access {
        val scope = source.scopeId
        rawQuery(
            """SELECT id, item, reason, created, version FROM marks
               WHERE owner=? AND scope=? AND created<=?
               ORDER BY rowid <= COALESCE((SELECT rowid FROM marks WHERE id=?), 0), rowid""",
            arrayOf(source.id.prefix, scope, (now() - UNDO_MILLIS).toString(), lastOffered),
        ).use { cursor ->
            // A photo may have left the selected folder. Never let a page of removed items hide later ones.
            val result = mutableListOf<Mark>()
            val batch = mutableListOf<Mark>()
            while (result.size < MARK_BATCH_SIZE) {
                batch.clear()
                while (batch.size < MARK_BATCH_SIZE && cursor.moveToNext()) {
                    batch += Mark(
                        cursor.getString(0), PhotoId(source.id, cursor.getString(1)),
                        Reason.valueOf(cursor.getString(2)), cursor.getLong(3), cursor.getString(4),
                    )
                }
                if (batch.isEmpty()) break
                val visible = catalog.existing(scope, batch.map { it.photo.item }).mapTo(hashSetOf()) { it.id }
                batch.filterTo(result) { it.photo.item in visible }
            }
            val page = markBatch(result)
            lastOffered = page.lastOrNull()?.id.orEmpty()
            page
        }
    }

    suspend fun acknowledge(source: PhotoSource, ids: List<String>) = access {
        val slots = ids.joinToString(",") { "?" }
        delete("marks", "owner=? AND scope=? AND created<=? AND id IN ($slots)",
            arrayOf(source.id.prefix, source.scopeId, (now() - UNDO_MILLIS).toString(), *ids.toTypedArray()))
    }

    suspend fun forget(owner: SourceId) = access {
        delete("marks", "owner=?", arrayOf(owner.prefix))
        lastOffered = ""
    }
}
