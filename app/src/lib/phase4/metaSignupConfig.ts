/**
 * Public (not secret) Meta Embedded Signup settings, from the Vite build.
 * The app secret and every token stay on the server (Edge Function secrets).
 */
export const META_APP_ID = (import.meta.env.VITE_META_APP_ID as string | undefined) || ''
export const META_SIGNUP_CONFIG_ID = (import.meta.env.VITE_META_EMBEDDED_SIGNUP_CONFIG_ID as string | undefined) || ''
export const META_GRAPH_VERSION = ((import.meta.env.VITE_META_GRAPH_VERSION as string | undefined) || 'v23.0').replace(/[^v0-9.]/g, '')

/** True when the public Embedded Signup settings are present in this build. */
export function embeddedSignupConfigured(): boolean {
  return /^[0-9]{5,30}$/.test(META_APP_ID) && /^[0-9]{5,30}$/.test(META_SIGNUP_CONFIG_ID)
}
