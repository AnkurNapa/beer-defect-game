#!/usr/bin/env node
// Print a scannable QR for a URL directly in the terminal.
//   node scripts/print-qr.mjs https://example.trycloudflare.com
import QRCode from 'qrcode';

const url = process.argv[2];
if (!url) {
  console.error('usage: node scripts/print-qr.mjs <url>');
  process.exit(2);
}
console.log(await QRCode.toString(url, { type: 'terminal', small: true }));
