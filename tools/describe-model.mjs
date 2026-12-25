/** Prints the node tree, triangle counts and materials of a GLB: node tools/describe-model.mjs <file.glb> [depth] */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
const depth = Number(process.argv[3] ?? 2);
const walk = (node, level) => {
  if (level > depth) return;
  const mesh = node.getMesh();
  const tris = mesh
    ? mesh
        .listPrimitives()
        .map((p) => `${p.getMaterial()?.getName()}:${p.getIndices().getCount() / 3}`)
    : [];
  const at = node.getTranslation().map((v) => +v.toFixed(2));
  console.log(`${'  '.repeat(level)}${node.getName()} [${at}] ${tris.join(' ')}`);
  for (const c of node.listChildren()) walk(c, level + 1);
};
for (const n of doc.getRoot().getDefaultScene().listChildren()) walk(n, 0);
