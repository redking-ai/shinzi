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
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MusicForegroundService extends Service {
    public static final String ACTION_PLAY_TRACK = "com.shinzi.app.MUSIC_PLAY_TRACK";
    public static final String ACTION_PAUSE = "com.shinzi.app.MUSIC_PAUSE_CMD";
    public static final String ACTION_RESUME = "com.shinzi.app.MUSIC_RESUME_CMD";
    public static final String ACTION_SEEK = "com.shinzi.app.MUSIC_SEEK_CMD";
    public static final String ACTION_STOP = "com.shinzi.app.MUSIC_STOP";
    public static final String CHANNEL_ID = "shinzi_music_channel";
    public static final int NOTIF_ID = 9001;

    private static MusicForegroundService sInstance = null;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WebView bgWebView = null;
    private boolean webViewReady = false;
    private String pendingVideoId = null;

    private MediaSession mediaSession;
    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;

    private String currentVideoId = "";
    private String currentTitle = "Shinzi Music";
    private String currentArtist = "Playing";
    private String currentArtworkUrl = "";
    private Bitmap currentBitmap = null;
    private boolean currentIsPlaying = false;
    private long currentDurationMs = 180000;
    private long currentPositionMs = 0;

    public static void playTrack(
            Context context,
            String videoId,
            String title,
            String artist,
            String artworkUrl,
            long durationSec
    ) {
        if (context == null || videoId == null || videoId.isEmpty()) return;
        try {
            Intent intent = new Intent(context, MusicForegroundService.class);
            intent.setAction(ACTION_PLAY_TRACK);
            intent.putExtra("videoId", videoId);
            intent.putExtra("title", title);
            intent.putExtra("artist", artist);
            intent.putExtra("artworkUrl", artworkUrl);
            intent.putExtra("durationMs", Math.max(1000L, durationSec * 1000L));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Throwable t) {
            android.util.Log.e("MusicForegroundService", "Failed to start playTrack", t);
        }
    }

    public static void sendCommand(Context context, String action, long seekSec) {
        if (context == null) return;
        try {
            Intent intent = new Intent(context, MusicForegroundService.class);
            intent.setAction(action);
            if (seekSec >= 0) {
                intent.putExtra("seekSec", seekSec);
            }
            context.startService(intent);
        } catch (Throwable ignored) {}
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
        sInstance = this;
        createChannel();
        initMediaSession();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        initBackgroundWebView();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void initBackgroundWebView() {
        mainHandler.post(() -> {
            try {
                bgWebView = new WebView(getApplicationContext());
                WebSettings ws = bgWebView.getSettings();
                ws.setJavaScriptEnabled(true);
                ws.setDomStorageEnabled(true);
                ws.setMediaPlaybackRequiresUserGesture(false);
                ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                bgWebView.layout(0, 0, 320, 180);
                bgWebView.setWebViewClient(new WebViewClient());
                bgWebView.addJavascriptInterface(new NativeMusicJsBridge(), "ShinziNativeBridge");

                String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>"
                        + "<body style='margin:0;background:#000;'>"
                        + "<div id='player'></div>"
                        + "<script src='https://www.youtube.com/iframe_api'></script>"
                        + "<script>"
                        + "var player = null;"
                        + "var ready = false;"
                        + "var pendingId = null;"
                        + "var userPaused = false;"
                        + "var isSeeking = false;"
                        + "var autoResumeRetries = 0;"
                        + "var progressTimer = null;"
                        + "function onYouTubeIframeAPIReady() {"
                        + "  player = new YT.Player('player', {"
                        + "    width: '320', height: '180',"
                        + "    playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0, origin: 'https://shinzi.vercel.app' },"
                        + "    events: {"
                        + "      onReady: function() {"
                        + "        ready = true;"
                        + "        player.setVolume(100);"
                        + "        ShinziNativeBridge.onPlayerReady();"
                        + "        if (pendingId) { var vid = pendingId; pendingId = null; loadTrack(vid); }"
                        + "      },"
                        + "      onStateChange: function(e) {"
                        + "        if (!window.YT) return;"
                        + "        if (e.data === YT.PlayerState.PLAYING) {"
                        + "          userPaused = false;"
                        + "          isSeeking = false;"
                        + "          autoResumeRetries = 0;"
                        + "          startTimer();"
                        + "          var cur = player.getCurrentTime ? (player.getCurrentTime() || 0) : 0;"
                        + "          var dur = player.getDuration ? (player.getDuration() || 0) : 0;"
                        + "          ShinziNativeBridge.onStateChanged(true, cur, dur);"
                        + "        } else if (e.data === YT.PlayerState.PAUSED) {"
                        + "          if (isSeeking) return;"
                        + "          if (!userPaused && autoResumeRetries < 2) {"
                        + "            autoResumeRetries++;"
                        + "            setTimeout(function() { if (!userPaused && player && player.playVideo) player.playVideo(); }, 150);"
                        + "            return;"
                        + "          }"
                        + "          stopTimer();"
                        + "          var cur = player.getCurrentTime ? (player.getCurrentTime() || 0) : 0;"
                        + "          var dur = player.getDuration ? (player.getDuration() || 0) : 0;"
                        + "          ShinziNativeBridge.onStateChanged(false, cur, dur);"
                        + "        } else if (e.data === YT.PlayerState.ENDED) {"
                        + "          stopTimer();"
                        + "          ShinziNativeBridge.onTrackEnded();"
                        + "        }"
                        + "      },"
                        + "      onError: function(err) {"
                        + "        ShinziNativeBridge.onTrackError(err ? err.data : -1);"
                        + "      }"
                        + "    }"
                        + "  });"
                        + "}"
                        + "function startTimer() {"
                        + "  stopTimer();"
                        + "  progressTimer = setInterval(function() {"
                        + "    if (player && player.getCurrentTime) {"
                        + "      var cur = player.getCurrentTime() || 0;"
                        + "      var dur = player.getDuration ? (player.getDuration() || 0) : 0;"
                        + "      ShinziNativeBridge.onProgress(cur, dur);"
                        + "    }"
                        + "  }, 500);"
                        + "}"
                        + "function stopTimer() {"
                        + "  if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }"
                        + "}"
                        + "function loadTrack(videoId) {"
                        + "  userPaused = false;"
                        + "  isSeeking = false;"
                        + "  autoResumeRetries = 0;"
                        + "  if (!ready || !player || !player.loadVideoById) { pendingId = videoId; return; }"
                        + "  player.loadVideoById({ videoId: videoId, startSeconds: 0 });"
                        + "}"
                        + "function pauseTrack() {"
                        + "  userPaused = true;"
                        + "  if (player && player.pauseVideo) player.pauseVideo();"
                        + "}"
                        + "function resumeTrack() {"
                        + "  userPaused = false;"
                        + "  autoResumeRetries = 0;"
                        + "  if (player && player.playVideo) player.playVideo();"
                        + "}"
                        + "function seekTrack(sec) {"
                        + "  isSeeking = true;"
                        + "  setTimeout(function() { isSeeking = false; }, 1200);"
                        + "  if (player && player.seekTo) {"
                        + "    player.seekTo(sec, true);"
                        + "    if (!userPaused && player.playVideo) player.playVideo();"
                        + "  }"
                        + "}"
                        + "</script></body></html>";

                bgWebView.loadDataWithBaseURL("https://shinzi.vercel.app/", html, "text/html", "UTF-8", null);
                bgWebView.onResume();
                bgWebView.resumeTimers();
            } catch (Throwable t) {
                android.util.Log.e("MusicForegroundService", "Failed to init background WebView", t);
            }
        });
    }

    private class NativeMusicJsBridge {
        @JavascriptInterface
        public void onPlayerReady() {
            webViewReady = true;
            if (pendingVideoId != null && !pendingVideoId.isEmpty()) {
                final String vid = pendingVideoId;
                pendingVideoId = null;
                evalPlayerJs("loadTrack('" + vid.replace("'", "") + "');");
            }
        }

        @JavascriptInterface
        public void onStateChanged(boolean playing, double currentSec, double durationSec) {
            currentIsPlaying = playing;
            ShinziNotificationPlugin.hasActiveMusic = playing;
            currentPositionMs = Math.max(0L, Math.round(currentSec * 1000.0));
            if (durationSec > 0) {
                currentDurationMs = Math.round(durationSec * 1000.0);
            }
            if (playing) {
                acquireWakeLock();
            } else {
                releaseWakeLock();
            }
            mainHandler.post(() -> {
                updateMediaSessionState();
                postForegroundNotification();
                ShinziNotificationPlugin.notifyMusicSync(playing, currentSec, durationSec > 0 ? durationSec : (currentDurationMs / 1000.0));
            });
        }

        @JavascriptInterface
        public void onProgress(double currentSec, double durationSec) {
            currentPositionMs = Math.max(0L, Math.round(currentSec * 1000.0));
            if (durationSec > 0) {
                currentDurationMs = Math.round(durationSec * 1000.0);
            }
            mainHandler.post(() -> {
                ShinziNotificationPlugin.notifyMusicSync(currentIsPlaying, currentSec, durationSec > 0 ? durationSec : (currentDurationMs / 1000.0));
                if (Math.round(currentSec) % 5 == 0) {
                    updateMediaSessionState();
                }
            });
        }

        @JavascriptInterface
        public void onTrackEnded() {
            mainHandler.post(() -> ShinziNotificationPlugin.notifyMusicControl("ended", -1));
        }

        @JavascriptInterface
        public void onTrackError(int code) {
            mainHandler.post(() -> ShinziNotificationPlugin.notifyMusicControl("next", -1));
        }
    }

    private void evalPlayerJs(final String js) {
        mainHandler.post(() -> {
            if (bgWebView != null) {
                try {
                    bgWebView.onResume();
                    bgWebView.resumeTimers();
                    bgWebView.evaluateJavascript(js, null);
                } catch (Throwable ignored) {}
            }
        });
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
                evalPlayerJs("resumeTrack();");
            }

            @Override
            public void onPause() {
                evalPlayerJs("pauseTrack();");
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
                currentPositionMs = Math.max(0L, pos);
                evalPlayerJs("seekTrack(" + (pos / 1000.0) + ");");
                updateMediaSessionState();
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
                                if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                                    evalPlayerJs("pauseTrack();");
                                }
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
            ShinziNotificationPlugin.hasActiveMusic = false;
            releaseWakeLock();
            if (mediaSession != null) {
                mediaSession.setActive(false);
            }
            evalPlayerJs("pauseTrack();");
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_PLAY_TRACK.equals(action)) {
            String videoId = intent.getStringExtra("videoId");
            String title = intent.getStringExtra("title");
            String artist = intent.getStringExtra("artist");
            String artworkUrl = intent.getStringExtra("artworkUrl");
            currentDurationMs = intent.getLongExtra("durationMs", 180000L);
            currentPositionMs = 0L;
            currentIsPlaying = true;
            ShinziNotificationPlugin.hasActiveMusic = true;

            if (title != null && !title.isEmpty()) currentTitle = title;
            if (artist != null && !artist.isEmpty()) currentArtist = artist;

            acquireWakeLock();

            updateMediaSessionState();
            postForegroundNotification();

            if (artworkUrl != null && !artworkUrl.isEmpty() && !artworkUrl.equals(currentArtworkUrl)) {
                currentArtworkUrl = artworkUrl;
                currentBitmap = null;
                fetchArtworkAsync(artworkUrl);
            }

            if (videoId != null && !videoId.isEmpty()) {
                currentVideoId = videoId;
                if (webViewReady) {
                    evalPlayerJs("loadTrack('" + videoId.replace("'", "") + "');");
                } else {
                    pendingVideoId = videoId;
                }
            }
        } else if (ACTION_PAUSE.equals(action)) {
            currentIsPlaying = false;
            ShinziNotificationPlugin.hasActiveMusic = false;
            evalPlayerJs("pauseTrack();");
            updateMediaSessionState();
            postForegroundNotification();
        } else if (ACTION_RESUME.equals(action)) {
            currentIsPlaying = true;
            ShinziNotificationPlugin.hasActiveMusic = true;
            acquireWakeLock();
            evalPlayerJs("resumeTrack();");
            updateMediaSessionState();
            postForegroundNotification();
        } else if (ACTION_SEEK.equals(action)) {
            long seekSec = intent.getLongExtra("seekSec", 0L);
            currentPositionMs = Math.max(0L, seekSec * 1000L);
            evalPlayerJs("seekTrack(" + seekSec + ");");
            updateMediaSessionState();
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
                        mainHandler.post(() -> {
                            updateMediaSessionState();
                            postForegroundNotification();
                        });
                    }
                }
            } catch (Throwable ignored) {}
        }).start();
    }

    @Override
    public void onDestroy() {
        sInstance = null;
        releaseWakeLock();
        if (bgWebView != null) {
            try {
                bgWebView.destroy();
            } catch (Throwable ignored) {}
            bgWebView = null;
        }
        if (mediaSession != null) {
            try {
                mediaSession.release();
            } catch (Throwable ignored) {}
            mediaSession = null;
        }
        super.onDestroy();
    }
}
