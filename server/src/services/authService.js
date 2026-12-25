import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User } from '../models/user.js';

const SALT_ROUNDS = 10;

function getJwtSecret() {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET is required');
  }
  return secret;
}

export function toPublicUser(doc) {
  return {
    id: String(doc._id),
    email: doc.email,
    name: doc.name,
    role: doc.role,
    createdAt: doc.createdAt,
  };
}

export function signToken(userDoc) {
  const expiresIn = process.env.JWT_EXPIRES_IN?.trim() || '7d';
  return jwt.sign({ sub: String(userDoc._id) }, getJwtSecret(), { expiresIn });
}

export function verifyToken(token) {
  return jwt.verify(token, getJwtSecret());
}

export async function getUserById(id) {
  const doc = await User.findById(id).select('email name role createdAt').lean();
  return doc ? toPublicUser(doc) : null;
}

export async function signup({ email, password, name }) {
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  let doc;
  try {
    doc = await User.create({
      email: normalizedEmail,
      passwordHash,
      name: name.trim(),
      role: 'fan',
    });
  } catch (err) {
    if (err?.code === 11000) {
      const conflict = new Error('Email already registered');
      conflict.status = 409;
      throw conflict;
    }
    throw err;
  }

  return { token: signToken(doc), user: toPublicUser(doc) };
}

export async function login({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const doc = await User.findOne({ email: normalizedEmail });

  if (!doc || !(await bcrypt.compare(password, doc.passwordHash))) {
    const err = new Error('Invalid email or password');
    err.status = 401;
    throw err;
  }

  return { token: signToken(doc), user: toPublicUser(doc) };
}

export async function seedAdminIfNeeded() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return null;

  const existing = await User.findOne({ email }).select('_id').lean();
  if (existing) return null;

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const admin = await User.create({
    email,
    passwordHash,
    name: 'Admin',
    role: 'admin',
  });
  console.log(`Seeded admin user: ${email}`);
  return toPublicUser(admin);
}
