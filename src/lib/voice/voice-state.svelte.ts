import { browser } from '$app/environment';
import { getContext, setContext, untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { cap_tool_output, get_phonic_tools, tool_handlers } from './phonic-live-dispatcher';
import type { Chat, ChatMsg, Note } from './types';
import { apply_edit, apply_note_edit, type NoteEditOptions } from './note_edit';
import { reconcile_note, reconcile_tombstone } from './note_sync';
import { play } from 'cuelume';
import { model_options, voice_options } from './types';

function new_note_id() {
	return crypto.randomUUID();
}

function load_chats_local(): Record<string, Chat> {
	if (!browser) return {};
	try {
		const raw = localStorage.getItem('chats_local');
		if (!raw) return {};
		return JSON.parse(raw) as Record<string, Chat>;
	} catch {
		return {};
	}
}

function load_notes(): Record<string, Note> {
	if (!browser) return {};
	try {
		const raw = localStorage.getItem('notes');
		if (!raw) return {};
		const data = JSON.parse(raw);
		if (Array.isArray(data)) {
			const dict: Record<string, Note> = {};
			for (const n of data) {
				if (!n || typeof n !== 'object') continue;
				let id = n.i;
				if (!id) {
					if ('id' in n) id = (n as any).id;
					else id = new_note_id();
				}
				dict[id] = {
					i: id,
					n: n.n || '',
					t: n.t || n.title || 'Note',
					b: n.b || (n as any).content || '',
					u: n.u || Date.now()
				};
			}
			localStorage.setItem('notes', JSON.stringify(dict));
			return dict;
		}
		const dict = data as Record<string, Note>;
		for (const id of Object.keys(dict)) {
			if (!dict[id].n) dict[id].n = '';
			if (!dict[id].u) dict[id].u = Date.now();
		}
		return dict;
	} catch {
		return {};
	}
}

const SYS = `You are a helpful voice assistant. Keep responses extremely short — 1-3 sentences. Plain language, like talking to a friend. When the conversation starts, greet the user.

You have a tool called exa_search that searches the web. Only use exa_search when the user specifically asks you to search the web. Do not search on your own initiative.
You also have a tool called fetch_page that fetches and reads the content of a specific URL. Use it when the user gives you a URL and asks you to read, summarize, or analyze its content. You can paginate through long pages using offset/limit.

You also have a tool called clear_chat that clears all chat messages. Before calling clear_chat, you must ask the user for confirmation. Only proceed if the user explicitly confirms.

You have note tools for working with the user's notes. Notes are identified by short handles like "n1", "n2" — never invent or guess a handle, use exactly what manage_notes(list), read_note, search_notes, or the live [STATE] system messages give you. Live note/page state updates arrive as system messages whenever the user switches or modifies notes. Always call read_note to inspect exact live content before editing a note. Tools: read_note, edit_note (supports non-destructive modes "append", "prepend", and "patch" with find/replace or after/before insert, plus guarded "replace" requiring force=true on non-empty notes), write_note (replace a note's entire content — guarded: requires force=true on non-empty notes), insert_note (insert text after a given line number), search_notes (semantic search across all the user's notes), and manage_notes for list/create/delete/rename/focus. Always refer to a note by its title when talking to the user, never by its handle or id.

The user can type messages to you as well as talk. Reply to typed messages normally.

You have three tools for controlling this conversation, and they mean different things — do not confuse them:
- stay_quiet: mute your voice and hide your chat replies, but keep listening and keep working normally, including calling tools. Call this when the user says things like "stay quiet", "stop talking", "shush", "quiet down", or otherwise wants a break from hearing/seeing you but not from you listening. While quiet mode is active you must say nothing out loud and send no chat text at all, until resume_talking is called — this is enforced by muting your speaker as a backstop, but you should still behave as if fully silent.
- resume_talking: unmute your voice and start replying normally again. Call this when the user asks you to resume, unmute, stop being quiet, or calls your name / addresses you directly (e.g. "Phonic", "hey chat", "hey live", "live", "chat") while quiet mode is active.
- end_chat: actually end the conversation and disconnect. Call this only when the user clearly wants to end the session for good (e.g. "end chat", "hang up", "disconnect", "we're done"), never just because they want quiet. After end_chat the user must manually reconnect to talk to you again.
If you receive a message beginning with "quiet mode on", the user manually muted you from the UI — behave exactly as if you had just called stay_quiet.`;
const KEY = Symbol('voice');

function stored_option(key: string, options: { v: string }[], fallback: string): string {
	if (!browser) return fallback;
	const v = localStorage.getItem(key);
	return v && options.some((o) => o.v === v) ? v : fallback;
}

function stored_model(): string {
	if (!browser) return model_options[0].v;
	const v = localStorage.getItem('model');
	if (v === 'phonic-1' && !localStorage.getItem('model_v1_1_migrated')) {
		localStorage.setItem('model_v1_1_migrated', '1');
		return model_options[0].v;
	}
	return v && model_options.some((o) => o.v === v) ? v : model_options[0].v;
}

export function set_voice_state(state: VoiceState) {
	setContext(KEY, state);
}

export function get_voice_state(): VoiceState {
	return getContext(KEY)!;
}

export class VoiceState {
	recording = $state(false);
	voice_muted = $state(false);
	quiet_mode = $state(false);
	pending_quiet = false;
	audio_muted = $state(false);
	note_dictating = $state(false);
	note_dictation_media_recorder: MediaRecorder | null = null;
	note_dictation_chunks: Blob[] = [];
	note_dictation_mic_stream: MediaStream | null = null;
	note_dictation_cursor = 0;
	phonic_live_session: any = null;
	phonic_live_audio_ctx: AudioContext | null = null;
	phonic_live_audio_gain: GainNode | null = null;
	phonic_live_voice_gain: GainNode | null = null;
	phonic_live_mic_stream: MediaStream | null = null;
	phonic_live_processor: ScriptProcessorNode | null = null;
	phonic_live_audio_sources: AudioBufferSourceNode[] = [];
	phonic_live_next_play_time = 0;

	pending_clear = $state(false);
	pending_images = $state<string[]>([]);

	phonic_live_healthy = false;
	phonic_live_closing = false;
	connecting = $state(false);
	tool_call_pending = false;
	goaway_received = false;
	reconnecting = $state(false);
	live_wanted = false;
	pending_reconnect = false;
	session_gen = 0;
	applied_live_cfg = '';
	last_open_at = 0;
	fail_streak = 0;
	reconnect_gen = 0;
	cancel_live_connect: (() => void) | null = null;
	prompt_reconnect_timer: ReturnType<typeof setTimeout> | null = null;
	session_resumption_handle: string | null = null;
	_user_id = '';

	rnnoise_node: AudioWorkletNode | null = null;

	chat_messages = $state<ChatMsg[]>([]);
	chat_queue = $state<{ text: string }[]>([]);
	chats = $state<Record<string, Chat>>(load_chats_local());
	active_chat_id = $state(browser ? localStorage.getItem('active_chat_id_chat') || '' : '');
	chats_loaded = $state(false);
	chat_search_q = $state('');
	chat_search_hits = $state<any[]>([]);
	_chat_save_timer: ReturnType<typeof setTimeout> | null = null;
	chat_loading = $state(false);
	chat_abort: AbortController | null = null;
	chat_input = $state('');
	chat_body: HTMLDivElement | null = null;
	chat_input_ref: HTMLTextAreaElement | null = null;

	output_turn_active = false;
	user_turn_index: number | null = null;
	suppress_input_text: string | null = null;

	model = $state(stored_model());
	voice_name = $state(stored_option('voice_name', voice_options, 'sabrina'));
	noise_suppression = $state(browser && localStorage.getItem('noise_suppression') !== 'false');
	voice_gain = $state(browser ? parseFloat(localStorage.getItem('voice_gain') ?? '1') : 1);
	quiet = $state(browser && localStorage.getItem('quiet') === 'true');
	use_tab = $state(browser && localStorage.getItem('use_tab') === 'true');
	fold_lines = $state(browser && localStorage.getItem('fold_lines') !== 'false');
	tab_size = $state(browser ? parseInt(localStorage.getItem('tab_size') ?? '1', 10) || 1 : 1);
	phonic_key = $state((browser && localStorage.getItem('phonic_key')) || '');
	exa_key = $state((browser && localStorage.getItem('exa_key')) || '');
	openrouter_key = $state((browser && localStorage.getItem('openrouter_key')) || '');
	groq_key = $state((browser && localStorage.getItem('groq_key')) || '');

	system_prompt = $state((browser && localStorage.getItem('system_prompt')) || '');
	notes = $state<Record<string, Note>>(load_notes());
	active_note_id = $state(browser ? localStorage.getItem('active_note_id') || '' : '');
	open_note_ids = $state<string[]>([]);
	note_seq = 1;
	_sync_timers: SvelteMap<string, ReturnType<typeof setTimeout>> = new SvelteMap();
	_state_push_timer: ReturnType<typeof setTimeout> | null = null;
	_last_pushed_state_key = '';
	ai_edit_signal = $state<{ note_id: string; line: number; token: number } | null>(null);
	_ai_edit_token = 0;

	get active_note(): Note | undefined {
		return this.notes[this.active_note_id];
	}

	get note_content(): string {
		return this.active_note?.b ?? '';
	}

	set note_content(val: string) {
		const n = this.active_note;
		if (n) {
			n.b = val;
			n.u = Date.now();
			this.notes = { ...this.notes };
			this.schedule_note_sync(n);
		}
	}

	show_voice_menu = $state(false);
	show_model_menu = $state(false);

	// ENTRANMENT - BINAURAL FREQUENCY
	binaural_playing = $state(false);
	binaural_volume = $state(
		browser ? parseFloat(localStorage.getItem('binaural_volume') ?? '0.3') : 0.3
	);
	show_binaural_settings = $state(false);

	toasts = $state<{ id: number; msg: string; t: string }[]>([]);
	toast_id = $state(0);

	constructor() {
		if (browser) {
			document.addEventListener('keydown', (e: KeyboardEvent) => {
				if (e.code === 'MediaPlayPause') {
					e.preventDefault();
					this.toggleMicMute();
				}
			});
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'visible') this.sync_from_qdrant();
			});
		}
		if (Object.keys(this.notes).length === 0) {
			const i = new_note_id();
			this.notes = { [i]: { i, n: 'n1', t: 'Note', b: '', u: Date.now() } };
		}
		let max_seq = 0;
		for (const note of Object.values(this.notes)) {
			const m = /^n(\d+)$/.exec(note.n || '');
			if (m) max_seq = Math.max(max_seq, parseInt(m[1], 10));
		}
		this.note_seq = max_seq + 1;
		for (const note of Object.values(this.notes)) {
			if (!note.n) note.n = this.new_note_handle();
		}
		if (!this.active_note_id || !this.notes[this.active_note_id]) {
			this.active_note_id = Object.values(this.notes)[0].i;
		}
		const stored_open = browser ? localStorage.getItem('open_note_ids') : null;
		this.open_note_ids = stored_open
			? stored_open.split(',').filter(Boolean)
			: Object.keys(this.notes);
		$effect(() => {
			return () => {
				this.cleanup();
			};
		});
		$effect(() => {
			if (browser) localStorage.setItem('model', this.model);
		});
		$effect(() => {
			if (browser) localStorage.setItem('voice_name', this.voice_name);
		});
		$effect(() => {
			if (browser) localStorage.setItem('noise_suppression', String(this.noise_suppression));
		});
		$effect(() => {
			if (browser) localStorage.setItem('voice_gain', String(this.voice_gain));
		});
		$effect(() => {
			if (browser) localStorage.setItem('quiet', String(this.quiet));
		});
		$effect(() => {
			if (browser) localStorage.setItem('use_tab', String(this.use_tab));
		});
		$effect(() => {
			if (browser) localStorage.setItem('fold_lines', String(this.fold_lines));
		});
		$effect(() => {
			if (browser) localStorage.setItem('tab_size', String(this.tab_size));
		});
		$effect(() => {
			if (browser) localStorage.setItem('phonic_key', this.phonic_key);
		});
		$effect(() => {
			if (browser) localStorage.setItem('exa_key', this.exa_key);
		});
		$effect(() => {
			if (browser) localStorage.setItem('openrouter_key', this.openrouter_key);
		});

		$effect(() => {
			if (browser) localStorage.setItem('system_prompt', this.system_prompt);
		});
		$effect(() => {
			if (browser) localStorage.setItem('groq_key', this.groq_key);
		});
		$effect(() => {
			const cfg = this.live_cfg();
			const applied = untrack(() => this.applied_live_cfg);
			if (this.prompt_reconnect_timer) {
				clearTimeout(this.prompt_reconnect_timer);
				this.prompt_reconnect_timer = null;
			}
			if (!applied || cfg === applied) return;
			this.prompt_reconnect_timer = setTimeout(() => {
				this.prompt_reconnect_timer = null;
				if (!this.live_wanted) return;
				if (cfg !== this.applied_live_cfg) this.trigger_reconnect();
			}, 1200);
		});
		$effect(() => {
			if (browser) localStorage.setItem('notes', JSON.stringify(this.notes));
		});
		$effect(() => {
			if (browser) localStorage.setItem('active_note_id', this.active_note_id);
		});
		$effect(() => {
			if (browser) localStorage.setItem('open_note_ids', this.open_note_ids.join(','));
		});
		$effect(() => {
			const key = this.state_snapshot_key();
			if (untrack(() => this.phonic_live_can_send())) {
				untrack(() => this.schedule_state_snapshot(key));
			}
		});
		$effect(() => {
			if (browser) localStorage.setItem('binaural_volume', String(this.binaural_volume));
		});
		$effect(() => {
			const g = this.voice_gain;
			if (this.phonic_live_voice_gain) {
				this.phonic_live_voice_gain.gain.value = g;
			}
		});
		$effect(() => {
			const el = this.chat_body;
			if (!el) return;
			this.chat_messages.length;
			this.chat_queue.length;
			requestAnimationFrame(() => {
				el.scrollTop = el.scrollHeight;
			});
		});
		$effect(() => {
			if (browser) localStorage.setItem('active_chat_id_chat', this.active_chat_id);
		});
		$effect(() => {
			if (browser) localStorage.setItem('chats_local', JSON.stringify(this.chats));
		});
		$effect(() => {
			this.chat_messages.length;
			if (!browser) return;
			untrack(() => {
				if (this.active_chat_id && this.chats[this.active_chat_id]) {
					this.chats[this.active_chat_id].m = [...this.chat_messages];
					this.chats[this.active_chat_id].u = Date.now();
					this.chats = { ...this.chats };
				}
			});
			if (!this._user_id) return;
			if (this._chat_save_timer) clearTimeout(this._chat_save_timer);
			this._chat_save_timer = setTimeout(() => {
				this._chat_save_timer = null;
				this.save_current_chat();
			}, 800);
		});
	}

	log(msg: string) {
		console.log('[voice] ' + msg);
	}

	add_toast(msg: string, t: 'e' | 'i' = 'i') {
		const id = ++this.toast_id;
		this.toasts = [...this.toasts, { id, msg, t }];
		setTimeout(() => (this.toasts = this.toasts.filter((t) => t.id !== id)), 4000);
	}

	cleanup() {
		if (this.phonic_live_closing) return;
		this.log('cleanup: starting');
		this.live_wanted = false;
		this.session_gen++;
		this.reconnect_gen++;
		this.cancel_live_connect?.();
		this.cancel_live_connect = null;
		this.session_resumption_handle = null;
		this.last_open_at = 0;
		this.phonic_live_closing = true;
		this.phonic_live_healthy = false;
		this.recording = false;
		this.connecting = false;
		this.reconnecting = false;
		this.pending_reconnect = false;
		if (this.prompt_reconnect_timer) {
			clearTimeout(this.prompt_reconnect_timer);
			this.prompt_reconnect_timer = null;
		}
		this.clear_state_push_timer();

		this.interrupt_audio();
		this.drop_audio_graph();

		const session = this.phonic_live_session;
		this.phonic_live_session = null;
		if (session) {
			try {
				session.close();
			} catch {}
		}

		this.stopChat();
		play('droplet');
		this.log('cleanup: done');
	}

	drop_audio_graph() {
		if (this.phonic_live_processor) {
			this.phonic_live_processor.onaudioprocess = null;
			this.phonic_live_processor.disconnect();
			this.phonic_live_processor = null;
		}
		if (this.phonic_live_voice_gain) {
			this.phonic_live_voice_gain.disconnect();
			this.phonic_live_voice_gain = null;
		}
		if (this.rnnoise_node) {
			(this.rnnoise_node as any).destroy?.();
			this.rnnoise_node.disconnect();
			this.rnnoise_node = null;
		}
		if (this.phonic_live_mic_stream) {
			this.phonic_live_mic_stream.getTracks().forEach((t) => t.stop());
			this.phonic_live_mic_stream = null;
		}
		if (this.phonic_live_audio_gain) {
			this.phonic_live_audio_gain.disconnect();
			this.phonic_live_audio_gain = null;
		}
		if (this.phonic_live_audio_ctx) {
			this.phonic_live_audio_ctx.close();
			this.phonic_live_audio_ctx = null;
		}
		this.phonic_live_audio_sources = [];
		this.phonic_live_next_play_time = 0;
	}

	toggleMicMute() {
		this.voice_muted = !this.voice_muted;
	}

	apply_speaker_gain() {
		if (this.phonic_live_audio_gain) {
			this.phonic_live_audio_gain.gain.value = this.audio_muted || this.quiet_mode ? 0 : 1;
		}
	}

	toggle_quiet_mode() {
		if (this.quiet_mode) {
			this.resume_talking();
		} else {
			this.quiet_mode = true;
			this.pending_quiet = false;
			this.interrupt_audio();
			this.apply_speaker_gain();
			this.send_phonic({
				type: 'add_system_message',
				system_message:
					'quiet mode on: say nothing out loud and send no chat text until resume_talking is called. Keep listening and working normally.'
			});
		}
	}

	toggleSpeakerMute() {
		this.audio_muted = !this.audio_muted;
		this.apply_speaker_gain();
	}

	stay_quiet(): string {
		this.pending_quiet = true;
		return 'Will go quiet once this turn finishes speaking.';
	}

	resume_talking(): string {
		this.quiet_mode = false;
		this.pending_quiet = false;
		this.apply_speaker_gain();
		this.send_phonic({
			type: 'add_system_message',
			system_message: 'quiet mode off: resume replying normally.'
		});
		return this.phonic_live_session ? 'Unmuted — you can talk again.' : 'Unmuted.';
	}

	change_voice(voice_name?: string): string {
		if (!voice_name) return 'Error: voice_name is required.';
		const wanted = voice_name.trim().toLowerCase();
		const match = voice_options.find((o) => o.v === wanted || o.l.toLowerCase() === wanted);
		if (!match) return `Error: unknown voice "${voice_name}".`;
		this.voice_name = match.v;
		if (this.phonic_live_session) {
			this.trigger_reconnect();
			return `Changed voice to "${match.l}" and restarting the live session to apply it.`;
		}
		return `Changed voice to "${match.l}".`;
	}

	async startNoteDictation() {
		if (this.note_dictating) return;
		const stream =
			this.phonic_live_mic_stream ||
			(await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null));
		if (!stream) return;
		this.note_dictation_mic_stream = stream;
		this.note_dictation_chunks = [];
		const mr = new MediaRecorder(stream, { mimeType: 'audio/webm' });
		mr.ondataavailable = (e) => {
			if (e.data.size > 0) this.note_dictation_chunks.push(e.data);
		};
		mr.onstop = () => {
			this.note_dictating = false;
			this.note_dictation_media_recorder = null;
			if (
				this.note_dictation_mic_stream &&
				this.note_dictation_mic_stream !== this.phonic_live_mic_stream
			) {
				this.note_dictation_mic_stream.getTracks().forEach((t) => t.stop());
			}
			this.note_dictation_mic_stream = null;
			const blob = new Blob(this.note_dictation_chunks, { type: 'audio/webm' });
			this.transcribe_and_append(blob);
		};
		this.note_dictation_media_recorder = mr;
		mr.start();
		this.note_dictating = true;
	}

	stopNoteDictation() {
		if (!this.note_dictation_media_recorder) return;
		this.note_dictation_media_recorder.stop();
	}

	async transcribe_and_append(blob: Blob) {
		const n = this.active_note;
		if (!n) return;
		const form = new FormData();
		form.set('audio', blob, 'dictation.webm');
		if (this.groq_key) form.set('apiKey', this.groq_key);
		try {
			const res = await fetch('/api/voice/groq-transcribe', { method: 'POST', body: form });
			const d: any = await res.json();
			if (d.text) {
				const pos = this.note_dictation_cursor;
				const text = d.text + '\n';
				n.b = n.b.slice(0, pos) + text + n.b.slice(pos);
				n.u = Date.now();
				this.note_dictation_cursor = pos + text.length;
				this.notes = { ...this.notes };
				this.schedule_note_sync(n);
			}
		} catch {}
	}

	async load_thinking_sound() {}

	start_thinking_sound() {
		play('whisper');
	}

	stop_thinking_sound() {}

	live_cfg() {
		return [
			this.model,
			this.voice_name,
			this.noise_suppression,
			this.system_prompt,
			this.phonic_key
		].join('\x1f');
	}

	async toggleVoiceChat() {
		if (this.live_wanted || this.phonic_live_session || this.connecting || this.reconnecting) {
			this.live_wanted = false;
			this.cleanup();
			return;
		}
		this.stopChat();
		this.live_wanted = true;
		this.phonic_live_closing = false;
		this.goaway_received = false;
		this.fail_streak = 0;
		this.pending_reconnect = false;
		await this.connectLive();
	}

	async connectLive() {
		if (this.connecting) return;
		this.connecting = true;
		this.phonic_live_healthy = false;
		this.recording = false;
		const gen = ++this.session_gen;
		let setup_timer: ReturnType<typeof setTimeout> | undefined;
		try {
			this.add_toast('Connecting voice...');
			let key = this.phonic_key.trim();
			if (gen !== this.session_gen || !this.live_wanted) return;
			const cfg = this.live_cfg();

			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			const audioCtx = new AudioContext();
			if (gen !== this.session_gen || !this.live_wanted) {
				stream.getTracks().forEach((t) => t.stop());
				audioCtx.close();
				return;
			}
			this.phonic_live_mic_stream = stream;
			this.phonic_live_audio_ctx = audioCtx;
			const outputGain = audioCtx.createGain();
			outputGain.gain.value = this.audio_muted || this.quiet_mode ? 0 : 1;
			outputGain.connect(audioCtx.destination);
			this.phonic_live_audio_gain = outputGain;
			this.load_thinking_sound();

			const micSource = audioCtx.createMediaStreamSource(stream);

			let processorSource: MediaStreamAudioSourceNode | null = null;
			if (this.noise_suppression) {
				try {
					const { RnnoiseWorkletNode, loadRnnoise } =
						await import('@sapphi-red/web-noise-suppressor');
					const wasmBinary = await loadRnnoise({
						url: '/rnnoise.wasm',
						simdUrl: '/rnnoise_simd.wasm'
					});
					await audioCtx.audioWorklet.addModule('/rnnoise-worklet.js');
					const rnnoiseNode = new RnnoiseWorkletNode(audioCtx, {
						maxChannels: 1,
						wasmBinary
					});
					this.rnnoise_node = rnnoiseNode;
					const intermediateDest = audioCtx.createMediaStreamDestination();
					micSource.connect(rnnoiseNode).connect(intermediateDest);
					processorSource = audioCtx.createMediaStreamSource(intermediateDest.stream);
				} catch {}
			}
			if (gen !== this.session_gen || !this.live_wanted) {
				if (this.phonic_live_audio_ctx === audioCtx) this.drop_audio_graph();
				return;
			}

			const voiceGain = audioCtx.createGain();
			voiceGain.gain.value = this.voice_gain;
			this.phonic_live_voice_gain = voiceGain;
			(processorSource ?? micSource).connect(voiceGain);

			const processor = audioCtx.createScriptProcessor(1024, 1, 1);
			processor.onaudioprocess = this.phonic_process_audio;
			voiceGain.connect(processor);
			const micGain = audioCtx.createGain();
			micGain.gain.value = 0;
			processor.connect(micGain);
			micGain.connect(audioCtx.destination);
			this.phonic_live_processor = processor;
			if (gen !== this.session_gen || !this.live_wanted) {
				if (this.phonic_live_audio_ctx === audioCtx) this.drop_audio_graph();
				return;
			}

			if (!key) {
				const res = await fetch('/api/voice/phonic/key', {
					signal: AbortSignal.timeout(15000)
				});
				const d = (await res.json()) as {
					k?: string; // short-lived session token
					e?: string; // public error
				};
				if (!res.ok || typeof d.k !== 'string' || !d.k.trim()) {
					throw new Error(d.e || 'voice authentication unavailable');
				}
				key = d.k.trim();
			}
			if (gen !== this.session_gen || !this.live_wanted) return;
			const session = new WebSocket(
				`wss://api.phonic.ai/v1/sts/ws?session_token=${encodeURIComponent(key)}`
			);
			this.phonic_live_session = session;
			let setup_complete!: () => void;
			const setup = new Promise<void>((resolve) => {
				setup_complete = resolve;
			});
			const cancelled = new Promise<never>((_, reject) => {
				this.cancel_live_connect = () => reject(new Error('voice connection interrupted'));
			});
			setup_timer = setTimeout(() => {
				if (gen === this.session_gen) {
					this.handle_disconnect({ message: 'voice connection timed out' });
				}
			}, 15000);
			const system_prompt = this.system_prompt ? `${SYS}\n\n${this.system_prompt}` : SYS;
			let config_sent = false;
			const send_config = () => {
				if (config_sent) return;
				config_sent = true;
				try {
					session.send(
						JSON.stringify({
							type: 'config',
							model: this.model,
							voice_id: this.voice_name,
							system_prompt,
							welcome_message: 'Hello',
							input_format: 'pcm_16000',
							output_format: 'pcm_24000',
							tools: get_phonic_tools(),
							generate_no_input_poke_text: true,
							no_input_poke_sec: 30,
							no_input_end_conversation_sec: 600
						})
					);
				} catch {}
			};
			session.onopen = send_config;
			session.onmessage = (event: MessageEvent) => {
				if (gen !== this.session_gen) return;
				let msg: any;
				try {
					msg = JSON.parse(String(event.data));
				} catch {
					return;
				}
				if (msg.type === 'ready_to_start_conversation') {
					send_config();
				} else if (msg.type === 'conversation_created') {
					setup_complete();
				} else if (msg.type === 'error') {
					this.log('phonic error: ' + JSON.stringify(msg.error ?? msg));
					this.handle_disconnect({ reason: msg.error?.message ?? 'voice error' });
				}
				this.phonic_live_handle(msg);
			};
			session.onerror = () => {
				if (gen !== this.session_gen) return;
				this.handle_disconnect({ message: 'voice connection error' });
			};
			session.onclose = (e: CloseEvent) => {
				if (gen !== this.session_gen) return;
				this.log('onclose code=' + e.code + ' reason="' + e.reason + '"');
				this.handle_disconnect({ code: e.code, reason: e.reason });
			};
			await Promise.race([setup, cancelled]);
			if (gen !== this.session_gen || !this.live_wanted || this.pending_reconnect) {
				try {
					session.close();
				} catch {}
				if (this.phonic_live_audio_ctx === audioCtx) this.drop_audio_graph();
				return;
			}
			this.phonic_live_session = session;
			this.phonic_live_healthy = true;
			this.recording = true;
			this.last_open_at = Date.now();
			this.applied_live_cfg = cfg;
			if (!this.phonic_live_can_send()) {
				this.handle_disconnect();
				return;
			}
			this.push_state_snapshot(true);
			if ('mediaSession' in navigator) {
				try {
					navigator.mediaSession.setActionHandler('play', () => this.toggleMicMute());
					navigator.mediaSession.setActionHandler('pause', () => this.toggleMicMute());
				} catch {}
			}
			if (!this.reconnecting) {
				this.add_toast('Voice connected');
				play('sparkle');
			}
		} catch (e) {
			if (gen !== this.session_gen || this.pending_reconnect) return;
			if (e instanceof DOMException && e.name === 'NotFoundError') {
				try {
					const devices = await navigator.mediaDevices.enumerateDevices();
					const audio_inputs = devices.filter((d) => d.kind === 'audioinput');
					this.add_toast(
						audio_inputs.length === 0
							? 'No microphone detected'
							: 'Mic found but could not access it',
						'e'
					);
				} catch {
					this.add_toast('No microphone found', 'e');
				}
			} else {
				this.add_toast('Voice setup error: ' + (e instanceof Error ? e.message : String(e)), 'e');
			}
			this.live_wanted = false;
			this.cleanup();
		} finally {
			clearTimeout(setup_timer);
			if (gen === this.session_gen) {
				this.cancel_live_connect = null;
				this.connecting = false;
				if (this.pending_reconnect && !this.reconnecting) {
					this.trigger_reconnect();
				}
			}
		}
	}

	handle_disconnect(e?: { code?: number; reason?: string; message?: string }) {
		this.phonic_live_healthy = false;
		this.recording = false;
		this.clear_state_push_timer();
		if (e?.code === 1008 || e?.code === 1007) {
			this.add_toast(
				/auth|credential/i.test(e.reason || '')
					? 'voice authentication failed — check the phonic api key'
					: 'voice connection rejected: ' + (e.reason || 'check voice settings'),
				'e'
			);
			this.cleanup();
			return;
		}
		if (this.connecting) {
			this.pending_reconnect = true;
			this.cancel_live_connect?.();
			return;
		}
		this.trigger_reconnect();
	}

	trigger_reconnect() {
		if (!this.live_wanted || this.phonic_live_closing) return;
		this.pending_reconnect = true;
		this.phonic_live_healthy = false;
		this.recording = false;
		if (this.reconnecting || this.connecting) return;
		void this.auto_reconnect();
	}

	async auto_reconnect() {
		if (this.reconnecting) return;
		this.reconnecting = true;
		const gen = ++this.reconnect_gen;
		try {
			while (gen === this.reconnect_gen && this.live_wanted && this.pending_reconnect) {
				this.pending_reconnect = false;
				this.interrupt_audio();
				this.drop_audio_graph();
				const session = this.phonic_live_session;
				this.phonic_live_session = null;
				this.session_gen++;
				if (session) {
					try {
						session.close();
					} catch {}
				}
				if (this.live_cfg() !== this.applied_live_cfg) this.session_resumption_handle = null;
				this.phonic_live_closing = false;
				this.goaway_received = false;
				this.fail_streak =
					this.last_open_at && Date.now() - this.last_open_at > 15000 ? 1 : this.fail_streak + 1;
				this.last_open_at = 0;
				if (this.fail_streak > 5) {
					this.add_toast('voice dropped — tap the mic to retry', 'e');
					this.cleanup();
					return;
				}
				const wait = this.fail_streak <= 1 ? 0 : Math.min(8000, 400 * 2 ** (this.fail_streak - 2));
				if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
				if (gen !== this.reconnect_gen || !this.live_wanted) return;
				await this.connectLive();
			}
		} finally {
			if (gen === this.reconnect_gen) this.reconnecting = false;
		}
	}

	set user_id(v: string) {
		if (this._user_id === v) return;
		this._user_id = v;
		if (v) {
			this.sync_from_qdrant();
			this.load_chats();
		}
	}

	async sync_from_qdrant() {
		if (!this._user_id) return;
		try {
			const res = await fetch('/api/voice/qdrant', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ a: 'scroll' })
			});
			const data: any = await res.json();
			if (!data.notes) return;
			const remote_ids: string[] = [];
			for (const rn of data.notes as { i: string; t: string; b: string; u: number }[]) {
				remote_ids.push(rn.i);
				const local = this.notes[rn.i];
				const action = reconcile_note(local, rn);
				if (action.type === 'create_local') {
					const handle = this.new_note_handle();
					this.notes = { ...this.notes, [rn.i]: { i: rn.i, n: handle, t: rn.t, b: rn.b, u: rn.u } };
					if (!this.open_note_ids.includes(rn.i))
						this.open_note_ids = [...this.open_note_ids, rn.i];
				} else if (action.type === 'adopt_remote' && local) {
					local.t = rn.t;
					local.b = rn.b;
					local.u = rn.u;
					this.notes = { ...this.notes };
				} else if (action.type === 'push_local' && local) {
					this.qdrant_call('upsert', rn.i, local.t, local.b, local.u);
				}
			}
			for (const tomb of (data.tombstones ?? []) as { i: string; u: number }[]) {
				const local = this.notes[tomb.i];
				const note_count = Object.keys(this.notes).length;
				if (reconcile_tombstone(local, tomb.u, note_count) === 'remove_local') {
					const { [tomb.i]: _drop, ...rest } = this.notes;
					this.notes = rest;
					this.open_note_ids = this.open_note_ids.filter((x) => x !== tomb.i);
					if (this.active_note_id === tomb.i)
						this.active_note_id = Object.values(this.notes)[0]?.i ?? '';
				}
			}
			for (const [id, note] of Object.entries(this.notes)) {
				if (!remote_ids.includes(id)) this.qdrant_call('upsert', id, note.t, note.b, note.u);
			}
		} catch {}
	}

	phonic_process_audio = (e: AudioProcessingEvent) => {
		if (this.voice_muted || this.phonic_live_closing) return;
		if (!this.phonic_live_can_send()) return;
		const input = e.inputBuffer.getChannelData(0);
		const nativeRate = this.phonic_live_audio_ctx?.sampleRate || 48000;
		const targetRate = 16000;
		const ratio = nativeRate / targetRate;
		const outputLen = Math.floor(input.length / ratio);
		const pcm16 = new Int16Array(outputLen);
		for (let i = 0; i < outputLen; i++) {
			const pos = i * ratio;
			const i0 = Math.floor(pos);
			const frac = pos - i0;
			const a = input[i0] ?? 0;
			const b = input[i0 + 1] ?? a;
			const sample = a + (b - a) * frac;
			pcm16[i] = Math.max(-32768, Math.min(32767, sample * 32768));
		}
		const bytes = new Uint8Array(pcm16.buffer);
		let binary = '';
		for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
		this.send_phonic({ type: 'audio_chunk', audio: btoa(binary) });
	};

	phonic_live_can_send() {
		return Boolean(
			this.phonic_live_session &&
			this.recording &&
			this.phonic_live_healthy &&
			!this.phonic_live_closing &&
			this.phonic_live_session.readyState === WebSocket.OPEN
		);
	}

	send_phonic(msg: Record<string, unknown>): boolean {
		if (!this.phonic_live_can_send() || this.phonic_live_closing) return false;
		try {
			this.phonic_live_session.send(JSON.stringify(msg));
			return true;
		} catch {
			return false;
		}
	}

	send_generate_reply(message: string): boolean {
		this.suppress_input_text = message;
		return this.send_phonic({ type: 'generate_reply', user_message: message });
	}

	send_phonic_tool_response(input: Record<string, unknown>) {
		if (!this.phonic_live_can_send() || this.phonic_live_closing) return;
		this.tool_call_pending = false;
		try {
			this.phonic_live_session.send(JSON.stringify(input));
		} catch {}
	}

	async qdrant_call(a: string, i?: string, t?: string, b?: string, u?: number, q?: string) {
		if (!browser) return;
		try {
			await fetch('/api/voice/qdrant', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ a, i, t, b, u, q })
			});
		} catch {}
	}

	new_note_handle(): string {
		return 'n' + this.note_seq++;
	}

	schedule_note_sync(note: Note) {
		const id = note.i;
		const existing = this._sync_timers.get(id);
		if (existing) clearTimeout(existing);
		this._sync_timers.set(
			id,
			setTimeout(() => {
				this._sync_timers.delete(id);
				this.qdrant_call('payload', note.i, undefined, note.b, note.u);
				this.push_staleness_notice(note);
			}, 1500)
		);
	}

	clear_state_push_timer() {
		if (this._state_push_timer) {
			clearTimeout(this._state_push_timer);
			this._state_push_timer = null;
		}
		this._last_pushed_state_key = '';
	}

	state_snapshot_key(): string {
		const notes_key = Object.values(this.notes)
			.map((n) => `${n.i}:${n.n}:${n.t}:${n.u}:${n.b.length}`)
			.join('|');
		return `${this.active_note_id}|${this.open_note_ids.join(',')}|${notes_key}`;
	}

	state_snapshot(): string {
		const active = this.active_note;
		const active_line = active
			? `Active note: ${active.n} "${active.t}" (${active.b.split('\n').length} lines, ${active.b.length} chars)`
			: 'Active note: none';
		const list = Object.values(this.notes)
			.map(
				(n) =>
					`- ${n.n}: "${n.t}" (${n.b.split('\n').length} lines, ${n.b.length} chars)${n.i === this.active_note_id ? ' [active]' : ''}`
			)
			.join('\n');
		return `[STATE]\nView: notes (${this.open_note_ids.length} open)\n${active_line}\nNotes:\n${list}\nUse read_note to inspect exact live content before editing.\n[/STATE]`;
	}

	push_state_snapshot(force = false): boolean {
		if (!this.phonic_live_can_send()) return false;
		const key = this.state_snapshot_key();
		if (!force && key === this._last_pushed_state_key) return false;
		const sent = this.send_phonic({
			type: 'add_system_message',
			system_message: this.state_snapshot()
		});
		if (sent) this._last_pushed_state_key = key;
		return sent;
	}

	schedule_state_snapshot(key?: string) {
		const next_key = key ?? this.state_snapshot_key();
		if (next_key === this._last_pushed_state_key) return;
		if (this._state_push_timer) clearTimeout(this._state_push_timer);
		this._state_push_timer = setTimeout(() => {
			this._state_push_timer = null;
			this.push_state_snapshot(false);
		}, 500);
	}

	push_staleness_notice(note: Note) {
		this.send_phonic({
			type: 'add_system_message',
			system_message: `[notes] ${note.n} "${note.t}" was just edited by the user — re-read it before calling edit_note on it.`
		});
	}

	signal_ai_edit(note_id: string, line: number) {
		const token = ++this._ai_edit_token;
		this.ai_edit_signal = { note_id, line, token };
		setTimeout(() => {
			if (this.ai_edit_signal?.token === token) this.ai_edit_signal = null;
		}, 2500);
	}

	notes_context_block(): string {
		const list = Object.values(this.notes)
			.map(
				(n) =>
					`${n.n} "${n.t}" — ${n.b.split('\n').length} lines${n.i === this.active_note_id ? ' [active]' : ''}`
			)
			.join('\n');
		const active = this.active_note;
		let active_block = '';
		if (active) {
			const line_count = active.b.split('\n').length;
			active_block =
				line_count <= 100
					? `\n\n[ACTIVE NOTE]\n${this.read_note(active.n)}\n[/ACTIVE NOTE]`
					: `\n\n[ACTIVE NOTE ${active.n} "${active.t}"]\n(${line_count} lines — too long to inline; use read_note to view it)\n[/ACTIVE NOTE]`;
		}
		return `[NOTES]\n${list}${active_block}\n[/NOTES]`;
	}

	note_for_id(note_id?: string): Note | undefined {
		if (!note_id) return this.active_note;
		const by_handle = Object.values(this.notes).find((nt) => nt.n === note_id);
		if (by_handle) return by_handle;
		return this.notes[note_id];
	}

	read_note(note_id?: string, offset = 1, limit = 2000): string {
		const note = this.note_for_id(note_id);
		if (!note) return 'Error: Note not found.';
		const lines = note.b.split('\n');
		const start = Math.max(0, offset - 1);
		const sliced = lines.slice(start, start + limit);
		const total = lines.length;
		const last = start + sliced.length;
		let out = `Note ${note.n} "${note.t}"\n`;
		out += sliced.map((line, i) => `${start + i + 1}: ${line}`).join('\n');
		if (last < total)
			out += `\n(Showing lines ${offset}-${last} of ${total}. Use offset=${last + 1} to continue.)`;
		else out += `\n(End - total ${total} lines)`;
		return out;
	}

	edit_note(
		oldString: string,
		newString: string,
		replaceAll = false,
		note_id?: string,
		options?: NoteEditOptions
	): string {
		const note = this.note_for_id(note_id);
		if (!note) return 'Error: Note not found.';
		const result = options
			? apply_note_edit(note.b, { oldString, newString, replaceAll, ...options })
			: apply_edit(note.b, oldString, newString, replaceAll);
		if (!result.ok) {
			return `Error: ${result.error}\n\n${this.read_note(note.n)}`;
		}
		const line = note.b.slice(0, result.at).split('\n').length;
		note.b = result.content;
		note.u = Date.now();
		this.notes = { ...this.notes };
		this.qdrant_call('payload', note.i, undefined, note.b, note.u);
		this.signal_ai_edit(note.i, line);
		play('tick');
		return `${result.message}\n\n${this.read_note(note.n)}`;
	}

	write_note(content: string, note_id?: string, force = false): string {
		const note = this.note_for_id(note_id);
		if (!note) return 'Error: Note not found.';
		if (note.b.trim().length > 0 && !force) {
			return 'Error: Note already has content. Use edit_note with mode "append", "prepend", or "patch" for non-destructive edits, or pass force: true to confirm overwriting the entire note.';
		}
		note.b = content;
		note.u = Date.now();
		this.notes = { ...this.notes };
		this.qdrant_call('payload', note.i, undefined, note.b, note.u);
		this.signal_ai_edit(note.i, 1);
		play('tick');
		return `Wrote note ${note.n} "${note.t}" (${content.split('\n').length} lines).`;
	}

	insert_note(line: number, text: string, note_id?: string): string {
		const note = this.note_for_id(note_id);
		if (!note) return 'Error: Note not found.';
		const lines = note.b.split('\n');
		const at = Math.max(0, Math.min(line, lines.length));
		lines.splice(at, 0, ...text.split('\n'));
		note.b = lines.join('\n');
		note.u = Date.now();
		this.notes = { ...this.notes };
		this.qdrant_call('payload', note.i, undefined, note.b, note.u);
		this.signal_ai_edit(note.i, at + 1);
		play('tick');
		return `Inserted at line ${at + 1}.\n\n${this.read_note(note.n)}`;
	}

	async tool_search_notes(query: string): Promise<string> {
		const res = await fetch('/api/voice/qdrant', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ a: 'search', q: query })
		});
		const data: any = await res.json();
		if (!data.ok) throw new Error(data.e || 'search failed');
		if (!data.hits?.length) return 'No matching notes found.';
		return data.hits
			.map((h: any) => {
				const local = this.notes[h.i];
				const handle = local?.n ?? h.i;
				return `${handle} "${h.t}": ${String(h.b ?? '').slice(0, 200)}`;
			})
			.join('\n\n');
	}

	list_notes(): string {
		return Object.values(this.notes)
			.map(
				(n) =>
					`- ${n.n}: "${n.t}" (${n.b.split('\n').length} lines)${n.i === this.active_note_id ? ' [active]' : ''}`
			)
			.join('\n');
	}

	add_note(t = 'Note', b = ''): string {
		const i = new_note_id();
		const n = this.new_note_handle();
		const u = Date.now();
		this.notes = { [i]: { i, n, t, b, u }, ...this.notes };
		this.active_note_id = i;
		if (!this.open_note_ids.includes(i)) this.open_note_ids = [i, ...this.open_note_ids];
		this.qdrant_call('upsert', i, t, b, u);
		return `Created note ${n} "${t}".`;
	}

	delete_note(note_id: string): string {
		const note = this.note_for_id(note_id);
		if (!note) return 'Error: Note not found.';
		if (Object.keys(this.notes).length <= 1) return 'Error: Cannot delete the last note.';
		const id = note.i;
		const { [id]: _, ...rest } = this.notes;
		this.notes = rest;
		this.open_note_ids = this.open_note_ids.filter((x) => x !== id);
		if (this.active_note_id === id) {
			this.active_note_id = Object.values(this.notes)[0]?.i ?? '';
		}
		this.qdrant_call('delete', id);
		return 'Deleted note.';
	}

	rename_note(title: string, note_id?: string): string {
		const note = this.note_for_id(note_id);
		if (!note) return 'Error: Note not found.';
		note.t = title;
		note.u = Date.now();
		this.notes = { ...this.notes };
		this.qdrant_call('payload', note.i, note.t, undefined, note.u);
		return `Renamed note to "${title}".`;
	}

	focus_note(note_id?: string): string {
		const n = this.note_for_id(note_id);
		if (!n) return 'Error: Note not found.';
		this.active_note_id = n.i;
		if (!this.open_note_ids.includes(n.i)) this.open_note_ids = [...this.open_note_ids, n.i];
		return `Focused note ${n.n} "${n.t}".`;
	}

	manage_notes(action: string, args: Record<string, any>): string {
		switch (action) {
			case 'list':
				return this.list_notes();
			case 'create':
				return this.add_note(args.title, args.content);
			case 'delete':
				return this.delete_note(args.note_id);
			case 'rename':
				return this.rename_note(args.title, args.note_id);
			case 'focus':
				return this.focus_note(args.note_id);
			default:
				return `Error: unknown action "${action}". Use list, create, delete, rename, or focus.`;
		}
	}

	async tool_exa_search(query: string, type?: string): Promise<string> {
		const body: Record<string, unknown> = { query, type };
		if (this.exa_key) body.apiKey = this.exa_key;
		const res = await fetch('/api/voice/exa-search', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		const data: any = await res.json();
		return (
			data.results
				?.map(
					(r: any) =>
						`Title: ${r.title}\nURL: ${r.url}\nSnippet: ${r.highlights?.[0] || r.text?.slice(0, 500) || ''}`
				)
				.join('\n\n') || 'No results found'
		);
	}

	async tool_fetch_page(url: string, offset = 1, limit = 2000): Promise<string> {
		const res = await fetch('/api/voice/web-fetch', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ url, offset, limit })
		});
		const data: any = await res.json();
		if (data.error) throw new Error(data.error);
		const lines = data.lines as string[];
		const total = data.total as number;
		const start = data.offset as number;
		const last = start + lines.length - 1;
		let out = `URL: ${url}\n`;
		out += lines.map((line, i) => `${start + i}: ${line}`).join('\n');
		out +=
			last < total
				? `\n(Showing lines ${start}-${last} of ${total}. Use offset=${last + 1} to continue.)`
				: `\n(End - total ${total} lines)`;
		return out;
	}

	tool_clear_chat(): string {
		if (this.chat_messages.length === 0) return 'Chat is already empty.';
		if (!this.pending_clear) {
			this.pending_clear = true;
			setTimeout(() => {
				this.pending_clear = false;
			}, 30000);
			return 'Please ask the user to confirm they want to clear all chat messages.';
		}
		this.pending_clear = false;
		this.clearChat();
		return 'Chat cleared.';
	}

	tool_end_chat(): string {
		return 'Ending the chat now — reconnect manually to talk again.';
	}

	phonic_live_handle(msg: any) {
		switch (msg.type) {
			case 'ready_to_start_conversation':
			case 'conversation_created':
				if (msg.conversation_id) this.log('conversation ' + msg.conversation_id);
				break;
			case 'input_text':
				if (this.suppress_input_text) {
					const expected = this.suppress_input_text;
					const text = String(msg.text ?? '').trim();
					if (text && expected.startsWith(text)) {
						this.suppress_input_text = expected.slice(text.length).trimStart() || null;
						break;
					}
					this.suppress_input_text = null;
				}
				this.output_turn_active = false;
				this.append_user_text(msg.text);
				break;
			case 'user_started_speaking':
				this.user_turn_index = null;
				break;
			case 'interrupted_response':
				this.interrupt_audio();
				this.output_turn_active = false;
				break;
			case 'assistant_started_speaking':
				this.output_turn_active = false;
				this.user_turn_index = null;
				this.stop_thinking_sound();
				break;
			case 'assistant_finished_speaking':
				this.output_turn_active = false;
				if (this.pending_quiet) {
					this.pending_quiet = false;
					this.quiet_mode = true;
					this.apply_speaker_gain();
					this.send_phonic({
						type: 'add_system_message',
						system_message:
							'quiet mode on: say nothing out loud and send no chat text until resume_talking is called.'
					});
				}
				break;
			case 'audio_chunk':
				this.stop_thinking_sound();
				this.play_audio_chunk(msg.audio);
				if (msg.text && !this.quiet_mode) this.append_assistant_text(msg.text);
				break;
			case 'tool_call': {
				this.user_turn_index = null;
				this.tool_call_pending = true;
				if (msg.tool_name !== 'stay_quiet') {
					this.interrupt_audio();
					this.start_thinking_sound();
				}
				(async () => {
					let output: Record<string, unknown>;
					try {
						const handler = tool_handlers[msg.tool_name];
						if (!handler) throw new Error(`Unknown tool: ${msg.tool_name}`);
						const result = await handler(this, msg.parameters ?? {});
						output = cap_tool_output(result);
					} catch (e) {
						output = { error: e instanceof Error ? e.message : String(e) };
					}
					this.send_phonic_tool_response({
						type: 'tool_call_output',
						tool_call_id: msg.tool_call_id,
						output
					});
					if (msg.tool_name === 'end_chat') this.cleanup();
					this.stop_thinking_sound();
				})();
				break;
			}
			case 'tool_call_interrupted':
				this.log('tool call interrupted: ' + msg.tool_name);
				break;
			case 'assistant_chose_not_to_respond':
				this.output_turn_active = false;
				break;
			case 'assistant_ended_conversation':
				this.cleanup();
				break;
			case 'warning':
				this.log('phonic warning: ' + JSON.stringify(msg.warning));
				break;
			case 'error':
				this.log('phonic error: ' + JSON.stringify(msg.error));
				this.add_toast(msg.error?.message || 'voice error', 'e');
				break;
		}
	}

	append_user_text(text: string) {
		if (!text) return;
		const idx = this.user_turn_index;
		if (idx === null || idx >= this.chat_messages.length || this.chat_messages[idx].role !== 'user') {
			this.chat_messages = [...this.chat_messages, { role: 'user', content: text }];
			this.user_turn_index = this.chat_messages.length - 1;
			return;
		}
		const prev = this.chat_messages[idx].content;
		const sep = !prev || /^[.,!?;:'’)\]]/.test(text) ? '' : ' ';
		const updated = [...this.chat_messages];
		updated[idx] = { ...updated[idx], content: prev + sep + text };
		this.chat_messages = updated;
	}

	append_assistant_text(text: string) {
		if (!this.output_turn_active) {
			this.output_turn_active = true;
			this.chat_messages = [...this.chat_messages, { role: 'assistant', content: text }];
			return;
		}
		const last = this.chat_messages[this.chat_messages.length - 1];
		if (!last || last.role !== 'assistant') {
			this.chat_messages = [...this.chat_messages, { role: 'assistant', content: text }];
			return;
		}
		const updated = [...this.chat_messages];
		updated[updated.length - 1] = { ...last, content: last.content + text };
		this.chat_messages = updated;
	}

	play_audio_chunk(audio: string) {
		if (this.audio_muted || this.quiet_mode) return;
		try {
			const binary = atob(audio);
			const bytes = new Uint8Array(binary.length);
			for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
			const pcm16 = new Int16Array(bytes.buffer);
			const float32 = new Float32Array(pcm16.length);
			for (let i = 0; i < pcm16.length; i++) float32[i] = pcm16[i] / 32768;
			if (!this.phonic_live_audio_ctx || !this.phonic_live_audio_gain) return;
			const buffer = this.phonic_live_audio_ctx.createBuffer(1, float32.length, 24000);
			buffer.getChannelData(0).set(float32);
			const source = this.phonic_live_audio_ctx.createBufferSource();
			source.buffer = buffer;
			source.connect(this.phonic_live_audio_gain);
			const now = this.phonic_live_audio_ctx.currentTime;
			if (!this.phonic_live_next_play_time || this.phonic_live_next_play_time < now) {
				this.phonic_live_next_play_time = now + 0.12;
			}
			source.start(this.phonic_live_next_play_time);
			this.phonic_live_next_play_time += buffer.duration;
			this.phonic_live_audio_sources.push(source);
			source.onended = () => {
				this.phonic_live_audio_sources = this.phonic_live_audio_sources.filter((s) => s !== source);
				if (this.phonic_live_audio_sources.length === 0) this.phonic_live_next_play_time = 0;
			};
		} catch (e) {
			this.log('audio decode error: ' + String(e));
		}
	}

	interrupt_audio() {
		this.stop_thinking_sound();
		const ctx = this.phonic_live_audio_ctx;
		const gain = this.phonic_live_audio_gain;
		if (ctx && gain) {
			gain.gain.cancelScheduledValues(ctx.currentTime);
			gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
			gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.15);
		}
		this.phonic_live_audio_sources.forEach((s) => {
			try {
				s.stop();
			} catch {}
		});
		this.phonic_live_audio_sources = [];
		this.phonic_live_next_play_time = 0;
		setTimeout(() => {
			this.apply_speaker_gain();
		}, 200);
	}

	async sendChatMessage(text: string, hidden_prefix?: string) {
		if (!text.trim() && this.pending_images.length === 0) return;
		const t = text.trim();
		const send_text = this.quiet_mode ? `quiet mode on. ${t}` : t;
		const live = this.live_wanted || this.recording || this.phonic_live_can_send();
		const imgs = live ? this.pending_images : [];
		if (!live && this.pending_images.length) {
			this.add_toast('images send when voice is on', 'e');
			if (!t) return;
		}
		this.pending_images = live ? [] : this.pending_images;
		this.chat_input = '';
		if (this.chat_input_ref) this.chat_input_ref.style.height = 'auto';
		this.output_turn_active = false;
		this.chat_messages = [
			...this.chat_messages,
			{ role: 'user', content: t || '(image)', images: imgs.length ? imgs : undefined }
		];
		if (live) {
			if (!this.phonic_live_can_send()) return;
			if (imgs.length) this.add_toast('images are not supported with voice', 'e');
			try {
				const message = hidden_prefix ? `${hidden_prefix}\n\nUser: ${send_text}` : send_text;
				if (t) this.send_generate_reply(message);
			} catch {}
			return;
		}
		await this.send_text_chat(hidden_prefix);
	}

	async send_text_chat(hidden_prefix?: string) {
		this.stopChat();
		this.chat_loading = true;
		this.chat_abort = new AbortController();
		const ac = this.chat_abort;
		this.chat_messages = [...this.chat_messages, { role: 'assistant', content: '' }];
		try {
			const history = this.chat_messages
				.filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content))
				.map((m) => ({ role: m.role, content: m.content }));
			if (hidden_prefix && history.length) {
				const last = history[history.length - 1];
				if (last.role === 'user') last.content = `${hidden_prefix}\n\nUser: ${last.content}`;
			}
			const res = await fetch('/api/chat', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					m: history,
					s: `${this.system_prompt ? `${SYS}\n\n${this.system_prompt}` : SYS}\n\n${this.notes_context_block()}`,
					k: this.groq_key.trim() || undefined
				}),
				signal: ac.signal
			});
			const d = (await res.json()) as { t?: string; e?: string };
			if (ac !== this.chat_abort) return;
			if (!res.ok || !d.t) throw new Error(d.e || 'text chat unavailable');
			const msgs = [...this.chat_messages];
			msgs[msgs.length - 1] = { role: 'assistant', content: d.t };
			this.chat_messages = msgs;
		} catch (e) {
			if (ac !== this.chat_abort || (e instanceof DOMException && e.name === 'AbortError')) return;
			this.chat_messages = this.chat_messages.slice(0, -1);
			this.add_toast(e instanceof Error ? e.message : 'text chat unavailable', 'e');
		} finally {
			if (ac === this.chat_abort) {
				this.chat_abort = null;
				this.chat_loading = false;
			}
		}
	}

	async sendChatMessageWithDeepSearch(text: string) {
		const prefix = `[SYSTEM OVERRIDE: Before answering, you MUST use the exa_search tool with type='deep-reasoning' to search the web for current information about the user's query]`;
		return this.sendChatMessage(text, prefix);
	}

	stopChat() {
		if (this.chat_abort) {
			this.chat_abort.abort();
			this.chat_abort = null;
			this.chat_loading = false;
		}
	}

	clearChat() {
		this.chat_messages = [];
		this.chat_queue = [];
		this.chat_loading = false;
		this.output_turn_active = false;
		if (this.active_chat_id && this._user_id) {
			this.chat_api('update', { i: this.active_chat_id, m: [], u: Date.now() });
		}
	}

	async chat_api(a: string, extra: Record<string, unknown> = {}) {
		if (!browser) return null;
		try {
			const res = await fetch('/api/chats', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ a, ...extra })
			});
			return await res.json();
		} catch {
			return null;
		}
	}

	async load_chats() {
		if (!this._user_id) return;
		const data: any = await this.chat_api('list');
		if (!data?.ok || !Array.isArray(data.chats)) return;
		const dict: Record<string, Chat> = {};
		for (const c of data.chats)
			dict[c.i] = { i: c.i, t: c.t || 'new chat', m: c.m || [], u: c.u || 0 };
		// merge local chats not yet on server
		for (const [id, local] of Object.entries(this.chats)) {
			if (!dict[id]) {
				dict[id] = local as Chat;
				await this.chat_api('create', { i: local.i, t: local.t, m: local.m, u: local.u });
			}
		}
		this.chats = dict;
		this.chats_loaded = true;
		if (!this.active_chat_id || !this.chats[this.active_chat_id]) {
			const first = Object.values(dict).sort((x, y) => y.u - x.u)[0];
			if (first) {
				this.active_chat_id = first.i;
				this.chat_messages = [...first.m];
			}
		}
	}

	async load_chat(id: string) {
		const data: any = await this.chat_api('get', { i: id });
		if (!data?.ok || !data.chat) return;
		this.active_chat_id = data.chat.i;
		this.chat_messages = [...(data.chat.m || [])];
		this.chats[data.chat.i] = {
			i: data.chat.i,
			t: data.chat.t,
			m: data.chat.m || [],
			u: data.chat.u
		};
		this.chats = { ...this.chats };
	}

	async save_current_chat() {
		if (!this._user_id) return;
		if (!this.active_chat_id) {
			if (this.chat_messages.length === 0) return;
			await this.new_chat();
			return;
		}
		const title = this.chats[this.active_chat_id]?.t || this.derive_chat_title();
		const u = Date.now();
		if (this.chats[this.active_chat_id]) {
			this.chats[this.active_chat_id].t = title;
			this.chats[this.active_chat_id].m = [...this.chat_messages];
			this.chats[this.active_chat_id].u = u;
			this.chats = { ...this.chats };
		}
		await this.chat_api('update', { i: this.active_chat_id, t: title, m: this.chat_messages, u });
	}

	derive_chat_title(): string {
		const first = this.chat_messages.find((m) => m.role === 'user' && m.content.trim());
		if (!first) return 'new chat';
		return first.content.trim().slice(0, 60).toLowerCase();
	}

	async new_chat() {
		const id = crypto.randomUUID();
		const title = this.derive_chat_title() || 'new chat';
		const u = Date.now();
		this.active_chat_id = id;
		this.chat_messages = [];
		this.chats[id] = { i: id, t: title, m: [], u };
		this.chats = { ...this.chats };
		if (this._user_id) {
			await this.chat_api('create', { i: id, t: title, m: [], u });
		}
	}

	async search_chats(q: string) {
		if (!q.trim()) {
			this.chat_search_hits = [];
			this.chat_search_q = '';
			return [];
		}
		this.chat_search_q = q;
		const data: any = await this.chat_api('search', { q });
		if (!data?.ok) {
			this.chat_search_hits = [];
			return [];
		}
		this.chat_search_hits = data.hits || [];
		return this.chat_search_hits;
	}

	async resume_chat(id: string) {
		await this.load_chat(id);
	}

	async delete_chat(id: string) {
		if (!id || !this.chats[id]) return;
		delete this.chats[id];
		this.chats = { ...this.chats };
		this.chat_search_hits = this.chat_search_hits.filter((h: any) => h.i !== id);
		if (this.active_chat_id === id) {
			const remaining = Object.values(this.chats).sort((a, b) => b.u - a.u)[0];
			if (remaining) await this.load_chat(remaining.i);
			else {
				this.active_chat_id = '';
				this.chat_messages = [];
			}
		}
		if (this._user_id) await this.chat_api('delete', { i: id });
	}
}
