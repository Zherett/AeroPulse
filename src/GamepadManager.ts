import { FlightInputState, GameSettings, MenuNavEvent } from './types';

interface DualRumbleActuator {
  playEffect?: (
    type: string,
    params: {
      startDelay?: number;
      duration: number;
      weakMagnitude: number;
      strongMagnitude: number;
    }
  ) => Promise<string>;
}

export class GamepadManager {
  public connected = false;
  public gamepadName = '';
  private activeIndex: number | null = null;

  // Previous button states for edge detection
  private prevY = false;
  private prevStart = false;
  private prevL1 = false;
  private prevR1 = false;
  private prevA = false;
  private prevB = false;

  // Menu navigation repeat timers
  private lastDir: 'up' | 'down' | 'left' | 'right' | null = null;
  private lastDirTime = 0;
  private dirRepeated = false;

  private onConnectBound: (e: GamepadEvent) => void;
  private onDisconnectBound: (e: GamepadEvent) => void;

  constructor() {
    this.onConnectBound = (e: GamepadEvent) => {
      this.activeIndex = e.gamepad.index;
      this.connected = true;
      this.gamepadName = this.formatName(e.gamepad.id);
    };

    this.onDisconnectBound = (e: GamepadEvent) => {
      if (this.activeIndex === e.gamepad.index) {
        this.activeIndex = null;
        this.connected = false;
        this.gamepadName = '';
      }
      this.scanGamepads();
    };

    window.addEventListener('gamepadconnected', this.onConnectBound);
    window.addEventListener('gamepaddisconnected', this.onDisconnectBound);
    this.scanGamepads();
  }

  private formatName(rawId: string): string {
    if (!rawId) return 'Controle';
    const cleaned = rawId.replace(/\s*\(.*?\)\s*/g, '').trim();
    return cleaned.length > 26 ? `${cleaned.slice(0, 26)}…` : cleaned || 'Controle';
  }

  private scanGamepads(): Gamepad | null {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    if (!pads) return null;

    if (this.activeIndex !== null && pads[this.activeIndex]) {
      const gp = pads[this.activeIndex]!;
      this.connected = true;
      if (!this.gamepadName) this.gamepadName = this.formatName(gp.id);
      return gp;
    }

    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (gp && gp.connected) {
        this.activeIndex = gp.index;
        this.connected = true;
        this.gamepadName = this.formatName(gp.id);
        return gp;
      }
    }

    this.connected = false;
    this.gamepadName = '';
    this.activeIndex = null;
    return null;
  }

  private applyDeadzone(raw: number, deadzone: number): number {
    const abs = Math.abs(raw);
    if (abs < deadzone) return 0;
    const scaled = (abs - deadzone) / (1 - deadzone);
    return Math.sign(raw) * Math.min(1, scaled);
  }

  private isPressed(gp: Gamepad, idx: number, threshold = 0.5): boolean {
    const btn = gp.buttons[idx];
    if (!btn) return false;
    return btn.pressed || btn.value >= threshold;
  }

  private buttonValue(gp: Gamepad, idx: number): number {
    const btn = gp.buttons[idx];
    if (!btn) return 0;
    return typeof btn.value === 'number' ? btn.value : btn.pressed ? 1 : 0;
  }

  /** Poll flight controls on every requestAnimationFrame during active flight */
  public pollFlight(settings: GameSettings): FlightInputState {
    const empty: FlightInputState = {
      forward: 0,
      strafe: 0,
      vertical: 0,
      yaw: 0,
      boost: false,
      maneuverDir: 0,
      toggleCameraPressed: false,
      pausePressed: false,
    };

    const gp = this.scanGamepads();
    if (!gp) {
      this.prevY = false;
      this.prevStart = false;
      this.prevL1 = false;
      this.prevR1 = false;
      return empty;
    }

    const dz = settings.deadzone;
    const lx = this.applyDeadzone(gp.axes[0] ?? 0, dz);
    const ly = this.applyDeadzone(gp.axes[1] ?? 0, dz);
    const rx = this.applyDeadzone(gp.axes[2] ?? 0, dz);
    const ry = this.applyDeadzone(gp.axes[3] ?? 0, dz);

    const ySign = settings.invertY ? 1 : -1;

    let forward = 0;
    let strafe = 0;
    let vertical = 0;
    let yaw = 0;

    if (settings.controlScheme === 'arcade') {
      // Arcade (Default): Left stick moves forward/back/strafe, Right stick rotates yaw, R2/L2 ascend/descend
      strafe = lx;
      forward = ly * ySign; // stick up (negative Y) -> forward (+1) unless inverted
      yaw = rx;
      const r2 = this.buttonValue(gp, 7);
      const l2 = this.buttonValue(gp, 6);
      vertical = r2 - l2;
      if (Math.abs(vertical) < 0.05) vertical = 0;
    } else {
      // Drone (Mode 2): Left stick = throttle up/down + yaw; Right stick = pitch forward/back + roll/strafe
      vertical = ly * ySign; // stick up -> ascend (+1) unless inverted
      yaw = lx;
      forward = ry * ySign; // right stick up -> forward (+1) unless inverted
      strafe = rx;
    }

    const boost = this.isPressed(gp, 0); // A / Cross
    const l1 = this.isPressed(gp, 4);
    const r1 = this.isPressed(gp, 5);
    const yBtn = this.isPressed(gp, 3); // Y / Triangle
    const startBtn = this.isPressed(gp, 9); // Start / Options

    let maneuverDir: -1 | 0 | 1 = 0;
    if (l1 && !this.prevL1) maneuverDir = -1;
    else if (r1 && !this.prevR1) maneuverDir = 1;

    const toggleCameraPressed = yBtn && !this.prevY;
    const pausePressed = startBtn && !this.prevStart;

    this.prevL1 = l1;
    this.prevR1 = r1;
    this.prevY = yBtn;
    this.prevStart = startBtn;
    this.prevA = boost;
    this.prevB = this.isPressed(gp, 1);

    return {
      forward,
      strafe,
      vertical,
      yaw,
      boost,
      maneuverDir,
      toggleCameraPressed,
      pausePressed,
    };
  }

  /** Poll menu navigation events on requestAnimationFrame when menus/modals are open */
  public pollMenu(nowMs: number, deadzone: number): MenuNavEvent {
    const ev: MenuNavEvent = {
      up: false,
      down: false,
      left: false,
      right: false,
      confirm: false,
      back: false,
      pause: false,
    };

    const gp = this.scanGamepads();
    if (!gp) {
      this.prevA = false;
      this.prevB = false;
      this.prevStart = false;
      this.lastDir = null;
      return ev;
    }

    const aBtn = this.isPressed(gp, 0);
    const bBtn = this.isPressed(gp, 1);
    const startBtn = this.isPressed(gp, 9);

    ev.confirm = aBtn && !this.prevA;
    ev.back = bBtn && !this.prevB;
    ev.pause = startBtn && !this.prevStart;

    this.prevA = aBtn;
    this.prevB = bBtn;
    this.prevStart = startBtn;
    this.prevY = this.isPressed(gp, 3);
    this.prevL1 = this.isPressed(gp, 4);
    this.prevR1 = this.isPressed(gp, 5);

    const dUp = this.isPressed(gp, 12);
    const dDown = this.isPressed(gp, 13);
    const dLeft = this.isPressed(gp, 14);
    const dRight = this.isPressed(gp, 15);

    const navThreshold = Math.max(0.45, deadzone + 0.2);
    const lx = gp.axes[0] ?? 0;
    const ly = gp.axes[1] ?? 0;

    let dir: 'up' | 'down' | 'left' | 'right' | null = null;
    if (dUp || ly < -navThreshold) dir = 'up';
    else if (dDown || ly > navThreshold) dir = 'down';
    else if (dLeft || lx < -navThreshold) dir = 'left';
    else if (dRight || lx > navThreshold) dir = 'right';

    if (dir === null) {
      this.lastDir = null;
      this.dirRepeated = false;
    } else if (dir !== this.lastDir) {
      ev[dir] = true;
      this.lastDir = dir;
      this.lastDirTime = nowMs;
      this.dirRepeated = false;
    } else {
      const delay = this.dirRepeated ? 130 : 320;
      if (nowMs - this.lastDirTime >= delay) {
        ev[dir] = true;
        this.lastDirTime = nowMs;
        this.dirRepeated = true;
      }
    }

    return ev;
  }

  public vibrate(
    enabled: boolean,
    durationMs: number,
    weakMagnitude: number,
    strongMagnitude: number
  ): void {
    if (!enabled) return;
    const gp = this.scanGamepads();
    if (!gp) return;

    const actuator = (gp as Gamepad & { vibrationActuator?: DualRumbleActuator })
      .vibrationActuator;
    if (actuator && typeof actuator.playEffect === 'function') {
      actuator
        .playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          weakMagnitude: Math.min(1, Math.max(0, weakMagnitude)),
          strongMagnitude: Math.min(1, Math.max(0, strongMagnitude)),
        })
        .catch(() => {});
    }
  }

  public dispose(): void {
    window.removeEventListener('gamepadconnected', this.onConnectBound);
    window.removeEventListener('gamepaddisconnected', this.onDisconnectBound);
  }
}
