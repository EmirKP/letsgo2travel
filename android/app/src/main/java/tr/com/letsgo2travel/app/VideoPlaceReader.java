package tr.com.letsgo2travel.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.SystemClock;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;
import tr.com.letsgo2travel.app.TicketDocumentReader.ReadFailure;

/** One picker grant, no persistent copy. Only short place candidates cross the bridge. */
final class VideoPlaceReader {
    private static final int MAX_LABELS = 32;
    private static final Pattern CONTACT = Pattern.compile(
        "[@#/\\\\;|\\r\\n]|\\b(?:https?|www|tel|email|whatsapp|instagram|tiktok|sms|telegram|dm)\\b",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern PLACE = Pattern.compile(
        "^(?:📍|(?:konum|mek[aâ]n|adres|location|place|address|vendi|vendndodhja|adresa|loca[țt]ie|locul)\\s*[:：])" +
        "|\\b(?:kulesi|meydan[ıi]|[çc]e[şs]mesi|m[üu]zesi|saray[ıi]|camii|museum|tower|palace|cafe|park|" +
        "restaurant|muzeu|kulla|sheshi|muzeul|turnul|pia[țt]a)\\b", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static boolean candidate(String line) {
        return line.length() >= 3 && line.length() <= 100 && !CONTACT.matcher(line).find()
            && line.replaceAll("\\D", "").length() <= 4 && PLACE.matcher(line).find();
    }

    static void checkSize(long bytes) throws ReadFailure {
        if (bytes <= 0) throw new ReadFailure("video_unreadable");
        if (bytes > 150_000_000L) throw new ReadFailure("video_limit");
    }

    static int sampleCount(long durationMs) throws ReadFailure {
        if (durationMs <= 0) throw new ReadFailure("video_unreadable");
        if (durationMs > 180_000L) throw new ReadFailure("video_limit");
        return Math.min(8, (int) ((durationMs + 999) / 1000));
    }

    static Set<String> read(Context context, Uri uri) throws Exception {
        try (ParcelFileDescriptor file = context.getContentResolver().openFileDescriptor(uri, "r")) {
            if (file == null) throw new ReadFailure("video_unreadable");
            return read(context, file);
        }
    }

    static Set<String> read(Context context, ParcelFileDescriptor file) throws Exception {
        long bytes = file.getStatSize();
        // Reject unbounded streams and oversized media before asking the decoder for metadata.
        checkSize(bytes);
        MediaMetadataRetriever video = new MediaMetadataRetriever();
        try {
            video.setDataSource(file.getFileDescriptor(), 0, bytes);
            long duration = Long.parseLong(video.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            int count = sampleCount(duration);
            int width = Integer.parseInt(video.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            int height = Integer.parseInt(video.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            if (width <= 0 || height <= 0 || (Build.VERSION.SDK_INT < 27 && (long) width * height > 2_100_000)) {
                throw new ReadFailure("video_unreadable");
            }
            return scan(context, video, duration, count);
        } finally {
            video.release();
        }
    }

    private static Bitmap frame(MediaMetadataRetriever video, long duration, int count, int index) {
        long timeUs = duration * 1000L * (2 * index + 1) / (2 * count);
        return Build.VERSION.SDK_INT >= 27
            ? video.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST, 880, 880)
            : video.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST);
    }

    // Stack consecutive images vertically. The gutter keeps lines separate and
    // ML Kit needs four recognizer passes at most on scaled-frame devices.
    private static Bitmap batch(MediaMetadataRetriever video, long duration, int count, int index) {
        Bitmap first = frame(video, duration, count, index);
        if (Build.VERSION.SDK_INT < 27 || index + 1 == count) return first;
        Bitmap second;
        try {
            second = frame(video, duration, count, index + 1);
        } catch (RuntimeException failure) {
            if (first != null) first.recycle();
            throw failure;
        }
        if (first == null) return second;
        if (second == null) return first;
        try {
            Bitmap both = Bitmap.createBitmap(Math.max(first.getWidth(), second.getWidth()),
                first.getHeight() + 20 + second.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(both);
            c.drawBitmap(first, 0f, 0f, null);
            c.drawBitmap(second, 0f, first.getHeight() + 20, null);
            return both;
        } finally {
            first.recycle();
            second.recycle();
        }
    }

    private static Set<String> scan(Context context, MediaMetadataRetriever video, long duration, int count)
            throws Exception {
        Set<String> labels = new LinkedHashSet<>();
        PowerManager power = context.getSystemService(PowerManager.class);
        TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        int processed = 0;
        long deadline = SystemClock.elapsedRealtime() + 12_000;
        try {
            int stride = Build.VERSION.SDK_INT < 27 ? 1 : 2;
            for (int i = 0; i < count && labels.size() < MAX_LABELS; i += stride) {
                if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
                if (SystemClock.elapsedRealtime() >= deadline || (Build.VERSION.SDK_INT >= 29 && power != null
                    && power.getCurrentThermalStatus() >= PowerManager.THERMAL_STATUS_SEVERE)) break;
                Bitmap frame = batch(video, duration, count, i);
                if (frame == null) continue;
                Task<Text> task;
                try {
                    task = recognizer.process(InputImage.fromBitmap(frame, 0));
                } catch (RuntimeException ex) {
                    frame.recycle();
                    throw ex;
                }
                // The ML task can outlive a timeout or activity shutdown.
                task.addOnCompleteListener(Runnable::run, ignored -> frame.recycle());
                Text result;
                try {
                    result = Tasks.await(task, Math.max(1, deadline - SystemClock.elapsedRealtime()), TimeUnit.MILLISECONDS);
                } catch (TimeoutException timeout) {
                    break;
                }
                processed++;
                for (Text.TextBlock block : result.getTextBlocks()) {
                    for (Text.Line line : block.getLines()) {
                        if (labels.size() >= MAX_LABELS) break;
                        String value = line.getText().trim();
                        if (line.getConfidence() >= 0.8f && candidate(value)) labels.add(value);
                    }
                }
            }
        } finally {
            recognizer.close();
        }
        if (processed == 0) throw new ReadFailure("video_unreadable");
        return labels;
    }
}
