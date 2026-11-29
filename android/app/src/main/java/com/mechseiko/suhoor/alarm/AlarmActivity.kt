package com.mechseiko.suhoor.alarm

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Vibrator
import android.os.VibratorManager
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.gson.Gson
import com.mechseiko.suhoor.MainActivity
import com.mechseiko.suhoor.R
import java.util.Date

/**
 * Full-screen alarm activity
 * Shows when alarm triggers, wakes device, and provides dismiss/snooze options
 */
class AlarmActivity : AppCompatActivity() {

    companion object {
        private var liveInstance: java.lang.ref.WeakReference<AlarmActivity>? = null

        /**
         * Closes the native alarm screen if it is still up.
         *
         * Called when MainActivity comes to the foreground. At that point the
         * React overlay renders the real dismissal screen (clock + PIN), so
         * leaving the native one behind showed the user two different alarm
         * screens for one alarm: this one while locked, the app's own after
         * unlocking.
         */
        fun finishIfShowing() {
            val activity = liveInstance?.get() ?: return
            try {
                if (!activity.isFinishing) activity.finish()
            } catch (e: Exception) {
                android.util.Log.w("AlarmActivity", "Could not finish: ${e.message}")
            }
        }
    }

    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var alarmData: AlarmData? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private val gson = Gson()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        liveInstance = java.lang.ref.WeakReference(this)

        // Set up full-screen flags to wake device and show on lock screen
        setupFullScreenFlags()

        setContentView(R.layout.alarm_activity)

        // Get alarm data from intent (now as JSON string)
        val alarmDataJson = intent.getStringExtra("alarm_data")
        alarmData = alarmDataJson?.let {
            try {
                gson.fromJson(it, AlarmData::class.java)
            } catch (e: Exception) {
                android.util.Log.e("AlarmActivity", "Error parsing alarm data", e)
                null
            }
        }

        // Initialize UI
        setupUI()

        // Acquire wake lock to keep device awake
        acquireWakeLock()

        // Close this screen at tonight's cutoff (15 minutes before suhoor ends),
        // so an undismissed alarm does not leave a dead alarm screen over the
        // lock screen after the service has already gone quiet.
        scheduleCutoffFinish()

        // The foreground service owns the looping sound + vibration. Only fall
        // back to playing here if it did not start (e.g. the service was killed
        // and the user reopened the alarm from its notification).
        Handler(Looper.getMainLooper()).postDelayed({
            if (!isFinishing && !AlarmForegroundService.isRunning) {
                startAlarmSound()
                startVibration()
            }
        }, 800)
    }

    /**
     * Finishes this screen at tonight's cutoff. The service stops the sound on
     * its own timer; this makes sure the screen does not outlive it. No-op when
     * no cutoff is known (the alarm then rings until dismissed, as before).
     */
    private fun scheduleCutoffFinish() {
        try {
            val remaining = AlarmCutoff.remainingMs(this)
            if (remaining < 0) return
            Handler(Looper.getMainLooper()).postDelayed({
                if (!isFinishing) {
                    android.util.Log.d("AlarmActivity", "Cutoff reached — closing the alarm screen")
                    stopAlarmSound()
                    stopVibration()
                    finish()
                }
            }, remaining)
        } catch (e: Exception) {
            android.util.Log.w("AlarmActivity", "Could not schedule the cutoff finish: ${e.message}")
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        liveInstance = null
        stopAlarmSound()
        stopVibration()
        releaseWakeLock()
        // Note: the foreground service is intentionally left running here. The
        // alarm stops only when the correct PIN is entered (JS dismissAlarm ->
        // AlarmBridge.stopAlarmService) or when the user dismisses the alarm.
        // Silencing it on activity teardown is what let users escape the alarm
        // by pressing Home / Back.
    }

    /**
     * Set up full-screen flags to wake device and show on lock screen
     */
    private fun setupFullScreenFlags() {
        // Turn screen on and show on lock screen
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }

        // The keyguard is deliberately NOT dismissed here.
        //
        // requestDismissKeyguard() on a device with a secure lock immediately
        // raises the system PIN/pattern bouncer on top of the alarm screen —
        // the user is woken by a loud alarm and cannot see who or what it is.
        // Dismissal now happens only when the user taps "Enter PIN"
        // (openAppForPin), which is also the moment it is actually needed.
        // FLAG_DISMISS_KEYGUARD is gone for the same reason: it only ever
        // affected insecure keyguards, and on those showWhenLocked already
        // shows the alarm on top.

        // Keep screen on
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // Set full screen
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        )
    }

    /**
     * Set up UI elements
     */
    private fun setupUI() {
        val titleTextView = findViewById<TextView>(R.id.alarm_title)
        val timeTextView = findViewById<TextView>(R.id.alarm_time)
        val enterPinButton = findViewById<Button>(R.id.enter_pin_button)
        val alarmRoot = findViewById<View>(R.id.alarm_root)

        titleTextView?.text = when (alarmData?.type) {
            "wake_up" -> getString(R.string.alarm_type_wake_up)
            "remote_buzz" -> getString(R.string.alarm_type_remote_buzz)
            else -> getString(R.string.alarm_type_default)
        }

        // The clock, not `Date.toString()`. That produced
        // "Sat Nov 29 03:24:00 GMT+01:00 2026", wrapped onto three lines and
        // pushed this centred layout off the top and bottom of the screen. It
        // also made this screen look like a different alarm from the app's own
        // overlay, which shows the same time as HH:mm.
        timeTextView?.text = timeClockText()

        enterPinButton?.setOnClickListener {
            openAppForPin()
        }

        alarmRoot?.setOnClickListener {
            openAppForPin()
        }
    }

    /** The alarm time as HH:mm, matching the app's overlay. */
    private fun timeClockText(): String {
        val whenMs = alarmData?.triggerTime ?: System.currentTimeMillis()
        return try {
            android.text.format.DateFormat.format("HH:mm", whenMs).toString()
        } catch (e: Exception) {
            ""
        }
    }

    /**
     * Acquire wake lock to keep device awake
     */
    private fun acquireWakeLock() {
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "Suhoor:AlarmWakeLock"
        ).apply {
            acquire(10 * 60 * 1000L) // 10 minutes
        }
    }

    /**
     * Release wake lock
     */
    private fun releaseWakeLock() {
        wakeLock?.let {
            if (it.isHeld) {
                it.release()
            }
        }
        wakeLock = null
    }

    /**
     * Start alarm sound
     */
    private fun startAlarmSound() {
        try {
            mediaPlayer = MediaPlayer.create(this, R.raw.alarm_sound)
            mediaPlayer?.isLooping = true
            
            // Set audio stream type to alarm for maximum volume
            mediaPlayer?.setAudioStreamType(AudioManager.STREAM_ALARM)
            
            // Set volume to maximum
            val audioManager = getSystemService(AudioManager::class.java)
            val maxVolume = audioManager?.getStreamMaxVolume(AudioManager.STREAM_ALARM) ?: 1
            mediaPlayer?.setVolume(1.0f, 1.0f)
            
            // Request audio focus for alarm
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    .setAcceptsDelayedFocusGain(true)
                    .setOnAudioFocusChangeListener({ })
                    .build()
                
                audioManager?.requestAudioFocus(audioFocusRequest!!)
            } else {
                @Suppress("DEPRECATION")
                audioManager?.requestAudioFocus(
                    { },
                    AudioManager.STREAM_ALARM,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
                )
            }
            
            mediaPlayer?.start()
        } catch (e: Exception) {
            android.util.Log.e("AlarmActivity", "Error starting alarm sound", e)
        }
    }

    /**
     * Stop alarm sound
     */
    private fun stopAlarmSound() {
        mediaPlayer?.let {
            if (it.isPlaying) {
                it.stop()
            }
            it.release()
        }
        mediaPlayer = null
        
        // Abandon audio focus
        val audioManager = getSystemService(AudioManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioFocusRequest?.let {
                audioManager?.abandonAudioFocusRequest(it)
            }
        } else {
            @Suppress("DEPRECATION")
            audioManager?.abandonAudioFocus({ })
        }
    }

    /**
     * Start vibration
     */
    private fun startVibration() {
        vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vibratorManager = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
            vibratorManager.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }

        // Vibrate pattern: 0ms delay, 500ms vibrate, 200ms pause, repeat
        val pattern = longArrayOf(0, 500, 200)
        vibrator?.vibrate(pattern, 0)
    }

    /**
     * Stop vibration
     */
    private fun stopVibration() {
        vibrator?.cancel()
        vibrator = null
    }

    /**
     * Hand off to the React Native app, where the user enters their 4-digit PIN
     * in AlarmOverlay. The sound keeps ringing (foreground service) until that
     * PIN is accepted — this activity must not silence it on the way out.
     */
    private fun openAppForPin() {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("alarm_trigger", true)
            putExtra("alarm_id", alarmData?.id)
            putExtra("alarm_type", alarmData?.type)
        } ?: Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("alarm_trigger", true)
            putExtra("alarm_id", alarmData?.id)
            putExtra("alarm_type", alarmData?.type)
        }

        // Keep the wake lock until the app is actually in front. onDestroy will
        // release it afterwards while leaving the service untouched.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val keyguardManager = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
            keyguardManager?.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() {
                    startActivity(launchIntent)
                    finish()
                }
                override fun onDismissError() {
                    startActivity(launchIntent)
                    finish()
                }
                override fun onDismissCancelled() {
                    startActivity(launchIntent)
                    finish()
                }
            }) ?: run {
                startActivity(launchIntent)
                finish()
            }
        } else {
            startActivity(launchIntent)
            finish()
        }
    }
}
