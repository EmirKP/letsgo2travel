package tr.com.letsgo2travel.app;

import static org.junit.Assert.*;
import static tr.com.letsgo2travel.app.TravelShareInbox.Result.*;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.UUID;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class TravelShareTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final String dbName = "qa-inbox-" + UUID.randomUUID() + ".db";
    private static final String ALICE = TravelShareInbox.profile("example-a");
    private static final String BOB = TravelShareInbox.profile("example-b");

    private Intent text(String value) {
        return new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, value);
    }

    @Test public void plainShareTargetsOnlyReview() {
        Intent intent = text("📍 Galata Kulesi\nhttps://www.instagram.com/reel/example/?igsh=abc#id")
                .setPackage(context.getPackageName());
        assertEquals(TravelShareActivity.class.getName(),
                context.getPackageManager().resolveActivity(intent, 0).activityInfo.name);
        SharedPlaceLink link = TravelShareActivity.read(intent);
        assertNotNull(link);
        assertEquals("https://www.instagram.com/reel/example/", link.url);
        assertEquals("📍 Galata Kulesi", link.caption);
        assertEquals("👩‍🎨", TravelShareActivity.read(text("👩‍🎨 https://example.org/")).caption);
        Intent clip = new Intent(Intent.ACTION_SEND).setType("text/plain");
        clip.setClipData(ClipData.newPlainText("link", "https://vm.tiktok.com/Example/?ref=test"));
        assertEquals("https://vm.tiktok.com/Example/", TravelShareActivity.read(clip).url);
        assertEquals("https://example.org/maps?q=Paris", TravelShareActivity.read(
                text("https://EXAMPLE.org:443/maps?q=Paris#part")).url);
    }

    @Test public void ignoresUnsupportedAndAmbiguousPayloads() {
        String url = "https://example.org";
        assertNull(TravelShareActivity.read(text(url).setType("text/html")));
        assertNull(TravelShareActivity.read(text(url).setAction(Intent.ACTION_VIEW)));
        assertNull(TravelShareActivity.read(text(url).putExtra(Intent.EXTRA_STREAM, Uri.parse("content://example/x"))));
        assertNull(TravelShareActivity.read(text(url).setDataAndType(Uri.parse("letsgo2travel://cockpit"), "text/plain")));
        for (String value : new String[]{ "", "mailto:me@example.org", "content://photo", "file:///tmp",
                "https://example.org https://another.example", "https://name:pw@example.org/",
                "http://instagram.com/reel/example", "https://test.org\\@example.org", "https://example.org/\u200b",
                "https://foo.org:77777", "https://example.org/" + new String(new char[2050]).replace('\0','a') }) {
            assertNull(value, TravelShareActivity.read(text(value)));
        }
    }

    @Test public void isolatedQueriesAndAccountChangesSurviveReopen() throws Exception {
        SharedPlaceLink first = SharedPlaceLink.parse("https://www.instagram.com/reel/item?igsh=one");
        SharedPlaceLink second = SharedPlaceLink.parse("https://www.instagram.com/reel/item?igsh=two");
        long now = System.currentTimeMillis();
        try {
            try (TravelShareInbox db = new TravelShareInbox(context, dbName)) {
                assertNull(db.current());
                db.activate(ALICE);
                assertEquals(SAVED, db.save(ALICE, first, "Paris", now));
            }
            try (TravelShareInbox db = new TravelShareInbox(context, dbName)) {
                assertEquals(ALICE, db.current());
                assertEquals(DUPLICATE, db.save(ALICE, second, "Changed", now));
                JSONObject item = db.items(ALICE, now).getJSONObject(0);
                assertEquals("Paris", item.getString("text"));
                assertFalse(item.has("owner"));
                db.activate(BOB);
                assertEquals(0, db.items(BOB, now).length());
                assertThrows(IllegalStateException.class, () -> db.save(ALICE, second, "Stale", now));
                assertThrows(IllegalStateException.class, () -> db.items(ALICE, now));
                assertThrows(IllegalStateException.class, () -> db.clear(ALICE));
                assertEquals(SAVED, db.save(BOB, first, "London", now));
                db.remove(BOB, item.getString("id"));
                assertEquals(1, db.items(BOB, now).length());
                db.clear(BOB);
                assertEquals(0, db.items(BOB, now).length());
                db.activate(ALICE);
                assertEquals(1, db.items(ALICE, now).length());
                db.remove(ALICE, item.getString("id"));
                assertEquals(0, db.items(ALICE, now).length());
            }
        } finally {
            context.deleteDatabase(dbName);
        }
    }

    @Test public void anOldConfirmationCannotRemoveANewerCopyOfTheSameLink() throws Exception {
        long now = System.currentTimeMillis();
        SharedPlaceLink link = SharedPlaceLink.parse("https://example.org/test-receipt");
        try (TravelShareInbox db = new TravelShareInbox(context, dbName)) {
            db.activate(ALICE);
            assertEquals(SAVED, db.save(ALICE, link, "First", now));
            String id = db.items(ALICE, now).getJSONObject(0).getString("id");
            assertTrue(db.remove(ALICE, id, now));
            assertEquals(SAVED, db.save(ALICE, link, "Second", now + 1));
            assertFalse(db.remove(ALICE, id, now));
            assertEquals("Second", db.items(ALICE, now + 1).getJSONObject(0).getString("text"));
            db.activate(BOB);
            assertThrows(IllegalStateException.class, () -> db.remove(ALICE, id, now + 1));
            db.activate(ALICE);
            assertTrue(db.remove(ALICE, id, now + 1));
            assertTrue(db.remove(ALICE, id, now + 1));
            assertEquals(0, db.items(ALICE, now + 1).length());
        } finally {
            context.deleteDatabase(dbName);
        }
    }

    @Test public void expiryMakesRoomWithoutEvictingLiveItems() throws Exception {
        long now = System.currentTimeMillis();
        try (TravelShareInbox db = new TravelShareInbox(context, dbName)) {
            db.activate(ALICE);
            for (int i = 0; i < 30; i++) {
                SharedPlaceLink link = SharedPlaceLink.parse("https://example.org/" + i);
                assertEquals(SAVED, db.save(ALICE, link, "Sample", now + i));
            }
            SharedPlaceLink next = SharedPlaceLink.parse("https://example.org/new");
            assertEquals(FULL, db.save(ALICE, next, "New", now + 30));
            assertEquals(30, db.items(ALICE, now + 30).length());
            assertEquals(SAVED, db.save(ALICE, next, "New", now + TravelShareInbox.LIFETIME + 1));
            assertEquals(30, db.items(ALICE, now + TravelShareInbox.LIFETIME + 1).length());
            assertEquals(1, db.items(ALICE, now + TravelShareInbox.LIFETIME + 31).length());
        } finally {
            context.deleteDatabase(dbName);
        }
    }
}
