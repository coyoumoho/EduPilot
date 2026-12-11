<?php
/**
 * EduPilot — Hostinger MySQL schema.
 *
 * Run once on Hostinger via hPanel → phpMyAdmin → Import. Every table
 * mirrors the local SQLite schema (see src/db/migrations/0001_init.sql
 * through 0006_entitlements.sql in the desktop app), with these MySQL
 * adaptations:
 *
 *   * TEXT → VARCHAR(n) where size is bounded, LONGTEXT otherwise
 *   * datetime('now') → DEFAULT CURRENT_TIMESTAMP
 *   * AUTOINCREMENT → AUTO_INCREMENT
 *   * UNIQUE(client_uuid) constraints preserved for idempotent replay
 *
 * The `updated_at` column on every domain table is updated by the PHP
 * upserts (the desktop app already maintains it on its side; the central
 * backend simply preserves whatever timestamp the desktop sent so the
 * pull cursor stays monotonic across devices).
 */

SET FOREIGN_KEY_CHECKS = 0;

-- schools & subscription -----------------------------------------------------
CREATE TABLE IF NOT EXISTS schools (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  name_en VARCHAR(255), name_fr VARCHAR(255), name_ar VARCHAR(255),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  subscription_status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(128) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(32) NOT NULL,
  full_name VARCHAR(255),
  email VARCHAR(255),
  phone VARCHAR(64),
  teacher_id INT, parent_id INT,
  active TINYINT NOT NULL DEFAULT 1,
  must_change_password TINYINT NOT NULL DEFAULT 0,
  school_id INT NOT NULL DEFAULT 1,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  is_demo TINYINT NOT NULL DEFAULT 0,
  perm_profile VARCHAR(64),
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_users_school (school_id), INDEX idx_users_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- people ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS teachers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employee_no VARCHAR(64), first_name VARCHAR(128), last_name VARCHAR(128),
  name_ar VARCHAR(255), gender VARCHAR(16),
  email VARCHAR(255), phone VARCHAR(64), address VARCHAR(255),
  specialization VARCHAR(255), hire_date DATE, base_salary DECIMAL(10,2),
  archived TINYINT NOT NULL DEFAULT 0,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_teachers_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS parents (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(64), first_name VARCHAR(128), last_name VARCHAR(128),
  name_ar VARCHAR(255), relationship VARCHAR(32),
  phone VARCHAR(64), phone_2 VARCHAR(64), email VARCHAR(255),
  address VARCHAR(255), occupation VARCHAR(255), custody_note TEXT,
  archived TINYINT NOT NULL DEFAULT 0,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_parents_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS students (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_no VARCHAR(64) NOT NULL,
  first_name VARCHAR(128), last_name VARCHAR(128), name_ar VARCHAR(255),
  gender VARCHAR(16), birth_date DATE,
  class_id INT, status VARCHAR(32) NOT NULL DEFAULT 'active',
  medical_notes TEXT,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_students_school (school_id), INDEX idx_students_class (class_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- academics ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS classes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(128), grade_level_id INT, academic_year_id INT,
  room VARCHAR(64), capacity INT, homeroom_teacher_id INT,
  archived TINYINT NOT NULL DEFAULT 0,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_classes_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS subjects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(32), name_en VARCHAR(128), name_fr VARCHAR(128), name_ar VARCHAR(128),
  coefficient DECIMAL(4,2) NOT NULL DEFAULT 1.0,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_subjects_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- finance --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  invoice_no VARCHAR(64), student_id INT,
  period VARCHAR(16), issue_date DATE, due_date DATE,
  status VARCHAR(32) NOT NULL DEFAULT 'unpaid',
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_invoices_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  receipt_no VARCHAR(64), student_id INT,
  amount DECIMAL(12,2), method VARCHAR(32), payment_date DATE, notes TEXT,
  client_uuid VARCHAR(64) UNIQUE,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_payments_school (school_id), INDEX idx_payments_client_uuid (client_uuid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS expenses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category VARCHAR(32), description VARCHAR(255),
  amount DECIMAL(12,2), expense_date DATE,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_expenses_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- communication --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS announcements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255), body TEXT,
  audience VARCHAR(32), class_id INT, priority VARCHAR(16),
  publish_date DATE, expiry_date DATE, author_id INT,
  school_id INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_announcements_school (school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- sync bookkeeping -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_log (
  client_uuid VARCHAR(64) PRIMARY KEY,
  entity VARCHAR(255), operation VARCHAR(32),
  payload LONGTEXT,
  status VARCHAR(32), school_id INT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sync_log_school_status (school_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET FOREIGN_KEY_CHECKS = 1;

-- Seed the platform Super Admin if no super_admin exists yet.
-- The desktop app will replace this hash on first login via the forced
-- password change flow. Password is `EduPilot@2026` (bcrypt $2b$10$...).
INSERT INTO users (username, password_hash, role, full_name, email, school_id, status, must_change_password, is_demo)
SELECT 'superadmin', '$2b$10$pn67UqGHVuiKQEE6Z4vlSuwaZjq.6oIw5w1jFgU31hyvTaRB3ysUK',
       'super_admin', 'Platform Super Admin', 'superadmin@edupilot.local',
       1, 'active', 1, 0
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'super_admin' LIMIT 1);

-- Seed the default school if none exists.
INSERT INTO schools (id, code, name_en, status, subscription_status)
SELECT 1, 'DEFAULT', 'EduPilot School', 'active', 'active'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM schools LIMIT 1);
