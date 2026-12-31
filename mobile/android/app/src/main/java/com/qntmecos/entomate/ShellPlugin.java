package com.qntmecos.entomate;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Window;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.browser.auth.AuthTabIntent;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.ColorUtils;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/** What the web app asks of the phone. The page's side is frontend/src/services/nativeShell.ts. */
@CapacitorPlugin(
    name = "EntomateShell",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class ShellPlugin extends Plugin {

    private record SavingFile(Uri uri, OutputStream out) {}

    private final Map<String, SavingFile> saving = new ConcurrentHashMap<>();
    /** The app's own dark ground, until the page names its colour. */
    private int barColor = Color.parseColor("#0A0A0B");

    private ActivityResultLauncher<Intent> signInTab;

    @Override
    public void load() {
        signInTab = AuthTabIntent.registerActivityResultLauncher(getActivity(), result -> {
            if (result.resultCode == AuthTabIntent.RESULT_OK && result.resultUri != null) returned(result.resultUri);
        });
        getActivity().getWindow().getDecorView().post(this::paintBars);
    }

    /** The app was opened by a link from a browser. Kept until the page is ready to hear it. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        Uri link = intent.getData();
        if (link == null || !getContext().getPackageName().equals(link.getScheme())) return;
        intent.setData(null); // Android hands the same intent back when it rebuilds the window.
        returned(link);
    }

    private void returned(Uri link) {
        notifyListeners("returned", new JSObject().put("url", link.toString()), true);
    }

    @Override
    protected void handleOnDestroy() {
        // The page that was recording is gone, and the microphone with it.
        getContext().stopService(new Intent(getContext(), RecordingService.class));
        for (String id : saving.keySet()) discard(id);
    }

    /**
     * An Auth Tab hands the final address straight back to us. A browser without Auth Tabs shows
     * an ordinary tab, and the address comes in as a link (handleOnNewIntent).
     */
    @PluginMethod
    public void openSignIn(PluginCall call) {
        Uri url = Uri.parse(call.getString("url", ""));
        if (!"https".equals(url.getScheme())) {
            call.reject("Not a web address");
            return;
        }
        try {
            new AuthTabIntent.Builder().build().launch(signInTab, url, getContext().getPackageName());
            call.resolve();
        } catch (ActivityNotFoundException noBrowser) {
            call.reject("No browser on this phone");
        }
    }

    @PluginMethod
    public void keepRecording(PluginCall call) {
        int microphone = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO);
        if (microphone != PackageManager.PERMISSION_GRANTED) {
            call.reject("The microphone is not allowed");
            return;
        }
        if (!startService(call)) return;
        // The service runs either way. The permission only decides whether its notice shows.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") == PermissionState.PROMPT) {
            requestPermissionForAlias("notifications", call, "notificationsAnswered");
        } else {
            call.resolve();
        }
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        call.resolve();
    }

    private boolean startService(PluginCall call) {
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), RecordingService.class));
            return true;
        } catch (IllegalStateException notOnScreen) {
            call.reject("Android refused to keep recording");
            return false;
        }
    }

    @PluginMethod
    public void stopRecording(PluginCall call) {
        getContext().stopService(new Intent(getContext(), RecordingService.class));
        call.resolve();
    }

    /** The area behind the status and navigation bars, with icons that stay readable on it. */
    @PluginMethod
    public void setBars(PluginCall call) {
        final int color;
        try {
            color = Color.parseColor(call.getString("color", ""));
        } catch (IllegalArgumentException unreadable) {
            call.reject("Not a colour");
            return;
        }
        getActivity().runOnUiThread(() -> {
            barColor = color;
            paintBars();
            call.resolve();
        });
    }

    /** Capacitor follows the phone's own light or dark setting here; the page's choice wins. */
    @Override
    protected void handleOnConfigurationChanged(Configuration config) {
        getActivity().getWindow().getDecorView().post(this::paintBars);
    }

    private void paintBars() {
        Window window = getActivity().getWindow();
        window.getDecorView().setBackgroundColor(barColor);
        boolean light = ColorUtils.calculateLuminance(barColor) > 0.5;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(light);
        bars.setAppearanceLightNavigationBars(light);
    }

    @PluginMethod
    public void beginFile(PluginCall call) {
        ContentValues file = new ContentValues();
        file.put(MediaStore.Downloads.DISPLAY_NAME, call.getString("name", "entomate-file"));
        file.put(MediaStore.Downloads.MIME_TYPE, call.getString("mimeType", "application/octet-stream"));
        file.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        file.put(MediaStore.Downloads.IS_PENDING, 1);
        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = null;
        try {
            uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, file);
            OutputStream out = uri == null ? null : resolver.openOutputStream(uri);
            if (out == null) throw new IOException("No file");
            String id = UUID.randomUUID().toString();
            saving.put(id, new SavingFile(uri, out));
            call.resolve(new JSObject().put("id", id));
        } catch (IOException | RuntimeException failed) {
            if (uri != null) resolver.delete(uri, null, null);
            call.reject("The file could not be created");
        }
    }

    @PluginMethod
    public void appendFile(PluginCall call) {
        SavingFile file = saving.get(call.getString("id", ""));
        if (file == null) {
            call.reject("Unknown file");
            return;
        }
        try {
            file.out().write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException failed) {
            call.reject("The file could not be written");
        }
    }

    @PluginMethod
    public void finishFile(PluginCall call) {
        SavingFile file = saving.remove(call.getString("id", ""));
        if (file == null) {
            call.reject("Unknown file");
            return;
        }
        Context context = getContext();
        try {
            file.out().close();
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            context.getContentResolver().update(file.uri(), done, null, null);
        } catch (IOException failed) {
            context.getContentResolver().delete(file.uri(), null, null);
            call.reject("The file could not be saved");
            return;
        }
        getActivity().runOnUiThread(() -> Toast.makeText(context, R.string.saved_to_downloads, Toast.LENGTH_SHORT).show());
        call.resolve();
    }

    @PluginMethod
    public void cancelFile(PluginCall call) {
        discard(call.getString("id", ""));
        call.resolve();
    }

    private void discard(String id) {
        SavingFile file = saving.remove(id);
        if (file == null) return;
        try {
            file.out().close();
        } catch (IOException ignored) {
            // It is deleted next.
        }
        getContext().getContentResolver().delete(file.uri(), null, null);
    }
}
