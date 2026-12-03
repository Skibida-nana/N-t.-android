export interface PreparedAndroidAssetsResult {
  ok: boolean;
  fileCount: number;
  totalBytes: number;
  targetDir: string;
  errors: string[];
}

export function validateBuiltAndroidHtml(html: string): string[];
export function prepareAndroidAssets(rootDir?: string): PreparedAndroidAssetsResult;
