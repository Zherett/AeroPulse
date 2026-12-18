import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clock,
  Compass,
  Flag,
  Gamepad2,
  Play,
  RotateCcw,
  Sliders,
  Trophy,
} from 'lucide-react';
import { DroneScene } from './DroneScene';
import { GamepadManager } from './GamepadManager';
import { HUD, formatTime } from './HUD';
import { SettingsModal } from './SettingsModal';
import { SoundEngine } from './SoundEngine';
import {
  loadRecords,
  loadSettings,
  saveRecords,
  saveSettings,
} from './storage';
import {
  ArcadeRecords,
  GameMode,
  GameScreen,
  GameSettings,
  HudTelemetry,
  MenuNavEvent,
} from './types';

const INITIAL_TELEMETRY: HudTelemetry = {
  speedKmh: 0,
  altitude: 14,
  boost: 100,
  isBoosting: false,
  maneuverCooldown: 1,
  isManeuvering: false,
  maneuverBonusActive: false,
  cameraMode: 'thirdPerson',
  pitchRad: 0,
  rollRad: 0,
  yawDeg: 0,
  score: 0,
  combo: 1,
  maxCombo: 1,
  ringsPassed: 0,
  totalRings: 18,
  timeLeft: 45,
  elapsedTime: 0,
  ringIndicator: {
    visible: false,
    onScreen: true,
    xPercent: 50,
    yPercent: 50,
    angleDeg: 0,
    distance: 0,
    isSpecial: false,
    isFinish: false,
  },
  gamepadConnected: false,
  gamepadName: '',
  pointerLocked: false,
  collisionTick: 0,
  lastPopup: null,
};

interface RunSummary {
  score: number;
  elapsedTime: number;
  maxCombo: number;
  ringsPassed: number;
  newBestScore: boolean;
  newBestTime: boolean;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<DroneScene | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const gamepadRef = useRef<GamepadManager | null>(null);

  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [records, setRecords] = useState<ArcadeRecords>(() => loadRecords());
  const [screen, setScreen] = useState<GameScreen>('menu');
  const [gameMode, setGameMode] = useState<GameMode>('arcade');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);
  const [runSummary, setRunSummary] = useState<RunSummary | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  // Menu focus index for gamepad & keyboard menu navigation
  const [menuFocus, setMenuFocus] = useState(0);
  const navSeqRef = useRef(0);
  const [settingsNavEvent, setSettingsNavEvent] = useState<{
    seq: number;
    nav: MenuNavEvent;
  } | null>(null);

  // Mutable refs so single-mounted WebGL callbacks always read fresh React state
  const screenRef = useRef<GameScreen>(screen);
  const settingsOpenRef = useRef<boolean>(settingsOpen);
  const recordsRef = useRef<ArcadeRecords>(records);
  const settingsRef = useRef<GameSettings>(settings);

  useEffect(() => {
    screenRef.current = screen;
    setMenuFocus(0);
  }, [screen]);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  useEffect(() => {
    settingsRef.current = settings;
    saveSettings(settings);
    sceneRef.current?.applySettings(settings);
  }, [settings]);

  // Actions
  const handleStartMode = useCallback((mode: GameMode) => {
    soundRef.current?.unlock();
    soundRef.current?.playMenuConfirm();
    setGameMode(mode);
    setRunSummary(null);
    setSettingsOpen(false);
    setScreen('playing');
    sceneRef.current?.startRun(mode);
  }, []);

  const handlePause = useCallback(() => {
    if (screenRef.current !== 'playing') return;
    soundRef.current?.playMenuBack();
    setScreen('paused');
    sceneRef.current?.setScreen('paused');
  }, []);

  const handleResume = useCallback(() => {
    if (screenRef.current !== 'paused') return;
    soundRef.current?.playMenuConfirm();
    setSettingsOpen(false);
    setScreen('playing');
    sceneRef.current?.setScreen('playing');
  }, []);

  const handleRestart = useCallback(() => {
    soundRef.current?.playMenuConfirm();
    setRunSummary(null);
    setSettingsOpen(false);
    setScreen('playing');
    sceneRef.current?.startRun(gameMode);
  }, [gameMode]);

  const handleBackToMenu = useCallback(() => {
    soundRef.current?.playMenuBack();
    setSettingsOpen(false);
    setRunSummary(null);
    setScreen('menu');
    sceneRef.current?.setScreen('menu');
  }, []);

  const handleOpenSettings = useCallback(() => {
    soundRef.current?.playMenuConfirm();
    setSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  const handleToggleCamera = useCallback(() => {
    sceneRef.current?.toggleCamera();
  }, []);

  // Process Gamepad Menu Navigation
  const handleGamepadMenuNavRef = useRef<(nav: MenuNavEvent) => void>(() => {});
  handleGamepadMenuNavRef.current = (nav: MenuNavEvent) => {
    if (settingsOpenRef.current) {
      navSeqRef.current += 1;
      setSettingsNavEvent({ seq: navSeqRef.current, nav });
      return;
    }

    const currentScreen = screenRef.current;
    if (currentScreen === 'menu') {
      const count = 3; // Arcade, Free, Settings
      if (nav.up) {
        soundRef.current?.playMenuFocus();
        setMenuFocus((prev) => (prev - 1 + count) % count);
      } else if (nav.down) {
        soundRef.current?.playMenuFocus();
        setMenuFocus((prev) => (prev + 1) % count);
      } else if (nav.confirm) {
        if (menuFocus === 0) handleStartMode('arcade');
        else if (menuFocus === 1) handleStartMode('free');
        else if (menuFocus === 2) handleOpenSettings();
      }
    } else if (currentScreen === 'paused') {
      const count = 4; // Resume, Restart, Settings, Main Menu
      if (nav.back || nav.pause) {
        handleResume();
      } else if (nav.up) {
        soundRef.current?.playMenuFocus();
        setMenuFocus((prev) => (prev - 1 + count) % count);
      } else if (nav.down) {
        soundRef.current?.playMenuFocus();
        setMenuFocus((prev) => (prev + 1) % count);
      } else if (nav.confirm) {
        if (menuFocus === 0) handleResume();
        else if (menuFocus === 1) handleRestart();
        else if (menuFocus === 2) handleOpenSettings();
        else if (menuFocus === 3) handleBackToMenu();
      }
    } else if (currentScreen === 'finished' || currentScreen === 'timeout') {
      const count = 2; // Play Again, Main Menu
      if (nav.back) {
        handleBackToMenu();
      } else if (nav.up || nav.down || nav.left || nav.right) {
        soundRef.current?.playMenuFocus();
        setMenuFocus((prev) => (prev + 1) % count);
      } else if (nav.confirm) {
        if (menuFocus === 0) handleRestart();
        else handleBackToMenu();
      }
    }
  };

  // Mount Three.js DroneScene, SoundEngine & GamepadManager ONCE
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const sound = new SoundEngine(settingsRef.current);
    const gamepad = new GamepadManager();
    soundRef.current = sound;
    gamepadRef.current = gamepad;

    const scene = new DroneScene(mountEl, settingsRef.current, sound, gamepad, {
      onTelemetry: (data) => {
        setTelemetry(data);
      },
      onPauseRequest: () => {
        if (screenRef.current === 'playing') {
          sound.playMenuBack();
          setScreen('paused');
          scene.setScreen('paused');
        }
      },
      onRaceFinished: (stats) => {
        const prev = recordsRef.current;
        const newBestScore = stats.score > prev.bestScore;
        const newBestTime =
          prev.bestTimeSeconds === null ||
          stats.elapsedTime < prev.bestTimeSeconds;
        const nextRecords: ArcadeRecords = {
          bestScore: Math.max(prev.bestScore, stats.score),
          bestTimeSeconds: newBestTime ? stats.elapsedTime : prev.bestTimeSeconds,
          bestCombo: Math.max(prev.bestCombo, stats.maxCombo),
        };
        setRecords(nextRecords);
        saveRecords(nextRecords);
        setRunSummary({
          ...stats,
          newBestScore,
          newBestTime,
        });
        setScreen('finished');
      },
      onTimeout: (stats) => {
        const prev = recordsRef.current;
        const newBestScore = stats.score > prev.bestScore;
        if (newBestScore || stats.maxCombo > prev.bestCombo) {
          const nextRecords: ArcadeRecords = {
            bestScore: Math.max(prev.bestScore, stats.score),
            bestTimeSeconds: prev.bestTimeSeconds,
            bestCombo: Math.max(prev.bestCombo, stats.maxCombo),
          };
          setRecords(nextRecords);
          saveRecords(nextRecords);
        }
        setRunSummary({
          ...stats,
          newBestScore,
          newBestTime: false,
        });
        setScreen('timeout');
      },
      onMenuNav: (nav) => {
        handleGamepadMenuNavRef.current(nav);
      },
      onWebGLContextLost: () => {
        setWebglLost(true);
      },
    });

    sceneRef.current = scene;

    return () => {
      scene.dispose();
      gamepad.dispose();
      sound.dispose();
      sceneRef.current = null;
      gamepadRef.current = null;
      soundRef.current = null;
    };
  }, []);

  // Keyboard navigation in menus (Up/Down/Enter/Escape)
  useEffect(() => {
    if (screen === 'playing' || settingsOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        e.preventDefault();
        handleGamepadMenuNavRef.current({
          up: true,
          down: false,
          left: false,
          right: false,
          confirm: false,
          back: false,
          pause: false,
        });
      } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        e.preventDefault();
        handleGamepadMenuNavRef.current({
          up: false,
          down: true,
          left: false,
          right: false,
          confirm: false,
          back: false,
          pause: false,
        });
      } else if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        handleGamepadMenuNavRef.current({
          up: false,
          down: false,
          left: false,
          right: false,
          confirm: true,
          back: false,
          pause: false,
        });
      } else if (e.code === 'Escape' && screen === 'paused') {
        e.preventDefault();
        handleResume();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [screen, settingsOpen, handleResume]);

  const menuBtnClass = (active: boolean, variant: 'primary' | 'amber' | 'secondary' = 'secondary') => {
    const base =
      'w-full flex items-center justify-between gap-4 rounded-lg px-5 py-3.5 text-left transition-all duration-150 cursor-pointer border';
    if (variant === 'primary') {
      return `${base} ${
        active
          ? 'bg-purple-600 border-purple-300 text-white shadow-lg shadow-purple-900/40'
          : 'bg-purple-600/85 border-purple-400/40 text-white hover:bg-purple-600'
      }`;
    }
    if (variant === 'amber') {
      return `${base} ${
        active
          ? 'bg-amber-500 border-amber-200 text-black font-semibold'
          : 'bg-black/75 border-amber-500/45 text-zinc-100 hover:bg-black/90'
      }`;
    }
    return `${base} ${
      active
        ? 'bg-white/15 border-purple-400 text-white'
        : 'bg-black/75 border-white/15 text-zinc-200 hover:bg-white/10'
    }`;
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-zinc-950">
      {/* Dedicated isolated WebGL canvas container */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 w-full h-full"
        aria-label="Viewport 3D AeroPulse"
      />

      {/* WebGL fallback notice if context lost */}
      {webglLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/95 p-6 text-center">
          <div className="max-w-md bg-black/85 border border-white/15 rounded-xl p-6 space-y-3">
            <h2 className="font-[var(--font-display)] text-xl font-bold text-amber-400">
              Contexto WebGL Interrompido
            </h2>
            <p className="text-sm text-zinc-300">
              A GPU reiniciou o contexto 3D. Recarregue a página para restaurar o voo.
            </p>
          </div>
        </div>
      )}

      {/* ==================== ACTIVE FLIGHT HUD ==================== */}
      {screen === 'playing' && (
        <HUD
          telemetry={telemetry}
          gameMode={gameMode}
          onToggleCamera={handleToggleCamera}
          onPause={handlePause}
        />
      )}

      {/* ==================== MAIN MENU OVERLAY ==================== */}
      {screen === 'menu' && (
        <div className="fixed inset-0 z-20 flex flex-col justify-between p-6 md:p-10 pointer-events-none">
          {/* Top-Right Gamepad Indicator */}
          <div className="flex items-center justify-between">
            <div className="bg-black/75 border border-white/15 rounded-lg px-4 py-2 text-xs text-zinc-300">
              Ilha Alpina Low Poly · 18 Arcos · Web Audio 3D
            </div>
            {telemetry.gamepadConnected && (
              <div className="flex items-center gap-2 bg-black/75 border border-purple-500/45 rounded-lg px-3.5 py-2 text-xs font-medium text-purple-300">
                <Gamepad2 className="h-4 w-4 text-purple-400" />
                <span>{telemetry.gamepadName || 'Controle conectado'}</span>
              </div>
            )}
          </div>

          {/* Left-Anchored Main Card keeping central alpine island showcase visible */}
          <div className="pointer-events-auto w-full max-w-md bg-black/80 border border-white/15 rounded-xl p-6 md:p-7 space-y-6 shadow-2xl">
            <div className="space-y-1.5">
              <h1 className="font-[var(--font-display)] text-4xl font-bold tracking-tight text-white">
                Aero<span className="text-purple-400">Pulse</span>
              </h1>
              <p className="text-sm text-zinc-300 leading-relaxed">
                Pilote sob pontes, túneis e picos alpinos. Encadeie arcos, execute manobras 360° e domine a corrida de 18 portais.
              </p>
            </div>

            {/* Saved Arcade High Scores (Clean unboxed tabular stats) */}
            <div className="grid grid-cols-3 gap-3 py-3 border-y border-white/10">
              <div>
                <div className="text-[11px] text-zinc-400">Recorde</div>
                <div className="font-mono text-base font-bold text-amber-400 tabular-nums">
                  {records.bestScore.toLocaleString('pt-BR')}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Melhor Tempo</div>
                <div className="font-mono text-base font-bold text-white tabular-nums">
                  {records.bestTimeSeconds !== null
                    ? formatTime(records.bestTimeSeconds)
                    : '--:--.-'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Maior Combo</div>
                <div className="font-mono text-base font-bold text-purple-400 tabular-nums">
                  {records.bestCombo > 0 ? `x${records.bestCombo}` : 'x1'}
                </div>
              </div>
            </div>

            {/* Mode & Settings Buttons */}
            <div className="space-y-2.5">
              <button
                type="button"
                onMouseEnter={() => setMenuFocus(0)}
                onClick={() => handleStartMode('arcade')}
                className={menuBtnClass(menuFocus === 0, 'primary')}
              >
                <div>
                  <div className="font-[var(--font-display)] text-base font-bold">
                    Circuito Arcade
                  </div>
                  <div className="text-xs text-purple-100/85">
                    Corrida de 18 arcos contra o relógio até a linha de chegada
                  </div>
                </div>
                <Play className="h-5 w-5 shrink-0 fill-current" />
              </button>

              <button
                type="button"
                onMouseEnter={() => setMenuFocus(1)}
                onClick={() => handleStartMode('free')}
                className={menuBtnClass(menuFocus === 1, 'amber')}
              >
                <div>
                  <div className="font-[var(--font-display)] text-base font-bold">
                    Voo Livre
                  </div>
                  <div
                    className={`text-xs ${
                      menuFocus === 1 ? 'text-black/80' : 'text-zinc-400'
                    }`}
                  >
                    Sem cronômetro · explore a ilha e treine manobras 360°
                  </div>
                </div>
                <Compass className="h-5 w-5 shrink-0" />
              </button>

              <button
                type="button"
                onMouseEnter={() => setMenuFocus(2)}
                onClick={handleOpenSettings}
                className={menuBtnClass(menuFocus === 2, 'secondary')}
              >
                <div className="flex items-center gap-2.5">
                  <Sliders className="h-4 w-4 text-purple-400 shrink-0" />
                  <span className="font-semibold text-sm">Configurações</span>
                </div>
                <span className="text-xs text-zinc-400">
                  Áudio · Controle · FOV
                </span>
              </button>
            </div>
          </div>

          {/* Bottom Compact Controls Summary */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-black/75 border border-white/15 rounded-lg px-4 py-2.5 text-xs text-zinc-300">
            <div>
              <span className="font-semibold text-white">Teclado:</span> WASD mover · Setas/Mouse girar · Espaço/Ctrl altitude · Shift turbo · Q/E manobra · C câmera
            </div>
            <div>
              <span className="font-semibold text-purple-300">Controle:</span> D-Pad/A/B menus · Y câmera · A turbo · L1/R1 manobra · Start pausa
            </div>
          </div>
        </div>
      )}

      {/* ==================== PAUSE OVERLAY ==================== */}
      {screen === 'paused' && !settingsOpen && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-sm bg-black/90 border border-white/15 rounded-xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h2 className="font-[var(--font-display)] text-2xl font-bold text-white">
                  Voo Pausado
                </h2>
                <div className="text-xs text-zinc-400 mt-0.5">
                  {gameMode === 'arcade' ? 'Circuito Arcade' : 'Voo Livre'} ·{' '}
                  {telemetry.score.toLocaleString('pt-BR')} pts
                </div>
              </div>
              <span className="font-mono text-xs text-amber-400 tabular-nums">
                {formatTime(telemetry.elapsedTime)}
              </span>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onMouseEnter={() => setMenuFocus(0)}
                onClick={handleResume}
                className={menuBtnClass(menuFocus === 0, 'primary')}
              >
                <span className="font-semibold text-sm">Retomar Voo</span>
                <Play className="h-4 w-4 fill-current" />
              </button>

              <button
                type="button"
                onMouseEnter={() => setMenuFocus(1)}
                onClick={handleRestart}
                className={menuBtnClass(menuFocus === 1, 'secondary')}
              >
                <span className="font-semibold text-sm">Reiniciar Circuito</span>
                <RotateCcw className="h-4 w-4 text-amber-400" />
              </button>

              <button
                type="button"
                onMouseEnter={() => setMenuFocus(2)}
                onClick={handleOpenSettings}
                className={menuBtnClass(menuFocus === 2, 'secondary')}
              >
                <span className="font-semibold text-sm">Configurações</span>
                <Sliders className="h-4 w-4 text-purple-400" />
              </button>

              <button
                type="button"
                onMouseEnter={() => setMenuFocus(3)}
                onClick={handleBackToMenu}
                className={menuBtnClass(menuFocus === 3, 'secondary')}
              >
                <span className="font-semibold text-sm">Menu Principal</span>
                <span className="text-xs text-zinc-400">Voltar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== RACE FINISHED / TIMEOUT OVERLAY ==================== */}
      {(screen === 'finished' || screen === 'timeout') && runSummary && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md bg-black/90 border border-white/15 rounded-xl p-6 md:p-7 space-y-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div
                  className={`flex items-center gap-2 text-xs font-semibold mb-1 ${
                    screen === 'finished' ? 'text-amber-400' : 'text-purple-400'
                  }`}
                >
                  {screen === 'finished' ? (
                    <>
                      <Flag className="h-4 w-4" />
                      <span>Circuito Concluído</span>
                    </>
                  ) : (
                    <>
                      <Clock className="h-4 w-4" />
                      <span>Tempo Esgotado</span>
                    </>
                  )}
                </div>
                <h2 className="font-[var(--font-display)] text-3xl font-bold text-white">
                  {screen === 'finished' ? 'Linha de Chegada!' : 'Fim da Corrida'}
                </h2>
              </div>
              {screen === 'finished' && (
                <Trophy className="h-8 w-8 text-amber-400 shrink-0" />
              )}
            </div>

            {(runSummary.newBestScore || runSummary.newBestTime) && (
              <div className="bg-amber-500/15 border border-amber-400/40 rounded-lg px-3.5 py-2 text-xs font-semibold text-amber-300">
                Novo Recorde Pessoal:{' '}
                {[
                  runSummary.newBestScore ? 'Maior Pontuação' : null,
                  runSummary.newBestTime ? 'Melhor Tempo' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}

            <div className="grid grid-cols-2 gap-4 py-4 border-y border-white/10">
              <div>
                <div className="text-xs text-zinc-400">Pontuação Final</div>
                <div className="font-mono text-2xl font-bold text-amber-400 tabular-nums">
                  {runSummary.score.toLocaleString('pt-BR')}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-400">Tempo Final</div>
                <div className="font-mono text-2xl font-bold text-white tabular-nums">
                  {formatTime(runSummary.elapsedTime)}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-400">Arcos Atravessados</div>
                <div className="font-mono text-lg font-bold text-zinc-100 tabular-nums">
                  {runSummary.ringsPassed} / 18
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-400">Combo Máximo</div>
                <div className="font-mono text-lg font-bold text-purple-400 tabular-nums">
                  x{runSummary.maxCombo}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onMouseEnter={() => setMenuFocus(0)}
                onClick={handleRestart}
                className={menuBtnClass(menuFocus === 0, 'primary')}
              >
                <span className="font-semibold text-sm">Correr Novamente</span>
                <RotateCcw className="h-4 w-4 shrink-0" />
              </button>

              <button
                type="button"
                onMouseEnter={() => setMenuFocus(1)}
                onClick={handleBackToMenu}
                className={menuBtnClass(menuFocus === 1, 'secondary')}
              >
                <span className="font-semibold text-sm">Menu Inicial</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SETTINGS MODAL ==================== */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={setSettings}
          onClose={handleCloseSettings}
          onSoundFocus={() => soundRef.current?.playMenuFocus()}
          onSoundConfirm={() => soundRef.current?.playMenuConfirm()}
          onSoundBack={() => soundRef.current?.playMenuBack()}
          gamepadNavEvent={settingsNavEvent}
        />
      )}
    </div>
  );
}
