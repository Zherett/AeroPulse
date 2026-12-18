import React, { useEffect, useState } from 'react';
import {
  Camera,
  Gamepad2,
  RotateCcw,
  Sliders,
  Volume2,
  X,
} from 'lucide-react';
import { DEFAULT_SETTINGS } from './storage';
import { GameSettings, MenuNavEvent } from './types';

interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
  onSoundFocus: () => void;
  onSoundConfirm: () => void;
  onSoundBack: () => void;
  gamepadNavEvent: { seq: number; nav: MenuNavEvent } | null;
}

const TOTAL_ROWS = 13; // 0..10 settings + 11 reset + 12 close

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onClose,
  onSoundFocus,
  onSoundConfirm,
  onSoundBack,
  gamepadNavEvent,
}) => {
  const [focusIdx, setFocusIdx] = useState<number>(0);

  const update = <K extends keyof GameSettings>(
    key: K,
    value: GameSettings[K]
  ) => {
    onChange({ ...settings, [key]: value });
  };

  const adjustRowByDelta = (row: number, dir: -1 | 1) => {
    switch (row) {
      case 0:
        update(
          'masterVolume',
          Math.round(Math.min(1, Math.max(0, settings.masterVolume + dir * 0.05)) * 100) / 100
        );
        break;
      case 1:
        update(
          'engineVolume',
          Math.round(Math.min(1, Math.max(0, settings.engineVolume + dir * 0.05)) * 100) / 100
        );
        break;
      case 2:
        update(
          'sfxVolume',
          Math.round(Math.min(1, Math.max(0, settings.sfxVolume + dir * 0.05)) * 100) / 100
        );
        break;
      case 3:
        update(
          'controlScheme',
          settings.controlScheme === 'arcade' ? 'mode2' : 'arcade'
        );
        break;
      case 4:
        update(
          'sensitivity',
          Math.round(Math.min(2.0, Math.max(0.4, settings.sensitivity + dir * 0.1)) * 10) / 10
        );
        break;
      case 5:
        update('invertY', !settings.invertY);
        break;
      case 6:
        update(
          'deadzone',
          Math.round(Math.min(0.35, Math.max(0.05, settings.deadzone + dir * 0.02)) * 100) / 100
        );
        break;
      case 7:
        update('vibration', !settings.vibration);
        break;
      case 8:
        update(
          'defaultCamera',
          settings.defaultCamera === 'thirdPerson' ? 'fpv' : 'thirdPerson'
        );
        break;
      case 9:
        update('fov', Math.min(100, Math.max(60, settings.fov + dir * 5)));
        break;
      case 10:
        update('shadows', !settings.shadows);
        break;
      default:
        break;
    }
  };

  // Handle Gamepad navigation events
  useEffect(() => {
    if (!gamepadNavEvent) return;
    const { nav } = gamepadNavEvent;

    if (nav.back) {
      onSoundBack();
      onClose();
      return;
    }

    if (nav.up) {
      onSoundFocus();
      setFocusIdx((prev) => (prev - 1 + TOTAL_ROWS) % TOTAL_ROWS);
      return;
    }

    if (nav.down) {
      onSoundFocus();
      setFocusIdx((prev) => (prev + 1) % TOTAL_ROWS);
      return;
    }

    if (nav.left) {
      onSoundFocus();
      adjustRowByDelta(focusIdx, -1);
      return;
    }

    if (nav.right) {
      onSoundFocus();
      adjustRowByDelta(focusIdx, 1);
      return;
    }

    if (nav.confirm) {
      if (focusIdx === 11) {
        onSoundConfirm();
        onChange({ ...DEFAULT_SETTINGS });
      } else if (focusIdx === 12) {
        onSoundConfirm();
        onClose();
      } else if (
        focusIdx === 3 ||
        focusIdx === 5 ||
        focusIdx === 7 ||
        focusIdx === 8 ||
        focusIdx === 10
      ) {
        onSoundConfirm();
        adjustRowByDelta(focusIdx, 1);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gamepadNavEvent]);

  // Keyboard Escape closes modal cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onSoundBack();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onSoundBack]);

  const rowClass = (idx: number) =>
    `flex items-center justify-between gap-4 rounded-lg px-3 py-2.5 transition-colors ${
      focusIdx === idx
        ? 'bg-purple-500/20 ring-1 ring-purple-400/70'
        : 'hover:bg-white/5'
    }`;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Configurações"
        className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-zinc-950/95 border border-white/15 rounded-xl text-zinc-100 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <Sliders className="h-5 w-5 text-purple-400" />
            <h2 className="font-[var(--font-display)] text-xl font-bold tracking-wide text-white">
              Configurações
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              onSoundBack();
              onClose();
            }}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 text-zinc-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            aria-label="Fechar configurações"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Settings Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* SECTION 1: AUDIO */}
          <section>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300 mb-3">
              <Volume2 className="h-4 w-4 text-purple-400" />
              <span>Áudio Procedural</span>
            </div>
            <div className="space-y-1">
              <div
                className={rowClass(0)}
                onMouseEnter={() => setFocusIdx(0)}
              >
                <label htmlFor="vol-master" className="text-sm text-zinc-200">
                  Volume Geral
                </label>
                <div className="flex items-center gap-3 w-56">
                  <input
                    id="vol-master"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.masterVolume}
                    onChange={(e) =>
                      update('masterVolume', parseFloat(e.target.value))
                    }
                    className="aero-slider flex-1"
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300 tabular-nums">
                    {Math.round(settings.masterVolume * 100)}%
                  </span>
                </div>
              </div>

              <div
                className={rowClass(1)}
                onMouseEnter={() => setFocusIdx(1)}
              >
                <label htmlFor="vol-engine" className="text-sm text-zinc-200">
                  Motor e Vento
                </label>
                <div className="flex items-center gap-3 w-56">
                  <input
                    id="vol-engine"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.engineVolume}
                    onChange={(e) =>
                      update('engineVolume', parseFloat(e.target.value))
                    }
                    className="aero-slider flex-1"
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300 tabular-nums">
                    {Math.round(settings.engineVolume * 100)}%
                  </span>
                </div>
              </div>

              <div
                className={rowClass(2)}
                onMouseEnter={() => setFocusIdx(2)}
              >
                <label htmlFor="vol-sfx" className="text-sm text-zinc-200">
                  Efeitos e Menu
                </label>
                <div className="flex items-center gap-3 w-56">
                  <input
                    id="vol-sfx"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.sfxVolume}
                    onChange={(e) =>
                      update('sfxVolume', parseFloat(e.target.value))
                    }
                    className="aero-slider flex-1"
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300 tabular-nums">
                    {Math.round(settings.sfxVolume * 100)}%
                  </span>
                </div>
              </div>
            </div>
          </section>

          <div className="h-px bg-white/10" />

          {/* SECTION 2: CONTROLS */}
          <section>
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300 mb-3">
              <Gamepad2 className="h-4 w-4 text-amber-400" />
              <span>Controles e Gamepad</span>
            </div>
            <div className="space-y-1">
              <div
                className={rowClass(3)}
                onMouseEnter={() => setFocusIdx(3)}
              >
                <div>
                  <div className="text-sm text-zinc-200">Esquema de Controle</div>
                  <div className="text-xs text-zinc-400">
                    {settings.controlScheme === 'arcade'
                      ? 'Analógico Esq: mover · Dir: girar · R2/L2: altitude'
                      : 'Mode 2: Analógico Esq: altitude/yaw · Dir: frente/lados'}
                  </div>
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-white/8 p-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onSoundConfirm();
                      update('controlScheme', 'arcade');
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      settings.controlScheme === 'arcade'
                        ? 'bg-purple-600 text-white'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    Arcade
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSoundConfirm();
                      update('controlScheme', 'mode2');
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      settings.controlScheme === 'mode2'
                        ? 'bg-purple-600 text-white'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    Mode 2
                  </button>
                </div>
              </div>

              <div
                className={rowClass(4)}
                onMouseEnter={() => setFocusIdx(4)}
              >
                <label htmlFor="ctrl-sens" className="text-sm text-zinc-200">
                  Sensibilidade de Rotação
                </label>
                <div className="flex items-center gap-3 w-56">
                  <input
                    id="ctrl-sens"
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={settings.sensitivity}
                    onChange={(e) =>
                      update('sensitivity', parseFloat(e.target.value))
                    }
                    className="aero-slider flex-1"
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300 tabular-nums">
                    {settings.sensitivity.toFixed(1)}x
                  </span>
                </div>
              </div>

              <div
                className={rowClass(5)}
                onMouseEnter={() => setFocusIdx(5)}
              >
                <span className="text-sm text-zinc-200">Inverter Eixo Y</span>
                <button
                  type="button"
                  onClick={() => {
                    onSoundConfirm();
                    update('invertY', !settings.invertY);
                  }}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    settings.invertY
                      ? 'bg-amber-500 text-black'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  {settings.invertY ? 'Invertido' : 'Normal'}
                </button>
              </div>

              <div
                className={rowClass(6)}
                onMouseEnter={() => setFocusIdx(6)}
              >
                <label htmlFor="ctrl-dz" className="text-sm text-zinc-200">
                  Deadzone do Analógico
                </label>
                <div className="flex items-center gap-3 w-56">
                  <input
                    id="ctrl-dz"
                    type="range"
                    min={0.05}
                    max={0.35}
                    step={0.01}
                    value={settings.deadzone}
                    onChange={(e) =>
                      update('deadzone', parseFloat(e.target.value))
                    }
                    className="aero-slider flex-1"
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300 tabular-nums">
                    {Math.round(settings.deadzone * 100)}%
                  </span>
                </div>
              </div>

              <div
                className={rowClass(7)}
                onMouseEnter={() => setFocusIdx(7)}
              >
                <span className="text-sm text-zinc-200">
                  Vibração do Controle
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onSoundConfirm();
                    update('vibration', !settings.vibration);
                  }}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    settings.vibration
                      ? 'bg-purple-600 text-white'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  {settings.vibration ? 'Ligada' : 'Desligada'}
                </button>
              </div>
            </div>
          </section>

          <div className="h-px bg-white/10" />

          {/* SECTION 3: CAMERA & GRAPHICS */}
          <section>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300 mb-3">
              <Camera className="h-4 w-4 text-purple-400" />
              <span>Câmera e Gráficos</span>
            </div>
            <div className="space-y-1">
              <div
                className={rowClass(8)}
                onMouseEnter={() => setFocusIdx(8)}
              >
                <span className="text-sm text-zinc-200">Câmera Padrão</span>
                <div className="flex items-center gap-1 rounded-lg bg-white/8 p-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onSoundConfirm();
                      update('defaultCamera', 'thirdPerson');
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      settings.defaultCamera === 'thirdPerson'
                        ? 'bg-purple-600 text-white'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    3ª Pessoa
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSoundConfirm();
                      update('defaultCamera', 'fpv');
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      settings.defaultCamera === 'fpv'
                        ? 'bg-purple-600 text-white'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    1ª Pessoa (FPV)
                  </button>
                </div>
              </div>

              <div
                className={rowClass(9)}
                onMouseEnter={() => setFocusIdx(9)}
              >
                <label htmlFor="cam-fov" className="text-sm text-zinc-200">
                  Campo de Visão (FOV)
                </label>
                <div className="flex items-center gap-3 w-56">
                  <input
                    id="cam-fov"
                    type="range"
                    min={60}
                    max={100}
                    step={1}
                    value={settings.fov}
                    onChange={(e) => update('fov', parseInt(e.target.value, 10))}
                    className="aero-slider flex-1"
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300 tabular-nums">
                    {settings.fov}°
                  </span>
                </div>
              </div>

              <div
                className={rowClass(10)}
                onMouseEnter={() => setFocusIdx(10)}
              >
                <div>
                  <div className="text-sm text-zinc-200">
                    Sombras Dinâmicas
                  </div>
                  <div className="text-xs text-zinc-400">
                    Desative para maior desempenho em hardware modesto
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSoundConfirm();
                    update('shadows', !settings.shadows);
                  }}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    settings.shadows
                      ? 'bg-purple-600 text-white'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  {settings.shadows ? 'Ligadas' : 'Desligadas'}
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-white/10 bg-black/60">
          <button
            type="button"
            onMouseEnter={() => setFocusIdx(11)}
            onClick={() => {
              onSoundConfirm();
              onChange({ ...DEFAULT_SETTINGS });
            }}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              focusIdx === 11
                ? 'bg-amber-500 text-black ring-2 ring-amber-300'
                : 'bg-white/10 text-zinc-200 hover:bg-white/15'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar Padrões
          </button>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-[11px] text-zinc-400">
              Salvo automaticamente · D-Pad/A/B suportados
            </span>
            <button
              type="button"
              onMouseEnter={() => setFocusIdx(12)}
              onClick={() => {
                onSoundConfirm();
                onClose();
              }}
              className={`rounded-lg px-5 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                focusIdx === 12
                  ? 'bg-purple-500 text-white ring-2 ring-purple-300'
                  : 'bg-purple-600 hover:bg-purple-500 text-white'
              }`}
            >
              Concluir
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
