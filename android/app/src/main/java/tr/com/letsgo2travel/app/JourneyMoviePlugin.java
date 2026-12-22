package tr.com.letsgo2travel.app;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "JourneyMovie")
public class JourneyMoviePlugin extends Plugin {
    @PluginMethod
    public void share(PluginCall call) {
        sendMedia(call, false);
    }
    @PluginMethod
    public void shareStory(PluginCall call) {
        sendMedia(call, true);
    }
    @PluginMethod
    public void shareWalk(PluginCall call) {
        String rows = call.getString("rows");
        if (rows == null || rows.isEmpty() || rows.length() > 42000) { call.reject("Invalid track"); return; }
        String[] points = rows.split("\n", -1);
        if (points.length > 1800) { call.reject("Track too long"); return; }
        StringBuilder xml = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?><gpx version=\"1.1\" creator=\"LetsGo2Travel\" xmlns=\"http://www.topografix.com/GPX/1/1\"><trk><trkseg>");
        try {
            for (int i = 0; i < points.length; i++) {
                String[] parts = points[i].split(",", -1);
                if (parts.length != 3 || !(parts[0].equals("0") || parts[0].equals("1"))) throw new IllegalArgumentException();
                double lat = Double.parseDouble(parts[1]), lon = Double.parseDouble(parts[2]);
                if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new IllegalArgumentException();
                if (i > 0 && parts[0].equals("1")) xml.append("</trkseg><trkseg>");
                xml.append(String.format(java.util.Locale.ROOT,"<trkpt lat=\"%.4f\" lon=\"%.4f\"/>",lat,lon));
            }
        } catch (IllegalArgumentException e) {
            call.reject("Invalid track point");
            return;
        }
        shareFile(call, xml.append("</trkseg></trk></gpx>").toString().getBytes(StandardCharsets.UTF_8), ".gpx", "application/gpx+xml");
    }
    @PluginMethod
    public void shareCalendar(PluginCall call) {
        String value = call.getString("calendar");
        if (value == null || value.length() > 8192 || !value.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")
            || !value.endsWith("END:VCALENDAR\r\n") || value.contains("://")) {
            call.reject("Invalid calendar");
            return;
        }
        shareFile(call, value.getBytes(StandardCharsets.UTF_8), ".ics", "text/calendar");
    }
    private void sendMedia(PluginCall call, boolean story) {
        String raw = call.getString("base64");
        if (raw == null || raw.length() > (story ? 4194304 : 16777216)) {
            call.reject("Invalid film");
            return;
        }
        try {
            byte[] movie = Base64.decode(raw, Base64.DEFAULT);
            if (movie.length <= 64) throw new IllegalArgumentException();
            boolean mp4 = movie[4] == 'f' && movie[5] == 't' && movie[6] == 'y' && movie[7] == 'p';
            boolean webm = movie[0] == 0x1a && movie[1] == 0x45 && movie[2] == (byte)0xdf && movie[3] == (byte)0xa3;
            if (story) {
                int[] header = {137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,4,56,0,0,7,128};
                for (int i = 0; i < header.length; i++) {
                    if ((movie[i] & 255) != header[i]) throw new IllegalArgumentException();
                }
            } else if (!mp4 && !webm) throw new IllegalArgumentException();
            shareFile(call, movie, story ? ".png" : mp4 ? ".mp4" : ".webm",
                story ? "image/png" : mp4 ? "video/mp4" : "video/webm");
        } catch (Exception error) {
            call.reject("Film unavailable");
        }
    }

    private void shareFile(PluginCall call, byte[] data, String extension, String mimeType) {
        try {
            File dir = new File(getContext().getCacheDir(), "travel-films");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new java.io.IOException();
            // A receiving application may read the attachment after the chooser closes.
            File[] old = dir.listFiles();
            if (old != null) for (File entry : old) {
                if (entry.isFile() && entry.getName().startsWith("LetsGo2Travel-")
                    && entry.lastModified() < System.currentTimeMillis() - 86400000L) entry.delete();
            }
            File file = File.createTempFile("LetsGo2Travel-", extension, dir);
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(data); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                    .setType(mimeType)
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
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
            call.reject("File unavailable");
        }
    }
}
