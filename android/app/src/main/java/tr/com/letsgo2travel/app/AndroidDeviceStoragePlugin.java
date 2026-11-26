package tr.com.letsgo2travel.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteException;
import android.database.sqlite.SQLiteOpenHelper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** A bounded, app-private store; never accepts arbitrary WebView storage keys. */
@CapacitorPlugin(name = "AndroidDeviceStorage")
public class AndroidDeviceStoragePlugin extends Plugin {
    private static final String[] KEYS = { "locale", "onboarding", "translations", "releaseSeen" };
    private static final int MAX_TRANSLATION_BYTES = 500_000;
    private static final String TABLE = "device_values";
    private static final int SCHEMA_VERSION = 2;

    private static boolean validValue(String key, Object value) {
        if (!(value instanceof String)) return false;
        String text = (String) value;
        if ("locale".equals(key)) {
            return "tr".equals(text) || "en".equals(text) || "sq".equals(text) || "ro".equals(text);
        }
        if ("onboarding".equals(key)) return "done".equals(text);
        if ("releaseSeen".equals(key)) return text.length() <= 128 && text.matches("[A-Za-z0-9][A-Za-z0-9._+-]*");
        // Preserve bounded legacy bytes, including corrupt JSON, for the JS validator
        // and its explicit recovery flow. Native code does not repair user content.
        return "translations".equals(key)
                && text.length() <= MAX_TRANSLATION_BYTES
                && text.getBytes(StandardCharsets.UTF_8).length <= MAX_TRANSLATION_BYTES;
    }

    private static ContentValues row(String key, String value) {
        ContentValues values = new ContentValues(2);
        values.put("storage_key", key);
        values.put("storage_value", value);
        return values;
    }

    private static JSObject snapshot(SQLiteDatabase db) {
        JSObject result = new JSObject();
        for (String key : KEYS) result.put(key, JSONObject.NULL);
        try (Cursor cursor = db.query(TABLE, new String[] { "storage_key", "storage_value" },
                "storage_key IN (?, ?, ?, ?)", KEYS, null, null, null)) {
            while (cursor.moveToNext()) result.put(cursor.getString(0), cursor.getString(1));
        }
        return result;
    }

    @PluginMethod
    public void load(PluginCall call) {
        Object rawLegacy = call.getData().opt("legacy");
        JSONObject legacy = rawLegacy instanceof JSONObject ? (JSONObject) rawLegacy : null;
        try {
            JSObject result;
            // Capacitor dispatches plugin calls on its worker. Keep import, read and
            // commit together there, without a UI-thread task or deferred apply().
            try (DeviceDatabase helper = new DeviceDatabase(getContext().getApplicationContext())) {
                SQLiteDatabase db = helper.getWritableDatabase();
                db.beginTransaction();
                try {
                    for (String key : KEYS) {
                        Object value = legacy == null ? null : legacy.opt(key);
                        if (validValue(key, value)) {
                            db.insertWithOnConflict(TABLE, null, row(key, (String) value), SQLiteDatabase.CONFLICT_IGNORE);
                        }
                    }
                    result = snapshot(db);
                    // CONFLICT_IGNORE may skip an existing row, but a valid import
                    // must never silently disappear because an insert failed.
                    for (String key : KEYS) {
                        if (legacy != null && validValue(key, legacy.opt(key)) && result.isNull(key)) {
                            throw new SQLiteException("Device storage import did not complete");
                        }
                    }
                    db.setTransactionSuccessful();
                } finally {
                    db.endTransaction();
                }
            }
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Device storage could not be read", "DEVICE_STORAGE_READ_FAILED");
        }
    }

    @PluginMethod
    public void write(PluginCall call) {
        String key = call.getString("key");
        Object value = call.getData().opt("value");
        if (!validValue(key, value)) {
            call.reject("Invalid device storage value", "DEVICE_STORAGE_INVALID_VALUE");
            return;
        }
        try {
            try (DeviceDatabase helper = new DeviceDatabase(getContext().getApplicationContext())) {
                SQLiteDatabase db = helper.getWritableDatabase();
                db.beginTransaction();
                try {
                    if (db.insertWithOnConflict(TABLE, null, row(key, (String) value), SQLiteDatabase.CONFLICT_REPLACE) == -1) {
                        throw new SQLiteException("Device storage write did not complete");
                    }
                    db.setTransactionSuccessful();
                } finally {
                    db.endTransaction();
                }
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Device storage could not be saved", "DEVICE_STORAGE_WRITE_FAILED");
        }
    }

    private static final class DeviceDatabase extends SQLiteOpenHelper {
        DeviceDatabase(Context context) {
            super(context, "letsgo2travel-device-storage-v1.db", null, SCHEMA_VERSION);
        }

        @Override
        public void onConfigure(SQLiteDatabase db) {
            db.execSQL("PRAGMA synchronous=FULL");
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE device_values ("
                    + "storage_key TEXT PRIMARY KEY NOT NULL CHECK(storage_key IN ('locale','onboarding','translations','releaseSeen')),"
                    + "storage_value TEXT NOT NULL CHECK(typeof(storage_value) = 'text'))");
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            if (oldVersion != 1 || newVersion != SCHEMA_VERSION) {
                throw new SQLiteException("Unsupported device storage schema");
            }
            // SQLiteOpenHelper runs the upgrade in a transaction.
            db.execSQL("ALTER TABLE device_values RENAME TO device_values_previous");
            onCreate(db);
            db.execSQL("INSERT INTO device_values (storage_key, storage_value)"
                    + " SELECT storage_key, storage_value FROM device_values_previous");
            db.execSQL("DROP TABLE device_values_previous");
        }
    }
}
