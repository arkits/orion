/**
 * Shrinks model GLBs for shipping: WebP textures and meshopt geometry.
 * Node names, pivots and hierarchy are left alone, because the game animates them.
 *
 *   node tools/optimize-models.mjs <raw folder> <output folder>
 */
import { copyFile, mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const [from, to] = process.argv.slice(2);
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
await mkdir(to, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});
for (const file of await readdir(from)) {
  if (!file.endsWith('.glb')) {
    if (file.endsWith('.json')) await copyFile(join(from, file), join(to, file));
    continue;
  }
  const doc = await io.read(join(from, file));
  await doc.transform(
    // Materials keep their names, because the game drives them by name.
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
    prune({ keepLeaves: true, keepAttributes: false }),
    weld(),
    reorder({ encoder: MeshoptEncoder }),
    // Quantised positions would move node pivots, so only the rest is quantised.
    quantize({ pattern: /^(NORMAL|TANGENT|TEXCOORD|COLOR)/, quantizeNormal: 10 }),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      quality: 84,
      effort: 90,
      slots: /^(?!normalTexture)/,
    }),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      quality: 92,
      effort: 90,
      slots: /^normalTexture$/,
    }),
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(join(to, file), doc);
  const kb = async (p) => Math.round((await stat(p)).size / 1024);
  console.log(file, await kb(join(from, file)), '->', await kb(join(to, file)), 'KB');
}
