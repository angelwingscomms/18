export type ChatMsg = { role: 'user' | 'assistant'; content: string; images?: string[] };

export interface Chat {
	i: string;
	t: string;
	m: ChatMsg[];
	u: number;
	d?: 0 | 1;
}

export interface ChatSummary {
	i: string;
	t: string;
	u: number;
	preview: string;
}

export interface Note {
	i: string;
	n: string;
	t: string;
	b: string;
	u: number;
}

export const model_options = [
	{
		v: 'phonic-1.1',
		l: 'Phonic-1.1',
		d: 'Latest speech-to-speech model for agentic voice tasks'
	},
	{ v: 'phonic-1', l: 'Phonic-1', d: 'Speech-to-speech model for agentic voice tasks' },
	{ v: 'phonic-0.5', l: 'Phonic-0.5', d: 'Faster, lower-cost voice model' }
];

export const voice_options = [
	{ v: 'sabrina', l: 'Sabrina', d: 'Cheerful, expressive, polished' },
	{ v: 'grant', l: 'Grant', d: 'Chill, casual, friendly' },
	{ v: 'sandeep', l: 'Sandeep', d: 'Subdued, monotone, serious' },
	{ v: 'landon', l: 'Landon', d: 'Confident, firm, deep' },
	{ v: 'shelby', l: 'Shelby', d: 'Friendly, reassuring, twangy' },
	{ v: 'mason', l: 'Mason', d: 'Casual, patient, mellow' },
	{ v: 'virginia', l: 'Virginia', d: 'Approachable, empathetic, friendly' },
	{ v: 'eleanor', l: 'Eleanor', d: 'Grounded, patient, reassuring' },
	{ v: 'gabrielle', l: 'Gabrielle', d: 'Calm, reassuring, velvety' },
	{ v: 'paula', l: 'Paula', d: 'Approachable, grounded, smooth' },
	{ v: 'nolan', l: 'Nolan', d: 'Confident, direct, professional' },
	{ v: 'roberto', l: 'Roberto', d: 'Casual, confident, suave' },
	{ v: 'hikari', l: 'Hikari', d: 'Upbeat, soft-spoken, light' },
	{ v: 'tomoya', l: 'Tomoya', d: 'Steady, gravelly, patient' },
	{ v: 'eloise', l: 'Eloise', d: 'Bright, confident, polished' },
	{ v: 'jerome', l: 'Jerome', d: 'Cheerful, expressive, professional' },
	{ v: 'daniela', l: 'Daniela', d: 'Bright, confident, precise' },
	{ v: 'juliana', l: 'Juliana', d: 'Calm, friendly, smooth' },
	{ v: 'valeria', l: 'Valeria', d: 'Cheerful, direct, polished' },
	{ v: 'eduardo', l: 'Eduardo', d: 'Approachable, patient, serious' },
	{ v: 'henri', l: 'Henri', d: 'Deliberate, firm, flat' },
	{ v: 'kourtney', l: 'Kourtney', d: 'Clear, friendly, upbeat' },
	{ v: 'kaspar', l: 'Kaspar', d: 'Patient, reassuring, chill' },
	{ v: 'mei', l: 'Mei', d: 'Clear, patient, upbeat' },
	{ v: 'stella', l: 'Stella', d: 'Bright, clear, high-pitched' },
	{ v: 'karoline', l: 'Karoline', d: 'Crisp, direct, grounded' },
	{ v: 'amelia', l: 'Amelia', d: 'Cultured, monotone, professional' },
	{ v: 'william', l: 'William', d: 'Confident, brisk, monotone' },
	{ v: 'joon', l: 'Joon', d: 'Grounded, approachable, patient' },
	{ v: 'hana', l: 'Hana', d: 'Calm, light, smooth' },
	{ v: 'mia', l: 'Mia', d: 'Chill, friendly, twangy' },
	{ v: 'derek', l: 'Derek', d: 'Confident, deep, serious' },
	{ v: 'divya', l: 'Divya', d: 'Cheerful, clear, precise' },
	{ v: 'alice', l: 'Alice', d: 'Peaceful, mellow, approachable' },
	{ v: 'isabella', l: 'Isabella', d: 'Expressive, calm, measured' },
	{ v: 'karin', l: 'Karin', d: 'Direct, friendly, steady' },
	{ v: 'martina', l: 'Martina', d: 'Breathy, calm, patient' },
	{ v: 'phillip', l: 'Phillip', d: 'Empathetic, professional, friendly' },
	{ v: 'jackson', l: 'Jackson', d: 'Gravelly, confident, chill' },
	{ v: 'gina', l: 'Gina', d: 'Bright, cheerful, smooth' },
	{ v: 'michelle', l: 'Michelle', d: 'Deep, serious, measured' },
	{ v: 'darawat', l: 'Darawat', d: 'Approachable, confident, professional' }
];
