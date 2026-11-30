package com.mechseiko.suhoor.alarm

import android.app.AlarmManager
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat

/**
 * Checks the phone's alarm readiness through the night, without the user having
 * to open the app.
 *
 * The reliability card on Home already caught a muted ringer, DND or a low alarm
 * stream — but only when the app was open. A user who set their intention in the
 * evening and went to sleep never saw it, and woke up to an alarm that was quiet
 * because of a setting they had forgotten.
 *
 * This runs from 20:00 until the night's cutoff (15 minutes before suhoor), every
 * 30 minutes, using the AlarmManager plumbing this app already owns — no
 * WorkManager, no new dependency. It only runs while the user has an armed
 * intention for tonight, and it stays silent when everything is fine.
 *
 * It deliberately does NOT change the user's volume. Lowering the volume is a
 * choice; silently raising it is not ours to make. The notification says what is
 * wrong and opens the app, where the fix is one tap.
 */
class DeviceCheckReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "DeviceCheck"
        const val ACTION_DEVICE_CHECK = "com.mechseiko.suhoor.DEVICE_CHECK"

        /** Quiet hours begin: 20:00 local. */
        private const val START_HOUR = 20
        private const val INTERVAL_MS = 30L * 60L * 1000L
        private const val NOTIFICATION_ID = 7801
        private const val CHANNEL_ID = "suhoor_device_check"

        private fun prefs(context: Context) =
            context.applicationContext
                .createDeviceProtectedStorageContext()
                .getSharedPreferences("suhoor_night_watch", Context.MODE_PRIVATE)

        fun isEnabled(context: Context): Boolean =
            prefs(context).getBoolean("enabled", false)

        /** `untilMs` is tonight's cutoff; 0 disables the watch. */
        fun setEnabled(context: Context, enabled: Boolean, untilMs: Long) {
            prefs(context).edit()
                .putBoolean("enabled", enabled && untilMs > 0)
                .putLong("until_ms", untilMs)
                .apply()
            if (enabled && untilMs > 0) scheduleNext(context, System.currentTimeMillis())
            else cancel(context)
        }

        private fun cancel(context: Context) {
            try {
                val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
                alarmManager.cancel(pendingIntent(context, 0))
            } catch (e: Exception) {
                Log.w(TAG, "Could not cancel the device check: ${e.message}")
            }
        }

        private fun pendingIntent(context: Context, requestCode: Int) =
            android.app.PendingIntent.getBroadcast(
                context,
                requestCode,
                Intent(context, DeviceCheckReceiver::class.java).setAction(ACTION_DEVICE_CHECK),
                android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE
            )

        /**
         * Next check: 20:00 tonight if we are before that, otherwise 30 minutes
         * from now. Stops once the cutoff has passed.
         */
        fun scheduleNext(context: Context, now: Long = System.currentTimeMillis()) {
            val stored = prefs(context).getLong("until_ms", 0L)
            if (!isEnabled(context) || stored <= now) return

            val startOfQuiet = java.util.Calendar.getInstance().apply {
                timeInMillis = now
                set(java.util.Calendar.HOUR_OF_DAY, START_HOUR)
                set(java.util.Calendar.MINUTE, 0)
                set(java.util.Calendar.SECOND, 0)
                set(java.util.Calendar.MILLISECOND, 0)
            }.timeInMillis

            val next = if (now < startOfQuiet) startOfQuiet else now + INTERVAL_MS
            if (next >= stored) return

            try {
                val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
                // Not setAlarmClock: this must not wake the screen or make sound.
                alarmManager.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    next,
                    pendingIntent(context, 0)
                )
                Log.d(TAG, "Next device check in ${(next - now) / 60000} min")
            } catch (e: Exception) {
                Log.w(TAG, "Could not schedule the device check: ${e.message}")
            }
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        try {
            if (intent?.action != ACTION_DEVICE_CHECK) return
            if (!isEnabled(context)) return

            val problems = findProblems(context)
            if (problems.isNotEmpty()) notify(context, problems)

            // Keep the watch alive for the rest of the night.
            scheduleNext(context)
        } catch (e: Exception) {
            Log.w(TAG, "Device check failed: ${e.message}")
            try {
                scheduleNext(context)
            } catch (ignored: Exception) {
            }
        }
    }

    /** The same three problems Home's card knows about, checked natively. */
    private fun findProblems(context: Context): List<String> {
        val found = mutableListOf<String>()
        try {
            val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

            val current = audioManager.getStreamVolume(AudioManager.STREAM_ALARM)
            val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            val muted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                audioManager.isStreamMute(AudioManager.STREAM_ALARM)
            } else {
                current == 0
            }
            if (muted || (max > 0 && current * 100 / max < 50)) {
                found.add("volume")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the alarm volume: ${e.message}")
        }

        try {
            val notificationManager =
                context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val filter = notificationManager.currentInterruptionFilter
                if (filter != NotificationManager.INTERRUPTION_FILTER_ALL) {
                    found.add("dnd")
                }
            }
            val ringerOk = audioManagerRingerIsLoud(context)
            if (!ringerOk) found.add("ringer")
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the interruption state: ${e.message}")
        }

        return found
    }

    private fun audioManagerRingerIsLoud(context: Context): Boolean {
        return try {
            val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                !audioManager.isStreamMute(AudioManager.STREAM_RING)
            } else {
                audioManager.ringerMode == AudioManager.RINGER_MODE_NORMAL
            }
        } catch (e: Exception) {
            true
        }
    }

    private fun notify(context: Context, problems: List<String>) {
        try {
            ensureChannel(context)

            val openApp = context.packageManager.getLaunchIntentForPackage(context.packageName)
                ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)

            val body = when {
                problems.contains("volume") && problems.contains("dnd") ->
                    "Your alarm volume is low and Do Not Disturb is on. Tap to fix before suhoor."
                problems.contains("volume") ->
                    "Your alarm volume is low. Tap to fix it before suhoor."
                problems.contains("dnd") ->
                    "Do Not Disturb is on, so your alarm may not be heard. Tap to fix it."
                else ->
                    "Your phone is on silent. Tap to turn the ringer back on."
            }

            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Your alarm may not wake you")
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)

            if (openApp != null) {
                builder.setContentIntent(
                    android.app.PendingIntent.getActivity(
                        context,
                        0,
                        openApp,
                        android.app.PendingIntent.FLAG_UPDATE_CURRENT or
                            android.app.PendingIntent.FLAG_IMMUTABLE
                    )
                )
            }

            val notificationManager =
                context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.notify(NOTIFICATION_ID, builder.build())
            Log.d(TAG, "Notified about: ${problems.joinToString()}")
        } catch (e: Exception) {
            Log.w(TAG, "Could not post the device check notification: ${e.message}")
        }
    }

    /**
     * Its own channel, on purpose: this is a warning, not an alarm. It must not
     * inherit the alarm channel's `bypassDnd`, and it must not make sound.
     */
    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val notificationManager =
                context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (notificationManager.getNotificationChannel(CHANNEL_ID) != null) return

            val channel = android.app.NotificationChannel(
                CHANNEL_ID,
                "Alarm readiness",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Warns when your phone's settings could silence the alarm"
                setShowBadge(true)
                enableVibration(false)
                setSound(null, null)
            }
            notificationManager.createNotificationChannel(channel)
        } catch (e: Exception) {
            Log.w(TAG, "Could not create the device check channel: ${e.message}")
        }
    }
}
