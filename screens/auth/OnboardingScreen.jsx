import React, { useEffect, useRef, useState, useMemo } from "react";
import {
  Animated,
  AppState,
  Dimensions,
  Image,
  Linking,
  Modal,
  NativeModules,
  PermissionsAndroid,
  Platform,
  SafeAreaView,
  StyleSheet,
  Switch,
  Text as RNText,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Geolocation from "@react-native-community/geolocation";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "react-native-vector-icons/Ionicons";
import { useLanguage } from "../../context/LanguageContext";
import { Button, Text } from "../../components/ui";
import LogoLoader from "../../components/LogoLoader";
import { brand } from "../../theme";
import { db } from "../../config/firebase";
import { doc, updateDoc } from "firebase/firestore";
import { useAuth } from "../../context/AuthContext";

const S1 = (t) => t("onboarding.typewriter1");
const S2 = (t) => t("onboarding.typewriter2");
const S3 = (t) => t("onboarding.typewriter3");

/**
 * Step 1 Animated Hero:
 * Infinite typewriter animation of the core promise, with ambient color orbs,
 * color mixes, and generous vertical rhythm filling the screen height.
 */
const TypewriterHero = ({ t }) => {
  const [charIndex, setCharIndex] = useState(0);
  const [cursorVisible, setCursorVisible] = useState(true);
  const FULL_TYPEWRITER_TEXT = useMemo(() => S1(t) + S2(t) + S3(t), [t]);

  // Ambient floating background orbs
  const orbScale1 = useRef(new Animated.Value(1)).current;
  const orbScale2 = useRef(new Animated.Value(1)).current;
  const orbOpacity = useRef(new Animated.Value(0.6)).current;

  // Typewriter effect: types out once, then stops
  useEffect(() => {
    setCharIndex(0); // Reset when text changes (language change)
  }, [FULL_TYPEWRITER_TEXT]);

  useEffect(() => {
    if (charIndex < FULL_TYPEWRITER_TEXT.length) {
      const timer = setTimeout(() => {
        setCharIndex((prev) => prev + 1);
      }, 25);
      return () => clearTimeout(timer);
    }
  }, [charIndex, FULL_TYPEWRITER_TEXT]);

  // Blinking cursor
  useEffect(() => {
    const cursorInterval = setInterval(() => {
      setCursorVisible((prev) => !prev);
    }, 450);
    return () => clearInterval(cursorInterval);
  }, []);

  // Ambient background color animation
  useEffect(() => {
    const loop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(orbScale1, {
            toValue: 1.25,
            duration: 3200,
            useNativeDriver: Platform.OS !== "web",
          }),
          Animated.timing(orbScale1, {
            toValue: 0.9,
            duration: 3200,
            useNativeDriver: Platform.OS !== "web",
          }),
        ]),
        Animated.sequence([
          Animated.timing(orbScale2, {
            toValue: 0.85,
            duration: 2800,
            useNativeDriver: Platform.OS !== "web",
          }),
          Animated.timing(orbScale2, {
            toValue: 1.2,
            duration: 2800,
            useNativeDriver: Platform.OS !== "web",
          }),
        ]),
        Animated.sequence([
          Animated.timing(orbOpacity, {
            toValue: 0.85,
            duration: 3000,
            useNativeDriver: Platform.OS !== "web",
          }),
          Animated.timing(orbOpacity, {
            toValue: 0.45,
            duration: 3000,
            useNativeDriver: Platform.OS !== "web",
          }),
        ]),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);

  // Pulse for hero emblem
  const emblemPulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(emblemPulse, {
          toValue: 1.08,
          duration: 2000,
          useNativeDriver: Platform.OS !== "web",
        }),
        Animated.timing(emblemPulse, {
          toValue: 1,
          duration: 2000,
          useNativeDriver: Platform.OS !== "web",
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, []);

  // Slice text segments for multi-color typography
  let t1 = "";
  let t2 = "";
  let t3 = "";

  const s1 = S1(t);
  const s2 = S2(t);
  const s3 = S3(t);

  if (charIndex <= s1.length) {
    t1 = s1.slice(0, charIndex);
  } else if (charIndex <= s1.length + s2.length) {
    t1 = s1;
    t2 = s2.slice(0, charIndex - s1.length);
  } else {
    t1 = s1;
    t2 = s2;
    t3 = s3.slice(0, charIndex - s1.length - s2.length);
  }

  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 16,
        width: "100%",
      }}
    >
      {/* Ambient background glow orbs */}
      <View
        style={[
          StyleSheet.absoluteFillObject,
          {
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          },
        ]}
        pointerEvents="none"
      >
        {/* Warm amber orb */}
        <Animated.View
          style={{
            position: "absolute",
            width: 280,
            height: 280,
            borderRadius: 140,
            backgroundColor: "rgba(249, 168, 38, 0.12)",
            transform: [
              { scale: orbScale1 },
              { translateX: -50 },
              { translateY: -30 },
            ],
            opacity: orbOpacity,
          }}
        />
        {/* Soft mint/teal orb */}
        <Animated.View
          style={{
            position: "absolute",
            width: 250,
            height: 250,
            borderRadius: 125,
            backgroundColor: "rgba(0, 194, 168, 0.10)",
            transform: [
              { scale: orbScale2 },
              { translateX: 60 },
              { translateY: 40 },
            ],
            opacity: orbOpacity,
          }}
        />
        {/* Deep soft indigo orb */}
        <Animated.View
          style={{
            position: "absolute",
            width: 280,
            height: 300,
            borderRadius: 160,
            backgroundColor: "rgba(21, 12, 51, 0.04)",
            transform: [{ scale: orbScale1 }],
          }}
        />
      </View>

      {/* Typewriter Animated Text */}
      <View
        style={{
          minHeight: 160,
          justifyContent: "center",
          alignItems: "center",
          width: "100%",
          paddingHorizontal: 4,
        }}
      >
        <Text variant="hero" style={{ textAlign: "center" }}>
          <Text
            variant="inherit"
            style={{ color: brand.secondary, fontWeight: "700" }}
          >
            {t1}
          </Text>
          <Text
            variant="inherit"
            style={{ color: "#111827", fontWeight: "800" }}
          >
            {t2}
          </Text>
          <Text
            variant="inherit"
            style={{ color: brand.primary, fontWeight: "800" }}
          >
            {t3}
          </Text>
          <Text
            variant="inherit"
            style={{
              color: brand.secondary,
              opacity: cursorVisible ? 1 : 0,
            }}
          >
            |
          </Text>
        </Text>
      </View>
    </View>
  );
};

const NotificationPermissionStep = ({ onStatusChange }) => {
  const { t } = useLanguage();
  const [granted, setGranted] = useState(false);

  const checkStatus = async () => {
    try {
      if (Platform.OS === "android" && Platform.Version >= 33) {
        const res = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
        );
        setGranted(!!res);
        onStatusChange?.(!!res);
      } else if (Platform.OS === "android") {
        setGranted(true);
        onStatusChange?.(true);
      }
    } catch (e) {
      console.warn("Error checking notification permission", e);
    }
  };

  useEffect(() => {
    checkStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        checkStatus();
      }
    });
    return () => sub.remove();
  }, []);

  const handleAction = async () => {
    try {
      if (Platform.OS === "android" && Platform.Version >= 33) {
        const res = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
        );
        if (res === PermissionsAndroid.RESULTS.GRANTED) {
          setGranted(true);
          onStatusChange?.(true);
          return;
        }
      }
      await Linking.openSettings();
    } catch (e) {
      Linking.openSettings().catch(() => {});
    }
  };

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 12,
      }}
    >
      <View
        style={{
          width: 76,
          height: 76,
          borderRadius: 38,
          backgroundColor: "rgba(21, 12, 51, 0.07)",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 20,
        }}
      >
        <Ionicons
          name="notifications-outline"
          size={36}
          color={brand.primary}
        />
      </View>

      <Text variant="hero" style={{ textAlign: "center", marginBottom: 10 }}>
        <Text
          variant="inherit"
          style={{ color: brand.primary, fontWeight: "800" }}
        >
          {t("onboarding.stayNotified")}{" "}
        </Text>
        <Text
          variant="inherit"
          style={{ color: brand.secondary, fontWeight: "800" }}
        >
          {t("onboarding.notified")}
        </Text>
      </Text>

      <Text
        style={{
          textAlign: "center",
          maxWidth: 310,
          lineHeight: 20,
          fontSize: 13,
          color: "#6B7280",
          fontFamily: "Quicksand-Regular",
          marginBottom: 24,
        }}
      >
        {t("onboarding.notificationPermission")}
      </Text>

      {/* Status Pill */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 20,
          backgroundColor: granted ? "#ECFDF5" : "#FFFBEB",
          borderWidth: 1,
          borderColor: granted ? "#10B981" : "#FCD34D",
          marginBottom: 26,
        }}
      >
        <Ionicons
          name={granted ? "checkmark-circle" : "alert-circle-outline"}
          size={16}
          color={granted ? "#059669" : "#D97706"}
          style={{ marginRight: 6 }}
        />
        <Text
          style={{
            fontSize: 12,
            fontWeight: "700",
            color: granted ? "#065F46" : "#B45309",
            fontFamily: "SpaceGrotesk-Bold",
          }}
        >
          {granted ? t("onboarding.permissionGranted") : t("onboarding.permissionNotGranted")}
        </Text>
      </View>

      {/* Action Button */}
      {!granted && (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleAction}
          style={{
            width: "100%",
            backgroundColor: brand.primary,
            paddingVertical: 15,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "row",
            columnGap: 8,
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.08,
            shadowRadius: 4,
            elevation: 2,
          }}
        >
          <Ionicons
            name="notifications"
            size={18}
            color="#FFFFFF"
          />
          <Text
            style={{
              color: "#FFFFFF",
              fontSize: 14,
              fontWeight: "800",
              letterSpacing: 0.8,
              fontFamily: "SpaceGrotesk-Bold",
            }}
          >
            {t("onboarding.grantPermission")}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const LocationPermissionStep = ({ onStatusChange, currentUser }) => {
  const { t } = useLanguage();
  const [detected, setDetected] = useState(false);

  const saveLocationToProfile = async (position) => {
    if (!currentUser) {
      // Save to AsyncStorage temporarily for later use
      try {
        await AsyncStorage.setItem(
          "onboarding_location",
          JSON.stringify({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          })
        );
        console.log("Location saved to AsyncStorage temporarily");
      } catch (e) {
        console.error("Error saving location to AsyncStorage:", e);
      }
      return;
    }
    try {
      const profileRef = doc(db, "profiles", currentUser.uid);
      await updateDoc(profileRef, {
        "preferences.defaultLocation": {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        },
      });
      console.log("Location saved to profile successfully");
    } catch (e) {
      console.error("Error saving location to profile:", e);
    }
  };

  const checkStatus = async () => {
    try {
      if (Platform.OS === "android") {
        const fine = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
        );
        // Android 12+ lets the user pick "Approximate" — that still returns
        // coordinates good enough for prayer times, so it counts as granted.
        const coarse =
          fine ||
          (await PermissionsAndroid.check(
            PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION
          ));

        console.log("Location permission check - fine:", fine, "coarse:", coarse);

        if (!fine && !coarse) {
          setDetected(false);
          onStatusChange?.(false);
          return;
        }

        // Try to get actual location - but don't block if it fails
        console.log("Attempting to get location...");
        Geolocation.getCurrentPosition(
          (position) => {
            console.log("Location detected successfully:", position);
            setDetected(true);
            onStatusChange?.(true);
            // Save location immediately
            saveLocationToProfile(position);
          },
          (error) => {
            console.warn("Location detection failed, but permission granted:", error);
            // Even if GPS fails, if permission is granted, allow proceeding
            setDetected(false);
            onStatusChange?.(true);
          },
          { enableHighAccuracy: false, timeout: 30000, maximumAge: 300000 }
        );
      }
    } catch (e) {
      console.warn("Error checking location permission", e);
    }
  };

  useEffect(() => {
    checkStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        checkStatus();
      }
    });
    return () => sub.remove();
  }, [currentUser]);

  const handleAction = async () => {
    try {
      if (Platform.OS === "android") {
        // Android 12+ REQUIRES fine + coarse in the same runtime request.
        // Requesting only ACCESS_FINE_LOCATION is ignored by the system on some
        // releases, which made this button silently do nothing.
        const res = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
        ]);
        const fine =
          res[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] ===
          PermissionsAndroid.RESULTS.GRANTED;
        const coarse =
          fine ||
          res[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] ===
            PermissionsAndroid.RESULTS.GRANTED;

        console.log("Permission request result - fine:", fine, "coarse:", coarse);

        if (fine || coarse) {
          Geolocation.getCurrentPosition(
            (position) => {
              console.log("Location detected successfully:", position);
              setDetected(true);
              onStatusChange?.(true);
              // Save to profile if user is signed in
              if (currentUser) {
                saveLocationToProfile(position);
              }
            },
            (error) => {
              console.warn("Location detection failed, but permission granted:", error);
              setDetected(false);
              onStatusChange?.(true); // Allow proceeding with permission granted
            },
            { enableHighAccuracy: false, timeout: 30000, maximumAge: 300000 }
          );
          return;
        }
      }
      await Linking.openSettings();
    } catch (e) {
      Linking.openSettings().catch(() => {});
    }
  };

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 12,
      }}
    >
      <View
        style={{
          width: 76,
          height: 76,
          borderRadius: 38,
          backgroundColor: "rgba(21, 12, 51, 0.07)",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 20,
        }}
      >
        <Ionicons name="location-outline" size={36} color={brand.primary} />
      </View>

      <Text variant="hero" style={{ textAlign: "center", marginBottom: 10 }}>
        <Text
          variant="inherit"
          style={{ color: brand.secondary, fontWeight: "800" }}
        >
          {t("onboarding.location")}
        </Text>
      </Text>

      {/* Why we need your location card */}
      <View
        style={{
          backgroundColor: "rgba(21, 12, 51, 0.04)",
          borderRadius: 12,
          padding: 16,
          marginBottom: 24,
          borderWidth: 1,
          borderColor: "rgba(21, 12, 51, 0.1)",
        }}
      >
        <Text
          style={{
            fontSize: 13,
            fontWeight: "700",
            color: brand.primary,
            marginBottom: 8,
            textAlign: "center",
          }}
        >
          {t("onboarding.whyLocationTitle")}
        </Text>
        <Text
          style={{
            fontSize: 12,
            color: "#6B7280",
            lineHeight: 18,
            textAlign: "center",
          }}
        >
          {t("onboarding.whyLocationText")}
        </Text>
      </View>

      {/* Status Pill */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 20,
          backgroundColor: detected ? "#ECFDF5" : "#FFFBEB",
          borderWidth: 1,
          borderColor: detected ? "#10B981" : "#FCD34D",
          marginBottom: 26,
        }}
      >
        <Ionicons
          name={detected ? "checkmark-circle" : "alert-circle-outline"}
          size={16}
          color={detected ? "#059669" : "#D97706"}
          style={{ marginRight: 6 }}
        />
        <Text
          style={{
            fontSize: 12,
            fontWeight: "700",
            color: detected ? "#065F46" : "#B45309",
            fontFamily: "SpaceGrotesk-Bold",
          }}
        >
          {detected ? t("onboarding.locationDetected") : t("onboarding.locationNotDetected")}
        </Text>
      </View>

      {/* Action Button */}
      {!detected && (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleAction}
          style={{
            width: "100%",
            backgroundColor: brand.primary,
            paddingVertical: 15,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "row",
            columnGap: 8,
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.08,
            shadowRadius: 4,
            elevation: 2,
          }}
        >
          <Ionicons
            name="navigate-outline"
            size={18}
            color="#FFFFFF"
          />
          <Text
            style={{
              color: "#FFFFFF",
              fontSize: 14,
              fontWeight: "800",
              letterSpacing: 0.8,
              fontFamily: "SpaceGrotesk-Bold",
            }}
          >
            {t("onboarding.grantLocationPermission")}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const BatteryOptimizationStep = ({ onStatusChange }) => {
  const { t } = useLanguage();
  const [disabled, setDisabled] = useState(false);

  const checkStatus = async () => {
    if (Platform.OS !== "android") {
      setDisabled(true);
      onStatusChange?.(true);
      return;
    }

    try {
      if (NativeModules && NativeModules.AlarmBridge) {
        const value = await NativeModules.AlarmBridge.isBatteryOptimizationDisabled();
        const isDisabled = value === true;
        setDisabled(isDisabled);
        onStatusChange?.(true);
      } else {
        setDisabled(false);
        onStatusChange?.(true);
      }
    } catch (error) {
      setDisabled(false);
      onStatusChange?.(true);
    }
  };

  useEffect(() => {
    checkStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") checkStatus();
    });
    return () => sub.remove();
  }, []);

  const handleAction = async () => {
    try {
      if (Platform.OS === "android") {
        try {
          if (NativeModules && NativeModules.AlarmBridge) {
            await NativeModules.AlarmBridge.openBatteryOptimizationSettings();
          } else {
            await Linking.sendIntent(
              "android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS"
            );
          }
        } catch (_) {
          await Linking.sendIntent(
            "android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS"
          );
        }
      } else {
        await Linking.openSettings();
      }
    } catch (e) {
      Linking.openSettings().catch(() => {});
    }
  };

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 12,
      }}
    >
      <View
        style={{
          width: 76,
          height: 76,
          borderRadius: 38,
          backgroundColor: "rgba(21, 12, 51, 0.07)",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 20,
        }}
      >
        <Ionicons
          name="battery-charging-outline"
          size={36}
          color={brand.primary}
        />
      </View>

      <Text variant="hero" style={{ textAlign: "center", marginBottom: 10 }}>
        <Text
          variant="inherit"
          style={{ color: brand.primary, fontWeight: "800" }}
        >
          {t("onboarding.reliable")}{" "}
        </Text>
        <Text
          variant="inherit"
          style={{ color: brand.secondary, fontWeight: "800" }}
        >
          {t("onboarding.alarms")}
        </Text>
      </Text>

      <Text
        variant="body"
        tone="secondary"
        style={{
          textAlign: "center",
          maxWidth: 320,
          lineHeight: 21,
          fontSize: 13,
          marginBottom: 24,
        }}
      >
        {t("onboarding.batteryOptimization")}
      </Text>

      {/* Status Pill */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 20,
          backgroundColor: disabled ? "#ECFDF5" : "#FFFBEB",
          borderWidth: 1,
          borderColor: disabled ? "#10B981" : "#FCD34D",
          marginBottom: 26,
        }}
      >
        <Ionicons
          name={disabled ? "checkmark-circle" : "alert-circle-outline"}
          size={16}
          color={disabled ? "#059669" : "#D97706"}
          style={{ marginRight: 6 }}
        />
        <Text
          style={{
            fontSize: 12,
            fontWeight: "700",
            color: disabled ? "#065F46" : "#B45309",
            fontFamily: "SpaceGrotesk-Bold",
          }}
        >
          {disabled
            ? t("onboarding.batteryDisabled")
            : t("onboarding.batteryEnabled")}
        </Text>
      </View>

      {/* Action Button */}
      {!disabled && (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleAction}
          style={{
            width: "100%",
            backgroundColor: brand.primary,
            paddingVertical: 15,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "row",
            columnGap: 8,
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.08,
            shadowRadius: 4,
            elevation: 2,
          }}
        >
          <Ionicons
            name="flash-outline"
            size={18}
            color="#FFFFFF"
          />
          <Text
            style={{
              color: "#FFFFFF",
              fontSize: 13,
              fontWeight: "800",
              letterSpacing: 0.8,
              fontFamily: "SpaceGrotesk-Bold",
            }}
          >
            {t("onboarding.disableBattery")}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const OverlayPermissionStep = ({ onStatusChange }) => {
  const { t } = useLanguage();
  const [granted, setGranted] = useState(false);

  const checkStatus = async () => {
    if (Platform.OS !== "android") {
      setGranted(true);
      onStatusChange?.(true);
      return;
    }

    try {
      if (NativeModules?.AlarmBridge?.canDrawOverlays) {
        const value = await NativeModules.AlarmBridge.canDrawOverlays();
        setGranted(value === true);
      } else {
        setGranted(false);
      }
    } catch (error) {
      setGranted(false);
    }
    // Optional step, like battery optimisation: the alarm still rings without
    // it, so it must never block the flow. The Home reliability card keeps
    // surfacing it after onboarding for anyone who skips it.
    onStatusChange?.(true);
  };

  useEffect(() => {
    checkStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") checkStatus();
    });
    return () => sub.remove();
  }, []);

  const handleAction = async () => {
    try {
      if (NativeModules?.AlarmBridge?.openOverlaySettings) {
        await NativeModules.AlarmBridge.openOverlaySettings();
        return;
      }
      await Linking.sendIntent("android.settings.action.MANAGE_OVERLAY_PERMISSION");
    } catch (e) {
      Linking.openSettings().catch(() => {});
    }
  };

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 12,
      }}
    >
      <View
        style={{
          width: 76,
          height: 76,
          borderRadius: 38,
          backgroundColor: "rgba(21, 12, 51, 0.07)",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 20,
        }}
      >
        <Ionicons name="albums-outline" size={36} color={brand.primary} />
      </View>

      <Text variant="hero" style={{ textAlign: "center", marginBottom: 10 }}>
        <Text
          variant="inherit"
          style={{ color: brand.primary, fontWeight: "800" }}
        >
          {t("onboarding.overlayHeader", "Alarm over")}{" "}
        </Text>
        <Text
          variant="inherit"
          style={{ color: brand.secondary, fontWeight: "800" }}
        >
          {t("onboarding.overlayHeaderAccent", "other apps")}
        </Text>
      </Text>

      <Text
        variant="body"
        tone="secondary"
        style={{
          textAlign: "center",
          maxWidth: 320,
          lineHeight: 21,
          fontSize: 13,
          marginBottom: 24,
        }}
      >
        {t(
          "onboarding.overlayDesc",
          "Android only lets an app take over the screen over another app when " +
            "this is allowed. Without it your Suhoor alarm still rings, but it " +
            "can only appear as a notification while you are using your phone."
        )}
      </Text>

      {/* Status Pill */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 20,
          backgroundColor: granted ? "#ECFDF5" : "#FFFBEB",
          borderWidth: 1,
          borderColor: granted ? "#10B981" : "#FCD34D",
          marginBottom: 26,
        }}
      >
        <Ionicons
          name={granted ? "checkmark-circle" : "alert-circle-outline"}
          size={16}
          color={granted ? "#059669" : "#D97706"}
          style={{ marginRight: 6 }}
        />
        <Text
          style={{
            fontSize: 12,
            fontWeight: "700",
            color: granted ? "#065F46" : "#B45309",
            fontFamily: "SpaceGrotesk-Bold",
          }}
        >
          {granted
            ? t("onboarding.overlayGranted", "Display over other apps is allowed")
            : t(
                "onboarding.overlayNotGranted",
                "Display over other apps is not allowed"
              )}
        </Text>
      </View>

      {/* Action Button */}
      {!granted && (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleAction}
          style={{
            width: "100%",
            backgroundColor: brand.primary,
            paddingVertical: 15,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "row",
            columnGap: 8,
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.08,
            shadowRadius: 4,
            elevation: 2,
          }}
        >
          <Ionicons name="open-outline" size={18} color="#FFFFFF" />
          <Text
            style={{
              color: "#FFFFFF",
              fontSize: 13,
              fontWeight: "800",
              letterSpacing: 0.8,
              fontFamily: "SpaceGrotesk-Bold",
            }}
          >
            {t("onboarding.allowOverlay", "ALLOW OVER OTHER APPS")}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

/**
 * Do Not Disturb access.
 *
 * Deliberately after "allow over other apps", because it is the weaker of the
 * two: the alarm still rings and shows without it, but Android refuses to raise
 * the alarm volume while DND applies, so on a DND phone the alarm rings quietly.
 *
 * Optional, like the overlay and battery steps — it never blocks the flow.
 */
const DndAccessStep = ({ onStatusChange }) => {
  const { t } = useLanguage();
  const [granted, setGranted] = useState(false);

  const checkStatus = async () => {
    if (Platform.OS !== "android") {
      setGranted(true);
      onStatusChange?.(true);
      return;
    }
    try {
      if (NativeModules?.AlarmBridge?.hasDndAccess) {
        const value = await NativeModules.AlarmBridge.hasDndAccess();
        setGranted(value === true);
      } else {
        setGranted(false);
      }
    } catch (error) {
      setGranted(false);
    }
    onStatusChange?.(true);
  };

  useEffect(() => {
    checkStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") checkStatus();
    });
    return () => sub.remove();
  }, []);

  const handleAction = async () => {
    try {
      if (NativeModules?.AlarmBridge?.openDndAccessSettings) {
        await NativeModules.AlarmBridge.openDndAccessSettings();
        return;
      }
      await Linking.sendIntent("android.settings.NOTIFICATION_POLICY_ACCESS_SETTINGS");
    } catch (e) {
      Linking.openSettings().catch(() => {});
    }
  };

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 12,
      }}
    >
      <View
        style={{
          width: 76,
          height: 76,
          borderRadius: 38,
          backgroundColor: "rgba(21, 12, 51, 0.07)",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 20,
        }}
      >
        <Ionicons name="shield-checkmark-outline" size={36} color={brand.primary} />
      </View>

      <Text variant="hero" style={{ textAlign: "center", marginBottom: 10 }}>
        <Text variant="inherit" style={{ color: brand.primary, fontWeight: "800" }}>
          {t("onboarding.dndHeader", "Wake you through")}{" "}
        </Text>
        <Text variant="inherit" style={{ color: brand.secondary, fontWeight: "800" }}>
          {t("onboarding.dndHeaderAccent", "Do Not Disturb")}
        </Text>
      </Text>

      <Text
        variant="body"
        tone="secondary"
        style={{
          textAlign: "center",
          maxWidth: 320,
          lineHeight: 21,
          fontSize: 13,
          marginBottom: 24,
        }}
      >
        {t(
          "onboarding.dndDesc",
          "On the next screen, scroll until you see Suhoor and turn it on. " +
            "While Do Not Disturb is active Android will not let an app raise " +
            "the alarm volume, so the alarm can ring quietly. Your alarm still " +
            "rings either way."
        )}
      </Text>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 20,
          backgroundColor: granted ? "#ECFDF5" : "#FFFBEB",
          borderWidth: 1,
          borderColor: granted ? "#10B981" : "#FCD34D",
          marginBottom: 26,
        }}
      >
        <Ionicons
          name={granted ? "checkmark-circle" : "alert-circle-outline"}
          size={16}
          color={granted ? "#059669" : "#D97706"}
          style={{ marginRight: 6 }}
        />
        <Text
          style={{
            fontSize: 12,
            fontWeight: "700",
            color: granted ? "#065F46" : "#B45309",
            fontFamily: "SpaceGrotesk-Bold",
          }}
        >
          {granted
            ? t("onboarding.dndGranted", "Do Not Disturb access is allowed")
            : t("onboarding.dndNotGranted", "Do Not Disturb access is not allowed")}
        </Text>
      </View>

      {!granted && (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleAction}
          style={{
            width: "100%",
            backgroundColor: brand.primary,
            paddingVertical: 15,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "row",
            columnGap: 8,
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.08,
            shadowRadius: 4,
            elevation: 2,
          }}
        >
          <Ionicons name="open-outline" size={18} color="#FFFFFF" />
          <Text
            style={{
              color: "#FFFFFF",
              fontSize: 13,
              fontWeight: "800",
              letterSpacing: 0.8,
              fontFamily: "SpaceGrotesk-Bold",
            }}
          >
            {t("onboarding.allowDnd", "ALLOW DO NOT DISTURB ACCESS")}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const STEPS = [
  {
    id: 1,
    isHero: true,
  },
  {
    id: 2,
    image: require("../../assets/onboarding/2.png"),
    titlePrimary: "onboarding.setAlarms",
    titleSecondary: "onboarding.setAlarmsTitle",
    subtitle: "onboarding.setAlarmsSub",
  },
  {
    id: 3,
    image: require("../../assets/onboarding/3.png"),
    titlePrimary: "onboarding.groupWakeUp",
    titleSecondary: "onboarding.wakeUpTitle",
    subtitle: "onboarding.groupWakeUpSub",
  },
  {
    id: 4,
    image: require("../../assets/onboarding/4.png"),
    titlePrimary: "onboarding.wakeUpBuzz",
    titleSecondary: "onboarding.buzz",
    subtitle: "onboarding.wakeUpBuzzSub",
  },
  {
    id: 5,
    isNotification: true,
  },
  {
    id: 6,
    isLocation: true,
  },
  {
    id: 7,
    isBattery: true,
  },
  {
    id: 10,
    isOverlay: true,
  },
  {
    id: 11,
    isDndAccess: true,
  },
  {
    id: 8,
    isPin: true,
  },
  {
    id: 9,
    isRoutine: true,
  },
];

const FastingRoutineStep = ({ fastingDefaults, setFastingDefaults, t }) => {
  const toggle = (key) => {
    setFastingDefaults((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const items = [
    {
      key: "sunnah",
      icon: "moon-outline",
      title: "onboarding.sunnahDays",
      desc: "onboarding.sunnahDaysDesc",
    },
    {
      key: "whiteDays",
      icon: "sparkles-outline",
      title: "onboarding.whiteDays",
      desc: "onboarding.whiteDaysDesc",
    },
    {
      key: "ramadan",
      icon: "star-outline",
      title: "onboarding.ramadanFasting",
      desc: "onboarding.ramadanFastingDesc",
    },
    {
      key: "dhulHijjah",
      icon: "heart-outline",
      title: "onboarding.dhulHijjah",
      desc: "onboarding.dhulHijjahDesc",
    },
  ];

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        justifyContent: "center",
        paddingHorizontal: 4,
      }}
    >
      {/* Top Header */}
      <View style={{ alignItems: "center", marginBottom: 18 }}>
        <Text variant="hero" style={{ textAlign: "center", marginBottom: 6 }}>
          <Text
            variant="inherit"
            style={{ color: brand.primary, fontWeight: "800" }}
          >
            {t("onboarding.fastingDefaults")}{" "}
          </Text>
          <Text
            variant="inherit"
            style={{ color: brand.secondary, fontWeight: "800" }}
          >
            {t("onboarding.defaults")}
          </Text>
        </Text>
        <Text
          variant="body"
          tone="secondary"
          style={{
            textAlign: "center",
            maxWidth: 310,
            lineHeight: 18,
            fontSize: 13,
          }}
        >
          {t("onboarding.fastingDefaultsDesc")}
        </Text>
      </View>

      {/* Routine Cards */}
      <View style={{ rowGap: 9, columnGap: 9, marginBottom: 14 }}>
        {items.map((item) => {
          const active = !!fastingDefaults[item.key];
          return (
            <TouchableOpacity
              key={item.key}
              activeOpacity={0.75}
              onPress={() => toggle(item.key)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 10,
                backgroundColor: active ? "#FAFAFB" : "#FFFFFF",
                borderWidth: 1.5,
                borderColor: active ? brand.primary : "#E5E7EB",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  columnGap: 12,
                  flex: 1,
                  marginRight: 10,
                }}
              >
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    backgroundColor: active
                      ? "rgba(21, 12, 51, 0.08)"
                      : "#F3F4F6",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Ionicons
                    name={item.icon}
                    size={17}
                    color={active ? brand.primary : "#9CA3AF"}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontFamily: "SpaceGrotesk-Bold",
                      fontSize: 13,
                      color: brand.primary,
                      marginBottom: 1,
                    }}
                  >
                    {t(item.title)}
                  </Text>
                  <Text
                    style={{
                      fontFamily: "Quicksand-Regular",
                      fontSize: 11,
                      color: "#6B7280",
                    }}
                  >
                    {t(item.desc)}
                  </Text>
                </View>
              </View>

              <Switch
                value={active}
                onValueChange={() => toggle(item.key)}
                trackColor={{ false: "#E5E7EB", true: brand.primary }}
                thumbColor="#FFFFFF"
              />
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

/**
 * Step: Set a 4-digit personal alarm dismissal PIN.
 * The PIN is required to dismiss the personal Suhoor alarm overlay,
 * proving the user is truly awake. It is saved to Firestore via profile.
 */
const AlarmPinStep = ({ alarmPin, setAlarmPin, pinError, setPinError, t }) => {
  const inputRefs = [useRef(), useRef(), useRef(), useRef()];

  const handleDigit = (index, value) => {
    if (!/^\d*$/.test(value)) return;
    const digit = value.slice(-1);
    const next = [...alarmPin];
    next[index] = digit;
    setAlarmPin(next);
    setPinError("");
    if (digit && index < 3) {
      inputRefs[index + 1]?.current?.focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.nativeEvent?.key === "Backspace" && !alarmPin[index] && index > 0) {
      inputRefs[index - 1]?.current?.focus();
    }
  };

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        justifyContent: "center",
        paddingHorizontal: 4,
      }}
    >
      <View style={{ alignItems: "center", marginBottom: 24 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 36,
            backgroundColor: "rgba(21,12,51,0.08)",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 16,
          }}
        >
          <Ionicons
            name="lock-closed-outline"
            size={34}
            color={brand.primary}
          />
        </View>
        <Text variant="hero" style={{ textAlign: "center", marginBottom: 8 }}>
          <Text
            variant="inherit"
            style={{ color: brand.primary, fontWeight: "800" }}
          >
            {t("onboarding.alarmPin")}{" "}
          </Text>
          <Text
            variant="inherit"
            style={{ color: brand.secondary, fontWeight: "800" }}
          >
            {t("onboarding.pin")}
          </Text>
        </Text>
        <Text
          variant="body"
          tone="secondary"
          style={{
            textAlign: "center",
            maxWidth: 300,
            lineHeight: 20,
            fontSize: 13,
          }}
        >
          {t("onboarding.alarmPinDesc")}
        </Text>
      </View>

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
            ref={inputRefs[i]}
            value={digit}
            onChangeText={(val) => handleDigit(i, val)}
            onKeyPress={(e) => handleKeyDown(i, e)}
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
              borderColor: digit ? brand.primary : "#E5E7EB",
              borderRadius: 12,
              backgroundColor: digit ? "rgba(21,12,51,0.04)" : "#F9FAFB",
              color: brand.primary,
            }}
          />
        ))}
      </View>

      {pinError ? (
        <Text
          style={{
            color: "#EF4444",
            textAlign: "center",
            fontSize: 12,
            marginBottom: 8,
          }}
        >
          {pinError}
        </Text>
      ) : null}

      <Text
        variant="label"
        tone="secondary"
        style={{ textAlign: "center", fontSize: 11, marginTop: 4 }}
      >
        {t("onboarding.pinChangeNote")}
      </Text>
    </View>
  );
};

export const OnboardingScreen = ({ onComplete }) => {
  const { t, changeLanguage, languages, locale, isLoadingLocale } = useLanguage();
  const { currentUser } = useAuth();
  const [langModalVisible, setLangModalVisible] = useState(false);
  const [step, setStep] = useState(0);
  const [alarmPin, setAlarmPin] = useState(["", "", "", ""]);
  const [pinError, setPinError] = useState("");
  const [requirements, setRequirements] = useState({
    notification: false,
    location: false,
    battery: false,
    overlay: false,
  });
  const [requirementError, setRequirementError] = useState("");
  const [fastingDefaults, setFastingDefaults] = useState({
    // Opt-in: an ordinary day should not answer the prompt for the user.
    sunnah: false,
    whiteDays: false,
    ramadan: true,
    dhulHijjah: true,
  });

  const languageFlags = {
    en: "🇬🇧",
    ar: "🇸🇦",
    fr: "🇫🇷",
    es: "🇪🇸",
    tr: "🇹🇷",
    ur: "🇵🇰",
  };

  const FLAG_IMAGES = {
    en: "https://flagcdn.com/w80/gb.png",
    ar: "https://flagcdn.com/w80/sa.png",
    fr: "https://flagcdn.com/w80/fr.png",
    es: "https://flagcdn.com/w80/es.png",
    tr: "https://flagcdn.com/w80/tr.png",
    ur: "https://flagcdn.com/w80/pk.png",
  };

  const renderFlag = (code, width = 22, height = 15) => {
    const uri = FLAG_IMAGES[code];
    if (uri) {
      return (
        <Image
          source={{ uri }}
          style={{
            width,
            height,
            borderRadius: 3,
            backgroundColor: "#E5E7EB",
          }}
          resizeMode="cover"
        />
      );
    }
    return (
      <RNText style={{ fontSize: height, color: "#111827", fontFamily: undefined }}>
        {languageFlags[code] || "🌐"}
      </RNText>
    );
  };

  const currentLang = languages?.find((l) => l.code === locale) || {
    code: "en",
    name: "English",
    nativeName: "English",
  };

  const current = STEPS[step];
  const isLastStep = step === STEPS.length - 1;

  const next = async () => {
    if (current.isNotification && !requirements.notification) {
      setRequirementError(t("onboarding.notificationError"));
      return;
    }
    // Location, battery optimisation and "Display over other apps" are
    // optional: they improve reliability but must not gate signup.
    setRequirementError("");


    // Validate PIN before advancing past the PIN step
    if (current.isPin) {
      const pinStr = alarmPin.join("");
      if (pinStr.length < 4 || alarmPin.some((d) => d === "")) {
        setPinError(t("onboarding.pinError"));
        return;
      }
      setPinError("");
    }

    if (isLastStep) {
      try {
        const pinStr = alarmPin.join("");
        await AsyncStorage.setItem("suhoor_alarm_pin", pinStr);
        await AsyncStorage.setItem(
          "onboarding_fasting_defaults",
          JSON.stringify(fastingDefaults)
        );
      } catch (e) {
        console.warn("Failed to save onboarding data", e);
      }
      onComplete();
      return;
    }
    setStep((value) => value + 1);
  };

  const back = () => {
    if (step === 0) return;
    setPinError("");
    setStep((value) => value - 1);
  };

  if (isLoadingLocale) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: "#FFFFFF", justifyContent: "center", alignItems: "center" }}>
        <LogoLoader />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#FFFFFF" }}>
      <View
        style={{
          flex: 1,
          paddingHorizontal: 24,
          paddingBottom: 24,
          paddingTop: 32,
        }}
      >
        {/* Top Bar with Logo on Left and Language Selector Pill on Right */}
        <View
          style={{
            height: 48,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 20,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              columnGap: 10,
            }}
          >
            <Image
              source={require("../../assets/icon-nobg.png")}
              style={{ width: 40, height: 40 }}
              resizeMode="contain"
            />
            <Text
              variant="display"
              style={{
                fontFamily: "Quicksand-Regular",
                fontWeight: "700",
                fontSize: 22,
              }}
            >
              {t('app.name', 'Suhoor')}
            </Text>
          </View>

          {/* Smooth Language Selector Pill with Flag */}
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setLangModalVisible(true)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              columnGap: 6,
              backgroundColor: "#F3F4F6",
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: "#E5E7EB",
            }}
            accessibilityRole="button"
            accessibilityLabel={t('onboarding.selectLanguageA11y')}
          >
            {renderFlag(currentLang.code, 22, 15)}
            <Text
              variant="h3"
              style={{
                fontSize: 12,
                color: brand.primary,
                fontFamily: "Quicksand-Regular",
              }}
            >
              {currentLang.nativeName || currentLang.name}
            </Text>
            <Ionicons name="chevron-down" size={14} color="#6B7280" />
          </TouchableOpacity>
        </View>

        {/* Center Content */}
        {current.isHero ? (
          <TypewriterHero t={t} />
        ) : current.isNotification ? (
          <NotificationPermissionStep
            onStatusChange={(value) =>
              setRequirements((currentState) => ({
                ...currentState,
                notification: value,
              }))
            }
          />
        ) : current.isLocation ? (
          <LocationPermissionStep
            onStatusChange={(value) =>
              setRequirements((currentState) => ({
                ...currentState,
                location: value,
              }))
            }
            currentUser={currentUser}
          />
        ) : current.isBattery ? (
          <BatteryOptimizationStep
            onStatusChange={(value) =>
              setRequirements((currentState) => ({
                ...currentState,
                battery: value,
              }))
            }
          />
        ) : current.isOverlay ? (
          <OverlayPermissionStep
            onStatusChange={(value) =>
              setRequirements((currentState) => ({
                ...currentState,
                overlay: value,
              }))
            }
          />
        ) : current.isDndAccess ? (
          <DndAccessStep onStatusChange={() => {}} />
        ) : current.isPin ? (
          <AlarmPinStep
            alarmPin={alarmPin}
            setAlarmPin={setAlarmPin}
            pinError={pinError}
            setPinError={setPinError}
            t={t}
          />
        ) : current.isRoutine ? (
          <FastingRoutineStep
            fastingDefaults={fastingDefaults}
            setFastingDefaults={setFastingDefaults}
            t={t}
          />
        ) : (
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 8,
            }}
          >
            {/* Ambient Background Glow Orbs for dynamic richness */}
            <View
              style={[
                StyleSheet.absoluteFillObject,
                {
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                },
              ]}
              pointerEvents="none"
            >
              <View
                style={{
                  position: "absolute",
                  width: 260,
                  height: 260,
                  borderRadius: 130,
                  backgroundColor: "rgba(249, 168, 38, 0.08)",
                  top: 40,
                  left: -30,
                }}
              />
              <View
                style={{
                  position: "absolute",
                  width: 240,
                  height: 240,
                  borderRadius: 120,
                  backgroundColor: "rgba(0, 194, 168, 0.07)",
                  bottom: 60,
                  right: -20,
                }}
              />
            </View>

            {/* Step Illustration */}
            <View
              style={{
                width: "100%",
                height: 280,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 40,
              }}
            >
              <Image
                source={current.image}
                style={{
                  width: Dimensions.get("window").width - 40,
                  height: 320,
                }}
                resizeMode="contain"
              />
            </View>

            {/* Title with Keyword in Bold Secondary Color */}
            <Text
              variant="hero"
              style={{ textAlign: "center", marginBottom: 8 }}
            >
              <Text
                variant="inherit"
                style={{ color: brand.primary, fontWeight: "700" }}
              >
                {t(current.titlePrimary)}
              </Text>
              <Text
                variant="inherit"
                style={{ color: brand.secondary, fontWeight: "800" }}
              >
                {t(current.titleSecondary)}
              </Text>
            </Text>

            {/* Subtitle in Smaller Size Text */}
            <Text
              variant="bodyLg"
              tone="secondary"
              style={{
                textAlign: "center",
                maxWidth: 310,
                lineHeight: 24,
                fontWeight: "600",
              }}
            >
              {t(current.subtitle)}
            </Text>
          </View>
        )}

        {requirementError ? (
          <Text
            style={{
              color: "#B91C1C",
              textAlign: "center",
              fontSize: 12,
              marginBottom: 8,
            }}
          >
            {requirementError}
          </Text>
        ) : null}

        {/* Progress Indicator */}
        <View
          style={{
            marginVertical: 24,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            columnGap: 8,
          }}
        >
          {STEPS.map((item, index) => (
            <View
              key={item.id}
              style={{
                height: 4,
                borderRadius: 2,
                width: index === step ? 24 : 8,
                backgroundColor: index === step ? brand.primary : "#E5E7EB",
              }}
            />
          ))}
        </View>

        {/* Action Row: Back arrow + Continue */}
        <View
          style={{
            paddingTop: 4,
            flexDirection: "row",
            alignItems: "center",
            columnGap: 12,
          }}
        >
          {step > 0 && (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={back}
              accessibilityRole="button"
              accessibilityLabel={t('onboarding.goBackA11y')}
              style={{
                width: 52,
                height: 52,
                borderRadius: 8,
                borderWidth: 1.5,
                borderColor: "#E5E7EB",
                backgroundColor: "#FFFFFF",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="arrow-back" size={22} color={brand.primary} />
            </TouchableOpacity>
          )}

          <View style={{ flex: 1 }}>
            <Button
              title={t(
                isLastStep ? "onboarding.getStarted" : "onboarding.next",
                isLastStep ? "Get Started" : "Continue"
              )}
              onPress={next}
              variant="primary"
              style={{ borderRadius: 8 }}
            />
          </View>
        </View>
      </View>

      {/* Language Selection Modal */}
      <Modal
        visible={langModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setLangModalVisible(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setLangModalVisible(false)}
          style={{
            flex: 1,
            backgroundColor: "rgba(0, 0, 0, 0.45)",
            justifyContent: "center",
            alignItems: "center",
            paddingHorizontal: 24,
          }}
        >
          <TouchableOpacity
            activeOpacity={1}
            onPress={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 340,
              backgroundColor: "#FFFFFF",
              borderRadius: 20,
              padding: 20,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 10 },
              shadowOpacity: 0.15,
              shadowRadius: 20,
              elevation: 10,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 16,
                paddingBottom: 12,
                borderBottomWidth: 1,
                borderBottomColor: "#F3F4F6",
              }}
            >
              <Text
                style={{
                  fontFamily: "Quicksand-Regular",
                  fontSize: 16,
                  color: brand.primary,
                  fontWeight: "700",
                }}
              >
                {t("settings.language") || "Select Language"}
              </Text>
              <TouchableOpacity
                onPress={() => setLangModalVisible(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={20} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            <View style={{ rowGap: 8 }}>
              {languages?.map((lang) => {
                const isSelected = lang.code === locale;
                return (
                  <TouchableOpacity
                    key={lang.code}
                    activeOpacity={0.7}
                    onPress={async () => {
                      await changeLanguage(lang.code);
                      setLangModalVisible(false);
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontFamily: "Quicksand-Regular",
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: isSelected
                        ? "rgba(21, 12, 51, 0.06)"
                        : "#F9FAFB",
                      borderWidth: 1.5,
                      borderColor: isSelected ? brand.primary : "#E5E7EB",
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        columnGap: 12,
                      }}
                    >
                      {renderFlag(lang.code, 26, 18)}
                      <View>
                        <Text
                          variant="h3"
                          style={{
                            fontSize: 14,
                            fontFamily: "Quicksand-Regular",
                            color: isSelected ? brand.primary : "#374151",
                          }}
                        >
                          {lang.nativeName}
                        </Text>
                        <Text
                          style={{
                            fontFamily: "Quicksand-Regular",
                            fontSize: 11,
                            color: "#9CA3AF",
                          }}
                        >
                          {lang.name}
                        </Text>
                      </View>
                    </View>
                    {isSelected && (
                      <Ionicons
                        name="checkmark-circle"
                        size={20}
                        color={brand.primary}
                      />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
};

export default OnboardingScreen;
