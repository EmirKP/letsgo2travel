package tr.com.letsgo2travel.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia;
import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** The picker grants access to one document only. Never requests library/storage access. */
@CapacitorPlugin(name = "TicketImport")
public class TicketImportPlugin extends Plugin {
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private final ExecutorService reader = Executors.newSingleThreadExecutor();

    @Override public void load() {
        TicketDocumentReader.cleanInterruptedReads(getContext());
    }

    @PluginMethod public void pickAndRead(PluginCall call) {
        String source = call.getString("source", "files");
        if (!"photos".equals(source) && !"files".equals(source)) {
            call.reject("ticket_unsupported", "ticket_unsupported");
            return;
        }
        pick(call, source, false);
    }

    @PluginMethod public void pickVideoPlaces(PluginCall call) {
        pick(call, "photos", true);
    }

    private void pick(PluginCall call, String source, boolean video) {
        if (!busy.compareAndSet(false, true)) {
            call.reject("ticket_busy", "ticket_busy");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                Intent intent;
                if ("photos".equals(source)) {
                    // AndroidX falls back to OPEN_DOCUMENT when the photo picker is unavailable.
                    intent = new PickVisualMedia().createIntent(getContext(),
                        new PickVisualMediaRequest.Builder().setMediaType(
                            video ? PickVisualMedia.VideoOnly.INSTANCE : PickVisualMedia.ImageOnly.INSTANCE).build());
                } else {
                    intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/pdf", "image/*"})
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
                }
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(call, intent, video ? "videoSelected" : "ticketSelected");
            } catch (RuntimeException error) {
                busy.set(false);
                String code = video ? "video_unreadable" : "ticket_unreadable";
                call.reject(code, code);
            }
        });
    }

    @ActivityCallback private void ticketSelected(PluginCall call, ActivityResult result) {
        readSelection(call, result, false);
    }

    @ActivityCallback private void videoSelected(PluginCall call, ActivityResult result) {
        readSelection(call, result, true);
    }

    private void readSelection(PluginCall call, ActivityResult result, boolean video) {
        if (call == null) { busy.set(false); return; }
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            busy.set(false);
            call.resolve(video ? new JSObject().put("cancelled", true)
                : new JSObject().put("text", "").put("cancelled", true).put("truncated", false));
            return;
        }
        // Accept only a provider URI explicitly granted by the picker, never remote URLs.
        String unreadable = video ? "video_unreadable" : "ticket_unreadable";
        if (!"content".equals(uri.getScheme())) {
            busy.set(false);
            String code = video ? unreadable : "ticket_unsupported";
            call.reject(code, code);
            return;
        }
        try {
            reader.execute(() -> {
                try {
                    if (video) {
                        JSArray labels = new JSArray();
                        for (String label : VideoPlaceReader.read(getContext(), uri)) labels.put(label);
                        call.resolve(new JSObject().put("labels", labels));
                        return;
                    }
                    TicketDocumentReader.Result text = new TicketDocumentReader(getContext()).read(uri);
                    call.resolve(new JSObject().put("text", text.text).put("cancelled", false).put("truncated", text.truncated));
                } catch (TicketDocumentReader.ReadFailure failure) {
                    call.reject(failure.code, failure.code);
                } catch (Exception error) {
                    call.reject(unreadable, unreadable);
                } finally {
                    busy.set(false);
                }
            });
        } catch (RuntimeException error) {
            busy.set(false);
            call.reject(unreadable, unreadable);
        }
    }

    @Override protected void handleOnDestroy() {
        reader.shutdownNow();
        super.handleOnDestroy();
    }
}
