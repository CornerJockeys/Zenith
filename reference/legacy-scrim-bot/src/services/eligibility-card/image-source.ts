import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

function toDataUri(buffer: Buffer, mimeType: string): string {
  return `data:${mimeType};base64,${buffer.toString('base64')}`;
}

export async function loadTeamLogoDataUri(localPath: string): Promise<string | null> {
  if (!existsSync(localPath)) return null;
  return toDataUri(await readFile(localPath), 'image/png');
}
