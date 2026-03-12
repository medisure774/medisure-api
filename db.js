// =============================================
// MEDISURE PLUS — SQLite Database Setup
// =============================================
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

// Use /tmp on Render (ephemeral but works for free tier)
// For persistence across restarts, use a Render Disk or switch to PostgreSQL
const DB_PATH = process.env.DB_PATH || path.join('/tmp', 'medisure.db');

let db;

function getDb() {
    if (!db) {
        db = new Database(DB_PATH);
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');
        initSchema();
    }
    return db;
}

function initSchema() {
    db.exec(`
    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'employee'
    );

    CREATE TABLE IF NOT EXISTS stocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sno INTEGER,
      name TEXT,
      company TEXT,
      pack_size TEXT,
      price REAL,
      sku TEXT,
      category TEXT,
      qty REAL DEFAULT 0,
      unit TEXT,
      status TEXT,
      uploaded_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      product_name TEXT NOT NULL,
      company TEXT,
      pack_size TEXT,
      price REAL,
      qty_requested INTEGER NOT NULL,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'Pending',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

    seedAdmin();
}

async function seedAdmin() {
    const existing = db.prepare('SELECT id FROM employees WHERE employee_id = ?').get('admin');
    if (!existing) {
        const hash = bcrypt.hashSync('medisure@admin', 10);
        db.prepare('INSERT INTO employees (employee_id, name, password, role) VALUES (?, ?, ?, ?)').run(
            'admin', 'Administrator', hash, 'admin'
        );
        console.log('✅ Admin user seeded: admin / medisure@admin');
    }

    // Seed sample employees
    const emp1 = db.prepare('SELECT id FROM employees WHERE employee_id = ?').get('EMP001');
    if (!emp1) {
        const hash = bcrypt.hashSync('emp001', 10);
        db.prepare('INSERT INTO employees (employee_id, name, password, role) VALUES (?, ?, ?, ?)').run(
            'EMP001', 'Ravi Kumar', hash, 'employee'
        );
    }
    const emp2 = db.prepare('SELECT id FROM employees WHERE employee_id = ?').get('EMP002');
    if (!emp2) {
        const hash = bcrypt.hashSync('emp002', 10);
        db.prepare('INSERT INTO employees (employee_id, name, password, role) VALUES (?, ?, ?, ?)').run(
            'EMP002', 'Priya Singh', hash, 'employee'
        );
    }
}

module.exports = { getDb };
