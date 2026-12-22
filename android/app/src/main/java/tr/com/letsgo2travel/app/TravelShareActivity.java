package tr.com.letsgo2travel.app;

import android.content.ClipData;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;
import androidx.appcompat.app.AppCompatActivity;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/** Never forward the sender's intent to the app or the Capacitor URL handler. */
public final class TravelShareActivity extends AppCompatActivity {
    private static final Executor worker = Executors.newSingleThreadExecutor();
    private String owner;

    static SharedPlaceLink read(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())
                || !"text/plain".equalsIgnoreCase(intent.getType()) || intent.getData() != null) return null;
        try {
            if (intent.hasExtra(Intent.EXTRA_STREAM)) return null;
            CharSequence value = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (value == null) {
                ClipData clip = intent.getClipData();
                if (clip == null || clip.getItemCount() != 1) return null;
                value = clip.getItemAt(0).getText(); // Never coerce a content URI into text.
            }
            return value == null || value.length() > 4096 ? null : SharedPlaceLink.parse(value.toString());
        } catch (RuntimeException malformed) {
            return null;
        }
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setContentView(R.layout.travel_share);
        setFinishOnTouchOutside(true);
        findViewById(R.id.share_cancel).setOnClickListener(v -> finish());
        SharedPlaceLink link = read(getIntent());
        if (link == null) {
            message(R.string.share_invalid);
            return;
        }
        ((TextView) findViewById(R.id.share_host)).setText(link.host);
        EditText caption = findViewById(R.id.share_caption);
        if (state == null) caption.setText(link.caption);
        else owner = state.getString("shareOwner");
        worker.execute(() -> {
            try (TravelShareInbox inbox = new TravelShareInbox(this)) {
                String profile = inbox.current();
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    if (profile == null) { message(R.string.share_bind); return; }
                    if (owner != null && !profile.equals(owner)) { message(R.string.share_error); return; }
                    owner = profile;
                    Button save = findViewById(R.id.share_save);
                    save.setOnClickListener(v -> save(link, caption.getText().toString().trim()));
                    save.setEnabled(true);
                });
            } catch (RuntimeException unavailable) {
                runOnUiThread(() -> message(R.string.share_error));
            }
        });
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("shareOwner", owner);
    }

    private void save(SharedPlaceLink link, String edited) {
        findViewById(R.id.share_save).setEnabled(false);
        findViewById(R.id.share_cancel).setEnabled(false);
        findViewById(R.id.share_caption).setEnabled(false);
        setFinishOnTouchOutside(false);
        String caption = !edited.isEmpty() && !edited.equals(link.caption) && !edited.contains("📍")
                ? "📍 " + edited : edited;
        String profile = owner;
        worker.execute(() -> {
            try (TravelShareInbox inbox = new TravelShareInbox(this)) {
                TravelShareInbox.Result saved = inbox.save(profile, link, caption, System.currentTimeMillis());
                runOnUiThread(() -> {
                    if (saved == TravelShareInbox.Result.SAVED) TravelSharePlugin.inboxChanged();
                    if (isFinishing() || isDestroyed()) return;
                    if (saved == TravelShareInbox.Result.FULL) { message(R.string.share_full); return; }
                    Toast.makeText(this, saved == TravelShareInbox.Result.SAVED
                            ? R.string.share_saved : R.string.share_duplicate, Toast.LENGTH_LONG).show();
                    finish();
                });
            } catch (RuntimeException unavailable) {
                runOnUiThread(() -> message(R.string.share_error));
            }
        });
    }

    private void message(int label) {
        if (isFinishing() || isDestroyed()) return;
        findViewById(R.id.share_host).setVisibility(View.GONE);
        findViewById(R.id.share_save).setVisibility(View.GONE);
        findViewById(R.id.share_caption).setVisibility(View.GONE);
        ((TextView) findViewById(R.id.share_info)).setText(label);
        Button cancel = findViewById(R.id.share_cancel);
        cancel.setEnabled(true);
        cancel.setText(android.R.string.ok);
    }
}
