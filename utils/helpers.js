const PDFDocument = require('pdfkit');
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const need = obj => {
  const miss = Object.entries(obj).filter(([, v]) => v === undefined || v === null || v === '').map(([k]) => k);
  if (miss.length) throw new ApiError(400, `Missing required field(s): ${miss.join(', ')}`);
};
const round = n => Math.round(n * 100) / 100;
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bookingCode = () => `SHB-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const txnRef = () => `TXN-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
const csvCell = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const toCsv = (rows, cols) => [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n');
// Sends rows as a CSV or PDF download
const sendExport = (res, { rows, cols, name, format, title }) => {
  if (format === 'pdf') {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=${name}.pdf`);
    doc.pipe(res);
    doc.fontSize(16).text(title);
    doc.fontSize(8).fillColor('#555').text(`Generated ${new Date().toISOString()} - all payments are simulated`).moveDown();
    doc.fillColor('#000').fontSize(7).text(cols.join(' | ')).moveDown(0.3);
    rows.forEach(r => doc.text(cols.map(c => r[c] ?? '').join(' | '), { width: 780 }));
    doc.end();
  } else {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=${name}.csv`);
    res.send(toCsv(rows, cols));
  }
};
module.exports = { ApiError, wrap, need, round, esc, bookingCode, txnRef, toCsv, sendExport };
