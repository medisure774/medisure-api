// =============================================
// MEDISURE PLUS — Stock Routes
// GET  /api/stock           — get all stock
// POST /api/stock/upload    — upload PDF, parse, store (admin)
// DELETE /api/stock         — clear all stock (admin)
// =============================================
const router = require('express').Router();
const multer = require('multer');
const pdfParse = require('pdf-parse');
const { getDb } = require('../db');
const { verifyToken, requireAdmin } = require('../middleware/auth');

// Multer: store PDF in memory
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
            cb(null, true);
        } else {
            cb(new Error('Only PDF files are accepted'));
        }
    }
});

// GET /api/stock
router.get('/', verifyToken, (req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM stocks ORDER BY sno ASC').all();
    res.json(rows);
});

// DELETE /api/stock (clear all — admin)
router.delete('/', requireAdmin, (req, res) => {
    const db = getDb();
    db.prepare('DELETE FROM stocks').run();
    res.json({ success: true });
});

// POST /api/stock/upload
router.post('/upload', requireAdmin, upload.single('pdf'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No PDF file uploaded' });

    try {
        const data = await pdfParse(req.file.buffer);
        const text = data.text;

        if (!text || text.trim().length === 0) {
            return res.status(422).json({ error: 'No text found in PDF. Use a text-based (not scanned) PDF.' });
        }

        const rows = parsePdfText(text, req.file.originalname);
        if (rows.length === 0) {
            return res.status(422).json({ error: 'Could not extract stock items from this PDF. Check the format.' });
        }

        // Replace all stocks in DB
        const db = getDb();
        const now = new Date().toISOString();
        db.prepare('DELETE FROM stocks').run();

        const insert = db.prepare(
            `INSERT INTO stocks (sno, name, company, pack_size, price, sku, category, qty, unit, status, uploaded_at)
       VALUES (@sno, @name, @company, @pack_size, @price, @sku, @category, @qty, @unit, @status, @uploaded_at)`
        );

        const insertMany = db.transaction((items) => {
            for (const item of items) insert.run(item);
        });

        const dbRows = rows.map((r, i) => ({
            sno: i + 1,
            name: r.name || '',
            company: r.company || '',
            pack_size: r.pack_size || '',
            price: r.price || null,
            sku: r.sku || '',
            category: r.category || '',
            qty: r.qty || 0,
            unit: r.unit || '',
            status: r.status || autoStatus(r.qty || 0),
            uploaded_at: now
        }));

        insertMany(dbRows);

        res.json({
            success: true,
            count: dbRows.length,
            fileName: req.file.originalname,
            uploadedAt: now
        });
    } catch (err) {
        console.error('PDF parse error:', err);
        res.status(500).json({ error: 'PDF processing failed: ' + err.message });
    }
});

// =============================================
// PDF TEXT PARSER
// =============================================
function parsePdfText(text, fileName) {
    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);

    // Try to detect header row by looking for column keywords
    const headerKeywords = ['name', 'product', 'item', 'medicine', 'drug', 'qty', 'quantity',
        'stock', 'balance', 'sku', 'code', 'company', 'pack', 'price', 'mrp', 'category', 'description', 'particulars'];

    let headerIdx = -1;
    for (let i = 0; i < Math.min(lines.length, 40); i++) {
        const lc = lines[i].toLowerCase();
        const hits = headerKeywords.filter(kw => lc.includes(kw)).length;
        if (hits >= 2) { headerIdx = i; break; }
    }

    // Fallback search for a line that isn't clearly metadata
    if (headerIdx === -1) {
        for (let i = 0; i < Math.min(lines.length, 10); i++) {
            if (!/date|invoice|page|bill|statement|medisure/i.test(lines[i])) {
                headerIdx = i;
                break;
            }
        }
    }
    if (headerIdx === -1) headerIdx = 0;

    const headerLine = lines[headerIdx];
    const headers = splitLine(headerLine);
    const colMap = detectColumns(headers);

    const rows = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        const line = lines[i];

        // Skip metadata and common junk
        if (/^page\s*\d+$/i.test(line)) continue;
        if (/^(total|subtotal|grand total)/i.test(line)) continue;
        if (/s\.?no\.?|product\s*name|company|qty|price|mrp/i.test(line)) continue; // Skip header repeats

        const cells = splitLine(line);
        if (cells.length < 2) continue;

        const get = (key) => {
            const idx = colMap[key];
            if (idx === undefined || idx >= cells.length) return '';
            return (cells[idx] || '').trim();
        };

        // Name Strategy: Try mapped index, then fallback to first non-number cell
        let name = get('name');
        if (!name || /^\d+$/.test(name) || /s\.?no\.?/i.test(name)) {
            for (let c = 0; c < Math.min(cells.length, 3); c++) {
                if (!/^\d+$/.test(cells[c]) && cells[c].length > 2 && !/s\.?no\.?/i.test(cells[c])) {
                    name = cells[c];
                    break;
                }
            }
        }

        if (!name || name.length < 2) continue;
        if (/s\.?no\.?|particulars|description/i.test(name)) continue;

        // Qty Strategy: Try mapped index, then fallback to last numeric cell
        let rawQty = get('qty').replace(/[^\d.]/g, '');
        if (!rawQty) {
            for (let c = cells.length - 1; c >= 0; c--) {
                const val = (cells[c] || '').replace(/[^\d.]/g, '');
                if (val && !isNaN(val)) { rawQty = val; break; }
            }
        }
        const qty = parseFloat(rawQty) || 0;

        const rawPrice = get('price').replace(/[^\d.]/g, '');
        const price = parseFloat(rawPrice) || null;

        rows.push({
            name,
            company: get('company'),
            pack_size: get('pack'),
            price,
            sku: get('sku'),
            category: get('cat'),
            qty,
            unit: get('unit'),
            status: get('status') || autoStatus(qty),
        });
    }

    return rows;
}

function splitLine(line) {
    // Split by 2+ spaces or tabs (common in PDF-extracted text)
    return line.split(/\t|  +/).map(s => s.trim()).filter(s => s.length > 0);
}

function detectColumns(headers) {
    const map = {};
    const n = s => s.toLowerCase().replace(/[\s_\-\.]/g, '');
    headers.forEach((h, i) => {
        const norm = n(h);
        if (map.name === undefined && (norm.includes('name') || norm.includes('product') || norm.includes('item') || norm.includes('medicine') || norm.includes('drug') || norm.includes('description'))) map.name = i;
        if (map.company === undefined && (norm.includes('company') || norm.includes('brand') || norm.includes('mfg') || norm.includes('manufacturer'))) map.company = i;
        if (map.pack === undefined && (norm.includes('pack') || norm.includes('packing') || norm.includes('size') || norm.includes('uom'))) map.pack = i;
        if (map.price === undefined && (norm.includes('price') || norm.includes('mrp') || norm.includes('rate') || norm.includes('cost'))) map.price = i;
        if (map.qty === undefined && (norm.includes('qty') || norm.includes('quantity') || norm.includes('stock') || norm.includes('balance') || norm.includes('avail'))) map.qty = i;
        if (map.sku === undefined && (norm.includes('sku') || norm.includes('code') || norm.includes('itemno'))) map.sku = i;
        if (map.cat === undefined && (norm.includes('cat') || norm.includes('group') || norm.includes('type') || norm.includes('dept'))) map.cat = i;
        if (map.unit === undefined && (norm.includes('unit') || norm.includes('uom'))) map.unit = i;
        if (map.status === undefined && (norm.includes('status') || norm.includes('avail'))) map.status = i;
    });
    return map;
}

function autoStatus(qty) {
    if (qty <= 0) return 'Out of Stock';
    if (qty <= 10) return 'Low Stock';
    return 'In Stock';
}

module.exports = router;
