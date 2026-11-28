import sharp from 'sharp';
import { readFileSync } from 'fs';
const svg = readFileSync('public/icon.svg');
const outs = [
  { file: 'public/icon-192.png', size: 192 },
  { file: 'public/icon-512.png', size: 512 },
  { file: 'public/apple-touch-icon.png', size: 180 },
];
for (const { file, size } of outs) {
  await sharp(svg, { density: 384 }).resize(size, size).png().toFile(file);
  console.log('wrote', file, size + 'x' + size);
}
