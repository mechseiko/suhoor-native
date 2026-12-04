/**
 * In-app notification bus.
 *
 * `presentNotification` only posts to the system tray — the lock screen tells a
 * user they crossed a milestone, but with the app open there was nothing to see.
 * This bus carries the same event to a banner rendered inside the app, so a
 * badge or a level-up is visible where the user actually is.
 */
const listeners = new Set()

export const publishInAppNotification = (payload) => {
  if (!payload) return
  for (const listener of listeners) {
    try {
      listener(payload)
    } catch (e) {
      console.warn('In-app notification listener failed:', e)
    }
  }
}

export const subscribeInAppNotification = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export default { publishInAppNotification, subscribeInAppNotification }
