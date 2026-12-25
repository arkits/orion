// Tiles images into one sheet. Usage: node tools/contact-sheet.mjs out.jpg columns width image...
import sharp from 'sharp';

const [out, columns, width, ...images] = process.argv.slice(2);
const w = Number(width);
const h = Math.round((w * 10) / 16);
const cols = Number(columns);
const tiles = await Promise.all(
  images.map(async (path, i) => ({
    input: await sharp(path).resize(w, h, { fit: 'contain', background: '#000' }).toBuffer(),
    left: (i % cols) * w,
    top: Math.floor(i / cols) * h,
  })),
);
await sharp({
  create: {
    width: cols * w,
    height: Math.ceil(images.length / cols) * h,
    channels: 3,
    background: '#000',
  },
})
  .composite(tiles)
  .jpeg({ quality: 88 })
  .toFile(out);
console.log(out);
