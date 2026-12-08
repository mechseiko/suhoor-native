import React, { useState } from "react";
import {
  StyleSheet,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
  ActivityIndicator,
  Platform,
  Linking,
  Modal,
  Image,
  NativeModules,
} from "react-native";
import {
  uploadProfilePicture,
  deleteProfilePicture,
} from "../../services/cloudinary";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Text } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useAlarmState } from "../../context/AlarmContext";
import { useTheme } from "../../context/ThemeContext";
import { useNetwork } from "../../context/NetworkContext";
import {
  clearUserLocation,
  getCurrentCoordinates,
  saveUserLocation,
} from "../../utils/location";
import { useLanguage } from "../../context/LanguageContext";
import { db } from "../../config/firebase";
import { doc, updateDoc } from "firebase/firestore";
import {
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  sendEmailVerification,
} from "firebase/auth";
import Ionicons from 'react-native-vector-icons/Ionicons';
import { Colors } from "../../constants/Colors";
import { COLLECTIONS } from "../../config/firestoreSchema";
import Toast from "../../components/Toast";
import LanguageSelector from "../../components/LanguageSelector";
import { getCurrentVersion, getLatestPlayStoreVersion, compareVersions } from "../../services/versionService";

import { ALARM_SOUND_OPTIONS, getAlarmSoundUri, getAlarmSoundResourceName } from "../../utils/soundGenerator";

const ProfileScreen = ({ route }) => {
  const { currentUser, userProfile, logout, deleteAccount, profileLoading } = useAuth();
  const { colors, themeMode, setThemeMode, isDark } = useTheme();
  const { t, isRTL } = useLanguage();
  const { isConnected } = useNetwork();
  const [appVersion] = useState(getCurrentVersion());
  const [latestVersion, setLatestVersion] = useState(null);

  React.useEffect(() => {
    getLatestPlayStoreVersion().then((v) => {
      if (v && compareVersions(v, getCurrentVersion()) > 0) {
        setLatestVersion(v);
      }
    }).catch(() => {});
  }, []);

  const getInitialTab = () => {
    const fromRoute = route?.params?.tab || route?.params?.initialTab;
    if (fromRoute) return fromRoute;
    if (Platform.OS === "web" && typeof window !== "undefined" && window.location) {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const urlTab = searchParams.get("tab");
        if (urlTab) return urlTab;
      } catch (_) {}
    }
    return "profile";
  };

  const [activeTab, setActiveTab] = useState(getInitialTab);

  React.useEffect(() => {
    const targetTab = route?.params?.tab || route?.params?.initialTab;
    if (targetTab) {
      setActiveTab(targetTab);
    }
  }, [route?.params?.tab, route?.params?.initialTab]);

  React.useEffect(() => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const handlePopState = () => {
        try {
          const searchParams = new URLSearchParams(window.location.search);
          const urlTab = searchParams.get("tab");
          if (urlTab) {
            setActiveTab(urlTab);
          }
        } catch (_) {}
      };
      window.addEventListener("popstate", handlePopState);
      return () => window.removeEventListener("popstate", handlePopState);
    }
  }, []);

  const changeTab = (tabKey) => {
    setActiveTab(tabKey);
    if (Platform.OS === "web" && typeof window !== "undefined" && window.history) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", tabKey);
        window.history.replaceState({}, "", url.toString());
      } catch (_) {}
    }
  };
  const [displayName, setDisplayName] = useState(
    userProfile?.display_name || ""
  );
  const [originalDisplayName, setOriginalDisplayName] = useState(
    userProfile?.display_name || ""
  );
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Password fields
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Settings updating indicator
  const [isUpdatingSettings, setIsUpdatingSettings] = useState(false);
  const [isResendingVerification, setIsResendingVerification] = useState(false);

  // Toast notifications state
  const [toastVisible, setToastVisible] = useState(false);
  const [toastMessage, setToastMessage] = useState("");
  const [toastType, setToastType] = useState("info");

  // Delete account modal state
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deleteEmailInput, setDeleteEmailInput] = useState("");
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  // Alarm PIN state
  const [alarmPin, setAlarmPin] = useState(["", "", "", ""]);
  const [originalPin, setOriginalPin] = useState(["", "", "", ""]);
  const [pinError, setPinError] = useState("");
  const [isSavingPin, setIsSavingPin] = useState(false);
  const pinRefs = [
    React.useRef(),
    React.useRef(),
    React.useRef(),
    React.useRef(),
  ];

  // Location selector state
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [locationSearch, setLocationSearch] = useState("");
  const [locationResults, setLocationResults] = useState([]);
  const [isSearchingLocation, setIsSearchingLocation] = useState(false);
  const [isDetectingCurrentLocation, setIsDetectingCurrentLocation] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState(
    userProfile?.preferences?.defaultLocation || null
  );

  const selectedAlarmSound = userProfile?.preferences?.alarmSound || "default";
  const [playingPreview, setPlayingPreview] = useState(null);
  const previewSoundRef = React.useRef(null);

  const AlarmBridge = NativeModules?.AlarmBridge;

  const stopAudioPreview = async () => {
    if (Platform.OS !== "web" && AlarmBridge?.stopSoundPreview) {
      try { await AlarmBridge.stopSoundPreview(); } catch (_) {}
    }
    if (previewSoundRef.current) {
      try { previewSoundRef.current.pause(); previewSoundRef.current.src = ""; } catch (_) {}
      previewSoundRef.current = null;
    }
    setPlayingPreview(null);
  };

  React.useEffect(() => {
    return () => {
      stopAudioPreview();
    };
  }, []);

  // Do not leave a preview looping after the user leaves the Preferences tab.
  React.useEffect(() => {
    if (activeTab !== "preferences" && playingPreview) {
      stopAudioPreview();
    }
  }, [activeTab]);

  const handleToggleAudioPreview = async (soundId) => {
    if (playingPreview === soundId) {
      await stopAudioPreview();
      return;
    }
    await stopAudioPreview();
    try {
      if (Platform.OS === "web") {
        const audio = new Audio(getAlarmSoundUri(soundId));
        audio.loop = true;
        audio.volume = 1.0;
        await audio.play();
        previewSoundRef.current = audio;
        setPlayingPreview(soundId);
        return;
      }
      // Native previews must go through the alarm bridge: it plays the bundled
      // res/raw track on the ALARM stream, exactly like a real alarm. The old
      // fallback used the browser Audio() constructor, which does not exist in
      // React Native — so a missing bridge produced no sound at all.
      if (!AlarmBridge?.playSoundPreview) {
        throw new Error("AlarmBridge.playSoundPreview is unavailable");
      }
      await AlarmBridge.playSoundPreview(getAlarmSoundResourceName(soundId));
      setPlayingPreview(soundId);
    } catch (err) {
      console.log("Preview sound error:", err);
      showToast(t("profile.couldNotPreviewSound", "Could not preview sound"), "error");
    }
  };

  const handleSelectAlarmSound = async (soundId) => {
    if (!currentUser?.uid) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
        "preferences.alarmSound": soundId,
      });

      // The sound resource is baked into the alarm when it is armed, so a new
      // choice only plays if the armed alarm is re-armed with it.
      try {
        const armedTime = await AsyncStorage.getItem("suhoor_daily_alarm_time");
        if (armedTime && typeof scheduleDailySuhoorAlarm === "function") {
          const at = new Date(armedTime);
          if (!Number.isNaN(at.getTime()) && at.getTime() > Date.now()) {
            await scheduleDailySuhoorAlarm(at, "Suhoor Wake Up", { soundOverride: soundId });
          }
        }
      } catch (reararmError) {
        console.warn("Could not re-arm with the new sound:", reararmError?.message || reararmError);
      }

      showToast(t("profile.alarmSoundUpdated", "Alarm sound updated"), "success");
    } catch (err) {
      console.error("Failed to update alarm sound:", err);
      showToast(t("profile.alarmSoundUpdateError", "Failed to update alarm sound"), "error");
    }
  };

  const handleToggleSoundEnabled = async (value) => {
    if (!currentUser?.uid) return;
    try {
      setIsUpdatingSettings(true);
      await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
        "preferences.soundEnabled": value,
      });
      showToast(
        value ? t("profile.soundEnabledOn", "Audible alarms turned on") : t("profile.soundEnabledOff", "Audible alarms turned off"),
        "info"
      );
    } catch (err) {
      console.error("Failed to update sound preference:", err);
      showToast(t("profile.soundUpdateError", "Failed to update sound preference"), "error");
    } finally {
      setIsUpdatingSettings(false);
    }
  };

  const showToast = React.useCallback((msg, type) => {
    setToastMessage(msg);
    setToastType(type);
    setToastVisible(true);
  }, []);

  // Load current alarm PIN from profile
  React.useEffect(() => {
    if (userProfile?.pin) {
      const pinDigits = userProfile.pin.split("");
      setAlarmPin(pinDigits.length === 4 ? pinDigits : ["", "", "", ""]);
      setOriginalPin(pinDigits.length === 4 ? pinDigits : ["", "", "", ""]);
    }
    if (userProfile?.display_name) {
      setDisplayName(userProfile.display_name);
      setOriginalDisplayName(userProfile.display_name);
    }
  }, [userProfile]);

  // Guards against out-of-order responses overwriting newer results.
  const locationSearchId = React.useRef(0);

  const searchLocation = React.useCallback(
    async (query) => {
      if (!query || query.length < 3) {
        // Don't clear results on empty input, just stop searching
        return;
      }

      const requestId = ++locationSearchId.current;
      setIsSearchingLocation(true);
      try {
        const response = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
            query
          )}&limit=10&addressdetails=1&accept-language=en`,
          { headers: { Accept: "application/json", "User-Agent": "SuhoorApp/1.0" } }
        );
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();
        if (requestId !== locationSearchId.current) return;
        if (!Array.isArray(data) || data.length === 0) {
          setLocationResults([]);
          return;
        }
        const results = data.map((item) => ({
          name: item.display_name,
          lat: parseFloat(item.lat),
          lng: parseFloat(item.lon),
        }));
        setLocationResults(results);
      } catch (err) {
        if (requestId !== locationSearchId.current) return;
        console.error("Error searching location:", err);
        setLocationResults([]);
        showToast(t("profile.locationSearchError", "Failed to search location"), "error");
      } finally {
        if (requestId === locationSearchId.current) {
          setIsSearchingLocation(false);
        }
      }
    },
    [showToast, t]
  );

  // Sync selected location with profile
  React.useEffect(() => {
    if (userProfile?.preferences?.defaultLocation) {
      setSelectedLocation(userProfile.preferences.defaultLocation);
    } else {
      setSelectedLocation(null);
    }
  }, [userProfile?.preferences?.defaultLocation]);

  // Debounced location search (only while the modal is open)
  React.useEffect(() => {
    const timeoutId = setTimeout(() => {
      if (showLocationModal && locationSearch.length >= 3) {
        searchLocation(locationSearch);
      }
    }, 500);

    return () => clearTimeout(timeoutId);
  }, [locationSearch, searchLocation, showLocationModal]);

  // Handle PIN digit changes
  const handlePinDigitChange = (index, value) => {
    if (!/^\d*$/.test(value)) return;
    const digit = value.slice(-1);
    const next = [...alarmPin];
    next[index] = digit;
    setAlarmPin(next);
    setPinError("");
    if (digit && index < 3) {
      pinRefs[index + 1]?.current?.focus();
    }
  };

  const handlePinKeyPress = (index, e) => {
    if (e.nativeEvent?.key === "Backspace" && !alarmPin[index] && index > 0) {
      pinRefs[index - 1]?.current?.focus();
    }
  };

  // Save alarm PIN
  const handleSavePin = async () => {
    if (!currentUser) return;
    const pinStr = alarmPin.join("");
    if (pinStr.length < 4 || alarmPin.some((d) => d === "")) {
      setPinError(t("profile.pinError", "Please enter all 4 digits of your PIN."));
      return;
    }

    setIsSavingPin(true);
    try {
      // Save to Firestore
      const userRef = doc(db, COLLECTIONS.profiles, currentUser.uid);
      await updateDoc(userRef, { pin: pinStr });

      // Save to AsyncStorage for alarm overlay
      await AsyncStorage.setItem("suhoor_alarm_pin", pinStr);

      showToast(t("profile.pinSuccess", "Alarm PIN updated successfully!"), "success");
      setPinError("");
    } catch (err) {
      console.error("Error saving PIN:", err);
      showToast(t("profile.pinUpdateError", "Failed to update PIN. Please try again."), "error");
    } finally {
      setIsSavingPin(false);
    }
  };

  const handleUpdateProfile = async () => {
    if (!currentUser) return;
    if (displayName.trim().length < 3 || displayName.trim().length > 15) {
      showToast(t("profile.displayNameLengthError", "Display name must be 3-15 characters"), "error");
      return;
    }

    setIsSavingProfile(true);
    try {
      const userRef = doc(db, COLLECTIONS.profiles, currentUser.uid);
      await updateDoc(userRef, { display_name: displayName.trim() });
      await updateProfile(currentUser, { displayName: displayName.trim() });
      showToast(t("profile.updateSuccess", "Profile updated successfully"), "success");
    } catch (err) {
      console.error(err);
      showToast(t("profile.updateError", "Failed to update profile"), "error");
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handlePasswordChange = async () => {
    if (!currentUser) return;
    if (!currentPassword || !newPassword || !confirmPassword) {
      showToast(t("profile.fillAllPasswordFields", "Please fill in all password fields"), "error");
      return;
    }

    if (newPassword !== confirmPassword) {
      showToast(t("profile.newPasswordMismatch", "New passwords do not match"), "error");
      return;
    }

    if (newPassword.length < 6) {
      showToast(t("profile.newPasswordTooShort", "Password must be at least 6 characters"), "error");
      return;
    }

    setIsChangingPassword(true);
    try {
      const credential = EmailAuthProvider.credential(
        currentUser.email,
        currentPassword
      );
      await reauthenticateWithCredential(currentUser, credential);
      await updatePassword(currentUser, newPassword);
      showToast(t("profile.passwordChanged", "Password changed successfully"), "success");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      console.error(err);
      if (err.code === "auth/wrong-password") {
        showToast(t("profile.wrongCurrentPassword", "Current password is incorrect"), "error");
      } else {
        showToast(t("profile.passwordChangeError", "Failed to change password"), "error");
      }
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleSelectLocation = async (location) => {
    if (!currentUser) return;
    setIsUpdatingSettings(true);
    try {
      const userRef = doc(db, COLLECTIONS.profiles, currentUser.uid);
      const savedLocation = {
        lat: location.lat,
        lng: location.lng,
        name: location.name,
      };
      await updateDoc(userRef, {
        "preferences.defaultLocation": savedLocation,
      });
      await saveUserLocation(savedLocation);
      setSelectedLocation(savedLocation);
      setShowLocationModal(false);
      setLocationSearch("");
      setLocationResults([]);
      showToast(t("profile.defaultLocationUpdated", "Default location updated"), "success");
    } catch (err) {
      console.error("Error updating location:", err);
      showToast(t("profile.locationUpdateError", "Failed to update location"), "error");
    } finally {
      setIsUpdatingSettings(false);
    }
  };

  const handleUseCurrentLocation = async () => {
    setIsDetectingCurrentLocation(true);
    try {
      await clearUserLocation();
      const result = await getCurrentCoordinates(currentUser?.uid);
      if (!result.coordinates || result.source !== "gps") {
        showToast(
          t("profile.locationDetectError", "Could not detect your current location. Enable location services and try again."),
          "error"
        );
        return;
      }
      const current = {
        ...result.coordinates,
        name: t("profile.currentDeviceLocation", "Current device location"),
      };
      await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
        "preferences.defaultLocation": current,
      });
      await saveUserLocation(current);
      setSelectedLocation(current);
      setShowLocationModal(false);
      showToast(t("profile.currentLocationSaved", "Current location saved"), "success");
    } catch (err) {
      console.error("Error detecting current location:", err);
      showToast(t("profile.locationDetectFail", "Could not detect your current location"), "error");
    } finally {
      setIsDetectingCurrentLocation(false);
    }
  };

  const handleClearLocation = async () => {
    if (!currentUser) return;
    setIsUpdatingSettings(true);
    try {
      const userRef = doc(db, COLLECTIONS.profiles, currentUser.uid);
      await updateDoc(userRef, {
        "preferences.defaultLocation": null,
      });
      setSelectedLocation(null);
      showToast(t("profile.defaultLocationCleared", "Default location cleared"), "success");
    } catch (err) {
      console.error("Error clearing location:", err);
      showToast(t("profile.locationClearError", "Failed to clear location"), "error");
    } finally {
      setIsUpdatingSettings(false);
    }
  };

  const handleLogout = () => {
    const confirmLogout = async () => {
      try {
        await logout();
      } catch (error) {
        console.error("Logout failed:", error);
        showToast(t("auth.logoutError"), "error");
      }
    };

    if (Platform.OS === "web") {
      confirmLogout();
      return;
    }

    Alert.alert(t("settings.logout", "Logout"), t("profile.logoutConfirmMessage", "Are you sure you want to logout?"), [
      { text: t("common.cancel", "Cancel"), style: "cancel" },
      {
        text: t("settings.logout", "Logout"),
        style: "destructive",
        onPress: confirmLogout,
      },
    ]);
  };

  const runDeleteAccount = async (typedEmail) => {
    if (typedEmail?.trim() !== currentUser?.email) {
      showToast(t("profile.emailMismatch", "Email does not match"), "error");
      return;
    }

    setIsDeletingAccount(true);
    try {
      await deleteAccount();
      setDeleteModalVisible(false);
      setDeleteEmailInput("");
      showToast(t("profile.accountDeleted", "Account deleted successfully"), "success");
    } catch (error) {
      console.error(error);
      if (error.code === "auth/requires-recent-login") {
        showToast(t("profile.requiresRecentLogin", "Please log in again to perform this action"), "error");
      } else {
        showToast(t("profile.deleteAccountError", "Failed to delete account"), "error");
      }
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const handleDeleteAccount = () => {
    setDeleteModalVisible(true);
  };

  const confirmDeleteAccount = () => {
    runDeleteAccount(deleteEmailInput);
  };

  const handleResendVerification = async () => {
    if (!currentUser || currentUser.emailVerified) return;
    setIsResendingVerification(true);
    try {
      await sendEmailVerification(currentUser, {
        url: "https://suhoor-group.web.app/login",
        handleCodeInApp: true,
      });
      showToast(t("profile.verificationEmailSent", "Verification email sent! Check your inbox."), "success");
    } catch (err) {
      console.error("Error sending verification email:", err);
      showToast(t("profile.verificationSendError", "Unable to send email right now. Please try again."), "error");
    } finally {
      setIsResendingVerification(false);
    }
  };

  const isVerified = userProfile?.isVerified || currentUser?.emailVerified;
  const initial = (displayName || currentUser?.email || "U")
    .charAt(0)
    .toUpperCase();
  const avatarUrl = userProfile?.avatar_url || userProfile?.photoURL || currentUser?.photoURL;
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);

  // Determine if we should show skeleton or dash for data-dependent UI
  const showSkeleton = profileLoading;
  const showDash = !isConnected && !profileLoading;

  const pickImage = async () => {
    if (Platform.OS === "web") {
      return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/*";
        input.onchange = (e) => {
          const file = e.target.files?.[0];
          if (file) resolve(file);
          else resolve(null);
        };
        input.click();
      });
    } else {
      try {
        const { pick: pickDocument, types: documentTypes } = require("@react-native-documents/picker");
        const [res] = await pickDocument({ type: [documentTypes.images] });
        return {
          uri: res.fileCopyUri || res.uri,
          type: res.type || "image/jpeg",
          name: res.name || "avatar.jpg",
        };
      } catch (err) {
        if (err?.code !== "DOCUMENT_PICKER_CANCELED") {
          console.error("Image pick error:", err);
        }
        return null;
      }
    }
  };

  const handleUploadAvatar = async () => {
    if (!currentUser) return;
    try {
      const file = await pickImage();
      if (!file) return;

      setIsUploadingAvatar(true);
      const { url, publicId } = await uploadProfilePicture(file, currentUser.uid);

      await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
        avatar_url: url,
        photoURL: url,
        avatar_public_id: publicId,
      });

      if (currentUser) {
        await updateProfile(currentUser, { photoURL: url }).catch(() => {});
      }

      setToastMessage(t("profile.photoUpdated", "Profile picture updated successfully!"));
      setToastType("success");
      setToastVisible(true);
    } catch (error) {
      console.error("Avatar upload failed:", error);
      setToastMessage(error.message || t("profile.uploadFailed", "Failed to upload profile picture"));
      setToastType("error");
      setToastVisible(true);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!currentUser) return;
    try {
      setIsUploadingAvatar(true);
      const publicId = userProfile?.avatar_public_id;
      if (publicId) {
        await deleteProfilePicture(publicId).catch(() => {});
      }

      await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
        avatar_url: null,
        photoURL: null,
        avatar_public_id: null,
      });

      if (currentUser) {
        await updateProfile(currentUser, { photoURL: null }).catch(() => {});
      }

      setToastMessage(t("profile.photoRemoved", "Profile picture removed"));
      setToastType("info");
      setToastVisible(true);
    } catch (error) {
      console.error("Avatar delete failed:", error);
      setToastMessage(t("profile.removeFailed", "Failed to remove profile picture"));
      setToastType("error");
      setToastVisible(true);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  // Check if PIN has actually changed
  const hasPinChanged = alarmPin.join("") !== originalPin.join("");
  const hasDisplayNameChanged = displayName.trim() !== originalDisplayName.trim();

  const createdDate = currentUser?.metadata?.creationTime
    ? new Date(currentUser.metadata.creationTime).toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
      })
    : userProfile?.created_at
    ? new Date(userProfile.created_at).toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
      })
    : "Recent Member";

  // Themed styles
  const themedStyles = {
    screen: {
      backgroundColor: colors.background,
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
    },
    cardTitle: {
      color: colors.text,
    },
    label: {
      color: colors.text,
    },
    inputContainer: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
    },
    disabledInput: {
      backgroundColor: colors.surfaceVariant,
      borderColor: colors.border,
    },
    input: {
      color: colors.text,
      textAlign: isRTL ? "right" : "left",
    },
    sectionInfo: {
      color: colors.textSecondary,
    },
    settingLabel: {
      color: colors.text,
    },
    settingSub: {
      color: colors.textSecondary,
    },
    supportLabel: {
      color: colors.text,
    },
    supportValue: {
      color: colors.textSecondary,
    },
    versionText: {
      color: colors.textSecondary,
    },
    searchInput: {
      backgroundColor: colors.surface,
      color: colors.text,
    },
    locationResultText: {
      color: colors.text,
    },
    noResultsText: {
      color: colors.textSecondary,
    },
    settingButton: {
      backgroundColor: colors.surfaceVariant,
  },
  };

  return (
    <View style={[styles.screen, themedStyles.screen]}>
      <Toast
        message={toastMessage}
        type={toastType}
        visible={toastVisible}
        onDismiss={() => setToastVisible(false)}
      />

      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        {/* Profile Avatar Header Banner */}
        <View style={styles.headerBanner}>
          <View style={[styles.avatarCircle, { overflow: 'hidden' }]}>
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatarBannerImage} />
            ) : (
              <Ionicons name="person" size={32} color="#FFFFFF" />
            )}
          </View>
          <View style={styles.headerInfo}>
            <View style={styles.nameRow}>
              <Text style={styles.headerName}>
                {displayName || t("profile.member", "-")}
              </Text>
              {showSkeleton ? (
                <View style={{ width: 60, height: 20, backgroundColor: colors.surfaceVariant, borderRadius: 10 }} />
              ) : showDash ? (
                <View style={styles.verifiedBadge}>
                  <Text style={[styles.verifiedText, { color: colors.textSecondary }]}>-</Text>
                </View>
              ) : isVerified ? (
                <View style={styles.verifiedBadge}>
                  <Ionicons name="checkmark-circle" size={12} color="#10B981" />
                  <Text style={styles.verifiedText}>
                    {t("profile.verified", "Verified")}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.headerEmail}>{currentUser?.email}</Text>
            <View style={styles.memberSinceBadge}>
              <Ionicons
                name="calendar-outline"
                size={13}
                color={Colors.secondary}
              />
              <Text style={styles.memberSinceText}>
                {t(
                  "profile.memberSince",
                  { date: createdDate },
                  `Member since ${createdDate}`
                )}
              </Text>
            </View>
          </View>
        </View>

        {/* Segmented Tab Navigation */}
        <View
          style={[
            styles.segmentContainer,
            {
              backgroundColor: isDark
                ? "rgba(255, 255, 255, 0.08)"
                : "rgba(61, 31, 148, 0.08)",
            },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.segmentBtn,
              activeTab === "profile"
                ? [styles.segmentBtnActive, { backgroundColor: colors.primary }]
                : styles.segmentBtnInactive,
            ]}
            onPress={() => changeTab("profile")}
            activeOpacity={0.8}
          >
            <Ionicons
              name="person-outline"
              size={15}
              color={
                activeTab === "profile"
                  ? colors.white
                  : isDark
                  ? colors.text
                  : colors.text
              }
            />
            <Text
              style={[
                styles.segmentText,
                {
                  color:
                    activeTab === "profile"
                      ? colors.white
                      : isDark
                      ? colors.text
                      : colors.text,
                },
              ]}
            >
              {t("settings.profile", "Profile")}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.segmentBtn,
              activeTab === "security"
                ? [styles.segmentBtnActive, { backgroundColor: colors.primary }]
                : styles.segmentBtnInactive,
            ]}
            onPress={() => changeTab("security")}
            activeOpacity={0.8}
          >
            <Ionicons
              name="shield-checkmark-outline"
              size={15}
              color={
                activeTab === "security"
                  ? colors.white
                  : isDark
                  ? colors.text
                  : colors.text
              }
            />
            <Text
              style={[
                styles.segmentText,
                {
                  color:
                    activeTab === "security"
                      ? colors.white
                      : isDark
                      ? colors.text
                      : colors.text,
                },
              ]}
            >
              {t("settings.security", "Security")}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.segmentBtn,
              activeTab === "preferences"
                ? [styles.segmentBtnActive, { backgroundColor: colors.primary }]
                : styles.segmentBtnInactive,
            ]}
            onPress={() => changeTab("preferences")}
            activeOpacity={0.8}
          >
            <Ionicons
              name="options-outline"
              size={15}
              color={
                activeTab === "preferences"
                  ? colors.white
                  : isDark
                  ? colors.text
                  : colors.text
              }
            />
            <Text
              style={[
                styles.segmentText,
                {
                  color:
                    activeTab === "preferences"
                      ? colors.white
                      : isDark
                      ? colors.text
                      : colors.text,
                },
              ]}
            >
              {t("settings.preferences", "Preferences")}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.segmentBtn,
              activeTab === "about"
                ? [styles.segmentBtnActive, { backgroundColor: colors.primary }]
                : styles.segmentBtnInactive,
            ]}
            onPress={() => changeTab("about")}
            activeOpacity={0.8}
          >
            <Ionicons
              name="information-circle-outline"
              size={15}
              color={
                activeTab === "about"
                  ? colors.white
                  : isDark
                  ? colors.text
                  : colors.text
              }
            />
            <Text
              style={[
                styles.segmentText,
                {
                  color:
                    activeTab === "about"
                      ? colors.white
                      : isDark
                      ? colors.text
                      : colors.text,
                },
              ]}
            >
              {t("settings.help", "Help")}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Tab 1: Profile */}
        {activeTab === "profile" && (
          <View>
            {/* Profile Picture Card */}
            <View style={[styles.card, themedStyles.card]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("profile.profilePicture", "Profile Picture")}
                </Text>
              </View>

              <View style={styles.avatarUploadRow}>
                <View
                  style={[
                    styles.avatarUploadCircle,
                    {
                      backgroundColor: isDark
                        ? colors.surfaceVariant
                        : "rgba(61, 31, 148, 0.08)",
                    },
                  ]}
                >
                  {avatarUrl ? (
                    <Image
                      source={{ uri: avatarUrl }}
                      style={styles.avatarUploadImage}
                    />
                  ) : (
                    <Ionicons name="person" size={32} color={colors.primary} />
                  )}
                  {isUploadingAvatar && (
                    <View style={styles.avatarLoadingOverlay}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    </View>
                  )}
                </View>

                <View style={styles.avatarUploadActions}>
                  <TouchableOpacity
                    style={[
                      styles.avatarChangeBtn,
                      { backgroundColor: colors.primary },
                    ]}
                    onPress={handleUploadAvatar}
                    disabled={isUploadingAvatar}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name="camera-outline"
                      size={16}
                      color={colors.onPrimaryFill || "#FFFFFF"}
                    />
                    <Text
                      style={[
                        styles.avatarChangeBtnText,
                        { color: colors.onPrimaryFill || "#FFFFFF" },
                      ]}
                    >
                      {avatarUrl
                        ? t("profile.changePhoto", "Change Photo")
                        : t("profile.uploadPhoto", "Upload Photo")}
                    </Text>
                  </TouchableOpacity>

                  {avatarUrl ? (
                    <TouchableOpacity
                      style={[
                        styles.avatarRemoveBtn,
                        { borderColor: colors.border },
                      ]}
                      onPress={handleRemoveAvatar}
                      disabled={isUploadingAvatar}
                      activeOpacity={0.8}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={15}
                        color={colors.error || "#EF4444"}
                      />
                      <Text
                        style={[
                          styles.avatarRemoveBtnText,
                          { color: colors.error || "#EF4444" },
                        ]}
                      >
                        {t("common.remove", "Remove")}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            </View>

            <View style={[styles.card, themedStyles.card]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("profile.accountInformation", "Account Information")}
                </Text>
              </View>

              <View style={styles.inputGroup}>
                <Text style={[styles.label, themedStyles.label]}>
                  {t("settings.emailAddress", "Email Address")}
                </Text>
                <View
                  style={[
                    styles.inputContainer,
                    styles.disabledInput,
                    themedStyles.disabledInput,
                  ]}
                >
                  <Ionicons
                    name="mail-outline"
                    size={20}
                    color={colors.textSecondary}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={[styles.input, themedStyles.input]}
                    value={currentUser?.email || ""}
                    editable={false}
                  />
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={[styles.label, themedStyles.label]}>
                  {t("auth.displayName", "Display Name")}
                </Text>
                <View
                  style={[styles.inputContainer, themedStyles.inputContainer]}
                >
                  <Ionicons
                    name="person-outline"
                    size={20}
                    color={colors.textSecondary}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={[styles.input, themedStyles.input]}
                    value={displayName}
                    onChangeText={setDisplayName}
                    placeholder={t("profile.enterDisplayName", "Enter display name")}
                    placeholderTextColor={colors.textSecondary}
                    maxLength={15}
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  { 
                    backgroundColor: hasDisplayNameChanged ? Colors.primary : Colors.gray,
                    opacity: hasDisplayNameChanged ? 1 : 0.5
                  },
                ]}
                onPress={handleUpdateProfile}
                disabled={isSavingProfile || !hasDisplayNameChanged}
              >
                {isSavingProfile ? (
                  <ActivityIndicator color={Colors.white} size="small" />
                ) : (
                  <>
                    <Ionicons
                      name="save-outline"
                      size={18}
                      color={Colors.white}
                    />
                    <Text style={styles.primaryButtonText}>
                      {t("profile.updateProfile", "Update Profile")}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[
                styles.logoutBannerBtn,
                {
                  borderColor: isDark ? "rgba(239, 68, 68, 0.4)" : "#FCA5A5",
                  backgroundColor: isDark
                    ? "rgba(239, 68, 68, 0.12)"
                    : "rgba(239, 68, 68, 0.05)",
                },
              ]}
              onPress={handleLogout}
            >
              <Ionicons
                name="log-out-outline"
                size={18}
                color={isDark ? "#F87171" : "#DC2626"}
              />
              <Text
                style={[
                  styles.logoutBannerText,
                  { color: isDark ? "#F87171" : "#DC2626" },
                ]}
              >
                {t("settings.logout", "Logout")}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Tab 2: Security */}
        {activeTab === "security" && (
          <View>
            <View style={[styles.card, themedStyles.card]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("settings.security", "Security")}
                </Text>
              </View>

              {/* Alarm PIN Section */}
              <View style={{ marginBottom: 32 }}>
                <Text
                  style={[
                    styles.label,
                    themedStyles.label,
                    { marginBottom: 8 },
                  ]}
                >
                  {t("profile.alarmPin", "Alarm PIN")}
                </Text>
                <Text
                  style={[
                    styles.dangerSubtext,
                    { color: colors.textSecondary, marginBottom: 16 },
                  ]}
                >
                  {t(
                    "profile.alarmPinDescription",
                    { pin: alarmPin.join("") },
                    `Set a 4-digit PIN to dismiss your Suhoor alarm. This ensures you're truly awake when stopping the alarm. Your current pin is: ${alarmPin.join(
                      ""
                    )}`
                  )}
                </Text>

                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "center",
                    columnGap: 12,
                    marginBottom: 16,
                  }}
                >
                  {alarmPin.map((digit, i) => (
                    <TextInput
                      key={i}
                      ref={pinRefs[i]}
                      value={digit}
                      onChangeText={(val) => handlePinDigitChange(i, val)}
                      onKeyPress={(e) => handlePinKeyPress(i, e)}
                      keyboardType="number-pad"
                      maxLength={1}
                      secureTextEntry
                      style={{
                        width: 56,
                        height: 64,
                        textAlign: "center",
                        fontSize: 28,
                        fontWeight: "900",
                        borderWidth: 2,
                        borderColor: digit
                          ? isDark
                            ? colors.secondary
                            : Colors.primary
                          : colors.border,
                        borderRadius: 12,
                        backgroundColor: digit
                          ? isDark
                            ? "rgba(249, 168, 38, 0.12)"
                            : "rgba(21,12,51,0.04)"
                          : colors.surfaceVariant,
                        color: isDark ? colors.secondary : Colors.primary,
                      }}
                    />
                  ))}
                </View>

                {pinError ? (
                  <Text
                    style={[
                      styles.dangerSubtext,
                      {
                        color: Colors.red,
                        marginBottom: 12,
                        textAlign: "center",
                      },
                    ]}
                  >
                    {pinError}
                  </Text>
                ) : null}

                <TouchableOpacity
                  style={[
                    styles.primaryButton,
                    { 
                      backgroundColor: hasPinChanged ? Colors.primary : Colors.gray,
                      opacity: hasPinChanged ? 1 : 0.5
                    },
                  ]}
                  onPress={handleSavePin}
                  disabled={isSavingPin || !hasPinChanged}
                >
                  {isSavingPin ? (
                    <ActivityIndicator color={Colors.white} size="small" />
                  ) : (
                    <>
                      <Ionicons
                        name="lock-closed-outline"
                        size={18}
                        color={Colors.white}
                      />
                      <Text style={styles.primaryButtonText}>
                        {t("profile.saveAlarmPin", "Save Alarm PIN")}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>

              <View style={styles.sectionDivider} />

              <View style={styles.inputGroup}>
                <Text style={[styles.label, themedStyles.label]}>
                  {t("profile.currentPassword", "Current Password")}
                </Text>
                <View
                  style={[styles.inputContainer, themedStyles.inputContainer]}
                >
                  <Ionicons
                    name="lock-closed-outline"
                    size={20}
                    color={colors.textSecondary}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={[styles.input, themedStyles.input]}
                    secureTextEntry={!showCurrentPassword}
                    value={currentPassword}
                    onChangeText={setCurrentPassword}
                    placeholder={t("profile.enterCurrentPassword", "Enter current password")}
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    onPress={() => setShowCurrentPassword(!showCurrentPassword)}
                  >
                    <Ionicons
                      name={
                        showCurrentPassword ? "eye-off-outline" : "eye-outline"
                      }
                      size={20}
                      color={colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={[styles.label, themedStyles.label]}>
                  {t("profile.newPassword", "New Password")}
                </Text>
                <View
                  style={[styles.inputContainer, themedStyles.inputContainer]}
                >
                  <Ionicons
                    name="lock-closed-outline"
                    size={20}
                    color={colors.textSecondary}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={[styles.input, themedStyles.input]}
                    secureTextEntry={!showNewPassword}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    placeholder={t("profile.enterNewPassword", "Enter new password")}
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    onPress={() => setShowNewPassword(!showNewPassword)}
                  >
                    <Ionicons
                      name={showNewPassword ? "eye-off-outline" : "eye-outline"}
                      size={20}
                      color={colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={[styles.label, themedStyles.label]}>
                  {t("profile.confirmNewPassword", "Confirm New Password")}
                </Text>
                <View
                  style={[styles.inputContainer, themedStyles.inputContainer]}
                >
                  <Ionicons
                    name="lock-closed-outline"
                    size={20}
                    color={colors.textSecondary}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={[styles.input, themedStyles.input]}
                    secureTextEntry={!showConfirmPassword}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    placeholder={t("profile.confirmNewPasswordPlaceholder", "Confirm new password")}
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                  >
                    <Ionicons
                      name={
                        showConfirmPassword ? "eye-off-outline" : "eye-outline"
                      }
                      size={20}
                      color={colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  { backgroundColor: Colors.primary },
                ]}
                onPress={handlePasswordChange}
                disabled={isChangingPassword}
              >
                {isChangingPassword ? (
                  <ActivityIndicator color={Colors.white} size="small" />
                ) : (
                  <>
                    <Ionicons
                      name="shield-checkmark-outline"
                      size={18}
                      color={Colors.white}
                    />
                    <Text style={styles.primaryButtonText}>
                      {t("settings.changePassword", "Change Password")}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {/* Danger Zone */}
            <View style={[styles.card, styles.dangerCard]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, { color: Colors.red }]}>
                  {t("settings.deleteAccount", "Delete Account")}
                </Text>
              </View>
              <Text style={styles.dangerSubtext}>
                {t("profile.deleteAccountWarning", "This action cannot be undone. All your data will be permanently deleted.")}
              </Text>

              <TouchableOpacity
                style={styles.dangerButton}
                onPress={handleDeleteAccount}
              >
                <Ionicons name="trash-outline" size={18} color={Colors.white} />
                <Text style={styles.dangerButtonText}>
                  {t("settings.deleteAccount", "Delete Account")}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Tab 3: Preferences */}
        {activeTab === "preferences" && (
          <View>
            <View style={[styles.card, themedStyles.card]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("settings.appearance", "Appearance")}
                </Text>
              </View>

              <View style={styles.settingRow}>
                <View style={styles.settingInfo}>
                  <Text
                    style={[styles.settingLabel, themedStyles.settingLabel]}
                  >
                    {t("profile.themeMode", "Theme Mode")}
                  </Text>
                  <Text style={[styles.settingSub, themedStyles.settingSub]}>
                    {t(
                      "profile.themeModeSub",
                      "Choose light, dark, or system default"
                    )}
                  </Text>
                </View>
                <View style={styles.themeSelector}>
                  {["system", "light", "dark"].map((mode) => (
                    <TouchableOpacity
                      key={mode}
                      style={[
                        styles.themeOptionBtn,
                        themedStyles.settingButton,
                        themeMode === mode && {
                          backgroundColor: Colors.primary,
                        },
                      ]}
                      onPress={() => setThemeMode(mode)}
                    >
                      <Text
                        style={[
                          styles.themeOptionText,
                          {
                            color:
                              themeMode === mode ? Colors.white : colors.text,
                          },
                        ]}
                      >
                        {t(
                          `theme.${mode}`,
                          mode.charAt(0).toUpperCase() + mode.slice(1)
                        )}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.sectionDivider} />

              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("settings.language", "Language")}
                </Text>
              </View>
              <LanguageSelector />

              <View style={styles.sectionDivider} />

              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("profile.locationPreferences", "Location Preferences")}
                </Text>
              </View>

              <View style={styles.settingRow}>
                <View style={styles.settingInfo}>
                  <Text
                    style={[styles.settingLabel, themedStyles.settingLabel]}
                  >
                    {t("profile.defaultLocation", "Default Location")}
                  </Text>
                  <Text style={[styles.settingSub, themedStyles.settingSub]}>
                    {selectedLocation
                      ? selectedLocation.name
                      : t(
                          "profile.locationNotSet",
                          "Not set (using device GPS)"
                        )}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {selectedLocation && (
                    <TouchableOpacity
                      style={[
                        styles.actionBtn,
                        { backgroundColor: colors.surfaceVariant },
                      ]}
                      onPress={handleClearLocation}
                      disabled={isUpdatingSettings}
                    >
                      <Ionicons
                        name="close-outline"
                        size={18}
                        color={colors.text}
                      />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[
                      styles.actionBtn,
                      { backgroundColor: Colors.primary },
                    ]}
                    onPress={() => setShowLocationModal(true)}
                    disabled={isUpdatingSettings}
                  >
                    <Ionicons
                      name="location-outline"
                      size={18}
                      color={Colors.white}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.sectionDivider} />

              <View style={styles.cardHeader}>
                <View>
                  <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                    {t("settings.fastingDefaults", "Fasting Defaults")}
                  </Text>
                  <Text style={[styles.settingSub, themedStyles.settingSub, { marginTop: 2 }]}>
                    {t("settings.fastingDefaultsHint", "Choose if the daily prompt answers Yes by default on these days")}
                  </Text>
                </View>
              </View>

              <View style={{ rowGap: 4, marginTop: 4 }}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={[styles.settingLabel, themedStyles.settingLabel]}>
                      {t("settings.sunnahDays", "Sunnah Days")}
                    </Text>
                    <Text style={[styles.settingSub, themedStyles.settingSub]}>
                      {t("settings.sunnahDaysDesc", "Monday & Thursday")}
                    </Text>
                  </View>
                  <Switch
                    value={userProfile?.fastingDefaults?.sunnah ?? false}
                    onValueChange={async (val) => {
                      if (!currentUser?.uid) return;
                      try {
                        await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
                          "fastingDefaults.sunnah": val,
                        });
                        showToast(t("settings.fastingDefaultsUpdated", "Fasting defaults updated"), "success");
                      } catch (err) {
                        console.error("Failed to update fasting defaults:", err);
                        showToast(t("settings.fastingDefaultsError", "Failed to update fasting defaults"), "error");
                      }
                    }}
                    trackColor={{ false: "#767577", true: Colors.primary }}
                    thumbColor={(userProfile?.fastingDefaults?.sunnah ?? false) ? Colors.secondary : "#f4f3f4"}
                  />
                </View>

                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={[styles.settingLabel, themedStyles.settingLabel]}>
                      {t("settings.whiteDays", "White Days")}
                    </Text>
                    <Text style={[styles.settingSub, themedStyles.settingSub]}>
                      {t("settings.whiteDaysDesc", "13th, 14th, 15th of Hijri month")}
                    </Text>
                  </View>
                  <Switch
                    value={userProfile?.fastingDefaults?.whiteDays ?? false}
                    onValueChange={async (val) => {
                      if (!currentUser?.uid) return;
                      try {
                        await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
                          "fastingDefaults.whiteDays": val,
                        });
                        showToast(t("settings.fastingDefaultsUpdated", "Fasting defaults updated"), "success");
                      } catch (err) {
                        console.error("Failed to update fasting defaults:", err);
                        showToast(t("settings.fastingDefaultsError", "Failed to update fasting defaults"), "error");
                      }
                    }}
                    trackColor={{ false: "#767577", true: Colors.primary }}
                    thumbColor={(userProfile?.fastingDefaults?.whiteDays ?? false) ? Colors.secondary : "#f4f3f4"}
                  />
                </View>

                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={[styles.settingLabel, themedStyles.settingLabel]}>
                      {t("settings.ramadan", "Ramadan")}
                    </Text>
                    <Text style={[styles.settingSub, themedStyles.settingSub]}>
                      {t("settings.ramadanDesc", "Every day of Ramadan")}
                    </Text>
                  </View>
                  <Switch
                    value={userProfile?.fastingDefaults?.ramadan ?? true}
                    onValueChange={async (val) => {
                      if (!currentUser?.uid) return;
                      try {
                        await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
                          "fastingDefaults.ramadan": val,
                        });
                        showToast(t("settings.fastingDefaultsUpdated", "Fasting defaults updated"), "success");
                      } catch (err) {
                        console.error("Failed to update fasting defaults:", err);
                        showToast(t("settings.fastingDefaultsError", "Failed to update fasting defaults"), "error");
                      }
                    }}
                    trackColor={{ false: "#767577", true: Colors.primary }}
                    thumbColor={(userProfile?.fastingDefaults?.ramadan ?? true) ? Colors.secondary : "#f4f3f4"}
                  />
                </View>

                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={[styles.settingLabel, themedStyles.settingLabel]}>
                      {t("settings.dhulHijjah", "Dhul-Hijjah")}
                    </Text>
                    <Text style={[styles.settingSub, themedStyles.settingSub]}>
                      {t("settings.dhulHijjahDesc", "First 9 days of Dhul-Hijjah")}
                    </Text>
                  </View>
                  <Switch
                    value={userProfile?.fastingDefaults?.dhulHijjah ?? true}
                    onValueChange={async (val) => {
                      if (!currentUser?.uid) return;
                      try {
                        await updateDoc(doc(db, COLLECTIONS.profiles, currentUser.uid), {
                          "fastingDefaults.dhulHijjah": val,
                        });
                        showToast(t("settings.fastingDefaultsUpdated", "Fasting defaults updated"), "success");
                      } catch (err) {
                        console.error("Failed to update fasting defaults:", err);
                        showToast(t("settings.fastingDefaultsError", "Failed to update fasting defaults"), "error");
                      }
                    }}
                    trackColor={{ false: "#767577", true: Colors.primary }}
                    thumbColor={(userProfile?.fastingDefaults?.dhulHijjah ?? true) ? Colors.secondary : "#f4f3f4"}
                  />
                </View>
              </View>

              <View style={styles.sectionDivider} />

              <View style={styles.settingRow}>
                <View style={styles.settingInfo}>
                  <Text
                    style={[styles.settingLabel, themedStyles.settingLabel]}
                  >
                    {t("profile.audibleAlarms", "Audible Alarms")}
                  </Text>
                  <Text style={[styles.settingSub, themedStyles.settingSub]}>
                    {t("profile.audibleAlarmsSub", "Play sound when alarm triggers")}
                  </Text>
                </View>
                <Switch
                  value={userProfile?.preferences?.soundEnabled ?? true}
                  onValueChange={handleToggleSoundEnabled}
                  trackColor={{ false: "#767577", true: Colors.primary }}
                  thumbColor={
                    (userProfile?.preferences?.soundEnabled ?? true)
                      ? Colors.secondary
                      : "#f4f3f4"
                  }
                  disabled={isUpdatingSettings}
                />
              </View>

              <View style={styles.sectionDivider} />

              <View style={styles.cardHeader}>
                <View>
                  <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                    {t("profile.alarmSound", "Alarm Sound")}
                  </Text>
                  <Text style={[styles.settingSub, themedStyles.settingSub, { marginTop: 2 }]}>
                    {t("profile.alarmSoundSub", "Choose your alarm sound")}
                  </Text>
                </View>
              </View>

              <View style={{ rowGap: 8, marginTop: 4 }}>
                {ALARM_SOUND_OPTIONS.map((option) => {
                  const isSelected = selectedAlarmSound === option.id;
                  const isPlaying = playingPreview === option.id;

                  return (
                    <TouchableOpacity
                      key={option.id}
                      activeOpacity={0.8}
                      onPress={() => handleSelectAlarmSound(option.id)}
                      style={[
                        styles.settingRow,
                        {
                          paddingVertical: 12,
                          paddingHorizontal: 12,
                          borderRadius: 12,
                          borderWidth: 1.5,
                          borderColor: isSelected ? Colors.primary : colors.border || "#E5E7EB",
                          backgroundColor: isSelected
                            ? (isDark ? "rgba(99, 102, 241, 0.12)" : "rgba(21, 12, 51, 0.04)")
                            : "transparent",
                          marginBottom: 4,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 2 }}>
                          <Text
                            style={[
                              styles.settingLabel,
                              themedStyles.settingLabel,
                              { fontWeight: isSelected ? "700" : "600" },
                            ]}
                          >
                            {t(`profile.alarmSound.${option.id}.title`, option.title)}
                          </Text>
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 1.5,
                              borderRadius: 6,
                              backgroundColor: option.badge === t("profile.badgeStandard", "Standard") ? "rgba(0,0,0,0.06)" : "rgba(16, 185, 129, 0.12)",
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 10,
                                fontWeight: "700",
                                color: option.badge === t("profile.badgeStandard", "Standard") ? colors.textSecondary : "#059669",
                              }}
                            >
                              {t(`profile.badge${option.badge}`, option.badge)}
                            </Text>
                          </View>
                        </View>
                        <Text style={[styles.settingSub, themedStyles.settingSub, { fontSize: 11.5 }]}>
                          {t(`profile.alarmSound.${option.id}.description`, option.description)}
                        </Text>
                      </View>

                      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                        <TouchableOpacity
                          activeOpacity={0.7}
                          onPress={() => handleToggleAudioPreview(option.id)}
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 17,
                            backgroundColor: isPlaying ? Colors.primary : (colors.surfaceVariant || "#F3F4F6"),
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Ionicons
                            name={isPlaying ? "stop" : "play"}
                            size={16}
                            color={isPlaying ? Colors.white : colors.text}
                          />
                        </TouchableOpacity>

                        <Ionicons
                          name={isSelected ? "checkmark-circle" : "ellipse-outline"}
                          size={22}
                          color={isSelected ? Colors.primary : colors.textSecondary}
                        />
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* Tab 4: About & Support */}
        {activeTab === "about" && (
          <View>
            <View style={[styles.card, themedStyles.card]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("profile.aboutApp", "About App")}
                </Text>
              </View>

              <View style={styles.supportRow}>
                <Text style={[styles.supportLabel, themedStyles.supportLabel]}>
                  {t("profile.appName", "App Name")}
                </Text>
                <Text style={[styles.supportValue, themedStyles.supportValue]}>
                  {t("profile.appValue", "Suhoor: Alarm & Group Wake-Ups")}
                </Text>
              </View>

              <View style={styles.supportRow}>
                <Text style={[styles.supportLabel, themedStyles.supportLabel]}>
                  {t("profile.version", "Version")}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[styles.supportValue, themedStyles.supportValue]}>
                    {appVersion}
                  </Text>
                  {latestVersion && (
                    <View style={{ backgroundColor: colors.primary + '20', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                        {t("profile.versionAvailable", "{{version}} available", { version: latestVersion })}
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              <View style={styles.sectionDivider} />

              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, themedStyles.cardTitle]}>
                  {t("profile.supportResources", "Support & Resources")}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.supportLinkRow}
                onPress={() =>
                  Linking.openURL("https://suhoorapp.cv/privacy")
                }
              >
                <View style={styles.supportLinkInfo}>
                  <Ionicons
                    name="shield-outline"
                    size={20}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[styles.supportLabel, themedStyles.supportLabel]}
                  >
                    {t("profile.privacyPolicy", "Privacy Policy")}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward-outline"
                  size={18}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.supportLinkRow}
                onPress={() =>
                  Linking.openURL("https://suhoorapp.cv/terms")
                }
              >
                <View style={styles.supportLinkInfo}>
                  <Ionicons
                    name="document-text-outline"
                    size={20}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[styles.supportLabel, themedStyles.supportLabel]}
                  >
                    {t("profile.termsOfService", "Terms of Service")}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward-outline"
                  size={18}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.supportLinkRow}
                onPress={() =>
                  Linking.openURL("mailto:suhoorapp@gmail.com")
                }
              >
                <View style={styles.supportLinkInfo}>
                  <Ionicons
                    name="chatbubble-outline"
                    size={20}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[styles.supportLabel, themedStyles.supportLabel]}
                  >
                    {t("profile.contactSupport", "Contact Support")}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward-outline"
                  size={18}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>


            </View>
          </View>
        )}
      </ScrollView>

      {/* Delete Account Confirmation Modal */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setDeleteModalVisible(false)}
        >
          <View style={[styles.modalContent, themedStyles.card]}>
            <Text style={[styles.modalTitle, { color: Colors.red }]}>
              {t("settings.deleteAccount")}
            </Text>
            <Text style={[styles.modalSub, themedStyles.sectionInfo]}>
              {t("profile.deleteAccountWarning")}
            </Text>

            <Text style={[styles.label, themedStyles.label, { marginTop: 16 }]}>
              {t(
                "profile.typeEmailToConfirm",
                { email: currentUser?.email },
                `Type your email (${currentUser?.email}) to confirm:`
              )}
            </Text>
            <View
              style={[
                styles.inputContainer,
                themedStyles.inputContainer,
                { marginTop: 8 },
              ]}
            >
              <TextInput
                style={[styles.input, themedStyles.input]}
                value={deleteEmailInput}
                onChangeText={setDeleteEmailInput}
                placeholder={currentUser?.email}
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
              />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  { backgroundColor: colors.surfaceVariant },
                ]}
                onPress={() => setDeleteModalVisible(false)}
              >
                <Text style={{ color: colors.text }}>{t("common.cancel")}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: Colors.red }]}
                onPress={confirmDeleteAccount}
                disabled={isDeletingAccount}
              >
                {isDeletingAccount ? (
                  <ActivityIndicator color={Colors.white} size="small" />
                ) : (
                  <Text style={{ color: Colors.white, fontWeight: "bold" }}>
                    {t("settings.deleteAccount")}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Location Search Modal */}
      <Modal
        visible={showLocationModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowLocationModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalContent,
              themedStyles.card,
              { maxHeight: "80%" },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, themedStyles.cardTitle]}>
                {t("profile.selectDefaultLocation", "Select Default Location")}
              </Text>
              <TouchableOpacity onPress={() => setShowLocationModal(false)}>
                <Ionicons name="close-outline" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.primaryButton, { marginBottom: 12 }]}
              onPress={handleUseCurrentLocation}
              disabled={isDetectingCurrentLocation}
            >
              <Ionicons name="locate-outline" size={18} color={Colors.white} />
              <Text style={styles.primaryButtonText}>
                {isDetectingCurrentLocation
                  ? t("profile.detectingLocation", "Detecting location...")
                  : t("profile.useCurrentLocation", "Use current location")}
              </Text>
            </TouchableOpacity>

            <View
              style={[
                styles.inputContainer,
                themedStyles.inputContainer,
                { marginBottom: 16 },
              ]}
            >
              <Ionicons
                name="search-outline"
                size={20}
                color={colors.textSecondary}
                style={styles.inputIcon}
              />
              <TextInput
                style={[styles.input, themedStyles.input]}
                value={locationSearch}
                onChangeText={setLocationSearch}
                placeholder={t(
                  "profile.searchCityPlaceholder",
                  "Search city, region..."
                )}
                placeholderTextColor={colors.textSecondary}
              />
              {isSearchingLocation && (
                <ActivityIndicator size="small" color={Colors.primary} style={{ marginRight: 8 }} />
              )}
            </View>

            <ScrollView style={{ maxHeight: 300 }}>
              {isSearchingLocation && locationResults.length === 0 ? (
                <View style={{ padding: 20, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={Colors.primary} />
                  <Text style={{ marginTop: 8, color: colors.textSecondary, fontSize: 13 }}>
                    {t("profile.searching", "Searching...")}
                  </Text>
                </View>
              ) : locationResults.length > 0 ? (
                locationResults.map((item) => (
                  <TouchableOpacity
                    key={`${item.lat}-${item.lng}-${item.name}`}
                    style={styles.locationItem}
                    onPress={() => handleSelectLocation(item)}
                  >
                    <Ionicons
                      name="location-outline"
                      size={18}
                      color={Colors.primary}
                    />
                    <Text
                      style={[
                        styles.locationItemText,
                        themedStyles.locationResultText,
                      ]}
                    >
                      {item.name}
                    </Text>
                  </TouchableOpacity>
                ))
              ) : locationSearch.length >= 3 && !isSearchingLocation ? (
                <Text style={[styles.noResults, themedStyles.noResultsText]}>
                  {t("profile.noLocationsFound", "No locations found")}
                </Text>
              ) : (
                <Text style={[styles.noResults, themedStyles.noResultsText]}>
                  {t("profile.typeToSearch", "Type at least 3 characters to search")}
                </Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    padding: 16,
  },
  headerBanner: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 20,
    padding: 16,
    borderRadius: 16,
    backgroundColor: "rgba(61, 31, 148, 0.05)",
  },
  avatarCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: Colors.primary,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 16,
  },
  avatarInitial: {
    fontSize: 24,
    fontWeight: "bold",
    color: Colors.white,
  },
  avatarBannerImage: {
    width: 60,
    height: 60,
    borderRadius: 30,
  },
  avatarUploadRow: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 16,
    paddingVertical: 4,
  },
  avatarUploadCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    position: "relative",
    borderWidth: 2,
    borderColor: "rgba(61, 31, 148, 0.15)",
  },
  avatarUploadImage: {
    width: 68,
    height: 68,
    borderRadius: 34,
  },
  avatarUploadInitial: {
    fontSize: 26,
    fontWeight: "800",
  },
  avatarLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarUploadActions: {
    flex: 1,
    rowGap: 8,
  },
  avatarChangeBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    columnGap: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  avatarChangeBtnText: {
    fontSize: 13,
    fontWeight: "700",
  },
  avatarRemoveBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    columnGap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
  },
  avatarRemoveBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  headerInfo: {
    flex: 1,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  headerName: {
    fontSize: 18,
    fontWeight: "bold",
  },
  verifiedBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(16, 185, 129, 0.1)",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    gap: 4,
  },
  unverifiedBadge: {
    backgroundColor: "rgba(245, 158, 11, 0.1)",
  },
  verifiedText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#10B981",
  },
  unverifiedText: {
    color: "#F59E0B",
  },
  headerEmail: {
    fontSize: 13,
    color: Colors.gray,
    marginVertical: 2,
  },
  memberSinceBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  memberSinceText: {
    fontSize: 11,
    color: Colors.secondary,
  },
  segmentContainer: {
    flexDirection: "row",
    borderRadius: 12,
    padding: 4,
    marginBottom: 20,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    borderRadius: 8,
    gap: 6,
  },
  segmentBtnActive: {
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  segmentBtnInactive: {
    backgroundColor: "transparent",
  },
  segmentText: {
    fontSize: 12,
    fontWeight: "600",
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
  },
  cardHeader: {
    marginBottom: 16,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "bold",
  },
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 6,
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 48,
  },
  disabledInput: {
    opacity: 0.7,
  },
  inputIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    height: "100%",
    fontSize: 14,
  },
  primaryButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 48,
    borderRadius: 10,
    gap: 8,
    marginTop: 8,
  },
  primaryButtonText: {
    color: Colors.white,
    fontWeight: "bold",
    fontSize: 14,
  },
  logoutBannerBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.primary,
    gap: 8,
    marginTop: 8,
  },
  logoutBannerText: {
    color: Colors.primary,
    fontWeight: "bold",
    fontSize: 14,
  },
  dangerCard: {
    borderColor: "rgba(239, 68, 68, 0.3)",
    backgroundColor: "rgba(239, 68, 68, 0.02)",
  },
  dangerSubtext: {
    fontSize: 12,
    color: Colors.gray,
    marginBottom: 16,
    lineHeight: 18,
  },
  dangerButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.red,
    height: 44,
    borderRadius: 10,
    gap: 8,
  },
  dangerButtonText: {
    color: Colors.white,
    fontWeight: "bold",
    fontSize: 14,
  },
  sectionDivider: {
    height: 1,
    backgroundColor: "rgba(150, 150, 150, 0.15)",
    marginVertical: 16,
  },
  settingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  settingInfo: {
    flex: 1,
    paddingRight: 12,
  },
  settingLabel: {
    fontSize: 14,
    fontWeight: "600",
  },
  settingSub: {
    fontSize: 12,
    marginTop: 2,
  },
  themeSelector: {
    flexDirection: "row",
    gap: 6,
  },
  themeOptionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  themeOptionText: {
    fontSize: 12,
    fontWeight: "500",
  },
  actionBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  supportRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  supportLabel: {
    fontSize: 14,
  },
  supportValue: {
    fontSize: 14,
    fontWeight: "500",
  },
  supportLinkRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
  },
  supportLinkInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalContent: {
    width: "100%",
    borderRadius: 16,
    padding: 20,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "bold",
  },
  modalSub: {
    fontSize: 13,
    marginTop: 4,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    marginTop: 20,
  },
  modalBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  locationItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(150, 150, 150, 0.1)",
    gap: 8,
  },
  locationItemText: {
    fontSize: 13,
    flex: 1,
  },
  noResults: {
    textAlign: "center",
    paddingVertical: 16,
    fontSize: 13,
  },
});

export default ProfileScreen;


