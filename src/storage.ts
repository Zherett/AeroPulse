import { ArcadeRecords, GameSettings } from './types';

const SETTINGS_KEY = 'aeropulse_settings_v1';
const RECORDS_KEY = 'aeropulse_records_v1';

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 0.75,
  engineVolume: 0.7,
  sfxVolume: 0.85,
  controlScheme: 'arcade',
  sensitivity: 1.0,
  invertY: false,
  deadzone: 0.14,
  vibration: true,
  defaultCamera: 'thirdPerson',
  fov: 75,
  shadows: true,
};

export const DEFAULT_RECORDS: ArcadeRecords = {
  bestScore: 0,
  bestTimeSeconds: null,
  bestCombo: 0,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      masterVolume:
        typeof parsed.masterVolume === 'number'
          ? clamp(parsed.masterVolume, 0, 1)
          : DEFAULT_SETTINGS.masterVolume,
      engineVolume:
        typeof parsed.engineVolume === 'number'
          ? clamp(parsed.engineVolume, 0, 1)
          : DEFAULT_SETTINGS.engineVolume,
      sfxVolume:
        typeof parsed.sfxVolume === 'number'
          ? clamp(parsed.sfxVolume, 0, 1)
          : DEFAULT_SETTINGS.sfxVolume,
      controlScheme:
        parsed.controlScheme === 'mode2' || parsed.controlScheme === 'arcade'
          ? parsed.controlScheme
          : DEFAULT_SETTINGS.controlScheme,
      sensitivity:
        typeof parsed.sensitivity === 'number'
          ? clamp(parsed.sensitivity, 0.4, 2.0)
          : DEFAULT_SETTINGS.sensitivity,
      invertY:
        typeof parsed.invertY === 'boolean'
          ? parsed.invertY
          : DEFAULT_SETTINGS.invertY,
      deadzone:
        typeof parsed.deadzone === 'number'
          ? clamp(parsed.deadzone, 0.05, 0.35)
          : DEFAULT_SETTINGS.deadzone,
      vibration:
        typeof parsed.vibration === 'boolean'
          ? parsed.vibration
          : DEFAULT_SETTINGS.vibration,
      defaultCamera:
        parsed.defaultCamera === 'fpv' || parsed.defaultCamera === 'thirdPerson'
          ? parsed.defaultCamera
          : DEFAULT_SETTINGS.defaultCamera,
      fov:
        typeof parsed.fov === 'number'
          ? clamp(Math.round(parsed.fov), 60, 100)
          : DEFAULT_SETTINGS.fov,
      shadows:
        typeof parsed.shadows === 'boolean'
          ? parsed.shadows
          : DEFAULT_SETTINGS.shadows,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function loadRecords(): ArcadeRecords {
  try {
    const raw = localStorage.getItem(RECORDS_KEY);
    if (!raw) return { ...DEFAULT_RECORDS };
    const parsed = JSON.parse(raw) as Partial<ArcadeRecords>;
    return {
      bestScore: typeof parsed.bestScore === 'number' ? Math.max(0, Math.floor(parsed.bestScore)) : 0,
      bestTimeSeconds:
        typeof parsed.bestTimeSeconds === 'number' && parsed.bestTimeSeconds > 0
          ? parsed.bestTimeSeconds
          : null,
      bestCombo: typeof parsed.bestCombo === 'number' ? Math.max(0, Math.floor(parsed.bestCombo)) : 0,
    };
  } catch {
    return { ...DEFAULT_RECORDS };
  }
}

export function saveRecords(records: ArcadeRecords): void {
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage errors
  }
}
