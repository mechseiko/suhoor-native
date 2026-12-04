import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { useLanguage } from '../context/LanguageContext';

/**
 * Live password rules.
 *
 * The form used to say "wrong password" only after submitting, which tells a
 * person nothing about which rule they missed. Each rule now ticks as it is met,
 * so the form is self-explaining while typing — and the same four rules are
 * enforced by validatePassword(), so the checklist cannot disagree with the
 * submit button.
 */
export const PASSWORD_RULES = [
  { key: 'length', labelKey: 'auth.ruleLength', label: 'At least 6 characters', test: (v) => v.length >= 6 },
  { key: 'uppercase', labelKey: 'auth.ruleUppercase', label: 'One uppercase letter', test: (v) => /[A-Z]/.test(v) },
  { key: 'lowercase', labelKey: 'auth.ruleLowercase', label: 'One lowercase letter', test: (v) => /[a-z]/.test(v) },
  { key: 'special', labelKey: 'auth.ruleSpecial', label: 'One special character', test: (v) => /[^A-Za-z0-9]/.test(v) },
];

export const passwordMeetsAllRules = (value) =>
  PASSWORD_RULES.every((rule) => rule.test(value || ''));

const PasswordChecklist = ({ value = '', showWhenEmpty = false }) => {
  const { t } = useLanguage();
  if (!showWhenEmpty && !value) return null;

  // i18next's second argument is an options object, not a default string, so the
  // fallback is resolved explicitly: a missing translation (or one that comes
  // back as the key itself) uses the English label.
  const labelFor = (rule) => {
    try {
      const translated = t(rule.labelKey);
      return translated && translated !== rule.labelKey ? translated : rule.label;
    } catch (e) {
      return rule.label;
    }
  };

  return (
    <View style={styles.wrap}>
      {PASSWORD_RULES.map((rule) => {
        const met = rule.test(value);
        return (
          <View key={rule.key} style={styles.row}>
            <Ionicons
              name={met ? 'checkmark-circle' : 'ellipse-outline'}
              size={14}
              color={met ? '#10B981' : '#9CA3AF'}
            />
            <Text style={[styles.label, met && styles.labelMet]}>{labelFor(rule)}</Text>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { marginTop: 8, rowGap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', columnGap: 6 },
  label: { fontSize: 12, color: '#6B7280' },
  labelMet: { color: '#059669' },
});

export default PasswordChecklist;
