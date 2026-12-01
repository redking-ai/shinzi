package com.shinzi.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class MusicActionReceiver extends BroadcastReceiver {
    public static final String ACTION_PLAY = "com.shinzi.app.ACTION_MUSIC_PLAY";
    public static final String ACTION_PAUSE = "com.shinzi.app.ACTION_MUSIC_PAUSE";
    public static final String ACTION_NEXT = "com.shinzi.app.ACTION_MUSIC_NEXT";
    public static final String ACTION_PREV = "com.shinzi.app.ACTION_MUSIC_PREV";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (ACTION_PLAY.equals(action)) {
            MusicForegroundService.sendCommand(context, MusicForegroundService.ACTION_RESUME, -1);
        } else if (ACTION_PAUSE.equals(action)) {
            MusicForegroundService.sendCommand(context, MusicForegroundService.ACTION_PAUSE, -1);
        } else if (ACTION_NEXT.equals(action)) {
            ShinziNotificationPlugin.notifyMusicControl("next", -1);
        } else if (ACTION_PREV.equals(action)) {
            ShinziNotificationPlugin.notifyMusicControl("prev", -1);
        }
    }
}
