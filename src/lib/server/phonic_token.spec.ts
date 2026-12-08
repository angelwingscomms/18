import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../routes/api/voice/phonic/key/+server';

const fetch = vi.hoisted(() => vi.fn());

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetch);
	fetch.mockResolvedValue(Response.json({ session_token: 'ph_session/test' }));
});

describe('free voice tokens', () => {
	it.each([null, { id: 'zero-balance-user' }])(
		'issues a token for user %j without charging',
		async (user) => {
			const key = vi.fn().mockResolvedValue(' private-key ');
			const response = await GET({
				locals: { user },
				platform: { env: { PHONIC: { get: key } } }
			} as unknown as Parameters<typeof GET>[0]);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ k: 'ph_session/test' });
			expect(response.headers.get('Cache-Control')).toBe('no-store');
			expect(fetch).toHaveBeenCalledWith(
				'https://api.phonic.ai/v1/auth/session_token',
				expect.objectContaining({
					method: 'POST',
					headers: expect.objectContaining({ Authorization: 'Bearer private-key' })
				})
			);
		}
	);

	it('supports the local development key binding', async () => {
		const response = await GET({
			platform: { env: { PHONIC: 'local-key' } }
		} as unknown as Parameters<typeof GET>[0]);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ k: 'ph_session/test' });
	});

	it('returns a private, bounded error on issuance failure', async () => {
		fetch.mockRejectedValue(new Error('upstream contains private-key'));
		const response = await GET({
			platform: { env: { PHONIC: 'private-key' } }
		} as unknown as Parameters<typeof GET>[0]);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ e: 'voice authentication unavailable' });
		expect(response.headers.get('Cache-Control')).toBe('no-store');
	});
});
