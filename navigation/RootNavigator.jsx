import React, { useEffect, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { View, Platform, StyleSheet, Linking } from 'react-native'
import { NavigationContainer } from '@react-navigation/native'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import AuthStack from './AuthStack'
import TabNavigator from './TabNavigator'
import AppTour from '../components/AppTour'
import LogoLoader from '../components/LogoLoader'
import NewUserSplash from '../components/NewUserSplash'
import { db } from '../config/firebase'
import { COLLECTIONS } from '../config/firestoreSchema'
import { doc, getDoc, updateDoc } from 'firebase/firestore'
import { navigationRef } from '../services/NavigationService'
import { useLanguage } from '../context/LanguageContext'
import { useNetwork } from '../context/NetworkContext'

const deepLinking = {
  prefixes: ['suhoor://', 'https://suhoor-group.web.app'],
  config: {
    screens: {
      MainTabs: {
        screens: {
          GroupsTab: {
            screens: {
              GroupsList: 'groups',
            },
          },
        },
      },
      GroupsTab: {
        screens: {
          GroupsList: 'groups',
        },
      },
    },
  },
}


// Remembers that verification was confirmed at least once, so an offline
// launch of an already-verified user gets straight into the app instead of
// being gated behind a Firestore check that cannot be answered without
// network (previously a failed check was treated as "not verified").
const VERIFIED_STORAGE_KEY = 'suhoor-was-verified'

const persistVerified = (uid) => {
  AsyncStorage.setItem(`${VERIFIED_STORAGE_KEY}_${uid}`, 'true').catch(() => {})
}

export const RootNavigator = () => {
  const { t } = useLanguage()
  const { currentUser, loading, userProfile } = useAuth()
  const { colors } = useTheme()
  const { isConnected } = useNetwork()
  const [onboardingComplete, setOnboardingComplete] = useState(null)
  const [isVerified, setIsVerified] = useState(false)
  const [checkingVerification, setCheckingVerification] = useState(false)
  const [loadTimedOut, setLoadTimedOut] = useState(false)
  const [showNewUserSplash, setShowNewUserSplash] = useState(null) // null = not yet determined
  // Last known signed-in uid (written by AuthContext). Lets the app hold on the
  // splash instead of dumping an offline returning user onto the signup screen.
  const [cachedUid, setCachedUid] = useState(null)
  const tabBarRef = useRef(null)

  useEffect(() => {
    let active = true
    AsyncStorage.getItem('suhoor_session_uid')
      .then((uid) => { if (active) setCachedUid(uid || null) })
      .catch(() => {})
    return () => { active = false }
  }, [currentUser])

  useEffect(() => {
    let active = true
    AsyncStorage.getItem('suhoor-onboarding-complete')
      .then(value => {
        if (active) setOnboardingComplete(value === 'true')
      })
      .catch(() => {
        if (active) setOnboardingComplete(false)
      })

    const timer = setTimeout(() => {
      if (active) {
        setOnboardingComplete(prev => (prev === null ? false : prev))
        setLoadTimedOut(true)
      }
    }, 4000)

    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    const handleUrl = (url) => {
      if (!url) return
      try {
        const match = url.match(/groupKey=([^&]+)/)
        if (match && match[1]) {
          AsyncStorage.setItem('pending_join_group_key', decodeURIComponent(match[1]).trim().toUpperCase()).catch(() => {})
        }
      } catch (e) {
        console.log('Error parsing deep link url:', e)
      }
    }

    Linking.getInitialURL().then(handleUrl).catch(() => {})
    const sub = Linking.addEventListener?.('url', e => handleUrl(e?.url))
    return () => sub?.remove?.()
  }, [])

  // Decide the brand-new-user splash only once auth has actually resolved.
  // Deciding it on mount (while `loading` is still true and currentUser is
  // always null) sent returning users who opened the app offline straight to
  // onboarding/signup.
  useEffect(() => {
    if (loading || onboardingComplete === null) return
    setShowNewUserSplash(!onboardingComplete && !currentUser)
  }, [loading, onboardingComplete, currentUser])

  useEffect(() => {
    let isMounted = true
    const checkVerification = async () => {
      if (!currentUser) {
        if (isMounted) {
          setIsVerified(false)
          setCheckingVerification(false)
        }
        return
      }

      // Check both Firebase Auth and Firestore profile
      const isAuthVerified = currentUser.emailVerified
      const isProfileVerified = userProfile?.isVerified || false

      if (isAuthVerified || isProfileVerified) {
        persistVerified(currentUser.uid)
        if (isMounted) {
          setIsVerified(true)
          setCheckingVerification(false)
        }
        return
      }

      // Neither source says verified. Honor the verification confirmed in a
      // previous session before hitting Firestore: getDoc cannot be answered
      // offline, and treating that failure as "not verified" locked verified
      // users out of the app whenever they opened it with no network.
      setCheckingVerification(true)
      try {
        const wasVerified =
          (await AsyncStorage.getItem(
            `${VERIFIED_STORAGE_KEY}_${currentUser.uid}`
          ).catch(() => null)) === 'true'
        if (wasVerified) {
          if (isMounted) {
            setIsVerified(true)
            setCheckingVerification(false)
          }
          return
        }

        const docPromise = getDoc(doc(db, COLLECTIONS.profiles, currentUser.uid))
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 3000)
        )
        const profileDoc = await Promise.race([docPromise, timeoutPromise]).catch(() => null)
        const profileData = profileDoc?.exists?.() ? profileDoc.data() : null

        if (profileData?.isVerified) {
          persistVerified(currentUser.uid)
        }
        if (isMounted) {
          setIsVerified(profileData?.isVerified || false)
        }
      } catch (err) {
        console.error('Error checking verification:', err)
        if (isMounted) setIsVerified(false)
      } finally {
        if (isMounted) {
          setCheckingVerification(false)
        }
      }
    }

    checkVerification()
    return () => {
      isMounted = false
    }
  }, [currentUser, userProfile])

  // Brand-new user: show the splash once, then dismiss into onboarding.
  // Only render when explicitly true — never during the null (undetermined) phase
  // to avoid a race condition where returning users briefly see the splash.
  if (showNewUserSplash === true) {
    return <NewUserSplash onFinish={() => setShowNewUserSplash(false)} />
  }

  // Still determining splash state — hold on LogoLoader
  if (showNewUserSplash === null) {
    return <LogoLoader />
  }

  if (!loadTimedOut && (loading || onboardingComplete === null || checkingVerification)) {
    return <LogoLoader />
  }

  // Returning user, offline, and Firebase has not restored the session yet.
  // Hold on the logo instead of dropping them onto signup; the auth listener
  // brings them in as soon as the session (or the network) is available.
  const holdingForOfflineSession =
    !loading && !currentUser && Boolean(cachedUid) && !isConnected
  if (holdingForOfflineSession) {
    return <LogoLoader />
  }

  const navContainerStyle = Platform.OS === 'web' ? {
    flex: 1,
    height: '100vh',
    width: '100vw',
  } : {}

  return (
    <NavigationContainer ref={navigationRef} linking={deepLinking} style={navContainerStyle}>
      <View style={styles.container}>
        {/* Verification gate: an email/password account that has not
            confirmed its address must not reach the tabs. Login enforces this
            too, but the auth listener used to route straight in. */}
        {currentUser && isVerified ? (
          <AppTour tabBarRef={tabBarRef}>
            <TabNavigator tabBarRef={tabBarRef} />
          </AppTour>
        ) : (
          <AuthStack
            showOnboarding={!onboardingComplete}
            onCompleteOnboarding={async () => {
              await AsyncStorage.setItem('suhoor-onboarding-complete', 'true')
              setOnboardingComplete(true)

              // Onboarding writes the PIN and the fasting defaults to the device.
              // Nothing copied them to the profile, so the account kept whatever
              // it had at signup (often nothing). Mirror them once, best effort.
              try {
                if (currentUser?.uid) {
                  const pin = await AsyncStorage.getItem('suhoor_alarm_pin')
                  const defaultsRaw = await AsyncStorage.getItem('onboarding_fasting_defaults')
                  const patch = {}
                  if (pin) patch.pin = pin
                  if (defaultsRaw) {
                    try {
                      patch.fastingDefaults = JSON.parse(defaultsRaw)
                    } catch (e) {}
                  }
                  if (Object.keys(patch).length > 0) {
                    await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), patch)
                    console.log('Onboarding choices saved to the profile:', Object.keys(patch).join(', '))
                  }
                }
              } catch (e) {
                console.warn('Could not save onboarding choices to the profile:', e?.message || e)
              }
            }}
          />
        )}
      </View>
    </NavigationContainer>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    ...(Platform.OS === 'web' && {
      height: '100vh',
      width: '100vw',
    }),
  },
})

export default RootNavigator
