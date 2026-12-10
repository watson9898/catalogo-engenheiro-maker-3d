// Gerador de PDF 1.4 offline (sem dependencias) a partir de um <canvas> A4
(function (root) {
  'use strict';

  function base64ToUint8(b64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function uint8ToBase64(u8) {
    if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function strBytes(s) {
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i) & 0xff;
    return u8;
  }

  function buildPdfFromJpeg(jpegBytes, imgW, imgH) {
    // A4 em pontos PDF (595.28 x 841.89)
    const pageW = 595.28, pageH = 841.89;
    const chunks = [];
    const offsets = [0];
    let len = 0;
    const push = b => { chunks.push(b); len += b.length; };
    const pushStr = s => push(strBytes(s));
    const startObj = n => { offsets[n] = len; pushStr(n + ' 0 obj\n'); };

    pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    startObj(2);
    pushStr('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

    startObj(3);
    pushStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`);

    startObj(4);
    pushStr(`<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    push(jpegBytes);
    pushStr('\nendstream\nendobj\n');

    const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`;
    startObj(5);
    pushStr(`<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

    const xrefPos = len;
    pushStr('xref\n0 6\n0000000000 65535 f \n');
    for (let i = 1; i <= 5; i++) {
      pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    }
    pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

    const out = new Uint8Array(len);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }

  function canvasToPdfBytes(canvas, quality) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality || 0.92);
    const jpegBytes = base64ToUint8(dataUrl.split(',')[1]);
    return buildPdfFromJpeg(jpegBytes, canvas.width, canvas.height);
  }

  function canvasToPdfBase64(canvas, quality) {
    return uint8ToBase64(canvasToPdfBytes(canvas, quality));
  }

  function canvasToPdfBlob(canvas, quality) {
    return new Blob([canvasToPdfBytes(canvas, quality)], { type: 'application/pdf' });
  }

  const api = { buildPdfFromJpeg, canvasToPdfBytes, canvasToPdfBase64, canvasToPdfBlob };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PdfGen = api;
})(this);
