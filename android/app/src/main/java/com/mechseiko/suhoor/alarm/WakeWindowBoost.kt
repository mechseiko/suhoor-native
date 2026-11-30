package com.mechseiko.suhoor.alarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Build
import android.util.Log

/**
 * Makes the alarm loud before it rings, not after.
 *
 * The ring already forces STREAM_ALARM to maximum, but that can fail — some
 * builds refuse `setStreamVolume` while a Do Not Disturb restriction applies,
 * and a phone left on 10% then rings at 10%. The same volume is raised here at
 * the start of the wake-up window, with the ring-time attempt kept as the second
 * chance. Between the two, a user whose DND is off has the alarm at full volume
 * for the whole window.
 *
 * The previous level is saved and restored when the alarm is dismissed, so the
 * phone is left exactly as it was found.
 */
object WakeWindowBoost {

    private const val TAG = "WakeWindowBoost"
    private const val PREFS = "suhoor_wake_boost"
    private const val KEY_SAVED = "saved_volume"
    private const val KEY_APPLIED = "applied_at"
    private const val REQUEST_CODE = 41
    private const val ACTION = "com.mechseiko.suhoor.WAKE_WINDOW_BOOST"

    private fun prefs(context: Context) =
        context.applicationContext
            .createDeviceProtectedStorageContext()
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun pendingIntent(context: Context) =
        PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            Intent(context, WakeWindowReceiver::class.java).setAction(ACTION),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

    /** Schedules the boost at the start of the wake-up window. `atMs <= now` cancels. */
    fun schedule(context: Context, atMs: Long) {
        try {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            alarmManager.cancel(pendingIntent(context))

            if (atMs <= System.currentTimeMillis()) {
                Log.d(TAG, "No wake-window boost scheduled")
                return
            }

            val pi = pendingIntent(context)
            // Exact when allowed; otherwise the system will deliver it close to
            // the window, which is still before the alarm.
            try {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
            } catch (e: SecurityException) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
            }
            Log.d(TAG, "Wake-window boost scheduled in ${(atMs - System.currentTimeMillis()) / 60000} min")
        } catch (e: Exception) {
            Log.w(TAG, "Could not schedule the wake-window boost: ${e.message}")
        }
    }

    /**
     * Raises STREAM_ALARM to maximum, remembering the previous level. Silently:
     * a volume panel opening at 3am would be worse than the problem it fixes.
     */
    fun apply(context: Context) {
        try {
            val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            if (max <= 0) return

            val current = audioManager.getStreamVolume(AudioManager.STREAM_ALARM)

            // Only save once per window: a second call must not overwrite the
            // real original with the already-boosted level.
            if (prefs(context).getInt(KEY_SAVED, -1) < 0) {
                prefs(context).edit()
                    .putInt(KEY_SAVED, current)
                    .putLong(KEY_APPLIED, System.currentTimeMillis())
                    .apply()
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                try {
                    audioManager.adjustStreamVolume(
                        AudioManager.STREAM_ALARM,
                        AudioManager.ADJUST_UNMUTE,
                        0
                    )
                } catch (e: Exception) {
                    Log.w(TAG, "Could not unmute the alarm stream: ${e.message}")
                }
            }

            if (current < max) {
                audioManager.setStreamVolume(AudioManager.STREAM_ALARM, max, 0)
            }

            val after = audioManager.getStreamVolume(AudioManager.STREAM_ALARM)
            Log.d(TAG, "Alarm volume $current → $after (max $max)")
        } catch (e: Exception) {
            Log.w(TAG, "Could not raise the alarm volume early: ${e.message}")
        }
    }

    /** Puts the alarm stream back to the level it had before the window. */
    fun restore(context: Context) {
        try {
            val saved = prefs(context).getInt(KEY_SAVED, -1)
            if (saved < 0) return

            val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            if (max > 0 && saved <= max) {
                audioManager.setStreamVolume(AudioManager.STREAM_ALARM, saved, 0)
                Log.d(TAG, "Alarm volume restored to $saved")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not restore the alarm volume: ${e.message}")
        } finally {
            prefs(context).edit().remove(KEY_SAVED).remove(KEY_APPLIED).apply()
        }
    }
}

/** Delivers [WakeWindowBoost.apply] at the start of the wake-up window. */
class WakeWindowReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        try {
            WakeWindowBoost.apply(context)
        } catch (e: Exception) {
            Log.w("WakeWindowReceiver", "Boost failed: ${e.message}")
        }
    }
}
