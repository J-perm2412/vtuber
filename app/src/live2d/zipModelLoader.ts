import JSZip from 'jszip';

export interface PreparedLive2DFileSet {
  files: File[];
  modelName: string;
  model3Path: string;
}

const IGNORED_PATH_PATTERNS = [
  /(^|\/)__MACOSX(\/|$)/i,
  /(^|\/)\.DS_Store$/i,
  /(^|\/)Thumbs\.db$/i,
];

function sanitizePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

export function isIgnoredArchiveEntry(rawPath: string): boolean {
  const clean = sanitizePath(rawPath);
  if (!clean || clean.endsWith('/')) return true;
  return IGNORED_PATH_PATTERNS.some((pattern) => pattern.test(clean));
}

/**
 * Filters macOS/Windows junk entries and strips a single shared top-level root folder
 * (e.g. `Kazusa/Kazusa.model3.json` -> `Kazusa.model3.json`) while preserving
 * internal relative subfolders (`Kazusa.2048/texture_00.png`).
 */
export function normalizeZipEntryPaths(rawPaths: string[]): Map<string, string> {
  const validEntries: Array<{ raw: string; clean: string }> = [];
  for (const raw of rawPaths) {
    if (isIgnoredArchiveEntry(raw)) continue;
    validEntries.push({ raw, clean: sanitizePath(raw) });
  }

  if (validEntries.length === 0) {
    return new Map();
  }

  const firstSegments = validEntries.map((entry) => {
    const parts = entry.clean.split('/');
    return parts.length > 1 ? parts[0] : '';
  });

  const candidateRoot = firstSegments[0];
  const hasSharedRoot =
    candidateRoot.length > 0 &&
    firstSegments.every((seg) => seg === candidateRoot);

  const prefix = hasSharedRoot ? `${candidateRoot}/` : '';
  const result = new Map<string, string>();
  for (const entry of validEntries) {
    const stripped =
      hasSharedRoot && entry.clean.startsWith(prefix)
        ? entry.clean.slice(prefix.length)
        : entry.clean;
    if (stripped.length > 0) {
      result.set(entry.raw, stripped);
    }
  }
  return result;
}

/**
 * Finds the best `.model3.json` (or legacy `.model.json`) entry path,
 * preferring the shallowest path when nested archives exist.
 */
export function findModel3JsonPath(paths: string[]): string | null {
  const candidates = paths.filter((p) => {
    const lower = p.toLowerCase();
    return lower.endsWith('.model3.json') || lower.endsWith('.model.json');
  });
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const depthDiff = a.split('/').length - b.split('/').length;
    if (depthDiff !== 0) return depthDiff;
    const aIsModel3 = a.toLowerCase().endsWith('.model3.json') ? 0 : 1;
    const bIsModel3 = b.toLowerCase().endsWith('.model3.json') ? 0 : 1;
    return aIsModel3 - bIsModel3 || a.localeCompare(b);
  });

  return candidates[0];
}

export function deriveModelNameFromPath(model3Path: string): string {
  const fileName = model3Path.split('/').pop() ?? model3Path;
  return (
    fileName
      .replace(/\.model3\.json$/i, '')
      .replace(/\.model\.json$/i, '')
      .trim() || 'Custom Live2D Model'
  );
}

function attachRelativePath(file: File, relativePath: string): File {
  const normalized = sanitizePath(relativePath);
  if (file.webkitRelativePath === normalized) {
    return file;
  }
  Object.defineProperty(file, 'webkitRelativePath', {
    value: normalized,
    writable: false,
    configurable: true,
    enumerable: true,
  });
  return file;
}

function inferMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

/**
 * Extracts a dropped or selected Live2D `.zip` archive in-browser using JSZip into
 * `File[]` objects with normalized `webkitRelativePath` ready for
 * `untitled-pixi-live2d-engine`'s `FileLoader`.
 */
export async function extractLive2DFilesFromZip(
  zipFile: File,
): Promise<PreparedLive2DFileSet> {
  const zip = await JSZip.loadAsync(zipFile);
  const rawPaths: string[] = [];
  zip.forEach((relativePath, entry) => {
    if (!entry.dir) {
      rawPaths.push(relativePath);
    }
  });

  const normalizedMap = normalizeZipEntryPaths(rawPaths);
  const normalizedPaths = Array.from(normalizedMap.values());
  const model3Path = findModel3JsonPath(normalizedPaths);

  if (!model3Path) {
    throw new Error(
      `Archive "${zipFile.name}" does not contain a Live2D .model3.json file.`,
    );
  }

  // Ensure every path has a consistent root prefix so FileLoader's resolveURL behaves identically across browsers
  const rootFolder = deriveModelNameFromPath(model3Path);
  const extractedFiles: File[] = [];

  for (const [rawPath, strippedPath] of normalizedMap.entries()) {
    const entry = zip.file(rawPath);
    if (!entry) continue;
    const blob = await entry.async('blob');
    const baseName = strippedPath.split('/').pop() ?? strippedPath;
    const file = new File([blob], baseName, {
      type: inferMimeType(baseName),
    });
    attachRelativePath(file, `${rootFolder}/${strippedPath}`);
    extractedFiles.push(file);
  }

  return {
    files: extractedFiles,
    modelName: rootFolder,
    model3Path: `${rootFolder}/${model3Path}`,
  };
}

/**
 * Prepares a dropped/selected multi-file or folder Live2D file list so every `File`
 * has a consistent `webkitRelativePath` for `untitled-pixi-live2d-engine`'s `FileLoader`.
 */
export function prepareDroppedLive2DFiles(
  rawFiles: File[],
): PreparedLive2DFileSet | null {
  const filtered = rawFiles.filter(
    (f) => !isIgnoredArchiveEntry(f.webkitRelativePath || f.name),
  );
  if (filtered.length === 0) return null;

  const rawPaths = filtered.map((f) => f.webkitRelativePath || f.name);
  const normalizedMap = normalizeZipEntryPaths(rawPaths);
  const normalizedPaths = Array.from(normalizedMap.values());
  const model3Path = findModel3JsonPath(normalizedPaths);
  if (!model3Path) return null;

  const rootFolder = deriveModelNameFromPath(model3Path);
  const prepared: File[] = [];

  for (const file of filtered) {
    const key = file.webkitRelativePath || file.name;
    const stripped = normalizedMap.get(key) ?? sanitizePath(file.name);
    const cloned = new File([file], file.name, {
      type: file.type || inferMimeType(file.name),
      lastModified: file.lastModified,
    });
    attachRelativePath(cloned, `${rootFolder}/${stripped}`);
    prepared.push(cloned);
  }

  return {
    files: prepared,
    modelName: rootFolder,
    model3Path: `${rootFolder}/${model3Path}`,
  };
}
