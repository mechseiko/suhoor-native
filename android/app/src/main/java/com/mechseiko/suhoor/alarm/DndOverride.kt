package com.mechseiko.suhoor.alarm

import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.util.Log

/**
 * Lifts Do Not Disturb for the duration of an alarm, when the app is allowed to.
 *
 * This is the missing piece behind "the alarm refused to raise the volume".
 * Android refuses `setStreamVolume` while a DND restriction applies, and the
 * alarm channel's bypass only works with notification-policy access. With that
 * access granted, clearing the filter for the ring makes the volume change
 * allowed *and* lets the sound through — and the user's filter is put back when
 * the alarm is dismissed.
 *
 * Without the access nothing here runs and the app does not pretend otherwise:
 * the reliability card asks for it instead.
 */
object DndOverride {

    private const val TAG = "DndOverride"
    private const val PREFS = "suhoor_dnd_override"
    private const val KEY_PREVIOUS = "previous_filter"
    private const val KEY_ACTIVE = "active"

    private fun prefs(context: Context) =
        context.applicationContext
            .createDeviceProtectedStorageContext()
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun notificationManager(context: Context) =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    fun canControl(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false
        return try {
            notificationManager(context).isNotificationPolicyAccessGranted
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Clears the interruption filter for this ring, remembering what it was.
     * No-op when the app does not have policy access, or when DND is already off.
     */
    fun clearForAlarm(context: Context) {
        if (!canControl(context)) {
            Log.d(TAG, "No notification-policy access; DND left untouched")
            return
        }
        try {
            val manager = notificationManager(context)
            val current = manager.currentInterruptionFilter
            if (current == NotificationManager.INTERRUPTION_FILTER_ALL) return

            // Only remember the first change of the night.
            if (!prefs(context).getBoolean(KEY_ACTIVE, false)) {
                prefs(context).edit()
                    .putInt(KEY_PREVIOUS, current)
                    .putBoolean(KEY_ACTIVE, true)
                    .apply()
            }
            manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL)
            Log.d(TAG, "DND cleared for the alarm (was $current)")
        } catch (e: Exception) {
            Log.w(TAG, "Could not clear DND: ${e.message}")
        }
    }

    /** Puts the user's interruption filter back after the alarm. */
    fun restore(context: Context) {
        try {
            if (!prefs(context).getBoolean(KEY_ACTIVE, false)) return
            if (!canControl(context)) return

            val previous = prefs(context).getInt(
                KEY_PREVIOUS,
                NotificationManager.INTERRUPTION_FILTER_ALL
            )
            notificationManager(context).setInterruptionFilter(previous)
            Log.d(TAG, "DND restored to $previous")
        } catch (e: Exception) {
            Log.w(TAG, "Could not restore DND: ${e.message}")
        } finally {
            prefs(context).edit().remove(KEY_PREVIOUS).remove(KEY_ACTIVE).apply()
        }
    }
}
