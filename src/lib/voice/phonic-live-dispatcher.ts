import type { VoiceState } from './voice-state.svelte';

export function get_tool_declarations() {
	return [
		{
			name: 'exa_search',
			description: 'Search the web for current, up-to-date information.',
			parameters: {
				type: 'object',
				properties: {
					query: {
						type: 'string',
						description: 'The search query'
					},
					type: {
						type: 'string',
						description:
							'Search depth. Recommended types (favored):\n- "instant" (~250ms): fastest, use for simple factoid queries where latency matters most — this is the best default for voice.\n- "auto" (~1s): balanced speed/quality, use when instant is too shallow.\n- "deep-reasoning" (12-40s): maximum depth, use for complex multi-source research.\n\nAlso available (use sparingly):\n- "fast" (~450ms): middle ground between instant and auto.\n- "deep-lite" (~4s): lightweight synthesized output.\n- "deep" (4-15s): full multi-step reasoning.',
						default: 'auto'
					}
				},
				required: ['query']
			}
		},
		{
			name: 'fetch_page',
			description:
				'Fetch and read the content of a webpage. Use offset/limit to paginate through long content (like reading a book page by page).',
			parameters: {
				type: 'object',
				properties: {
					url: {
						type: 'string',
						description: 'The full URL to fetch (e.g. https://example.com/page)'
					},
					offset: {
						type: 'number',
						description: 'Line number to start reading from (1-indexed, default 1)'
					},
					limit: {
						type: 'number',
						description: 'Maximum number of lines to return (default 2000)'
					}
				},
				required: ['url']
			}
		},
		{
			name: 'read_note',
			description: 'Read lines from a note. If note_id is omitted, reads the active note.',
			parameters: {
				type: 'object',
				properties: {
					note_id: {
						type: 'string',
						description: 'The note handle to read, e.g. "n1" (omit for active note)'
					},
					offset: {
						type: 'number',
						description: 'Line number to start reading from (1-indexed, default 1)'
					},
					limit: {
						type: 'number',
						description: 'Maximum number of lines to read (default 2000)'
					}
				}
			}
		},
		{
			name: 'edit_note',
			description:
				'Safely edit a note. Supports non-destructive modes: "append" (add to end), "prepend" (add to start), "patch" (exact find/replace, or insert after/before an anchor), and "replace" (guarded: requires force=true or overwrite=true if the note already has content). If note_id is omitted, edits the active note. Errors return the current note content so you can retry immediately.',
			parameters: {
				type: 'object',
				properties: {
					note_id: {
						type: 'string',
						description: 'The note handle to edit, e.g. "n1" (omit for active note)'
					},
					mode: {
						type: 'string',
						enum: ['append', 'prepend', 'patch', 'replace'],
						description:
							'Edit mode: "append", "prepend", "patch" (find/replace or after/before insert), or "replace" (requires force=true if non-empty).'
					},
					oldString: {
						type: 'string',
						description: 'The exact text in the note to replace (empty = append newString)'
					},
					newString: {
						type: 'string',
						description: 'The replacement or inserted text'
					},
					find: {
						type: 'string',
						description: 'Exact text to find in patch mode'
					},
					replace: {
						type: 'string',
						description: 'Replacement text for find in patch mode'
					},
					after: {
						type: 'string',
						description: 'Unique anchor text to insert immediately after in patch mode'
					},
					before: {
						type: 'string',
						description: 'Unique anchor text to insert immediately before in patch mode'
					},
					insert: {
						type: 'string',
						description: 'Text to insert for after/before patch mode'
					},
					text: {
						type: 'string',
						description: 'Text for append, prepend, or replace mode'
					},
					replaceAll: {
						type: 'boolean',
						description: 'Replace all occurrences instead of just the first (default false)'
					},
					force: {
						type: 'boolean',
						description: 'Confirm overwriting a non-empty note in replace mode'
					},
					overwrite: {
						type: 'boolean',
						description: 'Alias for force when confirming a full note replace'
					}
				}
			}
		},
		{
			name: 'write_note',
			description:
				"Replace a note's entire content. Guarded: if the note already has content, you must pass force=true (or overwrite=true) to confirm overwriting, or use edit_note with append/prepend/patch instead.",
			parameters: {
				type: 'object',
				properties: {
					note_id: {
						type: 'string',
						description: 'The note handle to write, e.g. "n1" (omit for active note)'
					},
					content: {
						type: 'string',
						description: 'The full new content of the note'
					},
					force: {
						type: 'boolean',
						description: 'Set to true to confirm overwriting a non-empty note'
					},
					overwrite: {
						type: 'boolean',
						description: 'Alias for force when confirming overwriting a non-empty note'
					}
				},
				required: ['content']
			}
		},
		{
			name: 'insert_note',
			description:
				'Insert text as new line(s) after a given line number in a note, without needing to match existing text.',
			parameters: {
				type: 'object',
				properties: {
					note_id: {
						type: 'string',
						description: 'The note handle to insert into, e.g. "n1" (omit for active note)'
					},
					line: {
						type: 'number',
						description:
							'Insert after this line number (1-indexed). Use 0 to insert at the very start.'
					},
					text: {
						type: 'string',
						description: 'The text to insert (can be multiple lines)'
					}
				},
				required: ['line', 'text']
			}
		},
		{
			name: 'search_notes',
			description:
				"Semantically search across all of the user's notes and return the best-matching ones. Use this when the user asks you to find a note by topic rather than by name.",
			parameters: {
				type: 'object',
				properties: {
					query: {
						type: 'string',
						description: 'What to search for'
					}
				},
				required: ['query']
			}
		},
		{
			name: 'clear_chat',
			description: 'Clear all chat messages.',
			parameters: {
				type: 'object',
				properties: {}
			}
		},
		{
			name: 'manage_notes',
			description:
				'Manage notes other than editing their content: list all notes, create a new one, delete one, rename one, or focus one as the active note shown in the editor.',
			parameters: {
				type: 'object',
				properties: {
					action: {
						type: 'string',
						description: 'One of: "list", "create", "delete", "rename", "focus".'
					},
					note_id: {
						type: 'string',
						description:
							'Note handle, e.g. "n1". Required for delete; omit for the active note on rename/focus.'
					},
					title: {
						type: 'string',
						description: 'Required for create and rename.'
					},
					content: {
						type: 'string',
						description: 'Optional initial content, only used for create.'
					}
				},
				required: ['action']
			}
		},
		{
			name: 'change_voice',
			description:
				'Change the voice the assistant speaks with. The live session will be restarted to apply the new voice.',
			parameters: {
				type: 'object',
				properties: {
					voice_name: {
						type: 'string',
						description: 'The voice name to use (e.g. Kore, Charon, Puck, Aoede).'
					}
				},
				required: ['voice_name']
			}
		},
		{
			name: 'stay_quiet',
			description:
				'Mute your voice and hide your chat replies, while you keep listening and keep working (including calling tools) normally. Call this when the user says things like "stay quiet", "stop talking", "shush", "quiet down" — they want a break from hearing/seeing you, not from you listening.',
			parameters: {
				type: 'object',
				properties: {}
			}
		},
		{
			name: 'resume_talking',
			description:
				'Unmute your voice and start replying normally again. Call this when the user asks you to resume, unmute, stop being quiet, or calls your name / addresses you directly (e.g. "Phonic", "hey chat", "hey live") while quiet mode is active.',
			parameters: {
				type: 'object',
				properties: {}
			}
		},
		{
			name: 'end_chat',
			description:
				'End the conversation and disconnect entirely. Call this only when the user clearly wants to end the session for good (e.g. "end chat", "hang up", "disconnect", "we\'re done") — NOT when they just want quiet, which is stay_quiet instead. After end_chat the user must manually reconnect to talk to you again.',
			parameters: {
				type: 'object',
				properties: {}
			}
		}
	];
}

export const MAX_TOOL_OUTPUT_CHARS = 14000;

export function cap_tool_output(
	result: string,
	maxChars = MAX_TOOL_OUTPUT_CHARS
): { result: string; truncated?: boolean; total_length?: number } {
	if (result.length <= maxChars) return { result };
	return {
		result: result.slice(0, maxChars),
		truncated: true,
		total_length: result.length
	};
}

export function get_phonic_tools() {
	return get_tool_declarations().map((d) => ({
		type: 'custom_websocket' as const,
		tool_schema: {
			type: 'function' as const,
			function: {
				name: d.name,
				description: d.description,
				parameters: { ...d.parameters, additionalProperties: false },
				strict: true
			}
		},
		execution_mode: 'sync' as const,
		require_speech_before_tool_call: false,
		tool_call_output_timeout_ms: 60000
	}));
}

export type ToolHandler = (
	state: VoiceState,
	args: Record<string, any>
) => string | Promise<string>;

export const tool_handlers: Record<string, ToolHandler> = {
	exa_search: (state, args) => state.tool_exa_search(args.query, args.type),
	fetch_page: (state, args) =>
		state.tool_fetch_page(args.url, args.offset ?? 1, args.limit ?? 2000),
	read_note: (state, args) => state.read_note(args.note_id, args.offset ?? 1, args.limit ?? 2000),
	edit_note: (state, args) => {
		const has_structured =
			args.mode !== undefined ||
			args.find !== undefined ||
			args.replace !== undefined ||
			args.after !== undefined ||
			args.before !== undefined ||
			args.insert !== undefined ||
			args.text !== undefined ||
			args.force !== undefined ||
			args.overwrite !== undefined;
		if (has_structured) {
			return state.edit_note(
				args.oldString ?? '',
				args.newString ?? '',
				args.replaceAll ?? false,
				args.note_id,
				args
			);
		}
		return state.edit_note(
			args.oldString ?? '',
			args.newString ?? '',
			args.replaceAll ?? false,
			args.note_id
		);
	},
	write_note: (state, args) =>
		args.force || args.overwrite
			? state.write_note(args.content ?? '', args.note_id, true)
			: state.write_note(args.content ?? '', args.note_id),
	insert_note: (state, args) => state.insert_note(args.line ?? 0, args.text ?? '', args.note_id),
	search_notes: (state, args) => state.tool_search_notes(args.query),
	clear_chat: (state) => state.tool_clear_chat(),
	manage_notes: (state, args) => state.manage_notes(args.action, args),
	change_voice: (state, args) => state.change_voice(args.voice_name),
	stay_quiet: (state) => state.stay_quiet(),
	resume_talking: (state) => state.resume_talking(),
	end_chat: (state) => state.tool_end_chat()
};
