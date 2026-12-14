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

@CapacitorPlugin(name = "JourneyMovie")
public class JourneyMoviePlugin extends Plugin {
    @PluginMethod
    public void share(PluginCall call) {
        String raw = call.getString("base64");
        if (raw == null || raw.length() > 16777216) {
            call.reject("Invalid film");
            return;
        }
        try {
            byte[] movie = Base64.decode(raw, Base64.DEFAULT);
            if (movie.length <= 64) throw new IllegalArgumentException();
            boolean mp4 = movie[4] == 'f' && movie[5] == 't' && movie[6] == 'y' && movie[7] == 'p';
            boolean webm = movie[0] == 0x1a && movie[1] == 0x45 && movie[2] == (byte)0xdf && movie[3] == (byte)0xa3;
            if (!mp4 && !webm) throw new IllegalArgumentException();
            File dir = new File(getContext().getCacheDir(), "travel-films");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new java.io.IOException();
            // A receiving application may read the attachment after the chooser closes.
            File[] old = dir.listFiles();
            if (old != null) for (File entry : old) {
                if (entry.isFile() && entry.getName().startsWith("LetsGo2Travel-")
                    && entry.lastModified() < System.currentTimeMillis() - 86400000L) entry.delete();
            }
            File file = File.createTempFile("LetsGo2Travel-", mp4 ? ".mp4" : ".webm", dir);
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(movie); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                    .setType(mp4 ? "video/mp4" : "video/webm")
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
            call.reject("Film unavailable");
        }
    }
}
