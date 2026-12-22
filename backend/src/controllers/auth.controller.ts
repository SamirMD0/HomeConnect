import { Request, Response, NextFunction } from 'express';
import { AuthService } from '../services/auth.service';
import { loginSchema, setupSchema, changePasswordSchema, chooseSuperAdminSchema, activateSchema } from '../validators/auth.validator';
import { requestWorkerCycle } from '../features/sync/worker/worker-control';
import { ValidationError } from '../lib/errors';
import bcrypt from 'bcrypt';
import { prisma } from '../lib/prisma';

function sendSignedIn(res: Response, result: Awaited<ReturnType<typeof AuthService.login>>) {
  // The native phone uses only the short-lived access token. Do not send a
  // long-lived refresh cookie over the shop LAN's plain HTTP listener.
  if (res.locals?.mobileLan !== true) {
    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.COOKIE_SECURE === 'true',
      sameSite: process.env.COOKIE_SECURE === 'true' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
  }

  res.status(200).json({
    success: true,
    data: {
      user: result.user,
      accessToken: result.accessToken
    }
  });
}

export class AuthController {
  static async setup(req: Request, res: Response, next: NextFunction) {
    try {
      const validatedData = setupSchema.parse(req.body);
      const result = await AuthService.setupAccount({
        username: validatedData.username,
        passwordString: validatedData.password,
        fullName: validatedData.fullName,
      });

      res.cookie('refreshToken', result.refreshToken, {
        httpOnly: true,
        secure: process.env.COOKIE_SECURE === 'true',
        sameSite: process.env.COOKIE_SECURE === 'true' ? 'none' : 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
      });

      res.status(201).json({
        success: true,
        data: { user: result.user, accessToken: result.accessToken }
      });
    } catch (error: any) {
      if (error.name === 'ZodError') {
        next(new ValidationError('Invalid setup data', error.errors));
      } else {
        next(error);
      }
    }
  }

  static async setupStatus(req: Request, res: Response, next: NextFunction) {
    try {
      res.status(200).json({ success: true, data: { needsSetup: await AuthService.needsSetup() } });
    } catch (error) {
      next(error);
    }
  }

  static async superAdminCandidates(req: Request, res: Response, next: NextFunction) {
    try {
      res.status(200).json({ success: true, data: await AuthService.superAdminCandidates() });
    } catch (error) {
      next(error);
    }
  }

  static async chooseSuperAdmin(req: Request, res: Response, next: NextFunction) {
    try {
      const { userId } = chooseSuperAdminSchema.parse(req.body);
      res.status(200).json({ success: true, data: await AuthService.chooseSuperAdmin(userId, req.user!.userId) });
    } catch (error: any) {
      if (error.name === 'ZodError') {
        next(new ValidationError('Choose an active admin', error.errors));
      } else {
        next(error);
      }
    }
  }

  static async login(req: Request, res: Response, next: NextFunction) {
    try {
      const validatedData = loginSchema.parse(req.body);
      const result = await AuthService.login(validatedData.username, validatedData.password);

      sendSignedIn(res, result);
    } catch (error: any) {
      if (error.name === 'ZodError') {
        next(new ValidationError('Invalid login data', error.errors));
      } else {
        next(error);
      }
    }
  }

  static async activate(req: Request, res: Response, next: NextFunction) {
    try {
      const { username, code, newPassword } = activateSchema.parse(req.body);
      sendSignedIn(res, await AuthService.activate(username, code, newPassword));
    } catch (error: any) {
      if (error.name === 'ZodError') {
        next(new ValidationError(error.issues[0]?.message ?? 'Invalid data', error.issues));
      } else {
        next(error);
      }
    }
  }

  static async logout(req: Request, res: Response, next: NextFunction) {
    try {
      res.clearCookie('refreshToken');
      res.status(200).json({ success: true, message: 'Logged out successfully' });
    } catch (error) {
      next(error);
    }
  }

  static async refresh(req: Request, res: Response, next: NextFunction) {
    try {
      const refreshToken = req.cookies?.refreshToken;
      
      if (!refreshToken) {
        // A missing cookie means there is no session to restore. This is a
        // normal cold-start state, not a failed authentication attempt.
        return res.status(204).send();
      }

      const tokens = await AuthService.refreshToken(refreshToken);

      res.cookie('refreshToken', tokens.refreshToken, {
        httpOnly: true,
        secure: process.env.COOKIE_SECURE === 'true',
        sameSite: process.env.COOKIE_SECURE === 'true' ? 'none' : 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000
      });

      res.status(200).json({
        success: true,
        data: {
          accessToken: tokens.accessToken
        }
      });
    } catch (error) {
      next(error);
    }
  }

  static async me(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user?.userId;
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, username: true, fullName: true, role: true, isActive: true, isSuperAdmin: true }
      });

      if (!user) {
        throw new ValidationError('User not found');
      }

      res.status(200).json({ success: true, data: { ...user, ...(await AuthService.superAdminFlags(user)) } });
    } catch (error) {
      next(error);
    }
  }

  static async changePassword(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user?.userId;
      const validatedData = changePasswordSchema.parse(req.body);

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) throw new ValidationError('User not found');

      const isMatch = await bcrypt.compare(validatedData.currentPassword, user.password);
      if (!isMatch) {
        throw new ValidationError('Incorrect current password');
      }

      const hashedPassword = await bcrypt.hash(validatedData.newPassword, 12);
      await prisma.user.update({
        where: { id: userId },
        data: { password: hashedPassword, credentialVersion: { increment: 1 } }
      });
      requestWorkerCycle();

      res.status(200).json({ success: true, message: 'Password updated successfully' });
    } catch (error: any) {
      if (error.name === 'ZodError') {
        next(new ValidationError('Invalid password data', error.errors));
      } else {
        next(error);
      }
    }
  }
}
