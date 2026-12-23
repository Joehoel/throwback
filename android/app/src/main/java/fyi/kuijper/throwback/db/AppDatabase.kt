package fyi.kuijper.throwback.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import fyi.kuijper.throwback.onedrive.PhotoRow

/** Local, rebuildable index. Keep exported schemas in app/schemas for migration tests. */
@Database(entities = [PhotoRow::class, MetaEntity::class], version = 2, exportSchema = true)
abstract class AppDatabase : RoomDatabase() {
    abstract fun photoDao(): PhotoDao

    companion object {
        fun create(context: Context): AppDatabase =
            Room.databaseBuilder(context.applicationContext, AppDatabase::class.java, "throwback.db")
                .addMigrations(scopedPhotos)
                .fallbackToDestructiveMigration(dropAllTables = true)
                .build()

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
