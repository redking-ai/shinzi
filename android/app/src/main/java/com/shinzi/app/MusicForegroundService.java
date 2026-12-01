package com.shinzi.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MusicForegroundService extends Service {
    public static final String ACTION_UPDATE = "com.shinzi.app.MUSIC_UPDATE";
    public static final String ACTION_STOP = "com.shinzi.app.MUSIC_STOP";
    public static final String CHANNEL_ID = "shinzi_music_channel";
    public static final int NOTIF_ID = 9001;

    private MediaSession mediaSession;
    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;

    private String currentTitle = "Shinzi Music";
    private String currentArtist = "Playing";
    private String currentArtworkUrl = "";
    private Bitmap currentBitmap = null;
    private boolean currentIsPlaying = false;
    private long currentDurationMs = 180000;
    private long currentPositionMs = 0;

    public static void startOrUpdate(
            Context context,
            String title,
            String artist,
            String artworkUrl,
            boolean isPlaying,
            long durationSec,
            long positionSec
    ) {
        if (context == null) return;
        try {
            Intent intent = new Intent(context, MusicForegroundService.class);
            intent.setAction(ACTION_UPDATE);
            intent.putExtra("title", title);
            intent.putExtra("artist", artist);
            intent.putExtra("artworkUrl", artworkUrl);
            intent.putExtra("isPlaying", isPlaying);
            intent.putExtra("durationMs", Math.max(1000L, durationSec * 1000L));
            intent.putExtra("positionMs", Math.max(0L, positionSec * 1000L));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Throwable t) {
            android.util.Log.e("MusicForegroundService", "Failed to start/update music service", t);
        }
    }

    public static void stop(Context context) {
        if (context == null) return;
        try {
            Intent intent = new Intent(context, MusicForegroundService.class);
            intent.setAction(ACTION_STOP);
            context.startService(intent);
        } catch (Throwable ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        initMediaSession();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Shinzi Music Player",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Media playback controls for Shinzi Music");
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void initMediaSession() {
        mediaSession = new MediaSession(this, "ShinziMusicSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                ShinziNotificationPlugin.notifyMusicControl("play", -1);
            }

            @Override
            public void onPause() {
                ShinziNotificationPlugin.notifyMusicControl("pause", -1);
            }

            @Override
            public void onSkipToNext() {
                ShinziNotificationPlugin.notifyMusicControl("next", -1);
            }

            @Override
            public void onSkipToPrevious() {
                ShinziNotificationPlugin.notifyMusicControl("prev", -1);
            }

            @Override
            public void onSeekTo(long pos) {
                ShinziNotificationPlugin.notifyMusicControl("seek", pos);
            }
        });
        mediaSession.setActive(true);
    }

    private void requestAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build();
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                            .setAudioAttributes(attrs)
                            .setAcceptsDelayedFocusGain(true)
                            .setOnAudioFocusChangeListener(focusChange -> {
                                // Keep playback resilient; only pause on permanent loss if desired
                            })
                            .build();
                }
                audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                audioManager.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
        } catch (Throwable ignored) {}
    }

    private void acquireWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && (wakeLock == null || !wakeLock.isHeld())) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Shinzi:MusicWakeLock");
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Throwable ignored) {}
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Throwable ignored) {}
            wakeLock = null;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            releaseWakeLock();
            if (mediaSession != null) {
                mediaSession.setActive(false);
            }
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_UPDATE.equals(intent.getAction())) {
            String title = intent.getStringExtra("title");
            String artist = intent.getStringExtra("artist");
            String artworkUrl = intent.getStringExtra("artworkUrl");
            currentIsPlaying = intent.getBooleanExtra("isPlaying", false);
            currentDurationMs = intent.getLongExtra("durationMs", 180000L);
            currentPositionMs = intent.getLongExtra("positionMs", 0L);

            if (title != null && !title.isEmpty()) currentTitle = title;
            if (artist != null && !artist.isEmpty()) currentArtist = artist;

            if (currentIsPlaying) {
                requestAudioFocus();
                acquireWakeLock();
            } else {
                releaseWakeLock();
            }

            updateMediaSessionState();
            postForegroundNotification();

            if (artworkUrl != null && !artworkUrl.isEmpty() && !artworkUrl.equals(currentArtworkUrl)) {
                currentArtworkUrl = artworkUrl;
                fetchArtworkAsync(artworkUrl);
            }
        }

        return START_STICKY;
    }

    private void updateMediaSessionState() {
        if (mediaSession == null) return;

        long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SEEK_TO;

        int state = currentIsPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        PlaybackState playbackState = new PlaybackState.Builder()
                .setActions(actions)
                .setState(state, currentPositionMs, currentIsPlaying ? 1.0f : 0f)
                .build();
        mediaSession.setPlaybackState(playbackState);

        MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, "Shinzi Music")
                .putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);

        if (currentBitmap != null) {
            metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, currentBitmap);
            metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ART, currentBitmap);
        }
        mediaSession.setMetadata(metaBuilder.build());
    }

    private void postForegroundNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                9100,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent prevIntent = PendingIntent.getBroadcast(
                this,
                9101,
                new Intent(this, MusicActionReceiver.class).setAction(MusicActionReceiver.ACTION_PREV),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent toggleIntent = PendingIntent.getBroadcast(
                this,
                9102,
                new Intent(this, MusicActionReceiver.class).setAction(
                        currentIsPlaying ? MusicActionReceiver.ACTION_PAUSE : MusicActionReceiver.ACTION_PLAY
                ),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent nextIntent = PendingIntent.getBroadcast(
                this,
                9103,
                new Intent(this, MusicActionReceiver.class).setAction(MusicActionReceiver.ACTION_NEXT),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(this);
        }

        int playPauseIcon = currentIsPlaying
                ? android.R.drawable.ic_media_pause
                : android.R.drawable.ic_media_play;
        String playPauseTitle = currentIsPlaying ? "Pause" : "Play";

        builder.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(currentTitle)
                .setContentText(currentArtist)
                .setSubText("Shinzi Music")
                .setContentIntent(contentIntent)
                .setOngoing(currentIsPlaying)
                .setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, "Previous", prevIntent).build())
                .addAction(new Notification.Action.Builder(playPauseIcon, playPauseTitle, toggleIntent).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, "Next", nextIntent).build())
                .setStyle(new Notification.MediaStyle()
                        .setMediaSession(mediaSession.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2));

        if (currentBitmap != null) {
            builder.setLargeIcon(currentBitmap);
        }

        Notification notif = builder.build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, notif);
        }
    }

    private void fetchArtworkAsync(final String urlStr) {
        new Thread(() -> {
            try {
                URL url = new URL(urlStr);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.setDoInput(true);
                conn.connect();
                try (InputStream is = conn.getInputStream()) {
                    Bitmap bmp = BitmapFactory.decodeStream(is);
                    if (bmp != null && urlStr.equals(currentArtworkUrl)) {
                        currentBitmap = bmp;
                        updateMediaSessionState();
                        postForegroundNotification();
                    }
                }
            } catch (Throwable ignored) {}
        }).start();
    }

    @Override
    public void onDestroy() {
        releaseWakeLock();
        if (mediaSession != null) {
            try {
                mediaSession.release();
            } catch (Throwable ignored) {}
            mediaSession = null;
        }
        super.onDestroy();
    }
}
