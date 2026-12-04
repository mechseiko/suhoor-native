import React, { useEffect, useState } from "react";
import { Platform, StatusBar, View, LogBox } from "react-native";

import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "./context/AuthContext";
import { SocketProvider } from "./context/SocketContext";
import { ThemeProvider } from "./context/ThemeContext";
import { LanguageProvider } from "./context/LanguageContext";
import { AlarmProvider, useAlarmState } from "./context/AlarmContext";
import { NetworkProvider } from "./context/NetworkContext";
import AlarmOverlay from "./components/AlarmOverlay";
import { AlarmPermissionGate } from "./components/AlarmPermissionGate";
import { GamificationCelebrationHost } from "./components/GamificationCelebrationHost";
import InAppBanner from "./components/InAppBanner";
import ErrorBoundary from "./components/ErrorBoundary";
import { WhatsNewModal } from "./components/UpdateModal";
import { useWhatsNew } from "./hooks/useWhatsNew";
import RootNavigator from "./navigation/RootNavigator";
import { configureNotifications } from "./services/notifications";
import FastingNotificationsManager from "./components/FastingNotificationsManager";
import NetworkStatusNotification from "./components/NetworkStatusNotification";

// Suppress known third-party web deprecation warnings (react-native-web & @react-navigation)
LogBox.ignoreLogs([
  "props.pointerEvents is deprecated",
  '"shadow*" style props are deprecated',
]);

// Seeds Quicksand as the default family on the base Text/TextInput, for the
// screens that still import them straight from react-native.
import "./theme/globalTextFont";

// Starts i18next before the first render, so the tree never paints untranslated
// keys. Language detection itself is async (AsyncStorage), which LanguageProvider
// waits on via `isLoadingLocale`.
import "./i18n";

// Import global CSS for NativeWind
import "./global.css";

import LogoLoader from "./components/LogoLoader";

// On bare React Native (Android/iOS) fonts are copied into the APK assets at
// build time via android/app/src/main/assets/fonts/, so there is nothing to
// load asynchronously — the families are available the moment Hermes starts.
// On web we run a tiny 100 ms stub so the web path still gets a boolean.
function useFontsNative() {
  const [loaded, setLoaded] = useState(Platform.OS === 'android' || Platform.OS === 'ios');
  useEffect(() => {
    if (Platform.OS === 'web') {
      const t = setTimeout(() => setLoaded(true), 100);
      return () => clearTimeout(t);
    }
  }, []);
  return [loaded];
}

// Web-specific viewport meta tag & fonts
if (Platform.OS === "web" && typeof document !== "undefined") {
  const meta = document.createElement("meta");
  meta.name = "viewport";
  meta.content =
    "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no";
  document.head.appendChild(meta);

  const fontLink = document.createElement("link");
  fontLink.rel = "stylesheet";
  fontLink.href =
    "https://fonts.googleapis.com/css2?family=Quicksand:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap";
  document.head.appendChild(fontLink);

  const style = document.createElement("style");
  style.textContent = `
    @font-face { font-family: 'Quicksand-Regular'; src: local('Quicksand'), url('https://fonts.gstatic.com/s/quicksand/v31/6xK-dSZaM9iE8KbpRA_LJ3z8mH9BOJvgkP8o58a-wg.woff2') format('woff2'); font-weight: 400; font-style: normal; }
    @font-face { font-family: 'Quicksand-Medium'; src: local('Quicksand Medium'), url('https://fonts.gstatic.com/s/quicksand/v31/6xK-dSZaM9iE8KbpRA_LJ3z8mH9BOJvgkM0o58a-wg.woff2') format('woff2'); font-weight: 500; font-style: normal; }
    @font-face { font-family: 'Quicksand-SemiBold'; src: local('Quicksand SemiBold'), url('https://fonts.gstatic.com/s/quicksand/v31/6xK-dSZaM9iE8KbpRA_LJ3z8mH9BOJvgkCEv58a-wg.woff2') format('woff2'); font-weight: 600; font-style: normal; }
    @font-face { font-family: 'Quicksand-Bold'; src: local('Quicksand Bold'), url('https://fonts.gstatic.com/s/quicksand/v31/6xK-dSZaM9iE8KbpRA_LJ3z8mH9BOJvgkP8o58a-wg.woff2') format('woff2'); font-weight: 700; font-style: normal; }
    @font-face { font-family: 'SpaceGrotesk-Regular'; src: local('Space Grotesk'), url('https://fonts.gstatic.com/s/spacegrotesk/v16/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj52mXc.woff2') format('woff2'); font-weight: 400; font-style: normal; }
    @font-face { font-family: 'SpaceGrotesk-Medium'; src: local('Space Grotesk Medium'), url('https://fonts.gstatic.com/s/spacegrotesk/v16/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj52mXc.woff2') format('woff2'); font-weight: 500; font-style: normal; }
    @font-face { font-family: 'SpaceGrotesk-SemiBold'; src: local('Space Grotesk SemiBold'), url('https://fonts.gstatic.com/s/spacegrotesk/v16/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj52mXc.woff2') format('woff2'); font-weight: 600; font-style: normal; }
    @font-face { font-family: 'SpaceGrotesk-Bold'; src: local('Space Grotesk Bold'), url('https://fonts.gstatic.com/s/spacegrotesk/v16/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj52mXc.woff2') format('woff2'); font-weight: 700; font-style: normal; }
  `;
  document.head.appendChild(style);
}

/**
 * "What's New" gate.
 *
 * Rendered *before* <AlarmOverlay /> so the alarm always wins, and it additionally
 * skips while an alarm is active. With an empty config/whatsNew.js this returns
 * null, so nothing changes for users until release notes exist.
 */
const WhatsNewGate = () => {
  const { isAlarmActive } = useAlarmState();
  const { visible, entries, dismiss } = useWhatsNew();

  if (isAlarmActive) return null;
  return <WhatsNewModal visible={visible} entries={entries} onClose={dismiss} />;
};

export default function App() {
  const [fontsLoaded] = useFontsNative();
  const [fontTimeout, setFontTimeout] = useState(false);

  // Configure push notifications on app start
  useEffect(() => {
    configureNotifications();
    const t = setTimeout(() => setFontTimeout(true), 2500);
    return () => clearTimeout(t);
  }, []);


  // On web, skip SafeAreaProvider to avoid layout issues
  if (Platform.OS === "web") {
    return (
      <AuthProvider>
        <NetworkProvider>
          <SocketProvider>
            <ThemeProvider>
              <LanguageProvider>
                <AlarmProvider>
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: "#FFFFFF",
                      height: "100vh",
                      width: "100vw",
                    }}
                  >
                    <ErrorBoundary>
                      <RootNavigator />
                    </ErrorBoundary>
                    <AlarmOverlay />
                    <FastingNotificationsManager />
                    <NetworkStatusNotification />
                    <StatusBar barStyle="default" />
                  </View>
                </AlarmProvider>
              </LanguageProvider>
            </ThemeProvider>
          </SocketProvider>
        </NetworkProvider>
      </AuthProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <NetworkProvider>
          <SocketProvider>
            <ThemeProvider>
              <LanguageProvider>
                <AlarmProvider>
                  <View style={{ flex: 1, backgroundColor: "#FFFFFF" }}>
                    <ErrorBoundary>
                      <RootNavigator />
                    </ErrorBoundary>
                    <WhatsNewGate />
                    <AlarmPermissionGate />
                    <AlarmOverlay />
                    <GamificationCelebrationHost />
                    <InAppBanner />
                    <FastingNotificationsManager />
                    <NetworkStatusNotification />
                    <StatusBar barStyle="default" />
                  </View>
                </AlarmProvider>
              </LanguageProvider>
            </ThemeProvider>
          </SocketProvider>
        </NetworkProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
