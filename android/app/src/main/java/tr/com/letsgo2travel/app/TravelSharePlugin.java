package tr.com.letsgo2travel.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "TravelShare")
public final class TravelSharePlugin extends Plugin {
    // Both activities run in this process. Notify only a live bridge, without
    // broadcasting link data or keeping the activity alive. A cold app uses list().
    private static WeakReference<TravelSharePlugin> active = new WeakReference<>(null);

    @Override public void load() { active = new WeakReference<>(this); }

    @Override protected void handleOnDestroy() {
        if (active.get() == this) active.clear();
    }

    static void inboxChanged() {
        TravelSharePlugin plugin = active.get();
        if (plugin != null) plugin.notifyListeners("inboxChanged", new JSObject());
    }

    private interface Action {
        void run(TravelShareInbox inbox, String profile, JSObject result) throws Exception;
    }

    private void perform(PluginCall call, Action action) {
        try (TravelShareInbox inbox = new TravelShareInbox(getContext())) {
            String owner = TravelShareInbox.profile(call.getString("owner"));
            JSObject response = new JSObject();
            action.run(inbox, owner, response);
            call.resolve(response);
        } catch (Exception unavailable) {
            call.reject("Share inbox unavailable for this account", "SHARE_INBOX_UNAVAILABLE");
        }
    }

    @PluginMethod public void setOwner(PluginCall call) {
        perform(call, (inbox, owner, output) -> inbox.activate(owner));
    }

    @PluginMethod public void list(PluginCall call) {
        perform(call, (inbox, owner, output) -> output.put("items", inbox.items(owner, System.currentTimeMillis())));
    }

    @PluginMethod public void remove(PluginCall call) {
        perform(call, (inbox, owner, output) -> {
            Long createdAt = null;
            if (call.getData().has("createdAt")) {
                Object value = call.getData().opt("createdAt");
                if (!(value instanceof Number)) throw new IllegalArgumentException("Invalid share date");
                double timestamp = ((Number) value).doubleValue();
                if (!Double.isFinite(timestamp) || timestamp < 1 || timestamp > 8.64e15
                        || timestamp != Math.rint(timestamp)) throw new IllegalArgumentException("Invalid share date");
                createdAt = (long) timestamp;
            }
            if (!inbox.remove(owner, call.getString("id"), createdAt)) output.put("changed", true);
        });
    }

    @PluginMethod public void clearInbox(PluginCall call) {
        perform(call, (inbox, owner, output) -> inbox.clear(owner));
    }
}
