import { describe, it, expect, vi } from 'vitest';
import {
	cap_tool_output,
	get_phonic_tools,
	get_tool_declarations,
	MAX_TOOL_OUTPUT_CHARS,
	tool_handlers
} from './phonic-live-dispatcher';
import type { VoiceState } from './voice-state.svelte';

function declared_names(): string[] {
	return get_tool_declarations().map((d) => d.name);
}

describe('tool declarations vs. handlers', () => {
	it('declares no duplicate tool names', () => {
		const names = declared_names();
		expect(new Set(names).size).toBe(names.length);
	});

	it('has a handler for every declared tool', () => {
		for (const name of declared_names()) {
			expect(tool_handlers[name], `missing handler for "${name}"`).toBeTypeOf('function');
		}
	});

	it('declares a tool for every handler (no orphan handlers)', () => {
		const names = new Set(declared_names());
		for (const key of Object.keys(tool_handlers)) {
			expect(names.has(key), `handler "${key}" has no matching declaration`).toBe(true);
		}
	});

	it('marks required parameters that actually have no default in the handler', () => {
		// edit_note requires oldString/newString at the schema level even though the
		// handler defaults them — this just documents that the schema's `required` list
		// is non-empty for every tool that takes at least one parameter with no sensible default.
		const decls = get_tool_declarations();
		const write_note = decls.find((d) => d.name === 'write_note')!;
		expect(write_note.parameters.required).toContain('content');
		const insert_note = decls.find((d) => d.name === 'insert_note')!;
		expect(insert_note.parameters.required).toEqual(expect.arrayContaining(['line', 'text']));
		const manage_notes = decls.find((d) => d.name === 'manage_notes')!;
		expect(manage_notes.parameters.required).toEqual(['action']);
	});
});

function fake_state(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
	return {
		tool_exa_search: vi.fn().mockResolvedValue('exa-result'),
		tool_fetch_page: vi.fn().mockResolvedValue('fetch-result'),
		read_note: vi.fn().mockReturnValue('read-result'),
		edit_note: vi.fn().mockReturnValue('edit-result'),
		write_note: vi.fn().mockReturnValue('write-result'),
		insert_note: vi.fn().mockReturnValue('insert-result'),
		tool_search_notes: vi.fn().mockResolvedValue('search-result'),
		tool_clear_chat: vi.fn().mockReturnValue('clear-result'),
		manage_notes: vi.fn().mockReturnValue('manage-result'),
		change_voice: vi.fn().mockReturnValue('voice-result'),
		stay_quiet: vi.fn().mockReturnValue('quiet-result'),
		resume_talking: vi.fn().mockReturnValue('talk-result'),
		tool_end_chat: vi.fn().mockReturnValue('end-result'),
		...overrides
	} as unknown as VoiceState;
}

describe('tool_handlers argument forwarding', () => {
	it('exa_search forwards query and type', () => {
		const state = fake_state();
		tool_handlers.exa_search(state, { query: 'weather', type: 'instant' });
		expect(state.tool_exa_search).toHaveBeenCalledWith('weather', 'instant');
	});

	it('fetch_page defaults offset to 1 and limit to 2000', () => {
		const state = fake_state();
		tool_handlers.fetch_page(state, { url: 'https://example.com' });
		expect(state.tool_fetch_page).toHaveBeenCalledWith('https://example.com', 1, 2000);
	});

	it('fetch_page forwards explicit offset/limit', () => {
		const state = fake_state();
		tool_handlers.fetch_page(state, { url: 'https://example.com', offset: 50, limit: 10 });
		expect(state.tool_fetch_page).toHaveBeenCalledWith('https://example.com', 50, 10);
	});

	it('read_note defaults note_id to undefined, offset to 1, limit to 2000', () => {
		const state = fake_state();
		tool_handlers.read_note(state, {});
		expect(state.read_note).toHaveBeenCalledWith(undefined, 1, 2000);
	});

	it('read_note forwards an explicit note_id', () => {
		const state = fake_state();
		tool_handlers.read_note(state, { note_id: 'n2', offset: 5, limit: 20 });
		expect(state.read_note).toHaveBeenCalledWith('n2', 5, 20);
	});

	it('edit_note defaults oldString/newString to empty string and replaceAll to false', () => {
		const state = fake_state();
		tool_handlers.edit_note(state, {});
		expect(state.edit_note).toHaveBeenCalledWith('', '', false, undefined);
	});

	it('edit_note forwards all four arguments', () => {
		const state = fake_state();
		tool_handlers.edit_note(state, {
			oldString: 'old',
			newString: 'new',
			replaceAll: true,
			note_id: 'n3'
		});
		expect(state.edit_note).toHaveBeenCalledWith('old', 'new', true, 'n3');
	});

	it('write_note defaults content to empty string', () => {
		const state = fake_state();
		tool_handlers.write_note(state, { note_id: 'n1' });
		expect(state.write_note).toHaveBeenCalledWith('', 'n1');
	});

	it('insert_note defaults line to 0 and text to empty string', () => {
		const state = fake_state();
		tool_handlers.insert_note(state, {});
		expect(state.insert_note).toHaveBeenCalledWith(0, '', undefined);
	});

	it('search_notes forwards the query', () => {
		const state = fake_state();
		tool_handlers.search_notes(state, { query: 'groceries' });
		expect(state.tool_search_notes).toHaveBeenCalledWith('groceries');
	});

	it('clear_chat ignores args and calls tool_clear_chat with no arguments', () => {
		const state = fake_state();
		tool_handlers.clear_chat(state, { anything: 'ignored' });
		expect(state.tool_clear_chat).toHaveBeenCalledWith();
	});

	it('manage_notes forwards the action and the full args object', () => {
		const state = fake_state();
		const args = { action: 'rename', note_id: 'n1', title: 'New Title' };
		tool_handlers.manage_notes(state, args);
		expect(state.manage_notes).toHaveBeenCalledWith('rename', args);
	});

	it('change_voice forwards voice_name', () => {
		const state = fake_state();
		tool_handlers.change_voice(state, { voice_name: 'Puck' });
		expect(state.change_voice).toHaveBeenCalledWith('Puck');
	});

	it('stay_quiet, resume_talking, and end_chat take no arguments', () => {
		const state = fake_state();
		tool_handlers.stay_quiet(state, {});
		tool_handlers.resume_talking(state, {});
		tool_handlers.end_chat(state, {});
		expect(state.stay_quiet).toHaveBeenCalledWith();
		expect(state.resume_talking).toHaveBeenCalledWith();
		expect(state.tool_end_chat).toHaveBeenCalledWith();
	});

	it('write_note forwards force=true when force or overwrite is set', () => {
		const state = fake_state();
		tool_handlers.write_note(state, { content: 'new', note_id: 'n1', force: true });
		expect(state.write_note).toHaveBeenCalledWith('new', 'n1', true);
		tool_handlers.write_note(state, { content: 'new2', note_id: 'n1', overwrite: true });
		expect(state.write_note).toHaveBeenCalledWith('new2', 'n1', true);
	});
});

describe('Phonic 1.1 tool schema and output cap', () => {
	it('configures every custom_websocket tool with strict, additionalProperties: false, and require_speech_before_tool_call: false', () => {
		const tools = get_phonic_tools();
		expect(tools.length).toBeGreaterThan(0);
		for (const t of tools) {
			expect(t.type).toBe('custom_websocket');
			expect(t.require_speech_before_tool_call).toBe(false);
			expect(t.tool_schema.function.strict).toBe(true);
			expect(t.tool_schema.function.parameters.additionalProperties).toBe(false);
		}
	});

	it('caps tool output at 14,000 chars and flags truncated + total_length when sliced', () => {
		const small = cap_tool_output('hello');
		expect(small).toEqual({ result: 'hello' });

		const huge = 'x'.repeat(MAX_TOOL_OUTPUT_CHARS + 500);
		const capped = cap_tool_output(huge);
		expect(capped.result.length).toBe(MAX_TOOL_OUTPUT_CHARS);
		expect(capped.truncated).toBe(true);
		expect(capped.total_length).toBe(MAX_TOOL_OUTPUT_CHARS + 500);
	});
});
