package tr.com.letsgo2travel.app;

import android.content.ClipData;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.net.Uri;
import android.text.StaticLayout;
import android.text.TextPaint;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "JourneyPdf")
public class JourneyPdfPlugin extends Plugin {
    private static final int INK = 0xff10294d, BLUE = 0xff1058cb, MUTED = 0xff354e69;

    private static StaticLayout block(String text, int size, int color, boolean bold) {
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextSize(size);
        paint.setColor(color);
        if (bold) paint.setTypeface(Typeface.DEFAULT_BOLD);
        return StaticLayout.Builder.obtain(text, 0, text.length(), paint, 509).setIncludePad(false).build();
    }
    private static int draw(Canvas canvas, StaticLayout block, int top) {
        canvas.save();
        canvas.translate(43, top);
        block.draw(canvas);
        canvas.restore();
        return top + block.getHeight();
    }
    private static String field(JSONObject object, String key, int limit) throws Exception {
        String value = object.getString(key);
        if (value.length() > limit) throw new IllegalArgumentException();
        return value;
    }
    private static void writePdf(JSONObject data, File file) throws Exception {
        JSONArray days = data.getJSONArray("days");
        if (days.length() < 1 || days.length() > 14) throw new IllegalArgumentException();
        String city = field(data, "city", 160), credits = field(data, "credits", 120);
        int pages = 0, count = 0;
        PdfDocument document = new PdfDocument();
        try {
            for (int d = 0; d < days.length(); d++) {
                JSONObject day = days.getJSONObject(d);
                JSONArray stops = day.getJSONArray("stops");
                count += stops.length();
                if (stops.length() < 1 || count > 120) throw new IllegalArgumentException();
                String label = field(day, "label", 64);
                int index = 0;
                while (index < stops.length()) {
                    PdfDocument.Page page = document.startPage(new PdfDocument.PageInfo.Builder(595,842,++pages).create());
                    try {
                        Canvas canvas = page.getCanvas();
                        draw(canvas, block("LetsGo2Travel", 13, BLUE, true), 39);
                        Paint accent = new Paint();
                        accent.setColor(0xffffd91c);
                        canvas.drawRect(43, 62, 83, 66, accent);
                        int titleEnd = draw(canvas, block(city, 23, INK, true), 78);
                        int y = draw(canvas, block(label, 15, BLUE, true), titleEnd + 10) + 20;
                        draw(canvas, block(credits, 9, MUTED, false), 800);
                        int first = index;
                        while (index < stops.length()) {
                            JSONObject item = stops.getJSONObject(index);
                            StaticLayout title = block(field(item, "title", 200), 14, INK, true);
                            StaticLayout details = block(field(item, "details", 600), 12, MUTED, false);
                            if (y + title.getHeight() + details.getHeight() + 28 > 775) {
                                if (index == first) throw new IllegalArgumentException();
                                break;
                            }
                            y = draw(canvas, title, y + 10);
                            y = draw(canvas, details, y + 5) + 13;
                            index++;
                        }
                    } finally {
                        document.finishPage(page);
                    }
                }
            }
            try (FileOutputStream output = new FileOutputStream(file)) {
                document.writeTo(output);
            }
        } finally {
            document.close();
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        final String raw = call.getString("itinerary");
        if (raw == null || raw.length() > 300000) {
            call.reject("Invalid itinerary");
            return;
        }
        try {
            File directory = new File(getContext().getCacheDir(), "itineraries");
            if (!directory.isDirectory() && !directory.mkdirs()) throw new java.io.IOException();
            File[] old = directory.listFiles();
            if (old != null) for (File entry : old) {
                if (entry.getName().startsWith("LetsGo2Travel-") && entry.isFile()
                    && entry.lastModified() < System.currentTimeMillis() - 86400000L) entry.delete();
            }
            File file = File.createTempFile("LetsGo2Travel-", ".pdf", directory);
            try {
                writePdf(new JSONObject(raw), file);
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                Intent send = new Intent(Intent.ACTION_SEND).setType("application/pdf")
                    .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri("LetsGo2Travel", uri));
                getActivity().runOnUiThread(() -> {
                    try {
                        getActivity().startActivity(Intent.createChooser(send, null));
                        call.resolve();
                    } catch (Exception error) {
                        file.delete();
                        call.reject("Sharing unavailable");
                    }
                });
            } catch (Exception error) {
                file.delete();
                call.reject("PDF unavailable");
            }
        } catch (Exception error) {
            call.reject("PDF unavailable");
        }
    }
}
