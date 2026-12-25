import { describe, expect, it, vi } from 'vitest'

const resetPasswordForEmail = vi.fn(async () => ({ data: {}, error: null }))

vi.mock('./supabaseConfig', () => ({
  isSupabaseConfigured: () => true,
  getSupabaseClient: () => ({ auth: { resetPasswordForEmail } }),
}))

describe('password reset request', () => {
  it('sends the tidied address with a link back to the reset page', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://highmast.redreach.ae' } })
    const { authApi } = await import('./authApi')
    const result = await authApi.requestPasswordReset?.('  Person@RedReach.ae ')
    expect(result).toEqual({ error: null })
    expect(resetPasswordForEmail).toHaveBeenCalledWith('person@redreach.ae', {
      redirectTo: `https://highmast.redreach.ae${import.meta.env.BASE_URL}reset-password`,
    })
  })
})
