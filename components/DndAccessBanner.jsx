import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, NativeModules, Platform, AppState } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';

/**
 * Shown when Android's Do Not Disturb access is missing.
 *
 * Every reinstall revokes that access, and without it Android refuses the
 * volume change while DND applies - the alarm then rings at whatever level the
 * phone was left at, which can be silence. That is too quiet a failure to leave
 * to a settings screen the user never visits, so it is stated on Home until it
 * is granted.
 */
const DndAccessBanner = () => {
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const [missing, setMissing] = useState(false);

  const check = async () => {
    if (Platform.OS !== 'android') return;
    try {
      if (NativeModules?.AlarmBridge?.hasDndAccess) {
        const granted = await NativeModules.AlarmBridge.hasDndAccess();
        setMissing(granted === false);
      }
    } catch (e) {}
  };

  useEffect(() => {
    check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => sub?.remove();
  }, []);

  if (!missing) return null;

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={() => NativeModules?.AlarmBridge?.openDndAccessSettings?.().catch?.(() => {})}
      style={[styles.wrap, { backgroundColor: isDark ? 'rgba(249,168,38,0.12)' : '#FFFBEB', borderColor: '#F59E0B' }]}
    >
      <Ionicons name="moon-outline" size={20} color="#D97706" />
      <View style={styles.text}>
        <Text style={[styles.title, { color: isDark ? '#FCD34D' : '#92400E' }]}>
          {t('home.dndAccessTitle', 'Your alarm may be silent')}
        </Text>
        <Text style={[styles.body, { color: isDark ? 'rgba(255,255,255,0.75)' : '#78350F' }]}>
          {t('home.dndAccessBody', 'Do Not Disturb access is off, so Android can refuse to raise the alarm volume. Tap to allow it.')}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color="#D97706" />
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  text: { flex: 1 },
  title: { fontSize: 13, fontWeight: '800' },
  body: { fontSize: 11.5, lineHeight: 16, marginTop: 2 },
});

export default DndAccessBanner;
