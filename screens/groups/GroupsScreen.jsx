import React, { useState, useEffect, useRef } from 'react'
import {
  StyleSheet,
  View,
  FlatList,
  TextInput,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  SafeAreaView,
  RefreshControl,
  Alert,
  Linking,
  Image,
} from 'react-native'
import { Text } from '../../components/ui'
import { copyToClipboard } from '../../utils/clipboard'
import { useAuth } from '../../context/AuthContext'
import { useTheme } from '../../context/ThemeContext'
import { useLanguage } from '../../context/LanguageContext'
import { useNetwork } from '../../context/NetworkContext'
import { useFastingTimes } from '../../hooks/useFastingTimes'
import { useGamification } from '../../hooks/useGamification'
import {
  writeCheckIn,
  queueCheckIn,
  flushPendingCheckIns,
  hasPendingCheckIn,
} from '../../services/checkInQueue'
import { db } from '../../config/firebase'
import { COLLECTIONS, wakeUpLogId } from '../../config/firestoreSchema'
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { getDefaultIntention, isMondayOrThursday, isWhiteDay, isRamadan, isFirstNineDhulHijjah } from '../../utils/fastingUtils'
import Ionicons from 'react-native-vector-icons/Ionicons'
import Toast from '../../components/Toast'
import { useSocket } from '../../context/SocketContext'

export const GroupsScreen = ({ navigation, route }) => {
  const { currentUser, userProfile } = useAuth()
  const { colors, isDark } = useTheme()
  const { t } = useLanguage()
  const { isConnected } = useNetwork()
  const { todayData } = useFastingTimes()
  const { recordActivity } = useGamification()
  const { emitWakeUp } = useSocket()
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [loadingMessageIndex, setLoadingMessageIndex] = useState(0)

  const loadingMessages = [
    t('groups.loadingGroups'),
    t('groups.fetchingMembers'),
  ]

  useEffect(() => {
    const interval = setInterval(() => {
      setLoadingMessageIndex((prev) => (prev + 1) % loadingMessages.length)
    }, 2000)
    return () => clearInterval(interval)
  }, [])

  // Wake-up window and check-in state
  const [isInWakeUpWindow, setIsInWakeUpWindow] = useState(false)
  // Check-in stays open until iftar (late wake-ups), while the "wake window"
  // itself still ends at suhoor for buzz/status purposes.
  const [isCheckInOpen, setIsCheckInOpen] = useState(false)
  const [hasCheckedInToday, setHasCheckedInToday] = useState(false)
  const [wantsToFast, setWantsToFast] = useState(true)

  const [showPinModal, setShowPinModal] = useState(false)
  // True only while the check-in itself is being written. `loading` belongs to
  // the list; reusing it made the button read "Checking in..." on every load.
  const [isCheckingIn, setIsCheckingIn] = useState(false)
  const [pinDigits, setPinDigits] = useState(['', '', '', ''])
  const [pinError, setPinError] = useState('')
  const pinRefs = [useRef(), useRef(), useRef(), useRef()]

  // Modals state
  const [showJoinModal, setShowJoinModal] = useState(false)
  const [showCreateModal, setShowCreateModal] = useState(false)

  // Form states
  const [newGroupName, setNewGroupName] = useState('')
  const [joinGroupKey, setJoinGroupKey] = useState('')
  const [modalLoading, setModalLoading] = useState(false)

  // Toast state
  const [toastVisible, setToastVisible] = useState(false)
  const [toastMsg, setToastMsg] = useState('')
  const [toastType, setToastType] = useState('info')

  // Copied indicator state
  const [copiedId, setCopiedId] = useState(null)

  const triggerToast = (msg, type) => {
    setToastMsg(msg)
    setToastType(type)
    setToastVisible(true)
  }

  // Handle opening join modal when coming from deep link / invite link
  useEffect(() => {
    if (route?.params?.groupKey) {
      const cleanKey = String(route.params.groupKey).trim().toUpperCase()
      setJoinGroupKey(cleanKey)
      setShowJoinModal(true)
    }
  }, [route?.params?.groupKey])

  useEffect(() => {
    const checkPendingDeepLink = async () => {
      try {
        const storedKey = await AsyncStorage.getItem('pending_join_group_key')
        if (storedKey) {
          await AsyncStorage.removeItem('pending_join_group_key')
          setJoinGroupKey(storedKey.trim().toUpperCase())
          setShowJoinModal(true)
          return
        }

        const initialUrl = await Linking.getInitialURL()
        if (initialUrl && initialUrl.includes('groupKey=')) {
          const match = initialUrl.match(/groupKey=([^&]+)/)
          if (match && match[1]) {
            setJoinGroupKey(decodeURIComponent(match[1]).trim().toUpperCase())
            setShowJoinModal(true)
          }
        }
      } catch (err) {
        console.log('Error reading pending join key:', err)
      }
    }

    checkPendingDeepLink()

    const sub = Linking.addEventListener?.('url', (event) => {
      if (event?.url && event.url.includes('groupKey=')) {
        const match = event.url.match(/groupKey=([^&]+)/)
        if (match && match[1]) {
          setJoinGroupKey(decodeURIComponent(match[1]).trim().toUpperCase())
          setShowJoinModal(true)
        }
      }
    })

    return () => {
      sub?.remove?.()
    }
  }, [])

  // Calculate wake-up window
  useEffect(() => {
    if (!currentUser || !todayData?.time?.sahur) return

    const checkTime = () => {
      const now = new Date()

      const wakeMinutes =
        userProfile?.preferences?.wakeUpMinutesBeforeSuhoor || 45

      const [suhoorH, suhoorM] = todayData.time.sahur.split(':').map(Number)

      // 1. Window end time (Suhoor)
      const endTime = new Date()
      endTime.setHours(suhoorH, suhoorM, 0, 0)
      if (endTime < now && now.getHours() > 12) {
        endTime.setDate(endTime.getDate() + 1)
      }

      // 2. Window start time (Wake-up time)
      const startTime = new Date(endTime.getTime() - wakeMinutes * 60000)

      // Active only if we are between start and end
      const active = now >= startTime && now <= endTime
      setIsInWakeUpWindow(active)

      // The check-in stays open after the alarm window until 07:00 — the same
      // moment the fasting prompt flips its target to tomorrow. The fasting API
      // exposes no Fajr time (suhoor end IS Fajr), so late risers need this
      // grace period instead of being locked out for the rest of the day.
      const sevenAm = new Date()
      sevenAm.setHours(7, 0, 0, 0)
      setIsCheckInOpen(active || (now >= startTime && now < sevenAm))
    }

    const interval = setInterval(checkTime, 10000)
    checkTime()
    return () => clearInterval(interval)
  }, [currentUser, userProfile, todayData])

  // Check if user has checked in today
  useEffect(() => {
    if (!currentUser) return

    const fetchTodayCheckIn = async () => {
      try {
        const today = new Date().toLocaleDateString('en-CA')
        const logsRef = collection(db, COLLECTIONS.wakeUpLogs)
        const q = query(
          logsRef,
          where('user_id', '==', currentUser.uid),
          where('date', '==', today)
        )
        const snapshot = await getDocs(q)
        // A check-in made offline lives in the queue, not in Firestore yet.
        // It must still read as "you are checked in" until it is flushed.
        const pending = await hasPendingCheckIn(currentUser.uid, today)
        setHasCheckedInToday(!snapshot.empty || pending)
      } catch (err) {
        console.error('Error fetching check-in status:', err)
        // Offline: fall back to the local record so the button does not reappear
        // for a check-in the user already made.
        try {
          const today = new Date().toLocaleDateString('en-CA')
          const pending = await hasPendingCheckIn(currentUser.uid, today)
          if (pending) setHasCheckedInToday(true)
        } catch (e) {}
      }
    }

    fetchTodayCheckIn()
  }, [currentUser])

  // Push any queued check-ins as soon as the phone is online again.
  useEffect(() => {
    if (!currentUser) return
    let cancelled = false

    const flush = async () => {
      const flushed = await flushPendingCheckIns()
      if (!cancelled && flushed > 0) {
        const today = new Date().toLocaleDateString('en-CA')
        setHasCheckedInToday(true)
        console.log(`✅ Flushed ${flushed} queued check-in(s) for ${today}`)
      }
    }

    flush()
    return () => {
      cancelled = true
    }
  }, [currentUser, isConnected])

  // Fetch fasting intention for today
  useEffect(() => {
    if (!currentUser) return

    const fetchFastingIntention = async () => {
      try {
        const today = new Date().toLocaleDateString('en-CA')
        const docRef = doc(db, COLLECTIONS.dailyFastingStatus, `${currentUser.uid}_${today}`)
        const docSnap = await getDoc(docRef)
        if (docSnap.exists()) {
          setWantsToFast(docSnap.data().wantsToFast !== false)
        } else {
          setWantsToFast(getDefaultIntention(new Date(), userProfile))
        }
      } catch (err) {
        console.error('Error fetching fasting intention:', err)
      }
    }

    fetchFastingIntention()
  }, [currentUser])

  // Handle the check-in. The PIN is no longer part of this flow: pressing the
  // button is the confirmation. The modal and its handlers stay in the file.
  const handleDirectCheckIn = async () => {
    if (!currentUser) return
    if (isCheckingIn) return
    setIsCheckingIn(true)
    try {
      const todayStr = new Date().toLocaleDateString('en-CA')
      const wakeUpTime = new Date().toISOString()

      // Local-first: the check-in is recorded and shown as done immediately.
      // If Firestore cannot take it (no data, a flaky connection, rules), it is
      // queued and written the next time the app is online — the user pressed
      // the button at 3am, so it must count.
      try {
        await writeCheckIn({
          userId: currentUser.uid,
          dateKey: todayStr,
          wokeUpAt: wakeUpTime,
        })
      } catch (writeError) {
        console.log('Check-in queued for later:', writeError?.message || writeError)
        await queueCheckIn({
          userId: currentUser.uid,
          dateKey: todayStr,
          wokeUpAt: wakeUpTime,
        })
      }

      // Set checked-in flag in AsyncStorage for notification cancellation
      await AsyncStorage.setItem(`suhoor_checked_in_${todayStr}`, 'true')

      if (emitWakeUp && groups.length > 0) {
        const userName =
          userProfile?.display_name ||
          currentUser.displayName ||
          currentUser.email?.split('@')[0] ||
          'Member'
        groups.forEach(g => {
          emitWakeUp(g.id, userName, wakeUpTime)
        })
      }

      setHasCheckedInToday(true)
      triggerToast(t('groups.checkInSuccess'), 'success')

      // Gamification: a check-in is the one place a wake-up is proven, and it
      // is the event the "successful wake-ups", "early bird" and "sunnah fast"
      // milestone tracks are built on. Until now NOTHING called recordActivity
      // for wake-ups (only buzzing did), so those milestones could never unlock
      // no matter how many mornings the user checked in.
      //
      // Fire-and-forget on purpose: a gamification failure must never turn a
      // successful check-in into an error. recordActivity already swallows its
      // own errors, and the counters are idempotent per day because this only
      // runs on a check-in the user had not made yet.
      try {
        const now = new Date()
        // Same early-bird rule the Milestones screen uses to display the count
        // (before 04:30 local time), so the number shown and the number stored
        // cannot disagree.
        const isEarlyBird = now.getHours() < 4 || (now.getHours() === 4 && now.getMinutes() < 30)

        recordActivity('wake_up', { isEarlyBird })

        // Sunnah days are the ones the badges are named after (Mon/Thu, white
        // days, Ramadan, first nine of Dhul-Hijjah).
        const day = new Date(`${todayStr}T00:00:00`)
        if (
          isMondayOrThursday(day) ||
          isWhiteDay(day) ||
          isRamadan(day) ||
          isFirstNineDhulHijjah(day)
        ) {
          recordActivity('sunnah_fast')
        }
      } catch (e) {
        console.warn('Gamification recording failed:', e)
      }
    } catch (err) {
      console.error('Error in check-in:', err)
      triggerToast(t('groups.checkInFailed'), 'error')
    } finally {
      setIsCheckingIn(false)
    }
  }

  const openPinModal = () => {
    setPinDigits(['', '', '', ''])
    setPinError('')
    setShowPinModal(true)
    setTimeout(() => pinRefs[0]?.current?.focus(), 200)
  }

  const handlePinDigit = (index, value) => {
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
      handlePinSubmit(entered)
    }
  }

  const handlePinKeyDown = (index, e) => {
    if (e.nativeEvent?.key === 'Backspace' && !pinDigits[index] && index > 0) {
      pinRefs[index - 1]?.current?.focus()
    }
  }

  const handlePinSubmit = async (overridePin) => {
    const entered = overridePin ?? pinDigits.join('')
    if (entered.length < 4) {
      setPinError(t('groups.enterPin'))
      return
    }
    let savedPin = ''
    try {
      savedPin = (await AsyncStorage.getItem('suhoor_alarm_pin')) || ''
    } catch { }
    if (savedPin && entered !== savedPin) {
      setPinError(t('alarm.incorrectPin'))
      setPinDigits(['', '', '', ''])
      setTimeout(() => pinRefs[0]?.current?.focus(), 100)
      return
    }

    setShowPinModal(false)
    await handleDirectCheckIn()
  }

  const fetchGroups = async () => {
    if (!currentUser) return
    try {
      setLoading(true)
      const membersRef = collection(db, COLLECTIONS.groupMembers)
      const q = query(membersRef, where('user_id', '==', currentUser.uid))
      const querySnapshot = await getDocs(q)

      const roleByGroup = {}
      querySnapshot.forEach(doc => {
        const data = doc.data()
        if (data.group_id) roleByGroup[data.group_id] = data.role
      })

      const groupsData = []
      for (const groupId of Object.keys(roleByGroup)) {
        const groupRef = doc(db, COLLECTIONS.groups, groupId)
        const groupSnap = await getDoc(groupRef)
        if (groupSnap.exists()) {
          const memberCountQuery = query(
            membersRef,
            where('group_id', '==', groupId)
          )
          const memberCountSnap = await getDocs(memberCountQuery)

          groupsData.push({
            id: groupSnap.id,
            name: groupSnap.data().name || t('groups.unnamedGroup'),
            group_key: groupSnap.data().group_key || '',
            group_picture_url: groupSnap.data().group_picture_url || null,
            only_admins_invite: groupSnap.data().only_admins_invite === true,
            role: roleByGroup[groupId],
            member_count: new Set(
              memberCountSnap.docs.map((m) => m.data().user_id)
            ).size,
          })
        }
      }
      setGroups(groupsData)
    } catch (err) {
      console.error('[GroupsScreen] Error fetching groups:', err)
      setGroups([]) // don't keep loading — show empty state
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    fetchGroups()
  }, [currentUser])

  const onRefresh = () => {
    setRefreshing(true)
    fetchGroups()
  }

  const handleCopyKey = async group => {
    // Respect "Only admins can share invite": members must not be able to
    // copy the code from the list either.
    if (group?.only_admins_invite && group?.role !== 'admin') {
      triggerToast(t('groups.onlyAdminsCanInvite'), 'info')
      return
    }
    await copyToClipboard(group.group_key)
    setCopiedId(group.id)
    triggerToast(t('groups.copiedSuccess'), 'success')
    setTimeout(() => setCopiedId(null), 2000)
  }

  const handleCreateGroup = async () => {
    if (!currentUser) return
    if (!newGroupName.trim()) {
      triggerToast(t('groups.enterNameError'), 'error')
      return
    }
    if (newGroupName.trim().length > 30) {
      triggerToast(t('groups.nameLengthError'), 'error')
      return
    }

    setModalLoading(true)
    try {
      const key = Math.random().toString(36).substring(2, 10).toUpperCase()

      const groupRef = doc(collection(db, COLLECTIONS.groups))
      await setDoc(groupRef, {
        name: newGroupName.trim(),
        group_key: key,
        key_generated_at: serverTimestamp(),
        created_by: currentUser.uid,
        created_at: serverTimestamp(),
      })

      const memberRef = doc(
        db,
        COLLECTIONS.groupMembers,
        `${groupRef.id}_${currentUser.uid}`
      )
      await setDoc(memberRef, {
        group_id: groupRef.id,
        user_id: currentUser.uid,
        role: 'admin',
        joined_at: serverTimestamp(),
      })

      setShowCreateModal(false)
      setNewGroupName('')
      triggerToast(t('groups.createdSuccess'), 'success')
      fetchGroups()

      navigation.navigate('GroupDetail', {
        groupId: groupRef.id,
        groupName: newGroupName.trim(),
      })
    } catch (err) {
      console.error(err)
      triggerToast(t('groups.createFailed'), 'error')
    } finally {
      setModalLoading(false)
    }
  }

  const handleJoinGroup = async () => {
    if (!currentUser) return
    if (!joinGroupKey.trim()) {
      triggerToast(t('groups.enterKeyError'), 'error')
      return
    }

    const cleanedKey = joinGroupKey.trim().toUpperCase()
    setModalLoading(true)

    try {
      const groupsRef = collection(db, COLLECTIONS.groups)
      const q = query(groupsRef, where('group_key', '==', cleanedKey))
      const groupSnap = await getDocs(q)

      if (groupSnap.empty) {
        triggerToast(t('groups.groupNotFoundError'), 'error')
        setModalLoading(false)
        return
      }

      const groupDoc = groupSnap.docs[0]
      const groupId = groupDoc.id
      const groupData = groupDoc.data()
      const groupName = groupData.name

      const exclusionRef = doc(
        db,
        COLLECTIONS.groupExclusions,
        `${groupId}_${currentUser.uid}`
      )
      const exclusionSnap = await getDoc(exclusionRef)
      if (exclusionSnap.exists()) {
        const reason = exclusionSnap.data()?.reason
        triggerToast(
          reason === 'removed'
            ? t('groups.removedBarred')
            : t('groups.leftBarred'),
          'error'
        )
        setModalLoading(false)
        return
      }

      const membersRef = collection(db, COLLECTIONS.groupMembers)
      const memberQ = query(
        membersRef,
        where('group_id', '==', groupId),
        where('user_id', '==', currentUser.uid)
      )
      const memberSnap = await getDocs(memberQ)

      if (!memberSnap.empty) {
        triggerToast(t('groups.alreadyMember'), 'info')
        setShowJoinModal(false)
        setJoinGroupKey('')
        navigation.navigate('GroupDetail', { groupId, groupName })
        setModalLoading(false)
        return
      }

      const newMemberRef = doc(
        db,
        COLLECTIONS.groupMembers,
        `${groupId}_${currentUser.uid}`
      )
      await setDoc(newMemberRef, {
        group_id: groupId,
        user_id: currentUser.uid,
        role: 'member',
        joined_at: serverTimestamp(),
      })

      setShowJoinModal(false)
      setJoinGroupKey('')
      triggerToast(t('groups.joinSuccess'), 'success')
      fetchGroups()

      navigation.navigate('GroupDetail', { groupId, groupName })
    } catch (err) {
      console.error(err)
      triggerToast(t('groups.joinFailed'), 'error')
    } finally {
      setModalLoading(false)
    }
  }

  const filteredGroups = groups.filter(
    g =>
      g.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      g.group_key.toLowerCase().includes(searchQuery.toLowerCase())
  )

  const GroupSkeleton = () => (
    <View
      style={[
        styles.skeletonCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.cardLeft}>
        <View
          style={[
            styles.skeletonAvatar,
            { backgroundColor: colors.surfaceVariant },
          ]}
        />
        <View style={styles.cardInfo}>
          <View
            style={[
              styles.skeletonTextName,
              { backgroundColor: colors.surfaceVariant },
            ]}
          />
          <View
            style={[
              styles.skeletonTextKey,
              { backgroundColor: colors.surfaceVariant },
            ]}
          />
        </View>
      </View>
      <View
        style={[
          styles.skeletonBadge,
          { backgroundColor: colors.surfaceVariant },
        ]}
      />
    </View>
  )

  const renderGroupItem = ({ item }) => (
    <TouchableOpacity
      style={[
        styles.groupCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
      onPress={() =>
        navigation.navigate('GroupDetail', {
          groupId: item.id,
          groupName: item.name,
        })
      }
    >
      <View style={styles.cardLeft}>
        <View
          style={[styles.avatar, { backgroundColor: colors.primary + '14' }]}
        >
          {item.group_picture_url ? (
            <Image
              source={{ uri: item.group_picture_url }}
              style={styles.avatarImage}
            />
          ) : (
            <Ionicons name="people" size={24} color={colors.primary} />
          )}
        </View>
        <View style={styles.cardInfo}>
          <Text style={[styles.groupName, { color: colors.text }]}>
            {item.name}
          </Text>
          {/* When the group only lets admins share the invite, a member sees
              nothing here at all — no key, and no locked placeholder either. */}
          {!(item.only_admins_invite && item.role !== 'admin') && (
          <View style={styles.keyContainer}>
            <Text style={[styles.keyLabel, { color: colors.textSecondary }]}>
              {t('groups.keyLabel')}
            </Text>
            <Text style={[styles.keyValue, { color: colors.textSecondary }]}>
              {item.group_key}
            </Text>
            <TouchableOpacity
              onPress={() => handleCopyKey(item)}
              style={styles.copyButton}
            >
              <Ionicons
                name={copiedId === item.id ? 'checkmark-circle' : 'copy-outline'}
                size={14}
                color={copiedId === item.id ? colors.accent : colors.muted}
              />
            </TouchableOpacity>
          </View>
          )}
        </View>
      </View>
      <View style={styles.cardRight}>
        <View
          style={[styles.badge, { backgroundColor: colors.primary + '14' }]}
        >
          <Ionicons name="people" size={12} color={colors.primary} />
          <Text style={[styles.badgeText, { color: colors.primary }]}>
            {item.member_count}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.muted} />
      </View>
    </TouchableOpacity>
  )

  const themedStyles = {
    screen: {
      backgroundColor: colors.background,
    },
    header: {
      backgroundColor: colors.surface,
      borderBottomColor: colors.border,
    },
    searchContainer: {
      backgroundColor: colors.surfaceVariant,
    },
    searchInput: {
      color: colors.text,
    },
    btnJoin: {
      backgroundColor: colors.surface,
      borderColor: colors.primary,
    },
    modalOverlay: {
      backgroundColor: isDark ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.5)',
    },
    modalCard: {
      backgroundColor: colors.surface,
    },
    modalHeader: {
      borderBottomColor: colors.border,
    },
    modalInput: {
      borderColor: colors.border,
      color: colors.text,
      backgroundColor: colors.surfaceVariant,
    },
    btnCancel: {
      backgroundColor: colors.surfaceVariant,
      borderColor: colors.border,
    },
  }

  return (
    <SafeAreaView style={[styles.screen, themedStyles.screen]}>
      <Toast
        message={toastMsg}
        type={toastType}
        visible={toastVisible}
        onDismiss={() => setToastVisible(false)}
      />

      {/* Header with Search and Actions */}
      <View style={[styles.header, themedStyles.header]}>
        <View style={[styles.searchContainer, themedStyles.searchContainer]}>
          <Ionicons
            name="search-outline"
            size={18}
            color={colors.muted}
            style={styles.searchIcon}
          />
          <TextInput
            style={[styles.searchInput, themedStyles.searchInput]}
            placeholder={t('groups.searchPlaceholder')}
            placeholderTextColor={colors.muted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
          />
        </View>

        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.actionBtn, styles.btnJoin, themedStyles.btnJoin]}
            onPress={() => setShowJoinModal(true)}
          >
            <Ionicons name="enter-outline" size={16} color={colors.primary} />
            <Text style={[styles.btnJoinText, { color: colors.primary }]}>
              {t('groups.join')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.btnCreate,
              { backgroundColor: colors.primary },
            ]}
            onPress={() => setShowCreateModal(true)}
          >
            <Ionicons name="add" size={18} color={colors.white} />
            <Text style={[styles.btnCreateText, { color: colors.white }]}>
              {t('groups.create')}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ONE Check-in Banner — one full-width button, not a button inside a pill */}
      {isCheckInOpen && wantsToFast && !hasCheckedInToday && (
        <View style={styles.checkInBannerWrap}>
          <TouchableOpacity
            style={[styles.checkInBtn, { backgroundColor: colors.primary }]}
            onPress={handleDirectCheckIn}
            disabled={isCheckingIn}
            activeOpacity={0.85}
          >
            {isCheckingIn ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.checkInBtnText}>{t('groups.checkInBtn')}</Text>
            )}
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <View style={styles.listContent}>
          <View style={styles.circularLoaderContainer}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
              {t('groups.loadingGroups')}
            </Text>
          </View>
          <GroupSkeleton />
          <GroupSkeleton />
          <GroupSkeleton />
          <GroupSkeleton />
          <GroupSkeleton />
          <GroupSkeleton />
        </View>
      ) : !isConnected ? (
        <View style={styles.emptyContainer}>
          <Ionicons name="cloud-offline-outline" size={54} color={colors.muted} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            {t('network.offline', 'Offline')}
          </Text>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            {t('network.offlineMessage')}
          </Text>
        </View>
      ) : groups.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Ionicons name="people-outline" size={54} color={colors.muted} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            {t('groups.noGroupsYet')}
          </Text>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            {t('groups.noGroupsDescription')}
          </Text>
        </View>
      ) : (
        <FlatList
          data={filteredGroups}
          keyExtractor={item => item.id}
          renderItem={renderGroupItem}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="search-outline" size={54} color={colors.muted} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>
                {t('groups.noGroupsFound', 'No groups found')}
              </Text>
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                {t('groups.tryDifferentSearch', 'Try a different search term')}
              </Text>
            </View>
          }
        />
      )}

      {/* Create Group Modal */}
      <Modal
        visible={showCreateModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowCreateModal(false)}
      >
        <View style={[styles.modalOverlay, themedStyles.modalOverlay]}>
          <View style={[styles.modalCard, themedStyles.modalCard]}>
            <View style={[styles.modalHeader, themedStyles.modalHeader]}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>
                {t('groups.create')}
              </Text>
              <TouchableOpacity onPress={() => setShowCreateModal(false)}>
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>
            <View style={styles.modalContent}>
              <Text style={[styles.modalLabel, { color: colors.text }]}>
                {t('groups.groupName')}
              </Text>
              <TextInput
                style={[styles.modalInput, themedStyles.modalInput]}
                value={newGroupName}
                onChangeText={setNewGroupName}
                placeholder={t('groups.namePlaceholder')}
                placeholderTextColor={colors.muted}
                maxLength={30}
              />
              <Text style={[styles.modalInfo, { color: colors.textSecondary }]}>
                {t('groups.createInfo')}
              </Text>
            </View>
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalBtnCancel,
                  themedStyles.btnCancel,
                ]}
                onPress={() => setShowCreateModal(false)}
                disabled={modalLoading}
              >
                <Text
                  style={[styles.modalBtnCancelText, { color: colors.text }]}
                >
                  {t('common.cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalBtnConfirm,
                  { backgroundColor: colors.primary },
                ]}
                onPress={handleCreateGroup}
                disabled={modalLoading}
              >
                {modalLoading ? (
                  <ActivityIndicator color={colors.white} size="small" />
                ) : (
                  <Text
                    style={[
                      styles.modalBtnConfirmText,
                      { color: colors.white },
                    ]}
                  >
                    {t('common.create')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Join Group Modal */}
      <Modal
        visible={showJoinModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowJoinModal(false)}
      >
        <View style={[styles.modalOverlay, themedStyles.modalOverlay]}>
          <View style={[styles.modalCard, themedStyles.modalCard]}>
            <View style={[styles.modalHeader, themedStyles.modalHeader]}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>
                {t('groups.join')}
              </Text>
              <TouchableOpacity onPress={() => setShowJoinModal(false)}>
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>
            <View style={styles.modalContent}>
              <Text style={[styles.modalLabel, { color: colors.text }]}>
                {t('groups.groupKey')}
              </Text>
              <TextInput
                style={[
                  styles.modalInput,
                  themedStyles.modalInput,
                  styles.keyInput,
                ]}
                value={joinGroupKey}
                onChangeText={setJoinGroupKey}
                placeholder={t('groups.keyPlaceholder')}
                placeholderTextColor={colors.muted}
                autoCapitalize="characters"
                maxLength={10}
              />
              <Text style={[styles.modalInfo, { color: colors.textSecondary }]}>
                {t('groups.joinInfo')}
              </Text>
            </View>
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalBtnCancel,
                  themedStyles.btnCancel,
                ]}
                onPress={() => setShowJoinModal(false)}
                disabled={modalLoading}
              >
                <Text
                  style={[styles.modalBtnCancelText, { color: colors.text }]}
                >
                  {t('common.cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalBtnConfirm,
                  { backgroundColor: colors.primary },
                ]}
                onPress={handleJoinGroup}
                disabled={modalLoading}
              >
                {modalLoading ? (
                  <ActivityIndicator color={colors.white} size="small" />
                ) : (
                  <Text
                    style={[
                      styles.modalBtnConfirmText,
                      { color: colors.white },
                    ]}
                  >
                    {t('groups.joinShort')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Check-in PIN Modal */}
      <Modal
        visible={showPinModal}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setShowPinModal(false)}
      >
        <View style={[styles.modalOverlay, themedStyles.modalOverlay]}>
          <View style={[styles.modalCard, themedStyles.modalCard]}>
            <View style={[styles.modalHeader, themedStyles.modalHeader]}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>
                {t('groups.enterAlarmPin')}
              </Text>
              <TouchableOpacity onPress={() => setShowPinModal(false)}>
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>
            <View style={styles.modalContent}>
              <Text style={[styles.modalInfo, { color: colors.textSecondary, textAlign: 'center', marginBottom: 20 }]}>
                {t('groups.enterPinDescription')}
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'center', columnGap: 12, marginBottom: 12 }}>
                {pinDigits.map((digit, i) => (
                  <TextInput
                    key={i}
                    ref={pinRefs[i]}
                    value={digit}
                    onChangeText={(val) => handlePinDigit(i, val)}
                    onKeyPress={(e) => handlePinKeyDown(i, e)}
                    keyboardType="number-pad"
                    maxLength={1}
                    secureTextEntry
                    style={{
                      width: 52, height: 60,
                      textAlign: 'center',
                      fontSize: 26, fontWeight: '900',
                      borderWidth: 2,
                      borderColor: digit ? colors.primary : colors.border,
                      borderRadius: 10,
                      backgroundColor: digit ? colors.primary + '10' : colors.surfaceVariant,
                      color: colors.text,
                    }}
                  />
                ))}
              </View>
              {pinError ? (
                <Text style={[styles.dateErrorText, { textAlign: 'center' }]}>{pinError}</Text>
              ) : null}
            </View>
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalBtnCancel, themedStyles.btnCancel]}
                onPress={() => setShowPinModal(false)}
                disabled={loading}
              >
                <Text style={[styles.modalBtnCancelText, { color: colors.text }]}>
                  {t('common.cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalBtnConfirm, { backgroundColor: colors.primary }]}
                onPress={() => handlePinSubmit()}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color={colors.white} size="small" />
                ) : (
                  <Text style={[styles.modalBtnConfirmText, { color: colors.white }]}>
                    {t('common.confirm')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 12,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    height: '100%',
  },
  actionRow: {
    flexDirection: 'row',
    columnGap: 12,
    marginTop: 10,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 46,
    borderRadius: 12,
    columnGap: 6,
    paddingHorizontal: 16,
  },
  btnJoin: {
    borderWidth: 1.5,
  },
  btnJoinText: {
    fontWeight: '700',
    fontSize: 13,
  },
  btnCreateText: {
    fontWeight: '700',
    fontSize: 13,
  },
  listContent: {
    padding: 16,
    paddingTop: 12,
  },
  circularLoaderContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    fontWeight: '500',
  },
  groupCard: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
    borderWidth: 1,
  },
  skeletonCard: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    height: 78,
  },
  skeletonAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    marginRight: 14,
  },
  skeletonTextName: {
    width: 120,
    height: 16,
    borderRadius: 4,
    marginBottom: 8,
  },
  skeletonTextKey: {
    width: 70,
    height: 12,
    borderRadius: 4,
  },
  skeletonBadge: {
    width: 32,
    height: 22,
    borderRadius: 8,
  },
  cardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
    overflow: 'hidden',
  },
  avatarImage: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  avatarText: {
    fontSize: 18,
    fontWeight: '800',
  },
  cardInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  groupName: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  keyContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  keyLabel: {
    fontSize: 12,
    marginRight: 4,
  },
  keyValue: {
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Quicksand-SemiBold',
  },
  copyButton: {
    padding: 4,
    marginLeft: 6,
  },
  cardRight: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    columnGap: 4,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 80,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginTop: 16,
    marginBottom: 6,
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    paddingHorizontal: 32,
    lineHeight: 18,
  },
  // Modal Styles
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    maxHeight: '80%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
    borderBottomWidth: 1,
    paddingBottom: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  modalContent: {
    marginBottom: 24,
  },
  modalLabel: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  modalInput: {
    borderWidth: 1.5,
    borderRadius: 12,
    height: 48,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  keyInput: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 2,
  },
  modalInfo: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 12,
    fontStyle: 'italic',
  },
  modalFooter: {
    flexDirection: 'row',
    columnGap: 12,
  },
  modalBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalBtnCancel: {
    borderWidth: 1,
  },
  modalBtnCancelText: {
    fontWeight: '700',
    fontSize: 14,
  },
  modalBtnConfirmText: {
    fontWeight: '700',
    fontSize: 14,
  },
  checkInBanner: {
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checkInContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  checkInText: {
    marginLeft: 12,
    flex: 1,
  },
  checkInTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  // Check-in: the whole banner is the button. It used to be a row with a small
  // translucent pill inside it, so the label sat off to the left instead of
  // filling the button.
  checkInBannerWrap: {
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
  },
  checkInBtn: {
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkInBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
    textAlign: 'center',
  },
  dateInput: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 2,
  },
  dateErrorText: {
    color: '#EF4444',
    fontSize: 12,
    marginTop: 8,
    textAlign: 'center',
  },
})

export default GroupsScreen