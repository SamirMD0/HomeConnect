import { grantSoleBranchToEmployee } from '../features/branches/employee-branch-access';
import { runFinancialTransaction } from '../features/financial/infrastructure/transaction';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { AuthenticationError, AuthorizationError, AppError } from '../lib/errors';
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

    const tokens = this.generateTokens(user.id, user.role);
    
    return {
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: user.role,
      },
      ...tokens
    };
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

  /**
   * Public setup endpoint.
   * Creates the first admin when no admin exists. After that, requires an
   * existing active admin password before creating another account.
   */
  static async setupAccount(data: {
    username: string;
    passwordString: string;
    fullName: string;
    role?: Role;
    adminUsername?: string;
    adminPassword?: string;
  }) {
    const existingAdmin = await prisma.user.findFirst({
      where: { role: Role.ADMIN, deletedAt: null, isActive: true },
    });

    if (!existingAdmin) {
      return this.setupFirstAdmin(data.username, data.passwordString, data.fullName);
    }

    if (!data.adminUsername || !data.adminPassword) {
      throw new AuthorizationError('Admin username and password are required to create an account');
    }

    const approvingAdmin = await prisma.user.findUnique({ where: { username: data.adminUsername } });
    if (!approvingAdmin || approvingAdmin.deletedAt || !approvingAdmin.isActive || approvingAdmin.role !== Role.ADMIN) {
      throw new AuthorizationError('Invalid admin credentials');
    }

    const adminPasswordMatches = await bcrypt.compare(data.adminPassword, approvingAdmin.password);
    if (!adminPasswordMatches) {
      throw new AuthorizationError('Invalid admin credentials');
    }

    const existingUser = await prisma.user.findUnique({ where: { username: data.username } });
    if (existingUser) {
      throw new AppError('Username already exists', 400);
    }

    const hashedPassword = await bcrypt.hash(data.passwordString, 12);
    const newUser = await runFinancialTransaction(async tx => {
      const user = await tx.user.create({
        data: {
          username: data.username,
          password: hashedPassword,
          fullName: data.fullName,
          role: data.role ?? Role.EMPLOYEE,
        },
      });
      await grantSoleBranchToEmployee(user, tx);
      return user;
    });
    requestWorkerCycle();

    return {
      user: {
        id: newUser.id,
        username: newUser.username,
        fullName: newUser.fullName,
        role: newUser.role,
      },
    };
  }

  /**
   * Initial Setup: Create the first admin account
   */
  static async setupFirstAdmin(username: string, passwordString: string, fullName: string) {
    const existingAdmin = await prisma.user.findFirst({
      where: { role: Role.ADMIN }
    });

    if (existingAdmin) {
      throw new AppError('An admin account already exists. Setup is disabled.', 400);
    }

    const hashedPassword = await bcrypt.hash(passwordString, 12);

    const newAdmin = await prisma.$transaction(async tx => {
      const admin = await tx.user.create({
        data: {
          username,
          password: hashedPassword,
          fullName,
          role: Role.ADMIN,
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
      },
      ...tokens
    };
  }
}
