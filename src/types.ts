export type GameMode = 'arcade' | 'free';
export type GameScreen = 'menu' | 'playing' | 'paused' | 'finished' | 'timeout';
export type CameraMode = 'thirdPerson' | 'fpv';
export type ControlScheme = 'arcade' | 'mode2';

export interface GameSettings {
  masterVolume: number;
  engineVolume: number;
  sfxVolume: number;
  controlScheme: ControlScheme;
  sensitivity: number;
  invertY: boolean;
  deadzone: number;
  vibration: boolean;
  defaultCamera: CameraMode;
  fov: number;
  shadows: boolean;
}

export interface ArcadeRecords {
  bestScore: number;
  bestTimeSeconds: number | null;
  bestCombo: number;
}

export interface RingIndicator {
  visible: boolean;
  onScreen: boolean;
  xPercent: number;
  yPercent: number;
  angleDeg: number;
  distance: number;
  isSpecial: boolean;
  isFinish: boolean;
}

export interface ScorePopup {
  id: number;
  points: number;
  label: string;
  sublabel?: string;
  accent: 'purple' | 'amber' | 'cyan';
}

export interface HudTelemetry {
  speedKmh: number;
  altitude: number;
  boost: number;
  isBoosting: boolean;
  maneuverCooldown: number;
  isManeuvering: boolean;
  maneuverBonusActive: boolean;
  cameraMode: CameraMode;
  pitchRad: number;
  rollRad: number;
  yawDeg: number;
  score: number;
  combo: number;
  maxCombo: number;
  ringsPassed: number;
  totalRings: number;
  timeLeft: number;
  elapsedTime: number;
  ringIndicator: RingIndicator;
  gamepadConnected: boolean;
  gamepadName: string;
  pointerLocked: boolean;
  collisionTick: number;
  lastPopup: ScorePopup | null;
}

export interface FlightInputState {
  forward: number; // -1..1 (+1 = forward)
  strafe: number; // -1..1 (+1 = right)
  vertical: number; // -1..1 (+1 = up)
  yaw: number; // -1..1 (+1 = turn right, -1 = turn left)
  boost: boolean;
  maneuverDir: -1 | 0 | 1;
  toggleCameraPressed: boolean;
  pausePressed: boolean;
}

export interface MenuNavEvent {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  confirm: boolean;
  back: boolean;
  pause: boolean;
}
