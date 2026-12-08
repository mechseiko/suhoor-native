import React, { useState, useEffect, useRef } from 'react'
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Image,
  Modal,
  NativeModules,
  Platform,
  SafeAreaView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Vibration,
  View,
} from 'react-native'
import Sound from 'react-native-sound'
import Ionicons from 'react-native-vector-icons/Ionicons'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { useLanguage } from '../context/LanguageContext'
import { useAlarmState } from '../context/AlarmContext'
import {
  WAKE_VERIFY_PATTERN,
  matchesWakeVerifyDate,
} from '../utils/fastingUtils'
import { brand, neutral } from '../theme'
import { Button, Text } from './ui'
import { getAlarmSoundUri, getAlarmSoundResourceName } from '../utils/soundGenerator'
import { navigate } from '../services/NavigationService'

const { height: SCREEN_HEIGHT } = Dimensions.get('window')

export const AlarmOverlay = () => {
  const { currentUser, userProfile } = useAuth()
  const { colors } = useTheme()
  const { t } = useLanguage()
  const { isAlarmActive, alarmData, dismissAlarm } = useAlarmState()

  // Status: 'ringing', 'dismiss_challenge', 'success'
  const [status, setStatus] = useState('ringing')
  const [pinDigits, setPinDigits] = useState(['', '', '', ''])
  const [pinError, setPinError] = useState('')
  // Forgot-PIN fallback: today's date, dd/mm/yy.
  const [showDateFallback, setShowDateFallback] = useState(false)
  const [dateFallback, setDateFallback] = useState('')
  const [dateError, setDateError] = useState('')
  const pinRefs = [useRef(), useRef(), useRef(), useRef()]
  const [isProcessing, setIsProcessing] = useState(false)
  const [currentTime, setCurrentTime] = useState(new Date())

  const pulseAnim = useRef(new Animated.Value(1)).current
  const ringAnim1 = useRef(new Animated.Value(0.8)).current
  const ringAnim2 = useRef(new Animated.Value(0.6)).current

  const visible = isAlarmActive
  // Buzzes ring through the same native alarm path as wake-ups, so the card is
  // told which kind it is by the alarm data rather than assumed.
  const isBuzz = alarmData?.type === 'remote_buzz' || alarmData?.type === 'buzz';
  const buzzerName = alarmData?.buzzerName || '';
  const groupName = alarmData?.groupName || '';

  // Clock tick
  useEffect(() => {
    if (visible) {
      const timer = setInterval(() => setCurrentTime(new Date()), 1000)
      return () => clearInterval(timer)
    }
  }, [visible])

  // Reset state on appear
  useEffect(() => {
    if (visible) {
      setStatus('ringing')
      setPinDigits(['', '', '', ''])
      setPinError('')
    }
  }, [visible])

  const soundRef = useRef(null)
  const soundAllowed = userProfile?.preferences?.soundEnabled ?? true
  const customAudioUrl = userProfile?.preferences?.customAlarmAudioUrl
  const alarmAudioMode = userProfile?.preferences?.alarmAudioMode || 'default'
  const selectedAlarmSound = userProfile?.preferences?.alarmSound || 'default'

  // Vibration and audio playback
  // When the alarm is handed off from the native alarm screen (tap "Enter PIN"),
  // the foreground service is already looping the sound. The overlay is PIN-only
  // in that case so the two never play at once.
  const fromNative = Boolean(alarmData?.fromNative)
  useEffect(() => {
    if (visible && status === 'ringing') {
      if (soundAllowed && !fromNative) {
        const bridge = Platform.OS === 'android' ? NativeModules?.AlarmBridge : null
        const volume = userProfile?.preferences?.alarmVolume ?? 1.0
        const soundRes = getAlarmSoundResourceName(selectedAlarmSound)
        const isCustomAudio = alarmAudioMode === 'custom' && Boolean(customAudioUrl)

        const playSound = (uri, isAsset) => {
          const basePath = isAsset ? Sound.MAIN_BUNDLE : ''
          const s = new Sound(uri, basePath, (err) => {
            if (err) {
              console.log('Sound load error, falling back to default:', err)
              if (uri !== 'alarm_sound') {
                const fallback = new Sound('alarm_sound', Sound.MAIN_BUNDLE, (fallbackErr) => {
                  if (fallbackErr) return console.log('Default sound load error:', fallbackErr)
                  fallback.setVolume(volume)
                  fallback.setNumberOfLoops(-1)
                  fallback.play()
                  soundRef.current = fallback
                })
              }
              return
            }
            s.setVolume(volume)
            s.setNumberOfLoops(-1) // loop indefinitely
            s.play((success) => {
              if (!success) console.log('Sound playback failed')
            })
            soundRef.current = s
          })
        }

        // Ring on the same stream the alarm uses.
        //
        // On Android the foreground service already loops the chosen sound on
        // the ALARM stream, which is why it rings even with media volume down.
        // This overlay used to call stopAlarmService() and then replay the
        // sound through react-native-sound (STREAM_MUSIC): the alarm screen
        // appeared with the ring already stopped and nothing audible whenever
        // media volume was down. Now the native loop is left running, and if it
        // is not running (e.g. exact-alarm access was denied) we start the same
        // alarm-stream ring through the bridge instead of the media stream.
        const startRing = async () => {
          if (bridge?.isAlarmRinging) {
            try {
              if (await bridge.isAlarmRinging()) return
            } catch (_) {}
          }
          if (bridge?.playSoundPreview && !isCustomAudio) {
            try {
              await bridge.playSoundPreview(soundRes)
              return
            } catch (err) {
              console.log('Native alarm sound failed, falling back:', err)
            }
          }
          try {
            // iOS and custom audio URLs only: react-native-sound plays on the
            // media stream, which is the best available without the bridge.
            Sound.setCategory('Playback', true)
            Sound.setMode('Default')
            if (isCustomAudio) playSound(customAudioUrl, false)
            else playSound(soundRes, true)
          } catch (e) {
            console.log('Audio setup failed:', e)
          }
        }
        startRing().catch((e) => console.log('Alarm audio start failed:', e))
      }

      if (Platform.OS !== 'web' && !fromNative) {
        Vibration.vibrate([0, 600, 300, 600], true)
      }

      const pulse = Animated.loop(
        Animated.parallel([
          Animated.sequence([
            Animated.timing(pulseAnim, {
              toValue: 1.15,
              duration: 600,
              useNativeDriver: Platform.OS !== 'web',
            }),
            Animated.timing(pulseAnim, {
              toValue: 1,
              duration: 600,
              useNativeDriver: Platform.OS !== 'web',
            }),
          ]),
          Animated.sequence([
            Animated.timing(ringAnim1, {
              toValue: 1.3,
              duration: 1200,
              useNativeDriver: Platform.OS !== 'web',
            }),
            Animated.timing(ringAnim1, {
              toValue: 0.8,
              duration: 1200,
              useNativeDriver: Platform.OS !== 'web',
            }),
          ]),
          Animated.sequence([
            Animated.timing(ringAnim2, {
              toValue: 1.5,
              duration: 1200,
              useNativeDriver: Platform.OS !== 'web',
            }),
            Animated.timing(ringAnim2, {
              toValue: 0.6,
              duration: 1200,
              useNativeDriver: Platform.OS !== 'web',
            }),
          ]),
        ])
      )
      pulse.start()

      return () => {
        if (Platform.OS !== 'web') {
          Vibration.cancel()
        }
        // Stops only a ring this overlay started; the service loop is owned by
        // the dismissal path (stopAlarmService). No-op when nothing is playing.
        if (Platform.OS === 'android' && NativeModules?.AlarmBridge?.stopSoundPreview) {
          NativeModules.AlarmBridge.stopSoundPreview().catch(() => {})
        }
        if (soundRef.current) {
          soundRef.current.stop()
          soundRef.current.release()
          soundRef.current = null
        }
        pulse.stop()
      }
    }
  }, [visible, soundAllowed, fromNative])

  // PIN digit handling for personal alarm dismissal
  const handlePinDigitChange = (index, value) => {
    if (!/^\d*$/.test(value)) return
    const digit = value.slice(-1)
    const next = [...pinDigits]
    next[index] = digit
    setPinDigits(next)
    setPinError('')
    if (digit && index < 3) {
      pinRefs[index + 1]?.current?.focus()
    }
    if (digit && index === 3) {
      const entered = [...next.slice(0, 3), digit].join('')
      handlePinVerify(entered)
    }
  }

  /**
   * Forgot-PIN fallback.
   *
   * A PIN can be forgotten at 3am, and the alarm must still be dismissable.
   * Typing today's date (dd/mm/yy) proves the phone is in the owner's hands �
   * the date is not secret, but it is something only someone looking at this
   * phone today would know to type, and it cannot be guessed from a lock screen.
   */
  const handleDateFallback = () => {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear()).slice(2);
    const yyyy = String(now.getFullYear());

    // Accept 08/12/26, 08-12-26, 081226 and 08122026: at 3am nobody should have
    // to remember which punctuation this screen wanted.
    const entered = String(dateFallback || '').replace(/[^0-9]/g, '');
    const matches =
      entered === `${dd}${mm}${yy}` || entered === `${dd}${mm}${yyyy}`;
    if (!matches) {
      setDateError(t('alarm.dateMismatch', "That is not today's date."));
      return;
    }
    setDateError('');
    setShowDateFallback(false);
    setDateFallback('');
    dismissAlarm();
  };
  const handlePinKeyPress = (index, e) => {
    if (e.nativeEvent?.key === 'Backspace' && !pinDigits[index] && index > 0) {
      pinRefs[index - 1]?.current?.focus()
    }
  }

  const handlePinVerify = async (override) => {
    const entered = override ?? pinDigits.join('')
    if (entered.length < 4) {
      setPinError(t('alarm.enterPin', 'Please enter your PIN'))
      return
    }

    let savedPin = ''
    try {
      savedPin = (await AsyncStorage.getItem('suhoor_alarm_pin')) || ''
      if (!savedPin && userProfile?.pin) {
        savedPin = userProfile.pin
      }
      if (!savedPin && userProfile?.alarmPin) {
        savedPin = userProfile.alarmPin
      }
      if (!savedPin && userProfile?.preferences?.alarmPin) {
        savedPin = userProfile.preferences.alarmPin
      }
    } catch { }

    if (savedPin) {
      if (entered !== savedPin) {
        setPinError(t('alarm.incorrectPin', 'Incorrect PIN. Try again.', { defaultValue: 'Incorrect PIN. Try again.' }))
        setPinDigits(['', '', '', ''])
        setTimeout(() => pinRefs[0]?.current?.focus(), 100)
        return
      }
    } else {
      // If no PIN was saved in storage or profile yet, persist this one
      await AsyncStorage.setItem('suhoor_alarm_pin', entered);
    }

    setPinError('')
    if (Platform.OS !== 'web') {
      Vibration.cancel()
    }

    // Deliberately NOT cancelling the alarm here. Dismissing with the PIN means
    // "I am awake", not "stop waking me": AlarmReceiver has already re-armed
    // tomorrow's alarm under the same id, so cancelling by id at this point
    // would delete the next suhoor instead of this one. Only silencing the
    // current ring belongs here; turning the alarm off is a separate action
    // (cancelDailySuhoorAlarm).

    // Silence immediately: the ring is usually owned by the native service on
    // the alarm stream, not by this overlay, and the success screen should be
    // quiet right away instead of after the dismiss animation.
    if (Platform.OS === 'android' && NativeModules?.AlarmBridge) {
      try {
        await NativeModules.AlarmBridge.stopAlarmService?.()
      } catch (_) {}
      try {
        await NativeModules.AlarmBridge.stopSoundPreview?.()
      } catch (_) {}
    }

    // Mark user as checked-in to cancel wake-up notifications
    try {
      const todayStr = new Date().toLocaleDateString('en-CA')
      await AsyncStorage.setItem(`suhoor_checked_in_${todayStr}`, 'true')
    } catch (e) {
      console.warn('Failed to set checked-in flag:', e)
    }

    setStatus('success')
    setTimeout(() => {
      dismissAlarm()
      try {
        navigate('GroupsTab')
      } catch (e) {
        console.warn('Could not navigate to GroupsTab after alarm dismiss:', e)
      }
    }, 1200)
  }

  if (!visible) return null

  const timeString = currentTime.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={false}
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <SafeAreaView style={styles.container}>
        {/* Top Header: Logo + App Name */}
        <View style={styles.topHeader}>
          <Image
            source={require('../assets/icon-nobg.png')}
            style={styles.logo}
            resizeMode="contain"
          />
          <Text variant="h2" style={styles.brandTitle}>
            {t('app.name', 'Suhoor')}
          </Text>
        </View>

        {/* Status: SUCCESS */}
        {status === 'success' && (
          <View style={styles.centerContent}>
            <View style={[styles.glowCircle, { backgroundColor: 'rgba(0, 194, 168, 0.2)' }]}>
              <Ionicons name="checkmark-circle" size={90} color="#00C2A8" />
            </View>
            <Text variant="hero" style={styles.mainTitle}>
              {t('alarm.dismissed', 'Alarm Dismissed')}
            </Text>
            <Text variant="bodyLg" style={styles.subtitle}>
              {t('alarm.blessing', 'May Allah accept your worship')}
            </Text>
          </View>
        )}

        {/* Status: RINGING */}
        {status === 'ringing' && (
          <View style={styles.mainLayout}>
            {/* Center Visual */}
            <View style={styles.visualContainer}>
              {/* Background ambient pulse rings */}
              <Animated.View
                style={[
                  styles.pulseRing,
                  {
                    transform: [{ scale: ringAnim2 }],
                    backgroundColor: 'rgba(249, 168, 38, 0.12)',
                  },
                ]}
              />
              <Animated.View
                style={[
                  styles.pulseRing,
                  {
                    transform: [{ scale: ringAnim1 }],
                    backgroundColor: 'rgba(249, 168, 38, 0.22)',
                  },
                ]}
              />

              {/* Icon Container */}
              <Animated.View
                style={[
                  styles.iconBox,
                  {
                    transform: [{ scale: pulseAnim }],
                    backgroundColor: brand.secondary,
                  },
                ]}
              >
                <Ionicons
                  name="alarm"
                  size={52}
                  color={brand.primary}
                />
              </Animated.View>
            </View>

            {/* Readout / Titles */}
            <View style={styles.textBlock}>
              <Text style={styles.clockDisplay}>{timeString}</Text>

              <Text variant="hero" style={styles.mainTitle}>
                {isBuzz
                  ? t('alarm.beingBuzzed', "You're Being Buzzed!")
                  : t('alarm.timeForSuhoor', 'Time for Suhoor')}
              </Text>

              <Text variant="bodyLg" style={styles.subtitle}>
                {isBuzz
                  ? buzzerName && groupName
                    ? t('alarm.buzzMessage', {
                        name: buzzerName,
                        group: groupName,
                      })
                    : buzzerName
                    ? t('alarm.buzzMessageNoGroup', { name: buzzerName })
                    : t('alarm.buzzGeneric', 'A group member is waking you for Suhoor.')
                  : t('alarm.riseForSuhoor', 'Wake up for Sahur and your blessed fast')}
              </Text>
            </View>

            {/* Bottom Actions */}
            <View style={styles.actionBlock}>
              <Button
                title={t('alarm.dismissAlarm', 'Dismiss Alarm')}
                onPress={() => setStatus('dismiss_challenge')}
                variant="secondary"
                style={styles.primaryCta}
                textStyle={{ fontSize: 16, fontWeight: '800', color: brand.primary }}
              />

              <TouchableOpacity onPress={() => setShowDateFallback((v) => !v)} style={{ marginTop: 14, alignItems: 'center' }}>
                <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12, textDecorationLine: 'underline' }}>
                  {t('alarm.forgotPin', 'Forgot your PIN?')}
                </Text>
              </TouchableOpacity>
              {showDateFallback ? (
                <View style={{ marginTop: 10, alignItems: 'center' }}>
                  <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 11, marginBottom: 6, textAlign: 'center' }}>
                    {t('alarm.enterTodaysDate', "Type today's date to dismiss (dd/mm/yy or ddmmyy)")}
                  </Text>
                  <TextInput
                    value={dateFallback}
                    onChangeText={setDateFallback}
                    placeholder="dd/mm/yy or ddmmyy"
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    keyboardType="numbers-and-punctuation"
                    maxLength={8}
                    style={{ borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, color: '#FFFFFF', fontSize: 16, letterSpacing: 2, textAlign: 'center', minWidth: 160 }}
                  />
                  {dateError ? <Text style={{ color: '#FCA5A5', fontSize: 11, marginTop: 6 }}>{dateError}</Text> : null}
                  <TouchableOpacity onPress={handleDateFallback} style={{ marginTop: 10, backgroundColor: brand.secondary, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 9 }}>
                    <Text style={{ color: brand.primary, fontWeight: '800', fontSize: 13 }}>{t('alarm.dismissWithDate', 'Dismiss')}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          </View>
        )}

        {/* Status: DISMISS CHALLENGE (4-Digit PIN) */}
        {status === 'dismiss_challenge' && (
          <View style={styles.challengeContainer}>
            <Text variant="h2" style={styles.challengeTitle}>
              {t('alarm.enterWakeUpPin', 'Enter Wake-Up PIN')}
            </Text>
            <Text variant="body" style={styles.challengeSubtitle}>
              {t('alarm.enterPinDesc', 'Enter your 4-digit PIN to confirm you\'re awake')}
            </Text>

            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12, marginVertical: 24 }}>
              {pinDigits.map((digit, i) => (
                <TextInput
                  key={i}
                  ref={pinRefs[i]}
                  value={digit}
                  onChangeText={val => handlePinDigitChange(i, val)}
                  onKeyPress={e => handlePinKeyPress(i, e)}
                  keyboardType="numeric"
                  maxLength={1}
                  secureTextEntry
                  style={{
                    width: 54,
                    height: 60,
                    borderRadius: 14,
                    borderWidth: 2,
                    borderColor: digit ? brand.secondary : 'rgba(255, 255, 255, 0.2)',
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    color: '#FFFFFF',
                    fontSize: 24,
                    fontWeight: 'bold',
                    textAlign: 'center',
                  }}
                  autoFocus={i === 0}
                />
              ))}
            </View>

            {pinError ? (
              <Text style={[styles.errorText, { marginBottom: 16, textAlign: 'center' }]}>{pinError}</Text>
            ) : null}

            <Button
              title={t('alarm.stopAlarm', 'Stop Alarm')}
              onPress={() => handlePinVerify()}
              variant="secondary"
              style={{ marginTop: 12, width: '100%' }}
            />
          </View>
        )}
      </SafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0E0826', // Deep indigo night sky
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 20,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 10,
    rowGap: 10,
    paddingTop: 30,
  },
  logo: {
    width: 36,
    height: 36,
  },
  brandTitle: {
    color: '#FFFFFF',
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  mainLayout: {
    flex: 1,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 20,
  },
  centerContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  visualContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
    width: 220,
    height: 220,
  },
  pulseRing: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: 100,
  },
  iconBox: {
    width: 100,
    height: 100,
    borderRadius: 50,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#F9A826',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 8,
  },
  textBlock: {
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  clockDisplay: {
    fontSize: 48,
    // Android clips a large glyph when the line box is tighter than the font's
    // own metrics — that is why the top of "03:24" was cut off. An explicit line
    // height, plus a little vertical padding, gives the digits room at any
    // density.
    lineHeight: 58,
    paddingTop: 2,
    paddingBottom: 2,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: -1,
    marginBottom: 8,
  },
  mainTitle: {
    color: '#FFFFFF',
    textAlign: 'center',
    fontSize: 26,
    fontWeight: '800',
    marginBottom: 10,
  },
  subtitle: {
    color: 'rgba(255, 255, 255, 0.72)',
    textAlign: 'center',
    fontSize: 15,
    lineHeight: 22,
    maxWidth: 300,
  },
  actionBlock: {
    width: '100%',
    columnGap: 12,
    rowGap: 12,
    paddingBottom: 40,
    paddingHorizontal: 20,
  },
  primaryCta: {
    backgroundColor: brand.secondary,
    borderRadius: 12,
    height: 54,
  },
  secondaryCta: {
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 12,
    height: 48,
  },
  glowCircle: {
    width: 140,
    height: 140,
    borderRadius: 70,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  challengeContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  challengeTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  challengeSubtitle: {
    color: 'rgba(255, 255, 255, 0.7)',
    textAlign: 'center',
    fontSize: 14,
    marginBottom: 30,
    maxWidth: 280,
  },
  tapChallengeBox: {
    alignItems: 'center',
  },
  tapCircle: {
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tapNumber: {
    fontSize: 44,
    fontWeight: '900',
  },
  tapLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  switchMethodText: {
    color: brand.secondary,
    fontSize: 13,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  dateChallengeBox: {
    width: '100%',
    maxWidth: 280,
    alignItems: 'center',
  },
  dateInput: {
    width: '100%',
    height: 50,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 2,
  },
  errorText: {
    color: '#EF4444',
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
})

export default AlarmOverlay