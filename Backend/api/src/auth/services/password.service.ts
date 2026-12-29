import { Algorithm, hash, verify } from '@node-rs/argon2';
import { Injectable } from '@nestjs/common';

const ARGON2_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19456, // 19 MiB (OWASP recommended Argon2id baseline)
  timeCost: 2,
  parallelism: 1,
};

@Injectable()
export class PasswordService {
  private dummyHashPromise: Promise<string> | null = null;

  public async hashPassword(plain: string): Promise<string> {
    return hash(plain, ARGON2_OPTIONS);
  }

  public async verifyPassword(digest: string, plain: string): Promise<boolean> {
    try {
      return await verify(digest, plain);
    } catch {
      return false;
    }
  }

  /**
   * Executes a dummy Argon2id verification when an email is not found so login
   * timing does not trivially distinguish registered vs unregistered emails.
   */
  public async verifyDummy(plain: string): Promise<void> {
    if (!this.dummyHashPromise) {
      this.dummyHashPromise = hash('dummy-timing-equalizer-password-!1', ARGON2_OPTIONS);
    }
    const dummy = await this.dummyHashPromise;
    await this.verifyPassword(dummy, plain);
  }
}
