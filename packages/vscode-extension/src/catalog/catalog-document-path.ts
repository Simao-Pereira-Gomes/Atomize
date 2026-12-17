interface DocumentUri {
	fsPath: string;
	toString(): string;
}

const backingPaths = new Map<string, string>();

export function rememberCatalogDocumentPath(uri: DocumentUri, path: string): void {
	backingPaths.set(uri.toString(), path);
}

export function forgetCatalogDocumentPath(uri: DocumentUri): void {
	backingPaths.delete(uri.toString());
}

export function resolveDocumentPath(uri: DocumentUri): string {
	return backingPaths.get(uri.toString()) ?? uri.fsPath;
}

/**
 * True when the document has no file behind it to load from: an untitled buffer (such as an AI
 * draft), or a non-file document with no remembered backing path. Its text is all there is.
 */
export function isUnsavedDraft(doc: { isUntitled?: boolean; uri: DocumentUri & { scheme?: string } }): boolean {
	if (doc.isUntitled) return true;
	const scheme = doc.uri.scheme;
	return scheme !== undefined && scheme !== 'file' && !backingPaths.has(doc.uri.toString());
}
