import sharp from 'sharp';
import QRCode from 'qrcode';

const TEMPLATE = new URL('../../assets/sticker-template.webp', import.meta.url);
// Area QR pada templat 1536×1024 (kotak putih di dalam bingkai kuning).
const COVER = { left: 800, top: 150, width: 612, height: 615 };
const QR = { left: 811, top: 163, size: 590 };

/** Stiker cetak: templat gambar + QR kendaraan menggantikan QR contoh. */
export async function renderSticker(url: string): Promise<Buffer> {
  const qr = await sharp(await QRCode.toBuffer(url, { margin: 0, width: QR.size, errorCorrectionLevel: 'M' })).resize(QR.size, QR.size, { kernel: 'nearest' }).png().toBuffer();
  const white = await sharp({ create: { width: COVER.width, height: COVER.height, channels: 3, background: '#ffffff' } }).png().toBuffer();
  return sharp(TEMPLATE.pathname).composite([{ input: white, left: COVER.left, top: COVER.top }, { input: qr, left: QR.left, top: QR.top }]).png().toBuffer();
}
