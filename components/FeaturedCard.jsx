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
import RenderHtml from 'react-native-render-html';

/**
 * Featured strip.
 *
 * Nothing here is hardcoded about what a card says. A card is:
 *   { badge?, title, body, imageUrl?, ctaLabel?, ctaUrl?, countdownTo?, afterText? }
 *
 * - `badge` is whatever label the admin types ("RAMADAN", "NEW", or nothing) â€”
 *   there is no built-in Ramadan card left in the app.
 * - `countdownTo` is a date. When set, the card shows a live D/H/M/S countdown
 *   to it and, once it arrives, `afterText` instead. No date, no countdown.
 * - `body` is HTML in the dashboard; on the phone it is shown as text.
 *
 * The whole section can be switched off from the dashboard, and cards only
 * appear inside their start/end window.
 */

const CARD_GAP = 12;
// One height for every card, so a row of them lines up whatever the content.
const CARD_HEIGHT = 158;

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

/** Live countdown to an arbitrary date, or `started` once it passes. */
const useCountdown = (targetMs, active) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active || !targetMs) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active, targetMs]);

  return useMemo(() => {
    if (!targetMs) return { started: false, d: '00', h: '00', m: '00', s: '00' };
    const diff = targetMs - now;
    if (diff <= 0) return { started: true, d: '00', h: '00', m: '00', s: '00' };
    const total = Math.floor(diff / 1000);
    return {
      started: false,
      d: pad2(total / 86400),
      h: pad2((total % 86400) / 3600),
      m: pad2((total % 3600) / 60),
      s: pad2(total % 60),
    };
  }, [now, targetMs]);
};

const CountdownTile = ({ value, label }) => (
  <View style={styles.tile}>
    <Text style={styles.tileValue}>{value}</Text>
    <Text style={styles.tileLabel}>{label}</Text>
  </View>
);

/**
 * Native countdown pills, used when a body contains `<countdown to="…" />`.
 *
 * The phone cannot run the <script> that makes HTML countdowns tick, so a marker
 * tag is rendered as real React instead: one input in the dashboard, a live
 * countdown on the device.
 */
const NativeCountdown = ({ target }) => {
  const targetMs = toMs(target);
  const countdown = useCountdown(targetMs, Boolean(targetMs));
  if (!targetMs) return null;

  return (
    <View style={styles.tiles}>
      <CountdownTile value={countdown.d} label="D" />
      <CountdownTile value={countdown.h} label="H" />
      <CountdownTile value={countdown.m} label="M" />
      <CountdownTile value={countdown.s} label="S" />
    </View>
  );
};

const htmlRenderers = {
  countdown: ({ tnode }) => <NativeCountdown target={tnode?.attributes?.to} />,
};
const FeaturedCardItem = ({ item, width }) => {
  // A countdown date always wins: the phone renders the ticking tiles natively,
  // because HTML <script> never runs inside RenderHtml.
  const htmlMode =
    item.layout === 'html' &&
    String(item.body || '').trim().length > 0 &&
    !toMs(item.countdownTo);
  const targetMs = toMs(item.countdownTo);
  const countdown = useCountdown(targetMs, Boolean(targetMs));
  const body = htmlToText(item.body);
  const badge = String(item.badge || '').trim();
  const height = CARD_HEIGHT;

  // "Body is the whole card": the admin's HTML *is* the design, so the app
  // renders it verbatim and adds no chrome of its own. Nothing is duplicated,
  // which is what happened when HTML was wrapped in the built-in card.
  if (htmlMode) {
    return (
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={() => {
          if (item.ctaUrl) Linking.openURL(item.ctaUrl).catch(() => {});
        }}
        style={[styles.card, { width, height }]}
      >
        {/* Backgrounds cannot be painted from inside HTML on a phone, so the
            Image field is drawn natively behind the markup. */}
        {item.imageUrl ? (
          <>
            <Image source={{ uri: item.imageUrl }} style={styles.image} resizeMode="cover" />
            <View style={styles.scrim} />
          </>
        ) : null}
        <View style={{ paddingHorizontal: 12, paddingVertical: 10, zIndex: 1 }}>
          <RenderHtml
            source={{ html: item.body }}
            contentWidth={width - 24}
            baseStyle={styles.htmlBase}
            renderers={htmlRenderers}
            tagsStyles={htmlTags}
          />
        </View>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={() => {
        if (item.ctaUrl) Linking.openURL(item.ctaUrl).catch(() => {});
      }}
      style={[styles.card, { width, height }]}
    >
      {item.imageUrl ? (
        <Image source={{ uri: item.imageUrl }} style={styles.image} resizeMode="cover" />
      ) : (
        <View style={[styles.image, styles.imageFallback]} />
      )}
      <View style={styles.scrim} />

      <View style={styles.content}>
        {badge ? (
          <View style={styles.pill}>
            <Text style={styles.pillText}>{badge}</Text>
          </View>
        ) : null}

        <Text style={styles.title} numberOfLines={2}>
          {item.title}
        </Text>

        {targetMs ? (
          countdown.started ? (
            item.afterText ? (
              <Text style={styles.startedText}>{item.afterText}</Text>
            ) : null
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
  const [pausedByUser, setPausedByUser] = useState(false);
  const scrollRef = useRef(null);
  const nextIndexRef = useRef(0);
  const { width } = useWindowDimensions();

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

  const now = Date.now();
  const live = items.filter((item) => isLive(item, now));
  // Every card is the full content width, like the other Home cards.
  const cardWidth = width - 32;

  // Auto-advance every 5s when there is more than one card; dragging pauses it.
  useEffect(() => {
    if (pausedByUser || live.length < 2) return undefined;
    const step = cardWidth + CARD_GAP;

    const id = setInterval(() => {
      nextIndexRef.current = (nextIndexRef.current + 1) % live.length;
      scrollRef.current?.scrollTo({ x: nextIndexRef.current * step, animated: true });
    }, 5000);

    return () => clearInterval(id);
  }, [pausedByUser, live.length, cardWidth]);

  if (!loaded) return null;
  if (config && config.enabled === false) return null;
  if (live.length === 0) return null;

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
          const step = cardWidth + CARD_GAP;
          nextIndexRef.current = Math.round(e.nativeEvent.contentOffset.x / step);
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

/**
 * Tag defaults for HTML cards, so an admin block reads well without writing any
 * CSS: white text on the dark card, sensible spacing, no default link blue.
 */
const htmlTags = {
  p: { marginTop: 0, marginBottom: 6 },
  div: { marginBottom: 4 },
  b: { fontWeight: '900' },
  strong: { fontWeight: '900' },
  a: { color: '#F9A826', textDecorationLine: 'none' },
  h1: { fontSize: 20, fontWeight: '900', marginTop: 0, marginBottom: 6 },
  h2: { fontSize: 18, fontWeight: '900', marginTop: 0, marginBottom: 6 },
  h3: { fontSize: 16, fontWeight: '800', marginTop: 0, marginBottom: 4 },
  li: { marginBottom: 2 },
};

const styles = StyleSheet.create({
  htmlBase: {
    color: '#FFFFFF',
    fontSize: 13,
    lineHeight: 18,
  },
  strip: { marginTop: 0, marginBottom: 8, marginHorizontal: -16 },
  card: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#0B0B1A',
    justifyContent: 'flex-end',
  },
  image: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  imageFallback: { backgroundColor: '#14122A' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(8, 6, 20, 0.55)' },
  content: { paddingHorizontal: 12, paddingTop: 0, paddingBottom: 10, rowGap: 4 },
  pill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#F9A826',
    backgroundColor: 'rgba(249, 168, 38, 0.12)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  pillText: { color: '#F9A826', fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
  title: { color: '#FFFFFF', fontSize: 19, fontWeight: '900', letterSpacing: 0.1 },
  body: { color: 'rgba(255,255,255,0.82)', fontSize: 11.5, lineHeight: 15 },
  tiles: { flexDirection: 'row', columnGap: 6, marginTop: 1 },
  tile: {
    minWidth: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(249, 168, 38, 0.45)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingVertical: 3,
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
    paddingVertical: 5,
    marginTop: 10,
  },
  ctaText: { color: '#0B0B1A', fontSize: 12, fontWeight: '800' },
});

export default FeaturedStrip;