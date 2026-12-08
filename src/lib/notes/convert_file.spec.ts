import { describe, expect, it, vi } from 'vitest';
import {
	ACCEPTED_FILE_TYPES,
	convert_file_to_note,
	get_extension,
	title_from_filename,
	type AnydocConverter
} from './convert_file';

function make_file(name: string, content: string | Uint8Array, type = ''): File {
	const blobPart = typeof content === 'string' ? content : new Uint8Array(content);
	return new File([blobPart], name, { type });
}

describe('title_from_filename', () => {
	it('strips the file extension', () => {
		expect(title_from_filename('Quarterly Report.pdf')).toBe('Quarterly Report');
		expect(title_from_filename('notes.v2.markdown')).toBe('notes.v2');
		expect(title_from_filename('README')).toBe('README');
		expect(title_from_filename('.hidden')).toBe('.hidden');
	});

	it('falls back to Note for empty names', () => {
		expect(title_from_filename('   ')).toBe('Note');
	});
});

describe('get_extension', () => {
	it('returns lowercase extension with leading dot', () => {
		expect(get_extension('Doc.DOCX')).toBe('.docx');
		expect(get_extension('path/to/file.MD')).toBe('.md');
		expect(get_extension('Makefile')).toBe('');
	});
});

describe('convert_file_to_note', () => {
	it('reads plain text and markdown files directly', async () => {
		const md = make_file('meeting-notes.md', '# Standup\n- Shipped Phonic 1.1');
		const res = await convert_file_to_note(md);
		expect(res).toEqual({
			title: 'meeting-notes',
			content: '# Standup\n- Shipped Phonic 1.1'
		});

		const json = make_file('config.json', '{"ok":true}');
		expect(await convert_file_to_note(json)).toEqual({
			title: 'config',
			content: '{"ok":true}'
		});
	});

	it('converts document formats through anydoc converter', async () => {
		const converter: AnydocConverter = {
			formatFromPath: vi.fn(() => 'docx' as const),
			toMarkdownBytes: vi.fn(() => '# Hello\n\nConverted body')
		};
		const file = make_file('Spec.docx', new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
		const res = await convert_file_to_note(file, { converter });

		expect(converter.formatFromPath).toHaveBeenCalledWith('Spec.docx');
		expect(converter.toMarkdownBytes).toHaveBeenCalledWith(expect.any(Uint8Array), 'docx');
		expect(res).toEqual({
			title: 'Spec',
			content: '# Hello\n\nConverted body'
		});
	});

	it('surfaces a clear error for scanned PDFs needing OCR', async () => {
		const ocrErr = Object.assign(new Error('needs ocr'), {
			code: 'needsOcr',
			pages: [1, 2],
			pageCount: 2
		});
		const converter: AnydocConverter = {
			formatFromPath: () => 'pdf',
			toMarkdownBytes: () => {
				throw ocrErr;
			}
		};
		const file = make_file('scan.pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46]));
		await expect(convert_file_to_note(file, { converter })).rejects.toThrow(
			/scanned PDF.*2 image-only pages/i
		);
	});

	it('surfaces a clear error when conversion produces empty output', async () => {
		const converter: AnydocConverter = {
			formatFromPath: () => 'pdf',
			toMarkdownBytes: () => '   \n  '
		};
		const file = make_file('blank.pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46]));
		await expect(convert_file_to_note(file, { converter })).rejects.toThrow(
			/no extractable text/i
		);
	});

	it('rejects unsupported file extensions', async () => {
		const file = make_file('photo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
		await expect(convert_file_to_note(file)).rejects.toThrow(/Unsupported file type "\.png"/);
	});

	it('exports accepted file extensions including text and office formats', () => {
		expect(ACCEPTED_FILE_TYPES).toContain('.md');
		expect(ACCEPTED_FILE_TYPES).toContain('.pdf');
		expect(ACCEPTED_FILE_TYPES).toContain('.docx');
		expect(ACCEPTED_FILE_TYPES).toContain('.csv');
	});
});
