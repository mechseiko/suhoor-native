import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  Linking,
  ScrollView,
  useWindowDimensions,
  AppState,
} from 'react-native';
import { collection, getDocs, query, orderBy, doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';

/**
 * Featured strip.
 *
 * Cards come from the `featured` collection, managed entirely in the admin
 * dashboard. `kind: 'ramadan'` gets the Ramadan treatment: the RAMADAN pill and
 * a live D/H/M/S countdown to the first night. Once that moment passes the
 * countdown is replaced by "Ramadan 2027 is here" — same card, no layout jump.
 *
 * The dashboard preview renders the identical markup, so what is reviewed before
 * publishing is what appears on the phone.
 */

const RAMADAN_START = new Date('2027-02-08T00:00:00');

const CARD_GAP = 12;
const CARD_HEIGHT = 168;
const CARD_HEIGHT_RAMADAN = 196;

const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

const htmlToText = (html) =>
  String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

const toMs = (value) => {
  if (!value) return null;
  if (value?.toDate) return value.toDate().getTime();
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
};

const isLive = (item, now) => {
  if (!item || item.enabled === false) return false;
  const start = toMs(item.startAt);
  const end = toMs(item.endAt);
  if (start && now < start) return false;
  if (end && now > end) return false;
  return true;
};

/** Remaining time to Ramadan, or `started: true` once it is here. */
const useRamadanCountdown = (active) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);

  return useMemo(() => {
    const diff = RAMADAN_START.getTime() - now;
    if (diff <= 0) return { started: true, d: '00', h: '00', m: '00', s: '00' };
    const total = Math.floor(diff / 1000);
    return {
      started: false,
      d: pad2(total / 86400),
      h: pad2((total % 86400) / 3600),
      m: pad2((total % 3600) / 60),
      s: pad2(total % 60),
    };
  }, [now]);
};

const CountdownTile = ({ value, label }) => (
  <View style={styles.tile}>
    <Text style={styles.tileValue}>{value}</Text>
    <Text style={styles.tileLabel}>{label}</Text>
  </View>
);

const FeaturedCardItem = ({ item, onPress, width }) => {
  const isRamadan = item.kind === 'ramadan';
  const body = htmlToText(item.body);
  const countdown = useRamadanCountdown(isRamadan);

  const open = () => {
    if (item.ctaUrl) Linking.openURL(item.ctaUrl).catch(() => {});
    onPress?.();
  };

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={open}
      style={[
        styles.card,
        { width: width || 268, height: isRamadan ? CARD_HEIGHT_RAMADAN : CARD_HEIGHT },
      ]}
    >
      {item.imageUrl ? (
        <Image source={{ uri: item.imageUrl }} style={styles.image} resizeMode="cover" />
      ) : (
        <View style={[styles.image, styles.imageFallback]} />
      )}
      <View style={styles.scrim} />

      <View style={styles.content}>
        {isRamadan ? (
          <View style={styles.pill}>
            <Text style={styles.pillText}>RAMADAN</Text>
          </View>
        ) : null}

        <Text style={styles.title} numberOfLines={2}>
          {item.title}
        </Text>

        {isRamadan ? (
          countdown.started ? (
            <Text style={styles.startedText}>Ramadan 2027 is here</Text>
          ) : (
            <View style={styles.tiles}>
              <CountdownTile value={countdown.d} label="D" />
              <CountdownTile value={countdown.h} label="H" />
              <CountdownTile value={countdown.m} label="M" />
              <CountdownTile value={countdown.s} label="S" />
            </View>
          )
        ) : body ? (
          <Text style={styles.body} numberOfLines={2}>
            {body}
          </Text>
        ) : null}

        {item.ctaLabel ? (
          <View style={styles.cta}>
            <Text style={styles.ctaText}>{item.ctaLabel}</Text>
          </View>
        ) : null}
      </View>
    </TouchableOpacity>
  );
};

const FeaturedStrip = () => {
  const [items, setItems] = useState([]);
  const [config, setConfig] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [index, setIndex] = useState(0);
  const [pausedByUser, setPausedByUser] = useState(false);
  const scrollRef = useRef(null);
  const { width } = useWindowDimensions();

  // Auto-advance every 3 seconds when there is more than one card. It pauses
  // while the user is dragging and resumes a few seconds after they let go, so
  // manual scrolling is never fought.
  useEffect(() => {
    if (pausedByUser) return undefined;
    const count = items.filter((item) => isLive(item, Date.now())).length;
    if (count < 2) return undefined;

    const id = setInterval(() => {
      setIndex((current) => {
        const next = (current + 1) % count;
        const cardWidth = Math.max(240, width - 32);
        scrollRef.current?.scrollTo({
          x: next * (cardWidth + CARD_GAP),
          animated: true,
        });
        return next;
      });
    }, 3000);

    return () => clearInterval(id);
  }, [items, pausedByUser, width]);

  // Published cards appear without a force-stop: refetch on foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setRefreshTick((t) => t + 1);
    });
    return () => sub?.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const configSnap = await getDoc(doc(db, 'app_config', 'featured'));
        if (!cancelled) setConfig(configSnap.exists() ? configSnap.data() : null);
      } catch (e) {
        // Missing config means enabled.
      }

      try {
        const snap = await getDocs(query(collection(db, 'featured'), orderBy('priority', 'desc')));
        if (!cancelled) {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          setItems(list);
          console.log(`[featured] ${list.length} item(s) fetched`);
        }
      } catch (e) {
        if (!cancelled) {
          setItems([]);
          console.warn('[featured] read failed:', e?.message || e);
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  if (!loaded) return null;
  if (config && config.enabled === false) return null;

  const now = Date.now();
  const live = items.filter((item) => isLive(item, now));
  if (live.length === 0) return null;

  // One card fills the screen width, exactly like the other Home cards: the
  // strip bleeds to the screen edge (marginHorizontal -16 cancels the Screen
  // padding) and each card is the full content width with 16px gutters.
  const cardWidth = Math.max(240, width - 32);

  return (
    <View style={styles.strip}>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={cardWidth + CARD_GAP}
        decelerationRate="fast"
        disableIntervalMomentum
        onScrollBeginDrag={() => setPausedByUser(true)}
        onMomentumScrollEnd={(e) => {
          const x = e.nativeEvent.contentOffset.x;
          setIndex(Math.round(x / (cardWidth + CARD_GAP)));
          setPausedByUser(false);
        }}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingHorizontal: 16, columnGap: CARD_GAP }}
        style={{ width }}
      >
        {live.map((item) => (
          <FeaturedCardItem key={item.id} item={item} width={cardWidth} />
        ))}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  strip: { marginTop: 0, marginBottom: 12, marginHorizontal: -16 },
  card: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#0B0B1A',
    justifyContent: 'flex-end',
  },
  image: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  imageFallback: { backgroundColor: '#14122A' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(8, 6, 20, 0.55)' },
  content: { padding: 14, rowGap: 6 },
  pill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#F9A826',
    backgroundColor: 'rgba(249, 168, 38, 0.12)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  pillText: { color: '#F9A826', fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
  title: { color: '#FFFFFF', fontSize: 19, fontWeight: '900', letterSpacing: 0.1 },
  body: { color: 'rgba(255,255,255,0.82)', fontSize: 11.5, lineHeight: 15 },
  tiles: { flexDirection: 'row', columnGap: 6, marginTop: 2 },
  tile: {
    minWidth: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(249, 168, 38, 0.45)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingVertical: 4,
    alignItems: 'center',
  },
  tileValue: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  tileLabel: { color: '#F9A826', fontSize: 8, fontWeight: '800', letterSpacing: 0.6 },
  startedText: { color: '#F9A826', fontSize: 14, fontWeight: '900' },
  cta: {
    alignSelf: 'flex-start',
    backgroundColor: '#F9A826',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginTop: 2,
  },
  ctaText: { color: '#0B0B1A', fontSize: 12, fontWeight: '800' },
});

export default FeaturedStrip;
