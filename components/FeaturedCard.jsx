import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, Image, TouchableOpacity, Linking } from 'react-native';
import { collection, getDocs, query, orderBy } from 'firebase/firestore';
import { db } from '../config/firebase';
import Ionicons from 'react-native-vector-icons/Ionicons';

/**
 * The featured card on Home.
 *
 * Before Ramadan begins it counts down, live, to the first night. From that
 * moment on it becomes the "Ramadan is here" card. Both states are the same
 * surface so the switch is a copy change, not a layout jump.
 *
 * The countdown ticks every second but only re-renders four small Text nodes;
 * the card itself is memo-free on purpose (it is one node in a list of two).
 */

const RAMADAN_START = new Date('2027-02-08T00:00:00');

const pad = (n) => String(Math.max(0, n)).padStart(2, '0');

const useCountdown = (target) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return useMemo(() => {
    const diff = target.getTime() - now;
    if (diff <= 0) return { started: true, days: 0, hours: 0, minutes: 0, seconds: 0 };

    const totalSeconds = Math.floor(diff / 1000);
    return {
      started: false,
      days: Math.floor(totalSeconds / 86400),
      hours: Math.floor((totalSeconds % 86400) / 3600),
      minutes: Math.floor((totalSeconds % 3600) / 60),
      seconds: totalSeconds % 60,
    };
  }, [now, target]);
};

const Tile = ({ value, label, accent }) => (
  <View style={styles.tile}>
    <Text style={[styles.tileValue, accent && styles.tileValueAccent]}>{value}</Text>
    <Text style={styles.tileLabel}>{label}</Text>
  </View>
);

const FeaturedCard = () => {
  const countdown = useCountdown(RAMADAN_START);
  const glow = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // One slow breathing highlight, transform/opacity only — it must not fight
    // the scroll on a low-end phone.
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, {
          toValue: 1,
          duration: 2600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(glow, {
          toValue: 0,
          duration: 2600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [glow]);

  if (remote) {
    const bodyText = htmlToText(remote.body);
    return (
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={() => { if (remote.ctaUrl) Linking.openURL(remote.ctaUrl).catch(() => {}); }}
        style={[styles.card, { backgroundColor: '#150C33', borderColor: 'rgba(249,168,38,0.35)' }]}
      >
        {remote.imageUrl ? (
          <Image source={{ uri: remote.imageUrl }} style={styles.remoteImage} resizeMode="cover" />
        ) : null}
        <View style={styles.remoteOverlay} />
        <View style={styles.remoteContent}>
          <View style={[styles.badge, { borderColor: '#F9A826', backgroundColor: 'rgba(249,168,38,0.14)' }]}>
            <Text style={[styles.badgeText, { color: '#F9A826' }]}>
              {remote.kind === 'ramadan' ? 'RAMADAN' : 'FEATURED'}
            </Text>
          </View>
          <Text style={[styles.startedTitle, { color: '#FFFFFF' }]} numberOfLines={2}>{remote.title}</Text>
          {bodyText ? <Text style={[styles.startedBody, { color: 'rgba(255,255,255,0.82)' }]} numberOfLines={3}>{bodyText}</Text> : null}
          {remote.ctaLabel ? (
            <View style={styles.remoteCta}><Text style={styles.remoteCtaText}>{remote.ctaLabel}</Text></View>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  }
  const startLabel = countdown.started
    ? 'Ramadan 2027 is here'
    : `Starts: ${RAMADAN_START.toLocaleDateString('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })}`;

  return (
    <View style={styles.card}>
      <View style={styles.cornerArc} pointerEvents="none" />

      <View style={styles.badge}>
        <Ionicons name="calendar-outline" size={14} color="#0F6B4F" />
        <Text style={styles.badgeText}>{startLabel}</Text>
      </View>

      {countdown.started ? (
        <View style={styles.startedBlock}>
          <Animated.View
            pointerEvents="none"
            style={[styles.glow, { opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.6] }) }]}
          />
          <Text style={styles.startedTitle}>Ramadan 2027 is here</Text>
          <Text style={styles.startedBody}>
            Thirty nights. Set tonight's intention and let Suhoor wake you for every one of them.
          </Text>
        </View>
      ) : (
        <>
          <View style={styles.tiles}>
            <Tile value={String(countdown.days)} label="DAYS" />
            <Tile value={pad(countdown.hours)} label="HRS" />
            <Tile value={pad(countdown.minutes)} label="MINS" />
            <Tile value={pad(countdown.seconds)} label="SECS" accent />
          </View>
          <Text style={styles.caption}>
            Ramadan begins on the first night of 8 February 2027 — prepare your intention now.
          </Text>
        </>
      )}
    </View>
  );
};

const CREAM = '#FBF7EE';
const GREEN = '#0F6B4F';
const AMBER = '#C97B22';

const styles = StyleSheet.create({
  card: {
    backgroundColor: CREAM,
    borderRadius: 22,
    padding: 16,
    marginBottom: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(15, 107, 79, 0.10)',
  },
  cornerArc: {
    position: 'absolute',
    right: -60,
    top: -70,
    width: 200,
    height: 200,
    borderRadius: 100,
    borderWidth: 22,
    borderColor: 'rgba(201, 123, 34, 0.14)',
  },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    backgroundColor: 'rgba(15, 107, 79, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(15, 107, 79, 0.28)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: 12,
  },
  badgeText: { color: GREEN, fontSize: 12, fontWeight: '700' },
  tiles: { flexDirection: 'row', columnGap: 8 },
  tile: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(201, 123, 34, 0.28)',
    paddingVertical: 10,
    alignItems: 'center',
  },
  tileValue: { fontSize: 26, fontWeight: '900', color: '#1F2937' },
  tileValueAccent: { color: GREEN },
  tileLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8, color: AMBER, marginTop: 2 },
  caption: { marginTop: 10, fontSize: 11, lineHeight: 16, color: '#6B7280' },
  startedBlock: { paddingTop: 4, paddingBottom: 2 },
  glow: {
    position: 'absolute',
    left: -20,
    right: -20,
    top: -10,
    bottom: -10,
    borderRadius: 18,
    backgroundColor: 'rgba(201, 123, 34, 0.35)',
  },
  startedTitle: { fontSize: 22, fontWeight: '900', color: GREEN },
  startedBody: { fontSize: 12, lineHeight: 18, color: '#4B5563', marginTop: 6 },
  remoteImage: { ...StyleSheet.absoluteFillObject, borderRadius: 22 },
  remoteOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(10,8,24,0.55)', borderRadius: 22 },
  remoteContent: { padding: 4 },
  remoteCta: { marginTop: 10, alignSelf: 'flex-start', backgroundColor: '#F9A826', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  remoteCtaText: { color: '#150C33', fontSize: 12, fontWeight: '800' },
});

export default FeaturedCard;
