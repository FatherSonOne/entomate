package com.qntmecos.entomate;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.content.Intent;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import java.io.InputStream;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * The reason this app exists: a page's recording must go on while another app is in front.
 * Runs on a public page of the live site: the app gives the microphone to that address only.
 */
@RunWith(AndroidJUnit4.class)
public class BackgroundRecordingTest {

    private static final long AWAY_MS = 90_000;

    /** Counts quiet (all zero) and live readings, and the bytes MediaRecorder hands over. */
    private static final String RECORD =
        """
        window.probe = { state: 'starting' };
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(stream => {
          const ctx = new AudioContext(), meter = ctx.createAnalyser(), samples = new Float32Array(2048);
          ctx.createMediaStreamSource(stream).connect(meter);
          const p = window.probe = { state: 'on', live: 0, dead: 0, bytes: 0, hidden: false, audioMs: 0 };
          const recorder = new MediaRecorder(stream);
          recorder.ondataavailable = e => { p.bytes += e.data.size };
          recorder.start(5000);
          setInterval(() => {
            meter.getFloatTimeDomainData(samples);
            samples.some(s => Math.abs(s) > 1e-4) ? p.live++ : p.dead++;
            p.hidden = document.hidden; p.audioMs = Math.round(ctx.currentTime * 1000);
          }, 250);
        }).catch(e => { window.probe = { state: 'failed', error: String(e) } });
        """;

    @Rule
    public final GrantPermissionRule permissions = GrantPermissionRule.grant(
        Manifest.permission.RECORD_AUDIO,
        Manifest.permission.POST_NOTIFICATIONS
    );

    /** Kept, because the activity cannot be asked for it while the app is away. */
    private WebView page;

    @Test
    public void recordingGoesOnBehindAnotherApp() throws Exception {
        ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class);
        app.onActivity(a -> {
            page = a.getBridge().getWebView();
            page.loadUrl("https://entomate.logosvision.org/privacy");
        });
        waitFor("location.pathname === '/privacy' && document.readyState === 'complete'");
        script(RECORD);
        waitFor("window.probe && window.probe.state === 'on' && window.probe.live + window.probe.dead > 8");
        JSONObject onScreen = probe("on screen");

        // Without the service Android cuts the microphone. This is the control.
        script("window.probe.live = window.probe.dead = 0");
        shell("input keyevent KEYCODE_HOME");
        Thread.sleep(20_000);
        JSONObject unprotected = probe("away without the service");

        comeBack();
        app.onActivity(a -> a.startForegroundService(new Intent(a, RecordingService.class)));
        Thread.sleep(3000);
        script("window.probe.live = window.probe.dead = window.probe.bytes = 0");
        long audioBefore = probe("back, with the service").getLong("audioMs");
        shell("input keyevent KEYCODE_HOME");
        Thread.sleep(3000);
        shell("input keyevent KEYCODE_SLEEP");
        Thread.sleep(AWAY_MS);
        JSONObject kept = probe("away and locked, with the service");
        shell("input keyevent KEYCODE_WAKEUP");

        assertTrue("The emulator's microphone is silent, so this test proves nothing", onScreen.getInt("live") > onScreen.getInt("dead"));
        assertTrue("Android did not cut the microphone, so this test proves nothing", unprotected.getInt("dead") > 0);
        assertTrue("The page was not hidden", kept.getBoolean("hidden"));
        assertTrue("The microphone went silent: " + kept, kept.getInt("live") > 20 && kept.getInt("dead") <= kept.getInt("live") / 20);
        assertFalse("Android silenced the microphone: " + kept, kept.getBoolean("silencedByAndroid"));
        assertTrue("The page was frozen: " + kept, kept.getLong("audioMs") - audioBefore > AWAY_MS - 5000);
        assertTrue("Nothing was recorded: " + kept, kept.getInt("bytes") > 20_000);
    }

    private void comeBack() throws Exception {
        String component = InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName() + "/.MainActivity";
        shell("am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n " + component);
        waitFor("!document.hidden");
    }

    private JSONObject probe(String when) throws Exception {
        String json = script("JSON.stringify(window.probe)");
        JSONObject result = new JSONObject(new JSONTokener(json).nextValue().toString());
        // Android's own word on whether it feeds this app silence.
        AudioManager audio = InstrumentationRegistry.getInstrumentation().getTargetContext().getSystemService(AudioManager.class);
        result.put("silencedByAndroid", audio.getActiveRecordingConfigurations().stream().anyMatch(AudioRecordingConfiguration::isClientSilenced));
        Log.i("RecordingProbe", when + ": " + result);
        return result;
    }

    private void waitFor(String condition) throws Exception {
        String last = "";
        for (int i = 0; i < 60; i++) {
            if ("true".equals(script("Boolean(" + condition + ")"))) return;
            last = script("JSON.stringify([location.href, window.probe])");
            Thread.sleep(500);
        }
        throw new AssertionError("Timed out: " + condition + " at " + last);
    }

    private String script(String js) throws Exception {
        CompletableFuture<String> answer = new CompletableFuture<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> page.evaluateJavascript(js, answer::complete));
        return answer.get(20, TimeUnit.SECONDS);
    }

    private static void shell(String command) throws Exception {
        ParcelFileDescriptor out = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
        try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(out)) {
            in.readAllBytes();
        }
    }
}
