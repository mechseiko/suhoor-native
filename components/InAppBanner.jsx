import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { subscribeInAppNotification } from '../utils/inAppBus';
import { brand, radius } from '../theme';

/**
 * The in-app notification banner.
 *
 * Sits above everything except the alarm overlay, slides in from the top, and
 * leaves on its own after a few seconds. Mounted once at the root so any screen
 * can raise one — milestones today, announcements and reminders later.
 */
const InAppBanner = () => {
  const [item, setItem] = useState(null);
  const translateY = useRef(new Animated.Value(-120)).current;
  const hideTimer = useRef(null);

  useEffect(() => {
    const unsubscribe = subscribeInAppNotification((payload) => {
      setItem(payload);
      if (hideTimer.current) clearTimeout(hideTimer.current);

      Animated.timing(translateY, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();

      hideTimer.current = setTimeout(() => hide(), 4500);
    });

    return () => {
      unsubscribe();
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [translateY]);

  const hide = () => {
    Animated.timing(translateY, {
      toValue: -120,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(() => setItem(null));
  };

  if (!item) return null;

  return (
    <SafeAreaView pointerEvents="box-none" style={styles.host}>
      <Animated.View style={[styles.banner, { transform: [{ translateY }] }]}>
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={hide}
          accessibilityRole="alert"
          style={styles.inner}
        >
          <View style={styles.iconWrap}>
            <Ionicons name={item.icon || 'sparkles'} size={18} color={brand.primary} />
          </View>
          <View style={styles.textWrap}>
            <Text style={styles.title} numberOfLines={1}>
              {item.title}
            </Text>
            {item.message ? (
              <Text style={styles.message} numberOfLines={2}>
                {item.message}
              </Text>
            ) : null}
          </View>
          <Ionicons name="close" size={16} color="rgba(255,255,255,0.6)" />
        </TouchableOpacity>
      </Animated.View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 900,
    elevation: 900,
  },
  banner: {
    marginHorizontal: 12,
    marginTop: 6,
    backgroundColor: 'rgba(21, 12, 51, 0.97)',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: 'rgba(249, 168, 38, 0.35)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 14,
    elevation: 8,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(249, 168, 38, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  title: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  message: { color: 'rgba(255,255,255,0.78)', fontSize: 12, marginTop: 2, lineHeight: 16 },
});

export default InAppBanner;
