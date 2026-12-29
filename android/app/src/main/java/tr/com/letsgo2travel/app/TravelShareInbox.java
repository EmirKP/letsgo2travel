package tr.com.letsgo2travel.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Separate app-private, no-backup inbox. Dialog and bridge share a process. */
final class TravelShareInbox extends SQLiteOpenHelper {
    static final long LIFETIME = 30L * 86_400_000L;
    enum Result { SAVED, DUPLICATE, FULL }

    TravelShareInbox(Context context) {
        this(context, "travel-share-v1.db");
    }

    TravelShareInbox(Context context, String databaseName) {
        super(context.getApplicationContext(), databaseName, null, 1);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE session (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL)");
        db.execSQL("CREATE TABLE links (owner TEXT NOT NULL, id TEXT NOT NULL, url TEXT NOT NULL, "
                + "caption TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(owner,id))");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Unsupported share database version");
    }

    private static String digest(String value) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

    static String profile(String owner) {
        if (owner == null || owner.trim().isEmpty() || owner.getBytes(StandardCharsets.UTF_8).length > 160) {
            throw new IllegalArgumentException("Invalid share owner");
        }
        return digest("owner/" + owner);
    }

    void activate(String owner) {
        if (owner.equals(current())) return;
        getWritableDatabase().execSQL("INSERT OR REPLACE INTO session VALUES (1, ?)", new Object[]{owner});
    }

    String current() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT owner FROM session WHERE id=1", null)) {
            return c.moveToFirst() ? c.getString(0) : null;
        }
    }

    private void check(String owner) {
        if (owner == null || !owner.equals(current())) throw new IllegalStateException("Share account changed");
    }

    private static void expire(SQLiteDatabase db, long now) {
        db.delete("links", "created < ?", new String[]{Long.toString(now - LIFETIME)});
    }

    // Never switch owners to satisfy an arriving intent. Re-check in the same
    // transaction that writes in case the user changed account during review.
    Result save(String owner, SharedPlaceLink link, String caption, long now) {
        if (caption.length() > 400) throw new IllegalArgumentException("Long share caption");
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            check(owner);
            expire(db, now);
            String id = digest(owner + "/" + link.url);
            int count;
            try (Cursor rows = db.rawQuery("SELECT id FROM links WHERE owner=?", new String[]{owner})) {
                count = rows.getCount();
                while (rows.moveToNext()) {
                    if (id.equals(rows.getString(0))) {
                        db.setTransactionSuccessful();
                        return Result.DUPLICATE;
                    }
                }
            }
            if (count >= 30) {
                db.setTransactionSuccessful();
                return Result.FULL;
            }
            ContentValues values = new ContentValues();
            values.put("owner", owner);
            values.put("id", id);
            values.put("url", link.url);
            values.put("caption", caption);
            values.put("created", now);
            db.insertOrThrow("links", null, values);
            db.setTransactionSuccessful();
            return Result.SAVED;
        } finally {
            db.endTransaction();
        }
    }

    JSONArray items(String owner, long now) throws JSONException {
        check(owner);
        SQLiteDatabase db = getWritableDatabase();
        expire(db, now);
        JSONArray result = new JSONArray();
        try (Cursor c = db.rawQuery("SELECT id,url,caption,created FROM links WHERE owner=? ORDER BY created DESC",
                new String[]{owner})) {
            while (c.moveToNext()) {
                result.put(new JSONObject().put("id", c.getString(0)).put("url", c.getString(1))
                        .put("text", c.getString(2)).put("createdAt", c.getLong(3)));
            }
        }
        check(owner);
        return result;
    }

    void remove(String owner, String id) {
        remove(owner, id, null);
    }

    // False only when a different copy now occupies the reviewed link's ID.
    boolean remove(String owner, String id, Long createdAt) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException("Invalid share ID");
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            check(owner);
            boolean complete = true;
            if (createdAt == null) {
                db.delete("links", "owner=? AND id=?", new String[]{owner, id});
            } else if (db.delete("links", "owner=? AND id=? AND created=?",
                    new String[]{owner, id, Long.toString(createdAt)}) == 0) {
                try (Cursor row = db.rawQuery("SELECT 1 FROM links WHERE owner=? AND id=?", new String[]{owner, id})) {
                    complete = !row.moveToFirst();
                }
            }
            db.setTransactionSuccessful();
            return complete;
        } finally {
            db.endTransaction();
        }
    }

    void clear(String owner) {
        check(owner);
        getWritableDatabase().delete("links", "owner=?", new String[]{owner});
    }
}
