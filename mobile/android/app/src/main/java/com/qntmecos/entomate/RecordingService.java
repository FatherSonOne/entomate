package com.qntmecos.entomate;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/**
 * Holds the microphone for the page while Entomate is not on screen. The page does the
 * recording; without a running microphone service Android feeds it silence as soon as
 * another app is in front. It must start while Entomate is on screen.
 */
public class RecordingService extends Service {

    private static final String CHANNEL = "recording";
    private static final int NOTICE_ID = 1;
    /** Longer than any meeting; only there so a lost stop cannot drain the battery for good. */
    private static final long WAKE_LIMIT_MS = 12 * 60 * 60 * 1000L;

    private PowerManager.WakeLock wakeLock;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            ServiceCompat.startForeground(this, NOTICE_ID, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } catch (RuntimeException refused) {
            // The page still watches the microphone itself and says when it is cut off.
            Log.w("Entomate", "Android refused the recording service", refused);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "entomate:recording");
            wakeLock.setReferenceCounted(false);
        }
        wakeLock.acquire(WAKE_LIMIT_MS);
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification notice() {
        NotificationChannel channel = new NotificationChannel(
            CHANNEL,
            getString(R.string.recording_channel),
            NotificationManager.IMPORTANCE_LOW
        );
        getSystemService(NotificationManager.class).createNotificationChannel(channel);

        // Same intent as the launcher: brings the open window forward without reloading it.
        Intent open = new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_recording)
            .setColor(0xFFFF3B5C)
            .setContentTitle(getString(R.string.recording_title))
            .setContentText(getString(R.string.recording_text))
            .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setOngoing(true)
            .build();
    }
}
