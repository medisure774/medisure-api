// =============================================
// MEDISURE PLUS — Order Routes
// GET    /api/orders       — get orders (User: own, Admin: all)
// POST   /api/orders       — place order
// PATCH  /api/orders/:id   — update status (Admin)
// GET    /api/orders/export — CSV export (Admin)
// =============================================
const router = require('express').Router();
const { getDb } = require('../db');
const { verifyToken, requireAdmin } = require('../middleware/auth');

// GET /api/orders
router.get('/', verifyToken, (req, res) => {
    const db = getDb();
    let rows;
    if (req.user.role === 'admin') {
        rows = db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all();
    } else {
        rows = db.prepare('SELECT * FROM orders WHERE employee_id = ? ORDER BY created_at DESC').all(req.user.employee_id);
    }
    res.json(rows);
});

// POST /api/orders
router.post('/', verifyToken, (req, res) => {
    const { items, notes } = req.body; // items is an array of { product_name, company, pack_size, price, qty_requested }
    if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Order items are required' });
    }

    const db = getDb();
    const insert = db.prepare(`
    INSERT INTO orders (employee_id, employee_name, product_name, company, pack_size, price, qty_requested, notes, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending')
  `);

    const insertMany = db.transaction((orderItems) => {
        for (const item of orderItems) {
            insert.run(
                req.user.employee_id,
                req.user.name,
                item.product_name,
                item.company || '',
                item.pack_size || '',
                item.price || 0,
                item.qty_requested,
                notes || ''
            );
        }
    });

    try {
        insertMany(items);
        res.status(201).json({ success: true, message: 'Order placed successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to place order: ' + err.message });
    }
});

// PATCH /api/orders/:id
router.patch('/:id', requireAdmin, (req, res) => {
    const { status } = req.body;
    if (!status) return res.status(400).json({ error: 'Status is required' });

    const db = getDb();
    const result = db.prepare('UPDATE orders SET status = ?, updated_at = datetime(\'now\') WHERE id = ?')
        .run(status, req.params.id);

    if (result.changes === 0) return res.status(404).json({ error: 'Order not found' });
    res.json({ success: true });
});

// GET /api/orders/export (CSV)
router.get('/export', requireAdmin, (req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all();

    let csv = 'Order ID,Date,Employee,Product,Company,Pack,Price,Qty,Status,Notes\n';
    rows.forEach(r => {
        const row = [
            r.id,
            r.created_at,
            `"${r.employee_name}"`,
            `"${r.product_name}"`,
            `"${r.company}"`,
            `"${r.pack_size}"`,
            r.price,
            r.qty_requested,
            r.status,
            `"${r.notes || ''}"`
        ];
        csv += row.join(',') + '\n';
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=medisure_orders.csv');
    res.status(200).send(csv);
});

module.exports = router;
