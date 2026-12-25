/** Loads a gzipped binary from public/. Some hosts already undo the gzip, so check the magic. */
export async function fetchGzip(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const raw = await response.arrayBuffer();
  const head = new Uint8Array(raw, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return raw;
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/** URL of a file in public/, valid on the web and inside a desktop shell. */
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`;
