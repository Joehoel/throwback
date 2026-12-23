package fyi.kuijper.throwback.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

/** Local, rebuildable index. Keep exported schemas in app/schemas for migration tests. */
@Database(entities = [PhotoRow::class, MetaEntity::class], version = 4, exportSchema = true)
abstract class AppDatabase : RoomDatabase() {
    abstract fun photoDao(): PhotoDao

    companion object {
        fun create(context: Context, legacyOwner: String? = null): AppDatabase =
            Room.databaseBuilder(context.applicationContext, AppDatabase::class.java, "throwback.db")
                .addMigrations(scopedPhotos, captureDates(legacyOwner), windowsMetadata)
                .fallbackToDestructiveMigration(dropAllTables = true)
                .build()

        // Revisit old negative results on demand. Preserve known EXIF dates, captions and sync cursors.
        internal val windowsMetadata = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE photo ADD COLUMN dateSource TEXT")
                db.execSQL("ALTER TABLE photo ADD COLUMN descriptionSource TEXT")
                db.execSQL("UPDATE photo SET dateSource = 'EXIF.DateTimeOriginal' WHERE taken IS NOT NULL")
                db.execSQL("UPDATE photo SET descriptionSource = 'embedded' WHERE description = embeddedCaption")
                db.execSQL("""UPDATE photo SET metadataRead = 0, year = CASE WHEN taken IS NOT NULL THEN year END
                    WHERE metadataRead = 1 AND (taken IS NULL OR description IS NULL)""")
            }
        }

        // A v2 date came from Graph or a path. Neither proves DateTimeOriginal.
        internal fun captureDates(legacyOwner: String?) = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE photo ADD COLUMN version TEXT")
                db.execSQL("ALTER TABLE photo ADD COLUMN embeddedCaption TEXT")
                db.execSQL("ALTER TABLE photo ADD COLUMN folderYear INTEGER")
                db.execSQL("ALTER TABLE photo ADD COLUMN metadataRead INTEGER NOT NULL DEFAULT 0")
                if (legacyOwner == null) {
                    // There is no verified owner to whom the legacy rows can safely be attributed.
                    db.execSQL("DELETE FROM photo")
                    db.execSQL("DELETE FROM meta")
                } else {
                    db.execSQL("UPDATE photo SET year = NULL, taken = NULL, rootId = ? || rootId", arrayOf(legacyOwner))
                    // Reconcile v2 rows once to populate the content versions.
                    db.execSQL("DELETE FROM meta WHERE k LIKE 'delta_link:%'")
                }
            }
        }

        // SQLite cannot change a primary key in place. Keep all indexed photos and sync tokens.
        internal val scopedPhotos: Migration = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE photo RENAME TO old_photo")
                db.execSQL(
                    """CREATE TABLE photo (
                        id TEXT NOT NULL, name TEXT NOT NULL, event TEXT NOT NULL, year INTEGER,
                        description TEXT, taken TEXT, path TEXT NOT NULL, lat REAL, lon REAL,
                        place TEXT, rootId TEXT NOT NULL, PRIMARY KEY(rootId, id)
                    )""",
                )
                db.execSQL("INSERT INTO photo SELECT * FROM old_photo WHERE rootId IS NOT NULL")
                db.execSQL("DROP TABLE old_photo")
            }
        }
    }
}
