import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  Linking,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { collection, getDocs, query, orderBy, doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { AppState } from 'react-native';

/**
 * Featured strip.
 *
 * Every card comes from the `featured` collection — nothing is hardcoded, so the
 * strip is entirely managed from the admin dashboard: publish a card, edit it,
 * set its date window, or switch the whole section off.
 *
 * `app_config/featured` holds `{ enabled, title }`. When that document is
 * missing the strip is on by default, because a fresh project should show the
 * cards it has; when it exists, `enabled: false` hides the section completely.
 *
 * There is no "Featured" label on the cards themselves: the content is the
 * label.
 */

const CARD_WIDTH = 268;
const CARD_HEIGHT = 168;

/** Strips HTML so an admin-authored body can be shown as text natively. */
const htmlToText = (html) =>
  String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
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

const FeaturedCardItem = ({ item, onPress }) => {
  const body = htmlToText(item.body);

  return (
    <TouchableOpacity activeOpacity={0.9} onPress={onPress} style={styles.card}>
      {item.imageUrl ? (
        <Image source={{ uri: item.imageUrl }} style={styles.image} resizeMode="cover" />
      ) : (
        <View style={[styles.image, styles.imageFallback]} />
      )}
      <View style={styles.scrim} />
      <View style={styles.cardText}>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {item.title}
        </Text>
        {body ? (
          <Text style={styles.cardBody} numberOfLines={2}>
            {body}
          </Text>
        ) : null}
        {item.ctaLabel ? <Text style={styles.cardCta}>{item.ctaLabel} ›</Text> : null}
      </View>
    </TouchableOpacity>
  );
};

const FeaturedStrip = () => {
  const [items, setItems] = useState([]);
  const [config, setConfig] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const { width } = useWindowDimensions();

  /**
   * Refetch when the app comes back to the foreground.
   *
   * This used to run once at mount and never again, so a card published while
   * the app was open never appeared — pull-to-refresh refreshes the dashboard
   * stats, not this list — and a user had to force-stop the app to see it.
   */
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setRefreshTick((t) => t + 1);
    });
    return () => sub?.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      // Section config and cards are independent: a failed config read must not
      // hide cards that are perfectly publishable.
      try {
        const configSnap = await getDoc(doc(db, 'app_config', 'featured'));
        if (!cancelled) setConfig(configSnap.exists() ? configSnap.data() : null);
      } catch (e) {
        // No config document: treat as enabled.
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

  return (
    <View style={styles.strip}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={CARD_WIDTH + 12}
        decelerationRate="fast"
        contentContainerStyle={{ paddingHorizontal: 16, columnGap: 12 }}
        style={{ width }}
      >
        {live.map((item) => (
          <FeaturedCardItem
            key={item.id}
            item={item}
            onPress={() => {
              if (item.ctaUrl) Linking.openURL(item.ctaUrl).catch(() => {});
            }}
          />
        ))}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  strip: { marginBottom: 16, marginHorizontal: -16 },
  card: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#150C33',
  },
  image: { ...StyleSheet.absoluteFillObject, width: CARD_WIDTH, height: CARD_HEIGHT },
  imageFallback: { backgroundColor: '#241A54' },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10, 8, 24, 0.42)',
  },
  cardText: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 12,
  },
  cardTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  cardBody: { color: 'rgba(255,255,255,0.84)', fontSize: 11.5, lineHeight: 16, marginTop: 4 },
  cardCta: { color: '#F9A826', fontSize: 12, fontWeight: '800', marginTop: 6 },
});

export default FeaturedStrip;
