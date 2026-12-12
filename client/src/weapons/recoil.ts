import { newRecoil, recoilKick, recoilRecover, weaponHandling, type WeaponHandling, type WeaponStats } from '@oh/shared';

export class RecoilDriver {
  private readonly st = newRecoil();
  private h: WeaponHandling | null = null;
  private src: WeaponStats | null = null;

  handling(w: WeaponStats): WeaponHandling {
    if (this.src !== w || !this.h) {
      this.src = w;
      this.h = weaponHandling(w);
      this.reset();
    }
    return this.h;
  }

  kick(w: WeaponStats, seq: number, crouch: boolean): { pitch: number; yaw: number } {
    return recoilKick(this.st, this.handling(w), seq, crouch);
  }

  recover(w: WeaponStats, dt: number): { pitch: number; yaw: number } {
    return recoilRecover(this.st, this.handling(w), dt);
  }

  get offset(): { pitch: number; yaw: number } {
    return { pitch: this.st.pitch, yaw: this.st.yaw };
  }

  reset(): void {
    this.st.pitch = 0;
    this.st.yaw = 0;
  }
}
