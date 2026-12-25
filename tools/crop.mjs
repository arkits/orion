// Enlarges part of an image. Usage: node tools/crop.mjs in out left top width height scale
import sharp from 'sharp';

const [input, output, ...n] = process.argv.slice(2);
const [left, top, width, height, scale] = n.map(Number);
await sharp(input)
  .extract({ left, top, width, height })
  .resize(Math.round(width * scale))
  .toFile(output);
