import type { ConvertErrorCode, Format, NeedsOcrError } from '@firecrawl/anydoc-wasm';

export const TEXT_EXTENSIONS = new Set([
	'.txt',
	'.md',
	'.markdown',
	'.json',
	'.html',
	'.xml',
	'.yaml',
	'.yml'
]);

export const ANYDOC_EXTENSIONS = new Set([
	'.docx',
	'.doc',
	'.docm',
	'.pdf',
	'.pptx',
	'.ppt',
	'.xlsx',
	'.xls',
	'.xlsm',
	'.xlsb',
	'.odt',
	'.ods',
	'.odp',
	'.rtf',
	'.epub',
	'.csv'
]);

export const ACCEPTED_FILE_TYPES = [...TEXT_EXTENSIONS, ...ANYDOC_EXTENSIONS].join(',');

export interface AnydocConverter {
	formatFromPath(path: string): Format | undefined;
	toMarkdownBytes(bytes: Uint8Array, format?: Format | null): string;
}

let anydoc_promise: Promise<AnydocConverter> | null = null;

async function load_anydoc(): Promise<AnydocConverter> {
	if (!anydoc_promise) {
		anydoc_promise = (async () => {
			const mod = await import('@firecrawl/anydoc-wasm');
			await mod.default();
			return {
				formatFromPath: mod.formatFromPath,
				toMarkdownBytes: mod.toMarkdownBytes
			};
		})().catch((err) => {
			anydoc_promise = null;
			throw err;
		});
	}
	return anydoc_promise;
}

export function get_extension(filename: string): string {
	const base = filename.split(/[/\\]/).pop() ?? filename;
	const dot = base.lastIndexOf('.');
	if (dot <= 0) return '';
	return base.slice(dot).toLowerCase();
}

export function title_from_filename(filename: string): string {
	const base = (filename.split(/[/\\]/).pop() ?? filename).trim();
	const dot = base.lastIndexOf('.');
	const stem = dot > 0 ? base.slice(0, dot).trim() : base;
	return stem || 'Note';
}

function format_anydoc_error(err: unknown, filename: string): Error {
	const e = err as (Error & { code?: ConvertErrorCode }) | undefined;
	const code = e?.code;
	if (code === 'needsOcr') {
		const ocr = err as NeedsOcrError;
		const count = ocr.pages?.length ?? 0;
		return new Error(
			count > 0
				? `"${filename}" appears to be a scanned PDF (${count} image-only page${count === 1 ? '' : 's'}) and has no extractable text.`
				: `"${filename}" appears to be a scanned PDF and has no extractable text.`
		);
	}
	if (code === 'encrypted') {
		return new Error(`"${filename}" is password-protected or encrypted.`);
	}
	if (code === 'malformed' || code === 'missingPart') {
		return new Error(`Could not read "${filename}" — the file appears damaged or incomplete.`);
	}
	if (code === 'resourceLimit') {
		return new Error(`"${filename}" is too large or complex to convert in the browser.`);
	}
	if (code === 'unsupported') {
		return new Error(`"${filename}" is not a supported document format.`);
	}
	return new Error(
		e?.message ? `Failed to convert "${filename}": ${e.message}` : `Failed to convert "${filename}".`
	);
}

export async function convert_file_to_note(
	file: File,
	opts?: { converter?: AnydocConverter }
): Promise<{ title: string; content: string }> {
	const ext = get_extension(file.name);
	const title = title_from_filename(file.name);

	if (TEXT_EXTENSIONS.has(ext)) {
		const content = await file.text();
		return { title, content };
	}

	if (!ANYDOC_EXTENSIONS.has(ext)) {
		throw new Error(
			ext
				? `Unsupported file type "${ext}" for "${file.name}".`
				: `Unsupported file "${file.name}" (missing file extension).`
		);
	}

	const converter = opts?.converter ?? (await load_anydoc());
	const bytes = new Uint8Array(await file.arrayBuffer());
	const format = converter.formatFromPath(file.name);

	let markdown: string;
	try {
		markdown = converter.toMarkdownBytes(bytes, format ?? null);
	} catch (err) {
		throw format_anydoc_error(err, file.name);
	}

	if (!markdown || !markdown.trim()) {
		throw new Error(
			ext === '.pdf'
				? `"${file.name}" contained no extractable text (it may be a scanned PDF).`
				: `"${file.name}" produced no readable text.`
		);
	}

	return { title, content: markdown };
}
