import * as THREE from 'three';
import { MaterialLibrary } from './MaterialLibrary';
import { LANE_POSITIONS } from './PlayerController';

interface CoinInstance {
  active: boolean;
  x: number;
  y: number;
  z: number;
  baseY: number;
  phase: number;
  pulledByMagnet: boolean;
}

const MAX_COINS = 360;

/**
 * InstancedMesh ancient gold coin manager supporting trails, jump arcs, diagonal paths,
 * bonus triple-lane waves, and smooth Coin Magnet attraction physics.
 */
export class CoinManager {
  public readonly mesh: THREE.InstancedMesh;
  private readonly coins: CoinInstance[] = [];
  private cursor = 0;
  private spinAngle = 0;
  private readonly _dummy = new THREE.Object3D();

  constructor(materials: MaterialLibrary) {
    // Beveled temple gold coin geometry (cylinder oriented vertically like a collectible coin)
    const geo = new THREE.CylinderGeometry(0.42, 0.42, 0.11, 14);
    geo.rotateZ(Math.PI / 2);

    this.mesh = new THREE.InstancedMesh(geo, materials.goldCoinMat, MAX_COINS);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this._dummy.scale.setScalar(0);
    this._dummy.position.set(0, -100, 0);
    this._dummy.updateMatrix();

    for (let i = 0; i < MAX_COINS; i++) {
      this.coins.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        baseY: 1.0,
        phase: i * 0.45,
        pulledByMagnet: false,
      });
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public reset(): void {
    this._dummy.scale.setScalar(0);
    this._dummy.position.set(0, -100, 0);
    this._dummy.updateMatrix();
    for (let i = 0; i < MAX_COINS; i++) {
      this.coins[i].active = false;
      this.coins[i].pulledByMagnet = false;
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public spawnCoin(x: number, y: number, z: number): void {
    // Reuse oldest or inactive slot
    for (let tries = 0; tries < MAX_COINS; tries++) {
      const idx = (this.cursor + tries) % MAX_COINS;
      if (!this.coins[idx].active) {
        this.activateSlot(idx, x, y, z);
        this.cursor = (idx + 1) % MAX_COINS;
        return;
      }
    }
    this.activateSlot(this.cursor, x, y, z);
    this.cursor = (this.cursor + 1) % MAX_COINS;
  }

  private activateSlot(idx: number, x: number, y: number, z: number): void {
    const c = this.coins[idx];
    c.active = true;
    c.x = x;
    c.y = y;
    c.baseY = y;
    c.z = z;
    c.pulledByMagnet = false;
  }

  /**
   * Spawn a coin formation aligned to a safe lane or jump arc along a segment.
   */
  public spawnPattern(
    zStart: number,
    safeLane: number,
    pattern: 'line' | 'arc' | 'diagonal' | 'bonus_wave',
    densityMultiplier = 1.0
  ): void {
    const xLane = LANE_POSITIONS[safeLane];

    if (pattern === 'arc') {
      const count = 5;
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const arcY = 1.05 + Math.sin(t * Math.PI) * 1.95;
        this.spawnCoin(xLane, arcY, zStart - i * 1.95);
      }
      return;
    }

    if (pattern === 'diagonal') {
      const endLane = safeLane === 0 ? 2 : safeLane === 2 ? 0 : Math.random() < 0.5 ? 0 : 2;
      const count = Math.round(5 * Math.min(1.4, densityMultiplier));
      for (let i = 0; i < count; i++) {
        const t = i / Math.max(1, count - 1);
        const x = THREE.MathUtils.lerp(LANE_POSITIONS[safeLane], LANE_POSITIONS[endLane], t);
        this.spawnCoin(x, 1.05, zStart - i * 2.1);
      }
      return;
    }

    if (pattern === 'bonus_wave') {
      const rows = densityMultiplier > 1.5 ? 6 : 4;
      for (let r = 0; r < rows; r++) {
        for (let lane = 0; lane < 3; lane++) {
          this.spawnCoin(LANE_POSITIONS[lane], 1.05, zStart - r * 2.2);
        }
      }
      return;
    }

    // Standard coin line
    const count = Math.min(10, Math.round(6 * densityMultiplier));
    for (let i = 0; i < count; i++) {
      this.spawnCoin(xLane, 1.05, zStart - i * 2.1);
    }
  }

  public updatePreview(dt: number): void {
    this.spinAngle += dt * 3.2;
    for (let i = 0; i < MAX_COINS; i++) {
      const c = this.coins[i];
      if (!c.active) continue;
      c.y = c.baseY + Math.sin(this.spinAngle * 1.2 + c.phase) * 0.14;
      this._dummy.position.set(c.x, c.y, c.z);
      this._dummy.rotation.set(0, this.spinAngle + c.phase, 0);
      this._dummy.scale.setScalar(1);
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public update(
    dt: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    magnetActive: boolean,
    magnetRange: number,
    onCollect: (x: number, y: number, z: number, fromMagnet: boolean) => void
  ): void {
    this.spinAngle += dt * 3.4;
    const collectRadiusSq = 1.32 * 1.32;
    const magnetRangeSq = magnetRange * magnetRange;

    for (let i = 0; i < MAX_COINS; i++) {
      const c = this.coins[i];
      if (!c.active) continue;

      // Cull behind player
      if (c.z > playerZ + 12) {
        c.active = false;
        this._dummy.scale.setScalar(0);
        this._dummy.position.set(0, -100, 0);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }

      const dx = playerX - c.x;
      const dy = playerY + 1.05 - c.y;
      const dz = playerZ - c.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (magnetActive && distSq < magnetRangeSq) {
        c.pulledByMagnet = true;
        const pull = 1 - Math.exp(-15 * dt);
        c.x += dx * pull;
        c.y += dy * pull;
        c.z += dz * pull;
      } else {
        c.y = c.baseY + Math.sin(this.spinAngle * 1.2 + c.phase) * 0.14;
      }

      const ndx = playerX - c.x;
      const ndy = playerY + 1.0 - c.y;
      const ndz = playerZ - c.z;
      if (ndx * ndx + ndy * ndy + ndz * ndz < collectRadiusSq) {
        c.active = false;
        this._dummy.scale.setScalar(0);
        this._dummy.position.set(0, -100, 0);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this._dummy.matrix);
        onCollect(c.x, c.y, c.z, c.pulledByMagnet);
        continue;
      }

      this._dummy.position.set(c.x, c.y, c.z);
      this._dummy.rotation.set(0, this.spinAngle + c.phase, 0);
      this._dummy.scale.setScalar(1);
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
  }
}
