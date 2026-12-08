import { describe, expect, it } from 'vitest';
import { apply_edit, apply_note_edit } from './note_edit';

describe('apply_edit', () => {
	it('appends to empty note with no leading newline', () => {
		const r = apply_edit('', '', 'hello');
		expect(r).toEqual({ ok: true, content: 'hello', message: 'Appended to note.', at: 0 });
	});

	it('appends with a newline glue when note has no trailing newline', () => {
		const r = apply_edit('line1', '', 'line2');
		expect(r).toEqual({ ok: true, content: 'line1\nline2', message: 'Appended to note.', at: 5 });
	});

	it('does not double up when note already ends with a newline', () => {
		const r = apply_edit('line1\n', '', 'line2');
		expect(r).toEqual({ ok: true, content: 'line1\nline2', message: 'Appended to note.', at: 6 });
	});

	it('replaces a unique match', () => {
		const r = apply_edit('milk\neggs\nbread', 'eggs', 'cheese');
		expect(r).toEqual({ ok: true, content: 'milk\ncheese\nbread', message: 'Edited note.', at: 5 });
	});

	it('errors when oldString is not found', () => {
		const r = apply_edit('milk\neggs', 'butter', 'x');
		expect(r).toEqual({ ok: false, error: 'oldString not found in note.' });
	});

	it('errors on ambiguous match without replaceAll', () => {
		const r = apply_edit('a\na\na', 'a', 'b');
		expect(r).toEqual({
			ok: false,
			error: 'Found multiple matches. Use replaceAll or provide more context.'
		});
	});

	it('replaceAll replaces every occurrence and reports the count', () => {
		const r = apply_edit('a\na\na', 'a', 'b', true);
		expect(r).toEqual({
			ok: true,
			content: 'b\nb\nb',
			message: 'Replaced 3 occurrence(s) in note.',
			at: 0
		});
	});

	it('replaceAll errors when nothing matches', () => {
		const r = apply_edit('x\nx', 'a', 'b', true);
		expect(r).toEqual({ ok: false, error: 'oldString not found in note.' });
	});
});

describe('apply_note_edit', () => {
	it('supports append mode non-destructively', () => {
		const r = apply_note_edit('milk', { mode: 'append', text: 'eggs' });
		expect(r).toEqual({ ok: true, content: 'milk\neggs', message: 'Appended to note.', at: 4 });
	});

	it('supports prepend mode non-destructively', () => {
		const r = apply_note_edit('eggs', { mode: 'prepend', text: 'milk' });
		expect(r).toEqual({ ok: true, content: 'milk\neggs', message: 'Prepended to note.', at: 0 });
	});

	it('supports patch mode with find/replace', () => {
		const r = apply_note_edit('milk\neggs\nbread', {
			mode: 'patch',
			find: 'eggs',
			replace: 'cheese'
		});
		expect(r).toEqual({ ok: true, content: 'milk\ncheese\nbread', message: 'Edited note.', at: 5 });
	});

	it('supports patch mode with after/insert', () => {
		const r = apply_note_edit('milk\nbread', {
			mode: 'patch',
			after: 'milk',
			insert: '\neggs'
		});
		expect(r).toEqual({
			ok: true,
			content: 'milk\neggs\nbread',
			message: 'Patched note (inserted after anchor).',
			at: 4
		});
	});

	it('supports patch mode with before/insert', () => {
		const r = apply_note_edit('milk\nbread', {
			mode: 'patch',
			before: 'bread',
			insert: 'eggs\n'
		});
		expect(r).toEqual({
			ok: true,
			content: 'milk\neggs\nbread',
			message: 'Patched note (inserted before anchor).',
			at: 5
		});
	});

	it('guards replace mode on non-empty notes unless force or overwrite is true', () => {
		const blocked = apply_note_edit('existing content', { mode: 'replace', text: 'new' });
		expect(blocked.ok).toBe(false);
		if (!blocked.ok) {
			expect(blocked.error).toContain('append');
			expect(blocked.error).toContain('force: true');
		}

		const forced = apply_note_edit('existing content', {
			mode: 'replace',
			text: 'new',
			force: true
		});
		expect(forced).toEqual({
			ok: true,
			content: 'new',
			message: 'Replaced note content.',
			at: 0
		});

		const overwritten = apply_note_edit('existing content', {
			mode: 'replace',
			text: 'new2',
			overwrite: true
		});
		expect(overwritten).toEqual({
			ok: true,
			content: 'new2',
			message: 'Replaced note content.',
			at: 0
		});
	});

	it('allows replace mode without force on an empty note', () => {
		const r = apply_note_edit('', { mode: 'replace', text: 'fresh' });
		expect(r).toEqual({ ok: true, content: 'fresh', message: 'Replaced note content.', at: 0 });
	});
});
