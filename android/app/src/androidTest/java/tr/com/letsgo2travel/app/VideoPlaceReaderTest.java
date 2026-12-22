package tr.com.letsgo2travel.app;

import static org.junit.Assert.*;
import android.os.ParcelFileDescriptor;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Set;
import org.junit.Test;
import org.junit.runner.RunWith;
import androidx.test.ext.junit.runners.AndroidJUnit4;

@RunWith(AndroidJUnit4.class)
public class VideoPlaceReaderTest {
    @Test public void localVideoExposesPlaceCandidatesOnly() throws Exception {
        // Synthetic eight-second clip. Includes repeated labels, phone digits,
        // plain captions and a deliberately low-contrast final line.
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var app = instrumentation.getTargetContext();
        File video = File.createTempFile("place-labels-", ".mp4", app.getCacheDir());
        try {
            try (InputStream input = instrumentation.getContext().getAssets().open("video-place-labels.mp4");
                 FileOutputStream output = new FileOutputStream(video)) {
                byte[] bytes = new byte[8192];
                int count;
                while ((count = input.read(bytes)) != -1) output.write(bytes, 0, count);
            }
            long size = video.length();
            try (ParcelFileDescriptor file = ParcelFileDescriptor.open(video, ParcelFileDescriptor.MODE_READ_ONLY)) {
                Set<String> names = VideoPlaceReader.read(app, file);
                assertTrue(names.stream().anyMatch(line -> line.contains("Galata Kulesi")));
                assertTrue(names.stream().anyMatch(line -> line.contains("British Museum")));
                for (String line : names) {
                    assertFalse(line.contains("0555") || line.contains("dönüş"));
                }
            }
            assertEquals(size, video.length());
        } finally {
            video.delete();
        }
    }

    @Test public void sampleBudgetIsBounded() throws Exception {
        VideoPlaceReader.checkSize(150_000_000);
        assertEquals(1, VideoPlaceReader.sampleCount(500));
        assertEquals(2, VideoPlaceReader.sampleCount(1001));
        assertEquals(8, VideoPlaceReader.sampleCount(180_000));
        reject(0, 1000, "video_unreadable");
        reject(-1, 1000, "video_unreadable");
        reject(1000, 0, "video_unreadable");
        reject(150_000_001, 1200, "video_limit");
        reject(12345, 180_001, "video_limit");
    }

    private void reject(long bytes, long duration, String code) throws Exception {
        try {
            VideoPlaceReader.checkSize(bytes);
            VideoPlaceReader.sampleCount(duration);
            fail("Expected rejection");
        } catch (TicketDocumentReader.ReadFailure failure) {
            assertEquals(code, failure.code);
        }
    }

    @Test public void candidateFilterDoesNotExportUnrelatedOrContactText() {
        for (String line : new String[]{"Location: British Museum", "Topkapı Sarayı", "📍 Sultanahmet",
                "Vendi: Berat", "Locație: Sibiu", "Konum: Galata Kulesi", "Muzeul Național"}) {
            assertTrue(line, VideoPlaceReader.candidate(line));
        }
        for (String line : new String[]{"Geziden dönüş", "📍 Museum / @author", "Konum: 0543 123 45 67",
                "Place: Museum #travel", "Location: www.example.com", "Museum\nSomeone", "DM Museum", "💬"}) {
            assertFalse(line, VideoPlaceReader.candidate(line));
        }
    }
}
