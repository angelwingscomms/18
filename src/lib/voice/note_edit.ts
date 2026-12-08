export type EditResult =
	| { ok: true; content: string; message: string; at: number }
	| { ok: false; error: string };

export type NoteEditMode = 'append' | 'prepend' | 'patch' | 'replace';

export interface NoteEditOptions {
	mode?: NoteEditMode;
	oldString?: string;
	newString?: string;
	find?: string;
	replace?: string;
	after?: string;
	before?: string;
	insert?: string;
	text?: string;
	replaceAll?: boolean;
	force?: boolean;
	overwrite?: boolean;
}

/** `at` is the character offset into the ORIGINAL content where the edit landed — used to
 *  compute which line to highlight/scroll to in the editor. */
export function apply_edit(
	content: string,
	oldString: string,
	newString: string,
	replaceAll = false
): EditResult {
	if (oldString === '') {
		const glue = content && !content.endsWith('\n') ? '\n' : '';
		return {
			ok: true,
			content: content + glue + newString,
			message: 'Appended to note.',
			at: content.length
		};
	}
	if (replaceAll) {
		const count = content.split(oldString).length - 1;
		if (count === 0) return { ok: false, error: 'oldString not found in note.' };
		return {
			ok: true,
			content: content.split(oldString).join(newString),
			message: `Replaced ${count} occurrence(s) in note.`,
			at: content.indexOf(oldString)
		};
	}
	const first = content.indexOf(oldString);
	if (first === -1) return { ok: false, error: 'oldString not found in note.' };
	const last = content.lastIndexOf(oldString);
	if (first !== last)
		return { ok: false, error: 'Found multiple matches. Use replaceAll or provide more context.' };
	return {
		ok: true,
		content: content.slice(0, first) + newString + content.slice(first + oldString.length),
		message: 'Edited note.',
		at: first
	};
}

export function apply_note_edit(content: string, opts: NoteEditOptions): EditResult {
	const mode = opts.mode;

	if (mode === 'append') {
		const text = opts.text ?? opts.insert ?? opts.newString ?? '';
		const glue = content && !content.endsWith('\n') ? '\n' : '';
		return {
			ok: true,
			content: content + glue + text,
			message: 'Appended to note.',
			at: content.length
		};
	}

	if (mode === 'prepend') {
		const text = opts.text ?? opts.insert ?? opts.newString ?? '';
		const glue = content && text && !text.endsWith('\n') ? '\n' : '';
		return {
			ok: true,
			content: text + glue + content,
			message: 'Prepended to note.',
			at: 0
		};
	}

	if (mode === 'replace') {
		const text = opts.text ?? opts.newString ?? opts.replace ?? '';
		if (content.trim().length > 0 && !opts.force && !opts.overwrite) {
			return {
				ok: false,
				error:
					'Note already has content. Use mode "append", "prepend", or "patch" for non-destructive edits, or pass force: true (or overwrite: true) to confirm replacing the entire note.'
			};
		}
		return {
			ok: true,
			content: text,
			message: 'Replaced note content.',
			at: 0
		};
	}

	if (mode === 'patch' || opts.after !== undefined || opts.before !== undefined || opts.find !== undefined) {
		if (opts.after !== undefined && opts.after !== '') {
			const insert = opts.insert ?? opts.text ?? opts.newString ?? '';
			const first = content.indexOf(opts.after);
			if (first === -1) return { ok: false, error: 'after anchor not found in note.' };
			const last = content.lastIndexOf(opts.after);
			if (first !== last) {
				return { ok: false, error: 'Found multiple matches for after anchor. Provide more context.' };
			}
			const pos = first + opts.after.length;
			return {
				ok: true,
				content: content.slice(0, pos) + insert + content.slice(pos),
				message: 'Patched note (inserted after anchor).',
				at: pos
			};
		}

		if (opts.before !== undefined && opts.before !== '') {
			const insert = opts.insert ?? opts.text ?? opts.newString ?? '';
			const first = content.indexOf(opts.before);
			if (first === -1) return { ok: false, error: 'before anchor not found in note.' };
			const last = content.lastIndexOf(opts.before);
			if (first !== last) {
				return { ok: false, error: 'Found multiple matches for before anchor. Provide more context.' };
			}
			return {
				ok: true,
				content: content.slice(0, first) + insert + content.slice(first),
				message: 'Patched note (inserted before anchor).',
				at: first
			};
		}

		const target = opts.find ?? opts.oldString ?? '';
		const replacement = opts.replace ?? opts.newString ?? opts.text ?? '';
		if (target === '' && mode === 'patch') {
			return {
				ok: false,
				error: 'patch mode requires "find" (or "oldString"), "after", or "before".'
			};
		}
		return apply_edit(content, target, replacement, opts.replaceAll ?? false);
	}

	return apply_edit(content, opts.oldString ?? '', opts.newString ?? '', opts.replaceAll ?? false);
}
