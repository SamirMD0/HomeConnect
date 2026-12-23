import { runFinancialTransaction } from '../features/financial/infrastructure/transaction';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { AuthenticationError, AuthorizationError, ValidationError } from '../lib/errors';
import { hasActiveSuperAdmin, lockSuperAdmins } from './super-admin';
import { CODE_MAX_TRIES, NO_CODE, normalizeCode } from './activation-code';
import { Role } from '@prisma/client';
import { requireSecretEnv } from '../lib/env';
import { requireActiveUserSession } from '../lib/user-session-status';
import { requestWorkerCycle } from '../features/sync/worker/worker-control';

const JWT_SECRET = requireSecretEnv('JWT_SECRET');
const JWT_REFRESH_SECRET = requireSecretEnv('JWT_REFRESH_SECRET');
// One hour. This default is what the packaged app runs on: backend/.env is
// excluded from the installer, so a shorter value here silently became the
// shop's session length no matter what a developer machine had configured.
const ACCESS_EXPIRY = process.env.JWT_ACCESS_EXPIRY || '1h';
const REFRESH_EXPIRY = process.env.JWT_REFRESH_EXPIRY || '7d';
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const INVALID_CODE = 'This code is not valid. Ask the super admin for a new one.';

let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= bcrypt.hash('no code to match', 12));

export class AuthService {
  /**
   * Generates Access and Refresh tokens
   */
  static generateTokens(userId: string, role: string) {
    const payload = { userId, role };
    
    const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: ACCESS_EXPIRY as any });
    const refreshToken = jwt.sign(payload, JWT_REFRESH_SECRET, { expiresIn: REFRESH_EXPIRY as any });
    
    return { accessToken, refreshToken };
  }

  /**
   * Login user and handle lockout
   */
  static async login(username: string, passwordString: string) {
    const user = await prisma.user.findUnique({ where: { username } });

    if (!user || user.deletedAt) {
      throw new AuthenticationError('Invalid username or password');
    }

    if (!user.isActive) {
      throw new AuthorizationError('Account is deactivated. Please contact an administrator.');
    }

    // Check if account is locked
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AuthenticationError('Account is temporarily locked due to too many failed login attempts. Try again later.');
    }

    // Verify password
    const isMatch = await bcrypt.compare(passwordString, user.password);

    if (!isMatch) {
      // Increment failed attempts
      const newAttempts = user.failedLoginAttempts + 1;
      let lockUntil: Date | null = null;
      
      if (newAttempts >= MAX_LOGIN_ATTEMPTS) {
        lockUntil = new Date(Date.now() + LOCKOUT_DURATION_MS);
      }

      await prisma.user.update({
        where: { id: user.id },
        data: { 
          failedLoginAttempts: newAttempts,
          lockedUntil: lockUntil
        }
      });

      if (lockUntil) {
        throw new AuthenticationError(`Account locked for 15 minutes due to too many failed attempts.`);
      }

      throw new AuthenticationError('Invalid username or password');
    }

    // Successful login: reset attempts
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null }
    });

    return this.session(user);
  }

  /** What a successful sign-in returns, however the person proved who they are. */
  private static async session(user: {
    id: string;
    username: string;
    fullName: string;
    role: Role;
    isSuperAdmin: boolean;
  }) {
    return {
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: user.role,
        ...(await this.superAdminFlags(user)),
      },
      ...this.generateTokens(user.id, user.role)
    };
  }

  /**
   * Choose a password with a one-time code and sign in. The try is counted
   * before the code is compared, and stays counted when the request fails.
   * Every failure reads the same.
   */
  static async activate(username: string, code: string, newPassword: string) {
    const found = await prisma.user.findUnique({
      where: { username },
      select: { id: true, activationCodeHash: true, activationAttempts: true },
    });
    const codeHash = found?.activationCodeHash;
    const usable = { isActive: true, deletedAt: null };
    const counted = found && codeHash
      ? await prisma.user.updateMany({
          where: {
            ...usable,
            id: found.id,
            activationCodeHash: codeHash,
            activationAttempts: { lt: CODE_MAX_TRIES },
            activationExpiresAt: { gt: new Date() },
          },
          data: { activationAttempts: { increment: 1 } },
        })
      : { count: 0 };

    // Compare even when there is nothing to match, so the timing says nothing.
    const matches = await bcrypt.compare(normalizeCode(code), counted.count ? codeHash! : await dummyHash());
    if (!found || !codeHash || !counted.count || !matches) {
      // The try that cancels a code goes to the phones at once.
      if (found && counted.count && found.activationAttempts + 1 >= CODE_MAX_TRIES) requestWorkerCycle();
      throw new ValidationError(INVALID_CODE);
    }

    const password = await bcrypt.hash(newPassword, 12);
    const user = await prisma.$transaction(async tx => {
      // Matching the same hash means a second use, or a newer code, changes nothing.
      const saved = await tx.user.updateMany({
        where: { ...usable, id: found.id, activationCodeHash: codeHash },
        data: { ...NO_CODE, password, passwordSet: true, failedLoginAttempts: 0, lockedUntil: null,
          credentialVersion: { increment: 1 } },
      });
      if (!saved.count) throw new ValidationError(INVALID_CODE);
      await tx.activityLog.create({
        data: { branchId: null, userId: found.id, action: 'USER_PASSWORD_SET_WITH_CODE', entityType: 'User', entityId: found.id, details: {} },
      });
      return tx.user.findUniqueOrThrow({ where: { id: found.id } });
    });
    requestWorkerCycle();

    return this.session(user);
  }

  /**
   * Verify refresh token and issue new tokens
   */
  static async refreshToken(refreshToken: string) {
    try {
      const decoded = jwt.verify(refreshToken, JWT_REFRESH_SECRET) as { userId: string, role: string };

      const user = await requireActiveUserSession(decoded.userId);

      const tokens = this.generateTokens(decoded.userId, user.role);
      return tokens;
    } catch (error) {
      throw new AuthenticationError('Invalid or expired refresh token');
    }
  }

  /** What a signed-in person needs to know about super admin rights. */
  static async superAdminFlags(user: { role: Role; isSuperAdmin: boolean }) {
    if (user.role !== Role.ADMIN) return { isSuperAdmin: false };
    if (user.isSuperAdmin) return { isSuperAdmin: true };
    return (await hasActiveSuperAdmin())
      ? { isSuperAdmin: false }
      : { isSuperAdmin: false, needsSuperAdmin: true };
  }

  static async needsSetup() {
    return !(await prisma.user.findFirst({ where: { role: Role.ADMIN }, select: { id: true } }));
  }

  /** Initial setup: creates the first account, a super admin, and nothing after it. */
  static async setupAccount(data: { username: string; passwordString: string; fullName: string }) {
    if (!(await this.needsSetup())) {
      throw new AuthorizationError('An admin account already exists. Setup is disabled.');
    }

    const hashedPassword = await bcrypt.hash(data.passwordString, 12);

    const newAdmin = await prisma.$transaction(async tx => {
      await lockSuperAdmins(tx);
      if (await tx.user.findFirst({ where: { role: Role.ADMIN }, select: { id: true } })) {
        throw new AuthorizationError('An admin account already exists. Setup is disabled.');
      }
      const admin = await tx.user.create({
        data: {
          username: data.username.trim(),
          password: hashedPassword,
          fullName: data.fullName,
          role: Role.ADMIN,
          isSuperAdmin: true,
        },
      });

      if (!(await tx.branch.findFirst({select:{id:true}}))) {
        await tx.branch.create({data:{code:'MAIN',name:'Main branch',createdById:admin.id}});
      }
      return admin;
    });
    requestWorkerCycle();

    const tokens = this.generateTokens(newAdmin.id, newAdmin.role);

    return {
      user: {
        id: newAdmin.id,
        username: newAdmin.username,
        fullName: newAdmin.fullName,
        role: newAdmin.role,
        isSuperAdmin: true,
      },
      ...tokens
    };
  }

  /** The admins who can be chosen while nobody is super admin. */
  static async superAdminCandidates() {
    if (await hasActiveSuperAdmin()) throw new AuthorizationError('A super admin already exists');
    return prisma.user.findMany({
      where: { role: Role.ADMIN, isActive: true, deletedAt: null },
      select: { id: true, username: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
  }

  /** One-time choice of the first super admin. */
  static async chooseSuperAdmin(userId: string, actorId: string) {
    await runFinancialTransaction(async tx => {
      await lockSuperAdmins(tx);
      if (await hasActiveSuperAdmin(tx)) throw new AuthorizationError('A super admin already exists');
      const chosen = await tx.user.updateMany({
        where: { id: userId, role: Role.ADMIN, isActive: true, deletedAt: null },
        data: { isSuperAdmin: true },
      });
      if (!chosen.count) throw new ValidationError('Choose an active admin');
      await tx.activityLog.create({
        data: { branchId: null, userId: actorId, action: 'SUPER_ADMIN_CHOSEN', entityType: 'User', entityId: userId, details: {} },
      });
    });
    return { userId };
  }
}
