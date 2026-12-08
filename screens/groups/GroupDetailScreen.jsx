import React, { useState, useEffect, useCallback, useRef } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  StyleSheet,
  View,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  FlatList,
  Vibration,
  Share,
  ActivityIndicator,
  Alert,
  SafeAreaView,
  Image,
  Animated,
} from "react-native";
import { copyToClipboard } from "../../utils/clipboard";
import { Text } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { useLanguage } from "../../context/LanguageContext";
import { useSocket } from "../../context/SocketContext";
import { useNetwork } from "../../context/NetworkContext";
import { useFastingTimes } from "../../hooks/useFastingTimes";
import { useGamification } from "../../hooks/useGamification";
import { isNightWarningWindow } from "../../utils/nightWindow";
import { getDefaultIntention } from "../../utils/fastingUtils";
import { db } from "../../config/firebase";
import { COLLECTIONS, wakeUpLogId } from "../../config/firestoreSchema";
import {
  collection,
  documentId,
  query,
  where,
  getDocs,
  doc,
  getDoc,
  addDoc,
  deleteDoc,
  updateDoc,
  onSnapshot,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";
import Ionicons from "react-native-vector-icons/Ionicons";
import Toast from "../../components/Toast";
import GamificationCelebration from "../../components/GamificationCelebration";

// Skeleton component for member list.
//
// The shimmer is one Animated value translating a light band across the row.
// Only `transform` is animated, and only on the native driver: mixing a
// native-driven opacity with layout props on the same view is what crashed the
// AppTour earlier ("Style property 'height' is not supported by native animated
// module"). The layout props here are static.
const MemberSkeleton = () => {
  const { colors, isDark } = useTheme();
  const shimmer = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(shimmer, {
        toValue: 1,
        duration: 1100,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [shimmer]);

  const translateX = shimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-160, 320],
  });

  const base = colors.surfaceVariant;
  const band = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.65)';

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        overflow: 'hidden',
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: base }} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <View style={{ width: 120, height: 16, backgroundColor: base, borderRadius: 8, marginBottom: 6 }} />
        <View style={{ width: 80, height: 12, backgroundColor: base, borderRadius: 6 }} />
      </View>

      {/* Sweep band, clipped by the row's overflow: hidden */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          width: 90,
          backgroundColor: band,
          transform: [{ translateX }],
        }}
      />
    </View>
  );
};

// Module-level cache (survives component unmounts)
// Holds what the screen last painted, not just "we fetched this once". The old
// Set made the second visit skip the fetch entirely, so the list stayed empty
// behind a skeleton: the cache said "done" while the state was blank.
const groupDetailCache = new Map();

/** Profile cache for members, so reopening a group does not re-read them. */
const profilesCache = new Map();

/**
 * Reads member profiles in batches instead of one sequential getDoc per member.
 * Falls back to parallel single reads if the `in` query is unavailable.
 */
const fetchProfilesBatched = async (ids) => {
  const unique = [...new Set((ids || []).filter(Boolean))];
  const missing = unique.filter((id) => !profilesCache.has(id));
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);
    try {
      const snap = await getDocs(
        query(collection(db, COLLECTIONS.profiles), where(documentId(), 'in', chunk))
      );
      const found = new Set();
      snap.forEach((d) => {
        profilesCache.set(d.id, { id: d.id, ...d.data() });
        found.add(d.id);
      });
      chunk.forEach((id) => {
        if (!found.has(id)) profilesCache.set(id, null);
      });
    } catch (e) {
      await Promise.all(
        chunk.map(async (id) => {
          try {
            const snap = await getDoc(doc(db, COLLECTIONS.profiles, id));
            profilesCache.set(id, snap.exists() ? { id, ...snap.data() } : null);
          } catch (inner) {
            profilesCache.set(id, null);
          }
        })
      );
    }
  }
  return profilesCache;
};

export const GroupDetailScreen = ({ route, navigation }) => {
  const { groupId, groupName } = route.params;
  const { currentUser, userProfile } = useAuth();
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const { isConnected: isSocketConnected } = useSocket();
  const { isConnected: isNetworkConnected, isOffline } = useNetwork();
  const {
    socket,
    isConnected,
    joinGroup,
    leaveGroup,
    emitWakeUp,
    buzzUser,
    on,
    off,
  } = useSocket();
  const { todayData } = useFastingTimes();
  const { recordActivity, celebration, dismissCelebration } = useGamification();

  // Group metadata
  const [group, setGroup] = useState(null);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [membersLoading, setMembersLoading] = useState(false);
  // True once this group's members have been read at least once (from the cache
  // or the network). Until then the list shows skeletons instead of an empty
  // page, which is what a cold open used to look like.
  const [membersReady, setMembersReady] = useState(false);

  // Wake up logs and intentions
  const [wakeUpLogs, setWakeUpLogs] = useState([]);
  const [memberIntentions, setMemberIntentions] = useState({});
  const [onlineMembers, setOnlineMembers] = useState([]);
  const [hasWokenUp, setHasWokenUp] = useState(false);
  // The pill used to render "You haven't checked in" from default state while
  // the logs and intention were still loading, so it flashed the wrong answer.
  const [statusReady, setStatusReady] = useState(false);
  const [wantsToFast, setWantsToFast] = useState(true);

  // Buzz state & real-time cooldown tracking
  const [recentBuzzTimestamps, setRecentBuzzTimestamps] = useState({});

  // Member action modal state (for 3-dots / hold-down)
  const [selectedMemberForAction, setSelectedMemberForAction] = useState(null);
  const [showMemberActionModal, setShowMemberActionModal] = useState(false);

  // Toast notifications state
  const [toastVisible, setToastVisible] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [toastType, setToastType] = useState("info");
  const [toastDuration, setToastDuration] = useState(3000);

  // Bulk buzz selection state
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState([]);
  const [isBulkBuzzing, setIsBulkBuzzing] = useState(false);
  const bulkRunIdRef = useRef(0);

  const triggerToast = (msg, type) => {
    setToastMsg(msg);
    setToastType(type);
    setToastVisible(true);
  };

  const openMemberActionMenu = (member) => {
    setSelectedMemberForAction(member);
    setShowMemberActionModal(true);
  };

  // 1. Fetch group metadata and members list
  const fetchGroupAndMembers = async () => {
    if (!currentUser || !groupId) return;

    // Paint the last known state immediately, then refresh in the background.
    // A returning visitor sees the list at once instead of a skeleton.
    const cached = groupDetailCache.get(groupId);
    if (cached) {
      setGroup(cached.group);
      setMembers(cached.members);
      setMembersReady(true);
      setMembersLoading(false);
      setLoading(false);
    }

    try {
      const groupRef = doc(db, COLLECTIONS.groups, groupId);
      const groupSnap = await getDoc(groupRef);
      let groupData = cached?.group || null;
      if (groupSnap.exists()) {
        groupData = { id: groupSnap.id, ...groupSnap.data() };
        setGroup(groupData);
        // Update the navigation header with the group picture
        navigation.setParams({ groupPicture: groupData.group_picture_url });
      }

      // Only show the skeleton when there is nothing to show.
      if (!cached) setMembersLoading(true);

      const membersRef = collection(db, COLLECTIONS.groupMembers);
      const q = query(membersRef, where("group_id", "==", groupId));
      const querySnapshot = await getDocs(q);

      const seen = new Map();
      const memberDocs = querySnapshot.docs;
      await fetchProfilesBatched(memberDocs.map((d) => d.data().user_id));

      for (const docSnap of memberDocs) {
        const member = docSnap.data();
        if (!member.user_id) continue;
        const existing = seen.get(member.user_id);
        if (existing && existing.role === "admin") continue;

        const profile = profilesCache.get(member.user_id);
        if (profile) {
          seen.set(member.user_id, {
            id: docSnap.id,
            ...member,
            profiles: profile,
          });
        }
      }
      const nextMembers = [...seen.values()];
      setMembers(nextMembers);
      setMembersLoading(false);
      setMembersReady(true);

      // Remember what was painted, so the next visit is instant.
      groupDetailCache.set(groupId, { group: groupData || cached?.group, members: nextMembers });
    } catch (err) {
      console.error("Error fetching group and members:", err);
      setMembersLoading(false);
      setMembersReady(true);
    } finally {
      setLoading(false);
    }
  };

  // Realtime listener for group members updates
  useEffect(() => {
    if (!currentUser || !groupId) return;

    const membersRef = collection(db, COLLECTIONS.groupMembers);
    const q = query(membersRef, where("group_id", "==", groupId));

    const unsubscribe = onSnapshot(q, async (snapshot) => {
      const docs = snapshot.docs;
      await fetchProfilesBatched(docs.map((d) => d.data().user_id));
      const seen = new Map();
      for (const docSnap of docs) {
        const member = docSnap.data();
        if (!member.user_id) continue;
        const existing = seen.get(member.user_id);
        if (existing && existing.role === "admin") continue;

        const profile = profilesCache.get(member.user_id);
        if (profile) {
          seen.set(member.user_id, {
            id: docSnap.id,
            ...member,
            profiles: profile,
          });
        }
      }
      const nextMembers = [...seen.values()];
      setMembers(nextMembers);
      const cachedEntry = groupDetailCache.get(groupId);
      if (cachedEntry) {
        groupDetailCache.set(groupId, { ...cachedEntry, members: nextMembers });
      }
    }, (err) => {
      console.warn("Realtime members listener error:", err);
    });

    return () => unsubscribe();
  }, [groupId, currentUser]);

  useEffect(() => {
    fetchGroupAndMembers();
  }, [groupId, currentUser]);

  const isOnline = (userId) => Array.isArray(onlineMembers) && onlineMembers.includes(userId);

  /**
   * Does this member intend to fast today?
   *
   * A record that exists always wins. When there is no record yet, fall back to
   * the same default the daily prompt uses (`getDefaultIntention`): ordinary
   * days are No, special days (Ramadan, Mon/Thu, white days, Dhul-Hijjah) are
   * Yes when that switch is on in their settings.
   *
   * This used to treat "no record" as Yes, which made members who never
   * answered the prompt look fasting — and therefore buzzable.
   */
  const memberIntendsToFast = (member) => {
    if (!member?.profiles?.id) return false;
    const recorded = memberIntentions[member.profiles.id];
    if (recorded !== undefined) return recorded !== false;

    const todayStr = new Date().toLocaleDateString("en-CA");
    return getDefaultIntention(new Date(`${todayStr}T00:00:00`), member.profiles);
  };

  const getMemberStatus = (member) => {
    if (!member?.profiles) return "sleeping";

    const hasCheckedInToday = wakeUpLogs.some(
      (log) =>
        log.user_id === member.profiles.id &&
        log.date === new Date().toLocaleDateString("en-CA")
    );

    const intendsToFast = memberIntendsToFast(member);

    if (!intendsToFast) return "not_fasting";
    if (hasCheckedInToday) return "awake";

    const isCurrentUser = member.profiles.id === currentUser?.uid;
    if (isCurrentUser && isNetworkConnected) return "awake";
    if (isOnline(member.profiles.id)) return "awake";

    return "sleeping";
  };

  const getMemberWakeUpTime = (member) => {
    const profile = member?.profiles;
    const wakeMinutes =
      profile?.preferences?.wakeUpMinutesBeforeSuhoor ||
      profile?.wakeUpMinutesBeforeSuhoor ||
      profile?.customWakeUpMinutes ||
      45;

    if (todayData?.time?.sahur) {
      const [suhoorH, suhoorM] = todayData.time.sahur.split(":").map(Number);
      if (!isNaN(suhoorH) && !isNaN(suhoorM)) {
        const suhoorTime = new Date();
        suhoorTime.setHours(suhoorH, suhoorM, 0, 0);
        suhoorTime.setMinutes(suhoorTime.getMinutes() - Number(wakeMinutes));
        return `${String(suhoorTime.getHours()).padStart(2, "0")}:${String(
          suhoorTime.getMinutes()
        ).padStart(2, "0")}`;
      }
    }

    if (profile?.customWakeUpTime) return profile.customWakeUpTime;

    return "--:--";
  };

  /**
   * Everything worth knowing about a member, as label/value rows.
   *
   * The action sheet only offered "copy name". These are the fields the app
   * actually stores on a profile plus the membership date, skipped when empty,
   * so the sheet can show them and copy them in one go.
   */
  const getMemberDetailRows = (member) => {
    const profile = member?.profiles;
    if (!profile) return [];

    const rows = [];
    const joinedRaw = member?.joined_at || member?.created_at || profile.createdAt;
    let joined = "";
    if (joinedRaw) {
      const d =
        typeof joinedRaw === "string"
          ? new Date(joinedRaw)
          : joinedRaw?.toDate
          ? joinedRaw.toDate()
          : new Date(joinedRaw);
      if (!Number.isNaN(d.getTime())) joined = d.toLocaleDateString();
    }

    const status = getMemberStatus(member);
    const statusLabel =
      status === "awake"
        ? t("groups.checkedIn", "Checked in")
        : status === "not_fasting"
        ? t("groups.notFasting", "Not Fasting")
        : t("groups.notCheckedIn", "You haven't checked in");

    if (joined) rows.push({ key: "joined", label: t("groups.detailMemberSince", "Member since"), value: joined });
    rows.push({
      key: "wake",
      label: t("groups.detailWakeTime", "Wake-up"),
      value: getMemberWakeUpTime(member),
    });
    rows.push({ key: "status", label: t("groups.detailStatus", "Status"), value: statusLabel });

    return rows;
  };

  const copyMemberDetails = async (member) => {
    const profile = member?.profiles;
    if (!profile) return;
    const rows = getMemberDetailRows(member);
    const lines = [
      profile.display_name || profile.email?.split("@")[0] || "",
      member?.role === "admin" ? t("groups.groupAdmin") : t("groups.member"),
      ...rows.map((r) => `${r.label}: ${r.value}`),
    ].filter(Boolean);
    await copyToClipboard(lines.join("\n"));
    triggerToast(t("groups.detailsCopied", "Member details copied"), "info");
  };

  const isStatusVisibleNow = () => {
    if (!todayData?.time?.sahur) return false;

    const now = new Date();
    const [suhoorH, suhoorM] = todayData.time.sahur.split(":").map(Number);
    if (isNaN(suhoorH) || isNaN(suhoorM)) return false;

    const suhoorTime = new Date();
    suhoorTime.setHours(suhoorH, suhoorM, 0, 0);

    if (now > suhoorTime && now.getHours() > 12) return false;

    const wakeMinutes = userProfile?.preferences?.wakeUpMinutesBeforeSuhoor || 45;
    const wakeUpStartTime = new Date(suhoorTime.getTime() - wakeMinutes * 60000);

    return now >= wakeUpStartTime && now <= suhoorTime;
  };

  const isMemberInWakeUpWindow = (member) => {
    if (!todayData?.time?.sahur) return false;
    const now = new Date();
    const wakeUpStr = getMemberWakeUpTime(member);
    if (!wakeUpStr || wakeUpStr === "--:--") return false;
    const [wH, wM] = wakeUpStr.split(":").map(Number);
    if (isNaN(wH) || isNaN(wM)) return false;

    const wakeTime = new Date();
    wakeTime.setHours(wH, wM, 0, 0);

    const [suhoorH, suhoorM] = todayData.time.sahur.split(":").map(Number);
    const suhoorTime = new Date();
    suhoorTime.setHours(suhoorH, suhoorM, 0, 0);

    return now >= wakeTime && now <= suhoorTime;
  };

  /**
   * The target's scheduled wake time as an epoch, for the server's grace check.
   * The server does not hold suhoor times, so the app sends what it already
   * computed and the server clamps it; the cooldown itself is authoritative.
   */
  const getMemberWakeTimeMs = (member) => {
    const wakeUpStr = getMemberWakeUpTime(member);
    if (!wakeUpStr || wakeUpStr === '--:--') return null;
    const [h, m] = wakeUpStr.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    const when = new Date();
    when.setHours(h, m, 0, 0);
    return when.getTime();
  };

  const isCurrentUserAdmin =
    members.find((m) => m?.profiles?.id === currentUser?.uid)?.role === "admin";

  const statusPulse = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    if (statusReady) return undefined;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(statusPulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(statusPulse, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [statusReady, statusPulse]);

  const fetchTodayLogsAndIntentions = useCallback(async () => {
    if (!currentUser || !groupId) return;
    // A different group means a different answer: go back to the skeleton
    // rather than showing the previous group's status while it loads.
    setStatusReady(false);
    try {
      const today = new Date().toLocaleDateString("en-CA");

      const logsRef = collection(db, COLLECTIONS.wakeUpLogs);
      const q = query(logsRef, where("date", "==", today));
      const querySnapshot = await getDocs(q);

      const logsData = [];
      querySnapshot.forEach((doc) => {
        logsData.push({ id: doc.id, ...doc.data() });
      });

      setWakeUpLogs(logsData);
      setHasWokenUp(logsData.some((log) => log.user_id === currentUser.uid));

      const intentions = {};
      await Promise.all(
        members.map(async (member) => {
          if (!member?.profiles) return;
          try {
            const docRef = doc(
              db,
              COLLECTIONS.dailyFastingStatus,
              `${member.profiles.id}_${today}`
            );
            const docSnap = await getDoc(docRef);
            if (docSnap.exists()) {
              intentions[member.profiles.id] = docSnap.data().wantsToFast;
            } else {
              // Nothing recorded yet: use the same default the prompt shows.
              // Ordinary days are No, special days follow their settings.
              intentions[member.profiles.id] = getDefaultIntention(
                new Date(`${today}T00:00:00`),
                member.profiles
              );
            }
          } catch (e) {
            console.error(e);
          }
        })
      );
      setMemberIntentions(intentions);

      if (currentUser && currentUser.uid in intentions) {
        setWantsToFast(intentions[currentUser.uid] !== false);
      }
    } catch (err) {
      console.error("Error fetching logs and intentions:", err);
    } finally {
      // A failed read must still end the skeleton: an offline group should show
      // a pill, not shimmer forever.
      setStatusReady(true);
    }
  }, [groupId, currentUser, members]);

  const todayKey = new Date().toLocaleDateString("en-CA");

  useEffect(() => {
    if (members.length > 0) {
      fetchTodayLogsAndIntentions();
    }
  }, [members, fetchTodayLogsAndIntentions, todayKey]);

  useEffect(() => {
    if (!groupId) return;

    if (isSocketConnected) {
      const userName =
        userProfile?.display_name ||
        currentUser?.displayName ||
        currentUser?.email ||
        "User";
      joinGroup(groupId, userName);
    }

    return () => {
      if (isSocketConnected) {
        leaveGroup(groupId);
      }
    };
  }, [groupId, isSocketConnected, joinGroup, leaveGroup, currentUser, userProfile]);

  useEffect(() => {
    if (!isSocketConnected) return;

    // FIXED: Added async here
    const handleMemberWokeUp = async (data) => {
      setWakeUpLogs((prev) => {
        const exists = prev.some(
          (log) =>
            log.user_id === data.userId && log.woke_up_at === data.wakeUpTime
        );
        if (exists) return prev;

        const today = new Date().toLocaleDateString("en-CA");
        return [
          ...prev,
          {
            user_id: data.userId,
            group_id: groupId,
            date: today,
            woke_up_at: data.wakeUpTime,
          },
        ];
      });

      if (data.userId === currentUser?.uid) {
        setHasWokenUp(true);
        // Mark as checked-in to cancel wake-up notifications
        try {
          const todayStr = new Date().toLocaleDateString('en-CA');
          await AsyncStorage.setItem(`suhoor_checked_in_${todayStr}`, 'true');
        } catch (e) {
          console.warn('Failed to set checked-in flag:', e);
        }
      } else {
        triggerToast(
          t('groups.memberWokeUpToast', { name: data.userName }),
          "info"
        );
      }
    };

    const handleGroupMembersUpdate = (data) => {
      setOnlineMembers(data.onlineMembers || []);
    };

    on("member-woke-up", handleMemberWokeUp);
    on("group-members-update", handleGroupMembersUpdate);

    return () => {
      off("member-woke-up", handleMemberWokeUp);
      off("group-members-update", handleGroupMembersUpdate);
    };
  }, [isSocketConnected, groupId, currentUser, on, off]);

  useEffect(() => {
    if (!groupId) return;
    const buzzesRef = collection(db, COLLECTIONS.groupBuzzes);
    const q = query(buzzesRef, where("group_id", "==", groupId));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const timestamps = {};
        snapshot.forEach((d) => {
          const data = d.data();
          const timestamp = data.timestamp || (data.buzzed_at?.toMillis ? data.buzzed_at.toMillis() : 0);
          if (data.target_user_id) {
            timestamps[data.target_user_id] = timestamp;
          }
        });
        // Merge rather than replace: a snapshot already in flight (or one
        // triggered by another member's buzz) arrives without our optimistic
        // stamp, and replacing the map would drop the button's cooldown.
        setRecentBuzzTimestamps((prev) => {
          const merged = { ...prev };
          Object.entries(timestamps).forEach(([id, ts]) => {
            merged[id] = Math.max(merged[id] || 0, ts || 0);
          });
          // Forget anything older than the long cooldown so the map cannot grow.
          const cutoff = Date.now() - 10 * 60 * 1000;
          Object.keys(merged).forEach((id) => {
            if (!merged[id] || merged[id] < cutoff) delete merged[id];
          });
          return merged;
        });
      },
      (err) => {
        console.error("Error listening to group buzzes:", err);
      }
    );
    return () => unsubscribe();
  }, [groupId]);

  useEffect(() => {
    const timer = setInterval(() => {
      // Trigger a re-render to update countdown ticks
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatRemainingTime = (ms) => {
    const remainingSecs = Math.ceil(ms / 1000);
    const remainingMins = Math.floor(remainingSecs / 60);
    const remainingSecPart = remainingSecs % 60;
    return remainingMins > 0
      ? `${remainingMins}m ${remainingSecPart}s`
      : `${remainingSecs}s`;
  };

  const formatCountdown = (ms) => {
    const totalSecs = Math.ceil(ms / 1000);
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const getBuzzRemainingMs = (userId) => {
    const lastBuzzed = recentBuzzTimestamps[userId];
    if (!lastBuzzed) return 0;
    const elapsed = Date.now() - lastBuzzed;
    const COOLDOWN_MS = 3 * 60 * 1000;
    const remaining = COOLDOWN_MS - elapsed;
    return remaining > 0 ? remaining : 0;
  };

  const checkBuzzEligibility = async (member) => {
    if (!currentUser || !member?.profiles) return { ok: false, reason: "invalid" };
    if (member.profiles.id === currentUser.uid) return { ok: false, reason: "self" };
    if (!memberIntendsToFast(member)) {
      return { ok: false, reason: "not_fasting" };
    }
    if (!isMemberInWakeUpWindow(member)) {
      return { ok: false, reason: "not_in_window" };
    }

    if (group?.only_admins_buzz && !isCurrentUserAdmin) {
      return { ok: false, reason: "admins_only" };
    }

    const wakeUpStr = getMemberWakeUpTime(member);
    if (wakeUpStr && wakeUpStr !== "--:--") {
      const [wH, wM] = wakeUpStr.split(":").map(Number);
      if (!isNaN(wH) && !isNaN(wM)) {
        const wakeTime = new Date();
        wakeTime.setHours(wH, wM, 0, 0);
        const gracePeriodMs = 5 * 60 * 1000;
        const elapsedSinceWakeUp = Date.now() - wakeTime.getTime();

        if (elapsedSinceWakeUp < gracePeriodMs) {
          return {
            ok: false,
            reason: "grace",
            timeText: formatRemainingTime(gracePeriodMs - elapsedSinceWakeUp),
            wakeTimeText: wakeUpStr,
          };
        }
      }
    }

    const buzzDocRef = doc(
      db,
      COLLECTIONS.groupBuzzes,
      `${groupId}_${member.profiles.id}`
    );
    const buzzSnap = await getDoc(buzzDocRef);
    const COOLDOWN_MS = 3 * 60 * 1000;

    if (buzzSnap.exists()) {
      const data = buzzSnap.data();
      const lastBuzzed =
        data.timestamp ||
        (data.buzzed_at?.toMillis ? data.buzzed_at.toMillis() : 0);
      const elapsed = Date.now() - lastBuzzed;
      if (elapsed < COOLDOWN_MS) {
        return {
          ok: false,
          reason: "cooldown",
          timeText: formatRemainingTime(COOLDOWN_MS - elapsed),
        };
      }
    }

    return { ok: true, buzzDocRef };
  };

  const getBuzzRejectionMessage = (member, check) => {
    const name = member?.profiles?.display_name || t('groups.member');
    switch (check.reason) {
      case "admins_only":
        return t('groups.onlyAdminsCanBuzz', 'Only group admins can send wake-up buzzes');
      case "self":
        return t('groups.cannotBuzzSelf');
      case "not_fasting":
        return t('groups.buzzTargetNotFasting', { name });
      case "not_in_window":
        return t('groups.buzzTargetNotInWindow', { name });
      case "grace":
        return t('groups.buzzGracePeriod', { name, time: check.timeText });
      case "cooldown":
        return t('groups.buzzCooldownActive', { name, time: check.timeText });
      default:
        return t('groups.buzzMemberError');
    }
  };

  /**
   * Delivers a buzz and reports what the server said.
   *
   * The server now owns the cooldown record (`group_buzzes`), so this only asks
   * and, on success, appends the event log and the gamification credit. Writing
   * group_buzzes here would race the server's own check and could make the first
   * buzz look like a repeat.
   *
   * @returns {Promise<{ok: boolean, reason?: string, remainingMs?: number}>}
   */
  const performBuzz = async (member) => {
    // Lock the button the instant it is pressed, not when the write lands.
    // The countdown was starting only after the request completed, so a fast
    // tapper could fire several buzzes before it appeared.
    const targetId = member?.profiles?.id;
    const previousStamp = targetId ? recentBuzzTimestamps[targetId] : undefined;
    if (targetId) {
      setRecentBuzzTimestamps((prev) => ({ ...prev, [targetId]: Date.now() }));
    }

    const fromName =
      userProfile?.display_name ||
      currentUser.displayName ||
      currentUser.email ||
      t('groups.member');

    const result = await buzzUser(
      member.profiles.id,
      groupId,
      fromName,
      group?.name,
      getMemberWakeTimeMs(member)
    );

    if (!result?.ok) {
      // Refused: the cooldown does not belong to this member, so give the
      // button back (or restore whatever record was there before).
      if (targetId) {
        setRecentBuzzTimestamps((prev) => {
          const next = { ...prev };
          if (previousStamp) next[targetId] = previousStamp;
          else delete next[targetId];
          return next;
        });
      }
      return result;
    }

    // The cooldown record is owned by the client again: the backend may be
    // asleep (free plan, spin-down), so relying on it to write this meant no
    // record, no countdown and no cooldown at all. Written here, with the
    // client's clock, and read back by checkBuzzEligibility before the next tap.
    try {
      await setDoc(
        doc(db, COLLECTIONS.groupBuzzes, `${groupId}_${member.profiles.id}`),
        {
          group_id: groupId,
          target_user_id: member.profiles.id,
          buzzed_by_user_id: currentUser.uid,
          buzzed_by_name: fromName,
          group_name: group?.name || '',
          timestamp: Date.now(),
          buzzed_at: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (e) {
      console.warn('Could not write the buzz cooldown record:', e?.message || e);
    }

    // group_buzzes keeps one doc per (group, member) — it is the cooldown
    // record, not a history. Append the event so counts and the admin feed are
    // real. Both writes happen only for a buzz the server accepted, so a
    // refused buzz cannot inflate the admin's totals.
    try {
      await addDoc(collection(db, COLLECTIONS.buzzEvents), {
        group_id: groupId,
        group_name: group?.name || "",
        from_user_id: currentUser.uid,
        from_user_name: fromName,
        to_user_id: member.profiles.id,
        to_user_name:
          member.profiles.display_name || member.profiles.email || "",
        date: new Date().toLocaleDateString("en-CA"),
        created_at: serverTimestamp(),
      });
    } catch (e) {
      console.warn("Could not write buzz event log:", e);
    }

    await recordActivity("buzz_member");
    return result;
  };

  /** The server's refusal, as text. Grace keeps its dedicated dialog. */
  const getServerRejectionMessage = (member, result) => {
    const name =
      member?.profiles?.display_name || member?.profiles?.email || t('groups.member');
    const remaining = Number(result?.remainingMs) || 0;

    if (result?.reason === 'grace') {
      const wakeText = result?.wakeTimeMs
        ? new Date(result.wakeTimeMs).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '';
      return t('groups.gracePeriodBody', {
        name,
        wakeTime: wakeText,
        remaining: formatRemainingTime(remaining),
      });
    }

    if (result?.reason === 'cooldown') {
      return t('groups.buzzCooldownActive', {
        name,
        time: formatRemainingTime(remaining),
      });
    }

    return t('groups.buzzMemberError');
  };

  const handleBuzzMember = async (member) => {
    if (!currentUser || !member?.profiles) return;
    try {
      const check = await checkBuzzEligibility(member);
      if (!check.ok) {
        if (check.reason === "grace") {
          Alert.alert(
            t('groups.gracePeriodTitle'),
            t('groups.gracePeriodBody', {
              name: member.profiles.display_name || member.profiles.email,
              wakeTime: check.wakeTimeText,
              remaining: check.timeText,
            })
          );
        } else {
          triggerToast(getBuzzRejectionMessage(member, check), "info");
        }
        return;
      }

      const result = await performBuzz(member);

      if (!result?.ok) {
        // The server is the authority; a local pre-check can pass on a stale
        // record and still be refused here.
        if (result?.reason === "grace") {
          Alert.alert(t('groups.gracePeriodTitle'), getServerRejectionMessage(member, result));
        } else {
          triggerToast(getServerRejectionMessage(member, result), "info");
        }
        return;
      }

      triggerToast(
        t('groups.buzzSentTo', {
          name: member.profiles.display_name || member.profiles.email,
        }),
        "success"
      );
    } catch (err) {
      console.error("Error buzzing member:", err);
      triggerToast(t('groups.buzzMemberError'), "error");
    }
  };

  const handleBulkBuzz = async () => {
    if (!currentUser || isBulkBuzzing) return;
    const targets = members.filter(
      (m) => m?.profiles && selectedBulkIds.includes(m.profiles.id)
    );
    if (targets.length === 0) return;

    const runId = ++bulkRunIdRef.current;
    setIsBulkBuzzing(true);

    const logEntries = [];
    let buzzedCount = 0;

    for (const member of targets) {
      if (bulkRunIdRef.current !== runId) break;
      try {
        const check = await checkBuzzEligibility(member);
        if (!check.ok) {
          logEntries.push({
            msg: getBuzzRejectionMessage(member, check),
            type: "info",
          });
          continue;
        }
        const result = await performBuzz(member);
        if (!result?.ok) {
          // The server refused (its cooldown record is the authority).
          logEntries.push({
            msg: getServerRejectionMessage(member, result),
            type: "info",
          });
          continue;
        }
        buzzedCount += 1;
        logEntries.push({
          msg: t('groups.buzzSentTo', {
            name: member.profiles.display_name || member.profiles.email,
          }),
          type: "success",
        });
      } catch (err) {
        console.error("Error buzzing member in bulk:", err);
        logEntries.push({ msg: t('groups.buzzMemberError'), type: "error" });
      }
    }

    for (const entry of logEntries) {
      if (bulkRunIdRef.current !== runId) break;
      setToastDuration(2200);
      triggerToast(entry.msg, entry.type);
      await new Promise((resolve) => setTimeout(resolve, 2600));
    }
    if (bulkRunIdRef.current !== runId) return;

    setToastDuration(3000);
    triggerToast(t('groups.bulkBuzzDone', { number: buzzedCount }), "success");

    setIsBulkBuzzing(false);
    setBulkMode(false);
    setSelectedBulkIds([]);
  };

  const isMemberBuzzable = (member) => {
    if (group?.only_admins_buzz && !isCurrentUserAdmin) return false;
    if (!isStatusVisibleNow()) return false;
    if (!currentUser || !member?.profiles) return false;
    if (member.profiles.id === currentUser.uid) return false;
    if (!memberIntendsToFast(member)) return false;
    if (getMemberStatus(member) !== "sleeping") return false;
    return isMemberInWakeUpWindow(member);
  };

  const selectableMembers = members.filter(
    (m) => isMemberBuzzable(m) && getBuzzRemainingMs(m.profiles.id) <= 0
  );

  const enterBulkMode = () => {
    setBulkMode(true);
    setSelectedBulkIds(selectableMembers.map((m) => m.profiles.id));
  };

  const exitBulkMode = () => {
    setBulkMode(false);
    setSelectedBulkIds([]);
  };

  const toggleBulkSelection = (member) => {
    if (!member?.profiles || !isMemberBuzzable(member)) return;
    setSelectedBulkIds((prev) =>
      prev.includes(member.profiles.id)
        ? prev.filter((id) => id !== member.profiles.id)
        : [...prev, member.profiles.id]
    );
  };

  const allSelected =
    selectableMembers.length > 0 &&
    selectableMembers.every((m) => selectedBulkIds.includes(m.profiles.id));

  const toggleSelectAll = () => {
    setSelectedBulkIds(
      allSelected ? [] : selectableMembers.map((m) => m.profiles.id)
    );
  };

  const handleRemoveMember = (member) => {
    // The sheet only renders this for an admin, but the handler is the door:
    // removing a member also writes a permanent exclusion that blocks rejoining.
    if (!isCurrentUserAdmin) return;
    if (!member?.profiles) return;
    if (member.profiles.id === currentUser?.uid) return;
    const targetUserId = member.profiles?.id || member.user_id;
    Alert.alert(
      t('groups.removeMemberTitle'),
      t('groups.removeMemberConfirm', {
        name: member.profiles.display_name || member.profiles.email,
      }),
      [
        { text: t('common.cancel'), style: "cancel" },
        {
          text: t('groups.remove'),
          style: "destructive",
          onPress: async () => {
            setLoading(true);
            try {
              await deleteDoc(doc(db, COLLECTIONS.groupMembers, member.id));

              if (targetUserId) {
                await setDoc(
                  doc(db, COLLECTIONS.groupExclusions, `${groupId}_${targetUserId}`),
                  {
                    group_id: groupId,
                    user_id: targetUserId,
                    reason: "removed",
                    by_user_id: currentUser.uid,
                    created_at: serverTimestamp(),
                  }
                );
              }

              // Clear cache so it refetches on next open
              groupDetailCache.delete(groupId);

              triggerToast(t('groups.memberRemoved'), "success");
              fetchGroupAndMembers();
            } catch (err) {
              console.error(err);
              triggerToast(t('groups.removeMemberError'), "error");
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  // SORT: Pin the current user to the top
  const sortedMembers = [...members].sort((a, b) => {
    const aIsSelf = a.profiles?.id === currentUser?.uid;
    const bIsSelf = b.profiles?.id === currentUser?.uid;
    if (aIsSelf) return -1;
    if (bIsSelf) return 1;
    return 0;
  });

  const renderMemberItem = ({ item }) => {
    if (!item?.profiles) return null;

    const memberStatus = getMemberStatus(item);
    const wakeUpTime = getMemberWakeUpTime(item);
    const wakeUpLog = wakeUpLogs.find(
      (log) => log.user_id === item.profiles.id
    );
    const intendsToFast = memberIntendsToFast(item);
    const showStatus = isStatusVisibleNow();
    const isSelf = item.profiles.id === currentUser?.uid;

    // Dim a non-fasting member only during the wake-up window (their alarm time
    // -> end of suhoor). Outside that window everyone is listed normally.
    const dimNotFasting =
      memberStatus === "not_fasting" && isMemberInWakeUpWindow(item);

    const isSelected = selectedBulkIds.includes(item.profiles.id);

    // Determine the status badge to show next to the name
    const renderStatusBadge = () => {
      if (!showStatus) return null;

      if (memberStatus === "awake") {
        return (
          <View style={[styles.inlineBadge, { backgroundColor: isDark ? 'rgba(0, 194, 168, 0.15)' : 'rgba(0, 194, 168, 0.1)' }]}>
            <Text style={[styles.inlineBadgeText, { color: colors.success }]}>
              {t('groups.awake', 'Awake')} {wakeUpLog ? `(${new Date(wakeUpLog.woke_up_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : ""}
            </Text>
          </View>
        );
      }

      if (memberStatus === "sleeping" && intendsToFast) {
        return (
          <View style={[styles.inlineBadge, { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.15)' : 'rgba(59, 130, 246, 0.1)' }]}>
            <Text style={[styles.inlineBadgeText, { color: isDark ? '#60A5FA' : '#3B82F6' }]}>
              {t('groups.sleeping', 'Asleep')}
            </Text>
          </View>
        );
      }

      if (memberStatus === "not_fasting" || !intendsToFast) {
        return (
          <View style={[styles.inlineBadge, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.1)' }]}>
            <Text style={[styles.inlineBadgeText, { color: colors.error }]}>
              {t('groups.notFasting', 'You are not fasting')}
            </Text>
          </View>
        );
      }

      return null;
    };

    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={bulkMode ? () => toggleBulkSelection(item) : undefined}
        onLongPress={bulkMode ? undefined : () => openMemberActionMenu(item)}
        delayLongPress={350}
        disabled={bulkMode && isSelf}
        style={[
          styles.memberRow,
          memberStatus === "awake" && styles.memberRowAwake,
          dimNotFasting && styles.memberRowNotFasting,
        ]}
      >
        <View style={styles.memberLeft}>
          {bulkMode && !isSelf && (
            <View
              style={[
                styles.bulkCheckbox,
                {
                  borderColor: isSelected ? colors.primary : colors.border,
                  backgroundColor: isSelected ? colors.primary : "transparent",
                },
              ]}
            >
              {isSelected && (
                <Ionicons name="checkmark" size={14} color={colors.onPrimaryFill} />
              )}
            </View>
          )}
          <View style={styles.memberAvatarContainer}>
            <View
              style={[
                styles.memberAvatar,
                { backgroundColor: isDark ? 'rgba(251, 191, 36, 0.15)' : 'rgba(61, 31, 148, 0.1)', overflow: 'hidden' },
              ]}
            >
              {(item.profiles?.avatar_url || item.profiles?.photoURL) ? (
                <Image
                  source={{ uri: item.profiles.avatar_url || item.profiles.photoURL }}
                  style={styles.memberAvatarImage}
                />
              ) : (
                <Ionicons name="person" size={20} color={isDark ? colors.secondary : colors.primary} />
              )}
            </View>
            {isOnline(item.profiles.id) && (
              <View style={[styles.onlineDot, { backgroundColor: colors.success, borderColor: colors.surface }]} />
            )}
          </View>
          <View style={styles.memberInfo}>
            {/* Name + alarm time first, then the Awake/Asleep pill to its
                right. (The pill was on the left, in front of the avatar's
                block, which read backwards.) */}
            <View style={styles.memberNameRow}>
              <View style={styles.memberNameStack}>
                <Text style={[styles.memberName, { color: colors.text, fontWeight: '800' }]} numberOfLines={1}>
                  {item.profiles.display_name || item.profiles.email.split("@")[0]}
                </Text>
                <View style={styles.memberDetailsRow}>
                  <View style={[styles.timeTag, { backgroundColor: isDark ? 'rgba(251, 191, 36, 0.1)' : 'rgba(21, 12, 51, 0.05)' }]}>
                    <Ionicons
                      name="alarm-outline"
                      size={12}
                      color={isDark ? colors.secondary : colors.primary}
                    />
                    <Text style={[styles.timeTagText, { color: isDark ? colors.secondary : colors.primary }]}>{wakeUpTime}</Text>
                  </View>
                </View>
              </View>
              {renderStatusBadge()}
            </View>
          </View>
        </View>

        <View style={styles.memberActions}>
          {!bulkMode &&
            isMemberBuzzable(item) && (
              getBuzzRemainingMs(item.profiles.id) > 0 ? (
                <View
                  style={[
                    styles.buzzCooldownBtn,
                    {
                      backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(0, 0, 0, 0.05)',
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Ionicons
                    name="time-outline"
                    size={13}
                    color={colors.textSecondary}
                  />
                  <Text style={[styles.buzzCooldownText, { color: colors.textSecondary }]}>
                    {formatCountdown(getBuzzRemainingMs(item.profiles.id))}
                  </Text>
                </View>
              ) : (
                <TouchableOpacity
                  style={[styles.buzzYellowBtn, { backgroundColor: colors.secondary }]}
                  onPress={() => handleBuzzMember(item)}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name="notifications"
                    size={15}
                    color="#1a1a1a"
                  />
                  <Text style={[styles.buzzYellowBtnText, { color: "#1a1a1a" }]}>{t('groups.buzz')}</Text>
                </TouchableOpacity>
              )
            )}

          {!bulkMode && (
            <TouchableOpacity
              style={styles.memberDotsBtn}
              onPress={() => openMemberActionMenu(item)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              activeOpacity={0.7}
            >
              <Ionicons name="ellipsis-vertical" size={18} color={colors.text} />
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  const renderBulkBar = () => {
    if (members.length === 0) return null;
    if (!isStatusVisibleNow() || selectableMembers.length === 0) return null;

    if (!bulkMode) {
      return (
        <View style={styles.bulkBar}>
          <TouchableOpacity
            style={[styles.bulkStartBtn, { backgroundColor: isDark ? 'rgba(251, 191, 36, 0.12)' : 'rgba(249, 168, 38, 0.12)' }]}
            onPress={enterBulkMode}
            activeOpacity={0.8}
          >
            <Ionicons name="notifications" size={15} color={colors.secondary} />
            <Text style={[styles.bulkStartText, { color: colors.secondary }]}>
              {t('groups.bulkBuzz', 'Buzz All')} ({selectableMembers.length})
            </Text>
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <View style={styles.bulkBar}>
        <View style={styles.bulkBarTop}>
          <TouchableOpacity
            style={styles.bulkSelectAllBtn}
            onPress={toggleSelectAll}
            disabled={isBulkBuzzing}
            activeOpacity={0.7}
          >
            <Ionicons
              name={allSelected ? "checkbox" : "square-outline"}
              size={18}
              color={colors.primary}
            />
            <Text style={[styles.bulkSelectAllText, { color: colors.primary }]}>
              {t('groups.selectAll')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={exitBulkMode}
            disabled={isBulkBuzzing}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.bulkCancelText, { color: colors.textSecondary }]}>
              {t('common.cancel')}
            </Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={[
            styles.bulkBuzzBtn,
            {
              backgroundColor:
                selectedBulkIds.length > 0
                  ? colors.secondary
                  : colors.surfaceVariant,
            },
          ]}
          onPress={handleBulkBuzz}
          disabled={selectedBulkIds.length === 0 || isBulkBuzzing}
          activeOpacity={0.8}
        >
          {isBulkBuzzing ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <>
              <Ionicons
                name="notifications"
                size={16}
                color={selectedBulkIds.length > 0 ? colors.primary : colors.textSecondary}
              />
              <Text
                style={[
                  styles.bulkBuzzBtnText,
                  {
                    color:
                      selectedBulkIds.length > 0
                        ? colors.primary
                        : colors.textSecondary,
                  },
                ]}
              >
                {t('groups.buzzSelected', { number: selectedBulkIds.length })}
              </Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    );
  };

  if (loading && !group) {
    return (
      <View style={styles.loaderContainer}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <GamificationCelebration
        celebration={celebration}
        onDismiss={dismissCelebration}
      />
      <Toast
        message={toastMsg}
        type={toastType}
        visible={toastVisible}
        duration={toastDuration}
        onDismiss={() => setToastVisible(false)}
      />

      {/* Wake Up Tracker Card */}
      <View style={[styles.trackerCard, { backgroundColor: colors.surface }]}>
        <View style={[styles.trackerHeader, { borderBottomColor: colors.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {isStatusVisibleNow() ? (
              !statusReady ? (
                <Animated.View
                  accessible
                  accessibilityLabel={t('common.loading', 'Loading')}
                  style={{
                    width: 118,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.12)'
                      : 'rgba(0, 0, 0, 0.08)',
                    opacity: statusPulse,
                  }}
                />
              ) : !wantsToFast ? (
                <View style={[styles.inlineBadge, {
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.1)',
                  paddingVertical: 4,
                  paddingHorizontal: 8,
                }]}>
                  <Text style={[styles.inlineBadgeText, { color: colors.error }]}>
                    {t('groups.notFasting', 'Not Fasting')}
                  </Text>
                </View>
              ) : hasWokenUp ? (
                <View style={styles.awakeSuccess}>
                  <Ionicons
                    name="checkmark-circle"
                    size={16}
                    color={colors.secondary}
                  />
                  <Text style={[styles.awakeSuccessText, { color: colors.secondary }]}>
                    {t('groups.checkedIn', 'Checked in')}
                  </Text>
                </View>
              ) : (
                <View style={[styles.sleepingBadge, { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.15)' : 'rgba(59, 130, 246, 0.1)' }]}>
                  <Text style={[styles.sleepingBadgeText, { color: isDark ? '#60A5FA' : '#3B82F6' }]}>
                    {t('groups.notCheckedIn', "You haven't checked in")}
                  </Text>
                </View>
              )
            ) : null}
          </View>
        </View>

        {renderBulkBar()}

        {isOffline && (() => {
          if (isNightWarningWindow(todayData)) {
            return (
              <View style={[styles.offlineWarning, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.1)', borderColor: isDark ? 'rgba(239, 68, 68, 0.4)' : 'rgba(239, 68, 68, 0.3)' }]}>
                <Ionicons name="wifi-off" size={20} color={isDark ? '#F87171' : '#DC2626'} style={styles.warningIcon} />
                <View style={styles.warningTextContainer}>
                  <Text style={[styles.warningTitle, { color: isDark ? '#FCA5A5' : '#B91C1C' }]}>
                    {t('groups.offlineWarningTitle')}
                  </Text>
                  <Text style={[styles.warningMessage, { color: isDark ? '#FECACA' : '#991B1B' }]}>
                    {t('groups.offlineWarningMessage')}
                  </Text>
                </View>
              </View>
            );
          }
          return null;
        })()}

        {!membersReady || membersLoading ? (
          <View style={{ paddingVertical: 8 }}>
            {/* Spinner at the top so a slow load still reads as "working", not
                as an empty list. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', columnGap: 8, paddingVertical: 10 }}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                {t('groups.loadingMembers', 'Loading members…')}
              </Text>
            </View>
            <MemberSkeleton />
            <MemberSkeleton />
            <MemberSkeleton />
            <MemberSkeleton />
            <MemberSkeleton />
          </View>
        ) : isOffline ? (
          <View style={{ alignItems: 'center', paddingVertical: 32 }}>
            <Ionicons name="cloud-offline-outline" size={48} color={colors.muted} />
            <Text style={{ marginTop: 12, color: colors.text, fontSize: 16, fontWeight: '600' }}>
              {t('network.offline', 'Offline')}
            </Text>
            <Text style={{ marginTop: 4, color: colors.textSecondary, fontSize: 14 }}>
              {t('network.offlineMessage')}
            </Text>
          </View>
        ) : (
          <FlatList
            data={sortedMembers}
            keyExtractor={(item) => item.id}
            renderItem={renderMemberItem}
            contentContainerStyle={styles.membersList}
            showsVerticalScrollIndicator={false}
          />
        )}
      </View>

      {/* Member Action Modal (Hold-down / 3-dots sheet) */}
      <Modal
        visible={showMemberActionModal}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setShowMemberActionModal(false)}
      >
        <TouchableOpacity
          style={[styles.actionModalOverlay, { backgroundColor: 'rgba(0, 0, 0, 0.5)' }]}
          activeOpacity={1}
          onPress={() => setShowMemberActionModal(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[styles.actionModalSheet, { backgroundColor: colors.surface }]}
            onPress={(e) => e.stopPropagation?.()}
          >
            <View style={[styles.actionModalHandle, { backgroundColor: colors.border }]} />
            <View style={[styles.actionModalHeader, { borderBottomColor: colors.border }]}>
              <View style={[styles.actionModalAvatar, { backgroundColor: colors.primary, overflow: 'hidden' }]}>
                {(selectedMemberForAction?.profiles?.avatar_url || selectedMemberForAction?.profiles?.photoURL) ? (
                  <Image
                    source={{ uri: selectedMemberForAction.profiles.avatar_url || selectedMemberForAction.profiles.photoURL }}
                    style={styles.actionModalAvatarImage}
                  />
                ) : (
                  <Ionicons name="person" size={24} color={colors.onPrimaryFill} />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.actionModalName, { color: colors.text }]} numberOfLines={1}>
                  {selectedMemberForAction?.profiles?.display_name ||
                    selectedMemberForAction?.profiles?.email?.split("@")[0] ||
                    t('groups.member')}
                </Text>
                <Text style={[styles.actionModalRole, { color: colors.textSecondary }]}>
                  {selectedMemberForAction?.role === "admin"
                    ? t('groups.groupAdmin')
                    : t('groups.member')}{" "}
                  • {t('groups.wakeUpAt', { time: getMemberWakeUpTime(selectedMemberForAction) })}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowMemberActionModal(false)}
                style={styles.actionModalCloseBtn}
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.actionModalOptions}>
              {/* What the profile actually holds, so the sheet is informative
                  and not only a menu. Tap a row to copy just that value. */}
              {getMemberDetailRows(selectedMemberForAction).length > 0 && (
                <View style={[styles.memberDetails, { backgroundColor: colors.surfaceVariant }]}>
                  {getMemberDetailRows(selectedMemberForAction).map((row) => (
                    <TouchableOpacity
                      key={row.key}
                      style={styles.memberDetailRow}
                      onPress={async () => {
                        await copyToClipboard(row.value);
                        triggerToast(t('groups.detailCopied', 'Copied'), 'info');
                      }}
                    >
                      <Text style={[styles.memberDetailLabel, { color: colors.textSecondary }]}>
                        {row.label}
                      </Text>
                      <Text
                        style={[styles.memberDetailValue, { color: colors.text }]}
                        numberOfLines={1}
                      >
                        {row.value}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
              {isMemberBuzzable(selectedMemberForAction) && (
                  <TouchableOpacity
                    disabled={getBuzzRemainingMs(selectedMemberForAction?.profiles?.id) > 0}
                    style={[
                      styles.actionModalItem,
                      { backgroundColor: colors.surfaceVariant },
                      getBuzzRemainingMs(selectedMemberForAction?.profiles?.id) > 0 && { opacity: 0.55 },
                    ]}
                    onPress={() => {
                      const m = selectedMemberForAction;
                      // Same cooldown as the card button: the sheet is another
                      // way into the same action and must not bypass it.
                      if (getBuzzRemainingMs(m?.profiles?.id) > 0) return;
                      setShowMemberActionModal(false);
                      handleBuzzMember(m);
                    }}
                  >
                    <View
                      style={[
                        styles.actionModalItemIcon,
                        { backgroundColor: isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(249, 168, 38, 0.14)' },
                      ]}
                    >
                      <Ionicons name="notifications" size={18} color={colors.secondary} />
                    </View>
                    <Text style={[styles.actionModalItemText, { color: colors.secondary }]}>
                      {getBuzzRemainingMs(selectedMemberForAction?.profiles?.id) > 0
                        ? t('groups.buzzIn', {
                            time: formatCountdown(getBuzzRemainingMs(selectedMemberForAction?.profiles?.id)),
                          })
                        : t('groups.buzzMemberWakeUp')}
                    </Text>
                  </TouchableOpacity>
                )}

              <TouchableOpacity
                style={[styles.actionModalItem, { backgroundColor: colors.surfaceVariant }]}
                onPress={() => {
                  copyMemberDetails(selectedMemberForAction);
                  setShowMemberActionModal(false);
                }}
              >
                <View
                  style={[
                    styles.actionModalItemIcon,
                    { backgroundColor: isDark ? 'rgba(251, 191, 36, 0.06)' : 'rgba(21, 12, 51, 0.06)' },
                  ]}
                >
                  <Ionicons name="copy-outline" size={18} color={colors.primary} />
                </View>
                <Text style={[styles.actionModalItemText, { color: colors.text }]}>
                  {t('groups.copyMemberDetails', 'Copy member details')}
                </Text>
              </TouchableOpacity>

              {isCurrentUserAdmin && selectedMemberForAction?.profiles?.id !== currentUser?.uid && (
                <TouchableOpacity
                  style={[styles.actionModalItem, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : 'rgba(239, 68, 68, 0.05)' }]}
                  onPress={() => {
                    const memberToRemove = selectedMemberForAction;
                    setShowMemberActionModal(false);
                    handleRemoveMember(memberToRemove);
                  }}
                >
                  <View
                    style={[
                      styles.actionModalItemIcon,
                      { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.1)' },
                    ]}
                  >
                    <Ionicons name="trash-outline" size={18} color={colors.error} />
                  </View>
                  <Text style={[styles.actionModalItemText, { color: colors.error, fontWeight: "700" }]}>
                    {t('groups.removeMember', 'Remove Member from Group')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  loaderContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  trackerCard: {
    flex: 1,
    padding: 16,
    paddingTop: 8,
  },
  trackerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    paddingBottom: 14,
    marginBottom: 10,
  },
  trackerTitleLeft: {
    flexDirection: "column",
    rowGap: 4,
  },
  trackerTitle: {
    fontSize: 16,
    fontWeight: "800",
  },
  awakeSuccess: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 4,
  },
  awakeSuccessText: {
    fontSize: 13,
    fontWeight: "700",
  },
  membersList: {
    paddingBottom: 24,
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  memberRowAwake: {
  },
  memberRowNotFasting: {
    opacity: 0.5,
  },
  memberLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    paddingRight: 10,
  },
  memberAvatarContainer: {
    position: "relative",
    marginRight: 12,
  },
  memberAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: "center",
    alignItems: "center",
  },
  memberAvatarImage: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },
  memberAvatarText: {
    fontSize: 15,
    fontWeight: "700",
  },
  onlineDot: {
    position: "absolute",
    top: 0,
    right: 0,
    height: 10,
    width: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    // Explicit z-order: rendered after the avatar but Android can still draw
    // the image on top without it, which is why the dot seemed to vanish for
    // some members.
    zIndex: 10,
    elevation: 6,
  },
  memberInfo: {
    flex: 1,
  },
  memberNameRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: 6,
    rowGap: 4,
  },
  // Name + alarm time, stacked, to the right of the awake/asleep pill.
  memberNameStack: {
    flexShrink: 1,
    flexGrow: 1,
  },
  memberName: {
    fontSize: 14,
    fontWeight: "700",
  },
  memberDetailsRow: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 12,
    marginTop: 4,
  },
  timeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  timeTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  memberActions: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 8,
  },
  buzzYellowBtn: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    columnGap: 4,
  },
  buzzYellowBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  buzzCooldownBtn: {
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    columnGap: 4,
    borderWidth: 1,
  },
  buzzCooldownText: {
    fontSize: 11,
    fontWeight: "700",
  },
  memberDotsBtn: {
    padding: 8,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  actionModalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  actionModalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 32,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 10,
  },
  actionModalHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 16,
  },
  actionModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 12,
    paddingBottom: 16,
    borderBottomWidth: 1,
    marginBottom: 16,
  },
  actionModalAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  actionModalAvatarImage: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  actionModalAvatarText: {
    fontSize: 18,
    fontWeight: "700",
  },
  actionModalName: {
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 2,
  },
  actionModalRole: {
    fontSize: 12,
  },
  actionModalCloseBtn: {
    padding: 6,
  },
  actionModalOptions: {
    rowGap: 10,
  },
  memberDetails: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 2,
  },
  memberDetailRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 12,
    paddingVertical: 7,
  },
  memberDetailLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  memberDetailValue: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
    textAlign: "right",
  },
  actionModalItem: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 14,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  actionModalItemIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  actionModalItemText: {
    fontSize: 14,
    fontWeight: "600",
  },
  bulkBar: {
    marginBottom: 10,
    rowGap: 10,
  },
  bulkStartBtn: {
    alignSelf: "flex-end",
    flexDirection: "row",
    alignItems: "center",
    columnGap: 6,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  bulkStartText: {
    fontSize: 12,
    fontWeight: "700",
  },
  bulkBarTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  bulkSelectAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 6,
  },
  bulkSelectAllText: {
    fontSize: 13,
    fontWeight: "600",
  },
  bulkCancelText: {
    fontSize: 13,
    fontWeight: "600",
  },
  bulkBuzzBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 44,
    borderRadius: 12,
    columnGap: 8,
  },
  bulkBuzzBtnText: {
    fontSize: 14,
    fontWeight: "800",
  },
  bulkCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 2,
    marginRight: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  offlineWarning: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    marginBottom: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  warningIcon: {
    marginRight: 12,
  },
  warningTextContainer: {
    flex: 1,
  },
  warningTitle: {
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 2,
  },
  warningMessage: {
    fontSize: 12,
    lineHeight: 16,
  },
  inlineBadge: {
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    marginLeft: 6,
  },
  inlineBadgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
});

export default GroupDetailScreen;