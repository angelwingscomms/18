const STORE_ID = '45748cb1c67946df943075fa14cb8815';

const secret = (secretName: string) => ({
	type: 'secrets-store-secret' as const,
	storeId: STORE_ID,
	secretName
});

export default {
	worker: {
		name: '18',
		compatibilityDate: '2026-07-05',
		compatibilityFlags: ['nodejs_als', 'nodejs_compat'],
		env: {
			ASSETS: { type: 'assets' as const },
			PHONIC: secret('PHONIC'),
			EXA_API_KEY: secret('EXA_API_KEY'),
			QDRANT_URL: secret('QDRANT_URL'),
			QDRANT_KEY: secret('QDRANT_KEY'),
			VOXELL_KEY: secret('VOXELL_KEY'),
			GOOGLE_ID: secret('GOOGLE_ID'),
			GOOGLE_SECRET: secret('GOOGLE_SECRET'),
			SECRET: secret('SECRET'),
			PAYSTACK_TEST: secret('PAYSTACK_TEST'),
			PAYSTACK_SECRET_KEY_TEST: secret('PAYSTACK_SECRET_KEY_TEST'),
			PAYSTACK_SECRET_KEY_LIVE: secret('PAYSTACK_SECRET_KEY_LIVE'),
			TOKEN_RATE: secret('TOKEN_RATE'),
			GROQ: secret('GROQ')
		}
	}
};
