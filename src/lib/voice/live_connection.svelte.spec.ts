import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceState } from './voice-state.svelte';

class FakeWebSocket {
	static instances: FakeWebSocket[] = [];
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSING = 2;
	static CLOSED = 3;
	readyState = FakeWebSocket.CONNECTING;
	sent: string[] = [];
	onopen: ((e: Event) => void) | null = null;
	onmessage: ((e: MessageEvent) => void) | null = null;
	onerror: (() => void) | null = null;
	onclose: ((e: CloseEvent) => void) | null = null;
	constructor(public url: string) {
		FakeWebSocket.instances.push(this);
	}
	send(data: string) {
		if (this.readyState !== FakeWebSocket.OPEN) throw new Error('socket not open');
		this.sent.push(data);
	}
	close() {
		this.readyState = FakeWebSocket.CLOSED;
	}
	open() {
		this.readyState = FakeWebSocket.OPEN;
		this.onopen?.(new Event('open'));
	}
	message(obj: unknown) {
		this.onmessage?.({ data: JSON.stringify(obj) } as MessageEvent);
	}
	last() {
		return JSON.parse(this.sent[this.sent.length - 1]);
	}
}

let dispose: () => void;
const sources: any[] = [];

function make() {
	let state!: VoiceState;
	dispose = $effect.root(() => {
		state = new VoiceState();
	});
	state.phonic_key = 'test-key';
	state.noise_suppression = false;
	state.live_wanted = true;
	vi.spyOn(state, 'load_thinking_sound').mockResolvedValue();
	return state;
}

function socket() {
	return FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
}

async function started() {
	await vi.waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
}

function setup() {
	const s = socket();
	s.open();
	s.message({ type: 'ready_to_start_conversation' });
	s.message({ type: 'conversation_created', conversation_id: 'conv_test' });
	return s;
}

beforeEach(() => {
	localStorage.clear();
	FakeWebSocket.instances = [];
	sources.length = 0;
	vi.stubGlobal('WebSocket', FakeWebSocket);
	vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockResolvedValue({
		getTracks: () => [{ stop: vi.fn() }]
	} as unknown as MediaStream);
	vi.stubGlobal(
		'AudioContext',
		class {
			currentTime = 0;
			destination = {};
			createGain() {
				return {
					connect: vi.fn(),
					disconnect: vi.fn(),
					gain: {
						value: 0,
						cancelScheduledValues: vi.fn(),
						setValueAtTime: vi.fn(),
						linearRampToValueAtTime: vi.fn()
					}
				};
			}
			createMediaStreamSource() {
				return { connect: vi.fn() };
			}
			createScriptProcessor() {
				return { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null };
			}
			createBuffer(_channels: number, length: number, rate: number) {
				return {
					duration: length / rate,
					getChannelData: () => new Float32Array(length)
				};
			}
			createBufferSource() {
				const source = { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), buffer: null, onended: null };
				sources.push(source);
				return source;
			}
			close() {
				return Promise.resolve();
			}
		}
	);
});

afterEach(() => {
	dispose?.();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('voice connection lifecycle', () => {
	it('waits for the Phonic setup handshake before greeting or sending audio', async () => {
		const v = make();
		const attempt = v.connectLive();
		await started();
		const s = socket();
		v.phonic_process_audio({} as AudioProcessingEvent);
		expect(v.recording).toBe(false);
		expect(s.sent).toHaveLength(0);
		s.open();
		s.message({ type: 'ready_to_start_conversation' });
		expect(s.last().type).toBe('config');
		expect(s.last().input_format).toBe('pcm_16000');
		s.message({ type: 'conversation_created', conversation_id: 'conv_test' });
		await attempt;
		expect(v.recording).toBe(true);
		const sent = s.sent.map((m) => JSON.parse(m));
		expect(sent[0]).toMatchObject({ type: 'config', welcome_message: 'Hello' });
		expect(sent[1]).toMatchObject({ type: 'add_system_message' });
		expect(sent[1].system_message).toContain('[STATE]');
	});

	it('stops authentication rejection immediately and closes the socket', async () => {
		const v = make();
		const attempt = v.connectLive();
		await started();
		const s = socket();
		s.open();
		s.readyState = FakeWebSocket.OPEN;
		s.onclose?.(new CloseEvent('close', { code: 1008, reason: 'invalid authentication' }));
		await attempt;
		expect(v.live_wanted).toBe(false);
		expect(v.recording).toBe(false);
		expect(v.connecting).toBe(false);
		expect(v.pending_reconnect).toBe(false);
		expect(v.phonic_live_mic_stream).toBeNull();
		expect(v.toasts.filter((t) => t.t === 'e')).toHaveLength(1);
	});

	it('settles a close after setup and starts reconnecting', async () => {
		const v = make();
		vi.spyOn(v, 'auto_reconnect').mockResolvedValue();
		const attempt = v.connectLive();
		await started();
		const s = setup();
		s.onclose?.(new CloseEvent('close', { code: 1006 }));
		await attempt;
		expect(v.connecting).toBe(false);
		expect(v.recording).toBe(false);
		expect(v.auto_reconnect).toHaveBeenCalledOnce();
	});

	it('blocks every send while the socket is closing', async () => {
		const v = make();
		const attempt = v.connectLive();
		await started();
		const s = setup();
		await attempt;
		s.sent = [];
		s.readyState = FakeWebSocket.CLOSING;
		v.phonic_process_audio({} as AudioProcessingEvent);
		v.toggle_quiet_mode();
		v.send_phonic_tool_response({ type: 'tool_call_output' });
		v.push_staleness_notice(v.active_note!);
		await v.sendChatMessage('hello');
		expect(v.phonic_live_can_send()).toBe(false);
		expect(s.sent).toHaveLength(0);
	});

	it('bounds a connection attempt before the setup handshake', async () => {
		const v = make();
		vi.spyOn(v, 'auto_reconnect').mockResolvedValue();
		vi.useFakeTimers();
		const attempt = v.connectLive();
		await started();
		await vi.advanceTimersByTimeAsync(15000);
		await attempt;
		expect(v.connecting).toBe(false);
		expect(v.recording).toBe(false);
		expect(v.auto_reconnect).toHaveBeenCalledOnce();
	});

	it('exhausts transient retries even when every transport opens', async () => {
		const v = make();
		vi.spyOn(v, 'add_toast');
		vi.useFakeTimers();
		v.trigger_reconnect();
		await started();
		for (let i = 0; i < 8; i++) {
			const s = socket();
			if (!s) break;
			s.open();
			s.onclose?.(new CloseEvent('close', { code: 1006 }));
			await vi.advanceTimersByTimeAsync(10000);
		}
		expect(v.live_wanted).toBe(false);
		expect(v.reconnecting).toBe(false);
		expect(v.add_toast).toHaveBeenCalledWith('voice dropped — tap the mic to retry', 'e');
	});

	it('cannot restart an old retry after a manual stop and new start', async () => {
		const v = make();
		v.fail_streak = 1;
		vi.useFakeTimers();
		v.trigger_reconnect();
		expect(v.reconnecting).toBe(true);
		v.cleanup();
		v.live_wanted = true;
		v.phonic_live_closing = false;
		v.reconnecting = true;
		await vi.advanceTimersByTimeAsync(400);
		expect(FakeWebSocket.instances).toHaveLength(0);
		expect(v.reconnecting).toBe(true);
	});

	it('schedules audio chunks back to back without gaps', async () => {
		const v = make();
		const attempt = v.connectLive();
		await started();
		const s = setup();
		await attempt;
		const samples = 480;
		const pcm = new Int16Array(samples);
		const audio = btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)));
		s.message({ type: 'audio_chunk', audio, text: 'hi' });
		s.message({ type: 'audio_chunk', audio, text: '' });
		expect(sources).toHaveLength(2);
		expect(sources[1].start.mock.calls[0][0] - sources[0].start.mock.calls[0][0]).toBeCloseTo(
			samples / 24000,
			5
		);
	});

	it('merges streamed user transcript deltas into one message per turn', async () => {
		const v = make();
		const attempt = v.connectLive();
		await started();
		const s = setup();
		await attempt;
		s.message({ type: 'user_started_speaking' });
		s.message({ type: 'input_text', text: 'What' });
		s.message({ type: 'input_text', text: 'do' });
		s.message({ type: 'input_text', text: 'you' });
		s.message({ type: 'input_text', text: 'think?' });
		s.message({ type: 'user_finished_speaking' });
		s.message({ type: 'input_text', text: 'Really?' });
		expect(v.chat_messages).toEqual([{ role: 'user', content: 'What do you think? Really?' }]);
		s.message({ type: 'assistant_started_speaking' });
		s.message({ type: 'user_started_speaking' });
		s.message({ type: 'input_text', text: 'Next' });
		expect(v.chat_messages.at(-1)).toEqual({ role: 'user', content: 'Next' });
	});

	it('uses groq text chat when voice is off', async () => {
		const v = make();
		v.live_wanted = false;
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ t: 'groq hi' }));
		await v.sendChatMessage('hello');
		expect(v.chat_messages).toEqual([
			{ role: 'user', content: 'hello' },
			{ role: 'assistant', content: 'groq hi' }
		]);
		const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
			string,
			RequestInit
		];
		expect(url).toBe('/api/chat');
		expect(JSON.parse(init.body as string).m.at(-1)).toEqual({ role: 'user', content: 'hello' });
	});

	it('ends a failed token request without opening a socket', async () => {
		const v = make();
		v.phonic_key = '';
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			Response.json({ e: 'voice authentication unavailable' }, { status: 503 })
		);
		await v.connectLive();
		expect(FakeWebSocket.instances).toHaveLength(0);
		expect(v.live_wanted).toBe(false);
		expect(v.phonic_live_mic_stream).toBeNull();
		expect(v.toasts.filter((t) => t.t === 'e')).toHaveLength(1);
	});

	it('keeps config.system_prompt static with no volatile note state and sends initial state via add_system_message', async () => {
		const v = make();
		v.add_note('SecretGroceryList', 'avocados and oat milk');
		const attempt = v.connectLive();
		await started();
		const s = setup();
		await attempt;
		const sent = s.sent.map((m) => JSON.parse(m));
		const cfg = sent.find((m) => m.type === 'config');
		expect(cfg.system_prompt).not.toContain('SecretGroceryList');
		expect(cfg.system_prompt).not.toContain('avocados and oat milk');
		expect(cfg.system_prompt).not.toContain('[NOTES]');
		const stateMsg = sent.find((m) => m.type === 'add_system_message');
		expect(stateMsg).toBeDefined();
		expect(stateMsg.system_message).toContain('SecretGroceryList');
		expect(sent.some((m) => m.type === 'generate_reply' || 'user_message' in m)).toBe(false);
	});

	it('pushes debounced, deduplicated add_system_message on mid-call note changes and cleans up on disconnect', async () => {
		vi.useFakeTimers();
		const v = make();
		const attempt = v.connectLive();
		await started();
		const s = setup();
		await attempt;
		s.sent = [];

		// Rapid burst of edits should coalesce into a single debounced add_system_message
		v.add_note('MidCallNote', 'line 1');
		v.rename_note('MidCallRenamed');
		await vi.advanceTimersByTimeAsync(250);
		expect(s.sent).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(300);
		const updates = s.sent.map((m) => JSON.parse(m)).filter((m) => m.type === 'add_system_message');
		expect(updates).toHaveLength(1);
		expect(updates[0].system_message).toContain('MidCallRenamed');

		// No-op re-trigger is deduplicated
		v.schedule_state_snapshot();
		await vi.advanceTimersByTimeAsync(600);
		expect(s.sent).toHaveLength(1);

		// Pending timer is cleaned up on disconnect
		v.add_note('AfterDisconnect', 'body');
		v.cleanup();
		await vi.advanceTimersByTimeAsync(600);
		expect(s.sent).toHaveLength(1);
	});

	it('caps tool_call_output at 14,000 chars with truncated and total_length metadata', async () => {
		const v = make();
		const big = 'A'.repeat(16500);
		v.write_note(big, undefined, true);
		const attempt = v.connectLive();
		await started();
		const s = setup();
		await attempt;
		s.sent = [];

		s.message({
			type: 'tool_call',
			tool_call_id: 'tc_big',
			tool_name: 'read_note',
			parameters: {}
		});
		await vi.waitFor(() => expect(s.sent.length).toBeGreaterThan(0));
		const out = JSON.parse(s.sent[0]);
		expect(out.type).toBe('tool_call_output');
		expect(out.tool_call_id).toBe('tc_big');
		expect(out.output.result.length).toBeLessThanOrEqual(14000);
		expect(out.output.truncated).toBe(true);
		expect(out.output.total_length).toBeGreaterThan(16500);
	});
});
