// =============================================
// MEDISURE PLUS — Auth Routes
// POST /api/auth/login
// POST /api/auth/add-employee  (admin only)
// GET  /api/auth/employees     (admin only)
// DELETE /api/auth/employees/:id (admin only)
// =============================================
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDb } = require('../db');
const { verifyToken, requireAdmin, JWT_SECRET } = require('../middleware/auth');

// POST /api/auth/login
router.post('/login', (req, res) => {
    const { employee_id, password } = req.body;
    if (!employee_id || !password) {
        return res.status(400).json({ error: 'Employee ID and password are required' });
    }

    const db = getDb();
    const user = db.prepare('SELECT * FROM employees WHERE employee_id = ?').get(employee_id.trim());
    if (!user) {
        return res.status(401).json({ error: 'Invalid Employee ID or password' });
    }

    const valid = bcrypt.compareSync(password, user.password);
    if (!valid) {
        return res.status(401).json({ error: 'Invalid Employee ID or password' });
    }

    const token = jwt.sign(
        { id: user.id, employee_id: user.employee_id, name: user.name, role: user.role },
        JWT_SECRET,
        { expiresIn: '12h' }
    );

    res.json({
        token,
        user: { id: user.id, employee_id: user.employee_id, name: user.name, role: user.role }
    });
});

// GET /api/auth/employees (admin: list all employees)
router.get('/employees', requireAdmin, (req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT id, employee_id, name, role FROM employees ORDER BY id').all();
    res.json(rows);
});

// POST /api/auth/add-employee (admin: add employee)
router.post('/add-employee', requireAdmin, async (req, res) => {
    const { employee_id, name, password, role } = req.body;
    if (!employee_id || !name || !password) {
        return res.status(400).json({ error: 'employee_id, name and password are required' });
    }
    const db = getDb();
    const existing = db.prepare('SELECT id FROM employees WHERE employee_id = ?').get(employee_id);
    if (existing) {
        return res.status(409).json({ error: 'Employee ID already exists' });
    }
    const hash = bcrypt.hashSync(password, 10);
    const result = db.prepare(
        'INSERT INTO employees (employee_id, name, password, role) VALUES (?, ?, ?, ?)'
    ).run(employee_id, name, hash, role || 'employee');
    res.status(201).json({ id: result.lastInsertRowid, employee_id, name, role: role || 'employee' });
});

// DELETE /api/auth/employees/:id (admin: remove employee)
router.delete('/employees/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.params.id);
    if (!emp) return res.status(404).json({ error: 'Employee not found' });
    if (emp.role === 'admin') return res.status(403).json({ error: 'Cannot delete admin account' });
    db.prepare('DELETE FROM employees WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

module.exports = router;
