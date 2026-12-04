import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';

/**
 * Catches a render error anywhere below it and shows it on screen.
 *
 * A release build that throws during render kills the process, which is what
 * "the app crashed on signup" looks like from the outside: no message, no stack,
 * nothing to send. This turns that into a readable card — the error and the
 * component stack — so the next report contains the actual fault instead of a
 * description of the symptom.
 */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, info: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    this.setState({ info });
    console.error('Render error caught by boundary:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <View style={styles.wrap}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.subtitle}>
            The screen failed to render. This message exists so the problem can be reported instead of guessed at.
          </Text>

          <Text style={styles.label}>Error</Text>
          <Text style={styles.mono}>{String(this.state.error?.message || this.state.error)}</Text>

          {this.state.info?.componentStack ? (
            <>
              <Text style={styles.label}>Where</Text>
              <Text style={styles.mono}>{this.state.info.componentStack.trim().slice(0, 1200)}</Text>
            </>
          ) : null}

          <TouchableOpacity
            style={styles.button}
            onPress={() => this.setState({ error: null, info: null })}
          >
            <Text style={styles.buttonText}>Try again</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#150C33' },
  scroll: { padding: 20, paddingTop: 64, rowGap: 10 },
  title: { color: '#FFFFFF', fontSize: 22, fontWeight: '800' },
  subtitle: { color: 'rgba(255,255,255,0.75)', fontSize: 13, lineHeight: 19, marginBottom: 8 },
  label: { color: '#F9A826', fontSize: 12, fontWeight: '800', letterSpacing: 0.6, marginTop: 8 },
  mono: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 17,
    fontFamily: 'monospace',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 10,
    padding: 12,
  },
  button: {
    marginTop: 18,
    alignSelf: 'flex-start',
    backgroundColor: '#F9A826',
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  buttonText: { color: '#150C33', fontWeight: '800' },
});

export default ErrorBoundary;
